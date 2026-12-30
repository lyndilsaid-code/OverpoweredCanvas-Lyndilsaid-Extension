package com.lyndilsaid.matita;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Point;
import android.graphics.Rect;
import android.os.Build;
import android.os.SystemClock;
import android.util.Log;
import android.view.View;

import com.onyx.android.sdk.api.device.epd.EpdController;
import com.onyx.android.sdk.api.device.epd.UpdateMode;
import com.onyx.android.sdk.data.note.ShapeCreateArgs;
import com.onyx.android.sdk.data.note.TouchPoint;
import com.onyx.android.sdk.pen.NeoCharcoalPenV2Wrapper;
import com.onyx.android.sdk.pen.PenRenderArgs;
import com.onyx.android.sdk.pen.RawInputCallback;
import com.onyx.android.sdk.pen.TouchHelper;
import com.onyx.android.sdk.pen.data.TouchPointList;
import com.onyx.android.sdk.rx.RxManager;
import com.onyx.android.sdk.utils.ResManager;

import org.lsposed.hiddenapibypass.HiddenApiBypass;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * Everything that needs a Boox. Only made on one; each call may fail on some model, and then the
 * app goes on without it and says so under Info.
 */
final class OnyxInk {
	interface Listener {
		/** From the SDK's own thread. phase: 0 = down, 1 = move, 2 = up. */
		void onPen(int phase, float x, float y, float pressure, float tilt, float azimuth);
	}

	private static final String TAG = "Matita";
	/** The update modes to compare for our own live drawing; null = the tablet's default. */
	private static final String[] SCREENS = {
		"HAND_WRITING_REPAINT_MODE", "DU", "ANIMATION_MONO", null,
		"ANIMATION_X", "HAND_WRITING_REPAINT_MODE", "HAND_WRITING_REPAINT_MODE",
		"HAND_WRITING_REPAINT_MODE", "HAND_WRITING_REPAINT_MODE", "HAND_WRITING_REPAINT_MODE", "HAND_WRITING_REPAINT_MODE"
	};
	/** From here to G: the whole panel in its fastest state while the pen is in use. */
	private static final int FAST = 4;
	/** F and G: the pen is read straight from the digitizer, not through Android. */
	private static final int DIRECT = 5;
	/** Our stroke is given to the layer where the firmware draws its own ink. */
	private static final int LAYER = 6;
	/** H: our grain is sent to the firmware's fast ink as short lines, with the pen session drawing. */
	static final int LINES = 7;
	/** I: the same, with the session only started, as the SDK's own AppTouchRender does. */
	private static final int LINES_STARTED = 8;
	/** J: our grain is sent to the firmware as small pictures, with the pen session drawing. */
	private static final int PICTURES = 9;
	/** K: the firmware draws the tip and our page follows a moment later, during the stroke. */
	private static final int FOLLOW = 10;

	/** From here the boxes of the automatic test, numbered from 2: other ways of feeding our grain. */
	static final int BOXES = 11;
	/** Lines, each lifted from the one before. */
	private static final int LINES_UP = 11;
	/** Points of three pixels: a ninth of the commands. */
	private static final int THICK = 12;
	/** Lines in the panel's faster way of updating. */
	private static final int LINES_FAST = 13;
	/** Small pictures, with the pen session drawing, or only started. */
	private static final int PICTURES_DRAWING = 14;
	private static final int PICTURES_STARTED = 15;
	/** Our page, of which the firmware shows only the piece that changed. */
	private static final int PIECES = 16;
	/** The firmware's own pencil, with points sent by the app. */
	private static final int STROKE = 17;
	/** Longer than this on one report the commands would pile up and the app would hang. */
	private static final long MOST_MS = 60;

	private final View view;
	private final Listener listener;
	private TouchHelper helper;
	private float maxPressure = 4096;
	private volatile boolean open;
	private boolean fast;
	private String layer = "";
	private String error = "";

	static boolean isBoox() {
		return "ONYX".equalsIgnoreCase(Build.MANUFACTURER) || "ONYX".equalsIgnoreCase(Build.BRAND);
	}

	OnyxInk(Context context, View view, Listener listener) {
		this.view = view;
		this.listener = listener;
		guard("sdk", () -> startSdk(context));
		guard("pressure", () -> {
			float max = EpdController.getMaxTouchPressure();
			if (max > 1) maxPressure = max;
		});
	}

	String error() {
		return error;
	}

	static boolean isFast(int screen) {
		return screen >= FAST && screen <= LAYER;
	}

	static boolean isDirect(int screen) {
		return screen == DIRECT || screen == LAYER || screen == FOLLOW;
	}

	static boolean isLayer(int screen) {
		return screen == LAYER;
	}

	/** The app itself commands the firmware's fast ink. */
	static boolean isFed(int screen) {
		return screen >= LINES && screen <= PICTURES || screen >= BOXES;
	}

	static boolean isFollow(int screen) {
		return screen == FOLLOW;
	}

	// ---- our own ink, drawn by the firmware

	private static final int PEN_STOP = 0;
	private static final int PEN_START = 1;
	private static final int PEN_DRAWING = 2;

	static boolean isPieces(int screen) {
		return screen == PIECES;
	}

	private volatile boolean feeding;
	/** Commands left out because the tablet was too slow, and the cells of three pixels already sent. */
	volatile int dropped;
	private final java.util.HashSet<Long> cells = new java.util.HashSet<>();
	private boolean strokeOpen;
	private boolean held;

	boolean isFeeding() {
		return feeding;
	}

	/** Lets this app command the fast ink, until endFeed. */
	synchronized void startFeed(int screen) {
		guard("feed start", () -> {
			EpdController.setStrokeStyle(screen == STROKE ? TouchHelper.STROKE_STYLE_CHARCOAL_V2 : TouchHelper.STROKE_STYLE_PENCIL);
			EpdController.setStrokeColor(Color.BLACK);
			EpdController.setStrokeWidth(screen == STROKE ? 6 : screen == THICK ? 3 : 1);
			feeding = true;
			hold(screen);
		});
	}

	/** Keeps the app's own pictures off the panel and readies the fast ink: at every new stroke. */
	synchronized void hold(int screen) {
		if (!feeding || held) return;
		held = true;
		guard("feed hold", () -> {
			EpdController.enablePost(view, 0);
			EpdController.setScreenHandWritingPenState(view, PEN_START);
			if (screen != LINES_STARTED && screen != PICTURES_STARTED) EpdController.setScreenHandWritingPenState(view, PEN_DRAWING);
		});
	}

	/** Sends the new pixels of our stroke, as lines or as a picture. False when they were not taken. */
	synchronized boolean feed(int screen, Runs runs, Bitmap page, Rect area) {
		if (!feeding) return false;
		if (screen == PIECES) return true;
		if (screen == PICTURES || screen == PICTURES_DRAWING || screen == PICTURES_STARTED) {
			return drawOnLayer(Bitmap.createBitmap(page, area.left, area.top, area.width(), area.height()), area.left, area.top);
		}
		boolean[] done = new boolean[1];
		guard("feed lines", () -> {
			int[] l = runs.lines;
			UpdateMode how = screen == LINES_FAST ? UpdateMode.ANIMATION : UpdateMode.DU;
			boolean lift = screen >= BOXES;
			long start = SystemClock.uptimeMillis();
			for (int i = 0; i < runs.count * 4; i += 4) {
				if (SystemClock.uptimeMillis() - start > MOST_MS) {
					dropped += runs.count - i / 4;
					break;
				}
				if (screen == THICK) {
					for (int x = l[i] / 3; x <= l[i + 2] / 3; x++) {
						for (int y = l[i + 1] / 3; y <= l[i + 3] / 3; y++) {
							if (!cells.add((long) x << 32 | y)) continue;
							EpdController.moveTo(view, x * 3 + 1, y * 3 + 1.5f, 3);
							EpdController.lineTo(view, x * 3 + 2, y * 3 + 1.5f, how);
							EpdController.penUp();
						}
					}
					continue;
				}
				// A line needs some length: a single pixel gets half a pixel each way.
				float more = l[i] == l[i + 2] && l[i + 1] == l[i + 3] ? 0.9f : 0.5f;
				boolean down = l[i + 3] > l[i + 1];
				EpdController.moveTo(view, l[i] + (down ? 0.5f : 0), l[i + 1] + (down ? 0 : 0.5f), 1);
				EpdController.lineTo(view, l[i + 2] + (down ? 0.5f : more), l[i + 3] + (down ? more : 0.5f), how);
				if (lift) EpdController.penUp();
			}
			done[0] = true;
		});
		return done[0];
	}

	synchronized void penUp() {
		if (!feeding) return;
		cells.clear();
		guard("feed up", EpdController::penUp);
	}

	/** Box 8: the stroke's points themselves. phase: 0 = down, 1 = move, 2 = up. Coordinates of the view. */
	synchronized void feedPoint(int screen, int phase, float x, float y, float pressure) {
		if (!feeding || screen != STROKE) return;
		guard("feed point", () -> {
			int[] at = new int[2];
			view.getLocationOnScreen(at);
			float p = pressure * maxPressure;
			float time = SystemClock.uptimeMillis() % 1000000;
			if (phase == 2 && strokeOpen) EpdController.finishStroke(6, at[0] + x, at[1] + y, p, 0, time);
			else if (phase != 2 && !strokeOpen) EpdController.startStroke(6, at[0] + x, at[1] + y, p, 0, time);
			else if (phase != 2) EpdController.addStrokePoint(6, at[0] + x, at[1] + y, p, 0, time);
			strokeOpen = phase != 2;
		});
	}

	/** Box 7: the panel takes this piece from the page, as fast as it shows handwriting. */
	synchronized void showPiece(Rect area) {
		if (!feeding) return;
		guard("feed piece", () -> EpdController.handwritingRepaint(view, area));
	}

	/** The app's pictures may reach the panel again. */
	synchronized void letGo() {
		if (!held) return;
		held = false;
		guard("feed let go", () -> EpdController.enablePost(view, 1));
	}

	/** The part of the panel with fast ink is taken from the app again. */
	void repaint(Rect area) {
		guard("feed repaint", () -> EpdController.handwritingRepaint(view, area));
	}

	synchronized void endFeed() {
		if (!feeding) return;
		feeding = false;
		letGo();
		guard("feed end", () -> EpdController.setScreenHandWritingPenState(view, PEN_STOP));
	}

	/** Which of the calls we use this tablet really has: the SDK says nothing when one is missing. */
	static String doors() {
		StringBuilder b = new StringBuilder();
		for (String name : new String[] { "android.onyx.ViewUpdateHelper", "android.onyx.hardware.DeviceController", "android.view.View" }) {
			try {
				java.util.TreeSet<String> found = new java.util.TreeSet<>();
				for (java.lang.reflect.Method m : Class.forName(name).getDeclaredMethods()) {
					String n = m.getName();
					if (!n.matches("(?i).*(moveTo|lineTo|quadTo|penUp|stroke|handwriting|enablePost|penState|scribble).*")) continue;
					StringBuilder p = new StringBuilder();
					for (Class<?> c : m.getParameterTypes()) p.append(p.length() == 0 ? "" : ",").append(c.getSimpleName());
					found.add(n + "(" + p + ")");
				}
				b.append(name).append(": ").append(found.size()).append('\n');
				for (String f : found) b.append("  ").append(f).append('\n');
			} catch (Throwable t) {
				b.append(name).append(": ").append(t.getClass().getSimpleName()).append('\n');
			}
		}
		return b.toString();
	}

	/** What the firmware answered to our own ink; empty before the first try. */
	String layer() {
		return layer;
	}

	float maxPressure() {
		return maxPressure;
	}

	/** How the panel refreshes what the app draws on the page. */
	void setScreen(int index) {
		guard("screen " + index, () -> {
			String name = SCREENS[index];
			if (name == null) {
				EpdController.resetViewUpdateMode(view);
			} else {
				EpdController.setViewDefaultUpdateMode(view, UpdateMode.valueOf(name));
			}
			EpdController.enablePost(view, 1);
		});
	}

	/**
	 * The panel's fastest state. It holds for the whole tablet and buttons may stop refreshing, so
	 * it must end whenever the page is left.
	 */
	void setFast(boolean on) {
		if (fast == on) return;
		fast = on;
		guard("scheme " + on, () -> EpdController.setDisplayScheme(on ? EpdController.SCHEME_SCRIBBLE : EpdController.SCHEME_NORMAL));
		guard("turbo " + on, () -> EpdController.setEpdTurbo(on ? 100 : 0));
		guard("transient " + on, () -> {
			if (on) EpdController.applyTransientUpdate(UpdateMode.ANIMATION_X);
			else EpdController.clearTransientUpdate(true);
		});
	}

	/** Lets a post through while the pen is read directly: the panel may ignore it otherwise. */
	void letThrough() {
		guard("post", () -> {
			EpdController.enablePost(view, 0);
			EpdController.enablePost(view, 1);
		});
	}

	/** Puts a piece of our stroke where the firmware draws; false when it does not take it. */
	boolean drawOnLayer(Bitmap piece, int x, int y) {
		boolean[] done = new boolean[1];
		guard("layer", () -> {
			int[] at = new int[2];
			view.getLocationOnScreen(at);
			done[0] = EpdController.drawScreenHandWritingBitmap(piece, new Point(at[0] + x, at[1] + y));
		});
		layer = done[0] ? "sì" : "no";
		return done[0];
	}

	/**
	 * Reads the pen directly. With render, the firmware also draws it on the page, as charcoal of
	 * this width in pixels.
	 */
	void open(float width, boolean render) {
		guard("open", () -> {
			if (helper == null) helper = TouchHelper.create(view, callback);
			Rect page = new Rect(0, 0, view.getWidth(), view.getHeight());
			helper.setRawDrawingEnabled(false);
			helper.closeRawDrawing();
			helper.setStrokeWidth(width);
			// An empty list of excluded parts is ignored by the SDK: leave out one corner pixel.
			helper.setLimitRect(new ArrayList<>(Collections.singletonList(page)))
					.setExcludeRect(new ArrayList<>(Collections.singletonList(new Rect(0, 0, 1, 1))))
					.openRawDrawing();
			helper.setStrokeStyle(TouchHelper.STROKE_STYLE_CHARCOAL_V2);
			helper.setStrokeColor(Color.BLACK);
			helper.setStrokeWidth(width);
			helper.setRawDrawingEnabled(true);
			helper.setRawDrawingRenderEnabled(render);
			// Nothing is swapped when the pen lifts: the firmware's ink stays until the page is shown.
			helper.setPenUpRefreshEnabled(false);
			EpdController.enablePost(view, 1);
			open = true;
		});
	}

	void close() {
		if (!open) return;
		open = false;
		guard("close", () -> {
			helper.setRawDrawingEnabled(false);
			helper.closeRawDrawing();
		});
	}

	boolean isOpen() {
		return open;
	}

	/** false: the panel shows the app again, firmware ink away. true: the firmware draws again. */
	void setLive(boolean live) {
		if (!open) return;
		guard("live " + live, () -> helper.setRawDrawingEnabled(live));
	}

	/** The saved stroke drawn with Onyx's own charcoal. */
	void drawCharcoal(Canvas canvas, Stroke s, float width) {
		guard("charcoal", () -> {
			// The SDK changes the points it gets: give it new ones each time.
			List<TouchPoint> points = new ArrayList<>(s.size());
			for (int i = 0; i < s.size(); i++) {
				float tan = (float) Math.tan(Math.min(1.4f, s.get(i, 3)));
				float azimuth = s.get(i, 4);
				int tiltX = Math.round((float) Math.toDegrees(Math.atan(tan * Math.cos(azimuth))));
				int tiltY = Math.round((float) Math.toDegrees(Math.atan(tan * Math.sin(azimuth))));
				points.add(new TouchPoint(s.get(i, 0), s.get(i, 1), s.get(i, 2), width, tiltX, tiltY, i * 4L));
			}
			Paint paint = new Paint();
			paint.setColor(Color.BLACK);
			paint.setStrokeWidth(width);
			NeoCharcoalPenV2Wrapper.drawNormalStroke(new PenRenderArgs()
					.setCanvas(canvas)
					.setPaint(paint)
					.setPoints(points)
					.setColor(Color.BLACK)
					.setStrokeWidth(width)
					.setTiltEnabled(true)
					.setErase(false)
					.setCreateArgs(new ShapeCreateArgs().setMaxPressure(1f))
					.setRenderMatrix(new Matrix())
					.setScreenMatrix(new Matrix()));
		});
	}

	private void send(int phase, TouchPoint p) {
		if (p == null) return;
		double tx = Math.tan(Math.toRadians(p.tiltX));
		double ty = Math.tan(Math.toRadians(p.tiltY));
		float tilt = (float) Math.atan(Math.hypot(tx, ty));
		listener.onPen(phase, p.x, p.y, Math.min(1, p.pressure / maxPressure), tilt, (float) Math.atan2(ty, tx));
	}

	private final RawInputCallback callback = new RawInputCallback() {
		@Override
		public void onBeginRawDrawing(boolean shortcut, TouchPoint p) {
			send(0, p);
		}

		@Override
		public void onRawDrawingTouchPointMoveReceived(TouchPoint p) {
			send(1, p);
		}

		@Override
		public void onEndRawDrawing(boolean outside, TouchPoint p) {
			send(2, p);
		}

		@Override
		public void onRawDrawingTouchPointListReceived(TouchPointList list) {}

		@Override
		public void onBeginRawErasing(boolean shortcut, TouchPoint p) {}

		@Override
		public void onEndRawErasing(boolean outside, TouchPoint p) {}

		@Override
		public void onRawErasingTouchPointMoveReceived(TouchPoint p) {}

		@Override
		public void onRawErasingTouchPointListReceived(TouchPointList list) {}
	};

	/**
	 * Before any other call of the SDK. Without ResManager the classes that draw its pencil fail to
	 * load (seen on a Note Air 2), and once failed they stay so until the app starts again.
	 */
	static void startSdk(Context context) {
		HiddenApiBypass.addHiddenApiExemptions("");
		ResManager.init(context.getApplicationContext());
		RxManager.Builder.initAppContext(context.getApplicationContext());
	}

	private interface Call {
		void run() throws Throwable;
	}

	private void guard(String what, Call call) {
		try {
			call.run();
		} catch (Throwable t) {
			Log.w(TAG, what, t);
			String line = what + ": " + t.getClass().getSimpleName() + " " + t.getMessage();
			if (!error.contains(line) && error.length() < 600) error += line + "\n";
		}
	}
}

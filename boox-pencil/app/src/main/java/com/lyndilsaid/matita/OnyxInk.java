package com.lyndilsaid.matita;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Rect;
import android.os.Build;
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
	/** How the panel refreshes our own live drawing, for each of Texts.SCREENS. */
	private static final String[] SCREENS = { "ANIMATION_X", "ANIMATION_X", "HAND_WRITING_REPAINT_MODE" };
	/** Our page on the buffer the screen already shows (0: DirectPage, 1: FrontPage). The others post it the ordinary way. */
	private static final int FRONT = 2;
	/** The whole panel in this mode while the pen is in use; null = only the page's own. */
	private static final UpdateMode[] WHOLE = { UpdateMode.ANIMATION_X, UpdateMode.ANIMATION_X, null };

	private final View view;
	private final Listener listener;
	private TouchHelper helper;
	private float maxPressure = 4096;
	private volatile boolean open;
	private UpdateMode fast;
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
		// (-1: no screen was chosen yet.)
		if (screen < 0) return false;
		return WHOLE[screen] != null;
	}

	static boolean isDirect(int screen) {
		return screen == 0;
	}

	static boolean isFront(int screen) {
		return screen < FRONT && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q;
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
			// The front page is a layer of its own: it may follow the window's mode, not the view's.
			View window = view.getRootView();
			if (window != view) {
				if (isFront(index)) EpdController.setViewDefaultUpdateMode(window, UpdateMode.valueOf(name));
				else EpdController.resetViewUpdateMode(window);
			}
			EpdController.enablePost(view, 1);
		});
	}

	/** Buttons and panels are refreshed as everywhere else. */
	void windowAsUsual() {
		guard("window", () -> {
			if (view.getRootView() != view) EpdController.resetViewUpdateMode(view.getRootView());
		});
	}

	/**
	 * The panel's fastest state. It holds for the whole tablet and buttons may stop refreshing, so
	 * it must end whenever the page is left. screen: -1 to end it.
	 */
	void setFast(int screen) {
		UpdateMode mode = screen < 0 ? null : WHOLE[screen];
		if (fast == mode) return;
		boolean on = mode != null;
		fast = mode;
		guard("scheme " + on, () -> EpdController.setDisplayScheme(on ? EpdController.SCHEME_SCRIBBLE : EpdController.SCHEME_NORMAL));
		guard("turbo " + on, () -> EpdController.setEpdTurbo(on ? 100 : 0));
		guard("transient " + mode, () -> {
			if (on) EpdController.applyTransientUpdate(mode);
			else EpdController.clearTransientUpdate(true);
		});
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

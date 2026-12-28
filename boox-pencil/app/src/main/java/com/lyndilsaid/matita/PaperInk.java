package com.lyndilsaid.matita;

import android.content.Context;
import android.graphics.Color;
import android.graphics.Rect;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.view.View;

import com.onyx.android.sdk.api.device.epd.EpdController;
import com.onyx.android.sdk.api.device.epd.UpdateMode;
import com.onyx.android.sdk.data.note.TouchPoint;
import com.onyx.android.sdk.pen.RawInputCallback;
import com.onyx.android.sdk.pen.TouchHelper;
import com.onyx.android.sdk.pen.data.TouchPointList;
import com.onyx.android.sdk.rx.RxManager;

import org.json.JSONArray;
import org.json.JSONObject;
import org.lsposed.hiddenapibypass.HiddenApiBypass;

import java.util.ArrayList;
import java.util.List;

/**
 * The Boox's fast ink over the page. The firmware draws the pen on the panel at once; the page gets
 * the same pen through Android and saves the stroke. The firmware's ink stays on the panel until the
 * page is shown again for another reason (a button, a finger that moves the sheet).
 *
 * While the fast ink is on, the panel does not show what changes on the page under it. So a stroke
 * the firmware does not draw must stop it at once, or the stroke would show nowhere. Everything
 * here runs on the main thread. A call that fails on some model is noted and the page goes on alone.
 */
final class PaperInk {
	/** After a finger, the page glides on a little. */
	private static final long FINGER_MS = 350;
	/** A finger this soon after the pen is the hand that holds it. */
	private static final long HAND_MS = 900;
	/** The firmware reports a stroke well within this. */
	private static final long MISSED_MS = 120;
	/** Time for the page to reach the panel before the firmware takes it again. */
	private static final long SHOW_MS = 140;

	private final Context context;
	private final View over;
	private final View page;
	private final Handler main = new Handler(Looper.getMainLooper());
	private final boolean boox;
	private final float slop;
	/** 1: the SDK's usual reader, as in the pencil test; 2: only the firmware's; 0: no fast ink. */
	private volatile int way;
	private TouchHelper helper;
	private JSONObject state;
	private boolean on;
	/** On, and not held back for the moment. */
	private volatile boolean live;
	private boolean asleep;
	private boolean finger;
	private boolean hand;
	private float fingerX, fingerY;
	private long lastPen = -100000;
	private boolean penDown;
	private boolean fast;
	private float maxPressure = 4096;
	private String error = "";
	private String notes = "";
	/** Pen presses the page got from Android, and strokes the firmware read. */
	private int seen;
	private int seenAtStart;
	private int raw;
	private long rawAt;
	private int replayed;
	private int missed;
	private int missedInRow;
	private int opened;
	private int moves;
	private long lateSum;
	private long lateMost;
	private boolean replaying;
	private final List<float[]> stroke = new ArrayList<>();

	PaperInk(Context context, View over, View page, boolean force) {
		this.context = context;
		this.over = over;
		this.page = page;
		slop = 10 * context.getResources().getDisplayMetrics().density;
		boox = force || OnyxInk.isBoox();
		way = boox ? context.getSharedPreferences("ink", 0).getInt("way", 1) : 0;
		if (!boox) return;
		guard("hidden api", () -> HiddenApiBypass.addHiddenApiExemptions(""));
		guard("rx", () -> RxManager.Builder.initAppContext(context.getApplicationContext()));
		guard("pressure", () -> {
			float max = EpdController.getMaxTouchPressure();
			if (max > 1) maxPressure = max;
		});
		// The page's own changes come without the slow full refresh.
		guard("screen", () -> {
			EpdController.setViewDefaultUpdateMode(page, UpdateMode.HAND_WRITING_REPAINT_MODE);
			EpdController.enablePost(page, 1);
		});
	}

	boolean works() {
		return boox;
	}

	boolean drawing() {
		return live;
	}

	int method() {
		return way;
	}

	/** Another way of doing the fast ink, kept for the next start. */
	void setMethod(int next, String why) {
		if (!boox || next == way) return;
		notes += "Metodo " + way + " -> " + next + " (" + why + ")\n";
		off();
		guard("way", () -> {
			if (helper != null) helper.closeRawDrawing();
			helper = null;
		});
		way = next;
		missedInRow = 0;
		context.getSharedPreferences("ink", 0).edit().putInt("way", next).apply();
		apply();
	}

	/** What to look at when something is wrong. */
	String report() {
		return android.os.Build.MODEL + ", Android " + android.os.Build.VERSION.RELEASE
				+ "\nTratti: pagina " + seen + ", Boox " + raw + ", solo Boox " + replayed + ", mancati " + missed
				+ "\nInchiostro veloce acceso " + opened + " volte"
				+ "\nRitardo della penna: medio " + (moves == 0 ? 0 : lateSum / moves) + " ms, massimo " + lateMost + " ms"
				+ "\nErrori: " + (error.isEmpty() ? "nessuno" : error)
				+ (notes.isEmpty() ? "" : "\n" + notes.trim());
	}

	/** What the page asks for (ink-bridge.ts). */
	void set(String json) {
		if (!boox) return;
		try {
			state = new JSONObject(json);
		} catch (org.json.JSONException e) {
			state = null;
		}
		apply();
	}

	private boolean wanted() {
		return way > 0 && state != null && state.optBoolean("on") && !asleep && !finger;
	}

	/** Never while the pen writes: the firmware would lose the stroke it is on. */
	private final Runnable applyLater = this::apply;

	private void apply() {
		main.removeCallbacks(applyLater);
		if (penDown) {
			main.postDelayed(applyLater, 60);
			return;
		}
		if (!wanted()) {
			off();
			return;
		}
		guard("on", () -> {
			if (helper == null) helper = way == 2 ? TouchHelper.create(over, TouchHelper.FEATURE_SF_TOUCH_RENDER, callback) : TouchHelper.create(over, callback);
			helper.setRawDrawingEnabled(false);
			helper.closeRawDrawing();
			float width = (float) state.optDouble("width", 3);
			List<Rect> area = new ArrayList<>();
			area.add(rect(state.getJSONArray("area")));
			List<Rect> out = new ArrayList<>();
			JSONArray bars = state.optJSONArray("out");
			for (int i = 0; bars != null && i < bars.length(); i++) out.add(rect(bars.getJSONArray(i)));
			// The SDK ignores an empty list, and would keep the one before.
			if (out.isEmpty()) out.add(new Rect(0, 0, 1, 1));
			helper.setStrokeWidth(width);
			helper.setLimitRect(area).setExcludeRect(out).openRawDrawing();
			// Opening sets the pen back to the ready-made one.
			helper.setStrokeStyle(style(state.optString("pen")));
			helper.setStrokeColor(color(state.optString("color")));
			helper.setStrokeWidth(width);
			helper.setPenUpRefreshEnabled(false);
			helper.setRawDrawingEnabled(true);
			helper.setRawDrawingRenderEnabled(true);
			EpdController.enablePost(over, 1);
			on = true;
			live = true;
			opened++;
		});
	}

	private void off() {
		live = false;
		if (!on) return;
		on = false;
		guard("off", () -> {
			helper.setRawDrawingEnabled(false);
			helper.closeRawDrawing();
			over.invalidate();
			page.invalidate();
		});
	}

	private static int style(String pen) {
		switch (pen) {
			case "ballpoint":
			case "pencil":
				return TouchHelper.STROKE_STYLE_PENCIL;
			case "marker":
				return TouchHelper.STROKE_STYLE_MARKER;
			default:
				return TouchHelper.STROKE_STYLE_FOUNTAIN;
		}
	}

	private static int color(String c) {
		try {
			return Color.parseColor(c);
		} catch (RuntimeException e) {
			return Color.BLACK;
		}
	}

	private static Rect rect(JSONArray a) throws org.json.JSONException {
		return new Rect(a.getInt(0), a.getInt(1), a.getInt(2), a.getInt(3));
	}

	/** Shows the page as it is now, and goes on with the fast ink after. */
	void refresh() {
		if (!on) return;
		live = false;
		guard("show", () -> helper.setRawDrawingEnabled(false));
		page.invalidate();
		main.removeCallbacks(again);
		main.postDelayed(again, SHOW_MS);
	}

	private final Runnable again = this::goOn;

	/** Never under a pen that writes: the firmware does not draw a stroke begun before. */
	private void goOn() {
		main.removeCallbacks(again);
		if (!on || live) return;
		if (penDown) {
			main.postDelayed(again, 60);
			return;
		}
		guard("again", () -> {
			helper.setRawDrawingEnabled(true);
			helper.setRawDrawingRenderEnabled(true);
			live = true;
		});
	}

	private final Runnable fingerGone = this::fingerGone;

	private void fingerGone() {
		main.removeCallbacks(fingerGone);
		if (!finger) return;
		finger = false;
		setFast(false);
		apply();
	}

	private static boolean isPen(MotionEvent e) {
		int type = e.getToolType(0);
		return type == MotionEvent.TOOL_TYPE_STYLUS || type == MotionEvent.TOOL_TYPE_ERASER;
	}

	/** The pen comes near: the fast ink is ready before it touches. */
	void onHover(MotionEvent e) {
		if (!boox || !isPen(e)) return;
		lastPen = SystemClock.uptimeMillis();
		if (finger && e.getActionMasked() != MotionEvent.ACTION_HOVER_EXIT) fingerGone();
	}

	/** Every touch on its way to the page. */
	void onTouch(MotionEvent e) {
		int action = e.getActionMasked();
		long now = SystemClock.uptimeMillis();
		if (isPen(e)) {
			lastPen = now;
			if (!replaying && action == MotionEvent.ACTION_MOVE) {
				long late = now - e.getEventTime();
				moves++;
				lateSum += late;
				lateMost = Math.max(lateMost, late);
			}
			if (action == MotionEvent.ACTION_DOWN) {
				penStarts();
				if (!replaying) {
					seen++;
					if (live) main.postDelayed(() -> checkDrawn(now), MISSED_MS);
				}
			}
			if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) penEnds();
			return;
		}
		if (!boox || penDown) return;
		if (action == MotionEvent.ACTION_DOWN) {
			hand = now - lastPen < HAND_MS;
			fingerX = e.getX();
			fingerY = e.getY();
			if (finger) main.removeCallbacks(fingerGone);
		} else if (action == MotionEvent.ACTION_MOVE || action == MotionEvent.ACTION_POINTER_DOWN) {
			if (hand || finger) return;
			if (e.getPointerCount() < 2 && Math.hypot(e.getX() - fingerX, e.getY() - fingerY) < slop) return;
			finger = true;
			off();
			setFast(true);
		} else if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
			main.removeCallbacks(fingerGone);
			main.postDelayed(fingerGone, FINGER_MS);
		}
	}

	/** The page got a pen press: did the firmware too? If not the page must show the stroke itself. */
	private void checkDrawn(long at) {
		if (!live || Math.abs(rawAt - at) < 400) {
			missedInRow = 0;
			return;
		}
		missed++;
		missedInRow++;
		live = false;
		guard("missed", () -> helper.setRawDrawingEnabled(false));
		page.invalidate();
		main.removeCallbacks(again);
		main.postDelayed(again, SHOW_MS);
		if (missedInRow >= 4) main.postDelayed(() -> {
			if (!penDown) setMethod(way == 1 ? 2 : 0, "il Boox non disegnava");
		}, 700);
	}

	private void penStarts() {
		penDown = true;
	}

	private void penEnds() {
		penDown = false;
	}

	/** The panel's fastest refresh while the page moves under a finger; it must always end. */
	private void setFast(boolean want) {
		if (fast == want) return;
		fast = want;
		guard("fast " + want, () -> {
			if (want) EpdController.applyTransientUpdate(UpdateMode.ANIMATION_X);
			else EpdController.clearTransientUpdate(true);
		});
	}

	void sleep(boolean yes) {
		if (asleep == yes) return;
		asleep = yes;
		if (yes) {
			penDown = false;
			finger = false;
			main.removeCallbacksAndMessages(null);
			setFast(false);
			off();
		} else if (boox) apply();
	}

	void close() {
		main.removeCallbacksAndMessages(null);
		penDown = false;
		setFast(false);
		off();
	}

	private void add(TouchPoint p) {
		if (p != null) stroke.add(new float[] { p.x, p.y, Math.min(1, p.pressure / maxPressure), p.tiltX, p.tiltY });
	}

	/**
	 * On some models the firmware keeps the pen for itself while it draws. When the page got no
	 * press for a stroke the firmware read, the stroke is handed to it as if Android had sent it.
	 */
	private void replayIfUnseen(List<float[]> points, int before) {
		if (seen != before || points.size() < 2) return;
		replayed++;
		replaying = true;
		long t0 = SystemClock.uptimeMillis() - points.size() * 4L;
		for (int i = 0; i < points.size(); i++) {
			int action = i == 0 ? MotionEvent.ACTION_DOWN : i == points.size() - 1 ? MotionEvent.ACTION_UP : MotionEvent.ACTION_MOVE;
			float[] p = points.get(i);
			MotionEvent.PointerProperties who = new MotionEvent.PointerProperties();
			who.id = 0;
			who.toolType = MotionEvent.TOOL_TYPE_STYLUS;
			MotionEvent.PointerCoords at = new MotionEvent.PointerCoords();
			at.x = p[0];
			at.y = p[1];
			at.pressure = p[2];
			at.size = 0.01f;
			double tx = Math.tan(Math.toRadians(p[3]));
			double ty = Math.tan(Math.toRadians(p[4]));
			at.setAxisValue(MotionEvent.AXIS_TILT, (float) Math.atan(Math.hypot(tx, ty)));
			at.orientation = (float) Math.atan2(tx, -ty);
			MotionEvent e = MotionEvent.obtain(t0, t0 + i * 4L, action, 1, new MotionEvent.PointerProperties[] { who }, new MotionEvent.PointerCoords[] { at }, 0, 0, 1, 1, 0, 0, InputDevice.SOURCE_STYLUS, 0);
			page.dispatchTouchEvent(e);
			e.recycle();
		}
		replaying = false;
	}

	/** From the SDK's own thread: everything is passed to the main one, in order. */
	private final RawInputCallback callback = new RawInputCallback() {
		@Override
		public void onBeginRawDrawing(boolean shortcut, TouchPoint p) {
			TouchPoint copy = p == null ? null : new TouchPoint(p);
			main.post(() -> {
				raw++;
				rawAt = SystemClock.uptimeMillis();
				stroke.clear();
				seenAtStart = penDown ? seen - 1 : seen;
				penStarts();
				add(copy);
			});
		}

		@Override
		public void onRawDrawingTouchPointMoveReceived(TouchPoint p) {
			TouchPoint copy = p == null ? null : new TouchPoint(p);
			main.post(() -> add(copy));
		}

		@Override
		public void onEndRawDrawing(boolean outside, TouchPoint p) {
			TouchPoint copy = p == null ? null : new TouchPoint(p);
			main.post(() -> {
				add(copy);
				penEnds();
				List<float[]> points = new ArrayList<>(stroke);
				int before = seenAtStart;
				// Android's own events may still be on their way.
				main.postDelayed(() -> replayIfUnseen(points, before), 80);
			});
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

	private interface Call {
		void run() throws Throwable;
	}

	private void guard(String what, Call call) {
		try {
			call.run();
		} catch (Throwable t) {
			Log.w(PaperActivity.TAG, what, t);
			String line = what + ": " + t.getClass().getSimpleName() + " " + t.getMessage();
			if (!error.contains(line) && error.length() < 400) error += line + "; ";
		}
	}
}

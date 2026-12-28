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
 * the same pen through Android, draws and saves the stroke, and is shown when the pen has rested.
 *
 * While the fast ink is on, the panel does not show what changes on the page under it: it is off
 * while a finger moves the page, a button acts or a window is open. Everything here runs on the
 * main thread. A call that fails on some model is noted and the page goes on alone.
 */
final class PaperInk {
	/** The pen rests this long: the page's own strokes take the place of the fast ones. */
	private static final long REST_MS = 900;
	/** After a finger, the page glides on a little. */
	private static final long FINGER_MS = 450;

	private final Context context;
	private final View over;
	private final View page;
	private final Handler main = new Handler(Looper.getMainLooper());
	private final boolean boox;
	private TouchHelper helper;
	private JSONObject state;
	private boolean on;
	private boolean asleep;
	private boolean finger;
	private boolean penDown;
	private boolean dirty;
	private boolean fast;
	private float maxPressure = 4096;
	private String error = "";
	/** Pen presses the page got from Android, and strokes the firmware read. */
	private int seen;
	private int seenAtStart;
	private int raw;
	private int replayed;
	private boolean replaying;
	private final List<float[]> stroke = new ArrayList<>();

	PaperInk(Context context, View over, View page, boolean force) {
		this.context = context;
		this.over = over;
		this.page = page;
		boox = force || OnyxInk.isBoox();
		if (!boox) return;
		guard("hidden api", () -> HiddenApiBypass.addHiddenApiExemptions(""));
		guard("rx", () -> RxManager.Builder.initAppContext(context.getApplicationContext()));
		guard("pressure", () -> {
			float max = EpdController.getMaxTouchPressure();
			if (max > 1) maxPressure = max;
		});
	}

	boolean works() {
		return boox;
	}

	/** For the line at the foot of the list: what to look at when something is wrong. */
	String about() {
		if (!boox) return "";
		return " · Boox " + android.os.Build.MODEL + " · " + raw + "/" + seen + "/" + replayed + (error.isEmpty() ? "" : " · " + error.trim());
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
		return state != null && state.optBoolean("on") && !asleep && !finger;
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
			if (helper == null) helper = TouchHelper.create(over, TouchHelper.FEATURE_SF_TOUCH_RENDER, callback);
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
			on = true;
			dirty = false;
		});
	}

	private void off() {
		dirty = false;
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
		dirty = true;
		show();
	}

	private final Runnable show = this::show;

	private void show() {
		main.removeCallbacks(show);
		if (!on || !dirty || penDown) return;
		dirty = false;
		guard("show", () -> {
			helper.setRawDrawingEnabled(false);
			page.postInvalidate();
			main.postDelayed(() -> {
				if (on && !penDown) guard("again", () -> {
					helper.setRawDrawingEnabled(true);
					helper.setRawDrawingRenderEnabled(true);
				});
			}, 60);
		});
	}

	private final Runnable fingerGone = () -> {
		finger = false;
		setFast(false);
		apply();
	};

	/** Every touch on its way to the page. */
	void onTouch(MotionEvent e) {
		int type = e.getToolType(0);
		int action = e.getActionMasked();
		boolean pen = type == MotionEvent.TOOL_TYPE_STYLUS || type == MotionEvent.TOOL_TYPE_ERASER;
		if (pen) {
			if (action == MotionEvent.ACTION_DOWN) {
				if (!replaying) seen++;
				penStarts();
			}
			if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) penEnds();
			return;
		}
		if (!boox || penDown) return;
		if (action == MotionEvent.ACTION_DOWN) {
			main.removeCallbacks(fingerGone);
			finger = true;
			off();
			setFast(true);
		} else if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
			main.removeCallbacks(fingerGone);
			main.postDelayed(fingerGone, FINGER_MS);
		}
	}

	private void penStarts() {
		penDown = true;
		main.removeCallbacks(show);
	}

	private void penEnds() {
		penDown = false;
		dirty = true;
		main.removeCallbacks(show);
		main.postDelayed(show, REST_MS);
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

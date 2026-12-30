package com.lyndilsaid.matita;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.util.Base64;
import android.util.Log;

import com.onyx.android.sdk.data.PenConstant;
import com.onyx.android.sdk.data.note.PenAttrs;
import com.onyx.android.sdk.data.note.PenTexture;
import com.onyx.android.sdk.data.note.ShapeCreateArgs;
import com.onyx.android.sdk.data.note.TiltConfig;
import com.onyx.android.sdk.data.note.TouchPoint;
import com.onyx.android.sdk.device.Device;
import com.onyx.android.sdk.pen.NeoCharcoalPenV2Wrapper;
import com.onyx.android.sdk.pen.PenRenderArgs;
import com.onyx.android.sdk.pen.TouchHelper;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;

/**
 * Draws a saved pencil stroke with Onyx's own pencil, the one the firmware draws live. The page
 * shows this picture, so the stroke does not change when the pen lifts: the Boox's own notes do
 * the same. It only draws: what is saved are the stroke's points.
 */
final class PencilDraw {
	/** Larger pictures than this (pixels) are left to the page. */
	private static final int LARGEST = 6_000_000;
	private final SharedPreferences kept;
	private final InkLog log;
	private final InkLog.Times times = new InkLog.Times();
	/** What the firmware read of the last strokes: [x, y, pressure 0–1, tiltX, tiltY]. */
	private final ArrayDeque<List<float[]>> read = new ArrayDeque<>();
	private boolean works;
	private boolean tried;
	private int same;
	private int fromSaved;
	private String error = "";
	private String tilts = "";

	PencilDraw(Context context, boolean boox, InkLog log) {
		this.log = log;
		kept = context.getSharedPreferences("ink", 0);
		// The first drawing took the app down with it: never again on this tablet.
		works = boox && !kept.getBoolean("pencilTrying", false);
		if (boox && !works) log.add("matita Onyx spenta: la prima prova ha chiuso l'app");
	}

	/** On the main thread: it must not wait for a drawing under way. */
	void read(List<float[]> stroke) {
		if (stroke.size() < 2) return;
		synchronized (read) {
			read.addLast(stroke);
			if (read.size() > 24) read.removeFirst();
		}
	}

	/** The firmware's own points of this stroke, when it is one just written. */
	private List<float[]> readOf(List<float[]> s) {
		float[] a = s.get(0);
		float[] b = s.get(s.size() - 1);
		synchronized (read) {
			for (java.util.Iterator<List<float[]>> i = read.descendingIterator(); i.hasNext(); ) {
				List<float[]> r = i.next();
				if (near(a, r.get(0)) && near(b, r.get(r.size() - 1))) return r;
			}
		}
		return null;
	}

	private static boolean near(float[] a, float[] b) {
		return Math.hypot(a[0] - b[0], a[1] - b[1]) < 6;
	}

	/**
	 * json: { pts: [x, y, pressure, …] in screen pixels, tilt: [x, y, …] in degrees, width }.
	 * Returns "left,top,width,height;" and how black each pixel is (bytes, base64), "" when it cannot.
	 */
	synchronized String draw(String json) {
		if (!works) return "";
		long t0 = System.nanoTime();
		try {
			JSONObject o = new JSONObject(json);
			JSONArray pts = o.getJSONArray("pts");
			JSONArray tilt = o.optJSONArray("tilt");
			float width = (float) o.getDouble("width");
			List<float[]> s = new ArrayList<>(pts.length() / 3);
			for (int i = 0, k = 0; i + 2 < pts.length(); i += 3, k += 2)
				s.add(new float[] { (float) pts.getDouble(i), (float) pts.getDouble(i + 1), (float) pts.getDouble(i + 2),
						tilt == null ? 0 : (float) tilt.optDouble(k, 0), tilt == null ? 0 : (float) tilt.optDouble(k + 1, 0) });
			if (s.isEmpty()) return "";
			List<float[]> own = readOf(s);
			if (own == null) fromSaved++;
			else {
				same++;
				float[] p = s.get(s.size() / 2);
				float[] q = own.get(own.size() / 2);
				tilts = "pagina " + Math.round(p[3]) + "/" + Math.round(p[4]) + ", Boox " + Math.round(q[3]) + "/" + Math.round(q[4]);
				s = own;
			}
			if (!tried) kept.edit().putBoolean("pencilTrying", true).commit();
			String out = picture(s, width);
			if (!tried) kept.edit().putBoolean("pencilTrying", false).apply();
			tried = true;
			times.add((System.nanoTime() - t0) / 1_000_000);
			return out;
		} catch (Throwable t) {
			Log.w(PaperActivity.TAG, "pencil", t);
			kept.edit().putBoolean("pencilTrying", false).apply();
			works = false;
			error = t.getClass().getSimpleName() + " " + t.getMessage();
			log.add("errore matita Onyx: " + error);
			return "";
		}
	}

	private static String picture(List<float[]> s, float width) {
		float l = Float.MAX_VALUE, t = Float.MAX_VALUE, r = -Float.MAX_VALUE, b = -Float.MAX_VALUE, flat = 0;
		for (float[] p : s) {
			l = Math.min(l, p[0]);
			t = Math.min(t, p[1]);
			r = Math.max(r, p[0]);
			b = Math.max(b, p[1]);
			flat = Math.max(flat, Math.min(1, (float) Math.hypot(p[3], p[4]) / 90));
		}
		// The side of a pencil held flat shades well past its width.
		float pad = width + 6 + (5 * width + 20) * flat * flat;
		int left = (int) Math.floor(l - pad);
		int top = (int) Math.floor(t - pad);
		int w = (int) Math.ceil(r + pad) - left;
		int h = (int) Math.ceil(b + pad) - top;
		if (w <= 0 || h <= 0 || (long) w * h > LARGEST) return "";
		Bitmap map = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
		try {
			Canvas canvas = new Canvas(map);
			canvas.translate(-left, -top);
			// The SDK changes the points it gets: new ones each time.
			List<TouchPoint> points = new ArrayList<>(s.size());
			for (int i = 0; i < s.size(); i++) {
				float[] p = s.get(i);
				points.add(new TouchPoint(p[0], p[1], p[2], width, Math.round(p[3]), Math.round(p[4]), i * 4L));
			}
			Paint paint = new Paint();
			paint.setColor(Color.BLACK);
			paint.setStrokeWidth(width);
			ShapeCreateArgs how = new ShapeCreateArgs().setMaxPressure(1f).setPenAttrs(new PenAttrs().setTexture(PenTexture.CHARCOAL_SHAPE_V2));
			boolean tiltOn = true;
			// How much this model's firmware minds the tilt.
			float[] set = Device.currentDevice().getStrokeParameters(TouchHelper.STROKE_STYLE_CHARCOAL_V2);
			if (set != null && set.length > 1) {
				tiltOn = set[0] != 0;
				how.setTiltConfig(new TiltConfig().setTiltEnabled(tiltOn).setTiltScale(set[1]));
			}
			PenRenderArgs args = new PenRenderArgs().setCanvas(canvas).setPaint(paint).setPoints(points).setColor(Color.BLACK).setStrokeWidth(width)
					.setTiltEnabled(tiltOn).setErase(false).setCreateArgs(how).setRenderMatrix(new Matrix()).setScreenMatrix(new Matrix());
			if (width <= PenConstant.CHARCOAL_SHAPE_DRAW_NORMAL_SCALE_WIDTH_THRESHOLD) NeoCharcoalPenV2Wrapper.drawNormalStroke(args);
			else NeoCharcoalPenV2Wrapper.drawBigStroke(args);
			int[] px = new int[w * h];
			map.getPixels(px, 0, w, 0, 0, w, h);
			return cut(px, w, h, left, top);
		} finally {
			map.recycle();
		}
	}

	/** Only the part with ink; how black: covered, and dark. */
	static String cut(int[] px, int w, int h, int left, int top) {
		int x0 = w, y0 = h, x1 = -1, y1 = -1;
		for (int y = 0, i = 0; y < h; y++)
			for (int x = 0; x < w; x++, i++) {
				int c = px[i];
				int light = (((c >> 16) & 255) * 3 + ((c >> 8) & 255) * 6 + (c & 255)) / 10;
				int black = (c >>> 24) * (255 - light) / 255;
				px[i] = black;
				if (black == 0) continue;
				if (x < x0) x0 = x;
				if (x > x1) x1 = x;
				if (y < y0) y0 = y;
				if (y > y1) y1 = y;
			}
		if (x1 < 0) return "";
		int cw = x1 - x0 + 1;
		int ch = y1 - y0 + 1;
		byte[] out = new byte[cw * ch];
		for (int y = 0; y < ch; y++) for (int x = 0; x < cw; x++) out[y * cw + x] = (byte) px[(y + y0) * w + x + x0];
		return (left + x0) + "," + (top + y0) + "," + cw + "," + ch + ";" + Base64.encodeToString(out, Base64.NO_WRAP);
	}

	synchronized String report() {
		return "Disegno definitivo: " + (works ? "matita Onyx, la stessa del tratto dal vivo" : "matita del plugin") + "\nTratti con i punti del Boox: " + same + ", con i punti salvati: " + fromSaved
				+ "\nTempo per disegnarne uno: " + times + (tilts.isEmpty() ? "" : "\nInclinazione dell'ultimo: " + tilts) + (error.isEmpty() ? "" : "\nErrore: " + error);
	}
}

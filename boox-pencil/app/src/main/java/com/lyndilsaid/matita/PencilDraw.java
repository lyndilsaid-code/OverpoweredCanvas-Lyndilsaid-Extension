package com.lyndilsaid.matita;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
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
import com.onyx.android.sdk.pen.NeoFountainPenWrapper;
import com.onyx.android.sdk.pen.NeoPen;
import com.onyx.android.sdk.pen.NeoPenRender;
import com.onyx.android.sdk.pen.PenRenderArgs;
import com.onyx.android.sdk.pen.TouchHelper;
import com.onyx.android.sdk.pen.utils.FountainShapes;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/**
 * Draws a saved stroke with Onyx's own pen, the one the firmware draws live. The page shows this
 * picture, so the stroke does not change when the pen lifts: the Boox's own notes do the same. The
 * firmware's ink is black or nothing, so the picture is too. It only draws: what is saved are the
 * stroke's points.
 */
final class PencilDraw {
	/** Larger pictures than this (pixels) are left to the page. */
	private static final int LARGEST = 6_000_000;
	private static final String[] PENS = { "pencil", "ballpoint", "fountain", "pen" };
	private final SharedPreferences kept;
	private final InkLog log;
	private final InkLog.Times times = new InkLog.Times();
	/** What the firmware read of the last strokes: [x, y, pressure 0–1, tiltX, tiltY, time in ms]. */
	private final ArrayDeque<List<float[]>> read = new ArrayDeque<>();
	private final boolean boox;
	/** Pens that failed, or took the app down, on this tablet; and those that have drawn already. */
	private final Set<String> broken = new HashSet<>();
	private final Set<String> tried = new HashSet<>();
	private final Map<String, Integer> drawn = new TreeMap<>();
	/** The firmware reads a stroke whose points are not here yet. */
	private boolean expected;
	/** Quarter turns from the page's tilt to the firmware's, learned from strokes that have both. */
	private int turn;
	private int same;
	private int fromSaved;
	private int strayed;
	private String error = "";
	private String tilts = "";

	PencilDraw(Context context, boolean boox, InkLog log) {
		this.log = log;
		kept = context.getSharedPreferences("ink", 0);
		this.boox = boox;
		turn = kept.getInt("tiltTurn", 1);
		// The first drawing took the app down with it: never again on this tablet.
		for (String pen : PENS) {
			if (!kept.getBoolean("trying." + pen, false)) continue;
			broken.add(pen);
			log.add(pen + " Onyx spenta: la prima prova ha chiuso l'app");
		}
	}

	/** The firmware begins a stroke. */
	void expect() {
		synchronized (read) {
			expected = true;
		}
	}

	/** On the main thread: it must not wait for a drawing under way. */
	void read(List<float[]> stroke) {
		synchronized (read) {
			expected = false;
			if (stroke.size() > 1) read.addLast(stroke);
			if (read.size() > 24) read.removeFirst();
			read.notifyAll();
		}
	}

	/** The firmware's own points of this stroke, when it is one just written. */
	private List<float[]> readOf(List<float[]> s) {
		float[] a = s.get(0);
		float[] b = s.get(s.size() - 1);
		synchronized (read) {
			List<float[]> found = find(a, b);
			if (found != null || !expected) return found;
			// The page may ask a moment before the firmware's last word. Once a stroke.
			expected = false;
			try {
				read.wait(50);
			} catch (InterruptedException e) {
				Thread.currentThread().interrupt();
			}
			return find(a, b);
		}
	}

	private List<float[]> find(float[] a, float[] b) {
		for (java.util.Iterator<List<float[]>> i = read.descendingIterator(); i.hasNext(); ) {
			List<float[]> r = i.next();
			if (near(a, r.get(0)) && near(b, r.get(r.size() - 1))) return r;
		}
		return null;
	}

	private static boolean near(float[] a, float[] b) {
		return Math.hypot(a[0] - b[0], a[1] - b[1]) < 6;
	}

	/**
	 * json: { pen, pts: [x, y, pressure, …] in screen pixels, tilt: [x, y, …] in degrees, width }.
	 * Returns "left,top,width,height;" and where it is black (bytes, base64), "" when it cannot.
	 */
	synchronized String draw(String json) {
		if (!boox) return "";
		long t0 = System.nanoTime();
		String pen = "";
		try {
			JSONObject o = new JSONObject(json);
			pen = o.optString("pen", "pencil");
			if (broken.contains(pen)) return "";
			JSONArray pts = o.getJSONArray("pts");
			JSONArray tilt = o.optJSONArray("tilt");
			float width = (float) o.getDouble("width");
			List<float[]> s = new ArrayList<>(pts.length() / 3);
			for (int i = 0, k = 0; i + 2 < pts.length(); i += 3, k += 2)
				s.add(new float[] { (float) pts.getDouble(i), (float) pts.getDouble(i + 1), (float) pts.getDouble(i + 2),
						tilt == null ? 0 : (float) tilt.optDouble(k, 0), tilt == null ? 0 : (float) tilt.optDouble(k + 1, 0) });
			if (s.isEmpty()) return "";
			List<float[]> own = readOf(s);
			if (own == null) {
				fromSaved++;
				for (float[] p : s) turned(p, turn);
				// Onyx's pen evens out sample by sample: with the page's, fewer than the firmware's, small
				// waves of the handwriting went flat (seen after a zoom, 0.9).
				if (!pen.equals("ballpoint") && !pen.equals("pencil")) s = Samples.dense(s, 1.5f);
			} else {
				same++;
				float[] p = s.get(s.size() / 2);
				float[] q = own.get(own.size() / 2);
				tilts = "pagina " + Math.round(p[3]) + "/" + Math.round(p[4]) + ", Boox " + Math.round(q[3]) + "/" + Math.round(q[4]);
				learnTurn(p, q);
				s = own;
			}
			boolean first = tried.add(pen);
			if (first) kept.edit().putBoolean("trying." + pen, true).commit();
			String out = picture(pen, s, width, own == null && !pen.equals("ballpoint") && !pen.equals("pencil"));
			if (pen.equals("pencil") && own != null && checks < CHECKS) checkGrain(s, width);
			if (first) kept.edit().putBoolean("trying." + pen, false).apply();
			drawn.merge(pen, 1, Integer::sum);
			times.add((System.nanoTime() - t0) / 1_000_000);
			return out;
		} catch (Throwable t) {
			Log.w(PaperActivity.TAG, "pencil", t);
			kept.edit().putBoolean("trying." + pen, false).apply();
			broken.add(pen);
			String what = pen + ": " + chain(t);
			error += (error.isEmpty() ? "" : "\n") + what;
			log.add("errore penna Onyx " + what);
			return "";
		}
	}

	/** The first error is often only a wrapper: each cause, and where it began. */
	private static String chain(Throwable t) {
		StringBuilder b = new StringBuilder();
		for (int i = 0; t != null && i < 5; i++, t = t.getCause()) {
			b.append(i == 0 ? "" : " <- ").append(t.getClass().getSimpleName()).append(' ').append(t.getMessage());
			StackTraceElement[] at = t.getStackTrace();
			for (int k = 0; k < Math.min(3, at.length); k++) b.append(k == 0 ? " @ " : ", ").append(at[k].getClassName()).append('.').append(at[k].getMethodName());
		}
		return b.toString();
	}

	private static void turned(float[] p, int turn) {
		for (int i = 0; i < turn; i++) {
			float x = p[3];
			p[3] = -p[4];
			p[4] = x;
		}
	}

	private void learnTurn(float[] page, float[] firmware) {
		if (Math.hypot(firmware[3], firmware[4]) < 12 || Math.hypot(page[3], page[4]) < 12) return;
		int best = turn;
		double least = Double.MAX_VALUE;
		for (int i = 0; i < 4; i++) {
			float[] p = page.clone();
			turned(p, i);
			double off = Math.hypot(p[3] - firmware[3], p[4] - firmware[4]);
			if (off >= least) continue;
			least = off;
			best = i;
		}
		if (best == turn) return;
		turn = best;
		kept.edit().putInt("tiltTurn", turn).apply();
	}

	private static final int CHECKS = 4;
	private int checks;
	private String grain = "";

	/**
	 * Is Onyx's grain the same each time a stroke is drawn, and wherever its picture begins? If not,
	 * no picture of it can equal the firmware's. Done aside, once the pen has rested a little.
	 */
	private void checkGrain(List<float[]> s, float width) {
		checks++;
		new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> new Thread(() -> {
			try {
				synchronized (this) {
					int[] box = box("pencil", s, width);
					if ((long) box[2] * box[3] > LARGEST / 4) return;
					int[] a = ink("pencil", s, width, box);
					int grey = 0, all = 0;
					for (int v : a) {
						if (v > 0) all++;
						if (v > 8 && v < 247) grey++;
					}
					int[] b = ink("pencil", s, width, box);
					int[] moved = ink("pencil", s, width, new int[] { box[0] - 7, box[1] - 3, box[2] + 7, box[3] + 3 });
					int[] c = new int[a.length];
					for (int y = 0; y < box[3]; y++) System.arraycopy(moved, (y + 3) * (box[2] + 7) + 7, c, y * box[2], box[2]);
					blackOnly(a);
					blackOnly(b);
					blackOnly(c);
					if (checks == 1) grain += sensitive(s, width, box, a);
					grain += "\n  spessore " + Math.round(width) + " px: ridisegnato uguale, granelli diversi " + different(a, b) + "%; con l'immagine spostata " + different(a, c)
							+ "%; punti grigi in origine " + (all == 0 ? 0 : 100 * grey / all) + "%";
				}
			} catch (Throwable t) {
				Log.w(PaperActivity.TAG, "grain", t);
				grain += "\n  controllo non riuscito: " + t.getClass().getSimpleName();
			}
		}).start(), 1500);
	}

	/** How much the grain minds each small change of what it is given: the live stroke had slightly other data. */
	private static String sensitive(List<float[]> s, float width, int[] box, int[] a) {
		StringBuilder b = new StringBuilder("\n  lo stesso tratto altre 4 volte:");
		for (int i = 0; i < 4; i++) b.append(' ').append(against(a, s, width, box)).append('%');
		String[] names = { "tempi regolari", "inclinazione +1°", "pressione a 2 cifre", "posizioni a 1 cifra", "spostato di mezzo punto", "senza il primo punto" };
		for (int k = 0; k < names.length; k++) {
			List<float[]> t = new ArrayList<>();
			for (int i = k == 5 ? 1 : 0; i < s.size(); i++) {
				float[] p = s.get(i).clone();
				if (k == 0) p[5] = i * 4;
				if (k == 1) p[3] += 1;
				if (k == 2) p[2] = Math.round(p[2] * 100) / 100f;
				if (k == 3) {
					p[0] = Math.round(p[0] * 10) / 10f;
					p[1] = Math.round(p[1] * 10) / 10f;
				}
				if (k == 4) p[0] += 0.5f;
				t.add(p);
			}
			b.append("\n  ").append(names[k]).append(": ").append(against(a, t, width, box)).append('%');
		}
		return b.toString();
	}

	private static int against(int[] a, List<float[]> s, float width, int[] box) {
		int[] b = ink("pencil", s, width, box);
		blackOnly(b);
		return different(a, b);
	}

	/** Black in only one of the two, out of the black in either, in hundredths. */
	static int different(int[] a, int[] b) {
		int one = 0, any = 0;
		for (int i = 0; i < a.length; i++) {
			if (a[i] == 0 && b[i] == 0) continue;
			any++;
			if (a[i] != b[i]) one++;
		}
		return any == 0 ? 0 : Math.round(100f * one / any);
	}

	/** Left, top, width and height of the picture a stroke needs. */
	private static int[] box(String pen, List<float[]> s, float width) {
		float l = Float.MAX_VALUE, t = Float.MAX_VALUE, r = -Float.MAX_VALUE, b = -Float.MAX_VALUE, flat = 0;
		for (float[] p : s) {
			l = Math.min(l, p[0]);
			t = Math.min(t, p[1]);
			r = Math.max(r, p[0]);
			b = Math.max(b, p[1]);
			if (pen.equals("pencil")) flat = Math.max(flat, Math.min(1, (float) Math.hypot(p[3], p[4]) / 90));
		}
		// The side of a pencil held flat shades well past its width.
		float pad = width + 6 + (5 * width + 20) * flat * flat;
		int left = (int) Math.floor(l - pad);
		int top = (int) Math.floor(t - pad);
		int w = (int) Math.ceil(r + pad) - left;
		int h = (int) Math.ceil(b + pad) - top;
		return new int[] { left, top, w, h };
	}

	private String picture(String pen, List<float[]> s, float width, boolean check) {
		int[] box = box(pen, s, width);
		int w = box[2];
		int h = box[3];
		if (w <= 0 || h <= 0 || (long) w * h > LARGEST) return "";
		int[] px = ink(pen, s, width, box);
		// Handwriting must stay what was written: a line that leaves its points is not shown, the page's own pen draws it.
		if (check && Samples.astray(s, px, box, 3) > 0.03f) {
			strayed++;
			return "";
		}
		return cut(px, w, h, box[0], box[1]);
	}

	/** How black each pixel of the box is, 0 to 255. */
	private static int[] ink(String pen, List<float[]> s, float width, int[] box) {
		int left = box[0];
		int top = box[1];
		int w = box[2];
		int h = box[3];
		Bitmap map = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
		try {
			Canvas canvas = new Canvas(map);
			canvas.translate(-left, -top);
			// The SDK changes the points it gets: new ones each time.
			List<TouchPoint> points = new ArrayList<>(s.size());
			for (int i = 0; i < s.size(); i++) {
				float[] p = s.get(i);
				points.add(new TouchPoint(p[0], p[1], p[2], width, Math.round(p[3]), Math.round(p[4]), p.length > 5 ? (long) p[5] : i * 4L));
			}
			Paint paint = new Paint();
			paint.setColor(Color.BLACK);
			paint.setStrokeWidth(width);
			if (pen.equals("ballpoint")) line(canvas, paint, s);
			else if (pen.equals("pencil")) charcoal(canvas, paint, points, width);
			else fountain(canvas, paint, points, width);
			int[] px = new int[w * h];
			map.getPixels(px, 0, w, 0, 0, w, h);
			// How black: covered, and dark.
			for (int i = 0; i < px.length; i++) {
				int c = px[i];
				int light = (((c >> 16) & 255) * 3 + ((c >> 8) & 255) * 6 + (c & 255)) / 10;
				px[i] = (c >>> 24) * (255 - light) / 255;
			}
			return px;
		} finally {
			map.recycle();
		}
	}

	/** The firmware's plain pen: the same width all along, no pressure. */
	private static void line(Canvas canvas, Paint paint, List<float[]> s) {
		Path path = new Path();
		path.moveTo(s.get(0)[0], s.get(0)[1]);
		for (float[] p : s) path.lineTo(p[0], p[1]);
		paint.setAntiAlias(false);
		paint.setStyle(Paint.Style.STROKE);
		paint.setStrokeCap(Paint.Cap.ROUND);
		paint.setStrokeJoin(Paint.Join.ROUND);
		canvas.drawPath(path, paint);
	}

	private static void fountain(Canvas canvas, Paint paint, List<TouchPoint> points, float width) {
		NeoPen pen = FountainShapes.INSTANCE.createNeoPenV2(width, NeoFountainPenWrapper.MIN_FOUNTAIN_PEN_WIDTH, 1f, 1f, 1f, 1f, null, false, null);
		if (pen == null) throw new IllegalStateException("no fountain pen");
		NeoPenRender render = new NeoPenRender(pen);
		try {
			// Its strokes are closed shapes.
			paint.setStyle(Paint.Style.FILL);
			paint.setStrokeWidth(0);
			render.render(canvas, paint, points);
		} finally {
			render.destroyPen();
		}
	}

	private static void charcoal(Canvas canvas, Paint paint, List<TouchPoint> points, float width) {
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
	}

	/** Black or nothing, with as much black in all as the greys had: grey[i] is a pixel's blackness. */
	static void blackOnly(int[] grey) {
		int[] many = new int[256];
		long sum = 0;
		for (int v : grey) {
			many[v]++;
			sum += v;
		}
		long wanted = Math.round(sum / 255.0);
		int from = 256;
		long have = 0;
		while (from > 1 && have + many[from - 1] / 2 < wanted) have += many[--from];
		for (int i = 0; i < grey.length; i++) grey[i] = grey[i] >= from ? 255 : 0;
	}

	/** Only the part with ink. */
	private static String cut(int[] px, int w, int h, int left, int top) {
		blackOnly(px);
		int x0 = w, y0 = h, x1 = -1, y1 = -1;
		for (int y = 0, i = 0; y < h; y++)
			for (int x = 0; x < w; x++, i++) {
				if (px[i] == 0) continue;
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
		return "Disegnati con le penne del Boox: " + drawn + "\nDisegnati dal plugin perché la penna del Boox dà errore: " + (broken.isEmpty() ? "nessuna penna" : broken) + "\nTratti con i punti del Boox: " + same + ", con i punti salvati: " + fromSaved + "\nLasciati alla penna del plugin perché la forma cambiava: " + strayed
				+ "\nTempo per disegnarne uno: " + times + (grain.isEmpty() ? "" : "\nGrana della matita del Boox:" + grain) + (tilts.isEmpty() ? "" : "\nInclinazione dell'ultimo: " + tilts) + (error.isEmpty() ? "" : "\nErrore: " + error);
	}
}

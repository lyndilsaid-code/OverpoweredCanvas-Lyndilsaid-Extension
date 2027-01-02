package com.lyndilsaid.matita;

import java.util.Arrays;

/**
 * Draws the pencil, the same way while the pen moves and when the page is drawn again: every point
 * adds the marks between it and the one before, and no mark is ever changed later. So the stroke
 * under the pen already is the final one.
 *
 * Two sheets of darkness (0..255): what is finished and the pass being drawn. Inside a pass the
 * darkest mark wins (going slowly does not darken); passes over each other add up, whether the pen
 * was lifted in between or only went away and came back. What is seen comes from comparing the
 * darkness with the paper's tooth.
 */
public final class PencilEngine {
	public static final int INK = 0xFF000000;
	public static final int PAPER = 0xFFFFFFFF;

	public final int width;
	public final int height;
	private final float pxPerMm;
	private final byte[] done;
	private final byte[] live;
	/** How far the stroke had come when it last touched each point: it tells a new pass from the same one. */
	private final float[] touched;
	private float way;
	private Paper paper;
	/** Black points only; otherwise the points have grey edges (for ordinary screens). */
	private boolean mono = true;

	/** Where the paper's grain begins. */
	private int anchorX, anchorY;

	private PencilSettings pen;
	private int points;
	private float px, py, pp, pt, pa;
	private float mx, my, mp, mt, ma;
	private float left;
	private Area strokeArea = new Area();

	public PencilEngine(int width, int height, float pxPerMm, Paper paper) {
		this.width = width;
		this.height = height;
		this.pxPerMm = pxPerMm;
		this.paper = paper;
		done = new byte[width * height];
		live = new byte[width * height];
		touched = new float[width * height];
	}

	public void setPaper(Paper paper) {
		this.paper = paper;
	}

	public void setMono(boolean mono) {
		this.mono = mono;
	}

	/** The grain goes with the stroke: the same wherever on the sheet, or on a picture of its own, it is drawn. */
	public void anchor(int x, int y) {
		anchorX = x;
		anchorY = y;
	}

	/** Takes away all ink of an area, between strokes. */
	public void clear(Area a) {
		for (int y = Math.max(0, a.top); y < Math.min(height, a.bottom); y++) {
			int from = y * width + Math.max(0, a.left);
			int to = y * width + Math.min(width, a.right);
			if (to <= from) continue;
			Arrays.fill(done, from, to, (byte) 0);
			Arrays.fill(live, from, to, (byte) 0);
		}
	}

	public void clear() {
		Arrays.fill(done, (byte) 0);
		Arrays.fill(live, (byte) 0);
		strokeArea = new Area();
		points = 0;
	}

	public void begin(PencilSettings settings) {
		pen = settings;
		points = 0;
		left = 0;
		way = 0;
		strokeArea = new Area();
	}

	/** Adds a point of the pen and returns what changed. */
	public Area add(float x, float y, float pressure, float tilt, float azimuth) {
		Area dirty = new Area();
		if (points == 0) {
			px = mx = x;
			py = my = y;
			pp = mp = pressure;
			pt = mt = tilt;
			pa = ma = azimuth;
			mark(x, y, pressure, tilt, azimuth, 0, dirty);
		} else {
			// Digitizers jump between pressure steps: ease towards the new value.
			float p = pp + (pressure - pp) * 0.6f;
			float t = pt + (tilt - pt) * 0.5f;
			float a = pa + turn(azimuth - pa) * 0.5f;
			curve((px + x) / 2, (py + y) / 2, (pp + p) / 2, (pt + t) / 2, pa + turn(a - pa) / 2, dirty);
			px = x;
			py = y;
			pp = p;
			pt = t;
			pa = a;
		}
		points++;
		strokeArea.add(dirty);
		return dirty;
	}

	/** Ends the stroke: the last half step, then it joins the finished ones (looks the same). */
	public Area end() {
		Area dirty = new Area();
		if (points > 1) curve(px, py, pp, pt, pa, dirty);
		strokeArea.add(dirty);
		if (!strokeArea.isEmpty()) {
			for (int y = strokeArea.top; y < strokeArea.bottom; y++) {
				int row = y * width;
				for (int x = strokeArea.left; x < strokeArea.right; x++) {
					int i = row + x;
					int s = live[i] & 0xFF;
					if (s == 0) continue;
					done[i] = (byte) over(done[i] & 0xFF, s);
					live[i] = 0;
				}
			}
		}
		strokeArea = new Area();
		points = 0;
		return dirty;
	}

	public Area draw(Stroke s) {
		Area all = new Area();
		begin(s.settings);
		for (int i = 0; i < s.size(); i++) {
			all.add(add(s.get(i, 0), s.get(i, 1), s.get(i, 2), s.get(i, 3), s.get(i, 4)));
		}
		all.add(end());
		return all;
	}

	/** The colours of an area, row by row, for a bitmap. */
	public void render(int l, int t, int r, int b, int[] out) {
		int k = 0;
		for (int y = t; y < b; y++) {
			int row = y * width;
			for (int x = l; x < r; x++) {
				int d = done[row + x] & 0xFF;
				int s = live[row + x] & 0xFF;
				if (s != 0) d = over(d, s);
				out[k++] = d == 0 ? PAPER : color(d, paper.at(x - anchorX, y - anchorY));
			}
		}
	}

	private int color(int dark, int threshold) {
		if (mono) return dark > threshold ? INK : PAPER;
		// The deeper the graphite goes into the tooth, the darker the point.
		int v = (dark - threshold) * 3 + 64;
		v = v < 0 ? 0 : Math.min(255, v);
		int ink = v * (110 + dark * 145 / 255) / 255;
		int g = 255 - ink;
		return 0xFF000000 | g << 16 | g << 8 | g;
	}

	/** Darkness of a stroke over another one. */
	private static int over(int below, int s) {
		return below + (255 - below) * s / 255;
	}

	private static float turn(float a) {
		while (a > Math.PI) a -= (float) (2 * Math.PI);
		while (a < -Math.PI) a += (float) (2 * Math.PI);
		return a;
	}

	/** Marks along the curve from the last middle point to this one, bending at the last pen point. */
	private void curve(float x, float y, float p, float t, float a, Area dirty) {
		float len = (float) (Math.hypot(px - mx, py - my) + Math.hypot(x - px, y - py));
		if (len > 0) {
			float step = Math.max(0.5f, tip(mp, mt) * 0.15f);
			float at = step - left;
			while (at <= len) {
				float u = at / len;
				float v = 1 - u;
				float cx = v * v * mx + 2 * v * u * px + u * u * x;
				float cy = v * v * my + 2 * v * u * py + u * u * y;
				mark(cx, cy, mp + (p - mp) * u, mt + (t - mt) * u, ma + turn(a - ma) * u, way + at, dirty);
				at += step;
			}
			left = len - (at - step);
			way += len;
		}
		mx = x;
		my = y;
		mp = p;
		mt = t;
		ma = a;
	}

	/** Width of the tip in pixels. */
	private float tip(float pressure, float tilt) {
		float w = pen.sizeMm * pxPerMm * (1 + pen.pressureSize * (pressure - 0.5f) * 1.4f);
		return Math.max(1.2f, w);
	}

	/** How far the pencil lies on its side, 0..1: nothing up to 25 degrees, full at 65. */
	private static float side(float tilt) {
		float s = (tilt - 0.44f) / 0.70f;
		return s <= 0 ? 0 : s >= 1 ? 1 : s * s * (3 - 2 * s);
	}

	private float darkness(float pressure, float side) {
		float p = Math.max(0, Math.min(1, pressure));
		// Without pressure a stroke is mid dark; with it, from faint to the darkest.
		float curve = (float) Math.pow(p, 1.2);
		float d = pen.maxDark * ((1 - pen.pressureDark) * 0.65f + pen.pressureDark * (0.12f + 0.88f * curve));
		return d * (1 - 0.45f * side * pen.tilt);
	}

	/** One touch of the tip: an ellipse, long towards the pencil's body when it lies on its side. */
	private void mark(float x, float y, float pressure, float tilt, float azimuth, float at, Area dirty) {
		float side = side(tilt);
		float minor = tip(pressure, tilt) / 2;
		float major = minor * (1 + side * pen.tilt * 9);
		float cos = (float) Math.cos(azimuth);
		float sin = (float) Math.sin(azimuth);
		// The side touches the paper from the tip towards the body.
		float cx = x + cos * (major - minor);
		float cy = y + sin * (major - minor);
		float ex = (float) Math.sqrt(major * major * cos * cos + minor * minor * sin * sin) + 1;
		float ey = (float) Math.sqrt(major * major * sin * sin + minor * minor * cos * cos) + 1;
		int l = Math.max(0, (int) Math.floor(cx - ex));
		int t = Math.max(0, (int) Math.floor(cy - ey));
		int r = Math.min(width, (int) Math.ceil(cx + ex) + 1);
		int b = Math.min(height, (int) Math.ceil(cy + ey) + 1);
		if (r <= l || b <= t) return;
		float dark = darkness(pressure, side) * 255;
		// From here to the edge the mark fades; never less than a pixel, or thin lines get steps.
		float fade = Math.max(1 / minor, 0.15f + 0.7f * Math.max(pen.softness, side));
		fade = Math.min(1, fade);
		// Away for more than the tip's width and a half: the pen comes back over its own line.
		float away = at - Math.max(4, minor * 3);
		for (int yy = t; yy < b; yy++) {
			int row = yy * width;
			float dy = yy + 0.5f - cy;
			for (int xx = l; xx < r; xx++) {
				float dx = xx + 0.5f - cx;
				float u = (dx * cos + dy * sin) / major;
				float v = (dy * cos - dx * sin) / minor;
				float q = u * u + v * v;
				if (q >= 1) continue;
				float edge = (1 - (float) Math.sqrt(q)) / fade;
				int d = (int) (edge >= 1 ? dark : dark * edge * (2 - edge));
				int i = row + xx;
				int s = live[i] & 0xFF;
				if (s != 0 && touched[i] < away) {
					done[i] = (byte) over(done[i] & 0xFF, s);
					live[i] = (byte) d;
				} else if (d > s) live[i] = (byte) d;
				touched[i] = at;
			}
		}
		dirty.add(l, t, r, b);
	}
}

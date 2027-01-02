package com.lyndilsaid.matita;

import java.util.ArrayList;
import java.util.List;

/** A stroke's samples: [x, y, pressure, tiltX, tiltY, …]. */
final class Samples {
	private Samples() {}

	/** The same line through the same samples, with more of them: none further than `step` from the next. */
	static List<float[]> dense(List<float[]> s, float step) {
		List<float[]> out = new ArrayList<>();
		int n = s.size();
		for (int i = 0; i < n - 1; i++) {
			float[] a = s.get(i), b = s.get(i + 1);
			float[] before = s.get(Math.max(0, i - 1)), after = s.get(Math.min(n - 1, i + 2));
			out.add(a);
			double len = Math.hypot(b[0] - a[0], b[1] - a[1]);
			int parts = (int) Math.min(40, Math.ceil(len / step));
			double la = Math.hypot(a[0] - before[0], a[1] - before[1]), lb = Math.hypot(after[0] - b[0], after[1] - b[1]);
			for (int k = 1; k < parts; k++) {
				float t = (float) k / parts;
				float[] p = new float[Math.min(a.length, b.length)];
				for (int c = 0; c < p.length; c++) p[c] = a[c] + (b[c] - a[c]) * t;
				for (int c = 0; c < 2; c++) {
					// Along the line's own way at both samples, as long as this piece.
					double ma = la + len == 0 ? 0 : (b[c] - before[c]) * len / (la + len);
					double mb = len + lb == 0 ? 0 : (after[c] - a[c]) * len / (len + lb);
					double t2 = t * t, t3 = t2 * t;
					p[c] = (float) ((2 * t3 - 3 * t2 + 1) * a[c] + (t3 - 2 * t2 + t) * ma + (3 * t2 - 2 * t3) * b[c] + (t3 - t2) * mb);
				}
				out.add(p);
			}
		}
		out.add(s.get(n - 1));
		return out;
	}

	/** The part of the samples (0 to 1) with no ink within `far` pixels. The first and last few may stay bare: a pen tapers there. */
	static float astray(List<float[]> s, int[] ink, int[] box, int far) {
		int out = 0, all = 0, end = Math.max(2, s.size() / 20);
		for (int i = end; i < s.size() - end; i++) {
			int x = Math.round(s.get(i)[0]) - box[0], y = Math.round(s.get(i)[1]) - box[1];
			boolean on = false;
			for (int dy = -far; dy <= far && !on; dy++)
				for (int dx = -far; dx <= far && !on; dx++) {
					int px = x + dx, py = y + dy;
					on = px >= 0 && py >= 0 && px < box[2] && py < box[3] && ink[py * box[2] + px] > 60;
				}
			all++;
			if (!on) out++;
		}
		return all == 0 ? 0 : (float) out / all;
	}
}

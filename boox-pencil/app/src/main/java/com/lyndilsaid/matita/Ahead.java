package com.lyndilsaid.matita;

/** Where the pen will be in a moment, from its last three points { ms, x, y, pressure }. */
final class Ahead {
	private Ahead() {}

	/** Null when it is not sure: the pen turns, slows down, lifts or hardly moves. */
	static float[] point(float[] a, float[] b, float[] c, float ms, float most) {
		// Points that came together may carry the same time.
		float t1 = Math.max(1, b[0] - a[0]), t2 = Math.max(1, c[0] - b[0]);
		float ux = (b[1] - a[1]) / t1, uy = (b[2] - a[2]) / t1;
		float vx = (c[1] - b[1]) / t2, vy = (c[2] - b[2]) / t2;
		float u = (float) Math.hypot(ux, uy), v = (float) Math.hypot(vx, vy);
		if (v < 0.15f || u < 0.15f) return null;
		// More than about 20 degrees off, or braking.
		if (ux * vx + uy * vy < 0.94f * u * v || v < 0.6f * u) return null;
		// It presses less and less: it is leaving the paper.
		if (c[3] < 0.85f * a[3]) return null;
		// The slower of the two, so a jump of one point does not throw the line far.
		float d = Math.min(most, Math.min(u, v) * ms);
		return new float[] { c[1] + vx / v * d, c[2] + vy / v * d };
	}
}

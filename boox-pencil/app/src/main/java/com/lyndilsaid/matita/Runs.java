package com.lyndilsaid.matita;

/**
 * Splits what just turned black into short straight lines, one pixel wide: the firmware's fast ink
 * only takes lines, so our grain reaches it this way.
 */
public final class Runs {
	private static final int START = 256;

	/** Four numbers a line: first pixel x, y, last pixel x, y (both included). */
	public int[] lines = new int[START];
	public int count;

	public void clear() {
		count = 0;
	}

	/** Adds the pixels of a w × h area, placed at (left, top), that were paper and are now ink. */
	public void add(int[] before, int[] now, int w, int h, int left, int top) {
		boolean across = pieces(before, now, w, h, 1, w) <= pieces(before, now, h, w, w, 1);
		int longSide = across ? w : h;
		int shortSide = across ? h : w;
		int step = across ? 1 : w;
		int next = across ? w : 1;
		for (int s = 0; s < shortSide; s++) {
			int from = -1;
			for (int k = 0; k <= longSide; k++) {
				boolean ink = k < longSide && isNew(before, now, s * next + k * step);
				if (ink && from < 0) from = k;
				if (ink || from < 0) continue;
				if (across) put(left + from, top + s, left + k - 1, top + s);
				else put(left + s, top + from, left + s, top + k - 1);
				from = -1;
			}
		}
	}

	private static int pieces(int[] before, int[] now, int longSide, int shortSide, int step, int next) {
		int n = 0;
		for (int s = 0; s < shortSide; s++) {
			boolean in = false;
			for (int k = 0; k < longSide; k++) {
				boolean ink = isNew(before, now, s * next + k * step);
				if (ink && !in) n++;
				in = ink;
			}
		}
		return n;
	}

	private static boolean isNew(int[] before, int[] now, int i) {
		return isInk(now[i]) && !isInk(before[i]);
	}

	private static boolean isInk(int color) {
		return (color & 0xFF) < 128;
	}

	private void put(int x1, int y1, int x2, int y2) {
		if (lines.length < (count + 1) * 4) lines = java.util.Arrays.copyOf(lines, lines.length * 2);
		int i = count++ * 4;
		lines[i] = x1;
		lines[i + 1] = y1;
		lines[i + 2] = x2;
		lines[i + 3] = y2;
	}
}

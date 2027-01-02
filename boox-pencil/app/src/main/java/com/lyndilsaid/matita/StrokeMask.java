package com.lyndilsaid.matita;

/** The black points of the stroke under the pen, one bit each: as numbers they filled the memory, and clearing it made the pen wait. */
final class StrokeMask {
	/** A finished stroke: its box and its points, row by row, eight in a byte. */
	static final class Cut {
		int left, top, width, height;
		byte[] bits;

		boolean has(int x, int y) {
			int i = (y - top) * width + x - left;
			return (bits[i >> 3] & 1 << (i & 7)) != 0;
		}
	}

	final int width;
	private final long[] bits;
	private Area area = new Area();

	StrokeMask(int width, int height) {
		this.width = width;
		bits = new long[(width * height >> 6) + 1];
	}

	void set(int x, int y) {
		int i = y * width + x;
		bits[i >> 6] |= 1L << i;
		area.add(x, y, x + 1, y + 1);
	}

	boolean has(int x, int y) {
		int i = y * width + x;
		return (bits[i >> 6] >>> i & 1) != 0;
	}

	/** What there is, and an empty mask after; null without ink. */
	Cut take() {
		if (area.isEmpty()) return null;
		Cut c = new Cut();
		c.left = area.left;
		c.top = area.top;
		c.width = area.right - area.left;
		c.height = area.bottom - area.top;
		c.bits = new byte[(c.width * c.height + 7) >> 3];
		for (int y = 0, k = 0; y < c.height; y++) {
			int i = (y + c.top) * width + c.left;
			for (int x = 0; x < c.width; x++, i++, k++) {
				if (bits[i >> 6] == 0) {
					// Nothing up to the end of this word.
					int skip = Math.min(63 - (i & 63), c.width - 1 - x);
					x += skip;
					i += skip;
					k += skip;
					continue;
				}
				if ((bits[i >> 6] >>> i & 1) != 0) c.bits[k >> 3] |= 1 << (k & 7);
			}
		}
		clear();
		return c;
	}

	void clear() {
		if (!area.isEmpty()) java.util.Arrays.fill(bits, area.top * width >> 6, ((area.bottom * width - 1) >> 6) + 1, 0);
		area = new Area();
	}
}

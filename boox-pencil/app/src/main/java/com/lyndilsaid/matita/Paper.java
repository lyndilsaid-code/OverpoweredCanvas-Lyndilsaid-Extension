package com.lyndilsaid.matita;

import java.util.Arrays;
import java.util.Random;

/**
 * The paper's tooth: a tile of thresholds fixed to the page. Graphite of darkness d blackens the
 * points whose threshold is below d. The thresholds are spread evenly, so a darkness of 30% is
 * 30% black points, whatever the grain looks like.
 */
public final class Paper {
	public static final int SIZE = 512;
	private static final int MASK = SIZE - 1;

	private final byte[] threshold = new byte[SIZE * SIZE];

	/**
	 * @param roughness 0 = smooth paper (an even spray of points), 1 = rough (the points gather on
	 *     the ridges)
	 * @param grain size of the ridges in pixels, about 1..6
	 */
	public Paper(float roughness, float grain) {
		Random random = new Random(20261227L);
		int n = SIZE * SIZE;
		float[] white = new float[n];
		for (int i = 0; i < n; i++) white[i] = random.nextFloat() - 0.5f;
		// Even spray: white noise without its slow parts, so the points keep apart.
		float[] slow = blur(white, 1);
		float[] fine = new float[n];
		for (int i = 0; i < n; i++) fine[i] = white[i] - slow[i];
		for (int i = 0; i < n; i++) white[i] = random.nextFloat() - 0.5f;
		int r = Math.max(1, Math.round(grain));
		float[] ridges = blur(white, r);
		// Larger, weaker unevenness: paper is never the same all over.
		for (int i = 0; i < n; i++) white[i] = random.nextFloat() - 0.5f;
		float[] sheet = blur(blur(white, r * 4), r * 4);
		normalize(fine);
		normalize(ridges);
		normalize(sheet);
		final float[] height = new float[n];
		for (int i = 0; i < n; i++) {
			height[i] = fine[i] * (1 - 0.6f * roughness) + ridges[i] * roughness + sheet[i] * 0.12f * roughness;
		}
		equalize(height);
	}

	/** The threshold at a point of the page, 0..255. */
	int at(int x, int y) {
		return threshold[(y & MASK) * SIZE + (x & MASK)] & 0xFF;
	}

	private void equalize(float[] height) {
		float[] sorted = height.clone();
		Arrays.sort(sorted);
		float[] steps = new float[256];
		for (int i = 0; i < 256; i++) steps[i] = sorted[(int) ((long) i * sorted.length / 256)];
		for (int i = 0; i < height.length; i++) {
			int k = Arrays.binarySearch(steps, height[i]);
			if (k < 0) k = Math.max(0, -k - 2);
			threshold[i] = (byte) k;
		}
	}

	private static void normalize(float[] v) {
		double sum = 0;
		double squares = 0;
		for (float f : v) {
			sum += f;
			squares += f * f;
		}
		double mean = sum / v.length;
		double sd = Math.sqrt(Math.max(1e-12, squares / v.length - mean * mean));
		for (int i = 0; i < v.length; i++) v[i] = (float) ((v[i] - mean) / sd);
	}

	/** Box blur that wraps around the edges, so the tile repeats without a seam. */
	private static float[] blur(float[] in, int r) {
		float[] across = new float[in.length];
		float[] out = new float[in.length];
		float k = 1f / (2 * r + 1);
		for (int y = 0; y < SIZE; y++) {
			for (int x = 0; x < SIZE; x++) {
				float s = 0;
				for (int d = -r; d <= r; d++) s += in[y * SIZE + ((x + d) & MASK)];
				across[y * SIZE + x] = s * k;
			}
		}
		for (int y = 0; y < SIZE; y++) {
			for (int x = 0; x < SIZE; x++) {
				float s = 0;
				for (int d = -r; d <= r; d++) s += across[((y + d) & MASK) * SIZE + x];
				out[y * SIZE + x] = s * k;
			}
		}
		return out;
	}
}

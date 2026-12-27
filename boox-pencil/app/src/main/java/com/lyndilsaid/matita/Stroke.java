package com.lyndilsaid.matita;

import java.util.Arrays;

/** What the pen did: x, y, pressure (0..1), tilt and azimuth (radians), five numbers per point. */
public final class Stroke {
	public static final int STEP = 5;

	public final PencilSettings settings;
	/** Drawn with Onyx's own charcoal instead of ours. */
	public final boolean onyx;
	private float[] data = new float[STEP * 64];
	private int count;

	public Stroke(PencilSettings settings, boolean onyx) {
		this.settings = settings.copy();
		this.onyx = onyx;
	}

	public void add(float x, float y, float pressure, float tilt, float azimuth) {
		int at = count * STEP;
		if (at + STEP > data.length) data = Arrays.copyOf(data, data.length * 2);
		data[at] = x;
		data[at + 1] = y;
		data[at + 2] = pressure;
		data[at + 3] = tilt;
		data[at + 4] = azimuth;
		count++;
	}

	public int size() {
		return count;
	}

	public float get(int point, int field) {
		return data[point * STEP + field];
	}
}

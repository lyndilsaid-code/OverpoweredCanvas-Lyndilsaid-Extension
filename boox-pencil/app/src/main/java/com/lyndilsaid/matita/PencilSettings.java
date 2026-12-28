package com.lyndilsaid.matita;

/** One pencil. A stroke keeps the copy it was drawn with, so later changes never touch it. */
public final class PencilSettings {
	/** Width of the upright tip, millimetres. */
	public float sizeMm = 0.9f;
	/** How much pressure darkens the stroke: 0 = not at all, 1 = from almost nothing to full. */
	public float pressureDark = 0.8f;
	/** The darkest the pencil gets at full pressure, 0..1. */
	public float maxDark = 0.9f;
	/** How much pressure widens the stroke, 0..1. */
	public float pressureSize = 0.3f;
	/** How much a tilted pencil shades with its side, 0..1. */
	public float tilt = 0.7f;
	/** How soft the edge is, 0 = sharp pencil, 1 = crumbling charcoal. */
	public float softness = 0.5f;

	public PencilSettings copy() {
		PencilSettings s = new PencilSettings();
		s.sizeMm = sizeMm;
		s.pressureDark = pressureDark;
		s.maxDark = maxDark;
		s.pressureSize = pressureSize;
		s.tilt = tilt;
		s.softness = softness;
		return s;
	}
}

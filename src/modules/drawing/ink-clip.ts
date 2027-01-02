import type { Stroke } from "../../data/schema";
import type { InkPoint } from "../../geometry/ink";

/** Strokes copied with the lasso, for every canvas of this window: board units, round their middle. */
export interface InkClip {
	strokes: { points: InkPoint[]; style: Stroke; size: number; grain?: number }[];
	width: number;
	height: number;
	/** Screen pixels for a board unit when they were copied. */
	zoom: number;
}

export const inkClip: { now: InkClip | null } = { now: null };

/** `strokes`: points and widths in some view's units; `unit`: board units in one of them. */
export function clipOf(strokes: { points: InkPoint[]; style: Stroke; size: number; grain?: number }[], unit: number, scale: number): InkClip | null {
	let [l, t, r, b] = [Infinity, Infinity, -Infinity, -Infinity];
	for (const s of strokes)
		for (const p of s.points) {
			l = Math.min(l, p.x);
			t = Math.min(t, p.y);
			r = Math.max(r, p.x);
			b = Math.max(b, p.y);
		}
	if (!(r >= l)) return null;
	const [cx, cy] = [(l + r) / 2, (t + b) / 2];
	return {
		strokes: strokes.map((s) => ({ style: s.style, size: s.size * unit, ...(s.grain ? { grain: s.grain * unit } : {}), points: s.points.map((p) => ({ ...p, x: (p.x - cx) * unit, y: (p.y - cy) * unit })) })),
		width: (r - l) * unit,
		height: (b - t) * unit,
		zoom: scale / unit,
	};
}

/**
 * View units for a board unit when pasting: the size it has on the paper, unless that would be a
 * speck or far larger than the view here (an endless zoom): then as large on screen as it was copied.
 */
export function pasteScale(clip: InkClip, unit: number, scale: number, view: { width: number; height: number }): number {
	const k = 1 / unit;
	const side = Math.max(clip.width, clip.height) * k * scale;
	return side < 16 || side > 1.5 * Math.max(view.width, view.height) ? clip.zoom / scale : k;
}

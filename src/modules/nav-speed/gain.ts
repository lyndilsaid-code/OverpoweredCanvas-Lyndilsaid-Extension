/**
 * Navigation speed: the math (pure). A gesture is sped up by moving the fingers the views see
 * ("fake" positions) further than the real ones, so every view (the core's board and ours) zooms
 * and pans faster without knowing about it.
 */

export interface Pt {
	x: number;
	y: number;
}

/** The speeds offered on the bar (the setting itself can be anything in range). */
export const SPEEDS = [0.5, 1, 1.5, 2, 3, 4] as const;
export const MIN_SPEED = 0.5;
export const MAX_SPEED = 8;
export const DEFAULT_SPEED = 1;

export const clampSpeed = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? Math.min(MAX_SPEED, Math.max(MIN_SPEED, Math.round(v * 100) / 100)) : DEFAULT_SPEED);

/** "×1.5", the bar's label. */
export const speedLabel = (k: number): string => `×${Number(k.toFixed(2))}`;

/** One finger: it moves `k` times as far from where the gesture (re)started. */
export function panFake(real0: Pt, fake0: Pt, real: Pt, k: number): Pt {
	return { x: fake0.x + k * (real.x - real0.x), y: fake0.y + k * (real.y - real0.y) };
}

/**
 * Two fingers: the middle moves as the fingers do and the distance between them grows or shrinks
 * as `ratio ** k` (a pinch that doubles the distance zooms 2 ** k). Turning stays as it is. Starts
 * from the fake positions the views saw when the pinch started, so nothing jumps.
 */
export function pinchFake(a0: Pt, b0: Pt, fa0: Pt, fb0: Pt, a: Pt, b: Pt, k: number): [Pt, Pt] {
	const d0 = Math.hypot(b0.x - a0.x, b0.y - a0.y) || 1;
	const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
	const turn = Math.atan2(b.y - a.y, b.x - a.x) - Math.atan2(b0.y - a0.y, b0.x - a0.x);
	const scale = (d / d0) ** k;
	const vx = fb0.x - fa0.x;
	const vy = fb0.y - fa0.y;
	const cos = Math.cos(turn);
	const sin = Math.sin(turn);
	const hx = ((vx * cos - vy * sin) * scale) / 2;
	const hy = ((vx * sin + vy * cos) * scale) / 2;
	// The middle follows the fingers as they are: sped up, every small sway of a pinch moved the
	// view sideways and a zoom looked like a pan (5 Dec). Only the zoom is faster.
	const mid = panFake({ x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 }, { x: (fa0.x + fb0.x) / 2, y: (fa0.y + fb0.y) / 2 }, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, 1);
	return [
		{ x: mid.x - hx, y: mid.y - hy },
		{ x: mid.x + hx, y: mid.y + hy },
	];
}

/** A zoom factor sped up: 1.25 at speed 2 is 1.5625. */
export const fasterFactor = (factor: number, k: number): number => factor ** k;

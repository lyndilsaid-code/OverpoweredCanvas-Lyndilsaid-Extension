/**
 * Freehand ink geometry (pure, unit-tested): stroke outlines (perfect-freehand), hit testing,
 * partial erasing, lasso selection, transforms and shape recognition.
 */
import { getStroke, getStrokeOutlinePoints, getStrokePoints } from "perfect-freehand";
import type { StrokeTool } from "../data/schema";

export interface InkPoint {
	x: number;
	y: number;
	/** 0–1. */
	p: number;
	tiltX?: number;
	tiltY?: number;
}

export interface BrushPreset {
	thinning: number;
	smoothing: number;
	streamline: number;
	opacity: number;
	/** Pressure from the device, or simulated from speed. */
	simulatePressure: boolean;
	/** How much stylus tilt widens the stroke (pencil shading). */
	tiltWidth: number;
}

export const BRUSHES: Record<StrokeTool, BrushPreset> = {
	pen: { thinning: 0.6, smoothing: 0.5, streamline: 0.5, opacity: 1, simulatePressure: false, tiltWidth: 0.2 },
	pencil: { thinning: 0.75, smoothing: 0.3, streamline: 0.3, opacity: 0.85, simulatePressure: false, tiltWidth: 1.5 },
	marker: { thinning: 0, smoothing: 0.6, streamline: 0.6, opacity: 1, simulatePressure: false, tiltWidth: 0 },
	highlighter: { thinning: 0, smoothing: 0.7, streamline: 0.7, opacity: 0.35, simulatePressure: false, tiltWidth: 0 },
	// Writing pens. A fountain pen's line swells with pressure and with the direction (its nib is
	// wider across than along); a ballpoint draws an even, thin line that changes only a little.
	fountain: { thinning: 0.7, smoothing: 0.4, streamline: 0.35, opacity: 1, simulatePressure: false, tiltWidth: 0 },
	ballpoint: { thinning: 0.2, smoothing: 0.35, streamline: 0.3, opacity: 1, simulatePressure: false, tiltWidth: 0 },
};

/** The fountain pen's nib: lines going this way (down-right, 45°) are the thinnest. */
const NIB_ANGLE = Math.PI / 4;

/**
 * The fountain pen's pressure along the stroke: the pen's own pressure times how wide the nib
 * meets the paper going that way (from a few points around, so a shaky hand does not flicker).
 */
function nibPressure(points: InkPoint[], brush: BrushPreset): number[] {
	const n = points.length;
	return points.map((p, i) => {
		const a = points[Math.max(0, i - 2)]!;
		const b = points[Math.min(n - 1, i + 2)]!;
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		const across = dx === 0 && dy === 0 ? 0.7 : Math.abs(Math.sin(Math.atan2(dy, dx) - NIB_ANGLE));
		return Math.min(1, Math.max(0.05, pressure(p, brush) * (0.35 + 0.9 * across)));
	});
}

/** Flat [x, y, p, …] → points. */
export function unpack(pts: number[], tilt?: number[]): InkPoint[] {
	const out: InkPoint[] = [];
	for (let i = 0, k = 0; i + 2 < pts.length; i += 3, k += 2) {
		const point: InkPoint = { x: pts[i]!, y: pts[i + 1]!, p: pts[i + 2]! };
		if (tilt && tilt.length > k + 1) {
			point.tiltX = tilt[k]!;
			point.tiltY = tilt[k + 1]!;
		}
		out.push(point);
	}
	return out;
}

const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

/** Points → flat arrays (rounded to keep files small; `digits` after the point for the positions). */
export function pack(points: InkPoint[], digits = 1): { pts: number[]; tilt?: number[] } {
	const pts: number[] = [];
	const tilt: number[] = [];
	let hasTilt = false;
	for (const p of points) {
		pts.push(round(p.x, digits), round(p.y, digits), round(Math.min(1, Math.max(0, p.p)), 2));
		tilt.push(round(p.tiltX ?? 0, 0), round(p.tiltY ?? 0, 0));
		if (p.tiltX || p.tiltY) hasTilt = true;
	}
	return hasTilt ? { pts, tilt } : { pts };
}

/** Effective pressure: device pressure, widened by tilt for brushes that shade. */
function pressure(p: InkPoint, brush: BrushPreset): number {
	const t = Math.min(1, Math.hypot(p.tiltX ?? 0, p.tiltY ?? 0) / 90);
	return Math.min(1, Math.max(0.05, p.p * (1 + t * brush.tiltWidth)));
}

/**
 * Without the stretches traced twice: iPads sometimes repeat the last samples of the pen, so the line
 * jumps back and runs over itself (see core/pen-samples.ts; strokes drawn before still hold them).
 */
export function withoutRepeats(points: InkPoint[]): InkPoint[] {
	const out: InkPoint[] = [];
	for (let i = 0; i < points.length; ) {
		const p = points[i]!;
		let skip = 0;
		for (let n = Math.min(40, out.length, points.length - i); n >= 2 && !skip; n--) {
			const from = out.length - n;
			// Back at an earlier point, and then the very same way again (a pen at rest repeats itself too).
			if (out[from]!.x !== p.x || out[from]!.y !== p.y) continue;
			let k = 1;
			while (k < n && out[from + k]!.x === points[i + k]!.x && out[from + k]!.y === points[i + k]!.y) k++;
			if (k === n) skip = n;
		}
		if (skip) i += skip;
		else {
			out.push(p);
			i++;
		}
	}
	return out.length === points.length ? points : out;
}

/** The grid a stroke's samples lie on (a pen reported in whole pixels), or 0 when there is none. */
export function sampleGrid(points: readonly { x: number; y: number }[], size: number): number {
	const steps: number[] = [];
	for (let i = 1; i < points.length; i++) {
		for (const d of [Math.abs(points[i]!.x - points[i - 1]!.x), Math.abs(points[i]!.y - points[i - 1]!.y)]) if (d > 0.05) steps.push(d);
	}
	if (steps.length < 6) return 0;
	steps.sort((a, b) => a - b);
	const g = steps[Math.floor(steps.length * 0.1)]!;
	// Far apart, the samples are corners somebody meant, not a hand moving over pixels.
	if (g > Math.max(1.5, size * 0.6)) return 0;
	const off = 0.12 * g + 0.06;
	const on = steps.filter((d) => d > g * 6 || Math.abs(d - Math.round(d / g) * g) <= off).length;
	return on >= steps.length * 0.85 ? g : 0;
}

/** How many samples on either side the pixel steps are evened out over. */
const REACH = 5;
/**
 * Weights that fit a parabola to the samples around one (Savitzky-Golay), from the sample outwards, for
 * 0 to REACH samples on either side. A plain average pulls every bend inwards: small letters came out
 * smaller and their points rounded (28 Dec). A parabola keeps the bend.
 */
const FIT = Array.from({ length: REACH + 1 }, (_, m) =>
	// With one neighbor on either side a parabola goes through all three: nothing would change.
	m === 1 ? [0.5, 0.25] : Array.from({ length: m + 1 }, (_, i) => (3 * (3 * m * m + 3 * m - 1 - 5 * i * i)) / ((2 * m + 3) * (2 * m + 1) * (2 * m - 1))),
);
/** The two halves around a sample turning more than this (radians): the pen turned back there. */
const TURN_BACK = 1.6;

/**
 * Takes the pixel steps out of a stroke as drawn: tablets report the pen in whole pixels, a staircase
 * that shows as many small strokes once zoomed into. Each point may move only as far as that rounding
 * did (half a pixel), so the line stays the one that was drawn and its corners stay corners. Where the
 * pen went fast the samples are far apart and there is no staircase: those stay exactly where they are.
 * A point depends only on the few samples around it (what is drawn stays while the pen goes on), and
 * no sample is left out.
 */
export function withoutSteps(points: InkPoint[], size: number): InkPoint[] {
	const grid = sampleGrid(points, size);
	if (!grid) return points;
	const from: InkPoint[] = [];
	for (const p of points) {
		const last = from[from.length - 1];
		if (last && Math.abs(last.x - p.x) < 0.01 && Math.abs(last.y - p.y) < 0.01) last.p = Math.max(last.p, p.p);
		else from.push({ ...p });
	}
	const n = from.length;
	if (n < 3) return from;
	const half = grid * 0.5;
	/** From one sample to the next is a pixel step or two (not a stretch written fast). */
	const near = from.map((p, i) => i > 0 && Math.hypot(p.x - from[i - 1]!.x, p.y - from[i - 1]!.y) <= grid * 3);
	/** How many samples on either side count, for each one: as many on both, and not past a turn back. */
	const reach = from.map((p, i) => {
		let r = 0;
		while (r < REACH && i - r > 0 && i + r < n - 1 && near[i - r] && near[i + r + 1]) r++;
		for (; r > 1; r--) {
			const [a, b] = [from[i - r]!, from[i + r]!];
			const [ux, uy, vx, vy] = [p.x - a.x, p.y - a.y, b.x - p.x, b.y - p.y];
			if (Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)) < TURN_BACK) break;
		}
		return r;
	});
	const even = (src: InkPoint[]) =>
		src.map((p, i) => {
			const r = reach[i]!;
			if (!r) return p;
			const w = FIT[r]!;
			let x = p.x * w[0]!;
			let y = p.y * w[0]!;
			for (let k = 1; k <= r; k++) {
				x += (src[i - k]!.x + src[i + k]!.x) * w[k]!;
				y += (src[i - k]!.y + src[i + k]!.y) * w[k]!;
			}
			const at = from[i]!;
			return { ...p, x: Math.max(at.x - half, Math.min(at.x + half, x)), y: Math.max(at.y - half, Math.min(at.y + half, y)) };
		});
	return even(even(from));
}

/** A turn sharper than this (radians) is a corner somebody drew: the line goes straight into it. */
const CORNER = Math.PI / 3;

/**
 * The line through every sample. Written fast, the samples are many pixels apart; joined at their
 * middles (as the outline's path does) the line cuts every bend between two of them. This curve goes
 * through each sample exactly, and straight into corners.
 */
export function throughSamples(points: InkPoint[], size: number): InkPoint[] {
	const n = points.length;
	if (n < 3) return points;
	// How far the drawn line may pass from the curve: far less than anybody sees.
	const off = Math.max(size / 60, 1e-6);
	const len = (a: InkPoint, b: InkPoint) => Math.hypot(b.x - a.x, b.y - a.y);
	/** The way the line goes at a sample (a unit vector), or null at an end or a corner. */
	const way = points.map((p, i) => {
		const [a, b] = [points[i - 1], points[i + 1]];
		if (!a || !b) return null;
		const [la, lb] = [len(a, p), len(p, b)];
		if (!la || !lb) return null;
		const [ux, uy, vx, vy] = [(p.x - a.x) / la, (p.y - a.y) / la, (b.x - p.x) / lb, (b.y - p.y) / lb];
		if (Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)) > CORNER) return null;
		// The nearer sample says more about the direction here.
		const [x, y] = [ux * lb + vx * la, uy * lb + vy * la];
		const l = Math.hypot(x, y) || 1;
		return [x / l, y / l] as const;
	});
	const out = [points[0]!];
	for (let i = 1; i < n; i++) {
		const [a, b] = [points[i - 1]!, points[i]!];
		const l = len(a, b);
		const [ta, tb] = [way[i - 1], way[i]];
		// Straight on, nothing is added; the sharper the bend, the more points it takes.
		const turn = (t: readonly [number, number] | null | undefined) => (t && l ? Math.abs((t[0] * (b.y - a.y) - t[1] * (b.x - a.x)) / l) : 0);
		const parts = Math.min(12, Math.ceil(Math.sqrt((l * Math.max(turn(ta), turn(tb))) / (4 * off))));
		if (parts > 1 && (ta || tb)) {
			const [ax, ay] = ta ? [ta[0] * l, ta[1] * l] : [b.x - a.x, b.y - a.y];
			const [bx, by] = tb ? [tb[0] * l, tb[1] * l] : [b.x - a.x, b.y - a.y];
			for (let k = 1; k < parts; k++) {
				const t = k / parts;
				const [t2, t3] = [t * t, t * t * t];
				const [h0, h1, h2, h3] = [2 * t3 - 3 * t2 + 1, t3 - 2 * t2 + t, 3 * t2 - 2 * t3, t3 - t2];
				out.push({ ...a, x: h0 * a.x + h1 * ax + h2 * b.x + h3 * bx, y: h0 * a.y + h1 * ay + h2 * b.y + h3 * by, p: a.p + (b.p - a.p) * t });
			}
		}
		out.push(b);
	}
	return out;
}

/** SVG path of the filled stroke outline. */
export function strokePath(points: InkPoint[], tool: StrokeTool, size: number, smoothing?: number, uniform = false, dash?: "dash" | "dot"): string {
	const outline = strokeOutline(points, tool, size, smoothing, uniform, dash);
	if (outline.length < 2) return "";
	let d = `M${round(outline[0]![0]!)} ${round(outline[0]![1]!)}`;
	for (let i = 1; i < outline.length; i++) {
		const [x0 = 0, y0 = 0] = outline[i - 1]!;
		const [x1 = 0, y1 = 0] = outline[i]!;
		d += ` Q${round(x0)} ${round(y0)} ${round((x0 + x1) / 2)} ${round((y0 + y1) / 2)}`;
	}
	return `${d} Z`;
}

/** The middle of the line a stroke is drawn as (to measure how far it passes from the pen's samples). */
export function strokeCenter(drawn: InkPoint[], tool: StrokeTool, size: number, smoothing?: number): { x: number; y: number }[] {
	const once = withoutRepeats(drawn);
	if (smoothing === 0) return throughSamples(withoutSteps(once, size), size);
	const { streamline } = BRUSHES[tool] ?? BRUSHES.pen;
	return getStrokePoints(once.map((p) => [p.x, p.y, p.p]), { size, streamline, last: true }).map(({ point: [x = 0, y = 0] }) => ({ x, y }));
}

/**
 * A dashed stroke's outline: its dashes one after the other as one closed line, so every view draws
 * it as any other stroke. The way from a dash to the next is gone back over at the end: it holds no
 * area, so nothing shows there. Points said twice keep the corners of the way straight.
 */
function dashed(points: InkPoint[], size: number, dash: "dash" | "dot", outlineOf: (run: InkPoint[]) => number[][]): number[][] {
	const [on, off] = dash === "dash" ? [size * 3, size * 2.5] : [size * 0.05, size * 2];
	const runs: InkPoint[][] = [];
	let run: InkPoint[] | null = points[0] ? [points[0]] : null;
	let left = on;
	for (let i = 1; i < points.length; i++) {
		const a = points[i - 1]!;
		const b = points[i]!;
		const len = Math.hypot(b.x - a.x, b.y - a.y);
		let at = 0;
		while (len - at > left) {
			at += left;
			const k = at / len;
			const p = { ...b, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, p: a.p + (b.p - a.p) * k };
			if (run) runs.push([...run, p]);
			run = run ? null : [p];
			left = run ? on : off;
		}
		left -= len - at;
		run?.push(b);
	}
	if (run && run.length > 1) runs.push(run);
	const parts = runs.map(outlineOf).filter((o) => o.length > 1);
	const out: number[][] = [];
	for (const o of parts) out.push(o[0]!, o[0]!, ...o.slice(1), o[0]!, o[0]!);
	for (let i = parts.length - 2; i >= 0; i--) out.push(parts[i]![0]!, parts[i]![0]!);
	return out;
}

/**
 * The filled stroke outline as points (the path above joins them with curves through their
 * midpoints). Views that draw ink on a 2D canvas use it directly.
 */
export function strokeOutline(drawn: InkPoint[], tool: StrokeTool, size: number, smoothing?: number, uniform = false, dash?: "dash" | "dot"): number[][] {
	if (dash) return dashed(drawn, size, dash, (run) => strokeOutline(run, tool, size, smoothing, uniform));
	// Smoothing 0 is the stroke exactly as drawn: nothing evens it out or pulls it behind the pen, only
	// the steps of the screen's pixels are taken out.
	const raw = smoothing === 0;
	const once = withoutRepeats(drawn);
	const points = raw ? throughSamples(withoutSteps(once, size), size) : once;
	// Without pressure sensitivity the stroke keeps one width.
	const base = BRUSHES[tool] ?? BRUSHES.pen;
	// The fountain pen keeps its nib's shape (the direction) even without pressure.
	const brush = uniform ? { ...base, thinning: tool === "fountain" ? 0.5 : 0, simulatePressure: false, tiltWidth: 0 } : base;
	const allSame = points.every((p) => p.p === points[0]?.p);
	const ps = tool === "fountain" ? nibPressure(uniform ? points.map((p) => ({ ...p, p: 0.5 })) : points, brush) : points.map((p) => pressure(p, brush));
	const options = {
		size,
		thinning: brush.thinning,
		smoothing: smoothing ?? brush.smoothing,
		streamline: raw ? 0 : brush.streamline,
		// Mice report a constant 0.5: simulate pressure from speed then.
		// (Not the fountain pen: its nib makes the width, a mouse included.)
		simulatePressure: brush.simulatePressure || (allSame && brush.thinning > 0 && tool !== "fountain"),
		last: true,
	};
	if (!raw) return getStroke(points.map((p, i) => [p.x, p.y, ps[i]!]), options);
	// The library leaves out every sample in the first `size` of a stroke and in its last 3 units: in small
	// writing that is a good part of each letter. Measured with a tiny pen and in big units, none is left out.
	const big = 1000 / size;
	const line = getStrokePoints(points.map((p, i) => [p.x * big, p.y * big, ps[i]!]), { ...options, size: 1e-6 });
	return getStrokeOutlinePoints(line, { ...options, size: 1000 }).map(([x = 0, y = 0]) => [x / big, y / big]);
}

export interface Bounds {
	minX: number;
	minY: number;
	maxX: number;
	maxY: number;
}

export function bounds(points: { x: number; y: number }[], pad = 0): Bounds {
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const p of points) {
		minX = Math.min(minX, p.x);
		minY = Math.min(minY, p.y);
		maxX = Math.max(maxX, p.x);
		maxY = Math.max(maxY, p.y);
	}
	return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
}

function segDist(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number {
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	const len2 = dx * dx + dy * dy;
	const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
	return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

/** Distance from a point to the stroke's center line. */
export function distanceToStroke(p: { x: number; y: number }, points: InkPoint[]): number {
	if (points.length === 1) return Math.hypot(p.x - points[0]!.x, p.y - points[0]!.y);
	let best = Infinity;
	for (let i = 1; i < points.length; i++) best = Math.min(best, segDist(p, points[i - 1]!, points[i]!));
	return best;
}

/** Whether an eraser circle touches the stroke (stroke half-width included). */
export function hitsStroke(p: { x: number; y: number }, radius: number, points: InkPoint[], size: number): boolean {
	return distanceToStroke(p, points) <= radius + size / 2;
}

/**
 * Partial erase: removes the points inside the eraser circle and returns the remaining runs
 * (each with at least two points). An untouched stroke comes back as one run.
 */
export function eraseFrom(points: InkPoint[], p: { x: number; y: number }, radius: number): InkPoint[][] {
	const runs: InkPoint[][] = [];
	let run: InkPoint[] = [];
	for (const q of points) {
		if (Math.hypot(q.x - p.x, q.y - p.y) <= radius) {
			if (run.length >= 2) runs.push(run);
			run = [];
		} else run.push(q);
	}
	if (run.length >= 2) runs.push(run);
	return runs;
}

/** Even-odd point-in-polygon test. */
export function inPolygon(p: { x: number; y: number }, poly: { x: number; y: number }[]): boolean {
	let inside = false;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const a = poly[i]!;
		const b = poly[j]!;
		if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
	}
	return inside;
}

/** A stroke is lassoed when most of its points are inside the lasso. */
export function lassoed(points: { x: number; y: number }[], lasso: { x: number; y: number }[], share = 0.6): boolean {
	if (lasso.length < 3 || points.length === 0) return false;
	const inside = points.filter((p) => inPolygon(p, lasso)).length;
	return inside / points.length >= share;
}

/** Moves and scales points: scale around `origin`, then translate. */
export function transform<T extends { x: number; y: number }>(points: T[], dx: number, dy: number, scale = 1, origin = { x: 0, y: 0 }): T[] {
	return points.map((p) => ({ ...p, x: origin.x + (p.x - origin.x) * scale + dx, y: origin.y + (p.y - origin.y) * scale + dy }));
}

// ---------- shape recognition ----------

export type RecognizedShape =
	| { kind: "ellipse"; box: Bounds }
	| { kind: "rectangle"; box: Bounds }
	| { kind: "triangle"; box: Bounds }
	| { kind: "line"; from: { x: number; y: number }; to: { x: number; y: number } }
	| { kind: "arrow"; from: { x: number; y: number }; to: { x: number; y: number } };

/** Ramer–Douglas–Peucker simplification. */
export function simplifyPath(points: { x: number; y: number }[], epsilon: number): { x: number; y: number }[] {
	if (points.length < 3) return points.slice();
	let maxDist = 0;
	let index = 0;
	const first = points[0]!;
	const last = points[points.length - 1]!;
	for (let i = 1; i < points.length - 1; i++) {
		const d = segDist(points[i]!, first, last);
		if (d > maxDist) {
			maxDist = d;
			index = i;
		}
	}
	if (maxDist <= epsilon) return [first, last];
	const left = simplifyPath(points.slice(0, index + 1), epsilon);
	const right = simplifyPath(points.slice(index), epsilon);
	return [...left.slice(0, -1), ...right];
}

function pathLength(points: { x: number; y: number }[]): number {
	let len = 0;
	for (let i = 1; i < points.length; i++) len += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
	return len;
}

/** Recognizes a rough circle/ellipse, rectangle, triangle, line or arrow; null when unsure. */
export function recognize(points: { x: number; y: number }[]): RecognizedShape | null {
	if (points.length < 4) return null;
	const box = bounds(points);
	const w = box.maxX - box.minX;
	const h = box.maxY - box.minY;
	const size = Math.max(w, h);
	if (size < 12) return null;
	const length = pathLength(points);
	const first = points[0]!;
	const last = points[points.length - 1]!;
	const gap = Math.hypot(last.x - first.x, last.y - first.y);
	const closed = gap < Math.max(20, length * 0.15);

	if (!closed) {
		const simple = simplifyPath(points, size * 0.06);
		if (simple.length === 2 || pathLength(simple) / Math.hypot(last.x - first.x, last.y - first.y) < 1.08) return { kind: "line", from: first, to: last };
		// Shaft plus an arrowhead hook: a long first segment, then a short V at the end.
		const coarse = simplifyPath(points, size * 0.1);
		if (coarse.length >= 3 && coarse.length <= 5) {
			const shaftEnd = coarse[1]!;
			const shaft = Math.hypot(shaftEnd.x - first.x, shaftEnd.y - first.y);
			const rest = pathLength(coarse.slice(1));
			if (shaft > rest * 1.5 && shaft > size * 0.5) return { kind: "arrow", from: first, to: shaftEnd };
		}
		return null;
	}

	// Closed: corners from the simplified outline (dropping the duplicated closing point).
	const simple = simplifyPath([...points, first], size * 0.12);
	let corners = simple.slice(0, -1);
	if (corners.length > 1 && Math.hypot(corners[0]!.x - corners[corners.length - 1]!.x, corners[0]!.y - corners[corners.length - 1]!.y) < size * 0.15) corners = corners.slice(0, -1);
	// Circularity: spread of distances to the center relative to the ellipse.
	const cx = (box.minX + box.maxX) / 2;
	const cy = (box.minY + box.maxY) / 2;
	const devs = points.map((p) => Math.abs(Math.hypot((p.x - cx) / (w / 2 || 1), (p.y - cy) / (h / 2 || 1)) - 1));
	const meanDev = devs.reduce((a, b) => a + b, 0) / devs.length;
	if (corners.length === 3) return { kind: "triangle", box };
	if (corners.length === 4 && meanDev > 0.08) return { kind: "rectangle", box };
	if (meanDev < 0.18) return { kind: "ellipse", box };
	if (corners.length === 4 || corners.length === 5) return { kind: "rectangle", box };
	return null;
}

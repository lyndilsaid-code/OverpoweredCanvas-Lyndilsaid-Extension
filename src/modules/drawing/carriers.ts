/**
 * Ink carriers: text cards (kind "ink") that hold strokes in x-opc.strokes, with points relative
 * to the card. Pure helpers (unit-tested) plus the canvas operations used by the drawing module.
 */
import type { OpcNode, Point, Stroke } from "../../data/schema";
import { bounds, pack, unpack, type Bounds, type InkPoint } from "../../geometry/ink";
import { convert, scaleBetween } from "../../geometry/frames";

export const CARRIER_TEXT = "✏️";
export const CARRIER_PAD = 12;

export interface Box {
	x: number;
	y: number;
	width: number;
	height: number;
}

/**
 * Where a carrier's strokes sit on the board: board point = (x, y) + stored point × s, widths × s.
 * Ink drawn on the board has s = 1; ink drawn deep in the Infinite paper's zoom keeps its points
 * at the size they were drawn on screen, so the stored numbers never get too small to keep.
 */
export interface Frame {
	x: number;
	y: number;
	s?: number;
}

const scaleOf = (f: Frame) => f.s ?? 1;

/**
 * The frame of a carrier card from its data, in board units. Ink drawn in one of the Infinite
 * paper's nested frames (`inkFrame`) keeps its origin there, not on the card: on the board it is
 * placed as closely as board numbers can (exactly in carrierFrameIn).
 */
export function carrierFrame(node: { x: number; y: number }, extra: Pick<OpcNode, "inkScale" | "inkOffset" | "inkFrame" | "inkAt">): Frame {
	return carrierFrameIn(node, extra, "");
}

/** A carrier's frame in the units of nested frame `to` ("" = the board), exact near `to`. */
export function carrierFrameIn(node: { x: number; y: number }, extra: Pick<OpcNode, "inkScale" | "inkOffset" | "inkFrame" | "inkAt">, to: string): Frame {
	const off = extra.inkOffset;
	const from = extra.inkFrame ?? "";
	let x = node.x + (off?.[0] ?? 0);
	let y = node.y + (off?.[1] ?? 0);
	if (from) {
		// In its frame; a card moved on the board since takes its ink along.
		const at = extra.inkAt;
		const per = scaleBetween("", from);
		x = (off?.[0] ?? 0) + (at ? (node.x - at[0]) * per : 0);
		y = (off?.[1] ?? 0) + (at ? (node.y - at[1]) * per : 0);
	}
	const k = extra.inkScale ?? 1;
	if (from === to) return { x, y, s: k };
	const p = convert(from, x, y, to);
	return { x: p.x, y: p.y, s: Math.max(Number.MIN_VALUE, k * scaleBetween(from, to)) };
}

/** Bounds of a stroke in canvas coordinates, given its carrier's origin. */
export function strokeBounds(s: Stroke, origin: Frame): Bounds {
	const k = scaleOf(origin);
	const b = bounds(unpack(s.pts).map((p) => ({ x: p.x * k + origin.x, y: p.y * k + origin.y })), (s.size * k) / 2);
	return b;
}

/** A refitted carrier: its box on the board, its strokes, and the data that places them exactly. */
export interface Fit {
	box: Box;
	strokes: Stroke[];
	/** The strokes' new origin. */
	frame: Frame;
	/**
	 * `inkScale` and `inkOffset` to store (undefined clears them: plain board ink). The fit is in
	 * board units, so it also clears a nested frame (`inkFrame`, `inkAt`).
	 */
	extra: { inkScale: number | undefined; inkOffset: Point | undefined; inkFrame?: undefined; inkAt?: undefined };
}

/**
 * Re-fits a carrier around its strokes: returns the new box and strokes with points relative
 * to it (the canvas positions of all strokes stay the same). Plain ink (s = 1) starts at the
 * box's whole-number corner, as always; scaled ink keeps its exact origin in `inkOffset`.
 */
export function refit(strokes: Stroke[], origin: Frame): Fit | null {
	if (strokes.length === 0) return null;
	const k = scaleOf(origin);
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const s of strokes) {
		const b = strokeBounds(s, origin);
		minX = Math.min(minX, b.minX);
		minY = Math.min(minY, b.minY);
		maxX = Math.max(maxX, b.maxX);
		maxY = Math.max(maxY, b.maxY);
	}
	const pad = CARRIER_PAD * Math.min(1, k);
	const x = Math.floor(minX - pad);
	const y = Math.floor(minY - pad);
	const box = { x, y, width: Math.max(1, Math.ceil(maxX + pad - x)), height: Math.max(1, Math.ceil(maxY + pad - y)) };
	// Plain ink: the origin is the box's corner. Scaled ink: just before its strokes.
	const fx = k === 1 ? x : minX - pad;
	const fy = k === 1 ? y : minY - pad;
	const dx = (origin.x - fx) / k;
	const dy = (origin.y - fy) / k;
	const frame = { x: fx, y: fy, s: k };
	const extra = k === 1 ? { inkScale: undefined, inkOffset: undefined, inkFrame: undefined, inkAt: undefined } : { inkScale: k, inkOffset: [fx - x, fy - y] as Point, inkFrame: undefined, inkAt: undefined };
	return { box, frame, extra, strokes: dx === 0 && dy === 0 ? strokes : strokes.map((s) => shiftStroke(s, dx, dy)) };
}

export function shiftStroke(s: Stroke, dx: number, dy: number): Stroke {
	const pts = s.pts.slice();
	for (let i = 0; i + 2 < pts.length; i += 3) {
		pts[i] = Math.round((pts[i]! + dx) * 10) / 10;
		pts[i + 1] = Math.round((pts[i + 1]! + dy) * 10) / 10;
	}
	return { ...s, pts };
}

/** A stroke from absolute canvas points, relative to `origin` (style.size: stored units, as the stroke keeps it). */
export function makeStroke(id: string, points: InkPoint[], origin: Frame, style: Pick<Stroke, "tool" | "color" | "size" | "smoothing" | "uniform" | "grain" | "typed" | "neat" | "opacity" | "dash">): Stroke {
	const k = scaleOf(origin);
	const rel = points.map((p) => ({ ...p, x: (p.x - origin.x) / k, y: (p.y - origin.y) / k }));
	// Without smoothing the line goes through every sample: a tenth of a pixel would show.
	const packed = pack(rel, style.smoothing === 0 ? 2 : 1);
	return { id, tool: style.tool, color: style.color, size: style.size, ...(style.smoothing !== undefined ? { smoothing: style.smoothing } : {}), ...(style.uniform ? { uniform: true } : {}), ...(style.grain ? { grain: style.grain } : {}), ...(style.opacity !== undefined ? { opacity: style.opacity } : {}), ...(style.dash ? { dash: style.dash } : {}), ...(style.typed ? { typed: style.typed } : {}), ...(style.neat ? { neat: style.neat } : {}), ...packed };
}

/**
 * Stretches strokes laid out in a `from` box (relative to the card) to fill a `to` box: points
 * scale on each axis, widths by the smaller of the two (a flat line made taller keeps its width).
 * Returns strokes relative to the new box.
 */
export function scaleStrokes(strokes: Stroke[], from: { width: number; height: number }, to: { width: number; height: number }): Stroke[] {
	const sx = to.width / Math.max(1, from.width);
	const sy = to.height / Math.max(1, from.height);
	const sw = Math.min(sx, sy);
	return strokes.map((s) => {
		const pts = s.pts.slice();
		for (let i = 0; i + 2 < pts.length; i += 3) {
			pts[i] = Math.round(pts[i]! * sx * 10) / 10;
			pts[i + 1] = Math.round(pts[i + 1]! * sy * 10) / 10;
		}
		return { ...s, pts, size: Math.max(0.5, Math.round(s.size * sw * 10) / 10) };
	});
}

/**
 * Strokes of a carrier at `origin`, drawn on a card that went from box `from` to box `to`
 * (resized, maybe moved): each point keeps its place relative to the card, widths scale by the
 * smaller of the two factors (as scaleStrokes). Returns the carrier's new box and strokes.
 */
export function stretchStrokes(strokes: Stroke[], origin: Frame, from: Box, to: Box): Fit | null {
	const sx = to.width / Math.max(1, from.width);
	const sy = to.height / Math.max(1, from.height);
	const sw = Math.min(sx, sy);
	const moved = strokes.map((s) => {
		const pts = absolutePoints(s, origin).map((p) => ({ ...p, x: to.x + (p.x - from.x) * sx, y: to.y + (p.y - from.y) * sy }));
		return { ...makeStroke(s.id, pts, { ...to, s: origin.s }, s), ...(s.opacity !== undefined ? { opacity: s.opacity } : {}), ...(s.locked ? { locked: true } : {}), size: Math.max(0.5, Math.round(s.size * sw * 10) / 10) };
	});
	return refit(moved, { ...to, s: origin.s });
}

/** Absolute points of a stored stroke. */
export function absolutePoints(s: Stroke, origin: Frame): InkPoint[] {
	const k = scaleOf(origin);
	return unpack(s.pts, s.tilt).map((p) => ({ ...p, x: p.x * k + origin.x, y: p.y * k + origin.y }));
}

/**
 * A carrier whose strokes changed (in its own stored units): its box round them again and the data
 * that places them, in whatever frame its ink is kept. Null: no strokes are left.
 */
export function refitCarrier(node: { x: number; y: number }, extra: Pick<OpcNode, "inkScale" | "inkOffset" | "inkFrame" | "inkAt">, strokes: Stroke[]): { box: Box; strokes: Stroke[]; extra: Pick<OpcNode, "inkScale" | "inkOffset" | "inkFrame" | "inkAt"> } | null {
	const at = extra.inkFrame ?? "";
	const fit = refit(strokes, carrierFrameIn(node, extra, at));
	if (!fit) return null;
	if (!at) return { box: fit.box, strokes: fit.strokes, extra: fit.extra };
	// On the board the card only marks about where the ink is (whole units, at least 1).
	const a = convert(at, fit.box.x, fit.box.y, "");
	const b = convert(at, fit.box.x + fit.box.width, fit.box.y + fit.box.height, "");
	const x = Math.floor(a.x);
	const y = Math.floor(a.y);
	return {
		box: { x, y, width: Math.max(1, Math.ceil(b.x) - x), height: Math.max(1, Math.ceil(b.y) - y) },
		strokes: fit.strokes,
		extra: { inkScale: fit.frame.s ?? 1, inkOffset: [fit.frame.x, fit.frame.y], inkFrame: at, inkAt: [x, y] },
	};
}

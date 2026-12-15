/**
 * Schema mode: what a stroke drawn with a schema pen is, made perfect (pure, no Obsidian imports).
 *
 * - Box pen: a closed stroke is a box (rectangle, rounded rectangle, ellipse, or a polygon with
 *   right angles such as an L); an open stroke is a bar, straightened and snapped to the outlines
 *   its ends reach.
 * - Sign pen: a few strokes drawn together are one sign: dots, an H, + / ++ tags, an arrow (a
 *   short bar with its head), a curly brace, or an arrow head alone (on a bar).
 *
 * Sizes are given in screen px and turned into paper units with `px` (paper units per screen px),
 * so a sign is read the same way at every zoom.
 */
import { boundsOf, nearestOnSegment, type Rect } from "./geometry";
import type { Pt, SchemaBox } from "./model";

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

export function pathLength(pts: readonly Pt[]): number {
	let n = 0;
	for (let i = 1; i < pts.length; i++) n += dist(pts[i - 1]!, pts[i]!);
	return n;
}

/** Ramer–Douglas–Peucker: the corners of a stroke. */
export function simplify(pts: readonly Pt[], eps: number): Pt[] {
	if (pts.length < 3) return [...pts];
	const keep = new Uint8Array(pts.length);
	keep[0] = 1;
	keep[pts.length - 1] = 1;
	const stack: [number, number][] = [[0, pts.length - 1]];
	while (stack.length) {
		const [a, b] = stack.pop()!;
		let far = -1;
		let best = eps;
		for (let i = a + 1; i < b; i++) {
			const d = nearestOnSegment(pts[i]!, pts[a]!, pts[b]!).d;
			if (d > best) {
				best = d;
				far = i;
			}
		}
		if (far >= 0) {
			keep[far] = 1;
			stack.push([a, far], [far, b]);
		}
	}
	return pts.filter((_, i) => keep[i]);
}

/** How far a stroke strays from the straight line between its ends, as a share of that line. */
function bend(pts: readonly Pt[]): number {
	const a = pts[0]!;
	const b = pts[pts.length - 1]!;
	const len = dist(a, b) || 1;
	let m = 0;
	for (const p of pts) m = Math.max(m, nearestOnSegment(p, a, b).d);
	return m / len;
}

// ---------------------------------------------------------------- box pen

export type BoxPenResult = { kind: "box"; form: SchemaBox["form"]; pts: Pt[] } | { kind: "bar"; pts: Pt[] } | null;

/** A stroke drawn with the box pen: a box when it closes, a bar otherwise. */
export function recognizeBoxStroke(raw: readonly Pt[], px: number): BoxPenResult {
	if (raw.length < 2) return null;
	const b = boundsOf(raw);
	const diag = Math.hypot(b.w, b.h);
	if (diag < 12 * px) return null;
	const gap = dist(raw[0]!, raw[raw.length - 1]!);
	const closed = gap < Math.max(0.2 * diag, 24 * px) && pathLength(raw) > 1.7 * diag;
	if (!closed) return { kind: "bar", pts: straighten(raw, px) };
	return fitBox(raw, b);
}

/** The box a closed stroke is: the form that fits it best. */
function fitBox(raw: readonly Pt[], b: Rect): BoxPenResult {
	const small = Math.min(b.w, b.h) || 1;
	const cx = b.x + b.w / 2;
	const cy = b.y + b.h / 2;
	let eErr = 0;
	let rErr = 0;
	for (const p of raw) {
		const nx = (p.x - cx) / (b.w / 2 || 1);
		const ny = (p.y - cy) / (b.h / 2 || 1);
		eErr += Math.abs(Math.hypot(nx, ny) - 1);
		rErr += Math.min(Math.abs(p.x - b.x), Math.abs(p.x - b.x - b.w), Math.abs(p.y - b.y), Math.abs(p.y - b.y - b.h)) / small;
	}
	eErr /= raw.length;
	rErr /= raw.length;
	// Corners: a rectangle passes near all four of its corners, an ellipse near none.
	const corners = [
		{ x: b.x, y: b.y },
		{ x: b.x + b.w, y: b.y },
		{ x: b.x + b.w, y: b.y + b.h },
		{ x: b.x, y: b.y + b.h },
	];
	const cornerGap = corners.map((c) => Math.min(...raw.map((p) => dist(p, c))) / small);
	const missed = cornerGap.filter((g) => g > 0.12).length;
	if (missed >= 3 && eErr < 0.12 && eErr < rErr * 1.5) return { kind: "box", form: "ellipse", pts: ellipsePts(b) };
	// Right angles: a polygon whose sides run across or down (an L, a T…).
	const poly = orthoPolygon(raw, small);
	if (poly && poly.length > 4) return { kind: "box", form: "poly", pts: poly };
	const rect = poly && poly.length === 4 ? boundsOf(poly) : b;
	const pts = [
		{ x: rect.x, y: rect.y },
		{ x: rect.x + rect.w, y: rect.y },
		{ x: rect.x + rect.w, y: rect.y + rect.h },
		{ x: rect.x, y: rect.y + rect.h },
	];
	return { kind: "box", form: missed >= 3 ? "round" : "rect", pts };
}

export function ellipsePts(b: Rect, n = 48): Pt[] {
	const out: Pt[] = [];
	for (let i = 0; i < n; i++) {
		const a = (i / n) * Math.PI * 2;
		out.push({ x: b.x + b.w / 2 + (Math.cos(a) * b.w) / 2, y: b.y + b.h / 2 + (Math.sin(a) * b.h) / 2 });
	}
	return out;
}

/**
 * A closed stroke as a polygon with right angles: its sides, each across or down, at their
 * average place. Null when its sides do not take turns across and down.
 */
function orthoPolygon(raw: readonly Pt[], small: number): Pt[] | null {
	const closedPts = [...raw, raw[0]!];
	// Fine enough for the small steps of a stepped box, coarse enough to ignore the hand's wobble.
	const b = boundsOf(raw);
	const corners = simplify(closedPts, Math.max(small * 0.035, Math.max(b.w, b.h) * 0.012));
	type Side = { across: boolean; at: number; len: number };
	const sides: Side[] = [];
	for (let i = 1; i < corners.length; i++) {
		const a = corners[i - 1]!;
		const c = corners[i]!;
		const dx = c.x - a.x;
		const dy = c.y - a.y;
		const len = Math.hypot(dx, dy);
		if (len < small * 0.03) continue;
		const across = Math.abs(dx) >= Math.abs(dy);
		// A side that runs at a slant (more than ~25°) is not a right-angle polygon.
		if (Math.min(Math.abs(dx), Math.abs(dy)) > len * 0.45) return null;
		const at = across ? (a.y + c.y) / 2 : (a.x + c.x) / 2;
		const last = sides[sides.length - 1];
		if (last && last.across === across) {
			last.at = (last.at * last.len + at * len) / (last.len + len);
			last.len += len;
		} else sides.push({ across, at, len });
	}
	// The stroke's end joins its start: the last side and the first may be one.
	if (sides.length > 1 && sides[0]!.across === sides[sides.length - 1]!.across) {
		const l = sides.pop()!;
		const f = sides[0]!;
		f.at = (f.at * f.len + l.at * l.len) / (f.len + l.len);
		f.len += l.len;
	}
	if (sides.length < 4 || sides.length % 2) return null;
	const out: Pt[] = [];
	for (let i = 0; i < sides.length; i++) {
		const s = sides[i]!;
		const n = sides[(i + 1) % sides.length]!;
		out.push(s.across ? { x: n.at, y: s.at } : { x: s.at, y: n.at });
	}
	return out;
}

/** A bar as drawn, straightened: one straight line (across or down when close to it) or right-angle bends. */
export function straighten(raw: readonly Pt[], px: number): Pt[] {
	const a = raw[0]!;
	const z = raw[raw.length - 1]!;
	if (bend(raw) < 0.12) {
		const dx = z.x - a.x;
		const dy = z.y - a.y;
		const ang = Math.abs(Math.atan2(dy, dx)) % Math.PI;
		const nearAcross = Math.min(ang, Math.PI - ang) < 0.21;
		const nearDown = Math.abs(ang - Math.PI / 2) < 0.21;
		if (nearAcross) {
			const y = (a.y + z.y) / 2;
			return [{ x: a.x, y }, { x: z.x, y }];
		}
		if (nearDown) {
			const x = (a.x + z.x) / 2;
			return [{ x, y: a.y }, { x, y: z.y }];
		}
		return [a, z];
	}
	// Bends: each run across or down at its average place.
	const corners = simplify(raw, Math.max(6 * px, pathLength(raw) * 0.04));
	type Run = { across: boolean; at: number; from: number; to: number };
	const runs: Run[] = [];
	for (let i = 1; i < corners.length; i++) {
		const p = corners[i - 1]!;
		const q = corners[i]!;
		const across = Math.abs(q.x - p.x) >= Math.abs(q.y - p.y);
		const at = across ? (p.y + q.y) / 2 : (p.x + q.x) / 2;
		const last = runs[runs.length - 1];
		if (last && last.across === across) {
			last.at = (last.at + at) / 2;
			last.to = across ? q.x : q.y;
		} else runs.push({ across, at, from: across ? p.x : p.y, to: across ? q.x : q.y });
	}
	const out: Pt[] = [];
	for (let i = 0; i < runs.length; i++) {
		const r = runs[i]!;
		const prev = runs[i - 1];
		const next = runs[i + 1];
		const start = prev ? prev.at : r.from;
		const end = next ? next.at : r.to;
		if (i === 0) out.push(r.across ? { x: start, y: r.at } : { x: r.at, y: start });
		out.push(r.across ? { x: end, y: r.at } : { x: r.at, y: end });
	}
	return out;
}

/**
 * A bar's ends brought onto the outlines they reach (box outlines, page edges, other bars):
 * each end slides along its own line, forward or back, to the nearest outline within `reach`.
 */
export function snapBarEnds(pts: readonly Pt[], outlines: readonly (readonly Pt[])[], reach: number): Pt[] {
	const out = pts.map((p) => ({ ...p }));
	if (out.length < 2) return out;
	const snap = (endIdx: number, prevIdx: number) => {
		const e = out[endIdx]!;
		const p = out[prevIdx]!;
		const len = dist(e, p) || 1;
		const ux = (e.x - p.x) / len;
		const uy = (e.y - p.y) / len;
		let best: Pt | null = null;
		let bestD = reach;
		for (const line of outlines) {
			for (let i = 1; i < line.length; i++) {
				const hit = rayHit(e, ux, uy, line[i - 1]!, line[i]!);
				if (hit && Math.abs(hit.t) <= bestD && hit.t > -len * 0.95) {
					bestD = Math.abs(hit.t);
					best = hit.at;
				}
			}
		}
		if (best) out[endIdx] = best;
	};
	snap(out.length - 1, out.length - 2);
	snap(0, 1);
	return out;
}

/** Where the line through `o` along (ux, uy) crosses segment a–b: the point and how far along the line (signed). */
function rayHit(o: Pt, ux: number, uy: number, a: Pt, b: Pt): { at: Pt; t: number } | null {
	const sx = b.x - a.x;
	const sy = b.y - a.y;
	const den = ux * sy - uy * sx;
	if (Math.abs(den) < 1e-12) return null;
	const t = ((a.x - o.x) * sy - (a.y - o.y) * sx) / den;
	const s = ((a.x - o.x) * uy - (a.y - o.y) * ux) / den;
	if (s < -1e-9 || s > 1 + 1e-9) return null;
	return { at: { x: o.x + ux * t, y: o.y + uy * t }, t };
}

// ---------------------------------------------------------------- sign pen

export type Sign =
	| { kind: "dots"; pts: Pt[] }
	| { kind: "head"; at: Pt }
	| { kind: "plus"; level: number; at: Pt }
	| { kind: "arrow"; pts: Pt[]; toward: Pt }
	| { kind: "brace"; pts: Pt[]; toward: Pt }
	/** A short bar with an arrow across its middle (a consequence). */
	| { kind: "crossbar"; pts: Pt[]; toward: Pt }
	/** A bar with a tick at each end (⊢—⊣): the cards along it are one group. */
	| { kind: "bracket"; pts: Pt[] }
	| { kind: "chevron"; tip: Pt; toward: Pt };

const isStraight = (s: readonly Pt[]) => s.length < 3 || bend(s) < 0.15;
const dirOf = (s: readonly Pt[]) => {
	const a = s[0]!;
	const b = s[s.length - 1]!;
	const ang = Math.abs(Math.atan2(b.y - a.y, b.x - a.x)) % Math.PI;
	return Math.min(ang, Math.PI - ang) < 0.5 ? "across" : Math.abs(ang - Math.PI / 2) < 0.5 ? "down" : "slant";
};
const overlap = (a: Rect, b: Rect, pad: number) => a.x - pad <= b.x + b.w && b.x - pad <= a.x + a.w && a.y - pad <= b.y + b.h && b.y - pad <= a.y + a.h;

/** The sign a few strokes drawn together make, or null when they are none of the signs. */
export function recognizeSign(strokes: readonly (readonly Pt[])[], px: number): Sign | null {
	const list = strokes.filter((s) => s.length);
	if (!list.length) return null;
	const boxes = list.map((s) => boundsOf(s));
	const tiny = (b: Rect) => Math.max(b.w, b.h) < 10 * px;
	if (boxes.every(tiny)) return { kind: "dots", pts: boxes.map((b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })).sort((a, b) => a.x - b.x || a.y - b.y) };
	const all = boundsOf(list.flat());
	const mid = { x: all.x + all.w / 2, y: all.y + all.h / 2 };
	const straight = list.every(isStraight);
	// + signs: pairs of a stroke across and a stroke down crossing each other.
	if (straight && list.length % 2 === 0) {
		const across = list.filter((s) => dirOf(s) === "across");
		const down = list.filter((s) => dirOf(s) === "down");
		if (across.length === down.length && across.every((a) => down.some((d) => overlap(boundsOf(a), boundsOf(d), 2 * px)))) {
			const centres = down.map((d) => boundsOf(d)).map((b) => b.x + b.w / 2);
			const apart = centres.length < 2 || Math.min(...centres.slice(1).map((c, i) => Math.abs(c - centres[i]!))) > 4 * px;
			if (apart) return { kind: "plus", level: across.length, at: mid };
		}
	}
	// A bar (ticks at its ends or not) with an arrow leaving its middle: a consequence of everything along the bar.
	if (list.length >= 2) {
		const barArrow = barArrowOf(list, px);
		if (barArrow) return barArrow;
	}
	// ⊢—⊣: a long bar and a short tick across each of its ends (three strokes, or one).
	const bracket = list.length === 3 ? bracketOf3(list, px) : list.length === 1 ? bracketOf1(list[0]!, px) : null;
	if (bracket) return bracket;
	// H: two strokes down side by side and one across between them.
	if (straight && list.length === 3) {
		const down = list.filter((s) => dirOf(s) === "down");
		const across = list.filter((s) => dirOf(s) === "across");
		if (down.length === 2 && across.length === 1) {
			const [l, r] = down.map((d) => boundsOf(d)).sort((a, b) => a.x - b.x);
			const c = boundsOf(across[0]!);
			if (l && r && Math.min(l.h, r.h) >= c.w * 0.5 && c.x <= l.x + l.w + 6 * px && c.x + c.w >= r.x - 6 * px && c.y + c.h / 2 > Math.min(l.y, r.y) && c.y + c.h / 2 < Math.max(l.y + l.h, r.y + r.h)) return { kind: "head", at: mid };
		}
	}
	// H in one stroke: down, back up the middle, across, down again (corners mostly across / down).
	if (list.length === 1 && isOneStrokeH(list[0]!, px)) return { kind: "head", at: mid };
	// An arrow: a shaft and a head, in one stroke or two.
	const arrow = list.length === 1 ? oneStrokeArrow(list[0]!, px) : list.length === 2 ? twoStrokeArrow(list[0]!, list[1]!, px) : null;
	if (arrow) return arrow;
	if (list.length === 1) {
		const chev = chevronOf(list[0]!, px);
		if (chev) return chev;
		const brace = braceOf(list[0]!, px);
		if (brace) return brace;
	}
	return null;
}

/** An arrow head alone: two short sides meeting at a sharp tip. */
function chevronOf(s: readonly Pt[], px: number): Sign | null {
	const len = pathLength(s);
	const c = simplify(s, Math.max(3 * px, len * 0.08));
	if (c.length !== 3) return null;
	const [a, tip, b] = c as [Pt, Pt, Pt];
	const ang = angleAt(a, tip, b);
	if (ang < 0.35 || ang > 2.2) return null;
	if (Math.min(dist(a, tip), dist(b, tip)) < Math.max(dist(a, tip), dist(b, tip)) * 0.4) return null;
	const base = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
	return { kind: "chevron", tip, toward: { x: tip.x + (tip.x - base.x), y: tip.y + (tip.y - base.y) } };
}

function angleAt(a: Pt, o: Pt, b: Pt): number {
	const v1 = Math.atan2(a.y - o.y, a.x - o.x);
	const v2 = Math.atan2(b.y - o.y, b.x - o.x);
	let d = Math.abs(v1 - v2);
	if (d > Math.PI) d = 2 * Math.PI - d;
	return d;
}

/** One stroke: a straight shaft to the farthest point (the tip), then the head's sides, shorter than the shaft. */
function oneStrokeArrow(s: readonly Pt[], px: number): Sign | null {
	const start = s[0]!;
	// The tip: the first time the stroke gets (about) as far as it ever goes; a head drawn back through it comes later.
	let far = 0;
	for (const q of s) far = Math.max(far, dist(q, start));
	let ti = s.findIndex((q) => dist(q, start) >= far - Math.max(3 * px, far * 0.04));
	if (ti < 0) ti = s.length - 1;
	const tip = s[ti]!;
	const shaft = s.slice(0, ti + 1);
	const line = shaftLine(shaft, px);
	if (!line) return null;
	const shaftLen = dist(start, tip);
	if (pathLength(line) < 16 * px) return null;
	const head = s.slice(ti);
	const headLen = pathLength(head);
	if (headLen < pathLength(line) * 0.12 || headLen > pathLength(line) * 2.2) return null;
	// The head comes back from the tip (towards the shaft), not on past it.
	const back = head.some((p) => dist(p, start) < shaftLen - Math.max(4 * px, shaftLen * 0.08));
	if (!back) return null;
	return { kind: "arrow", pts: line, toward: pastTip(line) };
}

/** Two strokes: a straight shaft and a head (chevron) at one of its ends. */
function twoStrokeArrow(s1: readonly Pt[], s2: readonly Pt[], px: number): Sign | null {
	const [shaft, head] = pathLength(s1) >= pathLength(s2) ? [s1, s2] : [s2, s1];
	const line = shaftLine(shaft, px);
	if (!line) return null;
	if (line.length > 2) {
		// A bent shaft: its head at its end.
		const chevB = chevronOf(head, px);
		if (!chevB || chevB.kind !== "chevron") return null;
		const end = line[line.length - 1]!;
		const first = line[0]!;
		const reach = Math.max(10 * px, pathLength(line) * 0.2);
		if (dist(chevB.tip, end) <= reach) return { kind: "arrow", pts: line, toward: pastTip(line) };
		if (dist(chevB.tip, first) <= reach) {
			const back = [...line].reverse();
			return { kind: "arrow", pts: back, toward: pastTip(back) };
		}
		return null;
	}
	const chev = chevronOf(head, px);
	if (!chev || chev.kind !== "chevron") return null;
	const a = shaft[0]!;
	const b = shaft[shaft.length - 1]!;
	const len = dist(a, b);
	const reach = Math.max(10 * px, len * 0.3);
	const atB = dist(chev.tip, b) <= reach;
	const atA = dist(chev.tip, a) <= reach;
	if (!atA && !atB) {
		// Its head across the middle of a bar: a short bar with an arrow (the head's base on the bar, its tip away from it).
		const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
		const base = { x: chev.tip.x - (chev.toward.x - chev.tip.x), y: chev.tip.y - (chev.toward.y - chev.tip.y) };
		const across = Math.abs(((chev.toward.x - chev.tip.x) * (b.x - a.x) + (chev.toward.y - chev.tip.y) * (b.y - a.y)) / (len * (dist(chev.toward, chev.tip) || 1)));
		if (across < 0.5 && Math.min(dist(chev.tip, mid), dist(base, mid)) <= len * 0.35) return { kind: "crossbar", pts: [a, b], toward: chev.toward };
		return null;
	}
	const [from, to] = atB && (!atA || dist(chev.tip, b) <= dist(chev.tip, a)) ? [a, b] : [b, a];
	return { kind: "arrow", pts: [from, to], toward: { x: to.x + (to.x - from.x) * 0.2, y: to.y + (to.y - from.y) * 0.2 } };
}

/**
 * A curly brace: long along one way, its ends bent to one side and its middle pointing to the
 * other (the side it points to is `toward`). Its spine is the line through its ends.
 */
function braceOf(s: readonly Pt[], px: number): Sign | null {
	const b = boundsOf(s);
	const tall = b.h >= b.w;
	const long = tall ? b.h : b.w;
	const thick = tall ? b.w : b.h;
	if (long < 20 * px || thick > long * 0.6 || thick < long * 0.06) return null;
	// Bent at its ends and at its middle: more corners than an arrow head.
	if (simplify(s, long * 0.04).length < 5) return null;
	// Across the long way: where each part sits (0 = one side, 1 = the other).
	const across = (p: Pt) => (tall ? (p.x - b.x) / (b.w || 1) : (p.y - b.y) / (b.h || 1));
	const along = (p: Pt) => (tall ? (p.y - b.y) / (b.h || 1) : (p.x - b.x) / (b.w || 1));
	const ends = (across(s[0]!) + across(s[s.length - 1]!)) / 2;
	const middle = s.filter((p) => Math.abs(along(p) - 0.5) < 0.12);
	if (!middle.length) return null;
	const peak = middle.reduce((m, p) => (Math.abs(across(p) - ends) > Math.abs(across(m) - ends) ? p : m), middle[0]!);
	const out = across(peak) - ends;
	if (Math.abs(out) < 0.5) return null;
	// The parts between the ends and the middle sit between the two sides (a brace, not a C or a zigzag).
	const quarter = s.filter((p) => Math.abs(along(p) - 0.25) < 0.08 || Math.abs(along(p) - 0.75) < 0.08);
	if (quarter.some((p) => (across(p) - ends) * Math.sign(out) < -0.35)) return null;
	const sign = Math.sign(out);
	const spineAt = tall ? b.x + (sign > 0 ? 0 : b.w) : b.y + (sign > 0 ? 0 : b.h);
	const pts = tall ? [{ x: spineAt, y: b.y }, { x: spineAt, y: b.y + b.h }] : [{ x: b.x, y: spineAt }, { x: b.x + b.w, y: spineAt }];
	const toward = tall ? { x: peak.x + sign * thick, y: peak.y } : { x: peak.x, y: peak.y + sign * thick };
	return { kind: "brace", pts, toward };
}

/** An H drawn without lifting the pen: its corners are mostly across or down, with two long strokes down side by side. */
function isOneStrokeH(s: readonly Pt[], px: number): boolean {
	const b = boundsOf(s);
	if (b.h < 10 * px || b.w < 5 * px || b.w > b.h * 1.5) return false;
	const c = simplify(s, Math.max(2 * px, b.h * 0.08));
	if (c.length < 5 || c.length > 9) return false;
	let downs = 0;
	let acrosses = 0;
	for (let i = 1; i < c.length; i++) {
		const d = dirOf([c[i - 1]!, c[i]!]);
		const len = dist(c[i - 1]!, c[i]!);
		if (d === "down" && len > b.h * 0.6) downs++;
		if (d === "across" && len > b.w * 0.5) acrosses++;
	}
	const xs = c.map((p) => p.x);
	return downs >= 2 && acrosses >= 1 && Math.max(...xs) - Math.min(...xs) > b.w * 0.6;
}

/** Three strokes: a long straight one and two short ones across it near its ends. */
function bracketOf3(list: readonly (readonly Pt[])[], px: number): Sign | null {
	const byLen = [...list].sort((a, b) => pathLength(b) - pathLength(a));
	const main = byLen[0]!;
	if (!isStraight(main)) return null;
	const a = main[0]!;
	const b = main[main.length - 1]!;
	const len = dist(a, b);
	if (len < 30 * px) return null;
	const ends = [a, b];
	const used = new Set<number>();
	for (const tick of byLen.slice(1)) {
		if (!isStraight(tick) || pathLength(tick) > len * 0.4) return null;
		const tb = boundsOf(tick);
		const mid = { x: tb.x + tb.w / 2, y: tb.y + tb.h / 2 };
		// Across the bar: its direction far from the bar's.
		const t0 = tick[0]!;
		const t1 = tick[tick.length - 1]!;
		const cos = Math.abs(((t1.x - t0.x) * (b.x - a.x) + (t1.y - t0.y) * (b.y - a.y)) / ((dist(t0, t1) || 1) * len));
		if (cos > 0.5) return null;
		const k = dist(mid, a) <= dist(mid, b) ? 0 : 1;
		if (used.has(k) || dist(mid, ends[k]!) > Math.max(12 * px, len * 0.15)) return null;
		used.add(k);
	}
	return used.size === 2 ? { kind: "bracket", pts: [a, b] } : null;
}

/** One stroke: a tick, the long bar, a tick (its corners: short, long, short; the short ones across the long one). */
function bracketOf1(s: readonly Pt[], px: number): Sign | null {
	const c = simplify(s, Math.max(3 * px, pathLength(s) * 0.03));
	if (c.length < 4 || c.length > 7) return null;
	const segs: { a: Pt; b: Pt; len: number }[] = [];
	for (let i = 1; i < c.length; i++) segs.push({ a: c[i - 1]!, b: c[i]!, len: dist(c[i - 1]!, c[i]!) });
	const longest = segs.reduce((m, x) => (x.len > m.len ? x : m), segs[0]!);
	if (longest.len < 30 * px) return null;
	const others = segs.filter((x) => x !== longest);
	if (others.some((x) => x.len > longest.len * 0.4)) return null;
	const ux = (longest.b.x - longest.a.x) / longest.len;
	const uy = (longest.b.y - longest.a.y) / longest.len;
	// Every other piece lies near one end of the bar and runs across it.
	const nearEnd = (p: Pt) => Math.min(dist(p, longest.a), dist(p, longest.b)) <= Math.max(14 * px, longest.len * 0.18);
	const across = (x: { a: Pt; b: Pt; len: number }) => Math.abs(((x.b.x - x.a.x) * ux + (x.b.y - x.a.y) * uy) / (x.len || 1)) < 0.5;
	if (!others.every((x) => across(x) && nearEnd({ x: (x.a.x + x.b.x) / 2, y: (x.a.y + x.b.y) / 2 }))) return null;
	const atA = others.some((x) => dist({ x: (x.a.x + x.b.x) / 2, y: (x.a.y + x.b.y) / 2 }, longest.a) < dist({ x: (x.a.x + x.b.x) / 2, y: (x.a.y + x.b.y) / 2 }, longest.b));
	const atB = others.some((x) => dist({ x: (x.a.x + x.b.x) / 2, y: (x.a.y + x.b.y) / 2 }, longest.b) < dist({ x: (x.a.x + x.b.x) / 2, y: (x.a.y + x.b.y) / 2 }, longest.a));
	return atA && atB ? { kind: "bracket", pts: [longest.a, longest.b] } : null;
}

/**
 * A connector's arrow head, if it ends with one: the stroke goes out to its tip, then comes back
 * a little (the head's sides). Returns the line up to the tip, or null when it has no head.
 */
export function headOf(s: readonly Pt[], px: number): Pt[] | null {
	if (s.length < 4) return null;
	const start = s[0]!;
	let far = 0;
	for (const q of s) far = Math.max(far, dist(q, start));
	const ti = s.findIndex((q) => dist(q, start) >= far - Math.max(3 * px, far * 0.03));
	if (ti < 0 || ti >= s.length - 2) return null;
	const rest = s.slice(ti);
	const back = pathLength(rest);
	if (back < 8 * px || back > far * 0.8) return null;
	return rest.some((p) => dist(p, start) < far - Math.max(4 * px, far * 0.04)) ? s.slice(0, ti + 1) : null;
}

/**
 * A bar with an arrow leaving its middle across it (ticks at the bar's ends allowed, as one
 * stroke with the bar or apart): a consequence of all that lies along the bar.
 */
function barArrowOf(list: readonly (readonly Pt[])[], px: number): Sign | null {
	const order = list.map((s, i) => ({ s, i, len: pathLength(s) })).sort((a, b) => b.len - a.len);
	for (const cand of order) {
		// The bar: straight, or drawn with its ticks in one stroke.
		let bar: [Pt, Pt] | null = null;
		if (isStraight(cand.s)) bar = [cand.s[0]!, cand.s[cand.s.length - 1]!];
		else {
			const br = bracketOf1(cand.s, px);
			if (br && br.kind === "bracket") bar = [br.pts[0]!, br.pts[1]!];
		}
		if (!bar) continue;
		const [a, b] = bar;
		const len = dist(a, b);
		if (len < 24 * px) continue;
		const rest = list.filter((_, k) => k !== cand.i);
		// The arrow: one stroke, or a shaft and a head.
		let arrow: Sign | null = null;
		let used: number[] = [];
		for (let k = 0; k < rest.length && !arrow; k++) {
			const one = oneStrokeArrow(rest[k]!, px);
			if (one) {
				arrow = one;
				used = [k];
			}
			for (let m = 0; m < rest.length && !arrow; m++) {
				if (m === k) continue;
				const two = twoStrokeArrow(rest[k]!, rest[m]!, px);
				if (two && two.kind === "arrow") {
					arrow = two;
					used = [k, m];
				}
			}
		}
		if (!arrow || arrow.kind !== "arrow") continue;
		const tail = arrow.pts[0]!;
		const tip = arrow.pts[1]!;
		// Its tail on the bar, away from its ends; across the bar.
		const on = nearestOnSegment(tail, a, b);
		if (on.d > Math.max(14 * px, len * 0.2) || on.t < 0.15 || on.t > 0.85) continue;
		const cos = Math.abs(((tip.x - tail.x) * (b.x - a.x) + (tip.y - tail.y) * (b.y - a.y)) / ((dist(tip, tail) || 1) * len));
		if (cos > 0.5) continue;
		// What is left: short ticks near the bar's ends.
		const ticks = rest.filter((_, k) => !used.includes(k));
		if (ticks.some((t) => pathLength(t) > len * 0.45 || Math.min(dist(center4(t), a), dist(center4(t), b)) > Math.max(16 * px, len * 0.25))) continue;
		return { kind: "crossbar", pts: [a, b], toward: arrow.toward };
	}
	return null;
}

function center4(s: readonly Pt[]): Pt {
	const b = boundsOf(s);
	return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
}

/** An arrow's shaft: straight (its two ends), or with up to two bends (its corners). Null when it wanders more. */
function shaftLine(shaft: readonly Pt[], px: number): Pt[] | null {
	if (isStraight(shaft)) return [shaft[0]!, shaft[shaft.length - 1]!];
	const c = simplify(shaft, Math.max(4 * px, pathLength(shaft) * 0.06));
	return c.length <= 4 ? c : null;
}

/** A point a little past an arrow's tip, the way its last piece goes. */
function pastTip(line: readonly Pt[]): Pt {
	const tip = line[line.length - 1]!;
	const prev = line[line.length - 2]!;
	return { x: tip.x + (tip.x - prev.x) * 0.2, y: tip.y + (tip.y - prev.y) * 0.2 };
}

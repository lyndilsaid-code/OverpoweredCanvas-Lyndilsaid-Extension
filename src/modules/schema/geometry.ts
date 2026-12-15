/**
 * Plane geometry for schema mode: polygons, the sections bars cut them into, distances. Pure.
 */
import type { Pt } from "./model";

export interface Rect {
	x: number;
	y: number;
	w: number;
	h: number;
}

export function rectPoly(r: Rect): Pt[] {
	return [
		{ x: r.x, y: r.y },
		{ x: r.x + r.w, y: r.y },
		{ x: r.x + r.w, y: r.y + r.h },
		{ x: r.x, y: r.y + r.h },
	];
}

export function boundsOf(pts: readonly Pt[]): Rect {
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const p of pts) {
		minX = Math.min(minX, p.x);
		minY = Math.min(minY, p.y);
		maxX = Math.max(maxX, p.x);
		maxY = Math.max(maxY, p.y);
	}
	return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

export function center(r: Rect): Pt {
	return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

export function area(poly: readonly Pt[]): number {
	let a = 0;
	for (let i = 0; i < poly.length; i++) {
		const p = poly[i]!;
		const q = poly[(i + 1) % poly.length]!;
		a += p.x * q.y - q.x * p.y;
	}
	return Math.abs(a) / 2;
}

/** Even-odd test. */
export function inside(poly: readonly Pt[], p: Pt): boolean {
	let hit = false;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const a = poly[i]!;
		const b = poly[j]!;
		if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
	}
	return hit;
}

/** The point of segment a–b nearest to p, and where along it (0–1). */
export function nearestOnSegment(p: Pt, a: Pt, b: Pt): { at: Pt; t: number; d: number } {
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	const len = dx * dx + dy * dy;
	const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
	const at = { x: a.x + dx * t, y: a.y + dy * t };
	return { at, t, d: Math.hypot(p.x - at.x, p.y - at.y) };
}

/** Distance from p to a closed polygon's outline, with the edge and the point found. */
export function toOutline(poly: readonly Pt[], p: Pt): { d: number; edge: number; at: Pt; t: number } {
	let best = { d: Infinity, edge: 0, at: p, t: 0 };
	for (let i = 0; i < poly.length; i++) {
		const n = nearestOnSegment(p, poly[i]!, poly[(i + 1) % poly.length]!);
		if (n.d < best.d) best = { d: n.d, edge: i, at: n.at, t: n.t };
	}
	return best;
}

/** Distance from p to an open polyline. */
export function toPolyline(line: readonly Pt[], p: Pt): number {
	let d = Infinity;
	for (let i = 1; i < line.length; i++) d = Math.min(d, nearestOnSegment(p, line[i - 1]!, line[i]!).d);
	return line.length === 1 ? Math.hypot(p.x - line[0]!.x, p.y - line[0]!.y) : d;
}

/**
 * Cuts a polygon in two along a chord (a polyline whose ends lie on its outline, within `tol`).
 * Null when the chord does not run from outline to outline through the inside.
 */
export function splitPolygon(poly: readonly Pt[], chord: readonly Pt[], tol: number): [Pt[], Pt[]] | null {
	if (chord.length < 2 || poly.length < 3) return null;
	const first = chord[0]!;
	const last = chord[chord.length - 1]!;
	const a = toOutline(poly, first);
	const b = toOutline(poly, last);
	if (a.d > tol || b.d > tol) return null;
	if (a.edge === b.edge && Math.abs(a.t - b.t) < 1e-9) return null;
	const middle = chord.slice(1, -1);
	// The chord's middle must run inside (a bar along the outline cuts nothing).
	const mid = middle.length ? middle[Math.floor(middle.length / 2)]! : { x: (first.x + last.x) / 2, y: (first.y + last.y) / 2 };
	if (!inside(poly, mid) || toOutline(poly, mid).d < tol / 2) return null;
	// Walk the outline from a to b (one side) and from b to a (the other side).
	const walk = (from: { edge: number; at: Pt; t: number }, to: { edge: number; at: Pt; t: number }): Pt[] => {
		const out: Pt[] = [from.at];
		let e = from.edge;
		// Same edge, `to` further along: straight there.
		if (e === to.edge && to.t > from.t) return [...out, to.at];
		for (let n = 0; n <= poly.length; n++) {
			e = (e + 1) % poly.length;
			out.push(poly[e]!);
			if (e === to.edge) break;
		}
		out.push(to.at);
		return out;
	};
	const sideA = [...walk(a, b), ...[...middle].reverse()];
	const sideB = [...walk(b, a), ...middle];
	if (area(sideA) < 1e-9 || area(sideB) < 1e-9) return null;
	return [sideA, sideB];
}

/** How much two intervals overlap, as a share of the shorter one (0–1). */
export function overlapShare(a0: number, a1: number, b0: number, b1: number): number {
	const o = Math.min(a1, b1) - Math.max(a0, b0);
	const shorter = Math.min(a1 - a0, b1 - b0);
	if (shorter <= 0) return o >= 0 ? 1 : 0;
	return Math.max(0, o) / shorter;
}

/** Does a rectangle cross (or touch, within tol) a polyline or a closed outline? */
export function rectTouches(r: Rect, line: readonly Pt[], closed: boolean, tol: number): boolean {
	const pts = closed ? [...line, line[0]!] : line;
	const c = center(r);
	for (let i = 1; i < pts.length; i++) {
		const a = pts[i - 1]!;
		const b = pts[i]!;
		// Nearest point of the segment to the rectangle (sampled finely enough for cards).
		const steps = 24;
		for (let s = 0; s <= steps; s++) {
			const p = { x: a.x + ((b.x - a.x) * s) / steps, y: a.y + ((b.y - a.y) * s) / steps };
			const dx = Math.max(r.x - p.x, 0, p.x - (r.x + r.w));
			const dy = Math.max(r.y - p.y, 0, p.y - (r.y + r.h));
			if (Math.hypot(dx, dy) <= tol) return true;
		}
		const n = nearestOnSegment(c, a, b);
		if (Math.abs(n.at.x - c.x) <= r.w / 2 + tol && Math.abs(n.at.y - c.y) <= r.h / 2 + tol) return true;
	}
	return false;
}

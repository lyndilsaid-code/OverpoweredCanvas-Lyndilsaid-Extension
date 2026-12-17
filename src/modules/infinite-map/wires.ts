/**
 * Where the infinite map's connectors run, on the map's own frame (pure, for checks): each card's
 * box and each connector's pieces as drawn with right angles, and the places where a connector
 * crosses another one or runs under a card.
 */

import { childEnd, elbowPieces, WORLD, type Placed } from "./layout";

export type Seg = [number, number, number, number];
export interface WireMap {
	cards: Map<string, { x: number; y: number; w: number; h: number }>;
	/** The pieces of the connector to each card (from its parent). */
	wires: Map<string, Seg[]>;
	/** Each card's parent. */
	parent: Map<string, string>;
}

const DIR_VEC = { right: { x: 1, y: 0 }, left: { x: -1, y: 0 }, down: { x: 0, y: 1 }, up: { x: 0, y: -1 } } as const;

/** Cards and connectors in the map's frame (only for maps small enough to fit a plain frame). */
export function wireMap(placed: ReadonlyMap<string, Placed>): WireMap {
	const abs = new Map<string, { x: number; y: number; k: number }>();
	const at = (id: string, guard = 0): { x: number; y: number; k: number } | null => {
		const known = abs.get(id);
		if (known) return known;
		const p = placed.get(id);
		if (!p || guard > 500) return null;
		const par = p.parent === WORLD ? { x: 0, y: 0, k: 1 } : at(p.parent, guard + 1);
		if (!par) return null;
		const v = { x: par.x + par.k * p.x, y: par.y + par.k * p.y, k: p.parent === WORLD ? 1 : par.k * p.f };
		abs.set(id, v);
		return v;
	};
	const cards = new Map<string, { x: number; y: number; w: number; h: number }>();
	const wires = new Map<string, Seg[]>();
	const parent = new Map<string, string>();
	for (const [id, p] of placed) {
		const a = at(id);
		if (!a) continue;
		cards.set(id, { x: a.x, y: a.y, w: p.w * a.k, h: p.h * a.k });
		if (p.parent === WORLD) continue;
		const pp = placed.get(p.parent);
		const q = at(p.parent);
		if (!pp || !q) continue;
		parent.set(id, p.parent);
		const toAbs = (s: Seg): Seg => [q.x + q.k * s[0], q.y + q.k * s[1], q.x + q.k * s[2], q.y + q.k * s[3]];
		let segs: Seg[];
		if (p.path && p.path.length >= 2) segs = p.path.slice(1).map(([x, y], i) => [p.path![i]![0], p.path![i]![1], x, y] as Seg);
		else if (p.from) {
			const [bx, by] = childEnd(p);
			segs = [[p.from.x, p.from.y, bx, by]];
		} else {
			const ax = p.dir === "right" ? pp.w : p.dir === "left" ? 0 : pp.w / 2;
			const ay = p.dir === "down" ? pp.h : p.dir === "up" ? 0 : pp.h / 2;
			segs = elbowPieces(p, ax, ay, p.stem ?? 0, DIR_VEC[p.dir]);
		}
		wires.set(id, segs.map(toAbs).filter((s) => Math.hypot(s[2] - s[0], s[3] - s[1]) > 1e-6));
	}
	return { cards, wires, parent };
}

/** Do two pieces cross (a proper crossing, not touching at an end or running along each other)? */
function cross(a: Seg, b: Seg, eps: number): boolean {
	const d = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
	const d1 = d(b[0], b[1], b[2], b[3], a[0], a[1]);
	const d2 = d(b[0], b[1], b[2], b[3], a[2], a[3]);
	const d3 = d(a[0], a[1], a[2], a[3], b[0], b[1]);
	const d4 = d(a[0], a[1], a[2], a[3], b[2], b[3]);
	const la = Math.hypot(a[2] - a[0], a[3] - a[1]);
	const lb = Math.hypot(b[2] - b[0], b[3] - b[1]);
	return d1 * d2 < -eps * eps * lb * lb && d3 * d4 < -eps * eps * la * la;
}

/** Does a piece run through a box (shrunk by `m` so touching its side does not count)? */
function through(s: Seg, r: { x: number; y: number; w: number; h: number }, m: number): boolean {
	const x0 = r.x + m;
	const y0 = r.y + m;
	const x1 = r.x + r.w - m;
	const y1 = r.y + r.h - m;
	if (x1 <= x0 || y1 <= y0) return false;
	// Liang–Barsky clip.
	let t0 = 0;
	let t1 = 1;
	const dx = s[2] - s[0];
	const dy = s[3] - s[1];
	for (const [p, q] of [
		[-dx, s[0] - x0],
		[dx, x1 - s[0]],
		[-dy, s[1] - y0],
		[dy, y1 - s[1]],
	] as [number, number][]) {
		if (Math.abs(p) < 1e-12) {
			if (q < 0) return false;
			continue;
		}
		const t = q / p;
		if (p < 0) t0 = Math.max(t0, t);
		else t1 = Math.min(t1, t);
		if (t0 > t1) return false;
	}
	return t1 - t0 > 1e-6;
}

export interface Problem {
	kind: "cross" | "under";
	/** The cards whose connectors cross, or the connector's card and the card it runs under. */
	a: string;
	b: string;
}

/** Connectors that cross another one, or run under a card that is not one of their two ends. */
export function wireProblems(m: WireMap, limit = 50): Problem[] {
	const out: Problem[] = [];
	const ids = [...m.wires.keys()];
	const scale = (id: string) => {
		const c = m.cards.get(id);
		return c ? Math.min(c.w, c.h) : 1;
	};
	for (let i = 0; i < ids.length && out.length < limit; i++) {
		const a = ids[i]!;
		const sa = m.wires.get(a)!;
		for (let j = i + 1; j < ids.length && out.length < limit; j++) {
			const b = ids[j]!;
			// Siblings share their stem: they meet, never cross.
			if (m.parent.get(a) === m.parent.get(b)) continue;
			const eps = Math.min(scale(a), scale(b)) * 0.01;
			if (sa.some((x) => m.wires.get(b)!.some((y) => cross(x, y, eps)))) out.push({ kind: "cross", a, b });
		}
		for (const [cid, r] of m.cards) {
			if (cid === a || cid === m.parent.get(a)) continue;
			if (sa.some((s) => through(s, r, Math.min(r.w, r.h) * 0.02))) {
				out.push({ kind: "under", a, b: cid });
				if (out.length >= limit) break;
			}
		}
	}
	return out;
}

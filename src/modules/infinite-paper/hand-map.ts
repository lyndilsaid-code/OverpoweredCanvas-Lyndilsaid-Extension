/**
 * Mind maps drawn by hand: what the last strokes of the pen are, when the mode is on (pure, no
 * Obsidian imports). Only a few plain shapes count; anything else stays a drawing.
 *
 * - A rectangle (one stroke, or up to four whose ends meet) is a card. Round handwriting it may be
 *   small or have round corners; empty it must be large and square, so letters stay letters.
 * - A line or an arrow from one card to another is a connector.
 * - An arrow (with its head) from a card to empty paper is a connector to a new card there.
 * - A head drawn on a connector just made gives its direction.
 *
 * `px` is how many paper units a screen pixel is: everything is judged by its size on screen.
 */
import { boundsOf, type Rect } from "../schema/geometry";
import type { Pt } from "../schema/model";
import { headOf, pathLength, recognizeBoxStroke, recognizeSign } from "../schema/recognize";

export interface MapCard extends Rect {
	id: string;
}

/** A connector made from a drawn line a moment ago: its head may still come. */
export interface MapLink {
	start: Pt;
	end: Pt;
}

export type MapRead =
	| { kind: "card"; box: Rect; parts: number }
	| { kind: "link"; from: string; to: string | null; path: Pt[]; parts: number }
	| { kind: "head"; flip: boolean; parts: number }
	| null;

/** How near a card a line must start or end (screen px). */
const NEAR = 28;
/** How near a connector's end its head is drawn. */
const HEAD_NEAR = 36;

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const inside = (r: Rect, p: Pt) => p.x >= r.x && p.y >= r.y && p.x <= r.x + r.w && p.y <= r.y + r.h;
const holds = (out: Rect, r: Rect) => inside(out, { x: r.x, y: r.y }) && inside(out, { x: r.x + r.w, y: r.y + r.h });

/** How far a point is from a box (0 inside it). */
function away(r: Rect, p: Pt): number {
	return Math.hypot(Math.max(r.x - p.x, 0, p.x - r.x - r.w), Math.max(r.y - p.y, 0, p.y - r.y - r.h));
}

/** The card a line's end is at: the nearest one, the smallest when several hold it. */
function cardNear(cards: readonly MapCard[], p: Pt, reach: number): MapCard | null {
	let best: MapCard | null = null;
	let bestD = reach;
	for (const c of cards) {
		const d = away(c, p);
		if (d < bestD || (d === bestD && best && c.w * c.h < best.w * best.h)) {
			best = c;
			bestD = d;
		}
	}
	return best;
}

/** Strokes whose ends meet, as one path; null when they do not. */
export function joinStrokes(strokes: readonly (readonly Pt[])[], reach: number): Pt[] | null {
	let path = [...strokes[0]!];
	const rest = strokes.slice(1).map((s) => [...s]);
	while (rest.length) {
		const a = path[0]!;
		const z = path[path.length - 1]!;
		let best = { i: -1, d: reach, way: 0 };
		rest.forEach((s, i) => {
			const [b, e] = [s[0]!, s[s.length - 1]!];
			[dist(z, b), dist(z, e), dist(a, e), dist(a, b)].forEach((d, way) => {
				if (d < best.d) best = { i, d, way };
			});
		});
		if (best.i < 0) return null;
		const s = rest.splice(best.i, 1)[0]!;
		if (best.way === 1 || best.way === 3) s.reverse();
		path = best.way < 2 ? [...path, ...s] : [...s, ...path];
	}
	return path;
}

/** The rectangle a closed path is, or null. `full`: there is something in it (`has`). */
function rectangle(path: readonly Pt[], px: number, has: (r: Rect) => boolean): Rect | null {
	const b = boundsOf(path);
	const small = Math.min(b.w, b.h);
	const large = Math.max(b.w, b.h);
	if (small < 30 * px || large < 60 * px) return null;
	const read = recognizeBoxStroke(path, px);
	if (read?.kind !== "box" || (read.form !== "rect" && read.form !== "round")) return null;
	// How far the hand strays from the four sides, and whether it runs along all of them.
	let stray = 0;
	for (const p of path) stray += Math.min(Math.abs(p.x - b.x), Math.abs(p.x - b.x - b.w), Math.abs(p.y - b.y), Math.abs(p.y - b.y - b.h));
	if (stray / path.length > small * 0.08) return null;
	if (pathLength(path) > 2.8 * (b.w + b.h)) return null;
	if (!has(b) && (read.form !== "rect" || small < 44 * px || large < 80 * px)) return null;
	return b;
}

/**
 * What the last strokes are. `strokes`: those drawn one right after the other, the newest last.
 * `has`: whether handwriting other than the strokes themselves lies in a box.
 */
export function readMap(strokes: readonly (readonly Pt[])[], cards: readonly MapCard[], px: number, has: (r: Rect, parts: number) => boolean, link: MapLink | null = null): MapRead {
	const last = strokes[strokes.length - 1];
	if (!last || last.length < 2) return null;
	const sign = recognizeSign([last], px);
	if (link && sign?.kind === "chevron") {
		const b = boundsOf(last);
		const mid = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
		const toEnd = Math.min(dist(sign.tip, link.end), dist(mid, link.end));
		const toStart = Math.min(dist(sign.tip, link.start), dist(mid, link.start));
		if (Math.min(toEnd, toStart) < HEAD_NEAR * px) return { kind: "head", flip: toStart < toEnd, parts: 1 };
	}
	for (let parts = 1; parts <= Math.min(4, strokes.length); parts++) {
		const some = strokes.slice(-parts);
		const size = boundsOf(some.flat());
		const path = parts === 1 ? [...last] : joinStrokes(some, Math.max(22 * px, 0.12 * Math.hypot(size.w, size.h)));
		if (!path) continue;
		const box = rectangle(path, px, (r) => has(r, parts));
		if (!box) continue;
		// Round whole cards, or inside one: a drawing.
		const mid = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
		if (cards.some((c) => holds(box, c) || inside(c, mid))) return null;
		return { kind: "card", box, parts };
	}
	const connector = (path: readonly Pt[], parts: number, headed: boolean): MapRead => {
		const a = path[0]!;
		const z = path[path.length - 1]!;
		const from = cardNear(cards, a, NEAR * px);
		if (!from) return null;
		const to = cardNear(cards, z, NEAR * px);
		if (to && to.id !== from.id) {
			if (holds(from, to) || holds(to, from) || dist(a, z) < 16 * px || pathLength(path) > 2.5 * dist(a, z)) return null;
			return { kind: "link", from: from.id, to: to.id, path: [...path], parts };
		}
		if (!to && headed && away(from, z) > 40 * px && pathLength(path) > 60 * px) return { kind: "link", from: from.id, to: null, path: [...path], parts };
		return null;
	};
	if (strokes.length > 1) {
		const two = recognizeSign(strokes.slice(-2), px);
		const read = two?.kind === "arrow" ? connector(two.pts, 2, true) : null;
		if (read) return read;
	}
	const line = connector(last, 1, false);
	if (line) return line;
	const shaft = headOf(last, px) ?? (sign?.kind === "arrow" ? sign.pts : null);
	// A head is small: a longer way back is a bend or a word.
	return shaft && pathLength(last) - pathLength(shaft) < 120 * px ? connector(shaft, 1, true) : null;
}

export type Side = "top" | "bottom" | "left" | "right";

/** The side of a card a path leaves it by (`path` runs away from the card). */
export function sideLeft(r: Rect, path: readonly Pt[]): Side {
	const p = path.find((q) => !inside(r, q)) ?? path[path.length - 1]!;
	const gaps: [Side, number][] = [
		["left", r.x - p.x],
		["right", p.x - r.x - r.w],
		["top", r.y - p.y],
		["bottom", p.y - r.y - r.h],
	];
	return gaps.sort((a, b) => b[1] - a[1])[0]![0];
}

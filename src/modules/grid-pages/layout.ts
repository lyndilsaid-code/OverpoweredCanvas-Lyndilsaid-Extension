/**
 * Grid pages (23 Dec spec, session 14): where grids go on the sheets. Pure geometry: sheets are
 * stacked from the top with a gap; a grid never lies across a sheet's edge (pushed past it, it
 * starts the next sheet, joined to its mother by a page link instead of a connector).
 */
import type { GridPlace } from "../../data/schema";

export type GridMode = "sheets" | "endless";

export interface Sheet {
	w: number;
	h: number;
	gap: number;
	margin: number;
}

/** A4 at 96 px per inch, portrait. */
export const A4: Sheet = { w: 794, h: 1123, gap: 48, margin: 36 };

export interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** The sheet a point is on (0 for the endless page). */
export function sheetAt(y: number, mode: GridMode, s: Sheet = A4): number {
	return mode === "endless" ? 0 : Math.max(0, Math.floor((y + s.gap / 2) / (s.h + s.gap)));
}

/** The top of a sheet. */
export const sheetTop = (k: number, s: Sheet = A4): number => k * (s.h + s.gap);

/**
 * A grid dropped at `b`: on sheets it stays inside one sheet's margins. Past the bottom or the
 * right edge it goes to the top left of the next sheet; above or left of the margins it is pushed in.
 */
export function snap(b: Box, mode: GridMode, s: Sheet = A4): { x: number; y: number } {
	if (mode === "endless") return { x: b.x, y: b.y };
	let k = sheetAt(b.y, mode, s);
	const top = sheetTop(k, s);
	let x = Math.max(s.margin, b.x);
	let y = Math.max(top + s.margin, b.y);
	const right = s.w - s.margin;
	const bottom = top + s.h - s.margin;
	if (x + b.w > right + 1) {
		// Past the right edge: the next sheet (a grid wider than the sheet stays at the left margin).
		if (b.x > s.margin + 1 && b.w <= right - s.margin) {
			k++;
			return { x: s.margin, y: sheetTop(k, s) + s.margin };
		}
		x = s.margin;
	}
	if (y + b.h > bottom + 1 && y > top + s.margin + 1) {
		k++;
		y = sheetTop(k, s) + s.margin;
	}
	return { x, y };
}

/** How many sheets the grids need (one more, empty, to drop into). */
export function sheetCount(boxes: readonly Box[], mode: GridMode, s: Sheet = A4): number {
	if (mode === "endless") return 1;
	let last = 0;
	for (const b of boxes) last = Math.max(last, sheetAt(b.y, mode, s));
	return last + 2;
}

/**
 * A place for a child grid with no place yet: to the right of its mother, below the children
 * already placed there; on sheets, when it does not fit to the right, under the mother.
 */
export function placeNear(mother: Box, size: { w: number; h: number }, taken: readonly Box[], mode: GridMode, s: Sheet = A4): { x: number; y: number } {
	const gapX = 56;
	const gapY = 24;
	const free = (b: Box) => !taken.some((t) => b.x < t.x + t.w + 8 && b.x + b.w + 8 > t.x && b.y < t.y + t.h + 8 && b.y + b.h + 8 > t.y);
	const right = { x: mother.x + mother.w + gapX, y: mother.y, w: size.w, h: size.h };
	const fitsRight = mode === "endless" || right.x + size.w <= s.w - s.margin;
	let b: Box = fitsRight ? right : { x: mother.x, y: mother.y + mother.h + gapY, w: size.w, h: size.h };
	for (let i = 0; i < 400 && !free(b); i++) b = { ...b, y: b.y + gapY + 8 };
	return snap(b, mode, s);
}

/** Pushed down (and on to the next sheet) until it covers no other grid. */
export function pushClear(b: Box, taken: readonly Box[], mode: GridMode, s: Sheet = A4): { x: number; y: number } {
	const gap = 24;
	let at = snap(b, mode, s);
	for (let i = 0; i < 400; i++) {
		const hit = taken.find((t) => at.x < t.x + t.w && at.x + b.w > t.x && at.y < t.y + t.h && at.y + b.h > t.y);
		if (!hit) break;
		at = snap({ ...b, x: at.x, y: hit.y + hit.h + gap }, mode, s);
	}
	return at;
}

/** How big a grid of natural size `w` x `h` is drawn when no size was chosen: as its mother grid, never wider or taller than a sheet. */
export function fitGrid(w: number, h: number, mother: number, mode: GridMode, s: Sheet = A4): number {
	if (mode === "endless" || !w || !h) return mother;
	return Math.min(mother, (s.w - 2 * s.margin) / w, (s.h - 2 * s.margin) / h);
}

/** A grid's line thickness: its own, else its mother grid's, else the default. */
export function borderOf(id: string, motherOf: (id: string) => string | undefined, grids: Readonly<Record<string, GridPlace>>, base: number): number {
	const seen = new Set<string>();
	for (let at: string | undefined = id; at && !seen.has(at); at = motherOf(at)) {
		seen.add(at);
		const own = grids[at]?.border;
		if (own !== undefined) return own;
	}
	return base;
}

/**
 * The connector from a cell to its child's grid: it leaves the mother grid at the edge that faces the
 * child. A child below it, with another grid in between, is reached around the side nearer to the cell,
 * each such connector in a `lane` of its own.
 */
export function connector(cell: Box, mother: Box, child: Box, others: readonly Box[], lane = 0): { from: { x: number; y: number }; to: { x: number; y: number }; d: string; around: boolean } {
	const cx = cell.x + cell.w / 2;
	const cy = cell.y + cell.h / 2;
	const top = child.y + Math.min(child.h / 2, 18);
	const curve = (a: { x: number; y: number }, b: { x: number; y: number }, c1: { x: number; y: number }, c2: { x: number; y: number }) => ({ from: a, to: b, around: false, d: `M${a.x} ${a.y} C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${b.x} ${b.y}` });
	const right = mother.x + mother.w;
	if (child.x >= right || child.x + child.w <= mother.x) {
		const out = child.x >= right ? 1 : -1;
		const a = { x: out > 0 ? right : mother.x, y: cy };
		const b = { x: out > 0 ? child.x : child.x + child.w, y: top };
		const bend = Math.max(24, Math.abs(b.x - a.x) / 2) * out;
		return curve(a, b, { x: a.x + bend, y: a.y }, { x: b.x - bend, y: b.y });
	}
	const bottom = mother.y + mother.h;
	const below = child.y >= bottom;
	const a = { x: cx, y: below ? bottom : mother.y };
	const b = { x: Math.min(child.x + child.w - 12, Math.max(child.x + 12, cx)), y: below ? child.y : child.y + child.h };
	const [y1, y2] = below ? [a.y, b.y] : [b.y, a.y];
	const [x1, x2] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
	if (!others.some((o) => o.x < x2 && o.x + o.w > x1 && o.y < y2 && o.y + o.h > y1)) {
		const bend = (b.y - a.y) / 2;
		return curve(a, b, { x: a.x, y: a.y + bend }, { x: b.x, y: b.y - bend });
	}
	// Around the side: past everything in between.
	const away = 10 + (lane % 4) * 6;
	const out = cx > mother.x + mother.w / 2 ? 1 : -1;
	const between = [mother, child, ...others.filter((o) => o.y < y2 && o.y + o.h > y1)];
	const side = out > 0 ? Math.max(...between.map((o) => o.x + o.w)) + away : Math.min(...between.map((o) => o.x)) - away;
	const from = { x: out > 0 ? right : mother.x, y: cy };
	const to = { x: out > 0 ? child.x + child.w : child.x, y: top };
	const r = 8 * Math.sign(to.y - from.y || 1);
	return { from, to, around: true, d: `M${from.x} ${from.y} H${side - 8 * out} Q${side} ${from.y} ${side} ${from.y + r} V${to.y - r} Q${side} ${to.y} ${side - 8 * out} ${to.y} H${to.x}` };
}

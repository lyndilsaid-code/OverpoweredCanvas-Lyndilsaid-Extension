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

/** A grid's text size and border: its own, else its mother grid's, else the defaults. */
export function lookOf(id: string, motherOf: (id: string) => string | undefined, grids: Readonly<Record<string, GridPlace>>, base: { font: number; border: number }): { font: number; border: number } {
	let font: number | undefined;
	let border: number | undefined;
	const seen = new Set<string>();
	for (let at: string | undefined = id; at && !seen.has(at) && (font === undefined || border === undefined); at = motherOf(at)) {
		seen.add(at);
		font ??= grids[at]?.font;
		border ??= grids[at]?.border;
	}
	return { font: font ?? base.font, border: border ?? base.border };
}

/**
 * Enhanced Markdown, phase 3: pages, columns and book mode (pure, unit-tested).
 *
 * - A note has a page format of its own (portrait or landscape, 1 to 3 columns, book mode, pages
 *   going down or across); a page can change it from there on (like a section in a word
 *   processor): the change is kept with the block the page starts with, so it stays with the text.
 * - Blocks fill a column, then the next one, then the next page. In book mode a heading (up to
 *   the chosen level) runs across the whole page and the text under it goes in columns of even
 *   height below it; the next such heading starts a new row.
 */
import type { BlockKind } from "./blocks";
import { gapBefore, type Placed } from "./flow";

export interface PageFormatSpec {
	/** Sheet size in px (already turned for landscape) and margin. */
	width: number;
	height: number;
	margin: number;
	columns: number;
	/** Room between columns (px). */
	gap: number;
	book: boolean;
	/** Book mode: headings up to this level run across the page. */
	bookLevel: number;
	/** Margins above and below the text (px); absent: `margin`. */
	top?: number;
	bottom?: number;
	/** No pages: one sheet as tall as the text. */
	continuous?: boolean;
}

export interface SectionItem {
	kind: BlockKind;
	level?: number;
	height: number;
	/** Indent inside its column (list nesting). */
	indent: number;
	/** Its width; absent: the column's width less the indent. */
	width?: number;
	hidden?: boolean;
	/** Which page format it is laid out with (index into the formats). */
	section: number;
	/** It may be split across pages (at one of its `breaks`); else it goes whole to the next page. */
	split?: boolean;
	/** Where it may be cut (px from its top, ascending): asked only when it does not fit. */
	breaks?: () => number[];
	/** Moved whole to the next page: the room it leaves is filled with a frame. */
	fill?: boolean;
}

/** The rest of a block split across pages: it shows the block from `from`, `h` tall. */
export interface Piece {
	index: number;
	sheet: number;
	x: number;
	y: number;
	w: number;
	h: number;
	from: number;
}

/** Room left empty at a page's foot by a block that went whole to the next page. */
export interface Filler {
	sheet: number;
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface SheetInfo {
	section: number;
	width: number;
	height: number;
}

export interface SectionFlow {
	placed: (Placed | null)[];
	sheets: SheetInfo[];
	pieces: Piece[];
	fillers: Filler[];
}

/** Margins of a format. */
export const topOf = (f: PageFormatSpec): number => f.top ?? f.margin;
export const bottomOf = (f: PageFormatSpec): number => f.bottom ?? f.margin;

/** A part of a split block is at least this many em tall (no single line left alone). */
const MIN_PART = 1.6;

/**
 * Where to cut a block that is shown from `from` on, with `room` left: the lowest allowed cut that
 * fits, leaving a part of at least `min` here and there. 0 when there is none.
 */
export function pickCut(breaks: number[], height: number, from: number, room: number, min: number): number {
	let best = 0;
	for (const b of breaks) {
		if (b <= from + min - 0.5) continue;
		if (b > from + room + 0.5) break;
		if (height - b < min - 0.5) continue;
		best = b;
	}
	return best;
}

/** A heading lower than this share of the text area goes to the next sheet with its text. */
const HEADING_KEEP = 0.85;

/** The width of one column of a format. */
export function columnWidth(f: PageFormatSpec): number {
	const text = f.width - f.margin * 2;
	const n = Math.max(1, f.columns);
	return (text - (n - 1) * f.gap) / n;
}

/** Whether a block runs across the whole page (a book mode heading, or anything with one column). */
export function spans(f: PageFormatSpec, kind: BlockKind, level?: number): boolean {
	return f.columns <= 1 || (f.book && kind === "heading" && (level ?? 1) <= f.bookLevel);
}

export function flowSections(items: SectionItem[], formats: PageFormatSpec[], em: number): SectionFlow {
	const placed: (Placed | null)[] = items.map(() => null);
	const sheets: SheetInfo[] = [];
	const pieces: Piece[] = [];
	const fillers: Filler[] = [];
	let f = formats[0]!;
	let sheet = -1;
	/** How far down the current row starts on this sheet (text area px). */
	let y = 0;
	let prev: BlockKind | null = null;
	const area = () => (f.continuous ? Infinity : f.height - topOf(f) - bottomOf(f));
	/** How far down each sheet's text goes (continuous sheets end there). */
	const used: number[] = [];
	const newSheet = (section: number) => {
		f = formats[section] ?? formats[0]!;
		sheets.push({ section, width: f.width, height: f.height });
		sheet = sheets.length - 1;
		y = 0;
		prev = null;
	};
	const grow = (bottom: number) => {
		const s = sheets[sheet]!;
		used[sheet] = Math.max(used[sheet] ?? 0, bottom);
		if (bottom > area()) s.height = Math.max(s.height, bottom + topOf(f) + bottomOf(f));
	};
	let i = 0;
	while (i < items.length) {
		const it = items[i]!;
		if (it.hidden) {
			i++;
			continue;
		}
		// A new format starts on a new sheet.
		if (sheet < 0 || it.section !== sheets[sheet]!.section) {
			if (sheet < 0 || y > 0 || prev !== null) newSheet(it.section);
			else {
				f = formats[it.section] ?? formats[0]!;
				sheets[sheet] = { section: it.section, width: f.width, height: f.height };
			}
		}
		const text = f.width - f.margin * 2;
		if (spans(f, it.kind, it.level)) {
			// Across the page, under the row before it.
			const gap = y === 0 ? 0 : gapBefore(it.kind, prev) * em;
			let top = y + gap;
			const next = items.slice(i + 1).find((n) => !n.hidden);
			const fits = top + it.height <= area();
			const lonely = it.kind === "heading" && y > 0 && next && (top > area() * HEADING_KEEP || top + it.height + em + Math.min(next.height, area() / 3) > area());
			const indent = it.width === undefined ? Math.min(it.indent, text * 0.6) : it.indent;
			const x = f.margin + indent;
			const w = it.width ?? text - indent;
			// Too tall for what is left (or for any page): split it at a line, when it may be.
			if (!fits && !lonely && it.split && it.breaks && (y > 0 || it.height > area())) {
				const breaks = it.breaks();
				const cut = pickCut(breaks, it.height, 0, area() - top, em * MIN_PART);
				if (cut > 0) {
					placed[i] = { sheet, x, y: topOf(f) + top, w, h: cut, full: it.height };
					grow(top + cut);
					let from = cut;
					for (;;) {
						newSheet(it.section);
						const rest = it.height - from;
						const next = rest > area() ? pickCut(breaks, it.height, from, area(), em * MIN_PART) : 0;
						const h = next > 0 ? next - from : rest;
						pieces.push({ index: i, sheet, x, y: topOf(f), w, h, from });
						grow(h);
						y = h;
						if (next <= 0) break;
						from = next;
					}
					prev = it.kind;
					i++;
					continue;
				}
			}
			if ((!fits || lonely) && y > 0) {
				// Moved whole: the room it leaves can be filled.
				const room = area() - top;
				if (it.fill && !lonely && room > em * 3) fillers.push({ sheet, x: f.margin, y: topOf(f) + top, w: text, h: room });
				newSheet(it.section);
				top = 0;
			}
			placed[i] = { sheet, x, y: topOf(f) + top, w, h: it.height };
			y = top + it.height;
			grow(y);
			prev = it.kind;
			i++;
			continue;
		}
		// A run of blocks in columns: up to the next block that spans, or another format.
		const run: number[] = [];
		let j = i;
		while (j < items.length) {
			const b = items[j]!;
			if (!b.hidden) {
				if (b.section !== it.section || spans(f, b.kind, b.level)) break;
				run.push(j);
			}
			j++;
		}
		placeRun(run);
		i = j;
	}
	// Continuous: each sheet ends where its text does.
	sheets.forEach((sh, k) => {
		const fk = formats[sh.section] ?? formats[0]!;
		if (fk.continuous) sh.height = Math.max(em * 4, (used[k] ?? 0)) + topOf(fk) + bottomOf(fk);
	});
	return { placed, sheets, pieces, fillers };

	/** Lays a run out in the columns of the current format, page after page. */
	function placeRun(run: number[]): void {
		const cw = columnWidth(f);
		const n = Math.max(1, f.columns);
		let rest = [...run];
		let rowTop = y === 0 ? 0 : y + gapBefore(items[rest[0]!]!.kind, prev) * em;
		while (rest.length) {
			let avail = area() - rowTop;
			if (avail < em * 3 && rowTop > 0) {
				newSheet(items[rest[0]!]!.section);
				rowTop = 0;
				avail = area();
			}
			const heights = rest.map((k) => items[k]!.height);
			const total = heights.reduce((a, h, x) => a + h + (x ? gapBefore(items[rest[x]!]!.kind, items[rest[x - 1]!]!.kind) * em : 0), 0);
			// Book mode: when the run fits on this page, its columns are of even height.
			let cap = avail;
			if ((f.book || f.continuous) && total <= n * avail) {
				cap = Math.max(total / n, ...heights);
				while (cap < avail && columnsNeeded(rest, cap) > n) cap = Math.min(avail, cap * 1.05 + 1);
			}
			const used = fill(rest, cap, Math.min(avail, Math.max(cap, avail)), n, cw, rowTop);
			rest = rest.slice(used.count);
			y = rowTop + used.bottom;
			prev = used.last;
			if (rest.length) {
				newSheet(items[rest[0]!]!.section);
				rowTop = 0;
			}
		}
	}

	/** How many columns `run` takes when each holds up to `cap`. */
	function columnsNeeded(run: number[], cap: number): number {
		let cols = 1;
		let h = 0;
		let p: BlockKind | null = null;
		for (const k of run) {
			const it = items[k]!;
			const g = h === 0 ? 0 : gapBefore(it.kind, p) * em;
			if (h > 0 && h + g + it.height > cap + 0.5) {
				cols++;
				h = it.height;
			} else h += g + it.height;
			p = it.kind;
		}
		return cols;
	}

	/** Fills up to `n` columns (each up to `cap`, never past `avail`); returns how many blocks went in. */
	function fill(run: number[], cap: number, avail: number, n: number, cw: number, rowTop: number): { count: number; bottom: number; last: BlockKind | null } {
		let col = 0;
		let h = 0;
		let bottom = 0;
		let p: BlockKind | null = null;
		let count = 0;
		for (const k of run) {
			const it = items[k]!;
			const g = h === 0 ? 0 : gapBefore(it.kind, p) * em;
			const limit = col === n - 1 ? avail : cap;
			if (h > 0 && h + g + it.height > limit + 0.5) {
				if (col + 1 >= n) break;
				col++;
				h = 0;
				p = null;
			}
			const top = h === 0 ? 0 : h + gapBefore(it.kind, p) * em;
			const indent = it.width === undefined ? Math.min(it.indent, cw * 0.6) : it.indent;
			placed[k] = { sheet, x: f.margin + col * (cw + f.gap) + indent, y: topOf(f) + rowTop + top, w: it.width ?? cw - indent, h: it.height };
			h = top + it.height;
			bottom = Math.max(bottom, h);
			grow(rowTop + h);
			p = it.kind;
			count++;
		}
		// Nothing fitted (a block taller than the page): it goes in alone.
		if (!count && run.length) {
			const k = run[0]!;
			const it = items[k]!;
			placed[k] = { sheet, x: f.margin + (it.width === undefined ? Math.min(it.indent, cw * 0.6) : it.indent), y: topOf(f) + rowTop, w: it.width ?? cw, h: it.height };
			grow(rowTop + it.height);
			return { count: 1, bottom: it.height, last: it.kind };
		}
		return { count, bottom, last: p };
	}
}

/** Where each sheet goes: one under the other (centered on the widest), or side by side (tops in line). */
export function sheetPositions(sheets: { width: number; height: number }[], gap: number, across: boolean): { x: number; y: number }[] {
	const widest = Math.max(0, ...sheets.map((s) => s.width));
	let at = 0;
	return sheets.map((s) => {
		const p = across ? { x: at, y: 0 } : { x: (widest - s.width) / 2, y: at };
		at += (across ? s.width : s.height) + gap;
		return p;
	});
}

/** A note's own page layout (kept beside it, with its ink). */
export interface NoteLayout {
	landscape?: boolean;
	columns?: number;
	book?: boolean;
	across?: boolean;
	/** From the page that starts with this block on: another format. */
	pages?: PageOverride[];
}

export interface PageOverride {
	a: { b: string; n: number; line: number };
	landscape?: boolean;
	columns?: number;
}

export function readLayout(raw: unknown): NoteLayout | undefined {
	if (!raw || typeof raw !== "object") return undefined;
	const r = raw as Record<string, unknown>;
	const out: NoteLayout = {};
	if (typeof r.landscape === "boolean") out.landscape = r.landscape;
	if (typeof r.columns === "number" && r.columns >= 1 && r.columns <= 3) out.columns = Math.round(r.columns);
	if (typeof r.book === "boolean") out.book = r.book;
	if (typeof r.across === "boolean") out.across = r.across;
	if (Array.isArray(r.pages)) {
		out.pages = [];
		for (const p of r.pages) {
			const o = p as Partial<PageOverride> | null;
			if (!o || !o.a || typeof o.a.b !== "string") continue;
			const page: PageOverride = { a: { b: o.a.b, n: typeof o.a.n === "number" ? o.a.n : 0, line: typeof o.a.line === "number" ? o.a.line : 0 } };
			if (typeof o.landscape === "boolean") page.landscape = o.landscape;
			if (typeof o.columns === "number" && o.columns >= 1 && o.columns <= 3) page.columns = Math.round(o.columns);
			out.pages.push(page);
		}
	}
	return out;
}

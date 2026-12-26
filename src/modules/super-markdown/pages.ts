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
import { FONT_FAMILY } from "../../data/schema";
import type { BlockKind } from "./blocks";
import { gapBefore, type Placed } from "./flow";
import type { ConvStyle } from "./convert";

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
	/**
	 * Book mode: how tall a row of columns gets before the text goes on in a new row below (share of
	 * the page's text height, 1 = the whole page).
	 */
	rowShare?: number;
	/** A line in the heading's color above every heading (24 Dec: pages side by side). */
	headRules?: boolean;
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
	/** Book mode: it starts a block of text of its own (a paragraph, a top list item), a dashed line above it. */
	starts?: boolean;
	/** A break put in by hand before it (23 Dec): it starts a new page, or the next column. */
	breakBefore?: "page" | "column";
}

/**
 * Book mode lines, in the color of the section's heading (`group`, the heading's index): above each
 * heading (section), between rows of columns of the same heading (row), between columns (column),
 * between blocks of text in a column (block, dashed).
 */
export interface Rule {
	kind: "section" | "row" | "column" | "block";
	sheet: number;
	x: number;
	y: number;
	/** Length: across for every kind but `column` (down). */
	len: number;
	group: number;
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
	rules: Rule[];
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
	const rules: Rule[] = [];
	/** The heading the blocks now are under (its index), for the lines' color. */
	let group = -1;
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
		// A page break by hand: what follows starts a new page.
		if (it.breakBefore && y > 0 && (it.breakBefore === "page" || spans(f, it.kind, it.level) || f.columns <= 1)) {
			// The room a break by hand leaves gets the same ornament as any other empty space.
			const room = area() - y - em;
			if (room > em * 3 && !f.continuous) fillers.push({ sheet, x: f.margin, y: topOf(f) + y + em / 2, w: f.width - f.margin * 2, h: room });
			newSheet(it.section);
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
			if (it.kind === "heading") {
				group = i;
				// Book mode: a line in the heading's color opens its section.
				if (((f.book && f.columns > 1) || f.headRules) && top > 0) rules.push({ kind: "section", sheet, x: f.margin, y: topOf(f) + top - Math.min(gap, em) / 2, len: text, group });
			}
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
				if (b.section !== it.section || spans(f, b.kind, b.level) || (b.breakBefore === "page" && run.length)) break;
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
	return { placed, sheets, pieces, fillers, rules };

	/** Lays a run out in the columns of the current format, page after page (book mode: rows of columns). */
	function placeRun(run: number[]): void {
		const cw = columnWidth(f);
		const n = Math.max(1, f.columns);
		const book = f.book && n > 1;
		/** What is left to place: each block from where it goes on (> 0: the rest of a split block). */
		let queue = run.map((k) => ({ k, from: 0 }));
		let rowTop = y === 0 ? 0 : y + gapBefore(items[queue[0]!.k]!.kind, prev) * em;
		const rowGap = em * 1.4;
		while (queue.length) {
			let avail = area() - rowTop;
			if (avail < em * 3 && rowTop > 0) {
				newSheet(items[queue[0]!.k]!.section);
				rowTop = 0;
				avail = area();
			}
			// Book mode: a row is at most this tall; the text goes on in a new row below it.
			const tall = book && !f.continuous ? Math.max(em * 4, Math.min(avail, (area() * (f.rowShare ?? 1)))) : avail;
			const rest = queue.map((q) => items[q.k]!.height - q.from);
			const total = rest.reduce((a, h, x) => a + h + (x ? gapBefore(items[queue[x]!.k]!.kind, items[queue[x - 1]!.k]!.kind) * em : 0), 0);
			// When what is left fits in this row, its columns are of even height.
			let cap = tall;
			if ((book || f.continuous) && total <= n * tall) {
				cap = Math.max(total / n, Math.min(tall, Math.max(...rest)));
				while (cap < tall && columnsNeeded(queue, cap) > n) cap = Math.min(tall, cap * 1.05 + 1);
			}
			const used = fillRow(queue, cap, book ? Math.min(avail, Math.max(cap, tall)) : Math.min(avail, Math.max(cap, avail)), n, cw, rowTop, book);
			queue = used.rest;
			y = rowTop + used.bottom;
			prev = used.last;
			if (!queue.length) break;
			if (items[queue[0]!.k]!.breakBefore === "page" && queue[0]!.from === 0) {
				newSheet(items[queue[0]!.k]!.section);
				rowTop = 0;
				continue;
			}
			if (book && y + rowGap + em * 3 <= area()) {
				// Another row of the same section, under a line.
				rules.push({ kind: "row", sheet, x: f.margin, y: topOf(f) + y + rowGap / 2, len: f.width - f.margin * 2, group });
				rowTop = y + rowGap;
				prev = null;
			} else {
				newSheet(items[queue[0]!.k]!.section);
				rowTop = 0;
			}
		}
	}

	/** How many columns what is left takes when each holds up to `cap`. */
	function columnsNeeded(queue: { k: number; from: number }[], cap: number): number {
		let cols = 1;
		let h = 0;
		let p: BlockKind | null = null;
		for (const q of queue) {
			const it = items[q.k]!;
			const rem = it.height - q.from;
			const g = h === 0 ? 0 : gapBefore(it.kind, p) * em;
			if (h > 0 && h + g + rem > cap + 0.5) {
				cols++;
				h = rem;
			} else h += g + rem;
			p = it.kind;
		}
		return cols;
	}

	/**
	 * Fills up to `n` columns of one row (each up to `cap`, the last up to `last`); a block that does
	 * not fit goes on in the next column from a line, when it may be split. Returns what is left.
	 */
	function fillRow(queue: { k: number; from: number }[], cap: number, last: number, n: number, cw: number, rowTop: number, book: boolean): { rest: { k: number; from: number }[]; bottom: number; last: BlockKind | null } {
		let col = 0;
		let h = 0;
		let bottom = 0;
		let p: BlockKind | null = null;
		const colX = (c: number) => f.margin + c * (cw + f.gap);
		const place = (k: number, from: number, part: number, top: number) => {
			const it = items[k]!;
			const indent = it.width === undefined ? Math.min(it.indent, cw * 0.6) : it.indent;
			const x = colX(col) + indent;
			const w = it.width ?? cw - indent;
			const yy = topOf(f) + rowTop + top;
			if (from === 0) placed[k] = part < it.height - 0.5 ? { sheet, x, y: yy, w, h: part, full: it.height } : { sheet, x, y: yy, w, h: it.height };
			else pieces.push({ index: k, sheet, x, y: yy, w, h: part, from });
			let ruled = false;
			if (it.kind === "heading" && from === 0 && f.headRules) {
				group = k;
				// 24 Dec: pages side by side, a line in the heading's color above it.
				if (top > 0) {
					rules.push({ kind: "section", sheet, x: colX(col), y: yy - gapBefore(it.kind, p) * em / 2, len: cw, group });
					ruled = true;
				}
			}
			// Book mode: a dashed line above a new block of text in the column.
			if (!ruled && book && top > 0 && from === 0 && it.starts) rules.push({ kind: "block", sheet, x: colX(col), y: yy - gapBefore(it.kind, p) * em / 2, len: cw, group });
			h = top + part;
			bottom = Math.max(bottom, h);
			grow(rowTop + h);
			p = it.kind;
		};
		const nextColumn = (room: number, it: SectionItem) => {
			if (it.fill && room > em * 3 && !book) fillers.push({ sheet, x: colX(col), y: topOf(f) + rowTop + h, w: cw, h: room });
			col++;
			h = 0;
			p = null;
		};
		let idx = 0;
		let from = queue[0]?.from ?? 0;
		while (idx < queue.length) {
			const k = queue[idx]!.k;
			const it = items[k]!;
			// A column break by hand: it starts the next column (after the last one, the next row or page).
			if (it.breakBefore === "column" && from === 0 && h > 0 && placed[k] === null) {
				if (col + 1 >= n) return done(queue.slice(idx));
				nextColumn(0, { ...it, fill: false });
			}
			const rem = it.height - from;
			const limit = col === n - 1 ? last : cap;
			const g = h === 0 ? 0 : gapBefore(it.kind, p) * em;
			const room = limit - h - g;
			if (rem > room + 0.5) {
				// Split it here at a line, the rest at the top of the next column.
				const cut = it.split && it.breaks ? pickCut(it.breaks(), it.height, from, room, em * MIN_PART) : 0;
				if (cut > 0) {
					place(k, from, cut - from, h + g);
					from = cut;
					if (col + 1 >= n) return done([{ k, from }, ...queue.slice(idx + 1)]);
					nextColumn(0, it);
					continue;
				}
				if (h > 0) {
					if (col + 1 >= n) return done([{ k, from }, ...queue.slice(idx + 1)]);
					nextColumn(limit - h, it);
					continue;
				}
			}
			// It fits (or nothing fits it: it goes in alone, its sheet grows).
			place(k, from, rem, h + g);
			idx++;
			from = queue[idx]?.from ?? 0;
		}
		return done([]);

		function done(rest: { k: number; from: number }[]): { rest: { k: number; from: number }[]; bottom: number; last: BlockKind | null } {
			// Book mode: lines between the columns that hold text.
			if (book) for (let c = 1; c <= col; c++) rules.push({ kind: "column", sheet, x: colX(c) - f.gap / 2, y: topOf(f) + rowTop, len: bottom, group });
			return { rest, bottom, last: p };
		}
	}
}

/**
 * Where each sheet goes: one under the other (centered on the widest), side by side (tops in
 * line), or in rows of three touching each other (like one landscape page in three big columns).
 */
export function sheetPositions(sheets: { width: number; height: number }[], gap: number, across: boolean, three = false, perRow = 3): { x: number; y: number }[] {
	if (three && !across) {
		const out: { x: number; y: number }[] = [];
		let top = 0;
		const n = Math.max(2, Math.min(5, Math.round(perRow)));
		for (let r = 0; r < sheets.length; r += n) {
			let x = 0;
			let tall = 0;
			for (let k = r; k < Math.min(r + n, sheets.length); k++) {
				out.push({ x, y: top });
				x += sheets[k]!.width;
				tall = Math.max(tall, sheets[k]!.height);
			}
			top += tall + gap;
		}
		return out;
	}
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
	/** Three pages side by side in rows (a landscape page of three big columns). */
	three?: boolean;
	/** Book mode: how tall a row of columns gets (share of the page). */
	bookRow?: number;
	/** Pages side by side (24 Dec): how many in a row (2-5), their height (share of the page's own), lines above headings. */
	rowPages?: number;
	rowHeight?: number;
	headRules?: boolean;
	/** 26 Dec: headings of these levels start the next column or a new page. */
	headStart?: Partial<Record<1 | 2 | 3 | 4 | 5 | 6, "column" | "page">>;
	/** From the page that starts with this block on: another format. */
	pages?: PageOverride[];
	/** 26 Dec: this note's font, and its headings' ("" = as the theme, whatever the settings say). */
	font?: string;
	headFont?: string;
	/** This note's look of tables and diagrams (over the settings, under a part's own options). Read in ink.ts. */
	conv?: Partial<ConvStyle>;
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
	if (typeof r.three === "boolean") out.three = r.three;
	if (typeof r.bookRow === "number" && r.bookRow >= 0.2 && r.bookRow <= 1) out.bookRow = r.bookRow;
	if (typeof r.rowPages === "number" && r.rowPages >= 2 && r.rowPages <= 5) out.rowPages = Math.round(r.rowPages);
	if (typeof r.rowHeight === "number" && r.rowHeight >= 0.3 && r.rowHeight <= 2) out.rowHeight = r.rowHeight;
	if (typeof r.headRules === "boolean") out.headRules = r.headRules;
	for (const k of ["font", "headFont"] as const) {
		const v = r[k];
		if (typeof v === "string" && (v === "" || FONT_FAMILY.test(v))) out[k] = v;
	}
	if (r.headStart && typeof r.headStart === "object") {
		const own: NonNullable<NoteLayout["headStart"]> = {};
		for (const l of [1, 2, 3, 4, 5, 6] as const) {
			const v = (r.headStart as Record<string, unknown>)[l];
			if (v === "column" || v === "page") own[l] = v;
		}
		if (Object.keys(own).length) out.headStart = own;
	}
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

/** A jump of the reading order to another column or page: from the bottom of one run to the top of the next. */
export interface ColumnHop {
	from: { sheet: number; x: number; y: number; w: number };
	to: { sheet: number; x: number; y: number; w: number };
}

/**
 * Where the reading goes on in another column (23 Dec): the end of each column, and of each page
 * when pages lie side by side (rows of three, or across). Blocks across the page (book headings)
 * start a new run; a column after such a block is not a jump. One column of pages under one
 * another has none (the next page is just below).
 */
export function columnHops(flow: Pick<SectionFlow, "placed" | "pieces" | "sheets">, formats: readonly PageFormatSpec[], sideBySide: boolean): ColumnHop[] {
	type Run = { sheet: number; key: string; x: number; w: number; top: number; bottom: number };
	const runs: Run[] = [];
	const pieces = new Map<number, Piece[]>();
	for (const pc of flow.pieces) pieces.set(pc.index, [...(pieces.get(pc.index) ?? []), pc]);
	const add = (sheet: number, x: number, y: number, w: number, h: number) => {
		const info = flow.sheets[sheet];
		const f = info ? formats[info.section] : undefined;
		if (!f || h <= 0) return;
		const cw = columnWidth(f);
		const left = f.margin;
		const across = f.columns > 1 && w > cw + 1;
		const col = across ? -1 : f.columns > 1 ? Math.max(0, Math.min(f.columns - 1, Math.floor((x - left + f.gap / 2) / (cw + f.gap)))) : 0;
		const key = across ? `${sheet}:span:${y}` : `${sheet}:${col}`;
		const cx = across ? left : left + col * (cw + f.gap);
		const last = runs[runs.length - 1];
		if (last && last.key === key) {
			last.bottom = Math.max(last.bottom, y + h);
			return;
		}
		runs.push({ sheet, key, x: cx, w: across ? f.width - f.margin * 2 : cw, top: y, bottom: y + h });
	};
	flow.placed.forEach((p, i) => {
		if (p) add(p.sheet, p.x, p.y, p.w, p.h);
		for (const pc of (pieces.get(i) ?? []).sort((a, b) => a.from - b.from)) add(pc.sheet, pc.x, pc.y, pc.w, pc.h);
	});
	const hops: ColumnHop[] = [];
	for (let k = 1; k < runs.length; k++) {
		const a = runs[k - 1]!;
		const b = runs[k]!;
		if (a.key.includes(":span:") || b.key.includes(":span:")) continue;
		const fa = formats[flow.sheets[a.sheet]?.section ?? 0];
		const fb = formats[flow.sheets[b.sheet]?.section ?? 0];
		const multi = (fa?.columns ?? 1) > 1 || (fb?.columns ?? 1) > 1;
		if (!multi && !(sideBySide && a.sheet !== b.sheet)) continue;
		hops.push({ from: { sheet: a.sheet, x: a.x, y: a.bottom, w: a.w }, to: { sheet: b.sheet, x: b.x, y: b.top, w: b.w } });
	}
	return hops;
}

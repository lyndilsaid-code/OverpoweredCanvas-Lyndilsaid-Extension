/**
 * Enhanced Markdown: pen strokes on a note (pure, unit-tested). The note stays plain Markdown, so
 * the ink is kept beside it, in a file of its own. Each stroke sticks to a block (the one it was
 * drawn on): its points are kept from that block's top-left corner, so when text above it changes
 * and the block moves, the stroke moves with it. A stroke drawn where there is no block sticks to
 * its sheet.
 */
import type { Stroke } from "../../data/schema";
import type { MdBlock } from "./blocks";
import { readLayout, type NoteLayout } from "./pages";
import { readConvs, readStyle, type Conv } from "./convert";
import { readNoteAnchors, type NoteAnchor } from "./notes";

/** What a stroke sticks to: a block (by its text's key, which of the blocks with that key, and its first line then), or a sheet. */
export type InkAnchor = { b: string; n: number; line: number } | { s: number };

/** A stroke as kept: points from its anchor's corner, in units of `k` sheet px (ink drawn deep in the zoom keeps small numbers). */
export interface InkStroke extends Stroke {
	k: number;
	a: InkAnchor;
	/** Phase 7: the word it was drawn by (its text, which of the same, and where that word was from the block's corner, sheet px): when the block's text changes, the stroke follows the word. */
	w?: { q: string; n: number; dx: number; dy: number; h?: number };
}

export const MARK_KINDS = ["box", "ellipse", "underline", "highlight", "divider", "halfbox"] as const;

/** Phase 7: a mark tied to words of a block (drawn from where the words are now). */
export interface WordMark {
	id: string;
	kind: (typeof MARK_KINDS)[number];
	a: InkAnchor;
	/** The words (as shown) and which of the same in the block. */
	q: string;
	n: number;
	/** A divider: at the end of the words (or at their start). */
	edge?: "start" | "end";
	color: string;
	/** Line width at a 16 px text (it grows with the text). */
	size: number;
	/** Underline: single, double or wavy. Box: round, sharp, dashed or double. */
	style?: string;
	/** Session 9: a background (box, half box, ellipse). */
	fill?: string;
	/** Session 9: lines inside the mark between syllables (characters of `q` from its start), and each piece's own background. */
	cuts?: number[];
	segs?: (string | null)[];
}

export interface InkFile {
	v: 1;
	strokes: InkStroke[];
	/** The note's own page layout (phase 3). */
	layout?: NoteLayout;
	/** Parts shown in another form (phase 5). */
	convs?: Conv[];
	/** Marks tied to words (phase 7). */
	marks?: WordMark[];
	/** Annotations: the words each belongs to (their text is a hidden section of the note, session 8). */
	notes?: NoteAnchor[];
	/**
	 * Breaks and lines put in by hand before a block (23 Dec): a new page, a new column, or a line
	 * of its own thickness (px at the text size) and color. Only the view: the note's text is untouched.
	 */
	breaks?: UserBreak[];
}

export interface UserBreak {
	id: string;
	a: InkAnchor;
	kind: "page" | "column" | "line";
	size?: number;
	color?: string;
}

const BREAK_KINDS = ["page", "column", "line"] as const;

/** Breaks read back; anything unreadable is left out. */
export function readBreaks(raw: unknown): UserBreak[] {
	if (!Array.isArray(raw)) return [];
	const out: UserBreak[] = [];
	for (const r of raw as Partial<UserBreak>[]) {
		const a = r?.a as Partial<{ b: string; n: number; line: number }> | undefined;
		if (!r || typeof r.id !== "string" || !BREAK_KINDS.includes(r.kind as UserBreak["kind"]) || !a || typeof a.b !== "string") continue;
		out.push({ id: r.id, a: { b: a.b, n: typeof a.n === "number" ? a.n : 0, line: typeof a.line === "number" ? a.line : 0 }, kind: r.kind as UserBreak["kind"], ...(typeof r.size === "number" && r.size > 0 ? { size: Math.min(24, r.size) } : {}), ...(typeof r.color === "string" && /^#[0-9a-f]{3,8}$/i.test(r.color) ? { color: r.color } : {}) });
	}
	return out;
}

/** Reads a saved ink file; anything unreadable is left out. */
export function readInk(raw: unknown): InkFile {
	const out: InkFile = { v: 1, strokes: [] };
	const layout = raw && typeof raw === "object" ? readLayout((raw as { layout?: unknown }).layout) : undefined;
	if (layout) {
		const conv = readStyle(((raw as { layout?: { conv?: unknown } }).layout ?? {}).conv);
		if (Object.keys(conv).length) layout.conv = conv;
		out.layout = layout;
	}
	const convs = raw && typeof raw === "object" ? readConvs((raw as { convs?: unknown }).convs) : [];
	if (convs.length) out.convs = convs;
	const marks = raw && typeof raw === "object" ? (raw as { marks?: unknown }).marks : null;
	if (Array.isArray(marks))
		for (const m of marks) {
			const r = m as Partial<WordMark> | null;
			const a = r?.a as Partial<{ b: string; n: number; line: number }> | undefined;
			if (!r || typeof r.id !== "string" || !MARK_KINDS.includes(r.kind as WordMark["kind"]) || typeof r.q !== "string" || !a || typeof a.b !== "string") continue;
			(out.marks ??= []).push({
				id: r.id,
				kind: r.kind as WordMark["kind"],
				a: { b: a.b, n: typeof a.n === "number" ? a.n : 0, line: typeof a.line === "number" ? a.line : 0 },
				q: r.q,
				n: typeof r.n === "number" ? r.n : 0,
				...(r.edge === "start" || r.edge === "end" ? { edge: r.edge } : {}),
				color: typeof r.color === "string" ? r.color : "#e03131",
				size: typeof r.size === "number" && r.size > 0 ? r.size : 1.5,
				...(typeof r.style === "string" ? { style: r.style } : {}),
				...(typeof r.fill === "string" ? { fill: r.fill } : {}),
				...(Array.isArray(r.cuts) && r.cuts.every((c) => typeof c === "number") ? { cuts: [...new Set(r.cuts as number[])].filter((c) => c > 0 && c < (r.q as string).length).sort((x, y) => x - y) } : {}),
				...(Array.isArray(r.segs) ? { segs: (r.segs as unknown[]).map((c) => (typeof c === "string" ? c : null)) } : {}),
			});
		}
	const notes = raw && typeof raw === "object" ? readNoteAnchors((raw as { notes?: unknown }).notes, readInk) : [];
	if (notes.length) out.notes = notes;
	const breaks = raw && typeof raw === "object" ? readBreaks((raw as { breaks?: unknown }).breaks) : [];
	if (breaks.length) out.breaks = breaks;
	const list = raw && typeof raw === "object" ? (raw as { strokes?: unknown }).strokes : null;
	if (!Array.isArray(list)) return out;
	for (const s of list) {
		if (!s || typeof s !== "object") continue;
		const r = s as Partial<InkStroke>;
		if (!Array.isArray(r.pts) || typeof r.id !== "string" || typeof r.color !== "string" || typeof r.size !== "number") continue;
		const a = r.a as Partial<{ b: string; n: number; line: number; s: number }> | undefined;
		let anchor: InkAnchor;
		if (a && typeof a.b === "string") anchor = { b: a.b, n: typeof a.n === "number" ? a.n : 0, line: typeof a.line === "number" ? a.line : 0 };
		else if (a && typeof a.s === "number") anchor = { s: a.s };
		else continue;
		out.strokes.push({ ...(r as InkStroke), k: typeof r.k === "number" && r.k > 0 ? r.k : 1, a: anchor });
	}
	return out;
}

/** Which of the blocks with the same key a block is (0 = the first). */
export function occurrence(blocks: readonly MdBlock[], index: number): number {
	const key = blocks[index]!.key;
	let n = 0;
	for (let i = 0; i < index; i++) if (blocks[i]!.key === key) n++;
	return n;
}

export function blockAnchor(blocks: readonly MdBlock[], index: number): InkAnchor {
	const b = blocks[index]!;
	return { b: b.key, n: occurrence(blocks, index), line: b.from };
}

/**
 * The block a stroke sticks to now (its index), or -1 for a sheet anchor. A block with the same
 * text is found first (the same one of several, else the nearest by line); a block whose text was
 * edited is found by its place (the block nearest the line it started on).
 */
export function resolveAnchor(blocks: readonly MdBlock[], a: InkAnchor, shown: (i: number) => boolean = () => true): number {
	if ("s" in a) return -1;
	const same: number[] = [];
	blocks.forEach((b, i) => {
		if (b.key === a.b && shown(i)) same.push(i);
	});
	if (same.length) {
		const byCount = same[a.n];
		if (byCount !== undefined && Math.abs(blocks[byCount]!.from - a.line) <= Math.abs(blocks[nearest(blocks, same, a.line)]!.from - a.line)) return byCount;
		return nearest(blocks, same, a.line);
	}
	const all = blocks.map((_, i) => i).filter(shown);
	return all.length ? nearest(blocks, all, a.line) : -1;
}

function nearest(blocks: readonly MdBlock[], list: number[], line: number): number {
	let best = list[0]!;
	for (const i of list) {
		const b = blocks[i]!;
		const d = line < b.from ? b.from - line : line >= b.to ? line - b.to + 1 : 0;
		const bb = blocks[best]!;
		const db = line < bb.from ? bb.from - line : line >= bb.to ? line - bb.to + 1 : 0;
		if (d < db) best = i;
	}
	return best;
}

/** The block a point on a sheet belongs to: the one it is on (by height), else the nearest on that sheet; -1 when the sheet has none. */
export function blockAt(places: readonly ({ sheet: number; y: number; h: number } | null)[], sheet: number, y: number): number {
	let best = -1;
	let bestD = Infinity;
	places.forEach((p, i) => {
		if (!p || p.sheet !== sheet) return;
		const d = y < p.y ? p.y - y : y > p.y + p.h ? y - p.y - p.h : 0;
		if (d < bestD) {
			bestD = d;
			best = i;
		}
	});
	return best;
}

/** Same as a, as far as keeping goes (so anchors moved to their blocks' new keys are saved only when they changed). */
export function sameAnchor(a: InkAnchor, b: InkAnchor): boolean {
	if ("s" in a || "s" in b) return "s" in a && "s" in b && a.s === b.s;
	return a.b === b.b && a.n === b.n && a.line === b.line;
}

/** Where a note's ink is kept: the note's path inside the ink folder, with ".json" added. */
export function inkPath(folder: string, notePath: string): string {
	return `${folder.replace(/\/+$/, "")}/${notePath}.json`;
}

/**
 * Enhanced Markdown: pen strokes on a note (pure, unit-tested). The note stays plain Markdown, so
 * the ink is kept beside it, in a file of its own. Each stroke sticks to a block (the one it was
 * drawn on): its points are kept from that block's top-left corner, so when text above it changes
 * and the block moves, the stroke moves with it. A stroke drawn where there is no block sticks to
 * its sheet.
 */
import { FONT_FAMILY } from "../../data/schema";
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
	/** Lines with a font or a size of their own (26 Dec). Only the view: the note's text is untouched. */
	fonts?: LineFont[];
}

export interface LineFont {
	a: InkAnchor;
	font?: string;
	/** Times the size the line has. */
	size?: number;
}

/** Line fonts read back; anything unreadable is left out. */
export function readLineFonts(raw: unknown): LineFont[] {
	if (!Array.isArray(raw)) return [];
	const out: LineFont[] = [];
	for (const r of raw as Partial<LineFont>[]) {
		const a = r?.a as Partial<{ b: string; n: number; line: number }> | undefined;
		if (!r || !a || typeof a.b !== "string") continue;
		const font = typeof r.font === "string" && FONT_FAMILY.test(r.font) ? r.font : undefined;
		const size = typeof r.size === "number" && r.size >= 0.3 && r.size <= 5 ? r.size : undefined;
		if (!font && !size) continue;
		out.push({ a: { b: a.b, n: typeof a.n === "number" ? a.n : 0, line: typeof a.line === "number" ? a.line : 0 }, ...(font ? { font } : {}), ...(size ? { size } : {}) });
	}
	return out;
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
	const fonts = raw && typeof raw === "object" ? readLineFonts((raw as { fonts?: unknown }).fonts) : [];
	if (fonts.length) out.fonts = fonts;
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

/**
 * Where each old block is after a change of the text (26 Dec: marks lost their words when lines moved
 * and changed at once): blocks with the same text first (kept in order), then, between two of those,
 * the changed ones by likeness, else by order. -1: gone.
 */
export function followBlocks(old: readonly MdBlock[], next: readonly MdBlock[]): number[] {
	const out: number[] = new Array(old.length).fill(-1);
	let a = 0;
	while (a < old.length && a < next.length && old[a]!.key === next[a]!.key) out[a] = a++;
	let eo = old.length;
	let en = next.length;
	while (eo > a && en > a && old[eo - 1]!.key === next[en - 1]!.key) out[--eo] = --en;
	// What moved whole (cut here, pasted there), or stayed between two changes.
	const taken = new Set<number>();
	const byKey = new Map<string, number[]>();
	for (let j = a; j < en; j++) byKey.set(next[j]!.key, [...(byKey.get(next[j]!.key) ?? []), j]);
	for (let i = a; i < eo; i++) {
		const j = byKey.get(old[i]!.key)?.shift();
		if (j === undefined) continue;
		out[i] = j;
		taken.add(j);
	}
	const freeOld: number[] = [];
	for (let i = a; i < eo; i++) if (out[i]! < 0) freeOld.push(i);
	const freeNext: number[] = [];
	for (let j = a; j < en; j++) if (!taken.has(j)) freeNext.push(j);
	if (!freeOld.length || !freeNext.length) return out;
	// Many changes at once (the file replaced from outside): the places near its own only.
	const REACH = freeOld.length * freeNext.length > 40000 ? 12 : Infinity;
	const pairs: { i: number; j: number; s: number }[] = [];
	const words = (b: MdBlock) => new Set(b.body.toLocaleLowerCase().split(/\s+/).filter(Boolean));
	const nw = new Map(freeNext.map((j) => [j, words(next[j]!)]));
	freeOld.forEach((i, x) => {
		const w = words(old[i]!);
		freeNext.forEach((j, y) => {
			if (Math.abs(x - y) > REACH) return;
			const o = nw.get(j)!;
			let same = 0;
			for (const q of w) if (o.has(q)) same++;
			const like = w.size || o.size ? same / Math.max(1, Math.min(w.size, o.size)) : 1;
			if (like >= 0.4) pairs.push({ i, j, s: like + same / 1000 - Math.abs(x - y) / 100000 });
		});
	});
	pairs.sort((p, q) => q.s - p.s);
	const used = new Set<number>();
	for (const p of pairs) {
		if (out[p.i]! >= 0 || used.has(p.j)) continue;
		out[p.i] = p.j;
		used.add(p.j);
	}
	// As many left as before, or one line written anew: the same place.
	const lo = freeOld.filter((i) => out[i]! < 0);
	const ln = freeNext.filter((j) => !used.has(j));
	if (lo.length === ln.length) lo.forEach((i, k) => (out[i] = ln[k]!));
	return out;
}

/**
 * A piece [from, to) of a text after the text changed: what was typed or deleted before, after or
 * inside it is taken into account. null: nothing of it is left.
 */
export function followRange(was: string, now: string, from: number, to: number): [number, number] | null {
	if (was === now) return [from, to];
	const max = Math.min(was.length, now.length);
	let a = 0;
	while (a < max && was[a] === now[a]) a++;
	let z = 0;
	while (z < max - a && was[was.length - 1 - z] === now[now.length - 1 - z]) z++;
	const eo = was.length - z;
	const en = now.length - z;
	// Text put in right at an end of the piece stays out of it.
	const startIn = from >= a && from < eo;
	const endIn = to > a && to <= eo;
	if (a < eo && (startIn || endIn)) return followWords(was, now, from, to);
	const start = from < a || (from === a && eo > a) ? from : from + en - eo;
	const end = to <= a ? to : to + en - eo;
	return end > start ? [start, end] : null;
}

/**
 * As followRange when the piece itself was rewritten, or several places of the line changed at once:
 * word by word. The words of the piece that are still there hold it; the ones put right beside them
 * take the old ones' places.
 */
function followWords(was: string, now: string, from: number, to: number): [number, number] | null {
	const split = (x: string) => [...x.matchAll(/[\p{L}\p{N}\p{M}]+/gu)].map((m) => ({ w: m[0].toLocaleLowerCase(), at: m.index, end: m.index + m[0].length }));
	const o = split(was).slice(0, 800);
	const n = split(now).slice(0, 800);
	const first = o.findIndex((x) => x.end > from);
	let last = -1;
	o.forEach((x, k) => {
		if (x.at < to) last = k;
	});
	if (first < 0 || last < first) return null;
	// The longest run of common words, in order.
	const w = n.length + 1;
	const len = new Uint16Array((o.length + 1) * w);
	for (let i = o.length - 1; i >= 0; i--)
		for (let j = n.length - 1; j >= 0; j--) len[i * w + j] = o[i]!.w === n[j]!.w ? len[(i + 1) * w + j + 1]! + 1 : Math.max(len[(i + 1) * w + j]!, len[i * w + j + 1]!);
	const pair: number[] = new Array(o.length).fill(-1);
	for (let i = 0, j = 0; i < o.length && j < n.length; ) {
		if (o[i]!.w === n[j]!.w) pair[i++] = j++;
		else if (len[(i + 1) * w + j]! >= len[i * w + j + 1]!) i++;
		else j++;
	}
	let before = -1;
	for (let i = first - 1; i >= 0 && before < 0; i--) before = pair[i]!;
	let after = n.length;
	for (let i = last + 1; i < o.length; i++)
		if (pair[i]! >= 0) {
			after = pair[i]!;
			break;
		}
	const held: number[] = [];
	for (let i = first; i <= last; i++) if (pair[i]! >= 0) held.push(i);
	let lo: number;
	let hi: number;
	if (held.length) {
		lo = Math.max(before + 1, pair[held[0]!]! - (held[0]! - first));
		hi = Math.min(after - 1, pair[held[held.length - 1]!]! + (last - held[held.length - 1]!));
	} else {
		// Nothing of it is left as it was: the words now in that very place, when the gap still fits.
		let oldFrom = first;
		while (oldFrom > 0 && pair[oldFrom - 1]! < 0) oldFrom--;
		let oldTo = last;
		while (oldTo < o.length - 1 && pair[oldTo + 1]! < 0) oldTo++;
		const room = after - before - 1;
		const had = oldTo - oldFrom + 1;
		const own = last - first + 1;
		if (room === had) {
			lo = before + 1 + (first - oldFrom);
			hi = lo + own - 1;
		} else if (had === own && room > 0 && room <= own + 2 && (before >= 0 || after < n.length)) {
			lo = before + 1;
			hi = after - 1;
		} else return null;
	}
	return n[lo] && n[hi] && hi >= lo ? [n[lo]!.at, n[hi]!.end] : null;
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

/** The block a point on a sheet belongs to: the one it is on (by height, and by column with `x`), else the nearest on that sheet; -1 when the sheet has none. */
export function blockAt(places: readonly ({ sheet: number; y: number; h: number; x?: number; w?: number } | null)[], sheet: number, y: number, x?: number): number {
	let best = -1;
	let bestD = Infinity;
	places.forEach((p, i) => {
		if (!p || p.sheet !== sheet) return;
		// With columns: the block of the column the point is in.
		const side = x === undefined || p.x === undefined || p.w === undefined ? 0 : Math.max(p.x - x, x - p.x - p.w, 0);
		const d = (y < p.y ? p.y - y : y > p.y + p.h ? y - p.y - p.h : 0) + side * 4;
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

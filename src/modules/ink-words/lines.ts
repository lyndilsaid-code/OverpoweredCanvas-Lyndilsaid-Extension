/**
 * The handwriting of a canvas as lines of writing, from the file's own data: what is to be read, and
 * where the words that were read are kept (`x-opc.inkWords`, by the ids of their strokes).
 */
import type { InkWords, OpcNode, OpcRoot, Stroke } from "../../data/schema";
import { carrierFrameIn } from "../drawing/carriers";

/** The part of a canvas file this needs. */
export interface InkFile {
	nodes?: { id: string; x: number; y: number; type?: string; text?: string; "x-opc"?: unknown }[];
	"x-opc"?: unknown;
}

interface Piece {
	id: string;
	/** Flat x, y in the units of its place. */
	xy: number[];
	x0: number;
	y0: number;
	x1: number;
	y1: number;
}

/** A line as a reader gets it: about 100 units high, from its own corner. */
export interface LineToRead {
	strokes: number[][];
	width: number;
	height: number;
}

export interface InkLine {
	ids: string[];
	pieces: Piece[];
}

/** Long lines are read in parts: readers are made for a line, not for a page. */
const MOST = 90;

const middle = (v: number[]): number => {
	const s = [...v].sort((a, b) => a - b);
	return s.length ? s[s.length >> 1]! : 0;
};

/** One line being put together. */
class Row {
	readonly pieces: Piece[] = [];
	x0 = Infinity;
	y0 = Infinity;
	x1 = -Infinity;
	y1 = -Infinity;
	/** The height of its letters. */
	h = 0;
	add(p: Piece): void {
		this.pieces.push(p);
		this.x0 = Math.min(this.x0, p.x0);
		this.y0 = Math.min(this.y0, p.y0);
		this.x1 = Math.max(this.x1, p.x1);
		this.y1 = Math.max(this.y1, p.y1);
		// Dots, accents and dashes say nothing of the size of the writing.
		const tall = this.pieces.map((q) => q.y1 - q.y0);
		const top = Math.max(...tall);
		this.h = Math.max(1e-300, middle(tall.filter((v) => v > top * 0.35)), (top === 0 ? this.x1 - this.x0 : 0) * 0.3);
	}
	/** The middle of the letters near `x` (writing goes up and down along a line). */
	level(x: number): number {
		const near = [...this.pieces].sort((a, b) => Math.abs((a.x0 + a.x1) / 2 - x) - Math.abs((b.x0 + b.x1) / 2 - x)).slice(0, 4);
		const y0 = Math.min(...near.map((p) => p.y0));
		const y1 = Math.max(...near.map((p) => p.y1));
		return (y0 + y1) / 2;
	}
}

/** Strokes of one place, in the order written, as lines of writing. */
export function rows(pieces: readonly Piece[]): Piece[][] {
	const out: Row[] = [];
	for (const p of pieces) {
		const h = p.y1 - p.y0;
		const cx = (p.x0 + p.x1) / 2;
		const cy = (p.y0 + p.y1) / 2;
		let best: Row | null = null;
		let least = Infinity;
		// The newest lines first: writing goes on where it was.
		for (let i = out.length - 1; i >= 0; i--) {
			const r = out[i]!;
			const size = Math.max(r.h, Math.min(h, r.h * 2));
			if (h > r.h * 5 || (r.h > h * 5 && r.pieces.length === 1 && r.x1 - r.x0 > r.h * 4)) continue;
			const gap = Math.max(0, p.x0 - r.x1, r.x0 - p.x1);
			if (gap > size * 2.5) continue;
			const off = Math.abs(cy - r.level(cx));
			if (off > size * (h < r.h * 0.35 ? 1 : 0.7)) continue;
			const d = off + gap * 0.3 + (out.length - 1 - i) * size * 0.02;
			if (d < least) {
				least = d;
				best = r;
			}
		}
		if (!best) out.push((best = new Row()));
		best.add(p);
	}
	// Parts of one line written at different times.
	for (let again = true; again; ) {
		again = false;
		for (let i = 0; i < out.length && !again; i++)
			for (let j = i + 1; j < out.length && !again; j++) {
				const a = out[i]!;
				const b = out[j]!;
				const [small, big] = a.h < b.h ? [a.h, b.h] : [b.h, a.h];
				if (big > small * 2.5) continue;
				const gap = Math.max(0, b.x0 - a.x1, a.x0 - b.x1);
				if (gap > big * 2) continue;
				const over = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
				const [left, right] = a.x0 < b.x0 ? [a, b] : [b, a];
				if (over < 0.5 * Math.min(a.y1 - a.y0, b.y1 - b.y0) || Math.abs(left.level(right.x0) - right.level(left.x1)) > big * 0.6) continue;
				for (const p of b.pieces) a.add(p);
				out.splice(j, 1);
				again = true;
			}
	}
	return out.flatMap((r) => {
		// Left to right, in parts that are not too long.
		if (r.pieces.length <= MOST) return [r.pieces];
		const sorted = [...r.pieces].sort((a, b) => a.x0 - b.x0);
		const parts: Piece[][] = [];
		for (let i = 0; i < sorted.length; i += MOST) parts.push(sorted.slice(i, i + MOST));
		return parts;
	});
}

export const extraOf = <T>(v: { "x-opc"?: unknown } | undefined): Partial<T> => (v && v["x-opc"] && typeof v["x-opc"] === "object" ? (v["x-opc"] as Partial<T>) : {});

/** Every line of handwriting of a file, top to bottom. */
export function inkLines(file: InkFile): InkLine[] {
	const places = new Map<string, Piece[]>();
	for (const n of file.nodes ?? []) {
		const extra = extraOf<OpcNode>(n);
		if (extra.kind !== "ink" || !Array.isArray(extra.strokes)) continue;
		const at = extra.inkFrame ?? "";
		const f = carrierFrameIn(n, extra, at);
		const k = f.s ?? 1;
		const key = `${extra.page ?? ""}|${at}`;
		const list = places.get(key) ?? places.set(key, []).get(key)!;
		for (const s of extra.strokes as Stroke[]) {
			// A highlighter marks words, it does not write them.
			if (s.typed || s.tool === "highlighter" || !Array.isArray(s.pts) || s.pts.length < 3) continue;
			const xy: number[] = [];
			const p: Piece = { id: s.id, xy, x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
			for (let i = 0; i + 1 < s.pts.length; i += 3) {
				const x = s.pts[i]! * k + f.x;
				const y = s.pts[i + 1]! * k + f.y;
				if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
				xy.push(x, y);
				p.x0 = Math.min(p.x0, x);
				p.x1 = Math.max(p.x1, x);
				p.y0 = Math.min(p.y0, y);
				p.y1 = Math.max(p.y1, y);
			}
			if (xy.length) list.push(p);
		}
	}
	return [...places.values()].flatMap((list) =>
		rows(list)
			.sort((a, b) => Math.min(...a.map((p) => p.y0)) - Math.min(...b.map((p) => p.y0)))
			.map((pieces) => ({ ids: pieces.map((p) => p.id), pieces })),
	);
}

/** A line made ready for a reader. Null: nothing that could be a word (a dot, a single long stroke). */
export function toRead(line: InkLine): LineToRead | null {
	const { pieces } = line;
	const x0 = Math.min(...pieces.map((p) => p.x0));
	const y0 = Math.min(...pieces.map((p) => p.y0));
	const w = Math.max(...pieces.map((p) => p.x1)) - x0;
	const h = Math.max(...pieces.map((p) => p.y1)) - y0;
	if (!(h > 0) || (pieces.length === 1 && w > h * 12)) return null;
	const k = 100 / h;
	return {
		strokes: pieces.map((p) => {
			const out: number[] = [];
			for (let i = 0; i < p.xy.length; i += 2) {
				const x = Math.round((p.xy[i]! - x0) * k * 10) / 10;
				const y = Math.round((p.xy[i + 1]! - y0) * k * 10) / 10;
				if (out.length && out[out.length - 2] === x && out[out.length - 1] === y) continue;
				out.push(x, y);
			}
			return out;
		}),
		width: Math.max(1, Math.round(w * k)),
		height: 100,
	};
}

/** The same strokes always give the same key. */
export const keyOf = (ids: readonly string[]): string => [...ids].sort().join(" ");

/** The words kept in a file. */
export const keptWords = (file: InkFile): InkWords[] => {
	const list = extraOf<OpcRoot>(file).inkWords;
	return Array.isArray(list) ? list.filter((w) => w && Array.isArray(w.ids) && typeof w.text === "string") : [];
};

/** The lines nobody read yet, or changed since. `again`: every line. */
export function unread(file: InkFile, again = false): InkLine[] {
	const kept = keptWords(file);
	const known = new Set(again ? [] : kept.filter((w) => !w.own).map((w) => keyOf(w.ids)));
	// Written down by hand, every stroke of it: nothing better can be read.
	const own = new Set(kept.filter((w) => w.own).flatMap((w) => w.ids));
	return inkLines(file).filter((l) => !known.has(keyOf(l.ids)) && !l.ids.every((id) => own.has(id)));
}

/** The words to keep for a file as it is now: what was read, old words of lines still there, and the ones written by hand. */
export function wordsFor(file: InkFile, read: ReadonlyMap<string, { text: string; alt?: string }>): InkWords[] {
	const kept = keptWords(file);
	const old = new Map(kept.filter((w) => !w.own).map((w) => [keyOf(w.ids), w]));
	const lines = inkLines(file);
	const there = new Set(lines.flatMap((l) => l.ids));
	// Shown as typed words now: what was written down of them stays with them.
	for (const n of file.nodes ?? []) for (const s of extraOf<OpcNode>(n).strokes ?? []) for (const w of s?.typed?.was ?? []) there.add(w.id);
	const own = kept.flatMap((w) => {
		if (!w.own) return [];
		const ids = w.ids.filter((id) => there.has(id));
		return ids.length ? [{ ...w, ids }] : [];
	});
	const covered = new Set(own.flatMap((w) => w.ids));
	const auto = lines.flatMap((l): InkWords[] => {
		if (l.ids.every((id) => covered.has(id))) return [];
		const key = keyOf(l.ids);
		const now = read.get(key);
		if (now) return [{ ids: l.ids, text: now.text, ...(now.alt && now.alt !== now.text ? { alt: now.alt } : {}) }];
		const was = old.get(key);
		return was ? [was] : [];
	});
	return [...own, ...auto];
}

/** Adds words written by hand for some strokes ("" takes them away). */
export function withOwn(kept: readonly InkWords[], ids: readonly string[], text: string): InkWords[] {
	const set = new Set(ids);
	const clean = text.replace(/\s+/g, " ").trim();
	const rest = kept.filter((w) => !(w.own && w.ids.every((id) => set.has(id))));
	return clean ? [...rest, { ids: [...ids], text: clean, own: true }] : rest;
}

/**
 * Enhanced Markdown (26 Dec): text selected across blocks, as in a text editor (pure, unit-tested).
 *
 * The selection is kept in the text as shown on the page. To copy or change the note, each shown
 * character is matched with its place in the block's Markdown: what is not shown (markers, link
 * targets, comments) is never touched on its own, and a link is always taken whole. Where a block's
 * shown text cannot be matched (a formula, a drawing), the block is taken whole or the change is
 * refused, never guessed.
 */
import type { MdBlock } from "./blocks";

/** A place in the shown text of block `i`. */
export interface TextPoint {
	i: number;
	at: number;
}

export interface TextRange {
	a: TextPoint;
	z: TextPoint;
}

/** The two ends in reading order. */
export function ordered(p: TextPoint, q: TextPoint): TextRange {
	return p.i < q.i || (p.i === q.i && p.at <= q.at) ? { a: p, z: q } : { a: q, z: p };
}

interface Seen {
	/** The Markdown's shown characters, and where each one is. */
	text: string;
	raw: number[];
	/** Links, pictures, code…: [from, to) taken whole. */
	atoms: [number, number][];
}

const HEAD = /^(\s*)(?:(#{1,6})[ \t]+|([-*+]|\d{1,9}[.)])(?:[ \t]+(?:\[.\][ \t]+)?|$)|(?:>[ \t]?)+)?/;

/** What a block's Markdown shows, character by character. */
export function seenText(md: string): Seen {
	const out: Seen = { text: "", raw: [], atoms: [] };
	const put = (from: number, to: number) => {
		for (let k = from; k < to; k++) {
			out.text += md[k];
			out.raw.push(k);
		}
	};
	let i = HEAD.exec(md)?.[0].length ?? 0;
	const at = (re: RegExp): RegExpExecArray | null => {
		re.lastIndex = i;
		return re.exec(md);
	};
	while (i < md.length) {
		let m: RegExpExecArray | null;
		if (md[i] === "\\" && /[!-/:-@[-`{-~]/.test(md[i + 1] ?? "")) {
			put(i + 1, i + 2);
			i += 2;
		} else if ((m = at(/%%[\s\S]*?%%|<!--[\s\S]*?-->/y))) i += m[0].length;
		else if ((m = at(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/y))) {
			out.atoms.push([i, i + m[0].length]);
			i += m[0].length;
		} else if ((m = at(/\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/y))) {
			const from = m[2] !== undefined ? i + 2 + m[1]!.length + 1 : i + 2;
			put(from, from + (m[2] ?? m[1]!).length);
			out.atoms.push([i, i + m[0].length]);
			i += m[0].length;
		} else if ((m = at(/\[((?:[^[\]\\]|\\.)*)\]\(((?:[^()\\]|\\.|\([^)]*\))*)\)/y))) {
			put(i + 1, i + 1 + m[1]!.length);
			out.atoms.push([i, i + m[0].length]);
			i += m[0].length;
		} else if ((m = at(/(`+)([\s\S]*?[^`])\1(?!`)/y))) {
			put(i + m[1]!.length, i + m[1]!.length + m[2]!.length);
			out.atoms.push([i, i + m[0].length]);
			i += m[0].length;
		} else if ((m = at(/<\/?[a-zA-Z][^<>]*>/y))) i += m[0].length;
		else if ((m = at(/\*{1,3}|==|~~/y)) && !(m[0].startsWith("*") && /\s/.test(md[i - 1] ?? " ") && /\s/.test(md[i + m[0].length] ?? " "))) i += m[0].length;
		else if ((m = at(/_{1,3}/y)) && (!/[\p{L}\p{N}]/u.test(md[i - 1] ?? " ") || !/[\p{L}\p{N}]/u.test(md[i + m[0].length] ?? " "))) i += m[0].length;
		else if ((m = at(/[ \t]\^[\w-]+[ \t]*$/y))) i += m[0].length;
		else if ((m = at(/\n[ \t]*(?:>[ \t]?)*/y))) {
			put(i, i + 1);
			i += m[0].length;
		} else {
			put(i, i + 1);
			i++;
		}
	}
	return out;
}

const space = (c: string | undefined) => c === undefined || /\s/.test(c);

/**
 * For each character of the text shown on the page, its place in the Markdown (-1: not found).
 * Spaces and line breaks may differ; a short stretch that differs (a link to a heading shown as
 * "Note > Heading") is skipped and matched again after it.
 */
export function matchShown(shown: string, seen: Seen): number[] {
	const out: number[] = new Array<number>(shown.length).fill(-1);
	let s = 0;
	let k = 0;
	while (s < shown.length && k < seen.text.length) {
		if (shown[s] === seen.text[k]) {
			out[s++] = seen.raw[k++]!;
			continue;
		}
		if (space(shown[s]) && space(seen.text[k])) {
			out[s++] = seen.raw[k++]!;
			continue;
		}
		if (space(shown[s])) {
			s++;
			continue;
		}
		if (space(seen.text[k])) {
			k++;
			continue;
		}
		// The nearest place where a few characters agree again.
		let found = false;
		for (let d = 1; d < 60 && !found; d++)
			for (let a = 0; a <= d; a++) {
				const p = s + a;
				const q = k + d - a;
				const piece = shown.slice(p, p + 6);
				if (piece.trim().length > 2 && seen.text.startsWith(piece, q)) {
					s = p;
					k = q;
					found = true;
					break;
				}
			}
		if (!found) break;
	}
	return out;
}

/** The Markdown [from, to) of the shown characters [a, z) of a block, links whole; null when it cannot be told. */
export function rawRange(md: string, shown: string, a: number, z: number): [number, number] | null {
	const seen = seenText(md);
	const map = matchShown(shown, seen);
	let from = -1;
	let to = -1;
	for (let k = a; k < z; k++) {
		if (map[k]! < 0) {
			if (!space(shown[k])) return null;
			continue;
		}
		if (from < 0) from = map[k]!;
		to = map[k]! + 1;
	}
	if (from < 0) {
		// Nothing selected here: the place itself.
		const p = a < shown.length ? map[a]! : seen.raw.length ? seen.raw[seen.raw.length - 1]! + 1 : (HEAD.exec(md)?.[0].length ?? 0);
		if (p === undefined || p < 0) return null;
		from = to = p;
	}
	for (const [x, y] of seen.atoms) {
		if (from > x && from < y) from = x;
		if (to > x && to < y) to = y;
	}
	return [from, to];
}

/** The place in the shown text of a place in the Markdown (the nearest one after it). */
export function shownAt(md: string, shown: string, raw: number): number {
	const map = matchShown(shown, seenText(md));
	for (let k = 0; k < map.length; k++) if (map[k]! >= raw) return k;
	return shown.length;
}

/** A selected stretch in each block it touches, in the blocks' Markdown. */
export interface BlockCut {
	i: number;
	from: number;
	to: number;
	/** The whole of what the block shows. */
	whole: boolean;
}

/** The selection in the note's Markdown, block by block; null when an end cannot be told. */
export function cutsOf(blocks: readonly MdBlock[], shownOf: (i: number) => string | null, range: TextRange): BlockCut[] | null {
	const out: BlockCut[] = [];
	for (let i = range.a.i; i <= range.z.i; i++) {
		const b = blocks[i];
		if (!b) return null;
		const shown = shownOf(i);
		const first = i === range.a.i;
		const last = i === range.z.i;
		const text = b.kind === "heading" || b.kind === "item" || b.kind === "para" || b.kind === "quote";
		const a = first ? range.a.at : 0;
		const z = last ? range.z.at : (shown?.length ?? 0);
		if (shown === null || !text || (!first && !last)) {
			out.push({ i, from: 0, to: b.text.length, whole: true });
			continue;
		}
		const whole = !shown.slice(0, a).trim() && !shown.slice(z).trim();
		// All of it: with what is not shown (its marker, a picture, a comment) too.
		if (whole) {
			out.push({ i, from: 0, to: b.text.length, whole: true });
			continue;
		}
		const r = rawRange(b.text, shown, a, z);
		if (!r) return null;
		out.push({ i, from: r[0], to: r[1], whole: false });
	}
	return out;
}

/** The selection as Markdown (to copy). */
const LEAD = /^(?:\s*(?:[-*+]|\d+[.)])\s+(?:\[.\]\s+)?|#{1,6}\s+|>\s?)*/;

export function copyText(blocks: readonly MdBlock[], cuts: readonly BlockCut[]): string {
	if (cuts.length === 1 && cuts[0]!.whole) {
		const b = blocks[cuts[0]!.i]!;
		return b.text;
	}
	let out = "";
	cuts.forEach((c, k) => {
		const b = blocks[c.i]!;
		if (k) out += "\n".repeat(Math.max(1, b.from - blocks[cuts[k - 1]!.i]!.to + 1));
		// A line reached from the one above comes with its bullet or heading signs.
		const lead = k ? LEAD.exec(b.text)![0].length : 0;
		out += b.text.slice(0, lead) + b.text.slice(Math.max(lead, c.from), c.to);
	});
	return out;
}

const SIGNS = /\*{1,3}|==|~~/g;

/** The signs left in a removed stretch whose partner is outside it (they stay, so the rest keeps its look). */
export function openSigns(md: string): string {
	const stack: string[] = [];
	for (const m of md.matchAll(SIGNS)) {
		if (stack[stack.length - 1] === m[0]) stack.pop();
		else stack.push(m[0]);
	}
	return stack.join("");
}

/**
 * The note's lines [from, to) after the selection is taken away (`put` in its place): what is left
 * of the first and the last block joins, as in a text editor; blocks taken whole leave no line.
 */
export function replaceCuts(blocks: readonly MdBlock[], cuts: readonly BlockCut[], put = ""): { from: number; to: number; text: string } | null {
	const f = cuts[0];
	const l = cuts[cuts.length - 1];
	if (!f || !l) return null;
	const first = blocks[f.i]!;
	const last = blocks[l.i]!;
	if (cuts.every((c) => c.whole) && !put) return { from: first.from, to: last.to, text: "" };
	const head = HEAD.exec(first.text)?.[0] ?? "";
	const before = f.whole ? head : first.text.slice(0, f.from);
	const after = l.whole ? "" : last.text.slice(l.to);
	const signs = cuts.map((c) => openSigns(blocks[c.i]!.text.slice(c.from, c.to)));
	let text = `${before}${f.whole ? "" : signs[0]}${put}${l === f || l.whole ? "" : signs[signs.length - 1]}${after}`;
	// A pair of signs left with nothing between them.
	text = text.replace(/(\*\*|==|~~)\1/g, "");
	return { from: first.from, to: last.to, text };
}

/** The selected words of each block wrapped in `sign` ("**", "==…"), or freed of it when they all have it already. */
export function toggleSign(blocks: readonly MdBlock[], cuts: readonly BlockCut[], sign: string): Map<number, string> | null {
	// A single star (italic) is told apart from the two of bold.
	const textOf = (i: number) => (sign === "*" ? blocks[i]!.text.replace(/\*\*/g, "\u0001\u0001") : blocks[i]!.text);
	const real = (t: string) => t.replace(/\u0001/g, "*");
	const parts = cuts.flatMap((c) => {
		const b = { kind: blocks[c.i]!.kind, text: textOf(c.i) };
		if (b.kind !== "heading" && b.kind !== "item" && b.kind !== "para") return [];
		let from = c.whole ? (HEAD.exec(b.text)?.[0].length ?? 0) : c.from;
		let to = c.to;
		while (from < to && /\s/.test(b.text[from]!)) from++;
		while (to > from && /\s/.test(b.text[to - 1]!)) to--;
		if (to <= from || b.text.slice(from, to).includes("\n")) return [];
		const n = sign.length;
		const inside = b.text.slice(from, to);
		const outer = b.text.slice(from - n, from) === sign && b.text.slice(to, to + n) === sign;
		const inner = inside.startsWith(sign) && inside.endsWith(sign) && inside.length > n * 2;
		return [{ i: c.i, from, to, outer, inner }];
	});
	if (!parts.length) return null;
	const off = parts.every((p) => p.outer || p.inner);
	const out = new Map<number, string>();
	const n = sign.length;
	for (const p of parts) {
		const t = textOf(p.i);
		const inside = t.slice(p.from, p.to);
		if (off) out.set(p.i, real(p.outer ? t.slice(0, p.from - n) + inside + t.slice(p.to + n) : t.slice(0, p.from) + inside.slice(n, -n) + t.slice(p.to)));
		else if (p.outer || p.inner) continue;
		else {
			// Signs of the same kind whose partner is outside would close each other: refused.
			if ((inside.split(sign).length - 1) % 2) return null;
			out.set(p.i, real(t.slice(0, p.from) + sign + inside.split(sign).join("") + sign + t.slice(p.to)));
		}
	}
	return out;
}

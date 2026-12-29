/**
 * Enhanced Markdown (29 Dec, session 8): the lines under a line read as one paragraph (pure,
 * unit-tested). Only the view: each line stays a line of the note, is a sentence here, and keeps
 * its links. A sentence that ends with no sign gets a full stop, and the next one's first word a
 * capital; both are only drawn (a sign after the text, a style on the word), so the text that the
 * marks, the links and the selection count on is the note's own.
 *
 * Also the "Flowing text" preset: which lines of a whole note become paragraphs by themselves.
 */
import type { MdBlock } from "./blocks";

/** What closes a sentence or carries it on: nothing is added after these. */
const ENDS = /[.!?…:;,،؛؟。！？、：；।॥]$/u;
const CLOSERS = /[\s)\]}"'»”’*_=~]+$/u;

/** The full stop a sentence needs at its end ("" when it has a sign already, or no words). */
export function endMark(text: string): string {
	const s = text.trim();
	if (!/[\p{L}\p{N}]/u.test(s)) return "";
	if (ENDS.test(s) || ENDS.test(s.replace(CLOSERS, ""))) return "";
	const last = [...s].reverse().find((c) => /[\p{L}\p{N}]/u.test(c)) ?? "";
	if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(last)) return "。";
	if (/\p{Script=Devanagari}/u.test(last)) return "।";
	return ".";
}

/** Whether the sentence after this one starts anew (not after a colon, a comma or a semicolon). */
export const startsAnew = (before: string | null): boolean => before === null || !/[:;,،؛、：；]$/u.test(before.trim().replace(CLOSERS, ""));

/** The first word, when it wants a capital: [start, end) in the text (null: it stays as it is). */
export function capAt(text: string): [number, number] | null {
	const m = /[\p{L}\p{N}]/u.exec(text);
	if (!m || /\p{N}/u.test(m[0])) return null;
	const word = /^[\p{L}\p{M}]+/u.exec(text.slice(m.index))![0];
	const [first, second] = [...word];
	const up = first!.toUpperCase();
	// "pH", "mRNA": written so on purpose.
	if (up === first || [...up].length !== 1 || (second && second !== second.toLowerCase())) return null;
	return [m.index, m.index + word.length];
}

/** A link that only says where something comes from (a page, a block, or a sign), not a word of the sentence. */
export const isReference = (href: string, shown: string): boolean => /\.pdf\b|#\^|[#&]page=/i.test(href) || !/\p{L}/u.test(shown);

/** The longest mother line that can open a paragraph in bold. */
const HEAD_MAX = 110;
/** A paragraph longer than this is hard to follow: its lines are parted one level below. */
const PARA_MAX = 900;
/** Lines shorter than this, on average, read better as a list. */
const SHORT = 45;

/** Lines that are not sentences: pictures and embeds alone, tables, formulas on their own. */
const isWords = (b: MdBlock): boolean => b.kind === "item" && !/^\s*!\[\[?[^\]]*\]\]?(\([^)]*\))?\s*$/.test(b.body) && !/\$\$|```|^\s*\|/m.test(b.body);

export interface FlowPart {
	from: number;
	to: number;
	/** The first line is the mother: she opens the paragraph in bold. */
	lead: boolean;
}

/**
 * The paragraphs of a note by themselves: a line with what is under it, when that is not too long
 * (else its branches one by one), and lines in a row with nothing under them. Short lines stay a
 * list. `apart`: lines never taken in (converted by hand, on a page of their own).
 */
export function flowParts(blocks: readonly MdBlock[], apart: (i: number) => boolean = () => false): FlowPart[] {
	const out: FlowPart[] = [];
	const end = (i: number) => {
		let k = i + 1;
		while (k < blocks.length && blocks[k]!.kind === "item" && (blocks[k]!.depth ?? 0) > (blocks[i]!.depth ?? 0)) k++;
		return k;
	};
	const size = (from: number, to: number) => {
		let n = 0;
		for (let k = from; k < to; k++) n += blocks[k]!.body.length;
		return n;
	};
	const whole = (from: number, to: number) => {
		for (let k = from; k < to; k++) if (apart(k) || !isWords(blocks[k]!)) return false;
		return true;
	};
	const long = (from: number, to: number) => size(from, to) / Math.max(1, to - from) >= SHORT;
	const level = (from: number, to: number) => {
		// Sisters with nothing under them, one after the other.
		let run = -1;
		const close = (at: number) => {
			let a = run;
			run = -1;
			if (a < 0) return;
			while (a < at) {
				let z = a + 1;
				while (z < at && size(a, z + 1) <= PARA_MAX) z++;
				if (z - a > 1 && long(a, z)) out.push({ from: a, to: z, lead: false });
				a = z;
			}
		};
		for (let i = from; i < to; ) {
			const z = Math.min(to, end(i));
			if (z === i + 1) {
				if (!whole(i, z)) close(i);
				else if (run < 0) run = i;
				i = z;
				continue;
			}
			close(i);
			if (whole(i, z) && blocks[i]!.body.length <= HEAD_MAX && size(i + 1, z) <= PARA_MAX && long(i + 1, z)) out.push({ from: i, to: z, lead: true });
			else level(i + 1, z);
			i = z;
		}
		close(to);
	};
	for (let i = 0; i < blocks.length; ) {
		if (blocks[i]!.kind !== "item") {
			i++;
			continue;
		}
		let z = i;
		while (z < blocks.length && blocks[z]!.kind === "item") z++;
		level(i, z);
		i = z;
	}
	return out;
}

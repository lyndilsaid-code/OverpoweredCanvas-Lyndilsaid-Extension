/**
 * The word marks of a note (underlines, boxes, circles… drawn in the enhanced view) wherever else
 * its text is shown (26 Dec): in reading view, and on the cards of the canvas the note is the text
 * of, so on the board, the grid, the columns, the rooms and the flash cards. Nothing is written
 * into the note or the canvas: the marks are put round the words of what is rendered.
 */
import { inkColor } from "../infinite-paper/render";
import { parseBlocks } from "./blocks";
import { resolveAnchor, type WordMark } from "./ink";
import { findQuote } from "./smart-pen";
import { textIndex, type TextIndex } from "./text-geo";

/** A mark, and the text of the line it is on (letters and digits only). */
export interface PlacedMark {
	mark: WordMark;
	line: string;
}

/** A Markdown text as shown, letters and digits only: what tells whether two texts are the same line. */
export function lettersOf(markdown: string): string {
	return markdown
		.replace(/%%[\s\S]*?%%/g, "")
		.replace(/!?\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/<[^>]+>/g, "")
		.replace(/[^\p{L}\p{N}]+/gu, "")
		.toLocaleLowerCase();
}

/** The marks of a note with their lines, as its text is now. */
export function placeMarks(text: string, marks: readonly WordMark[], packed: boolean): PlacedMark[] {
	const blocks = parseBlocks(text, { packed });
	return marks.flatMap((mark) => {
		const i = resolveAnchor(blocks, mark.a);
		return i < 0 || !mark.q.trim() ? [] : [{ mark, line: lettersOf(blocks[i]!.body) }];
	});
}

/** Whether a shown text is (a part of) the line a mark is on. */
export function sameLine(shown: string, line: string): boolean {
	if (!shown || !line) return false;
	if (shown === line) return true;
	// A card may hold more than the line (its page link), or a line more than one paragraph shows.
	const [a, b] = shown.length < line.length ? [shown, line] : [line, shown];
	return a.length >= 4 && a.length >= b.length * 0.3 && b.includes(a);
}

const NESTED = "ul, ol, table, pre";

/** The lines of a rendered text: each with its own words only (a list item without the items under it). */
function linesOf(root: HTMLElement): TextIndex[] {
	const all = [...root.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6, p, li, td, th")];
	const own = all.length ? all.filter((e) => !(e.tagName === "P" && e.closest("li, td, th"))) : [root];
	return own.map((el) => {
		const index = textIndex(el);
		const nodes = index.nodes.filter((n) => {
			const nested = n.node.parentElement?.closest(NESTED);
			return !nested || nested === el || !el.contains(nested);
		});
		if (nodes.length === index.nodes.length) return index;
		let text = "";
		const kept = nodes.map((n) => {
			const at = { node: n.node, start: text.length };
			text += n.node.data;
			return at;
		});
		return { text, nodes: kept };
	});
}

/** Wraps [from, to) of a line in the mark's look (one piece for each text node, cut where the mark is). */
function wrap(line: TextIndex, m: WordMark, from: number, to: number, dark: boolean): void {
	const stops = [from, ...(m.cuts ?? []).map((c) => from + c).filter((c) => c > from && c < to), to];
	const pieces: { node: Text; a: number; b: number; cut: boolean; seg: number }[] = [];
	for (let k = 0; k + 1 < stops.length; k++)
		for (const n of line.nodes) {
			const a = Math.max(stops[k]!, n.start);
			const b = Math.min(stops[k + 1]!, n.start + n.node.data.length);
			if (b > a) pieces.push({ node: n.node, a: a - n.start, b: b - n.start, cut: k > 0 && a === stops[k], seg: k });
		}
	// From the last, so the earlier places in the same text node stay right.
	for (let k = pieces.length - 1; k >= 0; k--) {
		const p = pieces[k]!;
		const r = p.node.ownerDocument.createRange();
		r.setStart(p.node, p.a);
		r.setEnd(p.node, p.b);
		const span = p.node.ownerDocument.createElement("span");
		span.className = `opc-wm is-${m.kind}${m.style ? ` is-${m.style}` : ""}${k === 0 ? " is-first" : ""}${k === pieces.length - 1 ? " is-last" : ""}${p.cut ? " is-cut" : ""}${m.edge === "start" ? " at-start" : ""}`;
		span.style.setProperty("--opc-wm-color", inkColor(m.color, dark));
		// In the words' own size, so the mark grows and shrinks with any font.
		span.style.setProperty("--opc-wm-size", `${m.size / 16}em`);
		const fill = m.segs?.[p.seg] ?? m.fill;
		if (fill) span.style.setProperty("--opc-wm-fill", inkColor(fill, dark));
		r.surroundContents(span);
	}
}

/** Puts a note's marks on a rendered text; returns how many were put. */
export function dressMarks(root: HTMLElement, marks: readonly PlacedMark[], dark: boolean): number {
	if (!marks.length || root.closest(".opc-smd") || root.querySelector(".opc-wm")) return 0;
	let n = 0;
	const lines = linesOf(root);
	const letters = lines.map((l) => lettersOf(l.text));
	const all = lettersOf(root.textContent ?? "");
	for (const { mark, line } of marks) {
		if (!all.includes(lettersOf(mark.q))) continue;
		const i = lines.findIndex((l, k) => l.text.includes(mark.q) && sameLine(letters[k]!, line));
		if (i < 0) continue;
		// Read again each time: a mark already put has cut the text into other nodes.
		const now = linesOf(root)[i]!;
		const at = findQuote(now.text, mark.q, mark.n);
		if (at < 0) continue;
		wrap(now, mark, at, at + mark.q.length, dark);
		n++;
	}
	return n;
}

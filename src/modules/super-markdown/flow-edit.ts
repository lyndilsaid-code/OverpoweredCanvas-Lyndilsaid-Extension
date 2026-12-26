/**
 * Writing across blocks, as in a text editor (23 Dec, step 1: Enter goes to a new line, Backspace at
 * the start joins the line above, the arrows move from block to block). Pure: each function takes
 * the note, its blocks and the block being edited (with the editor's text and caret) and returns the
 * new note and where the caret goes, as a line of the note and an offset in that block's text.
 */
import { parseBlocks, replaceLines, splitLines, type MdBlock } from "./blocks";

export interface FlowResult {
	text: string;
	/** The line where the block to edit next starts. */
	line: number;
	/** The caret in that block's text (its Markdown, as the editor shows it). */
	caret: number;
	/** No block there yet: a new paragraph is written at `line` when the editor has text. */
	fresh?: boolean;
}

const ITEM_HEAD = /^(\s*)([-*+]|\d{1,9}[.)])([ \t]+)(\[.\][ \t]+)?/;

/** What a new list item after this one starts with: same indent and marker (numbers count on), an empty box for tasks. */
export function itemPrefix(firstLine: string): string | null {
	const m = ITEM_HEAD.exec(firstLine);
	if (!m) return null;
	const num = /^(\d{1,9})([.)])$/.exec(m[2]!);
	const marker = num ? `${Number(num[1]) + 1}${num[2]}` : m[2]!;
	return `${m[1]}${marker}${m[3]}${m[4] ? "[ ] " : ""}`;
}

/** How long the item's own head (indent, marker, box) is in its text. */
export function headLength(text: string): number {
	return ITEM_HEAD.exec(text)?.[0].length ?? 0;
}

/**
 * Enter: the block splits at the caret. A list item goes on as a new item (an empty item leaves the
 * list, or goes one level up); a heading or a paragraph goes on as a new paragraph.
 */
export function splitAt(note: string, block: MdBlock, value: string, caret: number): FlowResult {
	const { lines, eol } = splitLines(note);
	const before = value.slice(0, caret).replace(/[ \t]+$/, "");
	const after = value.slice(caret).replace(/^[ \t]+/, "");
	const lineList = (s: string) => (s === "" ? [] : s.split(/\r?\n/));
	if (block.kind === "item") {
		const prefix = itemPrefix(value) ?? (block.marker === "" ? "" : "- ");
		// A packed note's first-level line: what follows the caret is a line of its own (none yet at its end).
		if (block.marker === "" && !after) {
			const next = [...lines.slice(0, block.from), ...lineList(before), ...lines.slice(block.to)];
			return { text: next.join(eol), line: block.from + lineList(before).length, caret: 0, fresh: true };
		}
		const head = headLength(value);
		// An empty item: Enter leaves the list (one level up when it is nested).
		if (!value.slice(head).trim()) {
			const indent = /^(\s*)/.exec(value)![1]!;
			if (indent.length) {
				const up = indent.replace(/^(\t| {1,4})/, "");
				const line = `${up}${value.slice(indent.length)}`;
				const next = [...lines.slice(0, block.from), line, ...lines.slice(block.to)];
				return { text: next.join(eol), line: block.from, caret: line.length };
			}
			const next = [...lines.slice(0, block.from), "", ...lines.slice(block.to)];
			return { text: next.join(eol), line: block.from + 1, caret: 0, fresh: true };
		}
		const second = `${prefix}${after}`;
		const next = [...lines.slice(0, block.from), ...lineList(before), second, ...lines.slice(block.to)];
		const at = block.from + lineList(before).length;
		return { text: next.join(eol), line: at, caret: prefix.length };
	}
	// A heading or a paragraph: what follows the caret becomes a paragraph of its own.
	const head = lineList(before);
	if (!after) {
		// At the end: a new, still empty paragraph below (written once something is typed).
		const next = [...lines.slice(0, block.from), ...head, ...lines.slice(block.to)];
		return { text: next.join(eol), line: block.from + head.length, caret: 0, fresh: true };
	}
	const sep = block.kind === "heading" ? [] : [""];
	const next = [...lines.slice(0, block.from), ...head, ...(head.length ? sep : []), ...lineList(after), ...lines.slice(block.to)];
	return { text: next.join(eol), line: block.from + head.length + (head.length ? sep.length : 0), caret: 0 };
}

/** A block the caret can go into (shown, written as text). */
export const editable = (b: MdBlock | undefined): boolean => !!b && (b.kind === "heading" || b.kind === "item" || b.kind === "para" || b.kind === "quote");

/**
 * Backspace at the very start: the block joins the end of the one above (a list item leaves its
 * marker behind). Null when there is nothing above to join.
 */
export function joinUp(note: string, blocks: readonly MdBlock[], i: number, value: string): FlowResult | null {
	const block = blocks[i];
	const p = i - 1;
	const prev = blocks[p];
	if (!block || !prev || !editable(prev)) return null;
	const { lines, eol } = splitLines(note);
	const own = block.kind === "item" ? value.slice(headLength(value)) : block.kind === "heading" ? value.replace(/^\s{0,3}#{1,6}[ \t]*/, "") : value;
	const joined = `${prev.text}${own}`;
	const next = [...lines.slice(0, prev.from), ...joined.split(/\r?\n/), ...lines.slice(block.to)];
	return { text: next.join(eol), line: prev.from, caret: prev.text.length };
}

/** Delete at the very end: the next block joins this one. */
export function joinDown(note: string, blocks: readonly MdBlock[], i: number, value: string, parse: (text: string) => MdBlock[] = parseBlocks): FlowResult | null {
	const block = blocks[i];
	if (!block || !editable(blocks[i + 1])) return null;
	// The editor's text first, then the block below joins it as Backspace would.
	const now = replaceLines(note, block.from, block.to, value);
	const again = parse(now);
	const j = again.findIndex((b) => b.from === block.from);
	const below = again[j + 1];
	if (j < 0 || !below) return null;
	return joinUp(now, again, j + 1, below.text);
}

/** The block the arrows lead to from block `i` (`dir` -1 up, +1 down), skipping what cannot be written in. */
export function neighbour(blocks: readonly MdBlock[], i: number, dir: -1 | 1, shown: (k: number) => boolean = () => true): number {
	for (let k = i + dir; k >= 0 && k < blocks.length; k += dir) if (editable(blocks[k]) && shown(k)) return k;
	return -1;
}

/** The caret is on the first (or last) line of the editor's text. */
export const onFirstLine = (value: string, caret: number): boolean => !value.slice(0, caret).includes("\n");
export const onLastLine = (value: string, caret: number): boolean => !value.slice(caret).includes("\n");

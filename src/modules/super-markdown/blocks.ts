/**
 * Enhanced Markdown (Lyndilsaid Extension, 16 Dec): a note read as blocks (pure, unit-tested).
 *
 * The note's text is the only truth. Each block knows the lines it came from, so the enhanced view
 * can draw, edit and later move one block and write exactly those lines back: everything else in
 * the file stays byte for byte as it was (links, comments, front matter, blank lines).
 */

export type BlockKind = "front" | "heading" | "item" | "para" | "code" | "math" | "table" | "quote" | "hr" | "comment";

export interface MdBlock {
	kind: BlockKind;
	/** Lines [from, to) of the note. */
	from: number;
	to: number;
	/** Those lines, joined with "\n". */
	text: string;
	/** Headings: 1 to 6. */
	level?: number;
	/** List items: nesting from 0 (top level). */
	depth?: number;
	/** List items: the marker as written ("-", "*", "+", "1.", "3)"); "" for a first-level line of a packed note. */
	marker?: string;
	/** Packed notes: how many levels its bullet is indented in the text (-1: a first-level line, without a bullet). */
	raw?: number;
	/** List items with a checkbox: the character inside it (" ", "x", …). */
	task?: string;
	/** What the block shows: a heading without its #, a list item without its indent and marker. */
	body: string;
	/** Same text, same key (what ink and later edits find a block by). */
	key: string;
}

/** A short hash of a text (FNV-1a, base 36). */
export function textKey(text: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return (h >>> 0).toString(36);
}

/** The note's lines, and the line ending it uses. */
export function splitLines(text: string): { lines: string[]; eol: string } {
	const eol = /\r\n/.test(text) ? "\r\n" : "\n";
	return { lines: text.split(/\r?\n/), eol };
}

/** Width of a line's indent (a tab counts 4). */
export function indentOf(line: string): number {
	let n = 0;
	for (const ch of line) {
		if (ch === " ") n++;
		else if (ch === "\t") n += 4 - (n % 4);
		else break;
	}
	return n;
}

const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
const FENCE = /^\s*(`{3,}|~{3,})/;
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(?:([ \t]+)(\[(.)\][ \t]+|\[(.)\]$)?|$)/;
const TABLE_RULE = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;
const SETEXT_1 = /^ {0,3}=+[ \t]*$/;
const SETEXT_2 = /^ {0,3}-+[ \t]*$/;

const blank = (line: string | undefined) => line === undefined || !line.trim();

/** Whether a line starts a block of its own (it ends a paragraph above it). */
function startsBlock(lines: string[], i: number): boolean {
	const line = lines[i]!;
	if (HEADING.test(line) || FENCE.test(line) || HR.test(line) || /^\s{0,3}>/.test(line) || /^\s*\$\$/.test(line) || /^\s*%%/.test(line)) return true;
	if (ITEM.test(line) && !/^\s*\d{1,9}[.)]\s*$/.test(line)) return true;
	return isTableStart(lines, i);
}

function isTableStart(lines: string[], i: number): boolean {
	const line = lines[i]!;
	const next = lines[i + 1];
	return line.includes("|") && next !== undefined && next.includes("-") && TABLE_RULE.test(next);
}

/** The text of a list item without its indent and marker; lines below it lose the item's indent. */
function itemBody(lines: string[], from: number, to: number): { body: string; marker: string; task?: string } {
	const first = lines[from]!;
	const m = ITEM.exec(first)!;
	const marker = m[2]!;
	const task = m[5] ?? m[6];
	const head = m[0].length;
	const column = indentOf(m[1]!) + marker.length + (m[3]?.length ?? 1);
	const rest = lines.slice(from + 1, to).map((l) => {
		let cut = 0;
		let n = 0;
		while (cut < l.length && n < column && (l[cut] === " " || l[cut] === "\t")) {
			n += l[cut] === "\t" ? 4 - (n % 4) : 1;
			cut++;
		}
		return l.slice(cut);
	});
	const body = [first.slice(head), ...rest].join("\n").replace(/\s+$/, "");
	return task === undefined ? { body, marker } : { body, marker, task };
}

export interface ParseBlocks {
	/**
	 * A packed note (canvas-markdown, "first level as plain lines"): under each heading every line
	 * at the edge is an outline line of its own, first level, and the bullets below it are its
	 * children. As plain Markdown those lines run on from the bullet above them (26 Dec).
	 */
	packed?: boolean;
}

/**
 * Whether a note reads as packed though nothing says so (its canvas data is gone): lines at the
 * edge right after a bullet, at least two, all starting as a line does (a link, a capital, a
 * number, a mark), never as a wrapped sentence goes on.
 */
export function looksPacked(text: string): boolean {
	const { lines } = splitLines(text);
	let n = 0;
	let fence = false;
	for (let i = 1; i < lines.length; i++) {
		const l = lines[i]!;
		if (FENCE.test(l)) fence = !fence;
		if (fence || !l.trim() || /^\s/.test(l) || !ITEM.test(lines[i - 1]!) || startsBlock(lines, i)) continue;
		if (/^\p{Ll}/u.test(l)) return false;
		n++;
	}
	return n >= 2;
}

/**
 * The note's blocks, top to bottom. Blank lines between blocks belong to none; the front matter is
 * a block of its own (not shown, never rewritten).
 */
export function parseBlocks(text: string, opts: ParseBlocks = {}): MdBlock[] {
	const packed = !!opts.packed;
	const { lines } = splitLines(text);
	const out: MdBlock[] = [];
	/** Indents of the open list items, outermost first. */
	let listIndents: number[] = [];
	/** Packed: a first-level line is open, the bullets below it are its children. */
	let base = 0;
	const push = (kind: BlockKind, from: number, to: number, extra: Partial<MdBlock> = {}) => {
		const src = lines.slice(from, to).join("\n");
		out.push({ kind, from, to, text: src, body: extra.body ?? src, key: textKey(`${kind}:${src}`), ...extra });
	};
	let i = 0;
	// Front matter: "---" on the first line, up to the next "---" (or "...").
	if (lines[0] === "---") {
		const end = lines.findIndex((l, k) => k > 0 && (l === "---" || l === "..."));
		if (end > 0) {
			push("front", 0, end + 1);
			i = end + 1;
		}
	}
	while (i < lines.length) {
		const line = lines[i]!;
		if (blank(line)) {
			i++;
			continue;
		}
		// Lines indented under an open list item belong to it (handled by the item itself).
		const fence = FENCE.exec(line);
		if (fence) {
			const mark = fence[1]!;
			let j = i + 1;
			while (j < lines.length && !new RegExp(`^\\s*${mark[0] === "`" ? "`" : "~"}{${mark.length},}\\s*$`).test(lines[j]!)) j++;
			const to = Math.min(lines.length, j + 1);
			listIndents = [];
			push("code", i, to);
			i = to;
			continue;
		}
		if (/^\s*\$\$/.test(line)) {
			const one = line.trim().length > 2 && line.trim().endsWith("$$");
			let j = i;
			if (!one) {
				j = i + 1;
				while (j < lines.length && !lines[j]!.trim().endsWith("$$")) j++;
			}
			const to = Math.min(lines.length, j + 1);
			listIndents = [];
			push("math", i, to);
			i = to;
			continue;
		}
		if (/^\s*%%/.test(line)) {
			const closed = line.trim().length > 2 && line.trim().slice(2).includes("%%");
			let j = i;
			if (!closed) {
				j = i + 1;
				while (j < lines.length && !lines[j]!.includes("%%")) j++;
			}
			const to = Math.min(lines.length, j + 1);
			push("comment", i, to);
			i = to;
			continue;
		}
		const heading = HEADING.exec(line);
		if (heading) {
			listIndents = [];
			base = 0;
			push("heading", i, i + 1, { level: heading[1]!.length, body: (heading[2] ?? "").replace(/[ \t]+#+[ \t]*$/, "") });
			i++;
			continue;
		}
		if (HR.test(line)) {
			listIndents = [];
			push("hr", i, i + 1, { body: "" });
			i++;
			continue;
		}
		const item = ITEM.exec(line);
		if (item && !/^\s*\d{1,9}[.)]\s*$/.test(line)) {
			const indent = indentOf(item[1]!);
			while (listIndents.length && listIndents[listIndents.length - 1]! >= indent) listIndents.pop();
			const depth = listIndents.length;
			listIndents.push(indent);
			// The item goes on over lines indented past its marker (and blank lines before such lines).
			let j = i + 1;
			for (;;) {
				const l = lines[j];
				if (l === undefined) break;
				if (blank(l)) {
					let k = j;
					while (k < lines.length && blank(lines[k])) k++;
					const after = lines[k];
					if (after !== undefined && indentOf(after) > indent && !ITEM.test(after)) {
						j = k;
						continue;
					}
					break;
				}
				if (ITEM.test(l)) break;
				if (packed && !/^\s/.test(l)) break;
				if (indentOf(l) > indent) {
					j++;
					continue;
				}
				// A lazy line (not indented) goes on the item's paragraph unless it starts a block.
				if (startsBlock(lines, j)) break;
				j++;
			}
			push("item", i, j, { depth: depth + base, ...(packed ? { raw: depth } : {}), ...itemBody(lines, i, j) });
			i = j;
			continue;
		}
		listIndents = [];
		if (/^\s{0,3}>/.test(line)) {
			let j = i + 1;
			while (j < lines.length && /^\s{0,3}>/.test(lines[j]!)) j++;
			push("quote", i, j);
			i = j;
			continue;
		}
		if (isTableStart(lines, i)) {
			let j = i + 2;
			while (j < lines.length && !blank(lines[j]) && lines[j]!.includes("|")) j++;
			push("table", i, j);
			i = j;
			continue;
		}
		if (packed && !/^\s/.test(line)) {
			base = 1;
			// Lines indented under it go on it (a note edited by hand).
			let j = i + 1;
			while (j < lines.length && !blank(lines[j]) && /^\s/.test(lines[j]!) && !startsBlock(lines, j)) j++;
			push("item", i, j, { depth: 0, raw: -1, marker: "", body: lines.slice(i, j).join("\n").trimEnd() });
			i = j;
			continue;
		}
		// A paragraph: up to a blank line or a line that starts another block.
		let j = i + 1;
		let setext = 0;
		while (j < lines.length && !blank(lines[j])) {
			if (SETEXT_1.test(lines[j]!)) {
				setext = 1;
				break;
			}
			if (SETEXT_2.test(lines[j]!)) {
				setext = 2;
				break;
			}
			if (startsBlock(lines, j)) break;
			j++;
		}
		if (setext) {
			push("heading", i, j + 1, { level: setext, body: lines.slice(i, j).join(" ").trim() });
			i = j + 1;
			continue;
		}
		push("para", i, j);
		i = j;
	}
	return out;
}

/** The note with lines [from, to) replaced by `text` (its own line endings kept). */
export function replaceLines(note: string, from: number, to: number, text: string): string {
	const { lines, eol } = splitLines(note);
	const next = [...lines.slice(0, from), ...(text === "" && from < to ? [] : text.split(/\r?\n/)), ...lines.slice(to)];
	return next.join(eol);
}

/** The note with `text` added as a new block at the end (a blank line before it). */
export function appendBlock(note: string, text: string): string {
	const { eol } = splitLines(note);
	const body = note.replace(/(\r?\n)+$/, "");
	return body ? `${body}${eol}${eol}${text}${eol}` : `${text}${eol}`;
}

/** The note with a list item's checkbox ticked or cleared. */
export function toggleTask(note: string, block: MdBlock): string {
	if (block.kind !== "item" || block.task === undefined) return note;
	const { lines, eol } = splitLines(note);
	const line = lines[block.from];
	if (line === undefined) return note;
	const done = block.task !== " ";
	lines[block.from] = line.replace(/\[(.)\]/, done ? "[ ]" : "[x]");
	return lines.join(eol);
}

/** Whether the lines of `block` still read the same in `note` (nothing changed them meanwhile). */
export function stillThere(note: string, block: MdBlock): boolean {
	const { lines } = splitLines(note);
	return lines.slice(block.from, block.to).join("\n") === block.text;
}

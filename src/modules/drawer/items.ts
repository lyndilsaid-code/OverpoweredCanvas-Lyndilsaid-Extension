/**
 * What the drawer shows of its note (pure, unit-tested): one entry per heading, bullet and
 * paragraph, with its depth, so the note's hierarchy stays visible. Dragging an entry takes its
 * whole block (a bullet with everything under it), see note-blocks/block.ts.
 */
import { blockAt } from "../note-blocks/block";

export interface DrawerEntry {
	/** First line of the entry (0-based). */
	line: number;
	/** Nesting: a heading's level - 1, a bullet's indent level, 0 for a paragraph. */
	depth: number;
	kind: "heading" | "item" | "para";
	/** The entry's own text (without its marker), as shown. */
	text: string;
}

const LIST = /^([ \t]*)([-+*]|\d{1,9}[.)])(?:[ \t]+(?:\[.\][ \t]+)?|$)/;
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*)$/;
const FENCE = /^[ \t]*(`{3,}|~{3,})/;

function indentCols(ws: string): number {
	let col = 0;
	for (const ch of ws) col = ch === "\t" ? col + 4 - (col % 4) : col + 1;
	return col;
}

/** The entries of a note, in order. Front matter and blank lines are left out. */
export function drawerEntries(lines: readonly string[]): DrawerEntry[] {
	const out: DrawerEntry[] = [];
	let i = 0;
	if (lines[0]?.trim() === "---") {
		const end = lines.findIndex((l, k) => k > 0 && l.trim() === "---");
		if (end > 0) i = end + 1;
	}
	// Bullet indents seen so far, to turn columns into levels.
	let stack: number[] = [];
	for (; i < lines.length; i++) {
		const line = lines[i]!;
		if (!line.trim()) continue;
		const h = HEADING.exec(line);
		if (h) {
			stack = [];
			out.push({ line: i, depth: h[1]!.length - 1, kind: "heading", text: h[2]!.trim() });
			continue;
		}
		const m = LIST.exec(line);
		if (m) {
			const col = indentCols(m[1]!);
			while (stack.length && stack[stack.length - 1]! >= col) stack.pop();
			out.push({ line: i, depth: stack.length, kind: "item", text: line.slice(m[0].length).trim() });
			stack.push(col);
			// The bullet's continuation lines are part of it.
			while (i + 1 < lines.length && lines[i + 1]!.trim() && !LIST.test(lines[i + 1]!) && !HEADING.test(lines[i + 1]!) && indentCols(/^[ \t]*/.exec(lines[i + 1]!)![0]) > col) i++;
			continue;
		}
		const block = blockAt([...lines], i);
		const to = block ? Math.max(block.to, i) : i;
		stack = [];
		out.push({ line: i, depth: 0, kind: "para", text: block?.text ?? line.trim() });
		// A fenced block or paragraph is one entry.
		if (FENCE.test(line) || block) i = to;
	}
	return out;
}

/** The text an entry drags: its whole block (a bullet with what is under it). */
export function entryBlock(lines: readonly string[], entry: DrawerEntry): { from: number; to: number; text: string } | null {
	return blockAt([...lines], entry.line);
}

/**
 * Text as it arrives where it is dropped: without highlight marks (`==…==`, `<mark>`), links and
 * everything else untouched.
 */
export function withoutHighlights(text: string): string {
	return text
		.replace(/<mark\b[^>]*>/gi, "")
		.replace(/<\/mark>/gi, "")
		.replace(/==(?=\S)([^=\n]*?\S)==/g, "$1");
}

/** The color a PDF++ link in the text carries (`&color=yellow`), if any. */
export function entryColor(text: string): string | null {
	const m = /[#&?]color=([A-Za-z0-9#,-]+)/.exec(text);
	return m ? m[1]!.toLowerCase() : null;
}

/** A short key for the text of an entry (which entries were used). */
export function entryKey(text: string): string {
	let h = 5381;
	for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
	return `${h.toString(36)}:${text.length}`;
}

/** Lines without the block `from`..`to` (and one blank line after it, so no gap is left). */
export function withoutBlock(lines: readonly string[], from: number, to: number): string[] {
	const out = [...lines.slice(0, from), ...lines.slice(to + 1)];
	if (from < out.length && !out[from]!.trim() && (from === 0 || !out[from - 1]!.trim())) out.splice(from, 1);
	return out;
}

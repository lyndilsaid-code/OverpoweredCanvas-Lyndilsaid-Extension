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
	/** "gap": a space left between entries (two or more blank lines in the note). */
	kind: "heading" | "item" | "para" | "gap";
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
	let blanks = 0;
	for (; i < lines.length; i++) {
		const line = lines[i]!;
		if (!line.trim()) {
			blanks++;
			continue;
		}
		// Two or more blank lines between entries: a space shown in the drawer.
		if (blanks >= 2 && out.length) out.push({ line: i - blanks, depth: 0, kind: "gap", text: "" });
		blanks = 0;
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
	if (entry.kind === "gap") return null;
	return blockAt([...lines], entry.line);
}

/** Lines with a space (two blank lines) after line `after`, between it and what follows. */
export function withGapAfter(lines: readonly string[], after: number): string[] {
	let end = after + 1;
	while (end < lines.length && !lines[end]!.trim()) end++;
	return [...lines.slice(0, after + 1), "", "", ...lines.slice(end)];
}

/** Lines without the space starting at `line` (one blank line stays, so entries keep apart). */
export function withoutGap(lines: readonly string[], line: number): string[] {
	let end = line;
	while (end < lines.length && !lines[end]!.trim()) end++;
	return [...lines.slice(0, line), "", ...lines.slice(end)];
}

/** The CSS color of a PDF++ color name: PDF++'s own palette (names in any case), else the name itself. */
export function cssColor(name: string, palette: Record<string, string> | undefined): string {
	for (const [k, v] of Object.entries(palette ?? {})) if (k.toLowerCase() === name.toLowerCase() && typeof v === "string") return v;
	return /^\d+,\d+,\d+$/.test(name) ? `rgb(${name})` : name;
}

/** A text copied by PDF++ that points into a PDF (a link to a selection, an annotation or a page). */
export function isPdfCopy(text: string): boolean {
	return /\.pdf#page=\d+/i.test(text) && /\[\[|\]\(/.test(text);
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

/**
 * Lines with `text` added as an entry right after lines `from`..`to` (an entry's whole block), at
 * the same indent as line `from`: a new bullet among its siblings. Returns the lines and where
 * the new entry starts.
 */
export function withEntryAfter(lines: readonly string[], from: number, to: number, text: string): { lines: string[]; line: number } {
	const indent = /^[ \t]*/.exec(lines[from] ?? "")![0];
	const own = text.replace(/\s+$/, "").split("\n");
	const bulleted = /^[ \t]*([-+*]|\d{1,9}[.)])[ \t]/.test(own[0] ?? "");
	const added = bulleted ? own.map((l, i) => indent + (i === 0 ? l.trimStart() : l)) : own.map((l, i) => (i === 0 ? `${indent}- ${l}` : `${indent}  ${l}`));
	const at = Math.min(lines.length, to + 1);
	return { lines: [...lines.slice(0, at), ...added, ...lines.slice(at)], line: at };
}

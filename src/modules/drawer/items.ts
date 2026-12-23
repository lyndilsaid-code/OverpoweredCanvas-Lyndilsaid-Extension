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

// ---- Hierarchy of quotes (the reader's arrows, 18 Dec) ----------------------------------------

const lead = (l: string) => /^[ \t]*/.exec(l)![0];

/** The lines of an item without what is under it: its own line and its continuation lines. */
export function ownLines(lines: readonly string[], entry: DrawerEntry): { from: number; to: number } | null {
	if (entry.kind !== "item") return null;
	const block = blockAt([...lines], entry.line);
	if (!block) return null;
	const next = drawerEntries(lines).find((e) => e.line > entry.line && e.kind !== "gap");
	let to = next && next.line <= block.to ? next.line - 1 : block.to;
	while (to > entry.line && !lines[to]!.trim()) to--;
	return { from: entry.line, to };
}

/** `block` moved from indent `from` to indent `to` (a deeper line keeps what it had more). */
function reindent(block: readonly string[], from: string, to: string): string[] {
	return block.map((l) => {
		if (!l.trim()) return l;
		const ws = lead(l);
		return ws.startsWith(from) ? to + l.slice(from.length) : to + l.slice(ws.length);
	});
}

/** `lines` without lines from..to, and without the blank line that would be left doubled. */
function cut(lines: readonly string[], from: number, to: number): { lines: string[]; removed: number } {
	const out = [...lines.slice(0, from), ...lines.slice(to + 1)];
	let removed = to - from + 1;
	if (from < out.length && !out[from]!.trim() && (from === 0 || !out[from - 1]!.trim())) {
		out.splice(from, 1);
		removed++;
	}
	return { lines: out, removed };
}

/**
 * Lines with the item `child` (and everything under it) moved under the item `mother`, as her last
 * child. Null when nothing can change: not two bullets, the same one, or `mother` under `child`.
 */
export function withNested(lines: readonly string[], child: DrawerEntry, mother: DrawerEntry): string[] | null {
	if (child.kind !== "item" || mother.kind !== "item" || child.line === mother.line) return null;
	const cb = blockAt([...lines], child.line);
	const mb = blockAt([...lines], mother.line);
	if (!cb || !mb) return null;
	if (mother.line >= cb.from && mother.line <= cb.to) return null;
	// Already right under her: nothing to do.
	const mInd = lead(lines[mother.line]!);
	const kids = drawerEntries(lines).filter((e) => e.line > mother.line && e.line <= mb.to && e.depth === mother.depth + 1 && e.kind === "item");
	if (kids.some((k) => k.line === child.line)) return null;
	const unit = kids.length ? lead(lines[kids[0]!.line]!).slice(mInd.length) || "\t" : "\t";
	const moved = reindent(lines.slice(cb.from, cb.to + 1), lead(lines[cb.from]!), mInd + unit);
	const { lines: rest, removed } = cut(lines, cb.from, cb.to);
	// Her block's end, in the lines without the child.
	const end = mb.to < cb.from ? mb.to : mb.to - removed;
	const at = end + 1;
	return [...rest.slice(0, at), ...moved, ...rest.slice(at)];
}

/** Lines with the item `child` (and what is under it) back at the top level, right after the top entry it was under. */
export function withUnnested(lines: readonly string[], child: DrawerEntry): string[] | null {
	if (child.kind !== "item" || child.depth === 0) return null;
	const cb = blockAt([...lines], child.line);
	if (!cb) return null;
	const entries = drawerEntries(lines);
	const top = [...entries].reverse().find((e) => e.line < child.line && e.depth === 0 && e.kind === "item");
	const tb = top ? blockAt([...lines], top.line) : null;
	const moved = reindent(lines.slice(cb.from, cb.to + 1), lead(lines[cb.from]!), "");
	const { lines: rest, removed } = cut(lines, cb.from, cb.to);
	const end = tb && tb.to >= cb.to ? tb.to - removed : cb.from - 1;
	const at = end + 1;
	return [...rest.slice(0, at), ...moved, ...rest.slice(at)];
}

/**
 * Lines without an item's own lines; what was under it moves up one level and stays (the entry of
 * a highlight taken back goes, the quotes under it do not).
 */
export function withoutOwn(lines: readonly string[], entry: DrawerEntry): string[] | null {
	const own = ownLines(lines, entry);
	const block = blockAt([...lines], entry.line);
	if (!own || !block) return null;
	const ind = lead(lines[entry.line]!);
	const under = lines.slice(own.to + 1, block.to + 1);
	const first = under.find((l) => l.trim());
	const lifted = first ? reindent(under, lead(first), ind) : under;
	const out = [...lines.slice(0, own.from), ...lifted, ...lines.slice(block.to + 1)];
	if (!first) return cut(lines, block.from, block.to).lines;
	return out;
}

/** For each entry: how many entries are under it (0 for most). */
export function childCounts(entries: readonly DrawerEntry[]): Map<number, number> {
	const out = new Map<number, number>();
	for (let i = 0; i < entries.length; i++) {
		const e = entries[i]!;
		if (e.kind !== "item") continue;
		let n = 0;
		for (let j = i + 1; j < entries.length; j++) {
			const f = entries[j]!;
			if (f.kind !== "item" || f.depth <= e.depth) break;
			n++;
		}
		if (n) out.set(e.line, n);
	}
	return out;
}

/**
 * The first words of an entry, as plain text (links, embeds and marks left out): the drawer's
 * "short text" mode shows only these, the whole text opens on request (19-22 Dec).
 */
export function briefText(text: string, words = 6): string {
	const plain = withoutHighlights(text)
		.replace(/\(\s*!?\[\[[^\]]*\]\]\s*\)/g, " ")
		.replace(/!?\[\[([^\]|]*\|)?([^\]]*)\]\]/g, (_m, _t, label: string) => (/^[\p{Extended_Pictographic}\s]*$/u.test(label) ? " " : ` ${label} `))
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/[*_`~#>]+/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	const list = plain.split(" ").filter(Boolean);
	return list.length > words ? `${list.slice(0, words).join(" ")}…` : list.join(" ");
}

/** A quote of a book nested under another entry (a child an arrow gave it). */
export function isNestedQuote(entry: DrawerEntry): boolean {
	return entry.kind === "item" && entry.depth > 0 && /#(page=\d+&|cfi=)/.test(entry.text);
}

/**
 * Enhanced Markdown, phase 4: moving lines and changing their level (pure, unit-tested). Every
 * change rewrites only the lines it moves: a list item keeps its text, only its indent changes; a
 * heading keeps its text, only its # change. Blank lines are added where Markdown needs them (a
 * list right after a paragraph) and doubled ones left by a move are taken away.
 */
import { parseOutline, writeOutline, type OutlineItem } from "../canvas-markdown/outline";
import type { DropItem } from "../note-blocks/api";
import { indentOf, splitLines, type MdBlock } from "./blocks";

export type DropWhere = "before" | "after" | "child";

const ITEM_LINE = /^\s*([-*+]|\d{1,9}[.)])(\s|$)/;

/** The indent one list level takes in this note (as written there; a tab if none is nested). */
export function indentUnit(lines: readonly string[], blocks: readonly MdBlock[]): string {
	for (let i = 1; i < blocks.length; i++) {
		const b = blocks[i]!;
		const p = blocks[i - 1]!;
		if (b.kind !== "item" || p.kind !== "item" || (b.depth ?? 0) !== (p.depth ?? 0) + 1) continue;
		const own = /^\s*/.exec(lines[b.from]!)![0];
		const parent = /^\s*/.exec(lines[p.from]!)![0];
		if (own.startsWith(parent) && own.length > parent.length) return own.slice(parent.length);
	}
	return "\t";
}

/** The end (exclusive, a block index) of a block with everything under it: an item's deeper items, a heading's section. */
export function subtreeEnd(blocks: readonly MdBlock[], i: number): number {
	const b = blocks[i]!;
	let j = i + 1;
	if (b.kind === "item") {
		const d = b.depth ?? 0;
		while (j < blocks.length && blocks[j]!.kind === "item" && (blocks[j]!.depth ?? 0) > d) j++;
	} else if (b.kind === "heading") {
		const l = b.level ?? 1;
		while (j < blocks.length && !(blocks[j]!.kind === "heading" && (blocks[j]!.level ?? 1) <= l)) j++;
	}
	return j;
}

/** The selected blocks that are not inside another selected block's subtree, in order. */
export function roots(blocks: readonly MdBlock[], selected: readonly number[]): number[] {
	const sorted = [...new Set(selected)].filter((i) => blocks[i]).sort((a, b) => a - b);
	const out: number[] = [];
	let end = -1;
	for (const i of sorted) {
		if (i < end) continue;
		out.push(i);
		end = subtreeEnd(blocks, i);
	}
	return out;
}

/** A line with its indent made `delta` levels deeper (or shallower). */
function shiftLine(line: string, delta: number, unit: string): string {
	if (!line.trim() || delta === 0) return line;
	if (delta > 0) return unit.repeat(delta) + line;
	const width = indentOf(unit) * -delta;
	let cut = 0;
	let n = 0;
	while (cut < line.length && n < width && (line[cut] === " " || line[cut] === "\t")) {
		n += line[cut] === "\t" ? 4 - (n % 4) : 1;
		cut++;
	}
	return line.slice(cut);
}

/** The levels a block's bullet is indented in the text (packed notes: -1 for a line without a bullet). */
const rawOf = (b: MdBlock): number => b.raw ?? b.depth ?? 0;

/**
 * The lines [from, to) of an item and what is under it, `delta` levels deeper (or shallower). In a
 * packed note a first-level line has no bullet: it gets one on its way in and loses it on its way out.
 */
function shiftItem(lines: readonly string[], b: MdBlock, to: number, delta: number, unit: string): string[] {
	const part = lines.slice(b.from, to);
	if (delta === 0) return part;
	const raw = rawOf(b);
	const next = raw + delta;
	if (raw >= 0 && next >= 0) return part.map((l) => shiftLine(l, delta, unit));
	const own = part.slice(0, b.to - b.from);
	const rest = part.slice(b.to - b.from).map((l) => shiftLine(l, delta, unit));
	// The bullet comes or goes; lines that go on the item are kept with it on its one line.
	const words = own.map((l, k) => (k ? l.trim() : raw < 0 ? l : l.replace(/^\s*(?:[-*+]|\d{1,9}[.)])[ \t]*/, ""))).join("<br>");
	return [next < 0 ? words : `${unit.repeat(next)}- ${words}`, ...rest];
}

/** Lines of a heading with its level moved by `delta` (1 to 6). */
function shiftHeading(line: string, delta: number): string {
	return line.replace(/^(\s{0,3})(#{1,6})/, (_m, sp: string, h: string) => sp + "#".repeat(Math.max(1, Math.min(6, h.length + delta))));
}

/**
 * The note with the selected list items one level deeper (delta 1) or shallower (-1), each with
 * the items under it; selected headings change level by themselves. Null when nothing can change
 * (an item with no item above it to go under, a top-level item going up, H1 up or H6 down).
 */
export function changeLevel(note: string, blocks: readonly MdBlock[], selected: readonly number[], delta: number): string | null {
	const { lines, eol } = splitLines(note);
	const unit = indentUnit(lines, blocks);
	let changed = false;
	for (const r of roots(blocks, selected)) {
		const b = blocks[r]!;
		if (b.kind === "heading") {
			const level = (b.level ?? 1) + delta;
			if (level < 1 || level > 6 || !/^\s{0,3}#/.test(lines[b.from]!)) continue;
			lines[b.from] = shiftHeading(lines[b.from]!, delta);
			changed = true;
			continue;
		}
		if (b.kind !== "item") continue;
		const d = b.depth ?? 0;
		if (delta > 0) {
			// It goes under the item above it: at most one level deeper than that item.
			const prev = blocks[r - 1];
			if (!prev || prev.kind !== "item" || d + delta > (prev.depth ?? 0) + 1) continue;
		} else if (d + delta < 0) continue;
		const end = subtreeEnd(blocks, r);
		const to = blocks[end - 1]!.to;
		const next = shiftItem(lines, b, to, delta, unit);
		// (Only a packed line written over several lines gets shorter: blank ones keep the count.)
		while (next.length < to - b.from) next.push("");
		lines.splice(b.from, to - b.from, ...next);
		changed = true;
	}
	return changed ? lines.join(eol) : null;
}

/** Whether a block can be dropped on `target` at `where` (a list item can be a child of an item or a heading; nothing goes into itself). */
export function canDrop(blocks: readonly MdBlock[], moving: readonly number[], target: number, where: DropWhere): boolean {
	const t = blocks[target];
	if (!t) return false;
	for (const r of roots(blocks, moving)) if (target >= r && target < subtreeEnd(blocks, r)) return false;
	const kinds = new Set(roots(blocks, moving).map((r) => blocks[r]!.kind));
	if (kinds.has("heading")) return t.kind === "heading" && kinds.size === 1;
	if (where === "child") return [...kinds].every((k) => k === "item") && (t.kind === "item" || t.kind === "heading");
	return true;
}

/**
 * The note with the selected blocks (each with what is under it) moved next to `target`: before
 * it, after it (and what is under it), or as its last child. Moved list items take the depth
 * they get there; moved headings the level. Null when the drop makes no sense.
 */
export function moveBlocks(note: string, blocks: readonly MdBlock[], selected: readonly number[], target: number, where: DropWhere): string | null {
	if (!canDrop(blocks, selected, target, where)) return null;
	const { lines, eol } = splitLines(note);
	const unit = indentUnit(lines, blocks);
	const t = blocks[target]!;
	const tEnd = subtreeEnd(blocks, target);
	const chunks = roots(blocks, selected).map((r) => ({ root: r, end: subtreeEnd(blocks, r) }));
	// Where it goes (a line of the note as it is now) and at what depth or level.
	let at: number;
	if (where === "before") at = t.from;
	else if (where === "child" && t.kind === "item") at = blocks[tEnd - 1]!.to;
	else if (where === "child" && t.kind === "heading") at = blocks[selected[0]!]?.kind === "heading" ? blocks[tEnd - 1]!.to : t.to;
	else at = blocks[tEnd - 1]!.to;
	const depthThere = where === "child" ? (t.kind === "item" ? (t.depth ?? 0) + 1 : 0) : t.kind === "item" ? (t.depth ?? 0) : 0;
	const packed = blocks.some((b) => b.raw !== undefined);
	const rawThere = where === "child" ? (t.kind === "item" ? rawOf(t) + 1 : -1) : t.kind === "item" ? rawOf(t) : -1;
	const levelThere = where === "child" ? Math.min(6, (t.level ?? 1) + 1) : (t.level ?? 1);
	const moved: string[] = [];
	const removed: [number, number][] = [];
	for (const c of chunks) {
		const b = blocks[c.root]!;
		const from = b.from;
		const to = blocks[c.end - 1]!.to;
		let part = lines.slice(from, to);
		if (b.kind === "item") {
			part = shiftItem(lines, b, to, packed ? rawThere - rawOf(b) : depthThere - (b.depth ?? 0), unit);
		} else if (b.kind === "heading") {
			const delta = levelThere - (b.level ?? 1);
			// The section's headings all move by the same amount.
			part = part.map((l) => (/^\s{0,3}#{1,6}(\s|$)/.test(l) ? shiftHeading(l, delta) : l));
		}
		if (moved.length && b.kind !== "item") moved.push("");
		moved.push(...part);
		removed.push([from, to]);
	}
	if (removed.some(([a, b]) => at > a && at < b)) return null;
	// Take the moved lines out (from the bottom), keeping track of where they go.
	const out = [...lines];
	for (const [a, b] of [...removed].sort((x, y) => y[0] - x[0])) {
		let from = a;
		let to = b;
		// A blank line on both sides: one of them goes too.
		if (out[from - 1] !== undefined && !out[from - 1]!.trim() && (out[to] === undefined || !out[to]!.trim())) from--;
		out.splice(from, to - from);
		if (at >= to) at -= to - from;
		else if (at > from) at = from;
	}
	// Blank lines where Markdown needs them: a list never runs straight on from a paragraph.
	const listy = (l: string | undefined) => l !== undefined && (ITEM_LINE.test(l) || /^\s+\S/.test(l));
	const blank = (l: string | undefined) => l === undefined || !l.trim();
	const startsList = ITEM_LINE.test(moved[0] ?? "");
	const endsList = listy(moved[moved.length - 1]);
	const before = out[at - 1];
	const after = out[at];
	const head: string[] = [];
	const tail: string[] = [];
	// (A packed outline has no blank lines between its own lines.)
	const run = packed && blocks[chunks[0]?.root ?? 0]?.kind === "item";
	const outline = (l: string | undefined) => run && !blank(l) && !/^\s{0,3}#/.test(l!);
	if (!blank(before) && !outline(before) && !(startsList && listy(before)) && !(startsList && /^\s{0,3}#/.test(before ?? ""))) head.push("");
	if (!blank(after) && !outline(after) && !(endsList && listy(after))) tail.push("");
	out.splice(at, 0, ...head, ...moved, ...tail);
	const next = out.join(eol);
	return next === note ? null : next;
}

/** The blocks picked, each with what is under it, as cards to make (a card per line, the lines under it below it). */
export function itemsOfLines(note: string, blocks: readonly MdBlock[], selected: readonly number[]): DropItem[] {
	const { lines } = splitLines(note);
	const conv = (i: OutlineItem): DropItem => ({ text: i.text, children: i.children.map(conv) });
	return roots(blocks, selected).flatMap((r) => {
		const b = blocks[r]!;
		// A first-level line of a packed note has no bullet: given one, its bullets hang from it.
		const part = lines.slice(b.from, blocks[subtreeEnd(blocks, r) - 1]!.to);
		if (b.kind === "item" && (b.raw ?? 0) < 0) part.splice(0, part.length, `- ${part[0] ?? ""}`, ...part.slice(1).map((l) => `\t${l}`));
		const items = b.kind === "item" || b.kind === "heading" ? parseOutline(part.join("\n")).map(conv) : [];
		return items.length ? items : [{ text: b.text, children: [] }];
	});
}

/** The note with these cards written next to block `target` (-1: at its end) as bullets, those under each one indented. */
export function insertItems(note: string, blocks: readonly MdBlock[], target: number, where: DropWhere, items: readonly DropItem[]): string | null {
	if (!items.length) return null;
	const { lines, eol } = splitLines(note);
	const unit = indentUnit(lines, blocks);
	const conv = (i: DropItem): OutlineItem => ({ kind: "node", text: i.text, children: i.children.map(conv) });
	const t = blocks[target];
	const deeper = t?.kind === "item" ? Math.max(0, rawOf(t) + (where === "child" ? 1 : 0)) : 0;
	const text = writeOutline(items.map(conv), { indent: unit, ids: false, clean: true }).replace(/^\n+|\n+$/g, "");
	const put = text.split("\n").map((l) => shiftLine(l, deeper, unit));
	const at = !t ? lines.length : where === "before" ? t.from : where === "child" && t.kind === "heading" ? t.to : blocks[subtreeEnd(blocks, target) - 1]!.to;
	const listy = (l: string | undefined) => l !== undefined && (ITEM_LINE.test(l) || /^\s+\S/.test(l));
	const blank = (l: string | undefined) => l === undefined || !l.trim();
	const [before, after] = [lines[at - 1], lines[at]];
	const head = blank(before) || listy(before) || /^\s{0,3}#/.test(before!) || (t?.raw !== undefined && where !== "before") ? [] : [""];
	const tail = blank(after) || listy(after) ? [] : [""];
	return [...lines.slice(0, at), ...head, ...put, ...tail, ...lines.slice(at)].join(eol);
}

/** The block just before (dir -1) or after (dir 1) a block at the same level under the same parent, or -1. */
export function siblingOf(blocks: readonly MdBlock[], i: number, dir: -1 | 1): number {
	const b = blocks[i]!;
	const sameLevel = (x: MdBlock) => (b.kind === "item" ? x.kind === "item" && (x.depth ?? 0) === (b.depth ?? 0) : b.kind === "heading" ? x.kind === "heading" && (x.level ?? 1) === (b.level ?? 1) : x.kind !== "item" && x.kind !== "heading");
	const parentEnds = (x: MdBlock) => (b.kind === "item" ? x.kind !== "item" || (x.depth ?? 0) < (b.depth ?? 0) : b.kind === "heading" ? x.kind === "heading" && (x.level ?? 1) < (b.level ?? 1) : x.kind === "heading");
	if (dir < 0) {
		for (let k = i - 1; k >= 0; k--) {
			const x = blocks[k]!;
			if (x.kind === "front" || x.kind === "comment") continue;
			if (sameLevel(x)) return k;
			if (parentEnds(x)) return -1;
		}
		return -1;
	}
	for (let k = subtreeEnd(blocks, i); k < blocks.length; k++) {
		const x = blocks[k]!;
		if (x.kind === "front" || x.kind === "comment") continue;
		if (sameLevel(x)) return k;
		if (parentEnds(x)) return -1;
	}
	return -1;
}

/** The note with `text` added at the end of a block's first line (a picture or a drawing beside the words). */
export function appendToLine(note: string, block: MdBlock, text: string): string {
	const { lines, eol } = splitLines(note);
	const line = lines[block.from];
	if (line === undefined) return note;
	lines[block.from] = `${line.replace(/\s+$/, "")}${line.trim() ? " " : ""}${text}`;
	return lines.join(eol);
}

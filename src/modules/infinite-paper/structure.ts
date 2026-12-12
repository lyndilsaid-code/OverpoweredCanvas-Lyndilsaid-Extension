/**
 * Frames and groups of the Infinite paper, kept in the grid's own data (pure, unit-tested).
 *
 * A card's children can be shown in several frames (`tocFrames`: frame 0 = the main one, which
 * holds the children put in no frame), and inside a frame their cells form groups and sub-groups
 * (`tocLayouts`). On the paper a frame is a box connected to its card, and groups are outlines
 * around their cards: the cards themselves stay where they were put. The grid shows the same
 * frames and groups.
 */
import type { TocArrangement, TocBlock, TocGroupStyle, TocTree } from "../../data/schema";
import { cardsOf, findSub, FRAME_LINE, groupCells, insertCells, isGroup, moveIn, normalize, rowFrame, withFrame, withoutCells, type Side, type TocDrop, type TocFrames } from "../presentation/toc-layout";

/** A card's children as the grid arranges them: cells in rows and groups, and the frame of each row. */
export interface Level {
	arr: TocArrangement;
	frames: TocFrames;
}

/** The level as the grid reads it now (new children go to the main frame). */
export function levelOf(stored: TocArrangement | undefined, frames: TocFrames | undefined, children: readonly string[], perRow: number): Level {
	const f = { ...(frames ?? {}) };
	return { arr: normalize(stored, children, perRow, () => false, (row) => rowFrame(row, f) === 0), frames: f };
}

/** The frame card `id` is shown in (0: the main frame, or not in the level). */
export function frameOf(level: Level, id: string): number {
	const row = level.arr.rows.find((r) => r.some((b) => cardsOf(b.tree).includes(id)));
	return row ? rowFrame(row, level.frames) : 0;
}

/** A frame number not in use yet, on the first line of frames. */
export function nextFrame(level: Level): number {
	const used = new Set(level.arr.rows.map((r) => rowFrame(r, level.frames)));
	for (let f = 1; f < FRAME_LINE; f++) if (!used.has(f)) return f;
	return FRAME_LINE - 1;
}

/** `level` with `cells` taken out (cards that left it): their frame entries go too. */
export function without(level: Level, cells: readonly string[]): Level {
	const set = new Set(cells);
	const arr = withoutCells(level.arr, set);
	const frames: TocFrames = {};
	for (const [k, v] of Object.entries(level.frames)) if (!set.has(k)) frames[k] = v;
	return { arr, frames: withFrame(arr, frames, [], 0) };
}

/**
 * "Group with this": `cells` (children of the same card as `target`) grouped with `target`. Out
 * of any frame, the two first make a new frame of their own (a row of its own, no group). In a
 * frame, they become a group there, or a sub-group of the group `target` is in.
 */
export function groupWith(level: Level, children: readonly string[], target: string, cells: readonly string[], newId: string): Level {
	const moved = cells.filter((c) => c !== target);
	if (!moved.length) return level;
	const frame = frameOf(level, target);
	const base = without(level, moved);
	if (frame === 0) {
		const out = without(base, [target]);
		const row: TocBlock[] = [target, ...moved].map((c, i) => ({ id: `${newId}-${i}`, tree: c }));
		const arr = { rows: [...out.arr.rows, row] };
		const f = nextFrame(out);
		return { arr, frames: withFrame(arr, out.frames, [target, ...moved], f) };
	}
	const placed = insertCells(base.arr, moved, target);
	const arr = groupCells(placed, [target, ...moved], children, newId);
	return { arr, frames: withFrame(arr, base.frames, [target, ...moved], frame) };
}

/**
 * `cells` put beside `target` as its siblings, in its frame. Beside a card of a group or sub-group
 * they join that group, right after the card on `side` (as a card dropped at its edge); beside an
 * ungrouped card they go next to it in the frame.
 */
export function besideOf(level: Level, target: string, cells: readonly string[], children?: readonly string[], side: Side = "bottom"): Level {
	const moved = cells.filter((c) => c !== target);
	if (!moved.length) return level;
	const block = level.arr.rows.flat().find((b) => cardsOf(b.tree).includes(target));
	if (block && (isGroup(block) || typeof block.tree !== "string")) {
		if (children) return placeAt(level, children, target, moved, side, `s-${moved[0]}`);
		return intoFrame(level, moved, frameOf(level, target), `f-${moved[0]}`);
	}
	const base = without(level, moved);
	const arr = insertCells(base.arr, moved, target);
	return { arr, frames: withFrame(arr, base.frames, moved, frameOf(base, target)) };
}

/**
 * `cells` put right beside `target` on one `side`, as the grid places a cell dropped at the edge of
 * another: inside the group or sub-group `target` is in (the group keeps its outline and gets one
 * more card), else beside it in its frame with no outline. In `target`'s frame. The other cards
 * keep their places.
 */
export function placeAt(level: Level, children: readonly string[], target: string, cells: readonly string[], side: Side, newId: string): Level {
	const moved = cells.filter((c) => c !== target);
	if (!moved.length) return level;
	const frame = frameOf(level, target);
	let arr = level.arr;
	// One after the other, each beside the one before (left and top: the first ends up nearest).
	let anchor = target;
	for (const [i, c] of moved.entries()) {
		const block = arr.rows.flat().find((b) => cardsOf(b.tree).includes(anchor));
		const grouped = !!block && (isGroup(block) || typeof block.tree !== "string");
		arr = moveIn(arr, { kind: "card", card: c }, { kind: "cell", card: anchor, side, ...(grouped ? {} : { stack: true }) }, children, `${newId}-${i}`);
		if (side === "right" || side === "bottom") anchor = c;
	}
	const frames: TocFrames = {};
	for (const [k, v] of Object.entries(level.frames)) if (!moved.includes(k)) frames[k] = v;
	return { arr, frames: withFrame(arr, frames, moved, frame) };
}

/**
 * `cells` put just outside group or sub-group `box`, on `side`, as the grid's drop line there:
 * beside a sub-group inside the group around it, or beside a whole group in its frame (not in
 * it). Taken out of where they were first (a card of that sub-group leaves it). In `box`'s frame.
 */
export function placeByBox(level: Level, children: readonly string[], box: { id: string; depth: number; frame: number }, cells: readonly string[], side: Side, newId: string): Level {
	const moved = cells.filter((c) => children.includes(c));
	if (!moved.length) return level;
	const set = new Set(moved);
	let arr = level.arr;
	// A card of the sub-group itself would be put back at its end inside it: out of it first.
	const own = box.depth > 0 ? findSub(arr, box.id) : null;
	if (own && cardsOf(own.split).some((c) => set.has(c))) {
		const rest = withoutCells(arr, set);
		if (findSub(rest, box.id)) arr = rest;
	}
	const first: TocDrop | null = box.depth > 0 ? (findSub(arr, box.id) ? { kind: "beside", sub: box.id, side } : null) : arr.rows.flat().some((b) => b.id === box.id) ? { kind: "block", block: box.id, side } : null;
	if (!first) return level;
	const kids = [...children.filter((c) => !set.has(c)), ...moved];
	// The cards that were taken out above go back in through moveIn (it adds them where dropped).
	for (const c of moved) if (!cardsOf({ dir: "row", items: arr.rows.flat().map((b) => b.tree) }).includes(c)) arr = { rows: [...arr.rows, [{ id: `${newId}-t-${c}`, tree: c }]] };
	let prev: string | null = null;
	for (const [i, c] of moved.entries()) {
		const drop: TocDrop = prev === null ? first : { kind: "cell", card: prev, side: side === "left" || side === "right" ? side : "bottom" };
		arr = moveIn(arr, { kind: "card", card: c }, drop, kids, `${newId}-${i}`);
		if (side === "right" || side === "bottom" || prev === null) prev = c;
	}
	const frames: TocFrames = {};
	for (const [k, v] of Object.entries(level.frames)) if (!set.has(k)) frames[k] = v;
	return { arr, frames: withFrame(arr, frames, moved, box.frame) };
}

/**
 * `cells` put in frame `frame` on a row of their own, in no group (a new card of a frame: the
 * frame's cards keep their places and groups, and the new one can go anywhere in the frame).
 */
export function intoFrame(level: Level, cells: readonly string[], frame: number, newId: string): Level {
	if (!cells.length) return level;
	const base = without(level, cells);
	const arr = { rows: [...base.arr.rows, cells.map((c, i) => ({ id: `${newId}-${i}`, tree: c }))] };
	return { arr, frames: withFrame(arr, base.frames, cells, frame) };
}

/** A box drawn on the paper: a frame, a group or a sub-group, with its cards. */
export interface PaperBox {
	id: string;
	kind: "frame" | "group";
	/** The card whose children it holds. */
	parent: string;
	frame: number;
	/** Groups: 0 = a group, 1 = its sub-groups… (the grid's outline presets per depth). */
	depth: number;
	style: TocGroupStyle;
	/** Every card in it (sub-groups' too). */
	cards: string[];
	/** Collapsed (the paper shows it small, its cards hidden). */
	folded?: boolean;
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface Rect {
	x: number;
	y: number;
	w: number;
	h: number;
	/** Board units per unit of the card's content (1 when absent): smaller cards, thinner margins. */
	s?: number;
}

/** Margins around cards in a group, and the frame's band on top (px of a card at scale 1). */
export const GROUP_PAD = 14;
export const FRAME_PAD = 24;
export const FRAME_HEAD = 30;

function union(a: Rect | null, b: Rect | null): Rect | null {
	if (!a) return b;
	if (!b) return a;
	const x = Math.min(a.x, b.x);
	const y = Math.min(a.y, b.y);
	return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y, s: Math.min(a.s ?? 1, b.s ?? 1) };
}

const grow = (r: Rect, by: number, top = by): Rect => ({ x: r.x - by, y: r.y - top, w: r.w + 2 * by, h: r.h + by + top, ...(r.s !== undefined ? { s: r.s } : {}) });

/**
 * The boxes of one card's frames and groups, around where their cards are now (outermost
 * first: frames, then groups, then sub-groups). Cards not on the paper are left out; a box
 * with none of its cards there is not drawn.
 */
export function boxesOf(parent: string, level: Level, rect: (id: string) => Rect | null, extra?: (id: string) => { w: number; h: number } | undefined): PaperBox[] {
	// Made bigger by hand (wider, taller): that much more room on its right and below, at its cards' scale.
	const more = (id: string, r: Rect): Rect => {
		const e = extra?.(id);
		if (!e) return r;
		const k = r.s ?? 1;
		return { ...r, w: r.w + Math.max(0, e.w) * k, h: r.h + Math.max(0, e.h) * k };
	};
	const frames: PaperBox[] = [];
	const groups: PaperBox[] = [];
	const byFrame = new Map<number, { r: Rect | null; cards: string[] }>();
	const tree = (t: TocTree, frame: number, depth: number): Rect | null => {
		if (typeof t === "string") return rect(t);
		let r: Rect | null = null;
		const inner = t.group ? depth + 1 : depth;
		for (const item of t.items) r = union(r, tree(item, frame, inner));
		if (!t.group || !r) return r;
		const out = more(t.group.id, grow(r, GROUP_PAD * (r.s ?? 1)));
		groups.push({ id: t.group.id, kind: "group", parent, frame, depth, style: t.group, cards: cardsOf(t), ...out });
		return out;
	};
	for (const row of level.arr.rows) {
		const frame = rowFrame(row, level.frames);
		for (const b of row) {
			let r = tree(b.tree, frame, isGroup(b) ? 1 : 0);
			if (r && isGroup(b) && !b.stack) {
				r = more(b.id, grow(r, GROUP_PAD * (r.s ?? 1)));
				groups.push({ id: b.id, kind: "group", parent, frame, depth: 0, style: b, cards: cardsOf(b.tree), ...r });
			}
			if (!frame) continue;
			const at = byFrame.get(frame) ?? { r: null, cards: [] };
			at.r = union(at.r, r);
			at.cards.push(...cardsOf(b.tree));
			byFrame.set(frame, at);
		}
	}
	for (const [frame, { r, cards }] of [...byFrame].sort((a, b) => a[0] - b[0])) {
		if (!r) continue;
		const s = r.s ?? 1;
		const id = `${parent}#${frame}`;
		frames.push({ id, kind: "frame", parent, frame, depth: 0, style: {}, cards, ...more(id, grow(r, FRAME_PAD * s, (FRAME_PAD + FRAME_HEAD) * s)) });
	}
	// Deeper groups were found first: outermost first, so inner outlines are drawn over outer ones.
	groups.sort((a, b) => a.depth - b.depth);
	return [...frames, ...groups];
}

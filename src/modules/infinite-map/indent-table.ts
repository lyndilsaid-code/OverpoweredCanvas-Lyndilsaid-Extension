/**
 * The indented table (29 Dec), pure and unit-tested: the infinite map's cards as a table. A card's
 * children are cells to its right, made small enough that together they are as tall as its own
 * cell, and so on for ever; the map's zoom has no limit, so nothing is too small to reach. As in
 * layout.ts every card has units of its own, and only the way from a card to its child is kept.
 *
 * As grids: a card's children are one cell to its right, a grid with the card's name as title,
 * arranged as the Grid mode has them; the grids of those children are stacked in the next column.
 *
 * Both (30 Dec): the same grid, then a bar and, in the same cell, the cards that have children once
 * more, one under the other; each has its children's cell right beside it, as tall as its own place.
 *
 * Downward (30 Dec): the same table turned, children under their mother and as wide together as she
 * is. It is laid out by the same steps with width and height swapped, then turned back (`turned`);
 * only what is upright either way is told apart: a title is always above its cards.
 */
import type { ModelSplit } from "../space-3d/model";
import { WORLD, type Box, type MapItem, type Placed } from "./layout";

export interface TableOptions {
	/** Children to the right of their mother, as tall together as she is; or under her, as wide together. */
	flow: "right" | "down";
	/** Children made small to fit their mother's height, or every card at its real size (the mother's cell grows). */
	size: "fit" | "real";
	/** The card inside its cell, or the card is the cell. */
	look: "inside" | "cell";
	/** A card's children as rows of the table, as one titled grid, or as that grid and a list of those with children. */
	kids: "rows" | "grid" | "both";
	/** Rows: the mother's name above her children, to know whose they are once she is out of view (grids always have it). */
	names: boolean;
	/** Rows: a sign on each mother's children that shows only them as a grid for a while, and back. */
	signs: boolean;
	/** Every column as wide as its widest cell in the whole table, or only among sisters. */
	align: boolean;
	/** What colors the cells: a color for each mother's children, each card's own, one a level, none. */
	paint: "mother" | "card" | "level" | "none";
	/** Colors given in turn. */
	palette: TablePalette;
	/** The cells' background in that color (the outlines always have it; so do cells that are the card itself). */
	tint: boolean;
	/** How strong a cell's color is (%). */
	strength: number;
	/** Cells as small as their cards allow, as in the grid, instead of filling their mother's height. */
	compact: boolean;
	/** Lines (px at a card's 100%). */
	line: number;
	/** Line color ("" = the theme's). */
	lineColor: string;
	/** Room round a card in its cell. */
	pad: number;
	/** The outline round one mother's children, the limit between hers and another's (px at a card's 100%). */
	family: number;
	/** Empty room between the children of one mother and the next's (px at a card's 100%). */
	gap: number;
	/** Cell lines are always thicker than the borders of the cards in them, and a family's outline than both. */
	over: boolean;
	/** The outline of a group that has no thickness of its own (its sub-groups' are thinner). */
	group: number;
}

export const TABLE_PALETTES = {
	soft: ["#7aa2f7", "#e0af68", "#9ece6a", "#f7768e", "#bb9af7", "#73daca"],
	bright: ["#2f80ed", "#f2994a", "#27ae60", "#eb5757", "#9b51e0", "#00b8d9"],
	earth: ["#a47148", "#6b8f71", "#c9a227", "#8d6a9f", "#b5533c", "#4f7c8a"],
	gray: ["#8a8f98", "#b4b8bf", "#6b7079", "#a0a5ad"],
} as const;
export type TablePalette = keyof typeof TABLE_PALETTES;

export const TABLE_DEFAULTS: TableOptions = { flow: "right", size: "fit", look: "inside", kids: "rows", names: true, signs: true, align: false, paint: "mother", palette: "soft", tint: false, strength: 22, compact: false, line: 2, lineColor: "", pad: 12, family: 6, gap: 28, over: true, group: 4 };
export const TABLE_LIMITS = { strength: [0, 100], line: [0, 10], pad: [0, 60], family: [0, 24], gap: [0, 90], group: [1, 12] } as const;

/** Options as kept in the settings, or anything else: always whole and in their limits. */
export function readTableOptions(raw: unknown): TableOptions {
	const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const d = TABLE_DEFAULTS;
	const one = <V extends string>(v: unknown, of: readonly V[], or: V): V => ((of as readonly unknown[]).includes(v) ? (v as V) : or);
	const num = (v: unknown, [min, max]: readonly [number, number], or: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : or);
	return {
		flow: one(r.flow, ["right", "down"], d.flow),
		size: one(r.size, ["fit", "real"], d.size),
		look: one(r.look, ["inside", "cell"], d.look),
		kids: one(r.kids, ["rows", "grid", "both"], d.kids),
		names: typeof r.names === "boolean" ? r.names : d.names,
		signs: typeof r.signs === "boolean" ? r.signs : d.signs,
		align: typeof r.align === "boolean" ? r.align : d.align,
		paint: one(r.paint, ["mother", "card", "level", "none"], d.paint),
		palette: one(r.palette, Object.keys(TABLE_PALETTES) as TablePalette[], d.palette),
		tint: typeof r.tint === "boolean" ? r.tint : d.tint,
		strength: num(r.strength, TABLE_LIMITS.strength, d.strength),
		compact: typeof r.compact === "boolean" ? r.compact : d.compact,
		line: num(r.line, TABLE_LIMITS.line, d.line),
		lineColor: typeof r.lineColor === "string" && /^#[0-9a-f]{6}$/i.test(r.lineColor) ? r.lineColor : "",
		pad: num(r.pad, TABLE_LIMITS.pad, d.pad),
		family: num(r.family, TABLE_LIMITS.family, d.family),
		// Options kept before 0.197.0 (no `tint` yet) had the old, smaller room between families written in them.
		gap: r.tint === undefined && r.gap === 14 ? d.gap : num(r.gap, TABLE_LIMITS.gap, d.gap),
		over: typeof r.over === "boolean" ? r.over : d.over,
		group: num(r.group, TABLE_LIMITS.group, d.group),
	};
}

/** The options as drawn round cards whose thickest border is `border` (29 Dec: thick cards hid the cells' lines). */
export function withBorders(o: TableOptions, border: number): TableOptions {
	if (!o.over || o.look === "cell" || !(border > 0)) return o;
	const line = Math.max(o.line, Math.min(24, border * 1.35));
	const family = Math.max(o.family, line * 1.7);
	return { ...o, line, family, pad: o.compact ? line * 0.5 + 3 : Math.max(o.pad, line * 0.5 + 4), gap: Math.max(o.gap, o.gap && family) };
}

export interface Rect {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** A card's cell, in the card's own units. */
export interface TableCell extends Rect {
	/** How deep its card is (a root is 0), and which mother of that column it belongs to (in order). */
	depth: number;
	mother: number;
}

export interface TableGroup extends Rect {
	/** 0 a group, 1 a sub-group in it, and so on. */
	depth: number;
	of: NonNullable<ModelSplit["group"]>;
}

/** The frame round a card's children, in the children's units moved to the card's (see `f`). */
export interface TableFrame extends Rect {
	/** Its children's size against the card's. */
	f: number;
	/** Height of the title (0: no title), in the card's units. */
	title: number;
	/** From where to where the limits before and after this family are drawn, in the card's units (down the page; across it in a table that goes down). */
	span: { from: number; to: number };
	/** The Grid mode's groups and sub-groups, in the card's units, outermost first. */
	groups: TableGroup[];
	/** The second part of the cell: the bar before it, and the cards with children shown again, in the card's units. */
	strip?: { bar: Rect; slots: TableSlot[] };
	/** In a table of rows: this family is shown as a grid for now. */
	grid?: true;
}

/** Where a card with children is shown a second time: its place, and the card in it (`f` as big as its mother). */
export interface TableSlot extends Rect {
	id: string;
	at: { x: number; y: number; f: number };
}

export interface TableLayout {
	placed: Map<string, Placed>;
	cells: Map<string, TableCell>;
	/** By the card whose children it holds. */
	frames: Map<string, TableFrame>;
}

/** Height of a title's words, in its cards' units. */
export const TITLE = 46;
/** A title with the family's outline over its top edge, which must not cover the words. */
export const titleRoom = (o: TableOptions): number => TITLE + o.family * 1.2;
/** Room between a grid group's outline and its cells. */
const GROUP_PAD = 10;
/** Width of the bar between a cell's grid and its list. */
export const barRoom = (o: TableOptions): number => 8 + o.family * 1.2;
/** A card shown again is never bigger than this against itself in the grid. */
const AGAIN = 0.75;
/** Room between two trees. */
const TREE_GAP = 80;

type Leaf = { id: string; w: number; h: number };
interface Knot {
	dir: "row" | "col";
	items: (Leaf | Knot)[];
	w: number;
	h: number;
	group?: NonNullable<ModelSplit["group"]>;
}
const isLeaf = (n: Leaf | Knot): n is Leaf => "id" in n;

/** The Grid mode's arrangement with only these cards, each once, those it does not have in rows of their own at the end. */
function knots(split: ModelSplit | null, kids: readonly string[], leaf: (id: string) => Leaf): Knot {
	const left = new Set(kids);
	const take = (id: string): Leaf | null => (left.delete(id) ? leaf(id) : null);
	const walk = (s: ModelSplit): Leaf | Knot | null => {
		const items: (Leaf | Knot)[] = [];
		// A group named after a card: the card itself comes first (what is under it has a grid of its own).
		const name = s.group?.name ? take(s.group.name) : null;
		if (name) items.push(name);
		for (const i of s.items) {
			const n = typeof i === "string" ? take(i) : walk(i);
			if (n) items.push(n);
		}
		if (!items.length) return null;
		if (items.length === 1 && (!s.group || name)) return items[0]!;
		return sized({ dir: s.dir, items, w: 0, h: 0, ...(s.group ? { group: s.group } : {}) });
	};
	const top = split ? walk(split) : null;
	const items: (Leaf | Knot)[] = top ? (isLeaf(top) || top.group || top.dir === "row" ? [top] : top.items) : [];
	const rest = [...left].map(leaf);
	for (let i = 0; i < rest.length; i += 3) items.push(sized({ dir: "row", items: rest.slice(i, i + 3), w: 0, h: 0 }));
	return sized({ dir: "col", items, w: 0, h: 0 });
}

function sized(k: Knot): Knot {
	const ws = k.items.map((i) => i.w);
	const hs = k.items.map((i) => i.h);
	const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
	const o = k.group ? GROUP_PAD * 2 : 0;
	k.w = (k.dir === "row" ? sum(ws) : Math.max(0, ...ws)) + o;
	k.h = (k.dir === "col" ? sum(hs) : Math.max(0, ...hs)) + o;
	return k;
}

/** An arrangement with its rows as columns: the table that goes down is laid out on its side. */
function onSide(k: Knot): Knot {
	return { ...k, dir: k.dir === "row" ? "col" : "row", w: k.h, h: k.w, items: k.items.map((i) => (isLeaf(i) ? { id: i.id, w: i.h, h: i.w } : onSide(i))) };
}

/** The cards of an arrangement in reading order, and which run of them each group holds. */
function runs(k: Knot): { ids: string[]; groups: { from: number; to: number; depth: number; of: TableGroup["of"] }[] } {
	const ids: string[] = [];
	const groups: { from: number; to: number; depth: number; of: TableGroup["of"] }[] = [];
	const walk = (n: Leaf | Knot, depth: number) => {
		if (isLeaf(n)) return void ids.push(n.id);
		const g = n.group ? { from: ids.length, to: 0, depth, of: n.group } : null;
		if (g) groups.push(g);
		for (const i of n.items) walk(i, depth + (g ? 1 : 0));
		if (g) g.to = ids.length;
	};
	walk(k, 0);
	return { ids, groups };
}

/** Gives every cell its place in `box`: cells share what room is left over, so there are no holes. */
function spread(n: Leaf | Knot, box: Rect, cell: (id: string, r: Rect) => void, group: (k: Knot, r: Rect, depth: number) => void, depth = 0): void {
	if (isLeaf(n)) return cell(n.id, box);
	const o = n.group ? GROUP_PAD : 0;
	if (n.group) group(n, { x: box.x + o / 2, y: box.y + o / 2, w: box.w - o, h: box.h - o }, depth);
	const inner = { x: box.x + o, y: box.y + o, w: box.w - 2 * o, h: box.h - 2 * o };
	const row = n.dir === "row";
	const total = n.items.reduce((a, i) => a + (row ? i.w : i.h), 0) || 1;
	let at = row ? inner.x : inner.y;
	for (const i of n.items) {
		const len = ((row ? i.w : i.h) / total) * (row ? inner.w : inner.h);
		spread(i, row ? { x: at, y: inner.y, w: len, h: inner.h } : { x: inner.x, y: at, w: inner.w, h: len }, cell, group, depth + (n.group ? 1 : 0));
		at += len;
	}
}

/**
 * `grid`: how the Grid mode arranges a card's children (null: rows of three). `asGrids`: in a table of
 * rows, the mothers whose children are a grid for now; what is under those children stays in the
 * rows it had, to the right of the grid.
 */
export function layoutTable(items: ReadonlyMap<string, MapItem>, roots: readonly string[], o: TableOptions, grid: (id: string, kids: readonly string[]) => ModelSplit | null = () => null, asGrids: ReadonlySet<string> = new Set()): TableLayout {
	if (o.flow !== "down") return layoutAlong(items, roots, o, grid, false, asGrids);
	const side = new Map([...items].map(([id, it]): [string, MapItem] => [id, { ...it, w: it.h, h: it.w }]));
	return turned(layoutAlong(side, roots, o, grid, true, asGrids));
}

/** A table laid out on its side, set upright. */
function turned(l: TableLayout): TableLayout {
	const rect = <R extends Rect>(r: R): R => ({ ...r, x: r.y, y: r.x, w: r.h, h: r.w });
	for (const p of l.placed.values()) {
		[p.x, p.y, p.w, p.h] = [p.y, p.x, p.h, p.w];
		p.sub = { minX: p.sub.minY, minY: p.sub.minX, maxX: p.sub.maxY, maxY: p.sub.maxX };
		p.dir = "down";
	}
	for (const [id, c] of l.cells) l.cells.set(id, rect(c));
	for (const [id, f] of l.frames)
		l.frames.set(id, {
			...rect(f),
			groups: f.groups.map(rect),
			...(f.strip ? { strip: { bar: rect(f.strip.bar), slots: f.strip.slots.map((s) => ({ ...rect(s), at: { x: s.at.y, y: s.at.x, f: s.at.f } })) } } : {}),
		});
	return l;
}

/**
 * Columns from left to right: x goes from a mother to her children, y from a card to its sister.
 * `down`: on its side (every width a height), so titles are before the cards instead of over them.
 */
function layoutAlong(items: ReadonlyMap<string, MapItem>, roots: readonly string[], o: TableOptions, grid: (id: string, kids: readonly string[]) => ModelSplit | null, down: boolean, asGrids: ReadonlySet<string>): TableLayout {
	const placed = new Map<string, Placed>();
	const cells = new Map<string, TableCell>();
	const frames = new Map<string, TableFrame>();
	// Always room for the outlines beside the words: the family's, then one for each group round the card.
	const pad = (o.look === "cell" ? 2 : o.compact ? Math.min(o.pad, o.line * 0.5 + 3) : o.pad) + o.family;
	const TITLED = titleRoom(o);
	const step = o.group + 3;
	const extra = new Map<string, number>();
	const padOf = (id: string) => pad + (extra.get(id) ?? 0);
	// Each card once, a tree even if the board has a loop.
	const kidsOf = new Map<string, string[]>();
	const seen = new Set<string>(roots);
	const order: string[] = [];
	const stack = [...roots].reverse();
	while (stack.length) {
		const id = stack.pop()!;
		const it = items.get(id);
		if (!it) continue;
		order.push(id);
		const kids = it.kids.filter((k) => items.has(k) && !seen.has(k));
		for (const k of kids) seen.add(k);
		kidsOf.set(id, kids);
		stack.push(...[...kids].reverse());
	}
	const kidsIn = (id: string) => kidsOf.get(id) ?? [];
	const nw = (id: string) => items.get(id)!.w + 2 * padOf(id);
	const nh = (id: string) => items.get(id)!.h + 2 * padOf(id);
	const leaf = (id: string): Leaf => (down ? { id, w: nh(id), h: nw(id) } : { id, w: nw(id), h: nh(id) });
	const asGrid = o.kids !== "rows";
	const both = o.kids === "both";
	const BAR = barRoom(o);
	/** What is above and between families in rows, in the children's units: the name and the empty room. */
	const heading = o.names ? TITLED : 0;
	const name = down ? 0 : heading;
	/** The same for a grid's title: over its cells, or (on its side) before them. */
	const over = down ? 0 : TITLED;
	const before = TITLED - over;
	const trees = new Map<string, Knot>();
	const rowGroups = new Map<string, ReturnType<typeof runs>["groups"]>();
	for (const id of order) {
		const kids = kidsIn(id);
		if (!kids.length) continue;
		const split = grid(id, kids);
		if (asGrid) {
			const k = knots(split, kids, leaf);
			trees.set(id, down ? onSide(k) : k);
		}
		else if (split) {
			// Rows: a group's cards stand together, as they do in the grid.
			const r = runs(knots(split, kids, leaf));
			if (r.groups.length) {
				kidsOf.set(id, r.ids);
				rowGroups.set(id, r.groups);
				for (const g of r.groups) for (const k of r.ids.slice(g.from, g.to)) extra.set(k, Math.max(extra.get(k) ?? 0, (g.depth + 1) * step));
			}
		}
		if (!asGrid && asGrids.has(id)) {
			const k = knots(split, kids, leaf);
			trees.set(id, down ? onSide(k) : k);
		}
	}
	const gridH = (id: string) => trees.get(id)!.h + over;

	// Real sizes: how tall a cell (a grid) must be for all that is to its right.
	const need = new Map<string, number>();
	if (o.size === "real")
		for (const id of [...order].reverse()) {
			const kids = kidsIn(id);
			const under = kids.reduce((a, k) => a + (both && kidsIn(k).length ? Math.max(nh(k), need.get(k)!) : need.get(k)!), 0);
			if (!asGrid) need.set(id, Math.max(nh(id), kids.length ? under + o.gap + name : 0));
			else need.set(id, kids.length ? Math.max(gridH(id), under + (both ? over : 0)) + o.gap : 0);
		}

	const put = (id: string, parent: string, x: number, y: number, f: number, cell: TableCell) => {
		const it = items.get(id)!;
		placed.set(id, { parent, x, y, f, sub: { minX: cell.x, minY: cell.y, maxX: cell.x + cell.w, maxY: cell.y + cell.h }, w: it.w, h: it.h, dir: "right", kids: kidsIn(id) });
		cells.set(id, cell);
	};
	/** Puts card `id` in cell `r` (its mother's units), `f` as big as her: at the left, in the middle of its height. */
	const putIn = (id: string, parent: string, r: Rect, f: number, depth: number, mother: number) => {
		const it = items.get(id)!;
		const w = r.w / f;
		const h = r.h / f;
		const left = padOf(id);
		const top = Math.max(0, (h - it.h) / 2);
		put(id, parent, r.x + left * f, r.y + top * f, f, { x: -left, y: -top, w, h, depth, mother });
	};
	const mothers: number[] = [];
	const motherAt = (depth: number) => (mothers[depth] = (mothers[depth] ?? -1) + 1);

	/** Rows, the sizes first (they do not depend on the columns' widths): each cell's height and size. */
	const heights = new Map<string, { f: number; h: number; abs: number; depth: number }>();
	const measure = (root: string, H: number) => {
		heights.set(root, { f: 1, h: H, abs: 1, depth: 0 });
		const todo = [root];
		while (todo.length) {
			const id = todo.pop()!;
			const me = heights.get(id)!;
			const kids = kidsIn(id);
			if (!kids.length) continue;
			const tall = (k: string) => need.get(k) ?? nh(k);
			const sum = kids.reduce((a, k) => a + tall(k), 0);
			// A little empty room above and below them: where one mother's children end is seen at once.
			const f = o.size === "real" ? 1 : Math.min(1, me.h / (sum + o.gap + name));
			for (const k of kids) {
				const share = (tall(k) * (me.h - (o.gap + name) * f)) / (sum * f);
				heights.set(k, { f, h: o.compact ? Math.min(share, tall(k)) : share, abs: me.abs * f, depth: me.depth + 1 });
				todo.push(k);
			}
		}
	};

	/** The cards with children under `id`: each one's share of `room` (its children's cell is as tall), and their size `g`. */
	const share = (id: string, room: number, f: number): { g: number; w: number; list: { id: string; h: number; c: number }[] } => {
		const under = kidsIn(id).filter((k) => kidsIn(k).length);
		const tall = (k: string) => (o.size === "real" ? Math.max(both ? nh(k) : 0, need.get(k)!) : gridH(k) + o.gap);
		const sum = under.reduce((a, k) => a + tall(k), 0);
		// In this card's units: no grid's cards bigger than their mother is here.
		const g = o.size === "real" ? f : Math.min(f, room / (sum || 1));
		const list = under.map((k) => {
			const h = o.compact ? tall(k) * g : (tall(k) / sum) * room;
			return { id: k, h, c: o.size === "real" ? f : Math.min(f * AGAIN, h / nh(k)) };
		});
		return { g, w: both ? Math.max(0, ...list.map((s) => s.c * nw(s.id))) : 0, list };
	};
	/** A grid's cell: its height is given, its width is what its grid (and its list) take. */
	const cellOf = (id: string, h: number, f: number) => {
		const s = share(id, both ? h - over * f : h, f);
		return { s, w: (trees.get(id)!.w + before) * f + (both && s.list.length ? BAR * f + s.w : 0) };
	};

	let y0 = 0;
	for (const root of roots) {
		if (!items.has(root)) continue;
		const mine: string[] = [];
		const walk = [root];
		while (walk.length) {
			const id = walk.pop()!;
			mine.push(id);
			walk.push(...[...kidsIn(id)].reverse());
		}
		const H = o.size === "real" ? Math.max(nh(root), need.get(root) ?? 0) : nh(root);
		putIn(root, WORLD, { x: 0, y: y0, w: nw(root), h: H }, 1, 0, asGrid ? 0 : motherAt(0));
		if (!asGrid) {
			measure(root, H);
			const cols: number[] = [];
			/** On its side: the room for the names of each column, the same where they are lined up. */
			const heads: number[] = [];
			if (o.align)
				for (const id of mine) {
					const m = heights.get(id)!;
					cols[m.depth] = Math.max(cols[m.depth] ?? 0, m.abs * nw(id));
					if (down) heads[m.depth] = Math.max(heads[m.depth] ?? 0, m.abs * heading);
				}
			/** Under a card of a grid: the row it would have, now at the grid's end (in its units), and how much smaller it is than its card. */
			const rows = new Map<string, { r: Rect; q: number }>();
			for (const id of mine) {
				const kids = kidsIn(id);
				if (!kids.length) continue;
				const own = rows.get(id);
				const c = own?.r ?? cells.get(id)!;
				const q = own?.q ?? 1;
				const me = { depth: heights.get(id)!.depth, abs: heights.get(id)!.abs / q };
				const f = heights.get(kids[0]!)!.f * q;
				const head = down ? heading * f : 0;
				const x = c.x + c.w + (o.align && down ? heads[me.depth + 1]! / me.abs : head);
				const w = o.align ? cols[me.depth + 1]! / me.abs : f * Math.max(...kids.map(nw));
				const n = motherAt(me.depth + 1);
				// Compact cells may leave room: they stand in the middle of their mother's height, as her card does.
				const all = (kids.reduce((a, k) => a + heights.get(k)!.h, 0) + name + o.gap) * f;
				const top = c.y + (o.gap * f) / 2 + Math.max(0, (c.h - all) / 2);
				let y = top + name * f;
				const tree = trees.get(id);
				if (tree) {
					// As a grid: as big as her height allows, and the title it always has.
					const room = c.h - o.gap * f;
					const g = o.size === "real" ? 1 : Math.min(1, room / (tree.h + over));
					const h = o.compact ? Math.min(room, (tree.h + over) * g) : room;
					const box = { x: c.x + c.w, y: c.y + (c.h - h) / 2, w: (tree.w + before) * g, h };
					const frame: TableFrame = { ...box, f: g, title: TITLED * g, groups: [], span: { from: c.y, to: c.y + c.h }, grid: true };
					frames.set(id, frame);
					spread(
						tree,
						{ x: box.x + before * g, y: box.y + over * g, w: box.w - before * g, h: box.h - over * g },
						(k, r) => putIn(k, id, r, g, me.depth + 1, n),
						(k, r, d) => frame.groups.push({ ...r, depth: d, of: k.group! }),
					);
					for (const k of kids) {
						const p = placed.get(k)!;
						const tall = heights.get(k)!.h * f;
						rows.set(k, { r: { x: (box.x + box.w - p.x) / g, y: (y - p.y) / g, w: 0, h: tall / g }, q: f / g });
						y += tall;
					}
					continue;
				}
				const at: number[] = [];
				for (const k of kids) {
					at.push(y);
					const h = heights.get(k)!.h * f;
					putIn(k, id, { x, y, w, h }, f, me.depth + 1, n);
					y += h;
				}
				at.push(y);
				// Each outline a little inside the one round it, so both are seen.
				const groups = (rowGroups.get(id) ?? []).map((g): TableGroup => {
					const i = (o.family * 1.3 + 1 + g.depth * step) * f;
					return { x: x + i, y: at[g.from]! + i, w: w - 2 * i, h: at[g.to]! - at[g.from]! - 2 * i, depth: g.depth, of: g.of };
				});
				frames.set(id, { x: x - head, y: top, w: w + head, h: y - top, f, title: heading * f, groups, span: { from: c.y, to: c.y + c.h } });
			}
		} else if (kidsIn(root).length) {
			const c = cells.get(root)!;
			// The grids of a column wait in `next`, each with its box in its own card's units.
			const next: { id: string; box: Rect; f: number; depth: number }[] = [];
			const f0 = o.size === "real" ? 1 : Math.min(1, c.h / (gridH(root) + o.gap));
			// Condensed: only as tall as its grid, unless the list beside it needs more.
			const h0 = o.compact ? Math.min(c.h - o.gap * f0, (both && o.size === "real" ? need.get(root)! - o.gap : gridH(root)) * f0) : c.h - o.gap * f0;
			next.push({ id: root, box: { x: c.x + c.w, y: c.y + (o.gap * f0) / 2, w: cellOf(root, h0, f0).w, h: h0 }, f: f0, depth: 1 });
			while (next.length) {
				const { id, box, f, depth } = next.shift()!;
				const n = motherAt(depth);
				const title = TITLED * f;
				const frame: TableFrame = { ...box, f, title, groups: [], span: { from: box.y - (o.gap * f) / 2, to: box.y + box.h + (o.gap * f) / 2 } };
				frames.set(id, frame);
				const { s } = cellOf(id, box.h, f);
				const side = both && s.list.length ? s.w + BAR * f : 0;
				spread(
					trees.get(id)!,
					{ x: box.x + before * f, y: box.y + over * f, w: box.w - side - before * f, h: box.h - over * f },
					(k, r) => putIn(k, id, r, f, depth, n),
					(k, r, d) => frame.groups.push({ ...r, depth: d, of: k.group! }),
				);
				if (!s.list.length) continue;
				const inner = s.list.map((k) => ({ ...k, h: k.h - o.gap * s.g }));
				const w = Math.max(...inner.map((k) => cellOf(k.id, k.h, s.g).w));
				const top = box.y + (both ? over * f : 0);
				const x = box.x + box.w - s.w;
				if (both) frame.strip = { bar: { x: x - BAR * f, y: top, w: BAR * f, h: box.h - over * f }, slots: [] };
				let y = top;
				for (const [i, k] of s.list.entries()) {
					const p = placed.get(k.id)!;
					if (frame.strip) {
						const it = items.get(k.id)!;
						frame.strip.slots.push({ id: k.id, x, y, w: s.w, h: k.h, at: { x: x + padOf(k.id) * k.c, y: y + (k.h - it.h * k.c) / 2, f: k.c } });
					}
					next.push({ id: k.id, box: { x: (box.x + box.w - p.x) / p.f, y: (y + (o.gap * s.g) / 2 - p.y) / p.f, w: w / p.f, h: inner[i]!.h / p.f }, f: s.g / p.f, depth: depth + 1 });
					y += k.h;
				}
			}
		}
		// What each branch covers, from the last cards up.
		for (const id of [...mine].reverse()) {
			const p = placed.get(id)!;
			const fr = frames.get(id);
			if (fr) join(p.sub, fr.x, fr.y, fr.x + fr.w, fr.y + fr.h);
			const up = p.parent === WORLD ? null : placed.get(p.parent);
			if (up) join(up.sub, p.x + p.f * p.sub.minX, p.y + p.f * p.sub.minY, p.x + p.f * p.sub.maxX, p.y + p.f * p.sub.maxY);
		}
		y0 += H + TREE_GAP;
	}
	return { placed, cells, frames };
}

function join(b: Box, x1: number, y1: number, x2: number, y2: number): void {
	b.minX = Math.min(b.minX, x1);
	b.minY = Math.min(b.minY, y1);
	b.maxX = Math.max(b.maxX, x2);
	b.maxY = Math.max(b.maxY, y2);
}

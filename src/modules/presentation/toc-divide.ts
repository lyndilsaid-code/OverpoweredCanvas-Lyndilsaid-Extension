/**
 * Double lines (29 Dec): they divide a grid into panels, across or down, from border to border (or to
 * another double line). They mean nothing in the hierarchy. A double line is a separator cell with its
 * own prefix; it has no look of its own: it is drawn with the grid's lines (thickness, style, color).
 *
 * Drawing one re-arranges the grid only as far as needed: cells keep their groups and their order on
 * each side. Pure: the places of the cells come from the caller.
 */
import type { TocBlock, TocSplit, TocTree } from "../../data/schema";
import { cardsOf, DOUBLE_PREFIX, isDouble, styleOf, withoutLoose } from "./toc-layout";

export interface Box {
	l: number;
	t: number;
	r: number;
	b: number;
}
/** "col": the line runs down the grid; "row": across it. */
export type LineDir = "row" | "col";

const join = (dir: "row" | "col", items: TocTree[]): TocTree | null => {
	const flat = withoutLoose(items.flatMap((i) => (typeof i !== "string" && i.dir === dir && !i.group ? i.items : [i])), isDouble);
	return flat.length > 1 ? { dir, items: flat } : (flat[0] ?? null);
};

const blockTree = (b: TocBlock): TocTree => {
	if (b.stack && typeof b.tree !== "string") return b.tree;
	if (typeof b.tree === "string") return b.card ? { dir: "col", items: [b.tree], group: { ...styleOf(b), id: b.id } } : b.tree;
	return { ...b.tree, group: { ...styleOf(b), id: b.id } };
};

const treeBlock = (tree: TocTree, newId: () => string): TocBlock => {
	if (typeof tree === "string") return { id: `b-${tree}`, tree };
	if (!tree.group) return { id: newId(), tree, stack: true };
	const { id, ...style } = tree.group;
	const only = tree.items.length === 1 ? tree.items[0]! : null;
	return { id, tree: typeof only === "string" ? only : { dir: tree.dir, items: tree.items }, ...style };
};

const toTree = (rows: readonly TocBlock[][]): TocSplit => ({ dir: "col", items: rows.map((row) => (row.length === 1 ? blockTree(row[0]!) : ({ dir: "row", items: row.map(blockTree) } as TocTree))) });

const toRows = (tree: TocTree, newId: () => string): TocBlock[][] => {
	const rows = typeof tree !== "string" && tree.dir === "col" && !tree.group ? tree.items : [tree];
	return rows.map((r) => (typeof r !== "string" && r.dir === "row" && !r.group ? r.items : [r]).map((b) => treeBlock(b, newId)));
};

interface Cut {
	/** Along what the line cuts: x for a line down, y for one across. */
	from(tree: TocTree): number;
	to(tree: TocTree): number;
	dir: LineDir;
	newLine(): string;
	/** Where the line goes: its place along the cut, in the tree it runs through. */
	mark(at: number, through: TocTree): void;
}

const middle = (c: Cut, t: TocTree) => (c.from(t) + c.to(t)) / 2;
const splittable = (t: TocTree): t is TocSplit => typeof t !== "string" && !t.group;

/** What is before and after `at` in a tree; groups and cells stay whole. */
function part(tree: TocTree, at: number, c: Cut): [TocTree | null, TocTree | null] {
	if (!splittable(tree)) return middle(c, tree) < at ? [tree, null] : [null, tree];
	const along = c.dir === "col" ? "row" : "col";
	const a: TocTree[] = [];
	const b: TocTree[] = [];
	for (const item of tree.items) {
		if (tree.dir !== along && isDouble(item)) {
			// A double line that crosses the new one goes on at both sides of it.
			a.push(item);
			b.push(c.newLine());
			continue;
		}
		const [x, y] = part(item, at, c);
		if (x !== null) a.push(x);
		if (y !== null) b.push(y);
	}
	return [join(tree.dir, a), join(tree.dir, b)];
}

/** `tree` with a new line at `at`; null when it would have nothing on one side. */
function cutAt(tree: TocTree, at: number, c: Cut): TocTree | null {
	const along = c.dir === "col" ? "row" : "col";
	if (splittable(tree) && tree.dir === along) {
		// Between two of its parts: the nearest place.
		let best = -1;
		let far = Number.POSITIVE_INFINITY;
		for (let i = 1; i < tree.items.length; i++) {
			if (isDouble(tree.items[i]!) || isDouble(tree.items[i - 1]!)) continue;
			const d = Math.abs((c.to(tree.items[i - 1]!) + c.from(tree.items[i]!)) / 2 - at);
			if (d < far) [best, far] = [i, d];
		}
		if (best < 0) return null;
		c.mark((c.to(tree.items[best - 1]!) + c.from(tree.items[best]!)) / 2, tree);
		return { dir: along, items: [...tree.items.slice(0, best), c.newLine(), ...tree.items.slice(best)] };
	}
	const [a, b] = part(tree, at, c);
	c.mark(at, tree);
	return a !== null && b !== null ? { dir: along, items: [a, c.newLine(), b] } : null;
}

/** The panels of a split (its parts between double lines) as [from, to) of its items. */
function panels(tree: TocSplit): [number, number][] {
	const out: [number, number][] = [];
	let from = 0;
	tree.items.forEach((item, i) => {
		if (!isDouble(item)) return;
		out.push([from, i]);
		from = i + 1;
	});
	out.push([from, tree.items.length]);
	return out.filter(([a, b]) => b > a);
}

/**
 * The rows with a double line where `stroke` was drawn, or null where none fits. It runs through the
 * whole grid, or only through the panel the stroke stays in. `boxOf`: a cell's place on the screen.
 */
export function divideRows(rows: readonly TocBlock[][], dir: LineDir, stroke: Box, boxOf: (cell: string) => Box | null, newId: () => string): { rows: TocBlock[][]; line: Box } | null {
	const boxes = new Map<TocTree, Box | null>();
	const box = (tree: TocTree): Box | null => {
		if (boxes.has(tree)) return boxes.get(tree)!;
		const all = cardsOf(tree).map(boxOf).filter((x): x is Box => !!x);
		const out = all.length ? { l: Math.min(...all.map((x) => x.l)), t: Math.min(...all.map((x) => x.t)), r: Math.max(...all.map((x) => x.r)), b: Math.max(...all.map((x) => x.b)) } : null;
		boxes.set(tree, out);
		return out;
	};
	const down = dir === "col";
	let line: Box | null = null;
	const cut: Cut = {
		dir,
		from: (t) => (down ? box(t)?.l : box(t)?.t) ?? 0,
		to: (t) => (down ? box(t)?.r : box(t)?.b) ?? 0,
		newLine: () => `${DOUBLE_PREFIX}${newId()}`,
		mark: (at, tree) => {
			const r = box(tree)!;
			line = down ? { l: at, r: at, t: r.t, b: r.b } : { t: at, b: at, l: r.l, r: r.r };
		},
	};
	const at = down ? (stroke.l + stroke.r) / 2 : (stroke.t + stroke.b) / 2;
	const inside = (tree: TocTree): TocTree | null => {
		if (splittable(tree)) {
			const all = panels(tree);
			if (all.length > 1) {
				// Which panels the stroke is in: more than one, and the line goes through the whole.
				const [s0, s1] = tree.dir === "col" ? [stroke.t, stroke.b] : [stroke.l, stroke.r];
				const share = all.map(([a, b]) => {
					const part: TocTree = { dir: tree.dir, items: tree.items.slice(a, b) };
					const r = box(part)!;
					const [p0, p1] = tree.dir === "col" ? [r.t, r.b] : [r.l, r.r];
					return { a, b, p0, p1, on: Math.max(0, Math.min(s1, p1) - Math.max(s0, p0)) / Math.max(1, p1 - p0) };
				});
				if (share.filter((p) => p.on > 0.25).length < 2) {
					const mid = (s0 + s1) / 2;
					const p = share.reduce((x, y) => (Math.abs((y.p0 + y.p1) / 2 - mid) - (y.p1 - y.p0) / 2 < Math.abs((x.p0 + x.p1) / 2 - mid) - (x.p1 - x.p0) / 2 ? y : x));
					const slice = tree.items.slice(p.a, p.b);
					const made = inside(slice.length === 1 ? slice[0]! : { dir: tree.dir, items: slice });
					return made && join(tree.dir, [...tree.items.slice(0, p.a), made, ...tree.items.slice(p.b)]);
				}
			}
		}
		return cutAt(tree, at, cut);
	};
	const whole = toTree(rows);
	const made = inside(whole.items.length === 1 ? whole.items[0]! : whole);
	return made && line ? { rows: toRows(made, newId), line } : null;
}

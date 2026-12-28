/**
 * The column view in space (27 Dec). The rules are those of the flat one (presentation/columns.ts):
 * a level is a column, the way to the current card runs straight through the middle, each column is
 * centered on the card of the way, and the children of the current card stand beside it, centered on
 * it. In space no card has to be cut or left out: the children of the other cards have columns of
 * their own too, further back, each beside its mother. Pure math, no DOM.
 */
import { TOP, walkTree, type Placed, type SpaceTree } from "./layout";

export interface ColumnsOptions {
	/** The current card (null: the first one, when there is only one). */
	current: string | null;
	/** Half the width and half the height of a card. */
	half(id: string): { x: number; y: number };
	/** Room between two levels, and between two cards of a column. */
	level: number;
	gap: number;
	/** How far apart columns stand behind each other. */
	deep: number;
	/** Levels one below the other instead of side by side. */
	down: boolean;
	/** Levels go to the left. */
	rtl: boolean;
	/** The cards of a column in several rows, one behind the other; one row when left out. */
	split?(mother: string, kids: readonly string[]): string[][];
	/** The row of a mother's cards that stands in front (the one with the current card always does). */
	pick?: ReadonlyMap<string, number>;
}

/** How the cards of a column are put in rows: all in one, so many in each, by the color of the cards, or by their groups in the grid. */
export type ColumnSplit = "one" | "count" | "color" | "grid";
export const COLUMN_SPLITS: readonly ColumnSplit[] = ["one", "count", "color", "grid"];

/** The rows of a column (pure). `key`: the color or the group of a card; without a difference between them, so many in each. */
export function splitColumn(kids: readonly string[], how: ColumnSplit, per: number, key: (id: string) => string): string[][] {
	if (how === "one") return [[...kids]];
	if (how !== "count") {
		const by = new Map<string, string[]>();
		for (const k of kids) by.set(key(k), [...(by.get(key(k)) ?? []), k]);
		if (by.size > 1) return [...by.values()];
	}
	const out: string[][] = [];
	for (let i = 0; i < kids.length; i += per) out.push(kids.slice(i, i + per));
	// Never a single card in a row of its own where the row before could give it company.
	const [last, before] = [out.at(-1), out.at(-2)];
	if (last?.length === 1 && before && before.length > 2) last.unshift(before.pop()!);
	return out;
}

export interface Columns extends Placed {
	/** The cards of the columns in front: the way to the current card with all sisters on it, and its children. */
	front: Set<string>;
	/** The rows of the columns in front that have more than one, and which of them stands in front. */
	rows: Map<string, { list: string[][]; at: number }>;
}

export function layoutColumns(tree: SpaceTree, o: ColumnsOptions): Columns {
	const { kids, parent, depth, order } = walkTree(tree);
	const tops = kids.get(TOP) ?? [];
	const out: Columns = { pos: new Map(), parent, depth, angle: new Map(), front: new Set(), rows: new Map() };
	const current = o.current !== null && parent.has(o.current) ? o.current : tops.length === 1 ? tops[0]! : null;
	/** The card of the way in each mother's column. */
	const way = new Map<string, string>();
	for (let id = current; id && id !== TOP; id = parent.get(id) ?? null) way.set(parent.get(id)!, id);

	// Along the levels each one is as wide as its widest card; across them the cards are stacked.
	const along = (id: string) => (o.down ? o.half(id).y : o.half(id).x);
	const across = (id: string) => (o.down ? o.half(id).x : o.half(id).y);
	const wide: number[] = [];
	for (const id of order) wide[depth.get(id)!] = Math.max(wide[depth.get(id)!] ?? 0, along(id));
	const at: number[] = [0];
	for (let l = 1; l < wide.length; l++) at[l] = at[l - 1]! + wide[l - 1]! + wide[l]! + o.level;

	/** Where a card is across the levels, and how many places back. */
	const place = new Map<string, { v: number; back: number }>([[TOP, { v: 0, back: 0 }]]);
	let mothers = [TOP];
	while (mothers.length) {
		/** What is taken of each place back, at this level. */
		const taken: [number, number][][] = [];
		const next: { id: string; back: number; off: number }[] = [];
		for (const m of mothers) {
			const all = kids.get(m) ?? [];
			if (!all.length) continue;
			const { v, back } = place.get(m)!;
			// In front only the columns of the flat view; the others in the first free place behind, never before their mother.
			const front = way.has(m) || m === current || m === TOP;
			const list = o.split?.(m, all) ?? [all];
			const at0 = way.has(m) ? list.findIndex((r) => r.includes(way.get(m)!)) : Math.min(o.pick?.get(m) ?? 0, list.length - 1);
			if (front && list.length > 1) out.rows.set(m, { list, at: at0 });
			list.forEach((_, j) => {
				const ks = list[(at0 + j) % list.length]!;
				const starts: number[] = [];
				let total = 0;
				for (const k of ks) {
					starts.push(total + across(k));
					total += 2 * across(k) + o.gap;
				}
				total -= o.gap;
				const mid = way.has(m) && !j ? starts[ks.indexOf(way.get(m)!)]! : total / 2;
				const [low, high] = [v - mid, v - mid + total];
				// The rows behind stand a little farther along, so that they show past the one before them.
				const aside = (j / list.length) * o.level * 0.8;
				let b = front ? j : Math.max(1, back) + j;
				while (b > 0 && (taken[b] ?? []).some(([l, h]) => low < h + o.gap && l < high + o.gap)) b++;
				(taken[b] ??= []).push([low, high]);
				ks.forEach((k, i) => {
					const c = low + starts[i]!;
					place.set(k, { v: c, back: b });
					const x = (o.rtl && !o.down ? -1 : 1) * (at[depth.get(k)!]! + aside);
					out.pos.set(k, o.down ? { x: o.rtl ? -c : c, y: x, z: b ? -b * o.deep : 0 } : { x, y: c, z: b ? -b * o.deep : 0 });
					if (front) out.front.add(k);
					if (kids.get(k)?.length) next.push({ id: k, back: b, off: Math.abs(c) });
				});
			});
		}
		// Nearest to the way first: they get the places nearest to the front.
		next.sort((a, b) => a.back - b.back || a.off - b.off);
		mothers = next.map((n) => n.id);
	}
	return out;
}

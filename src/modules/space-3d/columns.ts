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
}

export interface Columns extends Placed {
	/** The cards of the columns in front: the way to the current card with all sisters on it, and its children. */
	front: Set<string>;
}

export function layoutColumns(tree: SpaceTree, o: ColumnsOptions): Columns {
	const { kids, parent, depth, order } = walkTree(tree);
	const tops = kids.get(TOP) ?? [];
	const out: Columns = { pos: new Map(), parent, depth, angle: new Map(), front: new Set() };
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
			const ks = kids.get(m) ?? [];
			const { v, back } = place.get(m)!;
			const starts: number[] = [];
			let total = 0;
			for (const k of ks) {
				starts.push(total + across(k));
				total += 2 * across(k) + o.gap;
			}
			total -= o.gap;
			const mid = way.has(m) ? starts[ks.indexOf(way.get(m)!)]! : total / 2;
			const [low, high] = [v - mid, v - mid + total];
			// In front only the columns of the flat view; the others in the first free place behind, never before their mother.
			const front = way.has(m) || m === current || m === TOP;
			let b = front ? 0 : Math.max(1, back);
			while (!front && (taken[b] ?? []).some(([l, h]) => low < h + o.gap && l < high + o.gap)) b++;
			(taken[b] ??= []).push([low, high]);
			ks.forEach((k, i) => {
				const c = low + starts[i]!;
				place.set(k, { v: c, back: b });
				const x = (o.rtl && !o.down ? -1 : 1) * at[depth.get(k)!]!;
				out.pos.set(k, o.down ? { x: o.rtl ? -c : c, y: x, z: b ? -b * o.deep : 0 } : { x, y: c, z: b ? -b * o.deep : 0 });
				if (front) out.front.add(k);
				if (kids.get(k)?.length) next.push({ id: k, back: b, off: Math.abs(c) });
			});
		}
		// Nearest to the way first: they get the places nearest to the front.
		next.sort((a, b) => a.back - b.back || a.off - b.off);
		mothers = next.map((n) => n.id);
	}
	return out;
}

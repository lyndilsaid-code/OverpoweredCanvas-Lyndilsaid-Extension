/**
 * Saved views of the infinite mind map (pure, unit-tested): a view is a card's branch shown alone.
 * The index lists them by where their cards are in the map, whatever order they were saved in: a
 * card before another in the outline comes first, and a view whose card is inside another view's
 * branch goes under it, one level in.
 */
import type { ImapView } from "../../data/schema";

/** The map as a tree: children in the outline's order, from each root. */
export interface MapTree {
	roots: readonly string[];
	kids: (id: string) => readonly string[];
}

/** Each card's place in the outline (depth-first, roots in order) and its parent. */
export function outlineOrder(tree: MapTree): { order: Map<string, number>; parent: Map<string, string> } {
	const order = new Map<string, number>();
	const parent = new Map<string, string>();
	const stack: string[] = [...tree.roots].reverse();
	while (stack.length) {
		const id = stack.pop()!;
		if (order.has(id)) continue;
		order.set(id, order.size);
		const kids = tree.kids(id);
		for (let i = kids.length - 1; i >= 0; i--) {
			const k = kids[i]!;
			if (order.has(k)) continue;
			if (!parent.has(k)) parent.set(k, id);
			stack.push(k);
		}
	}
	return { order, parent };
}

export interface IndexEntry {
	view: ImapView;
	/** Levels in: how many saved views hold this one's card in their branch. */
	depth: number;
	/** The nearest view whose branch holds this one (none at the top). */
	under: string | null;
	/** Its card is no longer on the map. */
	missing: boolean;
}

/** The saved views as an index: in outline order, each under the nearest view that holds it. */
export function viewIndex(views: readonly ImapView[], order: ReadonlyMap<string, number>, parent: ReadonlyMap<string, string>): IndexEntry[] {
	const byCard = new Map<string, ImapView>();
	for (const v of views) if (!byCard.has(v.card)) byCard.set(v.card, v);
	const here = views.filter((v) => order.has(v.card) && byCard.get(v.card) === v);
	here.sort((a, b) => order.get(a.card)! - order.get(b.card)!);
	const out: IndexEntry[] = here.map((view) => {
		let depth = 0;
		let under: string | null = null;
		for (let p = parent.get(view.card); p; p = parent.get(p)) {
			const holder = byCard.get(p);
			if (!holder) continue;
			depth++;
			under ??= holder.id;
		}
		return { view, depth, under, missing: false };
	});
	for (const view of views) if (!order.has(view.card)) out.push({ view, depth: 0, under: null, missing: true });
	return out;
}

/** The saved view of a card's branch, if there is one. */
export function viewOf(views: readonly ImapView[] | undefined, card: string): ImapView | undefined {
	return views?.find((v) => v.card === card);
}

/** A new view id not used yet. */
export function newViewId(views: readonly ImapView[] | undefined): string {
	const used = new Set((views ?? []).map((v) => v.id));
	let n = (views?.length ?? 0) + 1;
	while (used.has(`v${n}`)) n++;
	return `v${n}`;
}

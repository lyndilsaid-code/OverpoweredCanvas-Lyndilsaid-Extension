/**
 * Flash cards (session 13): the decks a map makes, by one of several groupings. Pure: it only
 * reads who the children of a card are, in the outline's order.
 */

/** How cards are put in decks. */
export const GROUPINGS = ["family", "branch", "level", "all"] as const;
export type Grouping = (typeof GROUPINGS)[number];

export interface DeckCard {
	id: string;
	/** Its mother (the border color tells which, when a deck has several mothers). */
	mother: string;
}

export interface Deck {
	/** The card the deck is named after ("" for a deck of the whole map, or of a level). */
	name: string;
	/** For a level deck: its level (1 = the children of the start). */
	level?: number;
	cards: DeckCard[];
	/** The mothers of its cards, in order (one color each). */
	mothers: string[];
}

export interface DeckTree {
	kids(id: string): readonly string[];
	/** The cards a study starts from: the start card, or the map's roots. */
	tops: readonly string[];
}

const mothersOf = (cards: DeckCard[]) => [...new Set(cards.map((c) => c.mother))];

/**
 * The decks, in the outline's order.
 * - family: a mother's children make a deck named after her. Decks smaller than `min` join the
 *   small decks of their mother's sisters, under their grandmother (one color per mother).
 * - branch: each top child and everything under it, as one deck (the vertical criterion).
 * - level: all the cards of one level of the outline, across branches.
 * - all: every card, in the outline's order.
 */
export function makeDecks(tree: DeckTree, grouping: Grouping, min = 4): Deck[] {
	const seen = new Set<string>();
	const walk = (id: string, mother: string, depth: number, out: { card: DeckCard; depth: number }[]) => {
		if (seen.has(id)) return;
		seen.add(id);
		out.push({ card: { id, mother }, depth });
		for (const k of tree.kids(id)) walk(k, id, depth + 1, out);
	};
	if (grouping === "all" || grouping === "level") {
		const all: { card: DeckCard; depth: number }[] = [];
		for (const top of tree.tops) for (const k of tree.kids(top)) walk(k, top, 1, all);
		// A lone card with no children studies itself.
		if (!all.length) for (const top of tree.tops) walk(top, "", 0, all);
		if (grouping === "all") {
			const cards = all.map((x) => x.card);
			return cards.length ? [{ name: "", cards, mothers: mothersOf(cards) }] : [];
		}
		const levels = new Map<number, DeckCard[]>();
		for (const x of all) levels.set(x.depth, [...(levels.get(x.depth) ?? []), x.card]);
		return [...levels.entries()].sort((a, b) => a[0] - b[0]).map(([level, cards]) => ({ name: "", level, cards, mothers: mothersOf(cards) }));
	}
	if (grouping === "branch") {
		const decks: Deck[] = [];
		for (const top of tree.tops)
			for (const k of tree.kids(top)) {
				const out: { card: DeckCard; depth: number }[] = [];
				walk(k, top, 1, out);
				const cards = out.map((x) => x.card);
				decks.push({ name: k, cards, mothers: mothersOf(cards) });
			}
		return decks;
	}
	// Family: every mother's children, small ones joined under the grandmother.
	type Raw = { mother: string; grand: string; cards: DeckCard[] };
	const raw: Raw[] = [];
	const visit = (id: string, grand: string) => {
		if (seen.has(id)) return;
		seen.add(id);
		const kids = tree.kids(id).filter((k) => !seen.has(k));
		if (kids.length) raw.push({ mother: id, grand, cards: kids.map((k) => ({ id: k, mother: id })) });
		for (const k of kids) visit(k, id);
	};
	for (const top of tree.tops) visit(top, "");
	const decks: Deck[] = [];
	const joined = new Map<string, Deck>();
	for (const r of raw) {
		if (r.cards.length >= min || !r.grand) {
			decks.push({ name: r.mother, cards: r.cards, mothers: [r.mother] });
			continue;
		}
		let d = joined.get(r.grand);
		if (!d) {
			d = { name: r.grand, cards: [], mothers: [] };
			joined.set(r.grand, d);
			decks.push(d);
		}
		d.cards.push(...r.cards);
		d.mothers.push(r.mother);
	}
	return decks.filter((d) => d.cards.length);
}

/** A copy of `items` in a random order (`rand` returns 0 ≤ x < 1). */
export function shuffled<T>(items: readonly T[], rand: () => number = Math.random): T[] {
	const out = [...items];
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(rand() * (i + 1));
		[out[i], out[j]] = [out[j]!, out[i]!];
	}
	return out;
}

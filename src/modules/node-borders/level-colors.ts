/**
 * Backgrounds by hierarchy (pure): the children of a card share one background, and the
 * children of each of them get another one, so the families of a map read apart. Two sister
 * cards next to each other never give their children the same color, and children never take
 * the color of the card they hang under.
 */

export interface LevelCard {
	id: string;
	x: number;
	y: number;
}

/** A small stable hash: the same card always gets the same "random" pick. */
function hash(s: string): number {
	let h = 2166136261;
	for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
	return h >>> 0;
}

/**
 * The background each card gets (by id): `kids(id)` are a card's children, `roots` the cards at
 * the top. `order`: the palette taken from the top down in turn; `random`: a stable random pick.
 * Roots get none.
 */
export function levelBackgrounds(roots: readonly LevelCard[], kids: (id: string) => LevelCard[], palette: readonly string[], order: "order" | "random"): Map<string, string> {
	const out = new Map<string, string>();
	if (!palette.length) return out;
	let next = 0;
	const seen = new Set<string>();
	const pick = (owner: string, avoid: ReadonlySet<string>): string => {
		const allowed = palette.filter((c) => !avoid.has(c));
		const pool = allowed.length ? allowed : palette;
		if (order === "random") return pool[hash(owner) % pool.length]!;
		// In turn from the top of the list, skipping what is not allowed here.
		for (let i = 0; i < palette.length; i++) {
			const c = palette[(next + i) % palette.length]!;
			if (pool.includes(c)) {
				next = (next + i + 1) % palette.length;
				return c;
			}
		}
		return pool[0]!;
	};
	const sorted = (cards: LevelCard[]) => [...cards].sort((a, b) => a.y - b.y || a.x - b.x);
	// A family: the children of `parent`, whose background is `own` (none for roots' families).
	const queue: { cards: LevelCard[]; own: string | undefined }[] = [{ cards: sorted([...roots]), own: undefined }];
	while (queue.length) {
		const { cards, own } = queue.shift()!;
		let before: string | undefined;
		for (const card of cards) {
			if (seen.has(card.id)) continue;
			seen.add(card.id);
			const children = sorted(kids(card.id).filter((k) => !seen.has(k.id)));
			if (!children.length) continue;
			const avoid = new Set<string>();
			if (own) avoid.add(own);
			if (before) avoid.add(before);
			// The sister after this one is colored next, avoiding this one: neighbors always differ.
			const color = pick(card.id, avoid);
			before = color;
			for (const k of children) out.set(k.id, color);
			queue.push({ cards: children, own: color });
		}
	}
	return out;
}

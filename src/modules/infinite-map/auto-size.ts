/**
 * Branch sizes found by themselves (28 Dec): which branches of a map to make smaller, and inside them
 * which of their own branches smaller still, so that no branch takes far more room than its sisters.
 * Whole branches, never single cards: a branch's cards stay as large to one another as its own
 * branches say. Pure, on the map as it is laid out now.
 */
import { WORLD, clampScale, layoutTree, type MapItem, type Placed } from "./layout";

export type SizeStrength = "light" | "medium" | "strong";
export const SIZE_STRENGTHS: readonly SizeStrength[] = ["light", "medium", "strong"];

interface Rule {
	/** A branch may be this many times as large as the middle one of its sisters. */
	mates: number;
	/** And this many times as large as its mother's card, however large its sisters are. */
	card: number;
	/** The smallest a branch gets against its mother, and against the first card. */
	step: number;
	total: number;
}
const RULES: Record<SizeStrength, Rule> = {
	light: { mates: 2.2, card: 10, step: 0.6, total: 0.35 },
	medium: { mates: 1.5, card: 6, step: 0.4, total: 0.16 },
	strong: { mates: 1.1, card: 4, step: 0.25, total: 0.06 },
};
/** A branch no larger than this many mother cards is small enough as it is. */
const SMALL = 3;

/**
 * The new size of every card under `under` (or of the whole map), against its mother. `base` is what a
 * card without a size of its own has; `fixed`: cards that are not on the board (a table in a card), left alone
 * with their entries.
 */
export function autoSizes(items: ReadonlyMap<string, MapItem>, roots: readonly string[], base: number | ((id: string) => number), strength: SizeStrength, under: string | null = null, fixed: (id: string) => boolean = () => false): Map<string, number> {
	const rule = RULES[strength];
	const baseOf = typeof base === "number" ? () => base : base;
	const now = new Map([...items].map(([id, it]) => [id, { ...it }]));
	const out = new Map<string, number>();
	const levels: string[][] = [];
	const seen = new Set<string>();
	const walk = (id: string, depth: number, inside: boolean) => {
		const it = now.get(id);
		if (!it || seen.has(id)) return;
		seen.add(id);
		const mine = inside || id === under || under === null;
		if (mine && !fixed(id)) {
			(levels[depth] ??= []).push(id);
			for (const k of it.kids) {
				const kid = now.get(k);
				if (!kid || fixed(k) || seen.has(k)) continue;
				kid.f = baseOf(k);
				out.set(k, baseOf(k));
			}
		}
		for (const k of it.kids) walk(k, depth + 1, mine);
	};
	for (const r of roots) walk(r, 0, false);

	// From the deepest level up: a branch is measured with its own branches already made smaller.
	for (const level of levels.reverse()) {
		const wanted = (level ?? []).filter((id) => now.get(id)!.kids.some((k) => out.has(k) && now.get(k)!.kids.length));
		if (!wanted.length) continue;
		const placed = layoutTree(now, roots);
		for (const id of wanted) {
			const it = now.get(id)!;
			const card = Math.sqrt(it.w * it.h);
			const size = (p: Placed) => Math.sqrt((p.sub.maxX - p.sub.minX) * (p.sub.maxY - p.sub.minY)) * p.f;
			const branches = it.kids.filter((k) => out.has(k) && now.get(k)!.kids.length && placed.has(k)).map((k) => ({ k, size: size(placed.get(k)!) }));
			const sizes = branches.map((b) => b.size).sort((a, b) => a - b);
			const middle = sizes[(sizes.length - 1) >> 1] ?? 0;
			const most = Math.max(SMALL * card, Math.min(sizes.length > 1 ? rule.mates * middle : Infinity, rule.card * card));
			for (const b of branches) {
				if (b.size <= most) continue;
				const f = baseOf(b.k) * Math.max(rule.step, most / b.size);
				now.get(b.k)!.f = f;
				out.set(b.k, f);
			}
		}
	}

	// Still to be read without diving into every branch: not smaller than this against the first card.
	const done = new Set<string>();
	const limit = (id: string, shrunk: number) => {
		if (done.has(id)) return;
		done.add(id);
		for (const k of now.get(id)?.kids ?? []) {
			const f = out.get(k);
			if (f === undefined) {
				limit(k, shrunk);
				continue;
			}
			const least = rule.total / shrunk;
			const by = Math.min(1, Math.max(f / baseOf(k), least));
			out.set(k, clampScale(Math.round(baseOf(k) * by * 100) / 100));
			limit(k, shrunk * by);
		}
	};
	for (const r of roots) if (items.has(r) && r !== WORLD) limit(r, 1);
	return out;
}

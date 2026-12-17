/**
 * Enhanced Markdown, phase 2: how a note's hierarchy is shown (pure, unit-tested). Headings and
 * list items get a section index ("2.3.1": headings by level, list items under the heading
 * above them, nested items one more number each); every heading and item gets its depth in the
 * outline (for level colors and symbols), and its color slot, which starts again at the first
 * color after each heading.
 */
import type { MdBlock } from "./blocks";

export interface LevelInfo {
	/** "2.3.1", or "" for blocks that are not in the outline (paragraphs, code…). */
	index: string;
	/** Depth in the whole outline: a top heading is 0, its items 1, theirs 2… */
	depth: number;
	/** Which level color it takes (from 0), or -1 for none. */
	color: number;
}

export type ColorScope = "items" | "all";

/**
 * The outline levels of every block. `scope` "items": only list items are colored, from the first
 * color under each heading; "all": headings too, by their rank, and items go on from there.
 */
export function levels(blocks: readonly MdBlock[], scope: ColorScope = "items"): LevelInfo[] {
	/** Heading levels open now (1..6), outermost first, and their numbers. */
	const heads: { level: number; n: number }[] = [];
	/** Counters of list items by nesting, under the current heading. */
	let items: number[] = [];
	/** How many headings each heading level has had under its parent (for the numbers). */
	let topCount = 0;
	const childCount = new Map<number, number>();
	return blocks.map((b) => {
		if (b.kind === "heading") {
			const level = b.level ?? 1;
			while (heads.length && heads[heads.length - 1]!.level >= level) heads.pop();
			const parent = heads.length;
			let n: number;
			if (parent === 0) n = ++topCount;
			else {
				const key = parent;
				n = (childCount.get(key) ?? 0) + 1;
				childCount.set(key, n);
			}
			// Deeper headings under this one count again from 1.
			for (const k of [...childCount.keys()]) if (k > parent) childCount.delete(k);
			heads.push({ level, n });
			items = [];
			const rank = heads.length - 1;
			return { index: heads.map((h) => h.n).join("."), depth: rank, color: scope === "all" ? rank : -1 };
		}
		if (b.kind === "item") {
			const d = b.depth ?? 0;
			items = items.slice(0, d + 1);
			while (items.length < d + 1) items.push(0);
			items[d] = (items[d] ?? 0) + 1;
			const prefix = heads.map((h) => h.n);
			const depth = heads.length + d;
			return { index: [...prefix, ...items].join("."), depth, color: scope === "all" ? depth : d };
		}
		return { index: "", depth: -1, color: -1 };
	});
}

/** Level colors as kept in the settings: #rrggbb only, at least one. */
export function readColors(raw: unknown, fallback: readonly string[]): string[] {
	if (!Array.isArray(raw)) return [...fallback];
	const out = raw.filter((c): c is string => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c)).slice(0, 12);
	return out.length ? out : [...fallback];
}

/** The ready-made level colors: those of the schema presets (purple, blue, green, yellow, pink, light blue, orange, black). */
export const LEVEL_COLORS = ["#8b5cf6", "#3b82f6", "#10b981", "#eab308", "#ec4899", "#38bdf8", "#f97316", "#000000"] as const;

/** Symbols mode: the symbol's width grows with the depth (em). */
export function symbolWidth(depth: number): number {
	return 1.5 + 0.45 * Math.min(depth, 8);
}

/** Symbols mode: the symbol's shape for a depth (they go round). */
export const SYMBOL_SHAPES = ["round", "square", "arrow", "tag", "diamond"] as const;
export type SymbolShape = (typeof SYMBOL_SHAPES)[number];
export function symbolShape(depth: number): SymbolShape {
	return SYMBOL_SHAPES[depth % SYMBOL_SHAPES.length]!;
}

/**
 * Zoom (shown "as if alone"): the blocks from `from` to `to` as if they were the whole note. The
 * first block's own level becomes the top: a list item's depth and a heading's level are taken
 * back by as much, so its index, colors and indents count again from it.
 */
export function zoomBlocks(blocks: readonly MdBlock[], from: number, to: number): { blocks: MdBlock[]; depth: number; level: number } {
	const first = blocks[from];
	const depth = first?.kind === "item" ? (first.depth ?? 0) : 0;
	const level = first?.kind === "heading" ? (first.level ?? 1) - 1 : 0;
	const out = blocks.slice(from, to).map((b) => {
		if (b.kind === "item") return { ...b, depth: Math.max(0, (b.depth ?? 0) - depth) };
		if (b.kind === "heading") return { ...b, level: Math.max(1, (b.level ?? 1) - level) };
		return b;
	});
	return { blocks: out, depth, level };
}

/** The levels of every block with a zoom on: those of the zoomed part counted as if alone, none for the rest. */
export function zoomLevels(blocks: readonly MdBlock[], from: number, to: number, scope: ColorScope = "items"): LevelInfo[] {
	const part = levels(zoomBlocks(blocks, from, to).blocks, scope);
	return blocks.map((_, i) => (i >= from && i < to ? part[i - from]! : { index: "", depth: -1, color: -1 }));
}

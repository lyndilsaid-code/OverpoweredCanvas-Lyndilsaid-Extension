/**
 * The whole map of grids on one endless page (30 Dec), placed by itself: which way the children go
 * from their mother. Pure. No grid lies over another, a branch keeps together, and the children
 * stand in the order of their cells.
 */
import type { GridFlow } from "../../data/schema";
import type { Item } from "./split";

export const GRID_FLOWS: readonly GridFlow[] = ["right", "both", "down", "sides", "left", "up"];

type Point = { x: number; y: number };
/** Grids placed from (0, 0), and the room they take. */
interface Block {
	w: number;
	h: number;
	at: [id: string, x: number, y: number][];
}

/** Room between a mother and her children, and between sisters: the connectors run there. */
const AWAY = 78;
const BESIDE = 46;
const TREES = 90;
/** Width to height of what "right and down" makes: about a screen's. */
const SHAPE = 1.35;

const moved = (b: Block, x: number, y: number): Block["at"] => b.at.map(([id, bx, by]) => [id, bx + x, by + y]);

/** One under the other, or side by side. */
function line(blocks: readonly Block[], down: boolean, gap: number): Block {
	const out: Block = { w: 0, h: 0, at: [] };
	for (const b of blocks) {
		const at = down ? (out.h ? out.h + gap : 0) : out.w ? out.w + gap : 0;
		out.at.push(...moved(b, down ? 0 : at, down ? at : 0));
		out.w = down ? Math.max(out.w, b.w) : at + b.w;
		out.h = down ? at + b.h : Math.max(out.h, b.h);
	}
	return out;
}

/** In rows no wider than `width`. */
function rows(blocks: readonly Block[], width: number, gap: number): Block {
	const all: Block[] = [];
	let row: Block[] = [];
	let w = 0;
	for (const b of blocks) {
		if (row.length && w + gap + b.w > width) {
			all.push(line(row, false, gap));
			row = [];
			w = 0;
		}
		w += (row.length ? gap : 0) + b.w;
		row.push(b);
	}
	if (row.length) all.push(line(row, false, gap));
	return line(all, true, AWAY);
}

/** How big a screen of that shape has to be to show it all. */
const span = (w: number, h: number): number => Math.max(w / SHAPE, h) + 0.15 * Math.min(w / SHAPE, h);

/** The children partly at the right of their mother, partly under her: whatever makes the fullest page. */
function around(own: Block, kids: readonly Block[]): Block {
	if (!kids.length) return own;
	let best: { size: number; block: Block } | null = null;
	const total = kids.reduce((n, k) => n + k.w + BESIDE, -BESIDE);
	for (let j = 0; j <= kids.length; j++) {
		const right = line(kids.slice(0, j), true, BESIDE);
		const under = kids.slice(j);
		const wide = Math.max(0, ...under.map((k) => k.w));
		const widths = under.length ? new Set([own.w, own.w + AWAY + right.w, total, total / 2, total / 3, Math.sqrt(under.reduce((n, k) => n + k.w * k.h, 0) * SHAPE)].map((w) => Math.max(w, wide))) : new Set([0]);
		for (const width of widths) {
			const low = rows(under, width, BESIDE);
			// Under the mother alone, with the ones at the right past them; or under all of it.
			for (const tuck of [true, false]) {
				const x = Math.max(own.w, tuck ? low.w : 0) + AWAY;
				const y = Math.max(own.h, tuck ? 0 : right.h) + AWAY;
				const w = Math.max(own.w, low.w, j ? x + right.w : 0);
				const h = Math.max(own.h, j ? right.h : 0, under.length ? y + low.h : 0);
				const size = span(w, h);
				if (best && size >= best.size - 0.01) continue;
				best = { size, block: { w, h, at: [...own.at, ...moved(right, x, 0), ...moved(low, 0, y)] } };
			}
		}
	}
	return best!.block;
}

/** The places of the grids (mothers come before their children in `items`), from (0, 0). */
export function arrange(items: readonly Item[], flow: GridFlow): Map<string, Point> {
	const by = new Map(items.map((i) => [i.id, i]));
	const kids = new Map<string, Item[]>();
	const tops: Item[] = [];
	for (const i of items) {
		if (!i.mother || !by.has(i.mother)) tops.push(i);
		else kids.set(i.mother, [...(kids.get(i.mother) ?? []), i]);
	}
	const flat = flow === "down" || flow === "up";
	/** The children of one side in a line, the mother before its middle. */
	const branch = (i: Item): Block => {
		const own: Block = { w: i.w, h: i.h, at: [[i.id, 0, 0]] };
		const under = (kids.get(i.id) ?? []).map(branch);
		if (!under.length) return own;
		if (flow === "both") return around(own, under);
		const all = line(under, !flat, BESIDE);
		const w = flat ? Math.max(own.w, all.w) : own.w + AWAY + all.w;
		const h = flat ? own.h + AWAY + all.h : Math.max(own.h, all.h);
		return { w, h, at: [...moved(own, flat ? (w - own.w) / 2 : 0, flat ? 0 : (h - own.h) / 2), ...moved(all, flat ? (w - all.w) / 2 : own.w + AWAY, flat ? own.h + AWAY : (h - all.h) / 2)] };
	};
	/** Mirrored: what went right (or down) goes left (or up). */
	const flip = (b: Block, down: boolean): Block => ({ ...b, at: b.at.map(([id, x, y]) => (down ? [id, x, b.h - y - by.get(id)!.h] : [id, b.w - x - by.get(id)!.w, y])) });
	/** The first half of the children at the right, the rest at the left, about as tall. */
	const sides = (i: Item): Block => {
		const under = (kids.get(i.id) ?? []).map(branch);
		let j = 0;
		const tall = (from: number, to: number) => under.slice(from, to).reduce((n, b) => n + b.h + BESIDE, 0);
		while (j < under.length && Math.max(tall(0, j + 1), tall(j + 1, under.length)) <= Math.max(tall(0, j), tall(j, under.length))) j++;
		const right = line(under.slice(0, j), true, BESIDE);
		const left = flip(line(under.slice(j), true, BESIDE), false);
		const h = Math.max(i.h, right.h, left.h);
		const x = left.w ? left.w + AWAY : 0;
		return { w: x + i.w + (right.w ? AWAY + right.w : 0), h, at: [[i.id, x, (h - i.h) / 2], ...moved(right, x + i.w + AWAY, (h - right.h) / 2), ...moved(left, 0, (h - left.h) / 2)] };
	};
	const trees = tops.map(flow === "sides" ? sides : branch);
	let all: Block;
	if (flow === "both") {
		const total = trees.reduce((n, b) => n + b.w + TREES, 0);
		all = [1, 2, 3, 4, 6].map((n) => rows(trees, Math.max(total / n, ...trees.map((b) => b.w)), TREES)).reduce((a, b) => (span(b.w, b.h) < span(a.w, a.h) ? b : a));
	} else all = line(trees, !flat, TREES);
	if (flow === "left") all = flip(all, false);
	if (flow === "up") all = flip(all, true);
	return new Map(all.at.map(([id, x, y]) => [id, { x, y }]));
}

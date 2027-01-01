/**
 * The whole map of grids on one endless page (30 Dec), placed by itself: which way the children go
 * from their mother. Pure. No grid lies over another, a branch keeps together, and the children
 * stand in the order of their cells. The room between grids goes with their size (`s`), so small
 * child grids stay close to their mother.
 */
import type { GridFlow } from "../../data/schema";
import type { Item } from "./split";

export const GRID_FLOWS: readonly GridFlow[] = ["right", "around", "star", "both", "down", "sides", "left", "up"];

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

/** The room between two grids drawn at these sizes. */
const between = (room: number, a: number, b: number): number => (room * (a + b)) / 2;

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
function rows(blocks: readonly Block[], width: number, gap: number, down = AWAY): Block {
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
	return line(all, true, down);
}

/** How big a screen of that shape has to be to show it all. */
const span = (w: number, h: number): number => Math.max(w / SHAPE, h) + 0.15 * Math.min(w / SHAPE, h);

/** The children partly at the right of their mother, partly under her: whatever makes the fullest page. */
function rightAndDown(own: Block, kids: readonly Block[], away: number, beside: number): Block {
	if (!kids.length) return own;
	let best: { size: number; block: Block } | null = null;
	const total = kids.reduce((n, k) => n + k.w + beside, -beside);
	for (let j = 0; j <= kids.length; j++) {
		const right = line(kids.slice(0, j), true, beside);
		const under = kids.slice(j);
		const wide = Math.max(0, ...under.map((k) => k.w));
		const widths = under.length ? new Set([own.w, own.w + away + right.w, total, total / 2, total / 3, Math.sqrt(under.reduce((n, k) => n + k.w * k.h, 0) * SHAPE)].map((w) => Math.max(w, wide))) : new Set([0]);
		for (const width of widths) {
			const low = rows(under, width, beside, away);
			// Under the mother alone, with the ones at the right past them; or under all of it.
			for (const tuck of [true, false]) {
				const x = Math.max(own.w, tuck ? low.w : 0) + away;
				const y = Math.max(own.h, tuck ? 0 : right.h) + away;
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

interface Rect extends Point {
	w: number;
	h: number;
	s: number;
}
/** A branch placed from its first grid's top left corner: each of its grids, and the box round them. */
interface Clump {
	at: { id: string; box: Rect }[];
	l: number;
	t: number;
	r: number;
	b: number;
}
/** The children at the right take this many times their mother's height; the others go above and under. */
const TALL = 1.9;

const grown = (at: Clump["at"]): Clump => ({
	at,
	l: Math.min(...at.map(({ box }) => box.x)),
	t: Math.min(...at.map(({ box }) => box.y)),
	r: Math.max(...at.map(({ box }) => box.x + box.w)),
	b: Math.max(...at.map(({ box }) => box.y + box.h)),
});

/**
 * The branches of a mother's children round her right side, from above her to under her, in order, each as near
 * as it can be: grids fit into the gaps other branches leave (whole boxes would keep them apart). None goes
 * further left than `edge` (her left side: the way back to her own mother is there).
 */
function clump(own: { id: string; box: Rect }, kids: readonly Clump[], edge = 0, most = TALL): Clump {
	const m = own.box;
	const all: Clump["at"] = [own];
	const boxes: Clump[] = [grown([own])];
	// Which stand at the right: from the middle one out, while they are not much taller than she is.
	const tall = (k: Clump) => k.b - k.t + BESIDE * k.at[0]!.box.s;
	let [from, to] = [kids.length >> 1, kids.length >> 1];
	let high = 0;
	while (from > 0 || to < kids.length) {
		const down = to < kids.length && (to - (kids.length >> 1) <= (kids.length >> 1) - from || from === 0);
		const next = tall(kids[down ? to : from - 1]!);
		if (high && high + next > m.h * most) break;
		high += next;
		if (down) to++;
		else from--;
	}
	/** Where each would stand best: clockwise, from the left end above her to the left end under her. */
	const wishes: Point[] = [];
	let y = (m.h - high) / 2;
	for (let i = from; i < to; i++) {
		const c = kids[i]!.at[0]!.box;
		wishes[i] = { x: m.w + between(AWAY, m.s, c.s), y: y - kids[i]!.t };
		y += tall(kids[i]!);
	}
	for (const [list, up] of [[kids.slice(0, from).map((_, i) => from - 1 - i), true], [kids.slice(to).map((_, i) => to + i), false]] as const) {
		let x = m.w;
		for (const i of list) {
			const k = kids[i]!;
			const c = k.at[0]!.box;
			const gap = between(AWAY, m.s, c.s);
			wishes[i] = { x: Math.max(edge - k.l, x - k.r), y: up ? -gap - c.h : m.h + gap };
			x -= k.r - k.l + BESIDE * c.s;
		}
	}
	const free = (k: Clump, x: number, y: number): boolean => {
		if (k.l + x < edge - 0.01) return false;
		const far = BESIDE * 2;
		const [l, t, r, b] = [k.l + x - far, k.t + y - far, k.r + x + far, k.b + y + far];
		for (const { box: p } of all) {
			if (p.x > r || p.y > b || p.x + p.w < l || p.y + p.h < t) continue;
			for (const { box: c } of k.at) {
				const gap = between(p === m ? AWAY : BESIDE, p.s, c.s) - 0.01;
				if (c.x + x < p.x + p.w + gap && p.x < c.x + x + c.w + gap && c.y + y < p.y + p.h + gap && p.y < c.y + y + c.h + gap) return false;
			}
		}
		return true;
	};
	// The ones at the right first, then those above and under, from the right end on.
	const order = [...kids.keys()].sort((i, j) => (i < from ? from - i : i >= to ? i - to + 1 : 0) - (j < from ? from - j : j >= to ? j - to + 1 : 0) || i - j);
	for (const i of order) {
		const k = kids[i]!;
		const wish = wishes[i]!;
		const c = k.at[0]!.box;
		const gap = between(AWAY, m.s, c.s);
		const spots: Point[] = [wish];
		for (const p of boxes) {
			const near = between(p === boxes[0] ? AWAY : BESIDE, p.at[0]!.box.s, c.s);
			for (const x of [p.r + near - k.l, p.l - near - k.r]) for (const y of [wish.y, p.t - k.t, p.b - k.b, (p.t + p.b - k.t - k.b) / 2]) spots.push({ x, y });
			for (const y of [p.b + near - k.t, p.t - near - k.b]) for (const x of [wish.x, p.l - k.l, p.r - k.r, p.r + near - k.l]) spots.push({ x, y });
		}
		// Near its place round the mother, near her, and with the whole branch as compact as can be.
		const now = grown(all);
		const cost = (s: Point) => {
			const size = span(Math.max(now.r, k.r + s.x) - now.l, Math.max(now.b, k.b + s.y) - Math.min(now.t, k.t + s.y));
			return 0.9 * Math.hypot(s.x - wish.x, s.y - wish.y) + 0.5 * Math.hypot(Math.max(0, s.x - m.w), Math.max(0, s.y - m.h, -s.y - c.h)) + 0.7 * size;
		};
		let best: Point | null = null;
		for (const s of spots) if ((!best || cost(s) < cost(best)) && free(k, s.x, s.y)) best = s;
		const right = Math.max(...boxes.map((p) => p.r));
		best ??= { x: right + gap - k.l, y: wish.y };
		// Closer still, where the shapes let it: to its wished place, then to the mother.
		for (const to of [wish, { x: wish.x, y: best.y }, { x: best.x, y: wish.y }, { x: m.w + gap, y: best.y }])
			for (let i = 0, step = 0.5; i < 6; i++, step /= 2) {
				const s: Point = { x: best.x + (to.x - best.x) * step, y: best.y + (to.y - best.y) * step };
				if (cost(s) < cost(best) && free(k, s.x, s.y)) best = s;
			}
		const put = k.at.map(({ id, box }) => ({ id, box: { ...box, x: box.x + best!.x, y: box.y + best!.y } }));
		all.push(...put);
		boxes.push(grown(put));
	}
	return grown(all);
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
		const of = kids.get(i.id)![0]!;
		const away = between(AWAY, i.s, of.s);
		const beside = BESIDE * of.s;
		if (flow === "both") return rightAndDown(own, under, away, beside);
		const all = line(under, !flat, beside);
		const w = flat ? Math.max(own.w, all.w) : own.w + away + all.w;
		const h = flat ? own.h + away + all.h : Math.max(own.h, all.h);
		return { w, h, at: [...moved(own, flat ? (w - own.w) / 2 : 0, flat ? 0 : (h - own.h) / 2), ...moved(all, flat ? (w - all.w) / 2 : own.w + away, flat ? own.h + away : (h - all.h) / 2)] };
	};
	/** Mirrored: what went right (or down) goes left (or up). */
	const flip = (b: Block, down: boolean): Block => ({ ...b, at: b.at.map(([id, x, y]) => (down ? [id, x, b.h - y - by.get(id)!.h] : [id, b.w - x - by.get(id)!.w, y])) });
	/** The first half of the children at the right, the rest at the left, about as tall. */
	const sides = (i: Item): Block => {
		const under = (kids.get(i.id) ?? []).map(branch);
		const s = kids.get(i.id)?.[0]?.s ?? i.s;
		const away = between(AWAY, i.s, s);
		const beside = BESIDE * s;
		let j = 0;
		const tall = (from: number, to: number) => under.slice(from, to).reduce((n, b) => n + b.h + beside, 0);
		while (j < under.length && Math.max(tall(0, j + 1), tall(j + 1, under.length)) <= Math.max(tall(0, j), tall(j, under.length))) j++;
		const right = line(under.slice(0, j), true, beside);
		const left = flip(line(under.slice(j), true, beside), false);
		const h = Math.max(i.h, right.h, left.h);
		const x = left.w ? left.w + away : 0;
		return { w: x + i.w + (right.w ? away + right.w : 0), h, at: [[i.id, x, (h - i.h) / 2], ...moved(right, x + i.w + away, (h - right.h) / 2), ...moved(left, 0, (h - left.h) / 2)] };
	};
	const packed = (i: Item): Clump => clump({ id: i.id, box: { x: 0, y: 0, w: i.w, h: i.h, s: i.s } }, (kids.get(i.id) ?? []).map(packed));
	const near = (i: Item): Block => {
		const c = packed(i);
		return { w: c.r - c.l, h: c.b - c.t, at: c.at.map(({ id, box }) => [id, box.x - c.l, box.y - c.t]) };
	};
	/** All around the first grid: the first half round her right side, the rest round her left one, each from the top (as its cells are, so the connectors need no way round). */
	const star = (i: Item): Block => {
		const under = (kids.get(i.id) ?? []).map(packed);
		if (under.length < 2) return near(i);
		const size = under.map((k) => k.b - k.t + BESIDE * k.at[0]!.box.s);
		const sum = (a: number, b: number) => size.slice(a, b).reduce((n, h) => n + h, 0);
		let j = 1;
		while (j < under.length - 1 && Math.max(sum(0, j + 1), sum(j + 1, under.length)) <= Math.max(sum(0, j), sum(j, under.length))) j++;
		const own = { id: i.id, box: { x: 0, y: 0, w: i.w, h: i.h, s: i.s } };
		// Each half keeps to its side of the middle, so they are never in each other's way.
		const edge = i.w / 2 + (BESIDE * under[0]!.at[0]!.box.s) / 2;
		const left = clump(own, under.slice(j), edge, 1).at.slice(1).map(({ id, box }) => ({ id, box: { ...box, x: i.w - box.x - box.w } }));
		const c = grown([...clump(own, under.slice(0, j), edge, 1).at, ...left]);
		return { w: c.r - c.l, h: c.b - c.t, at: c.at.map(({ id, box }) => [id, box.x - c.l, box.y - c.t]) };
	};
	const trees = tops.map(flow === "sides" ? sides : flow === "around" ? near : flow === "star" ? star : branch);
	let all: Block;
	if (flow === "both" || flow === "around" || flow === "star") {
		const total = trees.reduce((n, b) => n + b.w + TREES, 0);
		all = [1, 2, 3, 4, 6].map((n) => rows(trees, Math.max(total / n, ...trees.map((b) => b.w)), TREES)).reduce((a, b) => (span(b.w, b.h) < span(a.w, a.h) ? b : a));
	} else all = line(trees, !flat, TREES);
	if (flow === "left") all = flip(all, false);
	if (flow === "up") all = flip(all, true);
	return new Map(all.at.map(([id, x, y]) => [id, { x, y }]));
}

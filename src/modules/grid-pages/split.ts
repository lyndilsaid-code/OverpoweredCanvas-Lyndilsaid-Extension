/**
 * Splitting a whole map of grids into sheets (29 Dec), instead of placing each grid by hand. Pure:
 *
 * - `autoSplit`: the grids, in the order of the map (a branch after its mother), shared out evenly
 *   among as few sheets as they need, or as many as asked; fewer than they need makes them smaller.
 * - `regions`: cut lines drawn over the map on one endless page divide it into areas; `sheetsOf`
 *   makes each area a sheet, smaller when it does not fit, or going on to another sheet.
 */
import type { Box, Sheet } from "./layout";
import { sheetTop } from "./layout";

export interface Item {
	id: string;
	/** Size at its own scale `s`. */
	w: number;
	h: number;
	s: number;
	mother?: string;
}

export interface Put {
	id: string;
	sheet: number;
	x: number;
	y: number;
	s: number;
}

const GAP_X = 48;
const GAP_Y = 28;

const inner = (p: Sheet) => ({ w: p.w - 2 * p.margin, h: p.h - 2 * p.margin });
const sized = (i: Item, k: number): Item => ({ ...i, w: i.w * k, h: i.h * k, s: i.s * k });

/**
 * Puts the grids on one area in their order, each near its mother (or, `near` off, in the first free
 * place), as long as they fit: the boxes of the first ones, in order.
 */
function fill(items: readonly Item[], w: number, h: number, k: number, near: boolean): Box[] {
	const gx = GAP_X * Math.min(1, k);
	const gy = GAP_Y * Math.min(1, k);
	const out: Box[] = [];
	const at = new Map<string, Box>();
	for (const it of items) {
		const m = near && it.mother ? at.get(it.mother) : undefined;
		// Beside or under each grid already there, at its edge or the area's.
		const spots = [{ x: 0, y: 0 }, ...out.flatMap((b) => [{ x: b.x + b.w + gx, y: b.y }, { x: b.x + b.w + gx, y: 0 }, { x: b.x, y: b.y + b.h + gy }, { x: 0, y: b.y + b.h + gy }])];
		let best: Box | null = null;
		let cost = Number.POSITIVE_INFINITY;
		for (const { x, y } of spots) {
			if (x + it.w > w + 0.01 || y + it.h > h + 0.01) continue;
			const c = m ? Math.abs(x - (m.x + m.w + gx)) + Math.abs(y - m.y) : y * 1e4 + x;
			if (c >= cost || out.some((b) => x < b.x + b.w + gx - 0.01 && x + it.w + gx - 0.01 > b.x && y < b.y + b.h + gy - 0.01 && y + it.h + gy - 0.01 > b.y)) continue;
			best = { x, y, w: it.w, h: it.h };
			cost = c;
		}
		if (!best) break;
		out.push(best);
		at.set(it.id, best);
	}
	return out;
}

/** The grids shared out: `count` sheets (0: as few as they need), at `size` times their own size. */
export function autoSplit(all: readonly Item[], paper: Sheet, count = 0, size = 1): { puts: Put[]; sheets: number; needed: number; size: number } {
	if (!all.length) return { puts: [], sheets: 0, needed: 0, size };
	const room = inner(paper);
	const plan = (k: number) => {
		const items = all.map((i) => {
			const big = sized(i, k);
			// A grid larger than a sheet by itself is made to fit it.
			return sized(big, Math.min(1, room.w / big.w, room.h / big.h));
		});
		const n = items.length;
		// The grids that fit on a sheet starting from each: one filling tells all the shorter ones too.
		const ways = items.map((_, i) => [true, false].map((near) => fill(items.slice(i), room.w, room.h, k, near)));
		const chunk = (i: number, j: number): Box[] | null => ways[i]!.find((w) => w.length >= j - i) ?? null;
		/** The first grid the sheet that ends before `j` can start from. */
		const from: number[] = [0];
		const least = [0];
		for (let j = 1; j <= n; j++) {
			let i = j;
			while (i > 0 && chunk(i - 1, j)) i--;
			from[j] = i;
			least[j] = Math.min(...least.slice(i, j)) + 1;
		}
		return { items, chunk, from, needed: least[n]! };
	};
	const most = Math.min(all.length, count || all.length);
	let k = size;
	let p = plan(k);
	const needed = p.needed;
	if (count && p.needed > most) {
		// Fewer sheets than the grids need: as big as they can be on that many.
		let low = size / 64;
		let high = size;
		for (let i = 0; i < 9; i++) {
			const mid = Math.sqrt(low * high);
			if (plan(mid).needed <= most) low = mid;
			else high = mid;
		}
		k = low;
		p = plan(k);
	}
	const { items, chunk, from } = p;
	const n = items.length;
	const sheets = count ? Math.max(p.needed, most) : p.needed;
	const load = items.map((i) => (i.w + GAP_X * k) * (i.h + GAP_Y * k));
	const sum = [0];
	for (const l of load) sum.push(sum[sum.length - 1]! + l);
	const mean = sum[n]! / sheets;
	const at = new Map(items.map((it, i) => [it.id, i]));
	// Evenly filled, and as few grids as can be away from their mothers.
	const cost = (i: number, j: number) => {
		let away = 0;
		for (let x = i; x < j; x++) {
			const m = items[x]!.mother;
			if (m !== undefined && at.has(m) && at.get(m)! < i) away++;
		}
		return ((sum[j]! - sum[i]!) / mean - 1) ** 2 + 0.12 * away;
	};
	let row = [0, ...Array<number>(n).fill(Number.POSITIVE_INFINITY)];
	const back: number[][] = [];
	for (let s = 1; s <= sheets; s++) {
		const next = Array<number>(n + 1).fill(Number.POSITIVE_INFINITY);
		const b = Array<number>(n + 1).fill(0);
		for (let j = s; j <= n; j++)
			for (let i = Math.max(from[j]!, s - 1); i < j; i++) {
				if (!Number.isFinite(row[i]!)) continue;
				const c = row[i]! + cost(i, j);
				if (c < next[j]!) [next[j], b[j]] = [c, i];
			}
		back.push(b);
		row = next;
	}
	const puts: Put[] = [];
	for (let s = sheets - 1, j = n; s >= 0; s--) {
		const i = back[s]![j]!;
		const boxes = chunk(i, j)!;
		for (let x = i; x < j; x++) {
			const b = boxes[x - i]!;
			puts.push({ id: items[x]!.id, sheet: s, x: paper.margin + b.x, y: sheetTop(s, paper) + paper.margin + b.y, s: items[x]!.s });
		}
		j = i;
	}
	return { puts: puts.reverse(), sheets, needed, size: k };
}

/** The map on one endless page: each grid's children in a column at its right, one under the other. */
export function tidy(items: readonly Item[]): Map<string, { x: number; y: number }> {
	const by = new Map(items.map((i) => [i.id, i]));
	const kids = new Map<string, Item[]>();
	for (const i of items) if (i.mother && by.has(i.mother)) kids.set(i.mother, [...(kids.get(i.mother) ?? []), i]);
	const out = new Map<string, { x: number; y: number }>();
	/** Places a branch from `y` down; where it ends. */
	const branch = (i: Item, x: number, y: number): number => {
		const own = kids.get(i.id) ?? [];
		let to = y;
		for (const c of own) to = branch(c, x + i.w + GAP_X * 1.6, to) + GAP_Y * 1.6;
		const high = own.length ? to - GAP_Y * 1.6 - y : 0;
		out.set(i.id, { x, y: y + Math.max(0, (high - i.h) / 2) });
		return y + Math.max(i.h, high);
	};
	let y = 0;
	for (const i of items) if (!i.mother || !by.has(i.mother)) y = branch(i, 0, y) + GAP_Y * 3;
	return out;
}

/** A cut line: down at x = `at`, or across at y = `at`, through the areas it was drawn over. */
export interface Cut {
	dir: "row" | "col";
	at: number;
	from: number;
	to: number;
}
/** A part of a cut line, as it is drawn: from edge to edge of an area. */
export interface Segment extends Box {
	cut: number;
}

/** The areas the cuts make of `page`, in reading order, and the lines between them. */
export function regions(page: Box, cuts: readonly Cut[]): { areas: Box[]; lines: Segment[] } {
	let areas = [page];
	const lines: Segment[] = [];
	cuts.forEach((c, n) => {
		areas = areas.flatMap((a) => {
			const down = c.dir === "col";
			const [lo, size, across, wide] = down ? [a.x, a.w, a.y, a.h] : [a.y, a.h, a.x, a.w];
			const over = Math.min(c.to, across + wide) - Math.max(c.from, across);
			if (c.at <= lo || c.at >= lo + size || over < wide * 0.25) return [a];
			lines.push(down ? { x: c.at, y: a.y, w: 0, h: a.h, cut: n } : { x: a.x, y: c.at, w: a.w, h: 0, cut: n });
			return down ? [{ ...a, w: c.at - a.x }, { ...a, x: c.at, w: a.x + a.w - c.at }] : [{ ...a, h: c.at - a.y }, { ...a, y: c.at, h: a.y + a.h - c.at }];
		});
	});
	return { areas, lines };
}

/** A cut beside the grids it would go through, when there is a side near enough. */
export function besideGrids(c: Cut, boxes: readonly Box[], reach: number): Cut {
	const down = c.dir === "col";
	const near = boxes.filter((b) => (down ? b.y < c.to && b.y + b.h > c.from : b.x < c.to && b.x + b.w > c.from)).map((b) => (down ? [b.x, b.x + b.w] : [b.y, b.y + b.h]) as [number, number]);
	const free = (at: number) => !near.some(([a, b]) => at > a && at < b);
	if (free(c.at)) return c;
	const spots = near.flatMap(([a, b]) => [a - 8, b + 8]).filter((at) => free(at) && Math.abs(at - c.at) <= reach);
	return spots.length ? { ...c, at: spots.reduce((x, y) => (Math.abs(y - c.at) < Math.abs(x - c.at) ? y : x)) } : c;
}

/** The area a grid is in: the one its middle is in. */
export const areaOf = (b: Box, areas: readonly Box[]): number => areas.findIndex((a) => b.x + b.w / 2 >= a.x && b.x + b.w / 2 < a.x + a.w && b.y + b.h / 2 >= a.y && b.y + b.h / 2 < a.y + a.h);

/**
 * Each area with grids becomes a sheet, its grids arranged as they are. Too big for it: smaller
 * (`shrink`), or at their size on as many sheets as they need.
 */
export function sheetsOf(items: readonly (Item & { x: number; y: number })[], areas: readonly Box[], paper: Sheet, shrink: boolean): { puts: Put[]; sheets: number } {
	const room = inner(paper);
	const puts: Put[] = [];
	let sheet = 0;
	const by = areas.map(() => [] as (Item & { x: number; y: number })[]);
	for (const i of items) (by[areaOf(i, areas)] ?? by[0]!).push(i);
	for (const own of by) {
		if (!own.length) continue;
		const x = Math.min(...own.map((i) => i.x));
		const y = Math.min(...own.map((i) => i.y));
		const w = Math.max(...own.map((i) => i.x + i.w)) - x;
		const h = Math.max(...own.map((i) => i.y + i.h)) - y;
		const k = Math.min(1, room.w / w, room.h / h);
		if (k < 1 && !shrink) {
			const more = autoSplit(own, paper);
			for (const p of more.puts) puts.push({ ...p, sheet: p.sheet + sheet, y: p.y + sheetTop(sheet, paper) });
			sheet += more.sheets;
			continue;
		}
		// In the middle of the sheet's width, at its top.
		const left = paper.margin + (room.w - w * k) / 2;
		for (const i of own) puts.push({ id: i.id, sheet, x: left + (i.x - x) * k, y: sheetTop(sheet, paper) + paper.margin + (i.y - y) * k, s: i.s * k });
		sheet++;
	}
	return { puts, sheets: sheet };
}

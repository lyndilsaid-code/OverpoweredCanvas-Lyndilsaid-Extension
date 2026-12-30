/**
 * Grid pages (23 Dec spec, session 14): where grids go on the sheets. Pure geometry: sheets are
 * stacked from the top with a gap; a grid never lies across a sheet's edge (pushed past it, it
 * starts the next sheet, joined to its mother by a page link instead of a connector).
 */
import type { GridPlace, SheetSide } from "../../data/schema";

export type GridMode = "sheets" | "endless";

export interface Sheet {
	w: number;
	h: number;
	gap: number;
	margin: number;
}

/** A4 at 96 px per inch, portrait. */
export const A4: Sheet = { w: 794, h: 1123, gap: 48, margin: 36 };

export interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** The sheet a point is on (0 for the endless page). */
export function sheetAt(y: number, mode: GridMode, s: Sheet = A4): number {
	return mode === "endless" ? 0 : Math.max(0, Math.floor((y + s.gap / 2) / (s.h + s.gap)));
}

/** The top of a sheet. */
export const sheetTop = (k: number, s: Sheet = A4): number => k * (s.h + s.gap);

/** How much of a grid goes over a sheet's side before it is on the next sheet. */
const PAST = 0.35;

/**
 * A grid dropped at `b`: on sheets it stays inside one sheet's margins. Past the bottom edge, or for
 * a good part past the right or left one, it goes to the next sheet; less than that, it is pushed in.
 */
export function snap(b: Box, mode: GridMode, s: Sheet = A4): { x: number; y: number } {
	if (mode === "endless") return { x: b.x, y: b.y };
	let k = sheetAt(b.y, mode, s);
	const top = sheetTop(k, s);
	let x = Math.max(s.margin, b.x);
	let y = Math.max(top + s.margin, b.y);
	const right = s.w - s.margin;
	const bottom = top + s.h - s.margin;
	// A grid wider than the sheet stays at the left margin.
	if (b.w <= right - s.margin && (x + b.w - right > b.w * PAST || -b.x > b.w * PAST)) return { x: s.margin, y: sheetTop(k + 1, s) + s.margin };
	if (x + b.w > right + 1) x = Math.max(s.margin, right - b.w);
	if (y + b.h > bottom + 1 && y > top + s.margin + 1) {
		k++;
		y = sheetTop(k, s) + s.margin;
	}
	return { x, y };
}

/** How many sheets the grids need (one more, empty, to drop into). */
export function sheetCount(boxes: readonly Box[], mode: GridMode, s: Sheet = A4): number {
	if (mode === "endless") return 1;
	let last = 0;
	for (const b of boxes) last = Math.max(last, sheetAt(b.y, mode, s));
	return last + 2;
}

/**
 * A place for a child grid with no place yet: to the right of its mother, below the children
 * already placed there; on sheets, when it does not fit to the right, under the mother.
 */
export function placeNear(mother: Box, size: { w: number; h: number }, taken: readonly Box[], mode: GridMode, s: Sheet = A4, k = 1): { x: number; y: number } {
	// Small grids stand closer together (`k`: how big the grid is drawn).
	const near = Math.min(1, k);
	const gapX = 56 * near;
	const gapY = 24 * near;
	const by = 8 * near;
	const free = (b: Box) => !taken.some((t) => b.x < t.x + t.w + by && b.x + b.w + by > t.x && b.y < t.y + t.h + by && b.y + b.h + by > t.y);
	const right = { x: mother.x + mother.w + gapX, y: mother.y, w: size.w, h: size.h };
	const fitsRight = mode === "endless" || right.x + size.w <= s.w - s.margin;
	let b: Box = fitsRight ? right : { x: mother.x, y: mother.y + mother.h + gapY, w: size.w, h: size.h };
	for (let i = 0; i < 400 && !free(b); i++) b = { ...b, y: b.y + gapY + by };
	return snap(b, mode, s);
}

/** Pushed down (and on to the next sheet) until it covers no other grid. */
export function pushClear(b: Box, taken: readonly Box[], mode: GridMode, s: Sheet = A4, k = 1): { x: number; y: number } {
	const gap = 24 * Math.min(1, k);
	let at = snap(b, mode, s);
	for (let i = 0; i < 400; i++) {
		const hit = taken.find((t) => at.x < t.x + t.w && at.x + b.w > t.x && at.y < t.y + t.h && at.y + b.h > t.y);
		if (!hit) break;
		at = snap({ ...b, x: at.x, y: hit.y + hit.h + gap }, mode, s);
	}
	return at;
}

/** How big a grid of natural size `w` x `h` is drawn when no size was chosen: as its mother grid, never wider or taller than a sheet. */
export function fitGrid(w: number, h: number, mother: number, mode: GridMode, s: Sheet = A4): number {
	if (mode === "endless" || !w || !h) return mother;
	return Math.min(mother, (s.w - 2 * s.margin) / w, (s.h - 2 * s.margin) / h);
}

/** A grid's line thickness: its own, else its mother grid's, else the default. */
export function borderOf(id: string, motherOf: (id: string) => string | undefined, grids: Readonly<Record<string, GridPlace>>, base: number): number {
	const seen = new Set<string>();
	for (let at: string | undefined = id; at && !seen.has(at); at = motherOf(at)) {
		seen.add(at);
		const own = grids[at]?.border;
		if (own !== undefined) return own;
	}
	return base;
}

/**
 * The connector from a cell to its child's grid: it leaves the mother grid at the edge that faces the
 * child. A child below it, with another grid in between, is reached around the side nearer to the cell,
 * each such connector in a `lane` of its own.
 */
export function connector(cell: Box, mother: Box, child: Box, others: readonly Box[], lane = 0): { from: { x: number; y: number }; to: { x: number; y: number }; d: string; around: boolean } {
	const cx = cell.x + cell.w / 2;
	const cy = cell.y + cell.h / 2;
	const top = child.y + Math.min(child.h / 2, 18);
	const curve = (a: { x: number; y: number }, b: { x: number; y: number }, c1: { x: number; y: number }, c2: { x: number; y: number }) => ({ from: a, to: b, around: false, d: `M${a.x} ${a.y} C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${b.x} ${b.y}` });
	const right = mother.x + mother.w;
	if (child.x >= right || child.x + child.w <= mother.x) {
		const out = child.x >= right ? 1 : -1;
		const a = { x: out > 0 ? right : mother.x, y: cy };
		const b = { x: out > 0 ? child.x : child.x + child.w, y: top };
		const bend = Math.max(24, Math.abs(b.x - a.x) / 2) * out;
		return curve(a, b, { x: a.x + bend, y: a.y }, { x: b.x - bend, y: b.y });
	}
	const bottom = mother.y + mother.h;
	const below = child.y >= bottom;
	const a = { x: cx, y: below ? bottom : mother.y };
	const b = { x: Math.min(child.x + child.w - 12, Math.max(child.x + 12, cx)), y: below ? child.y : child.y + child.h };
	const [y1, y2] = below ? [a.y, b.y] : [b.y, a.y];
	const [x1, x2] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
	if (!others.some((o) => o.x < x2 && o.x + o.w > x1 && o.y < y2 && o.y + o.h > y1)) {
		const bend = (b.y - a.y) / 2;
		return curve(a, b, { x: a.x, y: a.y + bend }, { x: b.x, y: b.y - bend });
	}
	// Around the side: past everything in between.
	const away = 10 + (lane % 4) * 6;
	const out = cx > mother.x + mother.w / 2 ? 1 : -1;
	const between = [mother, child, ...others.filter((o) => o.y < y2 && o.y + o.h > y1)];
	const side = out > 0 ? Math.max(...between.map((o) => o.x + o.w)) + away : Math.min(...between.map((o) => o.x)) - away;
	const from = { x: out > 0 ? right : mother.x, y: cy };
	const to = { x: out > 0 ? child.x + child.w : child.x, y: top };
	const r = 8 * Math.sign(to.y - from.y || 1);
	return { from, to, around: true, d: `M${from.x} ${from.y} H${side - 8 * out} Q${side} ${from.y} ${side} ${from.y + r} V${to.y - r} Q${side} ${to.y} ${side - 8 * out} ${to.y} H${to.x}` };
}

/** The sheet's own box. */
export const sheetBox = (k: number, s: Sheet = A4): Box => ({ x: 0, y: sheetTop(k, s), w: s.w, h: s.h });

export const OPPOSITE: Record<SheetSide, SheetSide> = { right: "left", left: "right", top: "bottom", bottom: "top" };
const SIDES: readonly SheetSide[] = ["right", "bottom", "left", "top"];

type Pt = { x: number; y: number };

/** A connector's path (M L H V C Q) as points. */
export function flatten(d: string): Pt[] {
	const out: Pt[] = [];
	for (const [, cmd, args] of d.matchAll(/([MLHVCQ])([^MLHVCQ]*)/g)) {
		const n = (args!.match(/-?[\d.]+(?:e-?\d+)?/g) ?? []).map(Number);
		const at = out[out.length - 1] ?? { x: 0, y: 0 };
		if (cmd === "H") out.push({ x: n[0]!, y: at.y });
		else if (cmd === "V") out.push({ x: at.x, y: n[0]! });
		else if (cmd === "M" || cmd === "L") out.push({ x: n[0]!, y: n[1]! });
		else {
			const [a, b, c] = cmd === "C" ? [{ x: n[0]!, y: n[1]! }, { x: n[2]!, y: n[3]! }, { x: n[4]!, y: n[5]! }] : [{ x: n[0]!, y: n[1]! }, { x: n[0]!, y: n[1]! }, { x: n[2]!, y: n[3]! }];
			for (let i = 1; i <= 12; i++) {
				const t = i / 12;
				const u = 1 - t;
				const v = (k: "x" | "y") => u * u * u * at[k] + 3 * u * u * t * a[k] + 3 * u * t * t * b[k] + t * t * t * c[k];
				out.push({ x: v("x"), y: v("y") });
			}
		}
	}
	return out;
}

/** A path (M L H V C Q) at another place and size: every point p becomes (p - from) * z. */
export function mapPath(d: string, z: number, from: Pt = { x: 0, y: 0 }): string {
	const n = (v: number) => String(Number(v.toPrecision(9)));
	return d.replace(/([MLHVCQ])([^MLHVCQ]*)/g, (_all, cmd: string, args: string) => {
		const v = (args.match(/-?[\d.]+(?:e-?\d+)?/g) ?? []).map(Number);
		return `${cmd}${v.map((a, i) => n((a - (cmd === "V" || (cmd !== "H" && i % 2) ? from.y : from.x)) * z)).join(" ")} `;
	}).trim();
}

/** A connector for grids drawn at `k` times their size: its bends and lanes as small as they are. */
export function scaledConnector(k: number, cell: Box, mother: Box, child: Box, others: readonly Box[], lane = 0): { d: string; around: boolean } {
	const small = (b: Box): Box => ({ x: b.x / k, y: b.y / k, w: b.w / k, h: b.h / k });
	const { d, around } = connector(small(cell), small(mother), small(child), others.map(small), lane);
	return { d: mapPath(d, k), around };
}

/** Two connectors cross (sharing an end is not crossing). */
export function crosses(a: readonly Pt[], b: readonly Pt[]): boolean {
	const side = (p: Pt, q: Pt, r: Pt) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
	for (let i = 1; i < a.length; i++)
		for (let j = 1; j < b.length; j++) {
			const [p, q, r, s] = [a[i - 1]!, a[i]!, b[j - 1]!, b[j]!];
			if (side(p, q, r) * side(p, q, s) < 0 && side(r, s, p) * side(r, s, q) < 0) return true;
		}
	return false;
}

/**
 * The part of a connector on one sheet, when it goes on on another (as in handwriting): from the
 * edge of `box` (a grid) by `cell` to a link ON the sheet's edge. The side asked for comes first; a
 * cell away from that side is left from its own edge of the grid, so it is clear which one the
 * connector belongs to. Where other grids or connectors (`lines`) are in the way, a free way round
 * them, else another side. Links already on that sheet (`used`) keep `room` between them.
 */
export function edgeRoute(cell: Box, box: Box, sheet: Box, others: readonly Box[], side: SheetSide, used: readonly Pt[], room: number, lines: readonly (readonly Pt[])[] = []): { side: SheetSide; at: Pt; d: string; free: boolean } {
	const pad = room / 4;
	const hit = (x1: number, y1: number, x2: number, y2: number, all: readonly Box[]) => {
		const [l, r, t, b] = [Math.min(x1, x2) - pad, Math.max(x1, x2) + pad, Math.min(y1, y2) - pad, Math.max(y1, y2) + pad];
		return all.some((o) => o.x < r && o.x + o.w > l && o.y < b && o.y + o.h > t);
	};
	type Way = "beside" | "straight" | "own" | "round";
	const go = (want: SheetSide, how: Way) => {
		// Worked out as if it left through a side; for the top and bottom, x and y change places.
		const flat = want === "right" || want === "left";
		const turn = (b: Box): Box => (flat ? b : { x: b.y, y: b.x, w: b.h, h: b.w });
		const [c, g, p] = [turn(cell), turn(box), turn(sheet)];
		const all = others.map(turn);
		const out = want === "right" || want === "bottom" ? 1 : -1;
		const x0 = out > 0 ? g.x + g.w : g.x;
		const y0 = c.y + c.h / 2;
		const x1 = out > 0 ? p.x + p.w : p.x;
		const near = Math.max(room * 0.4, 6);
		const beside = Math.abs((out > 0 ? c.x + c.w : c.x) - x0) < near;
		const lanes = used.map((u) => (flat ? u : { x: u.y, y: u.x })).filter((u) => Math.abs(u.x - x1) < 1).map((u) => u.y);
		const taken = (y: number) => y < p.y + room * 0.6 || y > p.y + p.h - room * 0.6 || lanes.some((l) => Math.abs(l - y) < room * 1.15);
		const pt = (x: number, v: number) => (flat ? `${r2(x)} ${r2(v)}` : `${r2(v)} ${r2(x)}`);
		const done = (y: number, d: string) => {
			const pts = flatten(d);
			return lines.some((l) => crosses(l, pts)) ? null : { side: want, at: flat ? { x: x1, y } : { x: y, y: x1 }, d, free: true };
		};
		if (how === "own") {
			if (beside) return null;
			const cx = c.x + c.w / 2;
			for (const down of [1, -1]) {
				const edge = down > 0 ? g.y + g.h : g.y;
				if (Math.abs((down > 0 ? c.y + c.h : c.y) - edge) >= near) continue;
				const r = room * 0.3;
				for (let i = 0; i < 40; i++) {
					const y = edge + down * room * (0.7 + i * 0.3);
					if (taken(y)) continue;
					if (hit(cx, edge + down * (pad + 1), cx, y, all) || hit(cx, y, x1, y, all)) continue;
					const found = done(y, `M${pt(cx, edge)} L${pt(cx, y - down * r)} Q${pt(cx, y)} ${pt(cx + out * r, y)} L${pt(x1, y)}`);
					if (found) return found;
				}
			}
			return null;
		}
		if (how === "beside" && !beside) return null;
		const gutter = x0 + out * room * 0.5;
		const mid = (gutter + x1) / 2;
		for (let i = 0; i < 80; i++) {
			const y = y0 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * room * (how === "round" ? 0.6 : 0.3);
			if (taken(y)) continue;
			const straight = Math.abs(y - y0) <= room * 3;
			if (straight && hit(x0, y0, x1, y, all)) continue;
			if (!straight && (how !== "round" || hit(gutter, y0, gutter, y, all) || hit(gutter, y, x1, y, all))) continue;
			const found = done(y, straight ? `M${pt(x0, y0)} C${pt(mid, y0)} ${pt(mid, y)} ${pt(x1, y)}` : `M${pt(x0, y0)} L${pt(gutter, y0)} L${pt(gutter, y)} L${pt(x1, y)}`);
			if (found) return found;
		}
		return null;
	};
	const order = [side, ...SIDES.filter((x) => x !== side)];
	// First every way that leaves from the cell's own edge, then the others.
	const tries: [SheetSide, Way][] = [...order.flatMap((x): [SheetSide, Way][] => [[x, "own"], [x, "beside"]]), ...order.flatMap((x): [SheetSide, Way][] => [[x, "straight"], [x, "round"]])];
	for (const [want, how] of tries) {
		const found = go(want, how);
		if (found) return found;
	}
	// No free way: straight there, behind what is in between.
	const flat = side === "right" || side === "left";
	const m = { x: cell.x + cell.w / 2, y: cell.y + cell.h / 2 };
	const at = flat ? { x: side === "right" ? sheet.x + sheet.w : sheet.x, y: m.y } : { x: m.x, y: side === "bottom" ? sheet.y + sheet.h : sheet.y };
	const from = flat ? { x: side === "right" ? box.x + box.w : box.x, y: m.y } : { x: m.x, y: side === "bottom" ? box.y + box.h : box.y };
	return { side, at, free: false, d: `M${r2(from.x)} ${r2(from.y)} L${r2(at.x)} ${r2(at.y)}` };
}

const r2 = (v: number): number => Math.round(v * 1000) / 1000;

/**
 * A place on the sheets for a grid that came later: the free spot nearest to its mother on her sheet,
 * else on one of the next sheets, else at the top of a new one.
 */
export function placeFree(mother: Box, size: { w: number; h: number }, taken: readonly Box[], s: Sheet = A4, k = 1): { x: number; y: number } {
	const gap = 24 * Math.min(1, k);
	const first = sheetAt(mother.y, "sheets", s);
	const last = Math.max(first, ...taken.map((t) => sheetAt(t.y, "sheets", s)));
	for (let n = first; n <= last; n++) {
		const top = sheetTop(n, s) + s.margin;
		const on = taken.filter((t) => sheetAt(t.y, "sheets", s) === n);
		const xs = [s.margin, ...on.flatMap((t) => [t.x, t.x + t.w + gap])];
		const ys = [top, ...on.flatMap((t) => [t.y, t.y + t.h + gap])];
		let best: { x: number; y: number; far: number } | null = null;
		for (const x of xs)
			for (const y of ys) {
				if (x < s.margin - 0.1 || y < top - 0.1 || x + size.w > s.w - s.margin + 0.1 || y + size.h > top + s.h - 2 * s.margin + 0.1) continue;
				if (on.some((t) => x < t.x + t.w + gap - 0.1 && x + size.w + gap - 0.1 > t.x && y < t.y + t.h + gap - 0.1 && y + size.h + gap - 0.1 > t.y)) continue;
				const far = n === first ? Math.hypot(Math.max(0, x - mother.x - mother.w, mother.x - x - size.w), Math.max(0, y - mother.y - mother.h, mother.y - y - size.h)) + 0.01 * (x + y) : y * 10 + x;
				if (!best || far < best.far) best = { x, y, far };
			}
		if (best) return { x: best.x, y: best.y };
	}
	return { x: s.margin, y: sheetTop(last + 1, s) + s.margin };
}

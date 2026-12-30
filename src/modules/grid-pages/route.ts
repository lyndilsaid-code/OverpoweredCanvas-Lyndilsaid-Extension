/**
 * Connectors between grids that never cross and never run over a grid (30 Dec). Pure geometry.
 *
 * A straight or curved way is taken when it is free; else a way round is looked for along the edges
 * of the grids and of the connectors already there. The connectors of a map make a tree, so there
 * is always a way left between them; only where the gaps are too narrow can it fail.
 */
import type { SheetSide } from "../../data/schema";
import { crosses, flatten, type Box } from "./layout";

type Pt = { x: number; y: number };
type Dir = 0 | 1 | 2 | 3;
/** Right, down, left, up. */
const STEPS: readonly Pt[] = [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 }];

/** Where a way can start or end: the point, the way out of the box there, and what it costs to use it. */
export interface Port extends Pt {
	out: Dir;
	cost: number;
}

interface Line {
	pts: Pt[];
	l: number;
	t: number;
	r: number;
	b: number;
}

/** How many connectors (of the gap between them) a grid keeps room for around it. */
const ROOM = 5;

const r2 = (v: number): number => Math.round(v * 1000) / 1000;

function boundsOf(pts: readonly Pt[]): Omit<Line, "pts"> {
	let [l, t, r, b] = [Infinity, Infinity, -Infinity, -Infinity];
	for (const p of pts) {
		if (p.x < l) l = p.x;
		if (p.x > r) r = p.x;
		if (p.y < t) t = p.y;
		if (p.y > b) b = p.y;
	}
	return { l, t, r, b };
}

/** A path through these points with its corners rounded. */
export function rounded(pts: readonly Pt[], radius: number): string {
	const p = pts.filter((q, i) => !i || Math.hypot(q.x - pts[i - 1]!.x, q.y - pts[i - 1]!.y) > 1e-6);
	let d = `M${r2(p[0]!.x)} ${r2(p[0]!.y)}`;
	for (let i = 1; i < p.length - 1; i++) {
		const [a, q, c] = [p[i - 1]!, p[i]!, p[i + 1]!];
		const la = Math.hypot(q.x - a.x, q.y - a.y);
		const lc = Math.hypot(c.x - q.x, c.y - q.y);
		const r = Math.min(radius, la / 2, lc / 2);
		d += ` L${r2(q.x + ((a.x - q.x) / la) * r)} ${r2(q.y + ((a.y - q.y) / la) * r)} Q${r2(q.x)} ${r2(q.y)} ${r2(q.x + ((c.x - q.x) / lc) * r)} ${r2(q.y + ((c.y - q.y) / lc) * r)}`;
	}
	const end = p[p.length - 1]!;
	return p.length > 1 ? `${d} L${r2(end.x)} ${r2(end.y)}` : d;
}

/** The connectors drawn so far on one sheet (or the endless page), and the grids they must keep off. */
export class Ways {
	readonly lines: Line[] = [];

	constructor(private readonly boxes: readonly Box[]) {}

	add(d: string): void {
		const pts = flatten(d);
		this.lines.push({ pts, ...boundsOf(pts) });
	}

	points(): Pt[][] {
		return this.lines.map((l) => l.pts);
	}

	/** Whether a path crosses no connector, runs over no grid (the two it joins may be touched at its ends) and starts away from the others. */
	free(d: string, apart = 0): boolean {
		const pts = flatten(d);
		const b = boundsOf(pts);
		const from = pts[0]!;
		for (const l of this.lines) {
			if (apart && Math.hypot(l.pts[0]!.x - from.x, l.pts[0]!.y - from.y) < apart) return false;
			if (l.l <= b.r && l.r >= b.l && l.t <= b.b && l.b >= b.t && crosses(l.pts, pts)) return false;
		}
		for (const o of this.boxes) {
			if (o.x >= b.r || o.x + o.w <= b.l || o.y >= b.b || o.y + o.h <= b.t) continue;
			for (let i = 1; i < pts.length; i++) if (through(pts[i - 1]!, pts[i]!, o)) return false;
		}
		return true;
	}

	/**
	 * The shortest way with few turns from one of `from` to one of `to`, `gap` away from grids and other
	 * connectors, inside `room` when given. Null when there is none.
	 */
	round(from: readonly Port[], to: readonly Port[], gap: number, room?: Box): string | null {
		if (!from.length || !to.length) return null;
		const ends = boundsOf([...from, ...to]);
		// Near things first: most ways round are short.
		for (const reach of [Math.max(ends.r - ends.l, ends.b - ends.t) * 0.35 + gap * 12, Infinity]) {
			const area = { l: ends.l - reach, r: ends.r + reach, t: ends.t - reach, b: ends.b + reach };
			const d = this.search(from, to, gap, area, room);
			if (d) return d;
		}
		return null;
	}

	private search(from: readonly Port[], to: readonly Port[], gap: number, area: Omit<Line, "pts">, room?: Box): string | null {
		const near = (o: Omit<Line, "pts">) => o.l <= area.r && o.r >= area.l && o.t <= area.b && o.b >= area.t;
		const boxes = this.boxes.map((o) => ({ l: o.x, t: o.y, r: o.x + o.w, b: o.y + o.h })).filter(near);
		const lines = this.lines.filter(near);
		const xs: number[] = [];
		const ys: number[] = [];
		const must = { x: [] as number[], y: [] as number[] };
		for (const o of boxes) {
			xs.push(o.l - gap, o.l - ROOM * gap, o.r + gap, o.r + ROOM * gap);
			ys.push(o.t - gap, o.t - ROOM * gap, o.b + gap, o.b + ROOM * gap);
		}
		for (const l of lines)
			for (const [i, p] of l.pts.entries()) {
				// Curves have many points: the ends of their straight parts and a few between are enough.
				const [a, c] = [l.pts[i - 1], l.pts[i + 1]];
				const flat = (q?: Pt) => !q || Math.abs(q.x - p.x) < 1e-3 || Math.abs(q.y - p.y) < 1e-3;
				if (i % 4 && !flat(a) && !flat(c)) continue;
				xs.push(p.x - gap, p.x + gap);
				ys.push(p.y - gap, p.y + gap);
			}
		const stub = (p: Port): Pt => ({ x: p.x + STEPS[p.out]!.x * gap, y: p.y + STEPS[p.out]!.y * gap });
		for (const p of [...from, ...to]) {
			const s = stub(p);
			must.x.push(s.x);
			must.y.push(s.y);
		}
		/** In order, without those next to another; the ways in and out keep theirs. */
		const tidy = (v: number[], keep: number[], lo: number, hi: number) => {
			const all = [...v.map((a): [number, boolean] => [a, false]), ...keep.map((a): [number, boolean] => [a, true])].filter(([a]) => a >= lo && a <= hi).sort((a, b) => a[0] - b[0]);
			const out: number[] = [];
			let kept = true;
			for (const [a, own] of all) {
				const d = out.length ? a - out[out.length - 1]! : Infinity;
				if (d <= 1e-6) kept ||= own;
				else if (d > gap * 0.15 || (own && kept)) {
					out.push(a);
					kept = own;
				} else if (own) {
					out[out.length - 1] = a;
					kept = true;
				}
			}
			return out;
		};
		const X = tidy(xs, must.x, room ? room.x + gap / 2 : area.l, room ? room.x + room.w - gap / 2 : area.r);
		const Y = tidy(ys, must.y, room ? room.y + gap / 2 : area.t, room ? room.y + room.h - gap / 2 : area.b);
		const [nx, ny] = [X.length, Y.length];
		if (!nx || !ny || nx * ny > 3e6) return null;
		const pad = gap * 0.45;
		const blocked = (a: Pt, b: Pt): boolean => {
			const [l, r, t, d] = [Math.min(a.x, b.x) - pad, Math.max(a.x, b.x) + pad, Math.min(a.y, b.y) - pad, Math.max(a.y, b.y) + pad];
			for (const o of boxes) if (o.l < r && o.r > l && o.t < d && o.b > t) return true;
			for (const o of lines) {
				if (o.l >= r || o.r <= l || o.t >= d || o.b <= t) continue;
				for (let i = 1; i < o.pts.length; i++) if (inside(o.pts[i - 1]!, o.pts[i]!, l, t, r, d)) return true;
			}
			return false;
		};
		// Which steps between neighbouring spots are shut: marked from the obstacles, so looking is quick.
		const across = new Uint8Array(nx * ny);
		const down = new Uint8Array(nx * ny);
		const first = (v: number[], a: number): number => {
			let lo = 0;
			let hi = v.length;
			while (lo < hi) {
				const m = (lo + hi) >> 1;
				if (v[m]! <= a) lo = m + 1;
				else hi = m;
			}
			return lo;
		};
		// By a grid there is room for other connectors: a way right along it is a dear one.
		const dearAcross = new Uint8Array(nx * ny);
		const dearDown = new Uint8Array(nx * ny);
		const shutBy = (l: number, t: number, r: number, b: number, a = across, d = down, pad = gap * 0.45) => {
			const [i0, i1] = [first(X, l - pad), first(X, r + pad - 1e-9)];
			const [j0, j1] = [first(Y, t - pad), first(Y, b + pad - 1e-9)];
			for (let j = j0; j < j1; j++) for (let i = Math.max(0, i0 - 1); i < i1; i++) a[j * nx + i] = 1;
			for (let j = Math.max(0, j0 - 1); j < j1; j++) for (let i = i0; i < i1; i++) d[j * nx + i] = 1;
		};
		for (const o of boxes) {
			shutBy(o.l, o.t, o.r, o.b);
			shutBy(o.l, o.t, o.r, o.b, dearAcross, dearDown, gap * (ROOM - 0.5));
		}
		for (const o of lines)
			for (let i = 1; i < o.pts.length; i++) {
				const [a, b] = [o.pts[i - 1]!, o.pts[i]!];
				const n = Math.min(64, Math.max(1, Math.ceil(Math.min(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) / pad)));
				for (let k = 0; k < n; k++) {
					const [x1, y1, x2, y2] = [a.x + ((b.x - a.x) * k) / n, a.y + ((b.y - a.y) * k) / n, a.x + ((b.x - a.x) * (k + 1)) / n, a.y + ((b.y - a.y) * (k + 1)) / n];
					shutBy(Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2));
				}
			}
		/** The stub out of a box: only other boxes and connectors may stop it. */
		const stubFree = (p: Port): boolean => {
			const s = stub(p);
			const a = { x: p.x + STEPS[p.out]!.x * gap * 0.5, y: p.y + STEPS[p.out]!.y * gap * 0.5 };
			return !blocked(a, s) && this.lines.every((l) => Math.hypot(l.pts[0]!.x - p.x, l.pts[0]!.y - p.y) >= gap * 0.9 && Math.hypot(l.pts[l.pts.length - 1]!.x - p.x, l.pts[l.pts.length - 1]!.y - p.y) >= gap * 0.9);
		};
		const find = (v: number[], a: number): number => {
			let lo = 0;
			let hi = v.length - 1;
			while (lo < hi) {
				const m = (lo + hi) >> 1;
				if (v[m]! < a - 1e-6) lo = m + 1;
				else hi = m;
			}
			return Math.abs((v[lo] ?? Infinity) - a) < 1e-5 ? lo : -1;
		};
		const at = (p: Port): number => {
			const s = stub(p);
			const [i, j] = [find(X, s.x), find(Y, s.y)];
			return i < 0 || j < 0 ? -1 : j * nx + i;
		};
		const goals = new Map<number, Port[]>();
		for (const p of to) {
			const n = at(p);
			if (n >= 0 && stubFree(p)) goals.set(n, [...(goals.get(n) ?? []), p]);
		}
		if (!goals.size) return null;
		const g = [...goals.keys()].map((n) => ({ x: X[n % nx]!, y: Y[Math.floor(n / nx)]! }));
		const gb = boundsOf(g);
		const guess = (x: number, y: number) => Math.max(gb.l - x, 0, x - gb.r) + Math.max(gb.t - y, 0, y - gb.b);
		const turn = gap * 6;
		// One way to each spot, whichever way it is reached: a turn too many now and then, but quick.
		const best = new Map<number, number>();
		const facing = new Map<number, Dir>();
		const back = new Map<number, number>();
		const start = new Map<number, Port>();
		const heap = new Heap();
		for (const p of from) {
			const n = at(p);
			if (n < 0 || !stubFree(p)) continue;
			if ((best.get(n) ?? Infinity) <= p.cost) continue;
			best.set(n, p.cost);
			facing.set(n, p.out);
			start.set(n, p);
			heap.push(n, p.cost + guess(X[n % nx]!, Y[Math.floor(n / nx)]!));
		}
		let last = -1;
		let end: Port | null = null;
		let total = Infinity;
		for (let seen = 0; heap.size && seen < 400000; seen++) {
			const [n, f] = heap.pop();
			if (f >= total) break;
			const dir = facing.get(n)!;
			const cost = best.get(n)!;
			const [i, j] = [n % nx, Math.floor(n / nx)];
			if (f > cost + guess(X[i]!, Y[j]!) + 1e-6) continue;
			for (const p of goals.get(n) ?? []) {
				const into = ((p.out + 2) % 4) as Dir;
				if ((dir + 2) % 4 === into) continue;
				const c = cost + p.cost + (dir === into ? 0 : turn);
				if (c < total) [total, last, end] = [c, n, p];
			}
			for (const to of [0, 1, 2, 3] as const) {
				if ((to + 2) % 4 === dir) continue;
				const [a, b] = [i + STEPS[to]!.x, j + STEPS[to]!.y];
				if (a < 0 || b < 0 || a >= nx || b >= ny) continue;
				const m = b * nx + a;
				const step = Math.min(n, m);
				if ((to % 2 ? down : across)[step]) continue;
				const long = Math.abs(X[a]! - X[i]!) + Math.abs(Y[b]! - Y[j]!);
				const c = cost + long * ((to % 2 ? dearDown : dearAcross)[step] ? 1.6 : 1) + (to === dir ? 0 : turn);
				if (c >= (best.get(m) ?? Infinity)) continue;
				best.set(m, c);
				facing.set(m, to);
				back.set(m, n);
				start.delete(m);
				heap.push(m, c + guess(X[a]!, Y[b]!));
			}
		}
		if (!end) return null;
		const way: Pt[] = [];
		for (let n = last; ; n = back.get(n)!) {
			way.push({ x: X[n % nx]!, y: Y[Math.floor(n / nx)]! });
			const from = start.get(n);
			if (from) {
				way.push(from);
				break;
			}
		}
		way.reverse();
		way.push(end);
		// Only the corners.
		const corners = way.filter((p, i) => {
			const [a, c] = [way[i - 1], way[i + 1]];
			return !a || !c || Math.abs((p.x - a.x) * (c.y - p.y) - (p.y - a.y) * (c.x - p.x)) > 1e-6;
		});
		return rounded(corners, gap * 1.5);
	}
}

/** Whether a segment goes through the inside of a box (its edge may be touched). */
function through(a: Pt, b: Pt, o: Box): boolean {
	const e = Math.min(o.w, o.h) * 0.01 + 0.05;
	return inside(a, b, o.x + e, o.y + e, o.x + o.w - e, o.y + o.h - e);
}

/** Whether a segment goes through a rectangle (Liang–Barsky). */
function inside(a: Pt, b: Pt, l: number, t: number, r: number, d: number): boolean {
	let [t0, t1] = [0, 1];
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	for (const [p, q] of [[-dx, a.x - l], [dx, r - a.x], [-dy, a.y - t], [dy, d - a.y]] as const) {
		if (p === 0) {
			if (q <= 0) return false;
			continue;
		}
		const k = q / p;
		if (p < 0) t0 = Math.max(t0, k);
		else t1 = Math.min(t1, k);
		if (t0 >= t1) return false;
	}
	return true;
}

/** The smallest first. */
class Heap {
	private readonly keys: number[] = [];
	private readonly costs: number[] = [];

	get size(): number {
		return this.keys.length;
	}

	push(key: number, cost: number): void {
		let i = this.keys.length;
		this.keys.push(key);
		this.costs.push(cost);
		while (i) {
			const up = (i - 1) >> 1;
			if (this.costs[up]! <= cost) break;
			this.keys[i] = this.keys[up]!;
			this.costs[i] = this.costs[up]!;
			i = up;
		}
		this.keys[i] = key;
		this.costs[i] = cost;
	}

	pop(): [number, number] {
		const top: [number, number] = [this.keys[0]!, this.costs[0]!];
		const key = this.keys.pop()!;
		const cost = this.costs.pop()!;
		const n = this.keys.length;
		if (n) {
			let i = 0;
			for (;;) {
				let k = 2 * i + 1;
				if (k >= n) break;
				if (k + 1 < n && this.costs[k + 1]! < this.costs[k]!) k++;
				if (this.costs[k]! >= cost) break;
				this.keys[i] = this.keys[k]!;
				this.costs[i] = this.costs[k]!;
				i = k;
			}
			this.keys[i] = key;
			this.costs[i] = cost;
		}
		return top;
	}
}

/** Where a connector can leave a cell's grid: from the cell's own edge of the grid when it has one, else level with the cell. */
export function portsOut(cell: Box, box: Box, gap: number): Port[] {
	const near = Math.max(gap, 2);
	const spots = [0.5, 0.35, 0.65, 0.2, 0.8, 0.08, 0.92];
	const sides: [Dir, boolean][] = [
		[0, box.x + box.w - cell.x - cell.w < near],
		[1, box.y + box.h - cell.y - cell.h < near],
		[2, cell.x - box.x < near],
		[3, cell.y - box.y < near],
	];
	return sides.flatMap(([out, own]) =>
		spots.map((k, i): Port => ({
			x: out === 0 ? box.x + box.w : out === 2 ? box.x : cell.x + cell.w * k,
			y: out === 1 ? box.y + box.h : out === 3 ? box.y : cell.y + cell.h * k,
			out,
			cost: (own ? 0 : gap * 30) + i * gap * 0.5,
		})),
	);
}

/** Where a connector can come to a grid: by its title, at the left, the right or the top; else anywhere. */
export function portsIn(box: Box, title: number, gap: number): Port[] {
	const y = box.y + Math.min(box.h / 2, title);
	const side = (out: Dir, ys: number[], cost: number) => ys.map((v, i): Port => ({ x: out ? box.x : box.x + box.w, y: v, out, cost: cost + i * gap }));
	const low = [0.35, 0.6, 0.85].map((k) => box.y + box.h * k);
	return [
		...side(2, [y, ...low], 0),
		...side(0, [y, ...low], gap * 4),
		...[0.5, 0.25, 0.75, 0.1, 0.9].flatMap((k, i): Port[] => [{ x: box.x + box.w * k, y: box.y, out: 3, cost: gap * (2 + i) }, { x: box.x + box.w * k, y: box.y + box.h, out: 1, cost: gap * (12 + i) }]),
	];
}

const SIDES: readonly SheetSide[] = ["right", "bottom", "left", "top"];

/** How far a point is from a side of a sheet. */
export const edgeFar = (p: Pt, s: Box, side: SheetSide): number => Math.abs(side === "right" ? s.x + s.w - p.x : side === "left" ? p.x - s.x : side === "top" ? p.y - s.y : s.y + s.h - p.y);

/** Where a connector can reach a sheet's edge: `room` from the links already there; the side asked for costs least. */
export function portsEdge(sheet: Box, want: SheetSide, used: readonly Pt[], room: number, gap: number): Port[] {
	const step = Math.max(room * 0.6, sheet.h / 60);
	return SIDES.flatMap((side, out) => {
		const flat = side === "right" || side === "left";
		const long = flat ? sheet.h : sheet.w;
		const spots: Port[] = [];
		for (let v = room; v <= long - room; v += step) {
			const p = flat ? { x: side === "right" ? sheet.x + sheet.w : sheet.x, y: sheet.y + v } : { x: sheet.x + v, y: side === "bottom" ? sheet.y + sheet.h : sheet.y };
			if (used.every((u) => Math.hypot(u.x - p.x, u.y - p.y) >= room * 1.15)) spots.push({ ...p, out: ((out + 2) % 4) as Dir, cost: side === want ? 0 : gap * 6 });
		}
		return spots;
	});
}

export function lengthOf(d: string): number {
	const p = flatten(d);
	return p.reduce((n, q, i) => (i ? n + Math.hypot(q.x - p[i - 1]!.x, q.y - p[i - 1]!.y) : 0), 0);
}

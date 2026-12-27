/**
 * Rooms on several levels, as in an old library (27 Dec): galleries run round the walls one over the
 * other, a flight of stairs along the left wall leads from each to the next, and doors and furniture
 * stand on every level. Where one can stand, how one walks and climbs, and the solids of it.
 * Lengths are in widths of a card; a room's own axes: the middle of its floor, y up, -z its front wall.
 */
import type { Rgb } from "./boxes";
import { HUES } from "./city";
import type { Look } from "./themes";
import type { Kit } from "./shapes";

/** How far a gallery comes out of the wall. */
export const GALLERY = 1.05;
const SLAB = 0.09;
const RAIL = 0.34;
/** Higher than this is no step: it cannot be walked up or down. */
const STEP = 0.32;

export interface Levels {
	/** Of the room, in widths of a card. */
	wide: number;
	deep: number;
	/** The height of each level's floor; the first is 0. */
	ups: number[];
	/** Half the length of the stairs, which stand in the middle of the left wall. */
	run: number;
}
export interface Spot {
	x: number;
	z: number;
	up: number;
}

/** Shares a row out to at most `bins` groups, in order, as evenly as their lengths allow (pure). */
export function share<T>(row: readonly T[], bins: number, long: (t: T) => number): T[][] {
	const n = row.length;
	const m = Math.min(n, bins);
	if (!m) return [];
	const sum = [0];
	for (const t of row) sum.push(sum.at(-1)! + long(t));
	// best[k][i]: the first i things in k groups, the least sum of squares.
	const cut: number[][] = [];
	let best = sum.map((s, i) => (i ? s * s : Infinity));
	for (let k = 2; k <= m; k++) {
		const next = new Array<number>(n + 1).fill(Infinity);
		const at = new Array<number>(n + 1).fill(0);
		for (let i = k; i <= n; i++) for (let j = i - 1; j >= k - 1; j--) {
			const d = (sum[i]! - sum[j]!) ** 2;
			if (d >= next[i]!) break;
			if (best[j]! + d < next[i]! - 1e-9) [next[i], at[i]] = [best[j]! + d, j];
		}
		cut.push(at);
		best = next;
	}
	const out: T[][] = [];
	let end = n;
	for (let k = m; k > 1; k--) {
		const from = cut[k - 2]![end]!;
		out.unshift(row.slice(from, end));
		end = from;
	}
	out.unshift(row.slice(0, end));
	return out;
}

/** How many levels a room with so much on its walls has: a small one stays low. */
export const levelsFor = (long: number): number => (long < 3.5 ? 1 : long < 9.5 ? 2 : long < 20 ? 3 : 4);

const onStairs = (r: Levels, x: number, z: number): boolean => r.ups.length > 1 && x < -r.wide / 2 + GALLERY && Math.abs(z) < r.run;
const inRing = (r: Levels, x: number, z: number): boolean => Math.min(r.wide / 2 - Math.abs(x), r.deep / 2 - Math.abs(z)) < GALLERY;

/** The heights one can stand at over a point of the floor. */
export function floorsAt(r: Levels, x: number, z: number): number[] {
	if (r.ups.length < 2) return [0];
	if (onStairs(r, x, z)) return r.ups.slice(1).map((u, k) => r.ups[k]! + ((r.run - z) / (2 * r.run)) * (u - r.ups[k]!));
	return inRing(r, x, z) ? r.ups : [0];
}

const nearest = (all: readonly number[], up: number): number => all.reduce((a, b) => (Math.abs(b - up) < Math.abs(a - up) ? b : a));

/** Where one stands who floats at this place: on the floor there, or on the nearest gallery. */
export function settle(r: Levels, p: Spot): Spot {
	const here = nearest(floorsAt(r, p.x, p.z), p.up);
	if (r.ups.length < 2 || Math.abs(here - p.up) < 0.5) return { ...p, up: here };
	// Over the middle, at the height of a gallery: onto its nearest side (not the one with the stairs).
	const [w, d] = [r.wide / 2 - GALLERY + 0.12, r.deep / 2 - GALLERY + 0.12];
	const up = nearest(r.ups, p.up);
	const sides: Spot[] = [{ x: p.x, z: -d, up }, { x: w, z: p.z, up }, { x: p.x, z: d, up }];
	return sides.reduce((a, b) => (Math.hypot(b.x - p.x, b.z - p.z) < Math.hypot(a.x - p.x, a.z - p.z) ? b : a));
}

/** Walks from a place toward another as far as floor, stairs and railings let one, along them where they stand in the way. */
export function walk(r: Levels, from: Spot, x: number, z: number): Spot {
	let at = from;
	const n = Math.max(1, Math.ceil(Math.hypot(x - from.x, z - from.z) / 0.06));
	const [dx, dz] = [(x - from.x) / n, (z - from.z) / n];
	const go = (px: number, pz: number): Spot | null => {
		const up = nearest(floorsAt(r, px, pz), at.up);
		return Math.abs(up - at.up) < STEP ? { x: px, z: pz, up } : null;
	};
	for (let i = 0; i < n; i++) {
		const next = go(at.x + dx, at.z + dz) ?? go(at.x + dx, at.z) ?? go(at.x, at.z + dz);
		if (!next) break;
		at = next;
	}
	return at;
}

/** The first floor or step a line of sight comes down on (from `e`, going `dir`). */
export function floorSeen(r: Levels, e: Spot, dir: Spot): Spot | null {
	const d = 0.05 / (Math.hypot(dir.x, dir.up, dir.z) || 1);
	let p = e;
	for (let i = 0; i < 1200; i++) {
		const q = { x: p.x + dir.x * d, z: p.z + dir.z * d, up: p.up + dir.up * d };
		if (Math.abs(q.x) > r.wide / 2 || Math.abs(q.z) > r.deep / 2) return null;
		const steps = onStairs(r, q.x, q.z);
		for (const f of floorsAt(r, q.x, q.z)) {
			// The side of the steps, and the beam under them.
			if (steps && q.up < f && q.up > f - 0.22) return { ...q, up: f };
			if (p.up >= f && q.up < f) return { ...q, up: f };
			// From below: a gallery hides what is over it.
			if (p.up < f - SLAB && q.up >= f - SLAB) return null;
		}
		p = q;
	}
	return null;
}

/** Which level a place is on (on the stairs: the nearer one). */
export const levelOf = (r: Levels, p: Spot): number => r.ups.indexOf(nearest(r.ups, p.up));

/**
 * The places to pass from one to another on foot: round the galleries, which end at the stairs on
 * either side, and up or down them. Empty where one can walk straight there.
 */
export function wayTo(r: Levels, a: Spot, b: Spot): Spot[] {
	const [from, to] = [settle(r, a), settle(r, b)];
	const [k, l] = [levelOf(r, from), levelOf(r, to)];
	if (r.ups.length < 2 || (k === l && !k)) return [];
	const [w, d] = [r.wide / 2 - GALLERY / 2, r.deep / 2 - GALLERY / 2];
	// The gallery from the top of the stairs to the foot of the next ones.
	const ring = (up: number): Spot[] => [{ x: -w, z: -d, up }, { x: w, z: -d, up }, { x: w, z: d, up }, { x: -w, z: d, up }];
	/** How far along the ring: which of its sides, and the part of it. */
	const along = (p: Spot): number => {
		const sides = [
			{ off: Math.abs(p.z + r.deep / 2), t: (p.x + w) / (2 * w) },
			{ off: Math.abs(p.x - r.wide / 2), t: 1 + (p.z + d) / (2 * d) },
			{ off: Math.abs(p.z - r.deep / 2), t: 2 + (w - p.x) / (2 * w) },
		];
		if (p.x < -r.wide / 2 + GALLERY) return p.z < 0 ? 0 : 3;
		return Math.max(0, Math.min(3, sides.reduce((x, y) => (y.off < x.off ? y : x)).t));
	};
	const round = (up: number, s: number, t: number): Spot[] => {
		const c = ring(up).filter((_, i) => i > Math.min(s, t) + 1e-6 && i < Math.max(s, t) - 1e-6);
		return s < t ? c : c.reverse();
	};
	// On the floor: to the foot of the stairs from before it, not through them.
	const foot = [{ x: -r.wide / 2 + GALLERY * 1.5, z: d, up: 0 }, { x: -w, z: d, up: 0 }];
	const [low, high] = [Math.min(k, l), Math.max(k, l)];
	const [p, q] = k <= l ? [from, to] : [to, from];
	const out: Spot[] = [];
	if (low === high) out.push(p, ...round(r.ups[low]!, along(p), along(q)), q);
	else {
		out.push(p);
		for (let i = low; i < high; i++) {
			if (!i) out.push(...(p.x < -r.wide / 2 + GALLERY && p.z < 0 ? [{ x: foot[0]!.x, z: p.z, up: 0 }] : []), ...foot);
			else out.push(...round(r.ups[i]!, i === low ? along(p) : 0, 3), ring(r.ups[i]!)[3]!);
			out.push({ x: -w, z: r.run, up: r.ups[i]! }, { x: -w, z: -r.run, up: r.ups[i + 1]! }, ring(r.ups[i + 1]!)[0]!);
		}
		out.push(...round(r.ups[high]!, 0, along(q)), q);
	}
	return k <= l ? out : out.reverse();
}

// ---------- what is drawn ----------

const WOODS: Rgb[] = [[0.55, 0.32, 0.26], [0.3, 0.4, 0.46], [0.42, 0.46, 0.32], [0.62, 0.52, 0.36], [0.42, 0.32, 0.42]];

/** A case of books against a wall (the kit stands before it, looking into the room). */
export function bookWall(kit: Kit, wide: number, low: (u: number) => number, high: number, wood: Rgb, seed: number): void {
	const cols = Math.max(1, Math.round(wide / 0.55));
	const w = wide / cols;
	for (let i = 0; i < cols; i++) {
		const u = -wide / 2 + (i + 0.5) * w;
		const from = low(u) + 0.02;
		const rows = Math.floor((high - from) / 0.3);
		if (rows < 1) continue;
		const h = (high - from) / rows;
		kit.box(u, from, 0.01, w, high - from, 0.02, [wood[0] * 0.7, wood[1] * 0.7, wood[2] * 0.7]);
		for (const x of [-1, 1]) kit.box(u + (x * w) / 2, from, 0.08, 0.03, high - from, 0.16, wood);
		for (let j = 0; j <= rows; j++) kit.box(u, from + j * h - 0.02, 0.08, w, 0.025, 0.16, wood);
		for (let j = 0; j < rows; j++) {
			let x = -w / 2 + 0.04;
			for (let k = 0; x < w / 2 - 0.1; k++) {
				const s = (seed + i * 7 + j * 13 + k * 5) % 11;
				const thick = 0.045 + (s % 4) * 0.012;
				if (s !== 3) kit.box(u + x + thick / 2, from + j * h, 0.07, thick - 0.006, h * (0.6 + (s % 3) * 0.1), 0.1, WOODS[(s + k) % WOODS.length]!);
				x += thick;
			}
		}
	}
}

/** The galleries, their railings and the stairs (the kit stands in the middle of the floor, at one unit to a card). */
export function drawLevels(kit: Kit, r: Levels, look: Look): void {
	if (r.ups.length < 2) return;
	const { wide, deep, ups, run } = r;
	const g = GALLERY;
	const [ix, iz] = [wide / 2 - g, deep / 2 - g];
	const last = ups.length - 1;
	const flight = (up: number, x: number) => {
		// A railing's posts and rail from one end to the other.
		kit.box(x, up + RAIL - 0.03, 0, 0.05, 0.04, 2 * iz, look.other);
	};
	for (let k = 1; k <= last; k++) {
		const up = ups[k]!;
		const slab = (x: number, z: number, w: number, d: number) => w > 0.01 && d > 0.01 && kit.box(x, up - SLAB, z, w, SLAB, d, look.other, look.floor);
		slab(0, -(iz + g / 2), wide, g);
		slab(0, iz + g / 2, wide, g);
		slab(ix + g / 2, 0, g, 2 * iz);
		const part = iz - run;
		for (const e of [-1, 1]) slab(-(ix + g / 2), e * (run + part / 2), g, part);
		const posts = (x0: number, z0: number, x1: number, z1: number) => {
			const n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / 0.24));
			for (let i = 0; i <= n; i++) kit.box(x0 + ((x1 - x0) * i) / n, up, z0 + ((z1 - z0) * i) / n, 0.022, RAIL, 0.022, look.other);
		};
		for (const e of [-1, 1]) {
			posts(-ix, e * iz, ix, e * iz);
			kit.box(0, up + RAIL - 0.03, e * iz, 2 * ix, 0.04, 0.05, look.other);
			// Beside the stairs the gallery stops: a railing where it does.
			if (part > 0.05) {
				posts(-ix, e * run, -ix, e * iz);
				kit.box(-ix, up + RAIL - 0.03, e * (run + part / 2), 0.05, 0.04, part, look.other);
			}
		}
		posts(ix, -iz, ix, iz);
		flight(up, ix);
		if (k === last) {
			// Over the foot of the last stairs one could fall.
			posts(-wide / 2 + 0.03, run, -ix, run);
			kit.box(-(ix + g / 2), up + RAIL - 0.03, run, g, 0.04, 0.05, look.other);
		}
	}
	for (const [x, z] of [[-ix, -iz], [ix, -iz], [ix, iz], [-ix, iz]] as const) kit.drum(x, 0, z, 0.04, 0.035, ups[last]!, look.other, 8);
	for (let k = 0; k < last; k++) {
		const [a, b] = [ups[k]!, ups[k + 1]!];
		const n = Math.max(4, Math.round((b - a) / 0.14));
		for (let i = 0; i < n; i++) {
			const z = run - ((i + 0.5) * 2 * run) / n;
			const top = a + ((b - a) * (i + 1)) / n;
			kit.box(-(ix + g / 2), top - 0.06, z, g - 0.04, 0.06, (2 * run) / n + 0.004, look.other, look.floor);
			if (i % 2) kit.box(-ix, top - 0.05, z, 0.022, RAIL, 0.022, look.other);
		}
		// The handrail and the beam under the steps, in one line with the climb.
		const beam = (x: number, w: number, low: number, h: number) => {
			const at = (y: number) => [[x - w, a + y, run], [x + w, a + y, run], [x + w, b + y, -run], [x - w, b + y, -run]] as const;
			kit.loft(at(low), at(low + h), look.other);
		};
		beam(-ix, 0.025, RAIL - 0.02, 0.045);
		beam(-ix, 0.02, -0.2, 0.24);
	}
}

/** Paler, quieter colors: still told apart, nothing that glares. */
export function calm(c: Rgb): Rgb {
	const grey = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
	const soft = (v: number) => {
		const s = grey + (v - grey) * 0.45;
		return s + (0.72 - s) * 0.22;
	};
	return [soft(c[0]), soft(c[1]), soft(c[2])];
}

export const bookSeed = (id: string): number => [...id].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 997, 7) % HUES.length;

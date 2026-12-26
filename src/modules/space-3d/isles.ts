/**
 * Places joined by bridges: every card with children stands on an island of its own, its children's
 * islands round it on the side their card looks at. The citadel and the furnished rooms stand on them.
 * Pure math, and the shapes of an island and a bridge.
 */
import type { Rgb } from "./boxes";
import type { Vec3 } from "./layout";
import type { Kit } from "./shapes";

export interface Bridge {
	/** From the mother's island to the card's own. */
	a: Vec3;
	b: Vec3;
	/** The way it goes on the plan, and along its deck. */
	way: Vec3;
	down: Vec3;
}

interface Disc {
	/** Its radius with all that hangs on it, and its own island's place in there. */
	r: number;
	x: number;
	z: number;
	kids: { id: string; x: number; z: number }[];
	/** The direction in which its mother's bridge was taken to come. */
	from: number;
}

/** The smallest circle round circles (near enough). */
export function around(discs: readonly { x: number; z: number; r: number }[]): { x: number; z: number; r: number } {
	const c = { x: 0, z: 0 };
	const far = () => discs.reduce((a, d) => (Math.hypot(d.x - c.x, d.z - c.z) + d.r > Math.hypot(a.x - c.x, a.z - c.z) + a.r ? d : a));
	for (let i = 1; i <= 60; i++) {
		const d = far();
		c.x += (d.x - c.x) / (i + 1);
		c.z += (d.z - c.z) / (i + 1);
	}
	const d = far();
	return { ...c, r: Math.hypot(d.x - c.x, d.z - c.z) + d.r };
}

/**
 * Directions for sectors of half-angles `h`, each as near as it can be to the one it wants (`t`, rising),
 * none over another, in the same order, all between `lo` and `hi` (which hold them).
 */
export function spread(t: readonly number[], h: readonly number[], lo: number, hi: number): number[] {
	const n = t.length;
	if (!n) return [];
	// Without the room each takes, the wish is a rising row: neighbors that clash share their mean.
	const at: number[] = [0];
	for (let i = 1; i < n; i++) at.push(at[i - 1]! + h[i - 1]! + h[i]!);
	const runs: { sum: number; n: number }[] = [];
	for (let i = 0; i < n; i++) {
		runs.push({ sum: t[i]! - at[i]!, n: 1 });
		while (runs.length > 1 && runs.at(-2)!.sum / runs.at(-2)!.n > runs.at(-1)!.sum / runs.at(-1)!.n) {
			const b = runs.pop()!;
			const a = runs.at(-1)!;
			a.sum += b.sum;
			a.n += b.n;
		}
	}
	const [least, most] = [lo + h[0]!, hi - h[n - 1]! - at[n - 1]!];
	return runs.flatMap((r) => Array.from({ length: r.n }, () => Math.max(least, Math.min(most, r.sum / r.n)))).map((v, i) => v + at[i]!);
}

const turned = (p: { x: number; z: number }, by: number) => ({ x: p.x * Math.cos(by) + p.z * Math.sin(by), z: p.z * Math.cos(by) - p.x * Math.sin(by) });

export interface IslandOptions {
	/** Every card with an island, mothers first; `tops`: those with no mother. */
	list: readonly string[];
	tops: readonly string[];
	/** Its children with an island. */
	kids(id: string): readonly string[];
	radius(id: string): number;
	/** The direction from its mother's island that a card looks at (atan2(x, z)). */
	facing: ReadonlyMap<string, number>;
	/** Width of a card: the measure of the gaps. */
	card: number;
	level(id: string): number;
}

/** Where each island stands (its upper side), and the bridge to each but the first ones. No bridge meets another island. */
export function islands(o: IslandOptions): { at: Map<string, Vec3>; bridges: Map<string, Bridge> } {
	const gap = o.card * 1.1;
	/** Each level lies lower than the one before it, down from the first card. */
	const step = o.card * 0.7;
	const discs = new Map<string, Disc>();
	for (const id of [...o.list].reverse()) {
		const own = o.radius(id);
		const kids = o.kids(id);
		if (!kids.length) {
			discs.set(id, { r: own, x: 0, z: 0, kids: [], from: o.facing.get(id) ?? 0 });
			continue;
		}
		const rs = kids.map((k) => discs.get(k)!.r + gap / 2);
		const near = rs.map((r) => own + gap / 2 + r);
		const angles = (d: number) => rs.map((r, i) => Math.asin(Math.min(1, r / Math.max(d, near[i]!))));
		// The nearest ring on which all of them have a sector of their own, so no bridge meets another building.
		let [lo, hi] = [0, Math.max(...near)];
		// Free: the way its own mother's bridge comes in.
		const from = o.facing.get(id);
		const free = from === undefined ? 0 : Math.asin(Math.min(1, (o.card * 0.6) / own));
		const start = from === undefined ? -Math.PI / 4 : from + Math.PI;
		const fits = (d: number) => angles(d).reduce((a, b) => a + b, 0) <= Math.PI - free;
		while (!fits(hi)) hi *= 1.5;
		if (fits(lo)) hi = lo;
		for (let i = 0; i < 30 && hi - lo > 1; i++) fits((lo + hi) / 2) ? (hi = (lo + hi) / 2) : (lo = (lo + hi) / 2);
		// Each before the side of the building its card is on.
		const round = (a: number) => (((a - start) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
		const want = kids.map((k) => round(o.facing.get(k)!));
		const row = kids.map((_, i) => i).sort((a, b) => want[a]! - want[b]!);
		const hs = angles(hi);
		const dirs: number[] = [];
		spread(row.map((i) => want[i]!), row.map((i) => hs[i]!), free, Math.PI * 2 - free).forEach((v, i) => (dirs[row[i]!] = v + start));
		const at = kids.map((k, i) => {
			const d = Math.max(hi, near[i]!);
			return { id: k, x: Math.sin(dirs[i]!) * d, z: Math.cos(dirs[i]!) * d };
		});
		const c = around([{ x: 0, z: 0, r: own }, ...at.map((k) => ({ x: k.x, z: k.z, r: discs.get(k.id)!.r }))]);
		discs.set(id, { r: c.r, x: -c.x, z: -c.z, kids: at, from: from ?? 0 });
	}

	const out = new Map<string, Vec3>();
	const bridges = new Map<string, Bridge>();
	// Several first cards: their groups side by side.
	let x = 0;
	const todo = o.tops.map((id, i) => {
		const d = discs.get(id)!;
		if (i) x += d.r + gap;
		const at = { id, x: x + d.x, z: d.z, turn: 0 };
		x += d.r;
		return at;
	});
	while (todo.length) {
		const t = todo.pop()!;
		const me = { x: t.x, y: o.level(t.id) * step, z: t.z };
		out.set(t.id, me);
		for (const k of discs.get(t.id)!.kids) {
			// `k` is the middle of the child's circle; its own island may stand beside it. All that hangs
			// on the child turns until its free side looks along the bridge.
			const kd = discs.get(k.id)!;
			const mid = turned(k, t.turn);
			const spot = (turn: number) => {
				const off = turned(kd, turn);
				return { x: mid.x + off.x, z: mid.z + off.z };
			};
			const base = Math.atan2(mid.x, mid.z);
			const reach = Math.asin(Math.min(1, Math.hypot(kd.x, kd.z) / Math.hypot(mid.x, mid.z)));
			const near = Math.round((base - kd.from) / (Math.PI * 2)) * Math.PI * 2;
			let [lo, hi] = [base - kd.from - near - reach - 0.01, base - kd.from - near + reach + 0.01];
			const off = (turn: number) => {
				const p = spot(turn);
				const a = Math.atan2(p.x, p.z) - base;
				return turn - (base - kd.from - near + Math.atan2(Math.sin(a), Math.cos(a)));
			};
			for (let i = 0; i < 30; i++) off((lo + hi) / 2) < 0 ? (lo = (lo + hi) / 2) : (hi = (lo + hi) / 2);
			const p = spot(lo);
			todo.push({ id: k.id, x: t.x + p.x, z: t.z + p.z, turn: lo });
			const l = Math.hypot(p.x, p.z);
			const way = { x: p.x / l, y: 0, z: p.z / l };
			const [r, q] = [o.radius(t.id) * 0.94, l - o.radius(k.id) * 0.94];
			const a = { x: me.x + way.x * r, y: me.y, z: me.z + way.z * r };
			const b = { x: me.x + way.x * q, y: o.level(k.id) * step, z: me.z + way.z * q };
			const long = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) || 1;
			bridges.set(k.id, { a, b, way, down: { x: (b.x - a.x) / long, y: (b.y - a.y) / long, z: (b.z - a.z) / long } });
		}
	}
	return { at: out, bridges };
}

/** An island of radius `r` where the kit stands, its rock below. */
export function drawIsland(kit: Kit, r: number, card: number, rim: Rgb, ground: Rgb, rock: Rgb, n: number): void {
	kit.drum(0, -card * 0.1, 0, r * 0.97, r, card * 0.1, rim, n * 2, ground);
	kit.drum(0, -card * 0.1 - r * 0.9, 0, r * 0.2, r * 0.93, r * 0.9, rock, n);
}

export function drawBridge(kit: Kit, way: Bridge, card: number, deck: Rgb, rail: Rgb, rock: Rgb): void {
	kit.place({ x: 0, y: 0, z: 0 });
	const [p, q] = [[way.a.x, -way.a.y + 1, way.a.z] as const, [way.b.x, -way.b.y + 1, way.b.z] as const];
	kit.beam(p, q, card * 0.36, card * 0.07, deck);
	const l = Math.hypot(q[0] - p[0], q[2] - p[2]) || 1;
	const [u, v] = [((q[2] - p[2]) / l) * card * 0.18, (-(q[0] - p[0]) / l) * card * 0.18];
	for (const s of [-1, 1]) kit.beam([p[0] + u * s, p[1] + card * 0.08, p[2] + v * s], [q[0] + u * s, q[1] + card * 0.08, q[2] + v * s], card * 0.035, card * 0.12, rail);
	// Piers under a long one.
	const piers = Math.floor(l / (card * 2.4));
	for (let i = 1; i <= piers; i++) {
		const t = i / (piers + 1);
		const [px, py, pz] = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
		kit.drum(px, py - card * 1.6, pz, card * 0.03, card * 0.15, card * 1.54, rock, 6);
	}
}

/**
 * The citadel (26 Dec): every card with children is a building on an island of its own, its children on
 * the building's four sides, and a bridge leads from it to the building of each child that has children.
 * One look for each branch of the map (its corner towers and its color) and another roof for each
 * building, so every place looks like no other; near buildings are near cards. Pure math, no DOM.
 */
import type { Rgb } from "./boxes";
import type { HouseRoom, Turn3 } from "./house";
import { TOP, type SpaceTree, type Vec3 } from "./layout";
import { hashOf, Kit, looksFor } from "./shapes";
import { inOrder, SLAB, towerPlans, type TowerOptions, type Towers } from "./towers";

/** Corner towers: one kind for each branch. */
export const CORNERS = 8;
/** Roofs: another one for each building among its sisters. */
export const CROWNS = 14;

export interface Building {
	id: string;
	x: number;
	z: number;
	/** The island's upper side (y grows downward). */
	floor: number;
	/** Half the width of its body, cards included, and the height up to its roof. */
	half: number;
	tall: number;
	/** The island's radius. */
	island: number;
	corner: number;
	crown: number;
	/** The branch of the map it belongs to (its number), for its color. */
	quarter: number;
}

export interface City extends Towers {
	buildings: Map<string, Building>;
	/** The bridge to each building but the first ones: from its mother's island to its own. */
	bridges: Map<string, { a: Vec3; b: Vec3 }>;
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

export function layoutCity(tree: SpaceTree, o: TowerOptions): City {
	const all = towerPlans(tree, o);
	const { plan, ofRoom, roomed, parent, depth, side } = all;
	const gap = o.card * 1.1;
	/** Each level lies lower than the one before it, down from the first card. */
	const step = o.card * 0.7;
	const half = (id: string) => plan.get(id)!.wide / 2 + SLAB;
	const island = (id: string) => half(id) * Math.SQRT2 + o.card * 0.42;
	const discs = new Map<string, Disc>();
	const list = [...plan.keys()];
	/** The direction from its mother's building that a card's side looks at. */
	const facing = new Map<string, number>();
	for (const id of list) {
		const per = plan.get(id)!.per;
		ofRoom(id).forEach((k, i) => facing.set(k, (((i % per) + 0.5) / per - 0.5 + side.get(k)!) * (Math.PI / 2)));
	}
	for (const id of [...list].reverse()) {
		const own = island(id);
		const kids = ofRoom(id).filter(roomed);
		if (!kids.length) {
			discs.set(id, { r: own, x: 0, z: 0, kids: [], from: facing.get(id) ?? 0 });
			continue;
		}
		const rs = kids.map((k) => discs.get(k)!.r + gap / 2);
		const near = rs.map((r) => own + gap / 2 + r);
		const angles = (d: number) => rs.map((r, i) => Math.asin(Math.min(1, r / Math.max(d, near[i]!))));
		// The nearest ring on which all of them have a sector of their own, so no bridge meets another building.
		let [lo, hi] = [0, Math.max(...near)];
		// Free: the way its own mother's bridge comes in.
		const from = facing.get(id);
		const free = from === undefined ? 0 : Math.asin(Math.min(1, (o.card * 0.6) / own));
		const start = from === undefined ? -Math.PI / 4 : from + Math.PI;
		const fits = (d: number) => angles(d).reduce((a, b) => a + b, 0) <= Math.PI - free;
		while (!fits(hi)) hi *= 1.5;
		if (fits(lo)) hi = lo;
		for (let i = 0; i < 30 && hi - lo > 1; i++) fits((lo + hi) / 2) ? (hi = (lo + hi) / 2) : (lo = (lo + hi) / 2);
		// Each before the side of the building its card is on.
		const round = (a: number) => (((a - start) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
		const want = kids.map((k) => round(facing.get(k)!));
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

	const buildings = new Map<string, Building>();
	const bridges = new Map<string, { a: Vec3; b: Vec3 }>();
	const rooms = new Map<string, HouseRoom>();
	const ways = new Map<string, Turn3[]>();
	const tops = ofRoom(TOP);
	// Several first cards: their groups side by side.
	let x = 0;
	const todo = tops.map((id, i) => {
		const d = discs.get(id)!;
		if (i) x += d.r + gap;
		const at = { id, x: x + d.x, z: d.z, quarter: i, corner: 0, crown: 0, turn: 0 };
		x += d.r;
		return at;
	});
	const crown = looksFor(tops, CROWNS);
	for (const t of todo) [t.corner, t.crown] = [hashOf(t.id) % CORNERS, crown.get(t.id)!];
	while (todo.length) {
		const t = todo.pop()!;
		const p = plan.get(t.id)!;
		const d = discs.get(t.id)!;
		const level = depth.get(t.id) ?? 0;
		const floor = level * step;
		const b: Building = { id: t.id, x: t.x, z: t.z, quarter: t.quarter, corner: t.corner, crown: t.crown, floor, half: half(t.id), tall: p.tall, island: island(t.id) };
		buildings.set(t.id, b);
		const kids = d.kids.map((k) => k.id);
		const crowns = looksFor(kids, CROWNS);
		// The first card's children start the branches, each with corner towers and a color of its own.
		const starts = parent.get(t.id) === TOP;
		const corners = starts ? looksFor(kids, CORNERS, "corner") : null;
		const colors = starts ? looksFor(kids, HUES.length, "hue") : null;
		for (const k of d.kids) {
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
			todo.push({ id: k.id, x: t.x + p.x, z: t.z + p.z, turn: lo, quarter: colors?.get(k.id) ?? t.quarter, corner: corners?.get(k.id) ?? t.corner, crown: crowns.get(k.id)! });
		}
		all.stand(t.id, { x: t.x, z: t.z }, floor);
		rooms.set(t.id, { id: t.id, min: { x: t.x - b.half, y: floor - p.tall, z: t.z - b.half }, max: { x: t.x + b.half, y: floor, z: t.z + b.half } });
		const mother = parent.get(t.id)!;
		const m = buildings.get(mother);
		if (!m) continue;
		const l = Math.hypot(b.x - m.x, b.z - m.z);
		const way = { x: (b.x - m.x) / l, y: 0, z: (b.z - m.z) / l };
		const a = { x: m.x + way.x * m.island * 0.94, y: m.floor, z: m.z + way.z * m.island * 0.94 };
		const end = { x: b.x - way.x * b.island * 0.94, y: b.floor, z: b.z - way.z * b.island * 0.94 };
		bridges.set(t.id, { a, b: end });
		// Down the corner of the building nearest its card, then along the bridge.
		const foot = (p: Vec3, lift: number) => ({ x: p.x, y: p.y - lift, z: p.z });
		const s = side.get(t.id)!;
		const [out, across] = s % 2 ? [{ x: s === 1 ? 1 : -1, z: 0 }, { x: 0, z: 1 }] : [{ x: 0, z: s === 0 ? 1 : -1 }, { x: 1, z: 0 }];
		const c = all.pos.get(t.id)!;
		const u = (c.x - m.x) * across.x + (c.z - m.z) * across.z;
		const v = way.x * across.x + way.z * across.z;
		const e = (Math.abs(u) > 1 ? u : v) < 0 ? -1 : 1;
		const reach = m.half + o.card * 0.24;
		// Along the deck, which slopes down to the next level.
		const long = Math.hypot(end.x - a.x, end.y - a.y, end.z - a.z) || 1;
		const down = { x: (end.x - a.x) / long, y: (end.y - a.y) / long, z: (end.z - a.z) / long };
		const corner = { x: m.x + (out.x + across.x * e) * reach, y: m.floor - o.card * 0.1, z: m.z + (out.z + across.z * e) * reach };
		const k = Math.hypot(a.x - corner.x, a.z - corner.z) || 1;
		ways.set(t.id, [
			{ at: corner, way: { x: (a.x - corner.x) / k, y: 0, z: (a.z - corner.z) / k }, room: mother, bend: true },
			{ at: foot(a, o.card * 0.05), way: down, room: t.id, bend: true },
			{ at: foot(end, o.card * 0.05), way: down, room: t.id, bend: true },
		]);
	}
	return { pos: all.pos, parent, depth, angle: new Map(), rooms, windows: [], ways, roomOf: all.roomOf, blocks: all.blocks, side, order: inOrder(all), buildings, bridges };
}

/** Colors of the branches whose cards have none; the first cards have none of these. */
export const HUES: readonly Rgb[] = [
	[0.85, 0.36, 0.3],
	[0.24, 0.52, 0.82],
	[0.93, 0.69, 0.2],
	[0.28, 0.65, 0.42],
	[0.58, 0.4, 0.78],
	[0.9, 0.5, 0.2],
	[0.18, 0.64, 0.68],
	[0.86, 0.42, 0.62],
	[0.55, 0.62, 0.22],
	[0.42, 0.44, 0.75],
];

/** The buildings, islands and bridges as the graphics card draws them; `parts`: each building's own, with its bridge. */
export function cityShapes(city: City, card: number, colors: { stone(b: Building): Rgb; roof(b: Building): Rgb; ground: Rgb; dark: Rgb }): { data: Float32Array; parts: { room: string; first: number; count: number }[] } {
	const kit = new Kit();
	const parts: { room: string; first: number; count: number }[] = [];
	/** Fewer sides on a huge map. */
	const n = city.buildings.size > 250 ? 6 : 12;
	for (const b of city.buildings.values()) {
		const first = kit.count;
		const [stone, roof] = [colors.stone(b), colors.roof(b)];
		kit.place({ x: b.x, y: b.floor, z: b.z });
		// The island, its rock below.
		kit.drum(0, -card * 0.1, 0, b.island * 0.97, b.island, card * 0.1, stone, n * 2, colors.ground);
		kit.drum(0, -card * 0.1 - b.island * 0.9, 0, b.island * 0.2, b.island * 0.93, b.island * 0.9, colors.dark, n);
		corners(kit, b, card, stone, roof, n);
		kit.place({ x: b.x, y: b.floor - b.tall, z: b.z });
		crown(kit, b.crown, card, stone, roof, colors.dark, n);
		const way = city.bridges.get(b.id);
		if (way) {
			kit.place({ x: 0, y: 0, z: 0 });
			const [p, q] = [[way.a.x, -way.a.y + 1, way.a.z] as const, [way.b.x, -way.b.y + 1, way.b.z] as const];
			kit.beam(p, q, card * 0.36, card * 0.07, stone);
			const l = Math.hypot(q[0] - p[0], q[2] - p[2]) || 1;
			const [u, v] = [((q[2] - p[2]) / l) * card * 0.18, (-(q[0] - p[0]) / l) * card * 0.18];
			for (const s of [-1, 1]) kit.beam([p[0] + u * s, p[1] + card * 0.08, p[2] + v * s], [q[0] + u * s, q[1] + card * 0.08, q[2] + v * s], card * 0.035, card * 0.12, roof);
			// Piers under a long one.
			const piers = Math.floor(l / (card * 2.4));
			for (let i = 1; i <= piers; i++) {
				const t = i / (piers + 1);
				const [px, py, pz] = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
				kit.drum(px, py - card * 1.6, pz, card * 0.03, card * 0.15, card * 1.54, colors.dark, 6);
			}
		}
		parts.push({ room: b.id, first, count: kit.count - first });
	}
	return { data: kit.data(), parts };
}

/** The four corner towers: beside the cards, never before them. */
function corners(kit: Kit, b: Building, card: number, stone: Rgb, roof: Rgb, n: number): void {
	const r = card * 0.085;
	const at = b.half + r * 0.4;
	// Some higher than others: no two buildings of a branch have the same outline.
	const h = b.tall * (0.74 + (hashOf(b.id) % 5) * 0.09) + card * 0.1;
	for (const [i, [sx, sz]] of ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).entries()) {
		const [x, z] = [sx * at, sz * at];
		switch (b.corner) {
			case 0: // Round, with a pointed roof.
				kit.drum(x, 0, z, r, r, h, stone, n);
				kit.drum(x, h, z, r * 1.5, 0.01, card * 0.42, roof, n);
				break;
			case 1: // Square, with battlements.
				kit.box(x, 0, z, r * 1.9, h, r * 1.9, stone);
				kit.box(x, h, z, r * 2.6, r * 0.7, r * 2.6, roof);
				for (const [a, c] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) kit.box(x + a * r, h + r * 0.7, z + c * r, r * 0.6, r * 0.7, r * 0.6, roof);
				break;
			case 2: // Columns.
				kit.box(x, 0, z, r * 2.4, r * 0.8, r * 2.4, stone);
				kit.drum(x, r * 0.8, z, r * 0.85, r * 0.7, h - r * 1.6, stone, n);
				kit.box(x, h - r * 0.8, z, r * 2.4, r * 0.8, r * 2.4, roof);
				break;
			case 3: // Buttresses in steps.
				for (const [k, w] of [2.6, 2, 1.4].entries()) kit.box(x, (h * k) / 3, z, r * w, h / 3, r * w, k === 2 ? roof : stone);
				kit.taper(x, h, z, r * 1.4, r * 1.4, 0.01, 0.01, card * 0.16, roof);
				break;
			case 4: // Slender, with an onion.
				kit.drum(x, 0, z, r * 0.8, r * 0.6, h * 1.12, stone, n);
				kit.drum(x, h * 0.86, z, r * 1.3, r * 1.3, r * 0.5, roof, n);
				kit.turned(x, h * 1.12, z, [[r * 0.6, 0], [r * 1.2, r * 0.9], [r * 0.9, r * 1.8], [r * 0.15, r * 3], [0.01, r * 4]], roof, n);
				break;
			case 5: // Obelisks.
				kit.taper(x, 0, z, r * 2, r * 2, r * 1.1, r * 1.1, h * 1.05, stone);
				kit.taper(x, h * 1.05, z, r * 1.1, r * 1.1, 0.01, 0.01, r * 1.4, roof);
				break;
			case 6: // Eight sides and a dome.
				kit.drum(x, 0, z, r * 1.1, r * 1.1, h, stone, 8);
				kit.drum(x, h, z, r * 1.5, r * 1.5, r * 0.4, roof, 8);
				kit.dome(x, h + r * 0.4, z, r * 1.2, r * 1.6, roof, n);
				break;
			default: // Lanterns: tall in front, low behind.
				kit.drum(x, 0, z, r * 0.5, r * 0.35, h * (i > 1 ? 0.7 : 1), stone, 6);
				kit.box(x, h * (i > 1 ? 0.7 : 1), z, r * 1.6, r * 1.8, r * 1.6, roof);
				kit.taper(x, h * (i > 1 ? 0.7 : 1) + r * 1.8, z, r * 2.2, r * 2.2, 0.01, 0.01, r * 1.2, stone);
		}
	}
}

/** What stands on a building's name: its silhouette from afar. */
function crown(kit: Kit, kind: number, c: number, stone: Rgb, roof: Rgb, dark: Rgb, n: number): void {
	const slab = c * 0.06;
	kit.box(0, 0, 0, c * 1.1, slab, c * 1.1, stone);
	kit.place({ ...kit.at, y: kit.at.y - slab });
	const four = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;
	switch (kind) {
		case 0: // A spire among pinnacles.
			kit.drum(0, 0, 0, c * 0.32, c * 0.28, c * 0.5, stone, 8);
			kit.drum(0, c * 0.5, 0, c * 0.36, 0.01, c * 1.7, roof, 8);
			for (const [x, z] of four) kit.drum(x * c * 0.4, 0, z * c * 0.4, c * 0.08, 0.01, c * 0.7, roof, 6);
			break;
		case 1: // A dome with a lantern.
			kit.drum(0, 0, 0, c * 0.46, c * 0.46, c * 0.22, stone, n);
			kit.dome(0, c * 0.22, 0, c * 0.46, c * 0.52, roof, n);
			kit.drum(0, c * 0.72, 0, c * 0.1, c * 0.1, c * 0.18, stone, 8);
			kit.drum(0, c * 0.9, 0, c * 0.13, 0.01, c * 0.2, roof, 8);
			break;
		case 2: // A pyramid.
			kit.taper(0, 0, 0, c * 1.04, c * 1.04, c * 0.2, c * 0.2, c * 0.84, stone);
			kit.taper(0, c * 0.84, 0, c * 0.2, c * 0.2, 0.01, 0.01, c * 0.2, roof);
			break;
		case 3: // Terraces with steps.
			for (let i = 0; i < 5; i++) kit.box(0, i * c * 0.17, 0, c * (1.04 - i * 0.19), c * 0.17, c * (1.04 - i * 0.19), i % 2 ? roof : stone);
			break;
		case 4: // A keep with battlements and a flag.
			kit.box(0, 0, 0, c * 0.74, c * 0.62, c * 0.74, stone);
			kit.box(0, c * 0.62, 0, c * 0.88, c * 0.1, c * 0.88, roof);
			for (let i = 0; i < 4; i++) for (const s of [-1, 1]) {
				const u = (i - 1.5) * c * 0.24;
				kit.box(u, c * 0.72, s * c * 0.4, c * 0.12, c * 0.12, c * 0.08, roof);
				kit.box(s * c * 0.4, c * 0.72, u, c * 0.08, c * 0.12, c * 0.12, roof);
			}
			kit.drum(0, c * 0.72, 0, c * 0.015, c * 0.015, c * 0.6, dark, 6);
			kit.box(c * 0.14, c * 1.14, 0, c * 0.26, c * 0.16, c * 0.01, roof);
			break;
		case 5: // A temple.
			for (const x of [-0.42, -0.14, 0.14, 0.42]) for (const z of [-0.4, 0.4]) kit.drum(x * c, 0, z * c, c * 0.055, c * 0.045, c * 0.5, stone, 8);
			kit.box(0, 0, 0, c * 0.6, c * 0.5, c * 0.5, dark);
			kit.box(0, c * 0.5, 0, c * 1.06, c * 0.08, c, stone);
			kit.gable(0, c * 0.58, 0, c * 1.06, c, c * 0.3, roof);
			break;
		case 6: // A lighthouse.
			for (let i = 0; i < 5; i++) kit.drum(0, i * c * 0.24, 0, c * (0.3 - i * 0.03), c * (0.27 - i * 0.03), c * 0.24, i % 2 ? roof : stone, n);
			kit.drum(0, c * 1.2, 0, c * 0.24, c * 0.24, c * 0.05, dark, n);
			kit.drum(0, c * 1.25, 0, c * 0.11, c * 0.11, c * 0.18, [1, 0.88, 0.45], 8);
			kit.drum(0, c * 1.43, 0, c * 0.17, 0.01, c * 0.16, roof, n);
			break;
		case 7: // Roofs over roofs.
			for (let i = 0; i < 4; i++) {
				const w = c * (0.8 - i * 0.17);
				kit.box(0, i * c * 0.32, 0, w * 0.8, c * 0.2, w * 0.8, stone);
				kit.taper(0, i * c * 0.32 + c * 0.18, 0, w * 1.4, w * 1.4, w * 0.6, w * 0.6, c * 0.15, roof);
			}
			kit.drum(0, c * 1.28, 0, c * 0.04, 0.01, c * 0.34, dark, 6);
			break;
		case 8: // An obelisk.
			kit.box(0, 0, 0, c * 0.5, c * 0.14, c * 0.5, roof);
			kit.taper(0, c * 0.14, 0, c * 0.34, c * 0.34, c * 0.2, c * 0.2, c * 1.6, stone);
			kit.taper(0, c * 1.74, 0, c * 0.2, c * 0.2, 0.01, 0.01, c * 0.22, roof);
			break;
		case 9: // An onion dome.
			kit.drum(0, 0, 0, c * 0.32, c * 0.32, c * 0.3, stone, n);
			kit.turned(0, c * 0.3, 0, [[c * 0.3, 0], [c * 0.46, c * 0.2], [c * 0.44, c * 0.4], [c * 0.24, c * 0.66], [c * 0.06, c * 0.9], [0.01, c * 1.2]], roof, n);
			break;
		case 10: // Two spires joined by a bridge.
			for (const x of [-1, 1]) {
				kit.box(x * c * 0.34, 0, 0, c * 0.28, c * 0.8, c * 0.28, stone);
				kit.taper(x * c * 0.34, c * 0.8, 0, c * 0.34, c * 0.34, 0.01, 0.01, c * (x > 0 ? 0.9 : 0.66), roof);
			}
			kit.box(0, c * 0.46, 0, c * 0.5, c * 0.1, c * 0.16, roof);
			break;
		case 11: // An arch.
			for (const x of [-1, 1]) kit.box(x * c * 0.36, 0, 0, c * 0.3, c * 0.72, c * 0.44, stone);
			kit.box(0, c * 0.72, 0, c * 1.06, c * 0.3, c * 0.5, stone);
			kit.box(0, c * 1.02, 0, c * 1.14, c * 0.07, c * 0.58, roof);
			break;
		case 12: // A windmill.
			kit.drum(0, 0, 0, c * 0.36, c * 0.24, c * 0.9, stone, n);
			kit.drum(0, c * 0.9, 0, c * 0.3, 0.01, c * 0.3, roof, n);
			kit.bar(0, c * 0.86, c * 0.3, c * 0.03, c * 0.2, dark, "z");
			kit.box(0, c * 0.16, c * 0.4, c * 0.09, c * 1.4, c * 0.02, dark);
			kit.box(0, c * 0.815, c * 0.4, c * 1.4, c * 0.09, c * 0.02, dark);
			break;
		default: // A ball on a stand.
			kit.drum(0, 0, 0, c * 0.4, c * 0.12, c * 0.3, stone, n);
			kit.turned(0, c * 0.28, 0, [0, 0.12, 0.3, 0.5, 0.7, 0.88, 1].map((t) => [Math.max(0.01, c * 0.42 * Math.sqrt(1 - (2 * t - 1) ** 2)), c * 0.84 * t] as const), roof, n);
			for (const y of [0.52, 0.78]) kit.drum(0, c * y, 0, c * 0.45, c * 0.45, c * 0.03, dark, n);
	}
}

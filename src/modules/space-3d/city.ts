/**
 * The citadel (26 Dec): every card with children is a building on an island of its own, its children on
 * the building's four sides, and a bridge leads from it to the building of each child that has children.
 * One look for each branch of the map (its corner towers and its color) and another roof for each
 * building, so every place looks like no other; near buildings are near cards. Pure math, no DOM.
 */
import type { Rgb } from "./boxes";
import type { HouseRoom, Turn3 } from "./house";
import { TOP, type SpaceTree, type Vec3 } from "./layout";
import { drawBridge, drawIsland, islands, type Bridge } from "./isles";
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
	bridges: Map<string, Bridge>;
}

export function layoutCity(tree: SpaceTree, o: TowerOptions): City {
	const all = towerPlans(tree, o);
	const { plan, ofRoom, roomed, parent, depth, side } = all;
	const half = (id: string) => plan.get(id)!.wide / 2 + SLAB;
	const island = (id: string) => half(id) * Math.SQRT2 + o.card * 0.42;
	const list = [...plan.keys()];
	/** The direction from its mother's building that a card's side looks at. */
	const facing = new Map<string, number>();
	for (const id of list) {
		const per = plan.get(id)!.per;
		ofRoom(id).forEach((k, i) => facing.set(k, (((i % per) + 0.5) / per - 0.5 + side.get(k)!) * (Math.PI / 2)));
	}
	const { at: spots, bridges } = islands({ list, tops: ofRoom(TOP), kids: (id) => ofRoom(id).filter(roomed), radius: island, facing, card: o.card, level: (id) => depth.get(id) ?? 0 });
	const buildings = new Map<string, Building>();
	const rooms = new Map<string, HouseRoom>();
	const ways = new Map<string, Turn3[]>();
	const tops = ofRoom(TOP);
	const todo = tops.map((id, i) => ({ id, quarter: i, corner: 0, crown: 0 }));
	const crown = looksFor(tops, CROWNS);
	for (const t of todo) [t.corner, t.crown] = [hashOf(t.id) % CORNERS, crown.get(t.id)!];
	while (todo.length) {
		const t = todo.pop()!;
		const p = plan.get(t.id)!;
		const { x, z, y: floor } = spots.get(t.id)!;
		const b: Building = { id: t.id, x, z, quarter: t.quarter, corner: t.corner, crown: t.crown, floor, half: half(t.id), tall: p.tall, island: island(t.id) };
		buildings.set(t.id, b);
		const kids = ofRoom(t.id).filter(roomed);
		const crowns = looksFor(kids, CROWNS);
		// The first card's children start the branches, each with corner towers and a color of its own.
		const starts = parent.get(t.id) === TOP;
		const corners = starts ? looksFor(kids, CORNERS, "corner") : null;
		const colors = starts ? looksFor(kids, HUES.length, "hue") : null;
		for (const k of kids) todo.push({ id: k, quarter: colors?.get(k) ?? t.quarter, corner: corners?.get(k) ?? t.corner, crown: crowns.get(k)! });
		all.stand(t.id, { x, z }, floor);
		rooms.set(t.id, { id: t.id, min: { x: x - b.half, y: floor - p.tall, z: z - b.half }, max: { x: x + b.half, y: floor, z: z + b.half } });
		const mother = parent.get(t.id)!;
		const m = buildings.get(mother);
		if (!m) continue;
		const { a, b: end, way, down } = bridges.get(t.id)!;
		// Down the corner of the building nearest its card, then along the bridge.
		const foot = (p: Vec3, lift: number) => ({ x: p.x, y: p.y - lift, z: p.z });
		const s = side.get(t.id)!;
		const [out, across] = s % 2 ? [{ x: s === 1 ? 1 : -1, z: 0 }, { x: 0, z: 1 }] : [{ x: 0, z: s === 0 ? 1 : -1 }, { x: 1, z: 0 }];
		const c = all.pos.get(t.id)!;
		const u = (c.x - m.x) * across.x + (c.z - m.z) * across.z;
		const v = way.x * across.x + way.z * across.z;
		const e = (Math.abs(u) > 1 ? u : v) < 0 ? -1 : 1;
		const reach = m.half + o.card * 0.24;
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
		drawIsland(kit, b.island, card, stone, colors.ground, colors.dark, n);
		corners(kit, b, card, stone, roof, n);
		kit.place({ x: b.x, y: b.floor - b.tall, z: b.z });
		crown(kit, b.crown, card, stone, roof, colors.dark, n);
		const way = city.bridges.get(b.id);
		if (way) {
			kit.place({ x: 0, y: 0, z: 0 });
			drawBridge(kit, way, card, stone, roof, colors.dark);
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

/**
 * Furnished rooms (26 Dec): every card with children is a room of a kind of its own, and its children
 * hang on the walls, each over an object that stands on a piece of furniture; neighbors in the outline
 * share a piece. The rooms stand on islands joined by bridges (isles.ts); walls are seen only from
 * inside, so every room can be looked into. Which card has which object: loci.ts.
 */
import type { Half, Rgb } from "./boxes";
import { HUES } from "./city";
import { FURNITURE, ROOMS, type RoomKind } from "./furniture";
import type { HouseRoom, Turn3 } from "./house";
import { drawBridge, drawIsland, islands, type Bridge } from "./isles";
import { TOP, walkTree, type SpaceTree, type Vec3 } from "./layout";
import { lociOf, type Locus } from "./loci";
import { OBJECTS } from "./objects";
import { Kit } from "./shapes";
import { CAP, inOrder, type TowerBlock, type Towers } from "./towers";

/** The walls in the order they are read, turning right: the way each one's cards look (sides as on a tower). */
export const WALL_ORDER = [0, 3, 2, 1] as const;
/** All in widths of a card: a place on a wall, the corners, the foot and the height of an object, the cards' lower edge. */
const PITCH = 1.12;
const CORNER = 0.78;
export const FOOT = 0.5;
export const TALL = 0.46;
export const HANG = FOOT + TALL + 0.07;
const SLIM = 0.09;
const LEAST = 2.5;
/** More cards than this: only the rooms near the one looked into have all their detail. */
const FULL = 400;

export interface FurnishedRoom {
	id: string;
	x: number;
	z: number;
	floor: number;
	wide: number;
	deep: number;
	/** Height of the walls. */
	high: number;
	island: number;
	kind: number;
	/** The pieces of furniture: side, middle along the wall (to the right as seen from inside), places, kind. */
	pieces: { side: number; u: number; n: number; piece: number }[];
	/** The objects: the card, its side, where along the wall. */
	things: { id: string; side: number; u: number }[];
}

export interface Furnished extends Towers {
	sites: Map<string, FurnishedRoom>;
	bridges: Map<string, Bridge>;
	loci: Map<string, Locus>;
}

/** Runs of cards that share a piece of furniture, shared out to the walls: no piece goes round a corner. */
export function wallsOfPieces(kids: readonly string[], loci: ReadonlyMap<string, Locus>): string[][][] {
	const runs: string[][] = [];
	kids.forEach((k, i) => (i && loci.get(k)!.piece === loci.get(kids[i - 1]!)!.piece ? runs.at(-1)!.push(k) : runs.push([k])));
	for (let most = Math.max(4, Math.ceil(kids.length / 4)); ; most++) {
		const walls: string[][][] = [[]];
		let n = 0;
		for (const r of runs) {
			if (n && n + r.length > most) {
				walls.push([]);
				n = 0;
			}
			walls.at(-1)!.push(r);
			n += r.length;
		}
		if (walls.length <= 4) return walls;
	}
}

/** Where a place on a wall is: `u` along it, `out` from the wall into the room. */
export const onWall = (side: number, r: { wide: number; deep: number }, u: number, out: number): { x: number; z: number } => {
	const [dx, dz] = ([[0, 1], [1, 0], [0, -1], [-1, 0]] as const)[side]!;
	const back = (dx ? r.wide : r.deep) / 2 - out;
	return { x: -dx * back + dz * u, z: -dz * back - dx * u };
};

/** The corners to go round from `a`, just outside a room, to `b` without going through it. */
export function roundRoom(r: { x: number; z: number; wide: number; deep: number }, a: { x: number; z: number }, b: { x: number; z: number }, gap: number): { x: number; z: number }[] {
	const [w, d] = [r.wide / 2 + gap, r.deep / 2 + gap];
	const corners = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([x, z]) => ({ x: r.x + x * w * 1.02, z: r.z + z * d * 1.02 }));
	/** Whether the straight way from p to q stays out of the room. */
	const clear = (p: { x: number; z: number }, q: { x: number; z: number }) => {
		let [t0, t1] = [0, 1];
		for (const [s, e, m, h] of [[p.x, q.x, r.x, w], [p.z, q.z, r.z, d]] as const) {
			const v = e - s;
			if (Math.abs(v) < 1e-9) {
				if (Math.abs(s - m) >= h) return true;
				continue;
			}
			const [u0, u1] = [(m - h - s) / v, (m + h - s) / v];
			t0 = Math.max(t0, Math.min(u0, u1));
			t1 = Math.min(t1, Math.max(u0, u1));
		}
		return t1 - t0 < 1e-6;
	};
	let best: { x: number; z: number }[] = [];
	let least = Infinity;
	for (const by of [1, 3]) for (let from = 0; from < 4; from++) for (let n = 0; n <= 3; n++) {
		const way = Array.from({ length: n }, (_, i) => corners[(from + i * by) % 4]!);
		const all = [a, ...way, b];
		const long = all.slice(1).reduce((s, q, i) => s + Math.hypot(q.x - all[i]!.x, q.z - all[i]!.z), 0);
		if (long < least && all.slice(1).every((q, i) => clear(all[i]!, q))) [best, least] = [way, long];
	}
	return best;
}

export function layoutFurnished(tree: SpaceTree, o: { card: number; high(id: string): number; saved?: string }): Furnished {
	const { kids, parent, depth, order } = walkTree(tree);
	const ofRoom = (id: string) => kids.get(id) ?? [];
	const tops = ofRoom(TOP);
	const roomed = (id: string) => ofRoom(id).length > 0 || parent.get(id) === TOP;
	const list = order.filter(roomed);
	const loci = lociOf(["", ...list], (id) => (id ? ofRoom(id) : tops), o.saved);
	const c = o.card;
	const side = new Map<string, number>(tops.map((id) => [id, 0]));
	const facing = new Map<string, number>();
	const plans = new Map<string, Omit<FurnishedRoom, "x" | "z" | "floor">>();
	for (const id of list) {
		const ks = ofRoom(id);
		const walls = ks.length ? wallsOfPieces(ks, loci) : [];
		const long = [0, 0, 0, 0];
		walls.forEach((w, i) => (long[WALL_ORDER[i]!] = w.reduce((n, r) => n + r.length, 0) * PITCH * c));
		const wide = Math.max(LEAST * c, Math.max(long[0]!, long[2]!) + 2 * CORNER * c);
		const deep = Math.max(LEAST * c, Math.max(long[1]!, long[3]!) + 2 * CORNER * c);
		const pieces: FurnishedRoom["pieces"] = [];
		const things: FurnishedRoom["things"] = [];
		walls.forEach((w, i) => {
			const s = WALL_ORDER[i]!;
			let u = -long[s]! / 2;
			for (const r of w) {
				pieces.push({ side: s, u: u + (r.length * PITCH * c) / 2, n: r.length, piece: loci.get(r[0]!)!.piece });
				for (const k of r) {
					side.set(k, s);
					things.push({ id: k, side: s, u: u + (PITCH * c) / 2 });
					const p = onWall(s, { wide, deep }, u + (PITCH * c) / 2, 0);
					// Clear of the corners, so that sisters on one wall lie in order.
					facing.set(k, Math.atan2(p.x, p.z));
					u += PITCH * c;
				}
			}
		});
		const high = HANG * c + c * Math.max(0.35, ...ks.map((k) => o.high(k))) + 0.12 * c;
		plans.set(id, { id, wide, deep, high, island: Math.hypot(wide, deep) / 2 + 0.35 * c, kind: loci.get(id)!.room, pieces, things });
	}
	const { at, bridges } = islands({ list, tops, kids: (id) => ofRoom(id).filter(roomed), radius: (id) => plans.get(id)!.island, facing, card: c, level: (id) => depth.get(id) ?? 0 });

	const sites = new Map<string, FurnishedRoom>();
	const rooms = new Map<string, HouseRoom>();
	const pos = new Map<string, Vec3>();
	const roomOf = new Map<string, string>();
	const blocks = new Map<string, TowerBlock>();
	const put = (block: string, of: string, room: string, at: Vec3, half: Half, face: number) => {
		pos.set(block, at);
		blocks.set(block, { of, half, face });
		roomOf.set(block, room);
	};
	for (const id of list) {
		const p = at.get(id)!;
		const r: FurnishedRoom = { ...plans.get(id)!, x: p.x, z: p.z, floor: p.y };
		sites.set(id, r);
		const sign = c * o.high(id);
		rooms.set(id, { id, min: { x: r.x - r.wide / 2, y: r.floor - r.high - sign - 0.08 * c, z: r.z - r.deep / 2 }, max: { x: r.x + r.wide / 2, y: r.floor, z: r.z + r.deep / 2 } });
		// The room's name stands on the front wall.
		put(parent.get(id) === TOP ? id : CAP + id, id, id, { x: r.x, y: r.floor - r.high - sign / 2, z: r.z - r.deep / 2 + (SLIM / 2) * c }, { x: c / 2, y: sign / 2, z: (SLIM / 2) * c }, 0);
		for (const t of r.things) {
			const w = onWall(t.side, r, t.u, (SLIM / 2 + 0.02) * c);
			const h = (c * o.high(t.id)) / 2;
			const flat = t.side % 2 === 0;
			put(t.id, t.id, id, { x: r.x + w.x, y: r.floor - HANG * c - h, z: r.z + w.z }, { x: flat ? c / 2 : (SLIM / 2) * c, y: h, z: flat ? (SLIM / 2) * c : c / 2 }, t.side);
		}
	}
	const ways = new Map<string, Turn3[]>();
	for (const [id, b] of bridges) {
		const mother = parent.get(id)!;
		const m = sites.get(mother)!;
		const r = sites.get(id)!;
		const card = pos.get(id)!;
		const s = side.get(id)!;
		const [dx, dz] = ([[0, 1], [1, 0], [0, -1], [-1, 0]] as const)[s]!;
		// Up behind the card and over the wall, round the outside of the room to the bridge, along it, and
		// round the next room to behind its name: a branch never runs through a room, over its cards.
		const gap = 0.16 * c;
		const over = (g: FurnishedRoom, y: number) => (p: { x: number; z: number }): Vec3 => ({ x: p.x, y: g.floor - y, z: p.z });
		const start = { x: card.x - dx * (gap + 0.08 * c), z: card.z - dz * (gap + 0.08 * c) };
		const name = { x: r.x, z: r.z - r.deep / 2 - gap };
		const out = roundRoom(m, start, b.a, gap * 0.9).map(over(m, m.high * 0.6));
		const back = roundRoom(r, name, b.b, gap * 0.9).reverse().map(over(r, r.high * 0.6));
		const line = [over(m, m.high + 0.12 * c)(start), ...out, over(m, 0.05 * c)(b.a), over(r, 0.05 * c)(b.b), ...back, over(r, r.high + 0.3 * c)(name)];
		ways.set(id, line.map((at, i): Turn3 => {
			const [p, q] = [line[Math.max(0, i - 1)]!, line[Math.min(line.length - 1, i + 1)]!];
			const l = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z) || 1;
			const way = i === 0 ? { x: -dx, y: 0, z: -dz } : i === line.length - 1 ? { x: 0, y: -1, z: 0 } : { x: (q.x - p.x) / l, y: (q.y - p.y) / l, z: (q.z - p.z) / l };
			return { at, way, room: i <= out.length ? mother : id, bend: true };
		}));
	}
	return { pos, parent, depth, angle: new Map(), rooms, windows: [], ways, roomOf, blocks, side, order: inOrder({ ofRoom, roomed }), sites, bridges, loci };
}

export function needsNear(f: Furnished): boolean {
	return f.loci.size > FULL;
}

/** Rooms, furniture and objects as the graphics card draws them; `parts`: each room's own, with its bridge. `near`: the room looked into. */
export function furnishedShapes(f: Furnished, card: number, colors: { tone(c: Rgb): Rgb; bridge(id: string): Rgb; ground: Rgb; dark: Rgb }, near: string | null): { data: Float32Array; parts: { room: string; first: number; count: number }[]; loose: { first: number; count: number }[] } {
	const loose: { first: number; count: number }[] = [];
	const kit = new Kit(colors.tone);
	const parts: { room: string; first: number; count: number }[] = [];
	const full = new Set<string>();
	const me = near ? f.sites.get(near) : undefined;
	const by = [...f.sites.values()];
	if (me && needsNear(f)) by.sort((a, b) => Math.hypot(a.x - me.x, a.z - me.z) - Math.hypot(b.x - me.x, b.z - me.z));
	let n = 0;
	for (const r of by) {
		if (needsNear(f) && (n += r.things.length) > FULL && r !== me) break;
		full.add(r.id);
	}
	for (const r of f.sites.values()) {
		const first = kit.count;
		const kind = ROOMS[r.kind]!;
		const all = full.has(r.id);
		const at = { x: r.x, y: r.floor, z: r.z };
		kit.place(at, 0, 1);
		drawIsland(kit, r.island, card, colors.ground, colors.ground, colors.dark, all ? 10 : 6);
		shell(kit, r, card, all);
		const stands = kit.count;
		const turned = (side: number, u: number, out: number) => {
			const p = onWall(side, r, u, out);
			kit.place({ x: r.x + p.x, y: r.floor - 0.03 * card, z: r.z + p.z }, (side * Math.PI) / 2, card);
		};
		for (const p of r.pieces) {
			turned(p.side, p.u, 0.01 * card);
			const hue = HUES[(p.piece * 7 + r.kind * 3) % HUES.length]!;
			if (all) FURNITURE[p.piece]![1](kit, p.n * 1.04, hue);
			else kit.box(0, 0, 0.23, p.n, FOOT, 0.44, hue);
		}
		for (const t of r.things) {
			const l = f.loci.get(t.id)!;
			turned(t.side, t.u, 0.24 * card);
			kit.place({ ...kit.at, y: kit.at.y - FOOT * card }, (t.side * Math.PI) / 2, card * TALL);
			if (all) OBJECTS[l.object]![1](kit, HUES[l.color]!);
			else kit.taper(0, 0, 0, 0.6, 0.6, 0.4, 0.4, 0.8, HUES[l.color]!);
		}
		if (all) for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
			kit.place({ x: r.x + sx * (r.wide / 2 - 0.27 * card), y: r.floor - 0.03 * card, z: r.z + sz * (r.deep / 2 - 0.27 * card) }, 0, card);
			kind.corner(kit, (r.high / card) * 0.8);
		}
		loose.push({ first: stands, count: kit.count - stands });
		const way = f.bridges.get(r.id);
		if (way) drawBridge(kit, way, card, colors.ground, colors.bridge(r.id), colors.dark);
		parts.push({ room: r.id, first, count: kit.count - first });
	}
	return { data: kit.data(), parts, loose };
}

/** Floor and walls: the walls seen from inside only. */
function shell(kit: Kit, r: FurnishedRoom, card: number, all: boolean): void {
	const kind = ROOMS[r.kind]!;
	const [w, d] = [r.wide, r.deep];
	kit.box(0, 0, 0, w + 0.12 * card, 0.03 * card, d + 0.12 * card, kind.floor);
	drawFloor(kit, kind, w, d, card, 0.031 * card, all);
	const h = r.high;
	for (const s of [0, 1, 2, 3]) {
		const long = (s % 2 ? d : w) / 2;
		const at = (u: number, up: number, out: number): [number, number, number] => {
			const p = onWall(s, r, u, out);
			return [p.x, up, p.z];
		};
		const flat = (y0: number, y1: number, out: number, color: Rgb) => kit.sheet(at(-long, y0, out), at(long, y0, out), at(long, y1, out), at(-long, y1, out), at(0, h / 2, -1000), color);
		flat(0, h, 0, kind.wall);
		if (all) {
			flat(0, 0.12 * card, 0.012 * card, kind.other);
			flat(h - 0.06 * card, h, 0.012 * card, kind.other);
		}
	}
}

/** The pattern of a floor, `y` over it (`all`: with every tile). */
export function drawFloor(kit: Kit, kind: RoomKind, w: number, d: number, card: number, y: number, all: boolean): void {
	const tile = (x: number, z: number, a: number, b: number) => kit.sheet([x - a / 2, y, z - b / 2], [x + a / 2, y, z - b / 2], [x + a / 2, y, z + b / 2], [x - a / 2, y, z + b / 2], [x, -1000, z], kind.other);
	if (!all || kind.pattern === "rug") tile(0, 0, w * 0.55, d * 0.5);
	else if (kind.pattern === "planks" || kind.pattern === "strips") {
		const n = Math.min(24, Math.round(d / (card * (kind.pattern === "planks" ? 0.22 : 0.5))));
		for (let i = 0; i < n; i += 2) tile(0, -d / 2 + ((i + 0.5) * d) / n, w, (d / n) * (kind.pattern === "planks" ? 0.94 : 0.6));
	} else if (kind.pattern === "checks") {
		const [a, b] = [Math.min(16, Math.round(w / (card * 0.42))), Math.min(16, Math.round(d / (card * 0.42)))];
		for (let i = 0; i < a; i++) for (let j = i % 2; j < b; j += 2) tile(-w / 2 + ((i + 0.5) * w) / a, -d / 2 + ((j + 0.5) * d) / b, w / a, d / b);
	}
}

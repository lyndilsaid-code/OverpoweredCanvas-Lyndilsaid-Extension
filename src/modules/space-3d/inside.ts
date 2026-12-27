/**
 * Furnished rooms walked from inside (27 Dec): every card with children has a door under it, and the
 * door leads into the room of its children. Two ways to build them:
 * - "doors": each room lies right behind its door. Rooms may then take the same place in space, but
 *   only the one you are in and what an open door shows are drawn, so nothing of it is ever seen.
 * - "building": a real building. Behind each door a short corridor goes straight, left, right, or by
 *   stairs up or down, to wherever there is room; nothing overlaps.
 * - "library": as "doors", but a room with much in it grows upward: galleries with doors and furniture
 *   of their own, stairs between them (library.ts), and its name hangs in the middle, over one's head.
 * And two ways to arrange a room: each card over its object along the walls, or all children of a card
 * together on one piece, in rows as in a grid. Then a card whose children have no children needs no
 * room: they stand in its mother's room, on a piece of their own.
 * Pure geometry and the solids to draw; no DOM. Heights are given upward from the floor.
 */
import type { Half, Rgb } from "./boxes";
import type { Camera } from "./camera";
import { HUES } from "./city";
import { FURNITURE } from "./furniture";
import { HANG, TALL, FOOT, WALL_ORDER, drawFloor, onWall } from "./furnished";
import type { HouseRoom } from "./house";
import { TOP, walkTree, type SpaceTree, type Vec3 } from "./layout";
import { lociOf, type Locus } from "./loci";
import { OBJECTS } from "./objects";
import { Kit } from "./shapes";
import { lookOf, pieceOf, type Look, type SpaceTheme } from "./themes";
import { bookSeed, bookWall, drawLevels, GALLERY, levelsFor, settle, share, wayTo, type Levels, type Spot } from "./library";
import { CAP, inOrder, type TowerBlock, type Towers } from "./towers";

/** The hall that holds several first cards. */
export const HALL = "*";
/** A second block of a card with a door, where its first one stands on the shelves. */
const PLATE = "\u0001plate ";
/** All in widths of a card. */
const PITCH = 1.12;
const CORNER = 0.62;
const SLIM = 0.09;
const LEAST = 3.3;
export const DOOR = { w: 0.56, h: 1 };
const AT_DOOR = -0.24;
const WAY_IN = 1.3;
/** Thickness of the wall between a room and what is behind its door. */
export const THICK = 0.14;
/** Corridors: width, height, the shortest straight piece. */
const HALLWAY = { w: 0.8, h: 1.35, least: 0.9 };
/** Shelves: under the first row, an object's height, between the rows, columns. */
const SHELF = { foot: 0.3, thing: 0.3, gap: 0.09, pitch: 1.06, most: 16 };
/** The foot of the name in the middle of a room: over one's head, in sight on coming in. */
const SIGN = 1.4;
/** Height of the eye. */
export const EYE = 0.95;

interface Thing {
	id: string;
	side: number;
	u: number;
	/** Where it stands: height, and how far from the wall. */
	up: number;
	out: number;
	size: number;
}

export interface InsideRoom {
	id: string;
	look: Look;
	/** Quarter turns, and where the middle of its floor is. */
	turn: number;
	x: number;
	z: number;
	floor: number;
	wide: number;
	deep: number;
	high: number;
	/** The height of each level's floor in widths of a card (one: a plain room), and half the length of the stairs. */
	ups: number[];
	run: number;
	pieces: { side: number; u: number; up: number; n: number; piece: number }[];
	/** One piece with rows of shelves: its size and the height of each shelf. */
	shelves: { side: number; u: number; up: number; wide: number; tall: number; rows: number[] }[];
	things: Thing[];
	/** The doors to the rooms of its cards. */
	doors: { id: string; side: number; u: number; up: number }[];
	/** Cases of books on walls with nothing else. */
	books: { side: number; wide: number }[];
	/** The lantern with the room's name: its foot, height and width, in widths of a card. */
	sign: { up: number; high: number; wide: number } | null;
	/** Where one comes in, along the wall across from the front one (null: the first room). */
	wayIn: number | null;
}

/** From a door to the room behind it: the middle of the floor, all along. */
export interface Way {
	id: string;
	mother: string;
	/** [the door, (corridor), the way in]; all but the first and last leg may climb. */
	path: Vec3[];
	/** Quarter turn of each leg's direction. */
	dirs: number[];
	corridor: boolean;
	/** A lift instead of a corridor: straight up or down between the two doors. */
	lift?: boolean;
}

export interface Inside extends Towers {
	sites: Map<string, InsideRoom>;
	doorways: Map<string, Way>;
	loci: Map<string, Locus>;
	/** How much is shown under each block when one looks at it: its object, what it stands on. */
	under: Map<string, number>;
	card: number;
	theme: SpaceTheme;
}

/** The way a quarter turn points: 0 is +z, 1 is +x. */
const DIRS = [[0, 1], [1, 0], [0, -1], [-1, 0]] as const;
const step = (p: Vec3, dir: number, by: number, up = 0): Vec3 => ({ x: p.x + DIRS[dir & 3]![0] * by, y: p.y - up, z: p.z + DIRS[dir & 3]![1] * by });

/** A point of a room (from the middle of its floor, y up) in space. */
export function toWorld(r: InsideRoom, x: number, up: number, z: number): Vec3 {
	const [c, s] = ([[1, 0], [0, 1], [-1, 0], [0, -1]] as const)[r.turn]!;
	return { x: r.x + x * c + z * s, y: r.floor - up, z: r.z - x * s + z * c };
}
/** And back. */
export function toRoom(r: InsideRoom, p: Vec3): Vec3 {
	const [c, s] = ([[1, 0], [0, 1], [-1, 0], [0, -1]] as const)[r.turn]!;
	const [x, z] = [p.x - r.x, p.z - r.z];
	return { x: x * c - z * s, y: r.floor - p.y, z: x * s + z * c };
}

export const isIn = (r: InsideRoom, p: Vec3): boolean => {
	const q = toRoom(r, p);
	return Math.abs(q.x) <= r.wide / 2 && Math.abs(q.z) <= r.deep / 2 && q.y >= -1 && q.y <= r.high + 1;
};

/** The point kept `off` away from the walls, floor and ceiling. */
export function keepIn(r: InsideRoom, p: Vec3, off: number): Vec3 {
	const q = toRoom(r, p);
	const m = (v: number, h: number) => Math.max(-h, Math.min(h, v));
	return toWorld(r, m(q.x, Math.max(0, r.wide / 2 - off)), Math.max(off, Math.min(r.high - off * 0.6, q.y)), m(q.z, Math.max(0, r.deep / 2 - off)));
}

export const eyeAt = (c: Camera): Vec3 => {
	const cp = Math.cos(c.pitch);
	return { x: c.target.x + c.dist * Math.sin(c.yaw) * cp, y: c.target.y - c.dist * Math.sin(c.pitch), z: c.target.z + c.dist * Math.cos(c.yaw) * cp };
};
/** The camera for an eye at `e`. */
export function lookFrom(e: Vec3, yaw: number, pitch: number, dist: number): Camera {
	const cp = Math.cos(pitch);
	return { yaw, pitch, dist, target: { x: e.x - dist * Math.sin(yaw) * cp, y: e.y + dist * Math.sin(pitch), z: e.z - dist * Math.cos(yaw) * cp } };
}

type Item = { w: number } & ({ kind: "piece"; ids: string[]; piece: number } | { kind: "door"; id: string } | { kind: "in" } | { kind: "shelf"; of: string | null; ids: string[] });
type Plan = Omit<InsideRoom, "turn" | "x" | "z" | "floor" | "look"> & { put: { block: string; of: string; side: number; u: number; up: number; h: number; under: number; size?: number }[] };

/** In how many columns the cards of one piece stand. */
export const shelfCols = (n: number): number => Math.min(n, Math.max(2, Math.ceil(Math.sqrt(n * 1.4)), Math.ceil(n / 4)));

export interface InsideOptions {
	card: number;
	high(id: string): number;
	saved?: string;
	/** Rooms right behind their doors, or a building with corridors. */
	real: boolean;
	/** Rooms on several levels, their names in the middle. */
	library?: boolean;
	condensed: boolean;
	theme: SpaceTheme;
}

export function layoutInside(tree: SpaceTree, o: InsideOptions): Inside {
	const { kids, parent, depth, order } = walkTree(tree);
	const tops = kids.get(TOP) ?? [];
	const ofRoom = (id: string) => (id === HALL ? tops : (kids.get(id) ?? []));
	const mothers = order.filter((id) => ofRoom(id).length > 0 || parent.get(id) === TOP);
	const loci = lociOf(["", ...mothers], (id) => (id ? ofRoom(id) : tops), o.saved);
	const c = o.card;
	/** Its children stand on a piece of their own in the room of the card. */
	const shelved = (id: string) => o.condensed && parent.get(id) !== TOP && ofRoom(id).length > 0 && ofRoom(id).length <= SHELF.most && ofRoom(id).every((k) => !ofRoom(k).length);
	const roomed = (id: string) => ofRoom(id).length > 0 && !shelved(id);
	const first = tops.length > 1 ? HALL : tops[0];
	const blocks = new Map<string, TowerBlock>();
	const out: Inside = { pos: new Map(), parent, depth, angle: new Map(), rooms: new Map(), windows: [], ways: new Map(), roomOf: new Map(), blocks, side: new Map(), order: inOrder({ ofRoom: (id) => ofRoom(id === TOP ? HALL : id), roomed: (id) => ofRoom(id).length > 0 }), sites: new Map(), doorways: new Map(), loci, under: new Map(), card: c, theme: o.theme };
	if (first === undefined) return out;

	/** What stands along the walls: for each level, the four walls in the order they are read. */
	const wallsOf = (id: string): Item[][][] => {
		const ks = ofRoom(id);
		let row: Item[] = [];
		if (!o.condensed) {
			ks.forEach((k, i) => {
				const last = row.at(-1);
				if (roomed(k)) row.push({ kind: "door", id: k, w: PITCH });
				else if (i && last?.kind === "piece" && loci.get(k)!.piece === loci.get(ks[i - 1]!)!.piece) {
					last.ids.push(k);
					last.w += PITCH;
				} else row.push({ kind: "piece", ids: [k], piece: loci.get(k)!.piece, w: PITCH });
			});
		} else if (ks.length) {
			const shelf = (of: string | null, ids: string[]): Item => ({ kind: "shelf", of, ids, w: shelfCols(ids.length) * SHELF.pitch + 0.3 });
			row = [shelf(null, ks), ...ks.filter((k) => ofRoom(k).length).map((k): Item => (roomed(k) ? { kind: "door", id: k, w: PITCH } : shelf(k, ofRoom(k))))];
		}
		const long = (r: Item) => r.w;
		const n = o.library ? levelsFor(row.reduce((a, r) => a + r.w, 0) / PITCH) : 1;
		// Shared out evenly, so that no wall is crowded while others are bare; the stairs have a wall of their own.
		const each = n > 1 ? 3 : 4;
		const groups = o.condensed && row.length > 1 ? [[row[0]!], ...share(row.slice(1), each * n - 1, long)] : share(row, each * n, long);
		const levels = Array.from({ length: Math.max(1, Math.min(n, Math.ceil(groups.length / each))) }, (_, k) => [0, 1, 2, 3].map((w) => (w < each ? (groups[k * each + w] ?? []) : [])));
		// The way in is in the wall across from the front one, near its middle.
		if (id !== first) {
			const back = levels[0]![2]!;
			const all = back.reduce((a, r) => a + r.w, 0);
			let at = 0;
			for (let n = 0; at < back.length && n + back[at]!.w / 2 < all / 2; at++) n += back[at]!.w;
			back.splice(at, 0, { kind: "in", w: WAY_IN });
		}
		return levels;
	};

	const plan = (id: string): Plan => {
		const levels = wallsOf(id);
		const tall = levels.length > 1;
		const long = [0, 0, 0, 0];
		for (const walls of levels) walls.forEach((w, i) => (long[WALL_ORDER[i]!] = Math.max(long[WALL_ORDER[i]!]!, w.reduce((n, r) => n + r.w, 0) * c)));
		const corner = tall ? GALLERY * 0.8 : CORNER;
		const wide = Math.max(LEAST * c, Math.max(long[0]!, long[2]!) + 2 * corner * c);
		const p: Plan = { id, wide, deep: 0, high: 1.6 * c, ups: [], run: 0, pieces: [], shelves: [], things: [], doors: [], books: [], sign: null, wayIn: null, put: [] };
		let front = HANG;
		let high = 1.6;
		let floor = 0;
		levels.forEach((walls, level) => {
			p.ups.push(floor);
			let most = 1.45;
			walls.forEach((w, i) => {
				const side = WALL_ORDER[i]!;
				const row = w.reduce((n, r) => n + r.w, 0) * c;
				if (o.library && !tall && !w.length && ofRoom(id).length) p.books.push({ side, wide: 1.65 });
				let u = -row / 2;
				for (const r of w) {
					const mid = u + (r.w * c) / 2;
					let top = 0;
					if (r.kind === "in") p.wayIn = mid;
					else if (r.kind === "door") {
						p.doors.push({ id: r.id, side, u: mid + AT_DOOR * c, up: floor });
						if (!o.condensed) p.things.push({ id: r.id, side, u: mid + 0.3 * c, up: floor + FOOT, out: 0.2, size: 0.8 * TALL });
						p.put.push({ block: o.condensed ? PLATE + r.id : r.id, of: r.id, side, u: mid, up: floor + HANG, h: o.high(r.id), under: HANG });
						top = HANG + o.high(r.id);
					} else if (r.kind === "piece") {
						p.pieces.push({ side, u: mid, up: floor, n: r.ids.length, piece: r.piece });
						r.ids.forEach((k, j) => {
							const at = u + (j + 0.5) * PITCH * c;
							p.things.push({ id: k, side, u: at, up: floor + FOOT, out: 0.24, size: TALL });
							p.put.push({ block: k, of: k, side, u: at, up: floor + HANG, h: o.high(k), under: HANG });
							top = Math.max(top, HANG + o.high(k));
						});
					} else {
						const cols = shelfCols(r.ids.length);
						const rows = Math.ceil(r.ids.length / cols);
						const tops: number[] = [];
						let up: number = SHELF.foot;
						// The first row is the highest one.
						for (let row = rows - 1; row >= 0; row--) {
							const ks = r.ids.slice(row * cols, (row + 1) * cols);
							tops.push(up);
							ks.forEach((k, j) => {
								const at = mid + (j - (cols - 1) / 2) * SHELF.pitch * c;
								p.things.push({ id: k, side, u: at, up: floor + up, out: 0.2, size: SHELF.thing * 0.9 });
								p.put.push({ block: k, of: k, side, u: at, up: floor + up + SHELF.thing, h: o.high(k), under: SHELF.thing });
							});
							up += SHELF.thing + Math.max(...ks.map(o.high)) + SHELF.gap;
						}
						p.shelves.push({ side, u: mid, up: floor, wide: r.w - 0.14, tall: up, rows: tops });
						top = up;
						if (r.of) {
							p.put.push({ block: PLATE + r.of, of: r.of, side, u: mid, up: floor + up + 0.08, h: o.high(r.of), under: 0 });
							top += 0.08 + o.high(r.of);
						}
					}
					if (side === 0) front = Math.max(front, floor + top);
					most = Math.max(most, top);
					u += r.w * c;
				}
			});
			high = Math.max(high, floor + most);
			// The next gallery, over all that hangs on this level.
			floor += most + 0.22;
		});
		if (tall) p.run = Math.max(0.8, Math.max(...p.ups.slice(1).map((u, k) => u - p.ups[k]!)) * 0.55);
		// Deep enough to see the name on coming in.
		p.deep = Math.max((o.library ? 4.4 : LEAST) * c, Math.max(long[1]!, long[3]!) + 2 * corner * c, tall ? 2 * (p.run + GALLERY) * c : 0);
		if (tall) p.wide = Math.max(p.wide, (2 * GALLERY + 1.9) * c);
		if (id !== HALL) {
			const own = parent.get(id) === TOP && first === id ? id : CAP + id;
			if (o.library) {
				// The room's own name on a lantern in the middle, over one's head: read from every side, over no door.
				const size = Math.min(0.8, 0.95 / o.high(id));
				const up = SIGN;
				p.sign = { up, high: size * o.high(id), wide: size };
				for (const side of [0, 1, 2, 3]) p.put.push({ block: side ? `${CAP}${side} ${id}` : own, of: id, side, u: 0, up, h: o.high(id), under: 0, size });
				high = Math.max(high, up + size * o.high(id) + 0.12);
			} else {
				// Over all that hangs on the front wall.
				p.put.push({ block: own, of: id, side: 0, u: 0, up: front + 0.1, h: o.high(id), under: 0 });
				high = Math.max(high, front + 0.1 + o.high(id));
			}
		}
		p.high = (high + 0.12) * c;
		return p;
	};

	const plans = new Map<string, Plan>();
	const list = [first];
	for (let i = 0; i < list.length; i++) {
		const p = plan(list[i]!);
		plans.set(p.id, p);
		list.push(...p.doors.map((d) => d.id));
	}
	place(out, plans, list, o);
	for (const id of list) {
		const r = out.sites.get(id)!;
		const [w, d] = r.turn % 2 ? [r.deep, r.wide] : [r.wide, r.deep];
		out.rooms.set(id, { id, min: { x: r.x - w / 2, y: r.floor - r.high, z: r.z - d / 2 }, max: { x: r.x + w / 2, y: r.floor, z: r.z + d / 2 } } satisfies HouseRoom);
		for (const b of plans.get(id)!.put) {
			const k = b.size ?? 1;
			// A side of the lantern looks the way a card on that wall does.
			const lamp = (b.size ?? 0) / 2;
			const at = b.size ? { x: [0, 1, 0, -1][b.side]! * lamp * c, z: [1, 0, -1, 0][b.side]! * lamp * c } : onWall(b.side, r, b.u, (SLIM / 2 + 0.02) * c);
			const side = (b.side + r.turn) & 3;
			const flat = side % 2 === 0;
			const h = (b.h * k * c) / 2;
			const half: Half = { x: flat ? (k * c) / 2 : (SLIM / 2) * c, y: h, z: flat ? (SLIM / 2) * c : (k * c) / 2 };
			out.pos.set(b.block, toWorld(r, at.x, b.up * c + h, at.z));
			blocks.set(b.block, { of: b.of, half, face: side });
			out.roomOf.set(b.block, id);
			out.side.set(b.block, side);
			out.under.set(b.block, b.under);
		}
	}
	return out;
}

const meet = (a: Area, b: Area): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1 && a.low <= b.top && b.low <= a.top;

/** Taken ground, by floor of the building. */
class Ground {
	private cells = new Map<string, Area[]>();
	constructor(private readonly size: number) {}
	private *at(level: number, x0: number, x1: number, z0: number, z1: number): Generator<string> {
		const f = (v: number) => Math.floor(v / this.size);
		for (let x = f(x0); x <= f(x1); x++) for (let z = f(z0); z <= f(z1); z++) yield `${level},${x},${z}`;
	}
	/** Nobody else's (`own`: what is kept for that door does not count). */
	free(b: Area, own: string): boolean {
		for (let l = b.low; l <= b.top; l++) for (const k of this.at(l, b.x0, b.x1, b.z0, b.z1)) for (const q of this.cells.get(k) ?? []) if (q.kept !== own && meet(b, q)) return false;
		return true;
	}
	take(b: Area): void {
		for (let l = b.low; l <= b.top; l++) for (const k of this.at(l, b.x0, b.x1, b.z0, b.z1)) {
			const list = this.cells.get(k);
			if (list) list.push(b);
			else this.cells.set(k, [b]);
		}
	}
}
interface Area {
	x0: number;
	x1: number;
	z0: number;
	z1: number;
	low: number;
	top: number;
	/** Kept free for the corridor of this door. */
	kept?: string;
}

/** A longer corridor than this is no short one: a lift goes there instead. */
const FAR = 8;
/** How many floors a lift can go up or down. */
const FLOORS = 40;

/** How a corridor goes: how far straight, which way it turns, how far then, how many floors up. */
interface Try {
	a: number;
	turn: number;
	b: number;
	up: number;
	cost: number;
}

/** Puts the rooms where they go: each behind its door, or at the end of a corridor where there is room. */
function place(out: Inside, plans: Map<string, Plan>, list: string[], o: InsideOptions): void {
	const c = o.card;
	// A floor is as high as most rooms are; a higher room takes the floors over it too.
	const highs = [...plans.values()].map((p) => p.high).sort((a, b) => a - b);
	const storey = Math.min(3.4 * c, highs[Math.floor(highs.length * 0.7)]!) + 0.3 * c;
	const levels = new Map<string, number>();
	const ground = new Ground(4 * c);
	const stand = (id: string, turn: number, x: number, z: number, level: number, above?: Look): InsideRoom => {
		const { put: _, ...p } = plans.get(id)!;
		return { ...p, turn, x, z, floor: -level * storey, look: lookOf(o.theme, id, out.loci.get(id)?.room ?? 5, above) };
	};
	const area = (r: InsideRoom, level: number): Area => {
		const [w, d] = r.turn % 2 ? [r.deep, r.wide] : [r.wide, r.deep];
		const m = 0.12 * c;
		return { x0: r.x - w / 2 - m, x1: r.x + w / 2 + m, z0: r.z - d / 2 - m, z1: r.z + d / 2 + m, low: level, top: level + Math.ceil((r.high + 0.3 * c) / storey) - 1 };
	};
	const half = (HALLWAY.w / 2 + 0.06) * c;
	const along = (a: Vec3, b: Vec3, low: number, top: number): Area => ({ x0: Math.min(a.x, b.x) - half, x1: Math.max(a.x, b.x) + half, z0: Math.min(a.z, b.z) - half, z1: Math.max(a.z, b.z) + half, low, top });
	/** Short corridors first: how far straight, which way it turns, how far then, how many floors up. */
	const tries: Try[] = [];
	const NONE: Try[] = [];
	if (o.real) {
		const climb = (n: number) => (Math.abs(n) * storey * 0.9) / c + 0.7;
		for (let i = 0; i < 26; i++) for (const up of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6]) {
			const a = HALLWAY.least + i * 0.9;
			if (up) tries.push({ a: a + climb(up) - 0.7, turn: 0, b: 0, up, cost: a + climb(up) });
			else tries.push({ a, turn: 0, b: 0, up, cost: a });
			for (const turn of [1, -1]) for (let j = 0; j < 26; j++) {
				const b = HALLWAY.least + j * 0.9 + (up ? climb(up) : 0);
				tries.push({ a, turn, b, up, cost: a + b + 0.4 });
			}
		}
		tries.splice(0, tries.length, ...tries.filter((t) => t.cost < FAR + (storey / c) * Math.abs(t.up)).sort((x, y) => x.cost - y.cost));
	}
	/** The ground under a stretch that climbs `up` floors from `level`: each part of the stairs only on the floors it goes through. */
	const stairs = (a: Vec3, b: Vec3, level: number, up: number): Area[] => {
		const n = Math.abs(up);
		if (!n) return [along(a, b, level, level)];
		const at = (t: number): Vec3 => ({ x: a.x + (b.x - a.x) * t, y: 0, z: a.z + (b.z - a.z) * t });
		return Array.from({ length: n }, (_, i) => {
			const l = level + Math.sign(up) * i;
			return along(at(i / n), at((i + 1) / n), Math.min(l, l + Math.sign(up)), Math.max(l, l + Math.sign(up)));
		});
	};
	const cabin = (start: Vec3, dir: number): Vec3 => step(start, dir, (THICK / 2 + HALLWAY.w / 2) * c);
	const shaft = (cab: Vec3, low: number, top: number): Area => {
		const q = half - 0.12 * c;
		return { x0: cab.x - q, x1: cab.x + q, z0: cab.z - q, z1: cab.z + q, low, top };
	};
	/**
	 * What is kept free behind each door until its own room is placed: a way out (room for a flight of
	 * stairs where a wall has several doors), and the floors over it, so that a lift can always go up.
	 */
	const lanes = (r: InsideRoom, level: number, tight = false): Area[] =>
		o.real
			? r.doors.flatMap((d) => {
					const alone = r.doors.filter((x) => x.side === d.side).length === 1;
					const at = onWall(d.side, r, d.u, 0);
					const from = toWorld(r, at.x, 0, at.z);
					const dir = d.side + r.turn + 2;
					return [
						{ ...along(step(from, dir, half + 0.13 * c), step(from, dir, alone || tight ? 1.4 * c : storey * 0.9 + 0.4 * c), level, level), kept: d.id },
						{ ...shaft(cabin(from, dir), level + 1, level + 6), kept: d.id },
					];
				})
			: [];
	const first = stand(list[0]!, 0, 0, 0, 0);
	out.sites.set(first.id, first);
	levels.set(first.id, 0);
	for (const b of [area(first, 0), ...lanes(first, 0)]) ground.take(b);
	for (const mother of list) {
		const m = out.sites.get(mother)!;
		const level = levels.get(mother)!;
		// The outer doors of a wall first: their corridors turn aside, the others go on or climb.
		const outer = (x: { side: number; u: number }) => -Math.abs(x.u - (Math.min(...m.doors.filter((y) => y.side === x.side).map((y) => y.u)) + Math.max(...m.doors.filter((y) => y.side === x.side).map((y) => y.u))) / 2);
		for (const d of [...m.doors].sort((a, b) => outer(a) - outer(b))) {
			const p = plans.get(d.id)!;
			const at = onWall(d.side, m, d.u, 0);
			const start = toWorld(m, at.x, d.up * c, at.z);
			const out0 = (d.side + m.turn + 2) & 3;
			/** The room whose way in is at `end`, come upon going `dir`. */
			const behind = (end: Vec3, dir: number, l: number): InsideRoom => {
				const r = stand(d.id, (dir + 2) & 3, 0, 0, l, m.look);
				const e = onWall(2, p, p.wayIn!, 0);
				const w = toWorld(r, e.x, 0, e.z);
				return { ...r, x: end.x - w.x, z: end.z - w.z };
			};
			let done = null as { r: InsideRoom; way: Way; l: number; areas: Area[] } | null;
			// How far straight on it can go at all.
			let reach = 0;
			for (let a = HALLWAY.least; o.real && a < 24.3 && ground.free(along(step(start, out0, half + 0.13 * c), step(start, out0, a * c), level, level), d.id); a += 0.9) reach = a;
			// Where it is crowded, less is kept free before the doors of the new room.
			for (const tight of [false, true]) for (const t of (done ? NONE : tries) as Try[]) {
				if ((t.turn || !t.up) && t.a > reach + 0.01) continue;
				const l = level + t.up;
				const dir = (out0 + t.turn) & 3;
				const p1 = step(start, out0, t.a * c, t.turn ? 0 : t.up * storey);
				const end = t.turn ? step(p1, dir, t.b * c, t.up * storey) : p1;
				const areas = t.turn ? [along(step(start, out0, half + 0.13 * c), p1, level, level), ...stairs(step(p1, dir, half * 2), step(end, dir, -half - 0.13 * c), level, t.up)] : stairs(step(start, out0, half + 0.13 * c), step(end, dir, -half - 0.13 * c), level, t.up);
				if (!areas.every((b) => ground.free(b, d.id))) continue;
				const r = behind(end, dir, l);
				const mine = [area(r, l), ...lanes(r, l, tight)];
				if (!mine.every((b, i) => ground.free(b, d.id) && (!i || !areas.some((a) => meet(a, b))))) continue;
				done = { r, l, areas: [...areas, ...mine], way: { id: d.id, mother, path: t.turn ? [start, p1, end] : [start, end], dirs: t.turn ? [out0, dir] : [out0], corridor: true } };
				break;
			}
			// A lift right behind the door, to the nearest floor with room for it: ahead, or to a side.
			const cab = cabin(start, out0);
			for (const tight of o.real && !done ? [false, true] : []) for (let n = 2; n < 2 * FLOORS && !done; n++) {
				const l = level + (n % 2 ? -1 : 1) * (n >> 1);
				const to = step(cab, 0, 0, (l - level) * storey);
				// The floor of the mother's room is its own up to the wall: the cabin stands right behind it.
				const areas: Area[] = [level < l ? shaft(cab, level + 1, l) : shaft(cab, l, level - 1), along(step(start, out0, half + 0.13 * c), step(start, out0, half + 0.14 * c), level, level)];
				if (!areas.every((b) => ground.free(b, d.id))) continue;
				for (const turn of [0, 1, -1]) {
					const dir = (out0 + turn) & 3;
					const end = step(to, dir, (THICK / 2 + HALLWAY.w / 2) * c);
					const r = behind(end, dir, l);
					const mine = [area(r, l), ...lanes(r, l, tight)];
					if (!mine.every((b, i) => ground.free(b, d.id) && (!i || !areas.some((a) => meet(a, b))))) continue;
					done = { r, l, areas: [...areas, ...mine], way: { id: d.id, mother, path: [start, cab, to, end], dirs: [out0, dir, dir], corridor: true, lift: true } };
					break;
				}
			}
			if (!done) {
				// Right behind the door (in a building: nowhere was there room for a corridor).
				const end = step(start, out0, THICK * c);
				const r = o.real ? behind(end, out0, level) : { ...behind(end, out0, 0), floor: end.y };
				done = { r, l: level, areas: o.real ? [area(r, level)] : [], way: { id: d.id, mother, path: [start, end], dirs: [out0], corridor: false } };
			}
			for (const b of done.areas) ground.take(b);
			out.sites.set(d.id, done.r);
			levels.set(d.id, done.l);
			out.doorways.set(d.id, done.way);
		}
	}
}

// ---------- what is drawn ----------

export interface InsideColors {
	tone(c: Rgb): Rgb;
	of(id: string): Rgb;
	dark: Rgb;
}

/** A leg that climbs has a level piece at each end. */
const LEVEL = 0.35;

/** The rooms and corridors of `ids`, each a part of its own (`ways`: those of the corridors). */
export function insideShapes(s: Inside, ids: Iterable<string>, colors: InsideColors): { data: Float32Array; parts: { room: string; way: boolean; first: number; count: number }[] } {
	const kit = new Kit(colors.tone);
	const parts: { room: string; way: boolean; first: number; count: number }[] = [];
	for (const id of ids) {
		const r = s.sites.get(id);
		if (!r) continue;
		let first = kit.count;
		drawRoom(kit, s, r, colors);
		parts.push({ room: id, way: false, first, count: kit.count - first });
		const way = s.doorways.get(id);
		if (!way) continue;
		first = kit.count;
		drawWay(kit, s, way, r.look, colors);
		parts.push({ room: id, way: true, first, count: kit.count - first });
	}
	return { data: kit.data(), parts };
}

type P = [number, number, number];

/** A wall of `long`, from 0 to `h`, with doorways cut out; `at` puts a point of it in the kit's space. */
function wallWith(kit: Kit, long: number, y0: number, h: number, holes: { u: number; w: number; h: number }[], at: (u: number, up: number) => P, behind: P, color: Rgb): void {
	const flat = (a: number, b: number, low: number, top: number) => b - a > 1e-3 && top - low > 1e-3 && kit.sheet(at(a, low), at(b, low), at(b, top), at(a, top), behind, color);
	let from = -long / 2;
	for (const o of [...holes].sort((a, b) => a.u - b.u)) {
		flat(from, o.u - o.w / 2, y0, h);
		flat(o.u - o.w / 2, o.u + o.w / 2, Math.max(y0, o.h), h);
		from = o.u + o.w / 2;
	}
	flat(from, long / 2, y0, h);
}

function drawRoom(kit: Kit, s: Inside, r: InsideRoom, colors: InsideColors): void {
	const c = s.card;
	const { look } = r;
	const yaw = (r.turn * Math.PI) / 2;
	const here = { x: r.x, y: r.floor, z: r.z };
	const [w, d, h] = [r.wide, r.deep, r.high];
	const gate = { w: DOOR.w * c, h: DOOR.h * c };
	kit.place(here, yaw, 1);
	kit.sheet([-w / 2, 0, -d / 2], [w / 2, 0, -d / 2], [w / 2, 0, d / 2], [-w / 2, 0, d / 2], [0, -1000, 0], look.floor);
	drawFloor(kit, look, w, d, c, 0.004 * c, true);
	const pale: Rgb = [0.5 + look.wall[0] / 2, 0.5 + look.wall[1] / 2, 0.5 + look.wall[2] / 2];
	if (!look.open) {
		kit.sheet([-w / 2, h, -d / 2], [w / 2, h, -d / 2], [w / 2, h, d / 2], [-w / 2, h, d / 2], [0, h + 1000, 0], pale);
		const n = Math.max(2, Math.round(w / (1.3 * c)));
		for (let i = 1; i < n; i++) kit.box(-w / 2 + (i * w) / n, h - 0.07 * c, 0, 0.09 * c, 0.07 * c, d, look.other);
	}
	for (const side of [0, 1, 2, 3]) {
		const long = side % 2 ? d : w;
		const holes = r.doors.filter((x) => x.side === side).map((x) => ({ id: x.id, u: x.u, up: x.up * c, w: gate.w, h: x.up * c + gate.h }));
		if (side === 2 && r.wayIn !== null) holes.push({ id: r.id, u: r.wayIn, up: 0, ...gate });
		const on = (out: number) => (u: number, up: number): P => {
			const p = onWall(side, r, u, out);
			return [p.x, up, p.z];
		};
		const far = on(-1000)(0, h / 2);
		r.ups.forEach((up, k) => {
			const mine = holes.filter((x) => Math.abs(x.up - up * c) < 1);
			wallWith(kit, long, up * c, k + 1 < r.ups.length ? r.ups[k + 1]! * c : h, mine, on(0), far, look.wall);
			wallWith(kit, long, up * c, (up + 0.12) * c, mine, on(0.012 * c), far, look.other);
		});
		wallWith(kit, long, h - 0.06 * c, h, [], on(0.012 * c), far, look.other);
		for (const x of holes) {
			const p = onWall(side, r, x.u, 0.03 * c);
			kit.place(toWorld(r, p.x, x.up, p.z), yaw + (side * Math.PI) / 2, c);
			const edge = colors.of(x.id);
			for (const e of [-1, 1]) kit.box(e * (DOOR.w / 2 + 0.035), 0, 0, 0.07, DOOR.h, 0.06, edge);
			kit.box(0, DOOR.h - 0.02, 0, DOOR.w + 0.14, 0.05, 0.07, edge);
			kit.place(here, yaw, 1);
		}
	}
	const turned = (side: number, u: number, out: number, up: number, scale: number) => {
		const p = onWall(side, r, u, out * c);
		kit.place(toWorld(r, p.x, up * c, p.z), yaw + (side * Math.PI) / 2, scale * c);
	};
	for (const p of r.pieces) {
		turned(p.side, p.u, 0.01, p.up, 1);
		const piece = pieceOf(s.theme, look, p.piece);
		FURNITURE[piece]![1](kit, p.n * 1.04, HUES[(p.piece * 7 + look.name.length * 3) % HUES.length]!);
	}
	for (const p of r.shelves) {
		turned(p.side, p.u, 0, p.up, 1);
		const wood = look.other;
		const back: Rgb = [wood[0] * 0.55 + pale[0] * 0.45, wood[1] * 0.55 + pale[1] * 0.45, wood[2] * 0.55 + pale[2] * 0.45];
		kit.box(0, 0, 0.008, p.wide, p.tall, 0.016, back);
		for (const x of [-1, 1]) kit.box(x * (p.wide / 2 + 0.02), 0, 0.19, 0.05, p.tall + 0.04, 0.38, wood);
		kit.box(0, 0, 0.18, p.wide, SHELF.foot - 0.03, 0.36, wood);
		for (const up of [...p.rows, p.tall]) kit.box(0, up - 0.035, 0.19, p.wide, 0.035, 0.38, wood);
	}
	for (const t of r.things) {
		const l = s.loci.get(t.id)!;
		if (r.doors.some((x) => x.id === t.id && x.side === t.side)) {
			// Beside a door: on a stand of its own.
			turned(t.side, t.u, t.out, t.up - FOOT, 1);
			kit.box(0, 0, 0, 0.3, 0.05, 0.3, look.other);
			kit.drum(0, 0.05, 0, 0.09, 0.07, FOOT - 0.09, look.other, 8);
			kit.box(0, FOOT - 0.04, 0, 0.32, 0.04, 0.32, look.other);
		}
		turned(t.side, t.u, t.out, t.up, t.size);
		OBJECTS[l.object]![1](kit, HUES[l.color]!);
	}
	for (const b of r.books) {
		turned(b.side, 0, 0, 0, 1);
		bookWall(kit, b.wide, () => 0, 1.45, look.other, bookSeed(r.id) + b.side);
	}
	if (r.sign) {
		kit.place(here, yaw, c);
		const top = r.sign.up + r.sign.high;
		kit.box(0, top, 0, r.sign.wide + SLIM + 0.06, 0.04, r.sign.wide + SLIM + 0.06, look.other);
		if (h / c > top + 0.05) kit.drum(0, top + 0.04, 0, 0.012, 0.012, h / c - top - 0.04, look.other, 5);
	}
	const lv = levelsOf(s, r);
	if (r.ups.length > 1) {
		kit.place(here, yaw, c);
		drawLevels(kit, lv, look);
		// Books along the stairs, as high as each flight leaves room.
		r.ups.slice(1).forEach((up, k) => {
			turned(1, 0, 0, 0, 1);
			const from = r.ups[k]!;
			bookWall(kit, 2 * r.run, (u) => from + ((u + r.run) / (2 * r.run) + 0.12) * (up - from) + 0.15, (r.ups[k + 2] ?? h / c) - 0.25, look.other, bookSeed(r.id) + k);
		});
	}
	for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
		// Where one goes round to the stairs the corners stay free.
		if (r.ups.length > 1) break;
		kit.place(toWorld(r, sx * (w / 2 - 0.27 * c), 0, sz * (d / 2 - 0.27 * c)), yaw, c);
		look.corner(kit, Math.min(1.5, (h / c) * 0.75));
	}
}

/** A lift: its shaft from the lower floor to the upper one, with a lit band at every floor's height. */
function drawLift(kit: Kit, s: Inside, way: Way, look: Look, jamb: (p: Vec3, dir: number) => void): void {
	const c = s.card;
	const [, cab, to, end] = way.path as [Vec3, Vec3, Vec3, Vec3];
	const [first, , last] = way.dirs as [number, number, number];
	jamb(step(end, last, (-THICK / 2) * c), last);
	const [w, h] = [HALLWAY.w / 2, HALLWAY.h];
	const rise = (cab.y - to.y) / c;
	const [low, high] = [Math.min(0, rise), Math.max(0, rise) + h];
	const flat = (y: number, color: Rgb, behind: number) => kit.sheet([-w, y, -w], [w, y, -w], [w, y, w], [-w, y, w], [0, behind, 0], color);
	for (let k = 0; k < 4; k++) {
		const dir = (first + k) & 3;
		kit.place(cab, (dir * Math.PI) / 2, c);
		if (!k) {
			flat(0, look.floor, -1000);
			flat(rise, look.floor, -1000);
			flat(high, look.wall, 1000);
		}
		const doors = [k === 2 ? [0] : [], dir === last ? [rise] : []].flat().sort((a, b) => a - b);
		const at = (u: number, up: number): P => [u, up, w];
		let y = low;
		for (const d of doors) {
			if (d > y) wallWith(kit, 2 * w, y, d, [], at, [0, 0, 1000], look.wall);
			wallWith(kit, 2 * w, d, d + h, [{ u: 0, w: DOOR.w, h: d + DOOR.h }], at, [0, 0, 1000], look.wall);
			y = d + h;
		}
		if (high > y + 0.001) wallWith(kit, 2 * w, y, high, [], at, [0, 0, 1000], look.wall);
		kit.box(-w + 0.04, low, w - 0.04, 0.06, high - low, 0.06, look.other);
		for (let b = low + h; b < high - 0.1; b += 0.8) kit.box(0, b, w - 0.02, 2 * w, 0.06, 0.04, [0.98, 0.85, 0.5]);
	}
}

/** What is between a door and the room behind it: the thickness of the wall, or a corridor. */
function drawWay(kit: Kit, s: Inside, way: Way, look: Look, colors: InsideColors): void {
	const c = s.card;
	const [dw, dh, t] = [DOOR.w / 2, DOOR.h, way.corridor ? THICK / 2 : THICK];
	/** The sides of a doorway, seen going through it. */
	const jamb = (p: Vec3, dir: number) => {
		kit.place(p, (dir * Math.PI) / 2, c);
		for (const e of [-1, 1]) kit.sheet([e * dw, 0, 0], [e * dw, 0, t], [e * dw, dh, t], [e * dw, dh, 0], [e * 1000, 0, 0], look.other);
		kit.sheet([-dw, dh, 0], [dw, dh, 0], [dw, dh, t], [-dw, dh, t], [0, 1000, 0], look.other);
		kit.sheet([-dw, 0.002, 0], [dw, 0.002, 0], [dw, 0.002, t], [-dw, 0.002, t], [0, -1000, 0], look.other);
	};
	const { path, dirs } = way;
	jamb(path[0]!, dirs[0]!);
	if (!way.corridor) return;
	const last = path.length - 1;
	if (way.lift) return drawLift(kit, s, way, look, jamb);
	jamb(step(path[last]!, dirs.at(-1)!, -t * c), dirs.at(-1)!);
	const [w, h] = [HALLWAY.w / 2, HALLWAY.h];
	const ring = (x: number, long: number, from: P, behind: P, color: Rgb) => wallWith(kit, long, 0, h, [{ u: x, w: 2 * dw, h: dh }], (u, up) => [u, up, from[2]], behind, color);
	for (let i = 0; i < dirs.length; i++) {
		const dir = dirs[i]!;
		const [a, b] = [path[i]!, path[i + 1]!];
		const long = Math.hypot(b.x - a.x, b.z - a.z) / c;
		const rise = (a.y - b.y) / c;
		const [from, to] = [i ? w : t, i < dirs.length - 1 ? long - w : long - t];
		kit.place(a, (dir * Math.PI) / 2, c);
		// The end walls, with the doorway in them.
		if (!i) ring(0, 2 * w, [0, 0, t], [0, 0, -1000], look.wall);
		// Level, then the stairs, then level again.
		const [s0, s1] = rise ? [from + LEVEL, to - LEVEL] : [to, to];
		const up = (z: number) => (z <= s0 ? 0 : z >= s1 ? rise : (rise * (z - s0)) / (s1 - s0));
		for (const [p, q] of rise ? [[from, s0], [s0, s1], [s1, to]] : [[from, to]]) {
			const [u, v] = [up(p!), up(q!)];
			const strip = (x0: number, h0: number, x1: number, h1: number, behind: P, color: Rgb) => kit.sheet([x0, u + h0, p!], [x1, u + h1, p!], [x1, v + h1, q!], [x0, v + h0, q!], behind, color);
			if (u === v) strip(-w, 0, w, 0, [0, -1000, 0], look.floor);
			strip(-w, h, w, h, [0, 1000, 0], look.wall);
			for (const e of [-1, 1]) {
				strip(e * w, 0, e * w, h, [e * 1000, 0, 0], look.wall);
				strip(e * (w - 0.01), 0, e * (w - 0.01), 0.1, [e * 1000, 0, 0], look.other);
			}
		}
		if (rise) {
			const n = Math.max(3, Math.round(Math.abs(rise) / 0.14));
			for (let k = 0; k < n; k++) {
				const z = s0 + ((k + 0.5) * (s1 - s0)) / n;
				const top = (rise * (k + (rise > 0 ? 1 : 0))) / n;
				kit.box(0, top - 0.3, z, 2 * w, 0.3, (s1 - s0) / n, look.floor, k % 2 ? look.other : look.floor);
			}
		}
		// Pictures and lights along the way.
		const spots = Math.floor((to - from) / 0.8);
		for (let k = 0; k < spots; k++) {
			const z = from + ((k + 0.5) * (to - from)) / spots;
			const e = k % 2 ? 1 : -1;
			const y = up(z);
			if (k % 3 === 2) {
				kit.box(e * (w - 0.03), y + 0.82, z, 0.05, 0.12, 0.05, colors.dark);
				kit.drum(e * (w - 0.07), y + 0.94, z, 0.05, 0.02, 0.1, [0.98, 0.8, 0.4], 7);
			} else {
				kit.box(e * (w - 0.015), y + 0.6, z, 0.03, 0.38, 0.32, [0.86, 0.68, 0.3]);
				kit.box(e * (w - 0.02), y + 0.63, z, 0.04, 0.32, 0.26, HUES[(k * 3 + way.id.length) % HUES.length]!);
				kit.taper(e * (w - 0.03), y + 0.63, z, 0.04, 0.2, 0.04, 0.02, 0.16, look.other);
			}
		}
		if (i === dirs.length - 1) {
			kit.place(step(b, dir, -t * c), (dir * Math.PI) / 2, c);
			ring(0, 2 * w, [0, 0, 0], [0, 0, 1000], look.wall);
		} else {
			// The corner: the walls ahead and on the side it does not turn to.
			const on = dirs[i + 1]! === ((dir + 1) & 3) ? 1 : -1;
			kit.sheet([-w, 0, to], [w, 0, to], [w, 0, to + 2 * w], [-w, 0, to + 2 * w], [0, -1000, 0], look.floor);
			kit.sheet([-w, h, to], [w, h, to], [w, h, to + 2 * w], [-w, h, to + 2 * w], [0, 1000, 0], look.wall);
			kit.sheet([-w, 0, to + 2 * w], [w, 0, to + 2 * w], [w, h, to + 2 * w], [-w, h, to + 2 * w], [0, 0, 10000], look.wall);
			const x = -on * w;
			kit.sheet([x, 0, to], [x, 0, to + 2 * w], [x, h, to + 2 * w], [x, h, to], [-on * 1000, 0, 0], look.wall);
			kit.box(0, 0, to + 2 * w - 0.14, 0.5, 0.3, 0.24, look.other);
		}
	}
}

/** The leaves of some doors, each open by 0 to 1: they swing away from the room their card is in. */
export function doorLeaves(s: Inside, doors: Iterable<{ id: string; open: number }>, colors: InsideColors): Float32Array {
	const kit = new Kit(colors.tone);
	const c = s.card;
	for (const { id, open } of doors) {
		const way = s.doorways.get(id);
		if (!way) continue;
		const yaw = (way.dirs[0]! * Math.PI) / 2;
		const dir = way.dirs[0]!;
		// Hinged at its left, seen from the mother's room.
		const hinge = step(step(way.path[0]!, dir, 0.03 * c), dir + 1, (DOOR.w / 2) * c);
		kit.place(hinge, yaw + open * 1.75, c);
		const color = colors.of(id);
		const pale: Rgb = [0.5 + color[0] / 2, 0.5 + color[1] / 2, 0.5 + color[2] / 2];
		kit.box(-DOOR.w / 2, 0, 0, DOOR.w, DOOR.h, 0.04, color);
		for (const z of [-0.024, 0.024]) {
			for (const [y, h] of [[0.08, 0.36], [0.52, 0.4]] as const) kit.box(-DOOR.w / 2, y, z, DOOR.w * 0.7, h, 0.01, pale);
			kit.drum(-DOOR.w + 0.07, 0.47, z * 1.7, 0.025, 0.025, 0.04, [0.9, 0.75, 0.35], 7);
		}
	}
	return kit.data();
}

// ---------- walking ----------

/** The room's levels in widths of a card, as library.ts knows them. */
export const levelsOf = (s: Inside, r: InsideRoom): Levels => ({ wide: r.wide / s.card, deep: r.deep / s.card, ups: r.ups, run: r.run });

/** Where the feet are of an eye at `e`: on a floor, a step, or floating at that height (`toEye`: back). */
export const feetOf = (s: Inside, r: InsideRoom, e: Vec3): Spot => {
	const q = toRoom(r, e);
	return { x: q.x / s.card, z: q.z / s.card, up: q.y / s.card - eyeOver(s, r) };
};
export const eyeOver = (s: Inside, r: InsideRoom): number => (r.ups.length > 1 ? EYE : Math.min(EYE, (r.high * 0.6) / s.card));
export const toEye = (s: Inside, r: InsideRoom, p: Spot): Vec3 => toWorld(r, p.x * s.card, (p.up + eyeOver(s, r)) * s.card, p.z * s.card);

/** The eye's way on foot between two places of a room with galleries: along them, up and down the stairs. */
export function onFoot(s: Inside, r: InsideRoom, a: Vec3, b: Vec3): Camera[] {
	const lv = levelsOf(s, r);
	const pts = wayTo(lv, settle(lv, feetOf(s, r, a)), settle(lv, feetOf(s, r, b))).map((p) => toEye(s, r, p));
	return pts.map((p, i) => {
		// Looking where one goes; at the end, as before.
		const [m, n] = i + 1 < pts.length ? [p, pts[i + 1]!] : [pts[i - 1] ?? a, p];
		const flat = Math.hypot(n.x - m.x, n.z - m.z);
		if (flat < 1) return lookFrom(p, Math.atan2(p.x - b.x, p.z - b.z), 0, s.card);
		return lookFrom(p, Math.atan2(m.x - n.x, m.z - n.z), Math.atan2(n.y - m.y, flat) * 0.6, s.card);
	});
}

/** Where one stands to take in a room, having come in. */
export function standIn(s: Inside, id: string): Camera {
	const r = s.sites.get(id)!;
	const e = toWorld(r, 0, Math.min(EYE * s.card, r.high * 0.6), r.deep / 2 - 0.4 * s.card);
	// A little upward where the name hangs in the middle.
	return lookFrom(e, (r.turn * Math.PI) / 2, r.sign ? -0.16 : 0, s.card);
}

/** The rooms gone through from one to another, both included. */
export function roomsBetween(s: Inside, a: string, b: string): string[] {
	const up = (id: string) => {
		const out = [id];
		for (let w = s.doorways.get(id); w; w = s.doorways.get(w.mother)) out.push(w.mother);
		return out;
	};
	const [x, y] = [up(a), up(b)];
	const meet = x.find((id) => y.includes(id));
	if (meet === undefined) return [b];
	return [...x.slice(0, x.indexOf(meet) + 1), ...y.slice(0, y.indexOf(meet)).reverse()];
}

/** The eye's way through a door (`back`: out of the room behind it). */
export function throughDoor(s: Inside, id: string, back: boolean): Camera[] {
	const way = s.doorways.get(id)!;
	const c = s.card;
	const { path, dirs } = way;
	const lift = 0.78 * c;
	const pts = [step(path[0]!, dirs[0]!, -0.75 * c), path[0]!, ...path.slice(1, -1), path.at(-1)!, step(path.at(-1)!, dirs.at(-1)!, 0.5 * c)].map((p) => ({ x: p.x, y: p.y - lift, z: p.z }));
	/** The leg each point ends. */
	const legs = [dirs[0]!, dirs[0]!, ...dirs.slice(0, -1), dirs.at(-1)!, dirs.at(-1)!];
	const cams = pts.map((p, i) => {
		// Going `dir` the eye looks along it: forward is (-sin yaw, -cos yaw).
		const ahead = back ? legs[i]! : (legs[i + 1] ?? legs[i]!);
		return lookFrom(p, ((ahead + (back ? 0 : 2)) * Math.PI) / 2, 0, c);
	});
	return back ? cams.reverse() : cams;
}

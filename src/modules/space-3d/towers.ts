/**
 * A tower in every room (26 Dec): rooms with a structure of blocks in the middle, a different card
 * on each outer face. Pure math, no DOM.
 *
 * A room belongs to a card with children, whose name crowns the tower; the children go down each side
 * in order, column by column, side after side. A child with children of its own sends its branch through
 * the one opening of its room, which stands right behind the wall (see palace).
 */
import type { Half } from "./boxes";
import { AXES, middle, type Cell3, type House, type HouseRoom, type Turn3, type Window3 } from "./house";
import { TOP, walkTree, type SpaceTree, type Vec3 } from "./layout";

export interface TowerOptions {
	/** Width of a card. */
	card: number;
	/** Room between a tower and the walls. */
	aisle: number;
	/** Height of a card as a share of its width. */
	high(id: string): number;
}

/** A block of a tower: its size, and the only face that carries text (none: -1, all round: null). */
export interface TowerBlock {
	/** The card it shows, or whose color it has. */
	of: string;
	half: Half;
	face: number | null;
}

export interface Towers extends House {
	blocks: Map<string, TowerBlock>;
	/** The side each card is on: 0 front, 1 right, 2 back, 3 left. */
	side: Map<string, number>;
	/** The way a presentation goes: a tower all round, then along each branch. */
	order: string[];
}

export const CAP = "\u0001cap ";
export const CORE = "\u0001core ";
const SIDE_DIRS: readonly Cell3[] = [
	[0, 0, 1],
	[1, 0, 0],
	[0, 0, -1],
	[-1, 0, 0],
];
const GAP = 14;
/** How far a card stands out of its tower. */
export const SLAB = 34;

/** `n` cards shared by the four sides: how many on each, in how many columns. */
export function shares(n: number): { per: number; cols: number; rows: number } {
	const per = Math.max(1, Math.ceil(n / 4));
	const cols = Math.ceil(per / 4);
	return { per, cols, rows: Math.ceil(per / cols) };
}

/** The towers themselves, wherever they stand: `stand` puts one down, with its cards. */
export function towerPlans(tree: SpaceTree, o: TowerOptions) {
	const { kids, parent, depth, order } = walkTree(tree);
	const ofRoom = (id: string) => kids.get(id) ?? [];
	const roomed = (id: string) => ofRoom(id).length > 0 || parent.get(id) === TOP;
	const side = new Map<string, number>();
	const plan = new Map<string, { cols: number; rows: number; per: number; high: number; wide: number; tall: number; cap: number }>();
	for (const id of order) {
		if (!roomed(id)) continue;
		const ks = ofRoom(id);
		const s = shares(ks.length);
		ks.forEach((k, i) => side.set(k, Math.floor(i / s.per)));
		const high = o.card * Math.max(0.28, ...ks.map((k) => o.high(k)));
		const cap = o.card * o.high(id);
		// Its cards, a gap, and its name on top.
		plan.set(id, { ...s, high, cap, wide: s.cols * (o.card + GAP) + GAP, tall: (ks.length ? s.rows * (high + GAP) : 0) + GAP + cap });
	}
	const pos = new Map<string, Vec3>();
	const roomOf = new Map<string, string>();
	const blocks = new Map<string, TowerBlock>();
	const stand = (id: string, m: { x: number; z: number }, floor: number): void => {
		const p = plan.get(id)!;
		// The first card has its only block here; the others have theirs on their mother's tower.
		const top = parent.get(id) === TOP ? id : CAP + id;
		const y = floor - p.tall + p.cap / 2;
		pos.set(top, { x: m.x, y, z: m.z });
		blocks.set(top, { of: id, half: { x: o.card / 2, y: p.cap / 2, z: o.card / 2 }, face: null });
		roomOf.set(top, id);
		const ks = ofRoom(id);
		if (!ks.length) return;
		// The core goes down to the floor.
		const head = y + p.cap / 2 + GAP / 2;
		const core = CORE + id;
		pos.set(core, { x: m.x, y: (head + floor) / 2, z: m.z });
		blocks.set(core, { of: id, half: { x: p.wide / 2, y: (floor - head) / 2, z: p.wide / 2 }, face: -1 });
		roomOf.set(core, id);
		ks.forEach((k, i) => {
			const s = side.get(k)!;
			const n = i % p.per;
			const [col, row] = [Math.floor(n / p.rows), n % p.rows];
			const u = (col - (p.cols - 1) / 2) * (o.card + GAP);
			const out = p.wide / 2 + SLAB / 2;
			// Right as seen from outside the side.
			const [dx, , dz] = SIDE_DIRS[s]!;
			pos.set(k, { x: m.x + dx * out + dz * u, y: head + GAP + p.high / 2 + row * (p.high + GAP), z: m.z + dz * out - dx * u });
			blocks.set(k, { of: k, half: { x: dx ? SLAB / 2 : o.card / 2, y: p.high / 2, z: dx ? o.card / 2 : SLAB / 2 }, face: s });
			roomOf.set(k, id);
		});
	};
	return { parent, depth, ofRoom, roomed, side, plan, pos, roomOf, blocks, stand };
}

/** The way a presentation goes: a tower all round, then along each branch. */
export function inOrder({ ofRoom, roomed }: Pick<ReturnType<typeof towerPlans>, "ofRoom" | "roomed">): string[] {
	const way: string[] = [];
	const visit = [...ofRoom(TOP)].reverse();
	const tops = new Set(visit);
	while (visit.length) {
		const id = visit.pop()!;
		if (tops.has(id)) way.push(id);
		way.push(...ofRoom(id));
		visit.push(...ofRoom(id).filter(roomed).reverse());
	}
	return way;
}

export function layoutTowers(tree: SpaceTree, o: TowerOptions): Towers {
	const all = towerPlans(tree, o);
	const { parent, depth, ofRoom, roomed, side, plan } = all;
	const rooms = palace(ofRoom, roomed, (id) => {
		const p = plan.get(id)!;
		const across = p.wide + 2 * SLAB + 2 * o.aisle;
		// Room over the tower's name for the branches.
		return { across, tall: p.tall + o.card * OVER };
	}, side, o.card * 4);
	// A tower stands on the floor, as high as its cards need, however high the hall is.
	for (const [id, r] of rooms) all.stand(id, middle(r), r.max.y);
	const capY = (id: string) => rooms.get(id)!.max.y - plan.get(id)!.tall + plan.get(id)!.cap / 2;
	// One opening for each room, all of them in the wall that leads on: over the head of the tower behind it.
	const half = o.card * 0.3;
	const windows: Window3[] = [];
	const ways = new Map<string, Turn3[]>();
	for (const [id, r] of rooms) {
		const mother = parent.get(id)!;
		if (mother === TOP) continue;
		const { on, room } = r;
		const axis = on[0] ? 0 : 2;
		const from = rooms.get(mother)!;
		const m = middle(r);
		const at = { x: m.x, y: capY(id) - plan.get(id)!.cap / 2 - o.card * 0.32, z: m.z };
		at[AXES[axis]] = on[axis] > 0 ? from.max[AXES[axis]] : from.min[AXES[axis]];
		const way = { x: on[0], y: 0, z: on[2] };
		const turns: Turn3[] = [];
		const out = SIDE_DIRS[side.get(id)!]!;
		if (out[0] === -on[0] && out[2] === -on[2]) {
			// From the far side of the tower: over its head, never through it.
			const c = middle(from);
			turns.push({ at: { x: c.x, y: capY(mother) - plan.get(mother)!.cap / 2 - o.card * 0.3, z: c.z }, way, room: mother, bend: true });
		}
		turns.push({ at, way, room });
		windows.push({ id, rooms: [mother, id], axis, at, half });
		ways.set(id, turns);
	}
	return { pos: all.pos, parent, depth, angle: new Map(), rooms, windows, ways, roomOf: all.roomOf, blocks: all.blocks, side, order: inOrder(all) };
}

/** Clear height over a tower's name, as a share of a card's width. */
const OVER = 0.65;

interface Hall extends HouseRoom {
	/** The way on, away from the first room. */
	on: Cell3;
	room: string;
}

/**
 * The palace: the first card's hall in the middle, and behind each of its walls the rooms of the cards
 * on that side. From there each room's own rooms stand right behind its far wall, side by side and
 * floor by floor in the outline's order, filling that wall. So every room touches its mother's, cards
 * that are neighbors have neighboring rooms, a branch never crosses a third room, and a hall is as large
 * as all that is behind it.
 */
function palace(
	kids: (id: string) => readonly string[],
	roomed: (id: string) => boolean,
	need: (id: string) => { across: number; tall: number },
	side: ReadonlyMap<string, number>,
	apart: number,
): Map<string, Hall> {
	const out = new Map<string, Hall>();
	type Size = { w: number; h: number; rows: string[][] };
	const sizes = new Map<string, Size>();
	const order: string[] = [];
	const todo = [...kids(TOP)];
	const tops = new Set(todo);
	while (todo.length) {
		const id = todo.pop()!;
		order.push(id);
		todo.push(...kids(id).filter(roomed));
	}
	/** Rooms side by side, in rows from the top, a little wider than high. */
	const tile = (ids: readonly string[]): Size => {
		let best: Size = { w: 0, h: 0, rows: [] };
		let cost = Infinity;
		for (let cols = 1; cols <= Math.min(ids.length, 40); cols++) {
			const rows: string[][] = [];
			for (let i = 0; i < ids.length; i += cols) rows.push(ids.slice(i, i + cols));
			const w = Math.max(...rows.map((r) => r.reduce((s, k) => s + sizes.get(k)!.w, 0)));
			const h = rows.reduce((s, r) => s + Math.max(...r.map((k) => sizes.get(k)!.h)), 0);
			const c = Math.max(w / 1.5, h) * (w + h);
			if (c < cost) [cost, best] = [c, { w, h, rows }];
		}
		return best;
	};
	for (const id of [...order].reverse()) {
		const n = need(id);
		if (tops.has(id)) continue;
		const t = tile(kids(id).filter(roomed));
		sizes.set(id, { w: Math.max(n.across, t.w), h: Math.max(n.tall, t.h), rows: t.rows });
	}
	/** Fills a wall with rooms: every row as wide as the wall, the rows as high as it together. */
	const fill = (rows: string[][], on: Cell3, wall: { u0: number; u1: number; y0: number; y1: number; at: number }): void => {
		const work = [{ rows, wall }];
		const [ax, far] = on[0] ? (["z", "x"] as const) : (["x", "z"] as const);
		const sign = on[0] || on[2];
		while (work.length) {
			const { rows, wall } = work.pop()!;
			const highs = rows.map((r) => Math.max(...r.map((k) => sizes.get(k)!.h)));
			const ky = (wall.y1 - wall.y0) / highs.reduce((a, b) => a + b, 0);
			let y = wall.y0;
			rows.forEach((r, i) => {
				const ku = (wall.u1 - wall.u0) / r.reduce((s, k) => s + sizes.get(k)!.w, 0);
				let u = wall.u0;
				for (const id of r) {
					const [u1, y1] = [u + sizes.get(id)!.w * ku, y + highs[i]! * ky];
					const end = wall.at + sign * need(id).across;
					const min = { x: 0, y, z: 0 };
					const max = { x: 0, y: y1, z: 0 };
					[min[ax], max[ax]] = [u, u1];
					[min[far], max[far]] = [Math.min(wall.at, end), Math.max(wall.at, end)];
					out.set(id, { id, min, max, on, room: id });
					const mine = sizes.get(id)!.rows;
					if (mine.length) work.push({ rows: mine, wall: { u0: u, u1, y0: y, y1, at: end } });
					u = u1;
				}
				y += highs[i]! * ky;
			});
		}
	};
	let x = 0;
	for (const id of kids(TOP)) {
		const n = need(id);
		const walls = SIDE_DIRS.map((_, s) => tile(kids(id).filter((k) => roomed(k) && side.get(k) === s)));
		const w = Math.max(n.across, walls[0]!.w, walls[2]!.w);
		const dz = Math.max(n.across, walls[1]!.w, walls[3]!.w);
		const h = Math.max(n.tall, ...walls.map((t) => t.h));
		/** How far a wall's rooms reach out. */
		const deep = (rows: string[][]): number => {
			let far = 0;
			const go = rows.flat().map((k): [string, number] => [k, 0]);
			while (go.length) {
				const [k, at] = go.pop()!;
				const end = at + need(k).across;
				far = Math.max(far, end);
				for (const c of sizes.get(k)!.rows.flat()) go.push([c, end]);
			}
			return far;
		};
		const mid = out.size ? x + apart + deep(walls[3]!.rows) + w / 2 : 0;
		const min = { x: mid - w / 2, y: -h / 2, z: -dz / 2 };
		const max = { x: mid + w / 2, y: h / 2, z: dz / 2 };
		out.set(id, { id, min, max, on: [0, 0, 0], room: id });
		walls.forEach((t, s) => {
			const on = SIDE_DIRS[s]!;
			if (!t.rows.length) return;
			const flat = on[0] ? { u0: min.z, u1: max.z, at: on[0] > 0 ? max.x : min.x } : { u0: min.x, u1: max.x, at: on[2] > 0 ? max.z : min.z };
			fill(t.rows, on, { ...flat, y0: min.y, y1: max.y });
		});
		x = max.x + deep(walls[1]!.rows);
	}
	return out;
}

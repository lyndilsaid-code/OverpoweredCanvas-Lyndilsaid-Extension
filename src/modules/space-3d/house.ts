/**
 * Branches through rooms (26 Dec): the map as a house in space. Pure math, no DOM.
 *
 * Every card with children has a room, with the card in its middle and its childless children
 * round it. The branch to a child that has children of its own leaves the room, through a window in
 * a side wall, the floor or the ceiling, into the room that child stands in. Rooms are the cells of a
 * lattice, each next to its mother's when there is a side free; when there is none, the branch goes
 * on through the rooms in between to the nearest free place.
 */
import { TOP, walkTree, type Placed, type SpaceTree, type Vec3 } from "./layout";
import { TUBE_STRIDE, type Rgb } from "./boxes";

export type Cell3 = readonly [number, number, number];
export const AXES = ["x", "y", "z"] as const;
const DIRS: readonly Cell3[] = [
	[1, 0, 0],
	[-1, 0, 0],
	[0, -1, 0],
	[0, 1, 0],
	[0, 0, -1],
	[0, 0, 1],
];

export interface HouseRoom {
	/** The card in its middle. */
	id: string;
	min: Vec3;
	max: Vec3;
}

/** An opening between two rooms, for the branch to `id`. */
export interface Window3 {
	id: string;
	/** The two rooms it joins (their middle cards). */
	rooms: readonly [string, string];
	axis: 0 | 1 | 2;
	at: Vec3;
	/** Half its side. */
	half: number;
}

/** A point a branch goes through, the way it goes there, and the room it goes into. */
export interface Turn3 {
	at: Vec3;
	way: Vec3;
	room: string;
	/** Only a turn inside the room, no window. */
	bend?: true;
}

export interface House extends Placed {
	rooms: Map<string, HouseRoom>;
	windows: Window3[];
	/** The windows a branch passes, from the mother's room on (none: the child is in the same room). */
	ways: Map<string, Turn3[]>;
	/** The room each card stands in. */
	roomOf: Map<string, string>;
}

const key = (c: Cell3) => c.join();
const plus = (a: Cell3, b: Cell3): Cell3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

/** Places for `n` cards in a room round its middle, off the lines its branches leave along. */
export function seats(n: number): { size: Cell3; at: Cell3[] } {
	const size: [number, number, number] = [3, 3, 3];
	const free = () => size[0] * size[1] * size[2] - (size[0] + size[1] + size[2] - 2);
	while (free() < n) {
		// Wide and deep first, high last.
		const k = size[0] <= size[2] && size[0] <= size[1] + 2 ? 0 : size[2] <= size[1] + 2 ? 2 : 1;
		size[k] += 2;
	}
	const all: Cell3[] = [];
	const [hx, hy, hz] = size.map((s) => (s - 1) / 2) as [number, number, number];
	for (let y = -hy; y <= hy; y++) for (let x = -hx; x <= hx; x++) for (let z = -hz; z <= hz; z++) if ([x, y, z].filter((v) => v !== 0).length >= 2) all.push([x, y, z]);
	const far = (c: Cell3) => c[0] ** 2 + c[1] ** 2 + c[2] ** 2;
	// The nearest places first, those at the middle's own height before the others.
	all.sort((a, b) => far(a) - far(b) || Math.abs(a[1]) - Math.abs(b[1]) || a[1] - b[1] || a[2] - b[2] || a[0] - b[0]);
	return { size, at: all.slice(0, n) };
}

/** The rooms on their lattice, and the cells each branch goes through. */
export function lattice(
	order: readonly string[],
	tops: readonly string[],
	/** A room's children that have rooms of their own. */
	inner: (id: string) => readonly string[],
	/** The sides a branch may leave by, the best first; `came`: the way into the mother's room. */
	leave: (child: string, came: Cell3 | undefined) => readonly Cell3[],
	size: (id: string) => readonly [number, number, number],
) {
	const cells = new Map<string, Cell3>();
	const taken = new Map<string, string>();
	const came = new Map<string, Cell3>();
	const paths = new Map<string, Cell3[]>();
	const put = (id: string, c: Cell3) => {
		cells.set(id, c);
		taken.set(key(c), id);
	};
	/** The nearest free cell, and the cells on the way there (all of them rooms already). */
	const find = (from: Cell3, first: readonly Cell3[]): Cell3[] => {
		const seen = new Map<string, Cell3 | null>([[key(from), null]]);
		const queue: Cell3[] = [from];
		for (let i = 0; i < queue.length; i++) {
			for (const d of i ? [...first, ...DIRS] : first) {
				const c = plus(queue[i]!, d);
				if (seen.has(key(c))) continue;
				seen.set(key(c), queue[i]!);
				if (taken.has(key(c))) {
					queue.push(c);
					continue;
				}
				const path: Cell3[] = [];
				for (let p: Cell3 | null | undefined = c; p; p = seen.get(key(p))) path.unshift(p);
				return path;
			}
		}
		return [from];
	};
	for (const t of tops) put(t, cells.size ? find([0, 0, 0], DIRS).at(-1)! : [0, 0, 0]);
	for (const id of order) {
		const c = cells.get(id);
		if (!c) continue;
		for (const k of inner(id)) {
			const path = find(c, leave(k, came.get(id)));
			const [a, b] = [path.at(-2)!, path.at(-1)!];
			put(k, b);
			came.set(k, [b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
			paths.set(k, path);
		}
	}
	// Every row of rooms along an axis is as wide as its widest room.
	const wide = [new Map<number, number>(), new Map<number, number>(), new Map<number, number>()];
	for (const [id, c] of cells) {
		const s = size(id);
		c.forEach((v, a) => wide[a]!.set(v, Math.max(wide[a]!.get(v) ?? 0, s[a]!)));
	}
	const from = wide.map((w) => {
		const out = new Map<number, number>();
		const idx = [...w.keys()].sort((a, b) => a - b);
		let at = 0;
		for (const i of idx) {
			out.set(i, at);
			at += w.get(i)!;
		}
		// The first card's room is in the middle of space.
		const mid = (out.get(0) ?? 0) + (w.get(0) ?? 0) / 2;
		for (const i of idx) out.set(i, out.get(i)! - mid);
		return out;
	});
	const rooms = new Map<string, HouseRoom>();
	for (const [id, cell] of cells) {
		const low = (a: 0 | 1 | 2) => from[a]!.get(cell[a])!;
		const min = { x: low(0), y: low(1), z: low(2) };
		rooms.set(id, { id, min, max: { x: min.x + wide[0]!.get(cell[0])!, y: min.y + wide[1]!.get(cell[1])!, z: min.z + wide[2]!.get(cell[2])! } });
	}
	return { rooms, paths, roomAt: (c: Cell3) => rooms.get(taken.get(key(c))!)! };
}

export const middle = (r: HouseRoom): Vec3 => ({ x: (r.min.x + r.max.x) / 2, y: (r.min.y + r.max.y) / 2, z: (r.min.z + r.max.z) / 2 });

/**
 * The windows along each branch; `spot` puts one on its wall (`at` is the middle of the wall).
 * `sign`: the corner a branch keeps to on its way through rooms, so that where it turns it goes round
 * the inside of the corner and never across the middle of the room, where the cards stand.
 */
export function windowsOf(
	rooms: ReturnType<typeof lattice>,
	spot: (w: { id: string; step: number; steps: number; axis: 0 | 1 | 2; at: Vec3; from: HouseRoom; to: HouseRoom; nth: number; sign: Vec3 }) => { at: Vec3; half: number },
): { windows: Window3[]; ways: Map<string, Turn3[]> } {
	const windows: Window3[] = [];
	const ways = new Map<string, Turn3[]>();
	const used = new Map<string, number>();
	for (const [id, path] of rooms.paths) {
		const turns: Turn3[] = [];
		for (let i = 1; i < path.length; i++) {
			const [a, b] = [path[i - 1]!, path[i]!];
			const axis = ([0, 1, 2] as const).find((k) => a[k] !== b[k])!;
			const step = b[axis] - a[axis];
			const [from, to] = [rooms.roomAt(a), rooms.roomAt(b)];
			const at = middle(from);
			at[AXES[axis]] = step > 0 ? from.max[AXES[axis]] : from.min[AXES[axis]];
			const sign: Vec3 = { x: 1, y: 1, z: 1 };
			for (const k of [0, 1, 2] as const) {
				const next = path[i + 1] ? path[i + 1]![k] - b[k] : 0;
				const last = path[i - 2] ? a[k] - path[i - 2]![k] : 0;
				if (k !== axis) sign[AXES[k]] = next || -last || 1;
			}
			const wall = `${axis}|${key(step > 0 ? b : a)}|${path.length > 2 ? Object.values(sign).join() : ""}`;
			const nth = used.get(wall) ?? 0;
			used.set(wall, nth + 1);
			const w = spot({ id, step: i, steps: path.length - 1, axis, at, from, to, nth, sign });
			const way = { x: 0, y: 0, z: 0 };
			way[AXES[axis]] = step;
			windows.push({ id, rooms: [from.id, to.id], axis, at: w.at, half: w.half });
			turns.push({ at: w.at, way, room: to.id });
		}
		ways.set(id, turns);
	}
	return { windows, ways };
}

export function layoutHouse(tree: SpaceTree, unit: number): House {
	const { kids, parent, depth, order } = walkTree(tree);
	const roomed = (id: string) => (kids.get(id) ?? []).length > 0 || parent.get(id) === TOP;
	const leaves = (id: string) => (kids.get(id) ?? []).filter((k) => !roomed(k));
	const seat = new Map(order.filter(roomed).map((id) => [id, seats(leaves(id).length)]));
	const all = lattice(
		order,
		kids.get(TOP) ?? [],
		(id) => (kids.get(id) ?? []).filter(roomed),
		// Straight on first, then the other sides.
		(_, on) => (on ? [on, ...DIRS.filter((d) => key(d) !== key(on))] : DIRS),
		(id) => seat.get(id)!.size.map((v) => v * unit) as [number, number, number],
	);
	const pos = new Map<string, Vec3>();
	const roomOf = new Map<string, string>();
	for (const [id, r] of all.rooms) {
		const m = middle(r);
		pos.set(id, m);
		roomOf.set(id, id);
		leaves(id).forEach((k, i) => {
			const s = seat.get(id)!.at[i]!;
			pos.set(k, { x: m.x + s[0] * unit, y: m.y + s[1] * unit, z: m.z + s[2] * unit });
			roomOf.set(k, id);
		});
	}
	const { windows, ways } = windowsOf(all, ({ steps, axis, at, nth, sign }) => {
		if (steps === 1) return { at, half: unit * 0.3 };
		// On through a room: beside the lines on which its cards stand.
		const off = unit * (0.5 + 0.09 * nth);
		const [p, q] = AXES.filter((_, k) => k !== axis) as [(typeof AXES)[number], (typeof AXES)[number]];
		at[p] += sign[p] * off;
		at[q] += sign[q] * off;
		return { at, half: unit * 0.14 };
	});
	return { pos, parent, depth, angle: new Map(), rooms: all.rooms, windows, ways, roomOf };
}

/**
 * The rooms that stand between the eye and the room looked into: a line from the eye to its middle, to
 * the card (`at`) or toward one of its corners goes through them. Rooms beside it stay.
 */
export function before(house: House, room: string, e: Vec3, at?: Vec3): Set<string> {
	const out = new Set<string>();
	const me = house.rooms.get(room);
	if (!me || AXES.every((a) => e[a] >= me.min[a] && e[a] <= me.max[a])) return out;
	const mid = AXES.map((a) => (me.min[a] + me.max[a]) / 2);
	const half = AXES.map((a) => (me.max[a] - me.min[a]) / 2);
	const points: number[][] = [mid, ...(at ? [AXES.map((a) => at[a])] : [])];
	for (const x of [-0.7, 0.7]) for (const y of [-0.7, 0.7]) for (const z of [-0.7, 0.7]) points.push([mid[0]! + x * half[0]!, mid[1]! + y * half[1]!, mid[2]! + z * half[2]!]);
	for (const r of house.rooms.values()) {
		if (r.id === room) continue;
		const cuts = points.some((p) => {
			let [t0, t1] = [0, 1];
			for (const [i, a] of AXES.entries()) {
				const v = p[i]! - e[a];
				if (Math.abs(v) < 1e-9) {
					if (e[a] <= r.min[a] || e[a] >= r.max[a]) return false;
					continue;
				}
				const [u0, u1] = [(r.min[a] - e[a]) / v, (r.max[a] - e[a]) / v];
				t0 = Math.max(t0, Math.min(u0, u1));
				t1 = Math.min(t1, Math.max(u0, u1));
			}
			return t1 - t0 > 1e-6;
		});
		if (cuts) out.add(r.id);
	}
	return out;
}

/** What is left of a wall (0 to w, 0 to h) round its holes, as rectangles [x0, y0, x1, y1]. */
export function cutWall(w: number, h: number, holes: readonly (readonly [number, number, number, number])[]): [number, number, number, number][] {
	const xs = [...new Set([0, w, ...holes.flatMap((o) => [o[0], o[2]])])].sort((a, b) => a - b);
	const ys = [...new Set([0, h, ...holes.flatMap((o) => [o[1], o[3]])])].sort((a, b) => a - b);
	const out: [number, number, number, number][] = [];
	for (let j = 1; j < ys.length; j++) {
		let run: [number, number, number, number] | null = null;
		for (let i = 1; i < xs.length; i++) {
			const [x, y] = [(xs[i - 1]! + xs[i]!) / 2, (ys[j - 1]! + ys[j]!) / 2];
			const open = holes.some((o) => x > o[0] && x < o[2] && y > o[1] && y < o[3]);
			if (open) run = null;
			else if (run) run[2] = xs[i]!;
			else out.push((run = [xs[i - 1]!, ys[j - 1]!, xs[i]!, ys[j]!]));
		}
	}
	return out;
}

/** Half the thickness of the walls between rooms. */
const THICK = 7;
/** Width of the frame round a window. */
const FRAME = 9;

/**
 * The walls as the graphics card draws them (as branches: place, normal, color), each seen only from
 * inside its room (gl.ts leaves out what faces away). `parts`: where each room's walls begin.
 */
export function houseWalls(house: House, colors: { wall(room: string): Rgb; floor(room: string): Rgb; frame(card: string): Rgb }): { data: Float32Array; parts: { room: string; first: number; count: number }[] } {
	const out: number[] = [];
	const parts: { room: string; first: number; count: number }[] = [];
	const quad = (axis: number, at: number, inward: number, a0: number, b0: number, a1: number, b1: number, color: Rgb) => {
		// (a, b): the two other axes in turn, so a × b points along the axis.
		const [p, q] = [(axis + 1) % 3, (axis + 2) % 3];
		const n = [0, 0, 0];
		n[axis] = inward;
		const pt = (a: number, b: number) => {
			const v = [0, 0, 0];
			v[axis] = at;
			v[p] = a;
			v[q] = b;
			out.push(v[0]!, v[1]!, v[2]!, n[0]!, n[1]!, n[2]!, ...color);
		};
		const ring = inward > 0 ? [[a0, b0], [a1, b0], [a1, b1], [a0, b1]] : [[a0, b0], [a0, b1], [a1, b1], [a1, b0]];
		for (const i of [0, 1, 2, 0, 2, 3]) pt(ring[i]![0]!, ring[i]![1]!);
	};
	const byRoom = new Map<string, Window3[]>();
	for (const w of house.windows) for (const r of w.rooms) byRoom.set(r, [...(byRoom.get(r) ?? []), w]);
	for (const r of house.rooms.values()) {
		const first = out.length / TUBE_STRIDE;
		const [min, max] = [AXES.map((a) => r.min[a] + THICK), AXES.map((a) => r.max[a] - THICK)];
		const wall = colors.wall(r.id);
		const floor = colors.floor(r.id);
		for (let axis = 0; axis < 3; axis++) {
			const [p, q] = [(axis + 1) % 3, (axis + 2) % 3];
			for (const s of [-1, 1]) {
				const at = s < 0 ? min[axis]! : max[axis]!;
				const mine = (byRoom.get(r.id) ?? []).filter((w) => w.axis === axis && Math.abs(w.at[AXES[axis]!] - at) < THICK * 2);
				const mid = (w: Window3): [number, number] => [w.at[AXES[p]!], w.at[AXES[q]!]];
				const holes = mine.map((w) => {
					const [a, b] = mid(w);
					return [a - w.half - min[p]!, b - w.half - min[q]!, a + w.half - min[p]!, b + w.half - min[q]!] as const;
				});
				for (const c of cutWall(max[p]! - min[p]!, max[q]! - min[q]!, holes)) quad(axis, at, -s, c[0] + min[p]!, c[1] + min[q]!, c[2] + min[p]!, c[3] + min[q]!, axis === 1 && s > 0 ? floor : wall);
				for (const w of mine) {
					const [a, b] = mid(w);
					const color = colors.frame(w.id);
					const h = w.half;
					const o = h + FRAME;
					const face = at - s * 2;
					// The frame on the wall, then the thickness of the wall in the opening.
					for (const f of [[-o, -o, o, -h], [-o, h, o, o], [-o, -h, -h, h], [h, -h, o, h]] as const) quad(axis, face, -s, a + f[0], b + f[1], a + f[2], b + f[3], color);
					const [d0, d1] = [Math.min(face, w.at[AXES[axis]!]), Math.max(face, w.at[AXES[axis]!])];
					quad(p, a - h, 1, b - h, d0, b + h, d1, color);
					quad(p, a + h, -1, b - h, d0, b + h, d1, color);
					quad(q, b - h, 1, d0, a - h, d1, a + h, color);
					quad(q, b + h, -1, d0, a - h, d1, a + h, color);
				}
			}
		}
		parts.push({ room: r.id, first, count: out.length / TUBE_STRIDE - first });
	}
	return { data: new Float32Array(out), parts };
}

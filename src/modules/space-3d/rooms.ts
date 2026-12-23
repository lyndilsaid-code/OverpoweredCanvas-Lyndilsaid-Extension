/**
 * Rooms of the 3D view (23 Dec spec, session 16): a card with children is a room, and its
 * children hang on its four walls. A child that has children of its own is a door into its room.
 * Pure geometry: which card goes on which wall and where, the walls in space, the projection of a
 * flat card onto the screen (a CSS matrix3d), and where a pointer's ray meets a wall.
 *
 * Walls, seen from inside: 0 front (z = -S/2), 1 right (x = +S/2), 2 back (z = +S/2), 3 left
 * (x = -S/2). The eye stands in the middle at y = 0; the floor is at y = +H/2. On a wall, u goes
 * from its left edge to its right one (as seen facing it) and v from its top down.
 */
import type { Vec3 } from "./layout";

export const WALLS = 4;
/** Key of the hall: the room that holds several first cards. */
export const HALL = "*";

export interface RoomSizes {
	cardWidth: number;
	gap: number;
	margin: number;
}

export interface Slot {
	id: string;
	wall: number;
	u: number;
	v: number;
	w: number;
	h: number;
}

export interface Room {
	/** Side of the square floor and height of the walls. */
	S: number;
	H: number;
	slots: Slot[];
	walls: string[][];
	/** The room's own card, above the front wall's cards. */
	title?: Slot;
	/** The way back to the room above, under the back wall's cards. */
	back?: Slot;
}

export interface RoomExtras {
	title?: { id: string; w: number; h: number };
	back?: { id: string; w: number; h: number };
}

/**
 * The walls' cards in order: the stored order first (cards still in the room), then the
 * others, each on the wall that has the fewest cards (ties: the first such wall).
 */
export function wallsOf(kids: readonly string[], stored: readonly (readonly string[])[] | undefined): string[][] {
	const here = new Set(kids);
	const seen = new Set<string>();
	const walls: string[][] = Array.from({ length: WALLS }, (_, i) => (stored?.[i] ?? []).filter((id) => here.has(id) && !seen.has(id) && (seen.add(id), true)));
	const fresh = kids.filter((k) => !seen.has(k));
	if (!stored || stored.every((w) => !w.length)) {
		// Nothing stored: in outline order, a quarter per wall (the front one first).
		const per = Math.ceil(fresh.length / WALLS) || 1;
		fresh.forEach((k, i) => walls[Math.min(WALLS - 1, Math.floor(i / per))]!.push(k));
		return walls;
	}
	for (const k of fresh) {
		let best = 0;
		for (let i = 1; i < WALLS; i++) if (walls[i]!.length < walls[best]!.length) best = i;
		walls[best]!.push(k);
	}
	return walls;
}

/** Columns for `n` cards on a wall (a wall a bit wider than tall). */
export function colsFor(n: number): number {
	return Math.max(1, Math.ceil(Math.sqrt(n * 1.6)));
}

/** Places the cards on the walls (rows centered on each wall, the rows centered in height). */
export function layoutRoom(walls: string[][], height: (id: string) => number, o: RoomSizes, extras: RoomExtras = {}): Room {
	const cw = o.cardWidth;
	const per = walls.map((w) => colsFor(w.length));
	const S = Math.max(1600, Math.max(...per.map((c) => c * (cw + o.gap) - o.gap)) + 2 * o.margin);
	// (rows are centered on W below, which a wide title can make larger than S)
	const rowsOf = (w: string[], cols: number) => {
		const rows: string[][] = [];
		for (let i = 0; i < w.length; i += cols) rows.push(w.slice(i, i + cols));
		return rows;
	};
	const cards = walls.map((w, i) => Math.max(0, rowsOf(w, per[i]!).reduce((s, r) => s + Math.max(...r.map(height)) + o.gap, -o.gap)));
	const plus = (h: number, n: number) => (h ? h + (n ? o.gap * 1.5 : 0) : 0);
	const tall = cards.map((c, k) => c + (k === 0 && extras.title ? plus(extras.title.h, walls[0]!.length) : 0) + (k === 2 && extras.back ? plus(extras.back.h, walls[2]!.length) : 0));
	const W = Math.max(S, extras.title ? extras.title.w + 2 * o.margin : 0);
	const H = Math.max(1000, Math.max(0, ...tall) + 2 * o.margin);
	const slots: Slot[] = [];
	let title: Slot | undefined;
	let back: Slot | undefined;
	walls.forEach((w, k) => {
		const rows = rowsOf(w, per[k]!);
		let v = (H - tall[k]!) / 2;
		if (k === 0 && extras.title) {
			title = { id: extras.title.id, wall: 0, u: (W - extras.title.w) / 2, v, w: extras.title.w, h: extras.title.h };
			v += plus(extras.title.h, w.length);
		}
		for (const r of rows) {
			const rh = Math.max(...r.map(height));
			let u = (W - (r.length * (cw + o.gap) - o.gap)) / 2;
			for (const id of r) {
				slots.push({ id, wall: k, u, v, w: cw, h: height(id) });
				u += cw + o.gap;
			}
			v += rh + o.gap;
		}
		if (k === 2 && extras.back) back = { id: extras.back.id, wall: 2, u: (W - extras.back.w) / 2, v: (H + tall[2]!) / 2 - extras.back.h, w: extras.back.w, h: extras.back.h };
	});
	return { S: W, H, slots, walls, title, back };
}

/** Yaw of the eye looking straight at wall `k`. */
export function wallYaw(k: number): number {
	return (-k * Math.PI) / 2;
}

/** A point of wall `k` in space; `inset` brings it toward the middle of the room. */
export function wallPoint(k: number, u: number, v: number, S: number, H: number, inset = 0): Vec3 {
	const h = S / 2 - inset;
	const y = -H / 2 + v;
	switch (k & 3) {
		case 0:
			return { x: -S / 2 + u, y, z: -h };
		case 1:
			return { x: h, y, z: -S / 2 + u };
		case 2:
			return { x: S / 2 - u, y, z: h };
		default:
			return { x: -h, y, z: S / 2 - u };
	}
}

/** The four corners of a wall (top left, top right, bottom right, bottom left). */
export function wallCorners(k: number, S: number, H: number): Vec3[] {
	return [wallPoint(k, 0, 0, S, H), wallPoint(k, S, 0, S, H), wallPoint(k, S, H, S, H), wallPoint(k, 0, H, S, H)];
}

/**
 * CSS matrix3d that maps an element of size w × h (transform origin at its top left) onto the
 * screen quad p0 (top left), p1 (top right), p2 (bottom right), p3 (bottom left).
 */
export function quadMatrix(w: number, h: number, p: readonly { x: number; y: number }[]): string {
	const [q0, q1, q2, q3] = p as [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }];
	const dx1 = q1.x - q2.x;
	const dx2 = q3.x - q2.x;
	const dx3 = q0.x - q1.x + q2.x - q3.x;
	const dy1 = q1.y - q2.y;
	const dy2 = q3.y - q2.y;
	const dy3 = q0.y - q1.y + q2.y - q3.y;
	let g = 0;
	let hh = 0;
	if (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) {
		const det = dx1 * dy2 - dx2 * dy1 || 1e-9;
		g = (dx3 * dy2 - dx2 * dy3) / det;
		hh = (dx1 * dy3 - dx3 * dy1) / det;
	}
	const a = q1.x - q0.x + g * q1.x;
	const b = q3.x - q0.x + hh * q3.x;
	const d = q1.y - q0.y + g * q1.y;
	const e = q3.y - q0.y + hh * q3.y;
	const m = [a / w, d / w, 0, g / w, b / h, e / h, 0, hh / h, 0, 0, 1, 0, q0.x, q0.y, 0, 1];
	return `matrix3d(${m.map((x) => +x.toFixed(8)).join(",")})`;
}

/** Where a point of an element lands under quadMatrix's mapping (for tests). */
export function applyQuad(w: number, h: number, p: readonly { x: number; y: number }[], x: number, y: number): { x: number; y: number } {
	const m = quadMatrix(w, h, p).slice(9, -1).split(",").map(Number);
	const X = m[0]! * x + m[4]! * y + m[12]!;
	const Y = m[1]! * x + m[5]! * y + m[13]!;
	const W = m[3]! * x + m[7]! * y + m[15]!;
	return { x: X / W, y: Y / W };
}

/** Where a ray from `o` along `dir` meets a wall from inside: the wall and the point on it. */
export function hitWall(o: Vec3, dir: Vec3, S: number, H: number): { wall: number; u: number; v: number } | null {
	let best: { wall: number; u: number; v: number; t: number } | null = null;
	for (let k = 0; k < WALLS; k++) {
		const c = wallCorners(k, S, H);
		const n = { x: -(c[0]!.x + c[2]!.x) / 2, y: 0, z: -(c[0]!.z + c[2]!.z) / 2 }; // toward the middle
		const len = Math.hypot(n.x, n.z) || 1;
		const nx = n.x / len;
		const nz = n.z / len;
		const den = dir.x * nx + dir.z * nz;
		if (den >= -1e-9) continue; // going away from this wall
		const t = ((c[0]!.x - o.x) * nx + (c[0]!.z - o.z) * nz) / den;
		if (t <= 0 || (best && t >= best.t)) continue;
		const p = { x: o.x + dir.x * t, y: o.y + dir.y * t, z: o.z + dir.z * t };
		const across = { x: c[1]!.x - c[0]!.x, z: c[1]!.z - c[0]!.z };
		const u = ((p.x - c[0]!.x) * across.x + (p.z - c[0]!.z) * across.z) / S;
		const v = p.y + H / 2;
		best = { wall: k, u, v, t };
	}
	return best && { wall: best.wall, u: best.u, v: best.v };
}

/** The index in `wall`'s list where a card let go at (u, v) goes (nearest slot, before or after). */
export function dropIndex(room: Room, wall: number, u: number, v: number, moving: string): number {
	const on = room.slots.filter((s) => s.wall === wall && s.id !== moving);
	if (!on.length) return 0;
	let best = 0;
	let bestD = Infinity;
	on.forEach((s, i) => {
		const d = Math.hypot(s.u + s.w / 2 - u, s.v + s.h / 2 - v);
		if (d < bestD) {
			bestD = d;
			best = u > s.u + s.w / 2 ? i + 1 : i;
		}
	});
	return best;
}

/** Moves a card to `wall` at `index` (its own wall's list without it). */
export function moveCard(walls: string[][], id: string, wall: number, index: number): string[][] {
	const out = walls.map((w) => w.filter((x) => x !== id));
	const target = out[wall] ?? out[0]!;
	target.splice(Math.max(0, Math.min(index, target.length)), 0, id);
	return out;
}

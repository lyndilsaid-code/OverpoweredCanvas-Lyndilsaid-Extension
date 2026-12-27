/**
 * Rooms of the 3D view (23 Dec spec, session 16): a card with children is a room, and its
 * children hang on its four walls, on boards like the grid's. A child that has children of its own
 * is a box with a doorway into its room.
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

/** A card on its wall. */
export interface Slot {
	id: string;
	wall: number;
	u: number;
	v: number;
	w: number;
	h: number;
}

/** A frame that stands off the wall, like the grid's: a table of cards, or a box with its door. */
export interface Board {
	wall: number;
	u: number;
	v: number;
	w: number;
	h: number;
	/** The box's card (its color), or none for a table of cards. */
	id?: string;
}

export interface Room {
	/** Side of the square floor and height of the walls. */
	S: number;
	H: number;
	slots: Slot[];
	walls: string[][];
	boards: Board[];
	/** Doorways, down to the floor: one in each box, and the way back in the back wall. */
	doors: Slot[];
	/** The room's own card, above the front wall's boards. */
	title?: Slot;
	/** The sign over the way back to the room above. */
	back?: Slot;
	/** All cards on the front wall: the name plates over the doors under them. */
	plates?: Slot[];
}

export interface RoomExtras {
	title?: { id: string; w: number; h: number };
	back?: { id: string; w: number; h: number };
	/** Cards that are doors (they have children of their own). */
	isDoor?: (id: string) => boolean;
	/** A card's own width (default: the view's card width). */
	wide?: (id: string) => number;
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

/** Edge of a board around its cards, the gap between its cells, and the size of every doorway. */
export const BOARD_PAD = 20;
const CELL_GAP = 12;
export function doorSize(cardWidth: number): { w: number; h: number } {
	return { w: Math.max(170, Math.round(cardWidth * 0.85)), h: Math.max(340, Math.round(cardWidth * 1.75)) };
}

/**
 * Hangs the cards on the walls as the grid shows them: cards one after another share a board (a
 * table, its rows level), a card with children is a box of its own with its doorway under it, down
 * to the floor. The boards of a wall stand side by side in the cards' order.
 */
export function layoutRoom(walls: string[][], height: (id: string) => number, o: RoomSizes, extras: RoomExtras = {}): Room {
	const wide1 = extras.wide ?? (() => o.cardWidth);
	const door = doorSize(o.cardWidth);
	const apart = o.gap * 1.5;
	type Panel = { w: number; h: number; rows?: string[][]; heights?: number[]; cols?: number[]; box?: string; sign?: boolean };
	const boxed = (id: string, h: number, w: number): Panel => ({ w: Math.max(w, door.w) + 2 * BOARD_PAD, h: BOARD_PAD + h + CELL_GAP + door.h, box: id });
	const panels = walls.map((wall, k) => {
		const out: Panel[] = [];
		let run: string[] = [];
		const flush = () => {
			if (!run.length) return;
			const cols = colsFor(run.length);
			const rows: string[][] = [];
			for (let i = 0; i < run.length; i += cols) rows.push(run.slice(i, i + cols));
			const heights = rows.map((r) => Math.max(...r.map(height)));
			const sum = heights.reduce((a, b) => a + b + CELL_GAP, -CELL_GAP);
			// Every column as wide as its widest card.
			const across = rows[0]!.map((_, j) => Math.max(...rows.map((r) => (r[j] === undefined ? 0 : wide1(r[j]!)))));
			out.push({ w: across.reduce((a, b) => a + b + CELL_GAP, -CELL_GAP) + 2 * BOARD_PAD, h: sum + 2 * BOARD_PAD, rows, heights, cols: across });
			run = [];
		};
		for (const id of wall) {
			if (!extras.isDoor?.(id)) run.push(id);
			else {
				flush();
				out.push(boxed(id, height(id), wide1(id)));
			}
		}
		flush();
		if (k === 2 && extras.back) out.splice(Math.ceil(out.length / 2), 0, { ...boxed(extras.back.id, extras.back.h, extras.back.w), sign: true });
		return out;
	});
	const wide = panels.map((ps) => ps.reduce((a, p) => a + p.w + apart, -apart));
	const S = Math.max(1240, Math.max(...wide, extras.title?.w ?? 0) + 2 * o.margin);
	const above = (k: number) => (k === 0 && extras.title ? extras.title.h + apart : 0);
	const H = Math.max(820, ...panels.map((ps, k) => above(k) + o.margin + Math.max(0, ...ps.map((p) => p.h + (p.box ? 0 : o.margin)))));
	const room: Room = { S, H, slots: [], walls, boards: [], doors: [] };
	panels.forEach((ps, k) => {
		let u = (S - wide[k]!) / 2;
		let top = ps.length ? H : (H + above(k)) / 2;
		for (const p of ps) {
			// A box stands on the floor; a table of cards hangs in the middle of what the title leaves.
			const v = p.box ? H - p.h : above(k) + (H - above(k) - p.h) / 2;
			top = Math.min(top, v);
			room.boards.push({ wall: k, u, v, w: p.w, h: p.h, ...(p.box && !p.sign ? { id: p.box } : {}) });
			if (p.box) {
				const w = p.sign ? extras.back!.w : wide1(p.box);
				const slot: Slot = { id: p.box, wall: k, u: u + (p.w - w) / 2, v: v + BOARD_PAD, w, h: p.h - BOARD_PAD - CELL_GAP - door.h };
				if (p.sign) room.back = slot;
				else room.slots.push(slot);
				room.doors.push({ id: p.box, wall: k, u: u + (p.w - door.w) / 2, v: H - door.h, w: door.w, h: door.h });
			} else {
				let y = v + BOARD_PAD;
				p.rows!.forEach((r, i) => {
					let x = u + BOARD_PAD;
					r.forEach((id, j) => {
						room.slots.push({ id, wall: k, u: x, v: y, w: p.cols![j]!, h: p.heights![i]! });
						x += p.cols![j]! + CELL_GAP;
					});
					y += p.heights![i]! + CELL_GAP;
				});
			}
			u += p.w + apart;
		}
		if (k === 0 && extras.title) room.title = { id: extras.title.id, wall: 0, u: (S - extras.title.w) / 2, v: top - apart - extras.title.h, w: extras.title.w, h: extras.title.h };
	});
	return room;
}

/** Height of the name plate over a door. */
const PLATE_H = 46;

/**
 * All of a room's cards as one grid on the front wall, and under it a row of doors: one for every
 * card with children of its own, with its name on a small plate. The way back stays in the back wall.
 */
export function layoutOneWall(cards: string[], height: (id: string) => number, o: RoomSizes, extras: RoomExtras = {}): Room {
	const wide1 = extras.wide ?? (() => o.cardWidth);
	const door = doorSize(o.cardWidth);
	const apart = o.gap * 1.5;
	const behind = cards.filter((id) => extras.isDoor?.(id));
	const frame = { w: door.w + 2 * BOARD_PAD, h: BOARD_PAD + PLATE_H + CELL_GAP + door.h };
	const row = behind.length * (frame.w + o.gap) - o.gap;
	// As wide as the doors under it when there are many, but never one long row.
	const cols = Math.min(cards.length || 1, Math.max(colsFor(cards.length), Math.floor((0.75 * row) / (o.cardWidth + CELL_GAP))));
	const rows: string[][] = [];
	for (let i = 0; i < cards.length; i += cols) rows.push(cards.slice(i, i + cols));
	const heights = rows.map((r) => Math.max(...r.map(height)));
	const across = (rows[0] ?? []).map((_, j) => Math.max(...rows.map((r) => (r[j] === undefined ? 0 : wide1(r[j]!)))));
	const total = (all: number[]) => all.reduce((a, b) => a + b + CELL_GAP, -CELL_GAP) + 2 * BOARD_PAD;
	const grid = cards.length ? { w: total(across), h: total(heights) } : { w: 0, h: 0 };
	const S = Math.max(1240, Math.max(grid.w, row, extras.title?.w ?? 0) + 2 * o.margin);
	const title = extras.title ? extras.title.h + apart : 0;
	const under = behind.length ? frame.h + apart : o.margin;
	const H = Math.max(820, o.margin + title + grid.h + under, extras.back ? o.margin + BOARD_PAD + extras.back.h + CELL_GAP + door.h : 0);
	const room: Room = { S, H, slots: [], walls: [cards, [], [], []], boards: [], doors: [], plates: [] };
	// In the middle of what the title and the doors leave.
	const top = title + (H - under - title - grid.h) / 2;
	if (cards.length) room.boards.push({ wall: 0, u: (S - grid.w) / 2, v: top, w: grid.w, h: grid.h });
	let y = top + BOARD_PAD;
	rows.forEach((r, i) => {
		let x = (S - grid.w) / 2 + BOARD_PAD;
		r.forEach((id, j) => {
			room.slots.push({ id, wall: 0, u: x, v: y, w: across[j]!, h: heights[i]! });
			x += across[j]! + CELL_GAP;
		});
		y += heights[i]! + CELL_GAP;
	});
	behind.forEach((id, i) => {
		const u = (S - row) / 2 + i * (frame.w + o.gap);
		const v = H - frame.h;
		room.boards.push({ wall: 0, u, v, ...frame, id });
		room.plates!.push({ id, wall: 0, u: u + BOARD_PAD, v: v + BOARD_PAD, w: door.w, h: PLATE_H });
		room.doors.push({ id, wall: 0, u: u + BOARD_PAD, v: H - door.h, ...door });
	});
	if (extras.title) room.title = { id: extras.title.id, wall: 0, u: (S - extras.title.w) / 2, v: top - apart - extras.title.h, w: extras.title.w, h: extras.title.h };
	if (extras.back) {
		const b = extras.back;
		const w = Math.max(b.w, door.w) + 2 * BOARD_PAD;
		const h = BOARD_PAD + b.h + CELL_GAP + door.h;
		room.boards.push({ wall: 2, u: (S - w) / 2, v: H - h, w, h });
		room.back = { id: b.id, wall: 2, u: (S - b.w) / 2, v: H - h + BOARD_PAD, w: b.w, h: b.h };
		room.doors.push({ id: b.id, wall: 2, u: (S - door.w) / 2, v: H - door.h, ...door });
	}
	return room;
}

/** Thickness of the wall between two rooms. */
export const WALL_T = 40;

export interface Pose {
	me: Vec3;
	yaw: number;
	pitch: number;
}

/** From one room's space into the next one's, through a doorway they share. */
export interface Passage {
	turn: number;
	from: Vec3;
	to: Vec3;
}

export function passage(a: Room, da: Slot, b: Room, db: Slot): Passage {
	return { turn: wallYaw(da.wall) - wallYaw(db.wall) - Math.PI, from: wallPoint(da.wall, da.u + da.w / 2, a.H, a.S, a.H), to: wallPoint(db.wall, db.u + db.w / 2, b.H, b.S, b.H, -WALL_T) };
}

export function carry(p: Passage, at: Pose): Pose {
	const c = Math.cos(p.turn);
	const s = Math.sin(p.turn);
	const x = at.me.x - p.from.x;
	const z = at.me.z - p.from.z;
	return { me: { x: p.to.x + x * c - z * s, y: p.to.y + at.me.y - p.from.y, z: p.to.z + x * s + z * c }, yaw: at.yaw - p.turn, pitch: at.pitch };
}

/** The same the other way. */
export function carryBack(p: Passage, at: Pose): Pose {
	return carry({ turn: -p.turn, from: p.to, to: p.from }, at);
}

/** How far a point is from a wall, inside the room (negative: past the wall). */
export function fromWall(k: number, p: Vec3, S: number): number {
	return S / 2 + [p.z, -p.x, -p.z, p.x][k & 3]!;
}

/** The part two convex polygons share. */
export function common(a: readonly { x: number; y: number }[], b: readonly { x: number; y: number }[]): { x: number; y: number }[] {
	let out = [...a];
	let area = 0;
	b.forEach((p, i) => {
		const q = b[(i + 1) % b.length]!;
		area += p.x * q.y - q.x * p.y;
	});
	const sign = area < 0 ? -1 : 1;
	for (let i = 0; i < b.length && out.length; i++) {
		const p = b[i]!;
		const q = b[(i + 1) % b.length]!;
		const side = (r: { x: number; y: number }) => sign * ((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
		const next: { x: number; y: number }[] = [];
		out.forEach((r, j) => {
			const n = out[(j + 1) % out.length]!;
			const sr = side(r);
			const sn = side(n);
			if (sr >= 0) next.push(r);
			if (sr >= 0 !== sn >= 0) next.push({ x: r.x + ((n.x - r.x) * sr) / (sr - sn), y: r.y + ((n.y - r.y) * sr) / (sr - sn) });
		});
		out = next;
	}
	return out;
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

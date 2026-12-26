/**
 * A tower in every room (26 Dec): rooms with a structure of blocks in the middle, a different card
 * on each outer face. Pure math, no DOM.
 *
 * A room belongs to a card with children, whose name crowns the tower; the children go down each side
 * in order, column by column, side after side. A child with children of its own sends its branch out of
 * a window in the wall it looks at, into the room where its own tower stands (house.ts joins the rooms).
 */
import type { Half } from "./boxes";
import { AXES, lattice, middle, windowsOf, type Cell3, type House } from "./house";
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
const SLAB = 34;

/** `n` cards shared by the four sides: how many on each, in how many columns. */
export function shares(n: number): { per: number; cols: number; rows: number } {
	const per = Math.max(1, Math.ceil(n / 4));
	const cols = Math.ceil(per / 4);
	return { per, cols, rows: Math.ceil(per / cols) };
}

export function layoutTowers(tree: SpaceTree, o: TowerOptions): Towers {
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
	const all = lattice(
		order,
		ofRoom(TOP),
		(id) => ofRoom(id).filter(roomed),
		// Out of the wall its card looks at.
		(k) => [SIDE_DIRS[side.get(k)!]!],
		(id) => {
			const p = plan.get(id)!;
			const across = p.wide + 2 * SLAB + 2 * o.aisle;
			return [across, p.tall + o.card * 0.9, across];
		},
	);
	const pos = new Map<string, Vec3>();
	const roomOf = new Map<string, string>();
	const blocks = new Map<string, TowerBlock>();
	const capY = (id: string) => all.rooms.get(id)!.min.y + o.card * 0.45 + plan.get(id)!.cap / 2;
	for (const [id, r] of all.rooms) {
		const p = plan.get(id)!;
		const m = middle(r);
		// The first card has its only block here; the others have theirs on their mother's tower.
		const top = parent.get(id) === TOP ? id : CAP + id;
		const y = capY(id);
		pos.set(top, { x: m.x, y, z: m.z });
		blocks.set(top, { of: id, half: { x: o.card / 2, y: p.cap / 2, z: o.card / 2 }, face: null });
		roomOf.set(top, id);
		const ks = ofRoom(id);
		if (!ks.length) continue;
		// The core goes down to the floor.
		const head = y + p.cap / 2 + GAP / 2;
		const core = CORE + id;
		pos.set(core, { x: m.x, y: (head + r.max.y) / 2, z: m.z });
		blocks.set(core, { of: id, half: { x: p.wide / 2, y: (r.max.y - head) / 2, z: p.wide / 2 }, face: -1 });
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
	}
	const half = o.card * 0.17;
	const { windows, ways } = windowsOf(all, ({ id, steps, axis, at, from, to, nth, sign }) => {
		const flat = AXES.filter((a, k) => k !== axis && a !== "y") as ("x" | "z")[];
		if (axis !== 1) {
			// High in the wall, where the next tower has its name; in front of the card's own column.
			at.y = Math.max(from.min.y, to.min.y) + o.card * 0.45;
			if (steps === 1) {
				at[flat[0]!] = pos.get(id)![flat[0]!] + row(nth) * half * 2.6;
				return { at, half };
			}
		}
		// On through rooms: along their corners, past the towers.
		const off = half * (1.5 + 0.5 * nth);
		for (const a of flat) at[a] = sign[a] < 0 ? from.min[a] + off : from.max[a] - off;
		return { at, half };
	});
	const way: string[] = [];
	const visit = [...ofRoom(TOP)].reverse();
	const tops = new Set(visit);
	while (visit.length) {
		const id = visit.pop()!;
		if (tops.has(id)) way.push(id);
		way.push(...ofRoom(id));
		visit.push(...ofRoom(id).filter(roomed).reverse());
	}
	return { pos, parent, depth, angle: new Map(), rooms: all.rooms, windows, ways, roomOf, blocks, side, order: way };
}

/** 0, 1, -1, 2, -2…: windows of cards one above the other stand beside each other. */
const row = (n: number) => (n & 1 ? (n + 1) / 2 : -n / 2);

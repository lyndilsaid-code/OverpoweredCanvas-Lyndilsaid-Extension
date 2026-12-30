/**
 * Buildings of cards: a structure of blocks with a different card on each outer face, as the citadel
 * stands them, and the shape every mode with rooms gives its cards. Pure math, no DOM.
 *
 * It belongs to a card with children, whose name crowns it; the children go down each side in order,
 * column by column, side after side.
 */
import type { Half } from "./boxes";
import type { Cell3, House } from "./house";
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

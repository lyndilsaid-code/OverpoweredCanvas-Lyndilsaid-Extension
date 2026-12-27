/**
 * 3D map layouts (23 Dec spec, session 15): where each card of a tree sits in space.
 * Pure math, no DOM. World units are pixels at scale 1; y points down, as on the board.
 *
 * - "tree" (26 Dec): grows up like a tree. Each card's children leave in directions of their own
 *   round the way its branch grows, and every branch keeps to a ball of space no other enters.
 * - "close" (26 Dec): branches and cards near one another. Each card stands in the free place nearest
 *   its mother on the side its branch grows, one card's room apart from the next.
 * - "cone": a cone tree (Robertson et al., 1991). A card's children sit on a circle one level
 *   below it; the circle is wide enough for the children's own circles. Each circle can be spun
 *   (`spins`), which is how a tapped card is brought to the front.
 * - "sphere": levels on spheres around the first card; each card owns a patch of its sphere,
 *   split among its children (by azimuth on even levels, by height on odd ones), so the branches
 *   open in every direction.
 */

export type Vec3 = { x: number; y: number; z: number };
export type SpaceLayout = "tree" | "close" | "cone" | "sphere";
export const SPACE_LAYOUTS: readonly SpaceLayout[] = ["tree", "close", "cone", "sphere"];

export interface SpaceTree {
	/** The cards at the top (one, or several roots side by side). */
	tops: readonly string[];
	kids(id: string): readonly string[];
}

export interface LayoutOptions {
	/** Room a card takes on a circle (its width plus a gap). */
	cardRoom: number;
	/** Distance between levels. */
	levelGap: number;
	/** Close: how far apart neighbors stand, across and up. */
	pitch?: { across: number; up: number };
	/** Spin of each card's circle of children, in radians. */
	spins?: ReadonlyMap<string, number>;
	/** Tree: the directions a card's children leave in (default: round the way it grows). */
	directions?: (grow: Vec3, n: number, top: boolean) => Vec3[];
}

/** The virtual top of several roots. */
export const TOP = "\u0000top";

export interface Placed {
	pos: Map<string, Vec3>;
	parent: Map<string, string>;
	depth: Map<string, number>;
	/** Angle of each card on its parent's circle (cone layout), before the spin. */
	angle: Map<string, number>;
	/** The way each branch grows (tree layout). */
	grow?: Map<string, Vec3>;
}

/** Children of a card, or the tops for the virtual top; each card visited once (no loops). */
export function walkTree(tree: SpaceTree): { kids: Map<string, string[]>; parent: Map<string, string>; depth: Map<string, number>; order: string[] } {
	const kids = new Map<string, string[]>();
	const parent = new Map<string, string>();
	const depth = new Map<string, number>();
	const order: string[] = [];
	const seen = new Set<string>();
	const tops = tree.tops.filter((t) => !seen.has(t) && (seen.add(t), true));
	kids.set(TOP, tops);
	depth.set(TOP, -1);
	const queue = [...tops];
	for (const t of tops) {
		parent.set(t, TOP);
		depth.set(t, 0);
	}
	while (queue.length) {
		const id = queue.shift()!;
		order.push(id);
		const ks = tree.kids(id).filter((k) => !seen.has(k));
		for (const k of ks) {
			seen.add(k);
			parent.set(k, id);
			depth.set(k, depth.get(id)! + 1);
			queue.push(k);
		}
		kids.set(id, ks);
	}
	return { kids, parent, depth, order };
}

export function layoutSpace(tree: SpaceTree, kind: SpaceLayout, o: LayoutOptions): Placed {
	return kind === "tree" ? growing(tree, o) : kind === "close" ? close(tree, o) : kind === "sphere" ? sphere(tree, o) : cone(tree, o);
}

const unit = (v: Vec3): Vec3 => {
	const l = Math.hypot(v.x, v.y, v.z) || 1;
	return { x: v.x / l, y: v.y / l, z: v.z / l };
};
const cross = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const UP: Vec3 = { x: 0, y: -1, z: 0 };

/** Directions round `grow`: one goes on nearly straight, a few make a ring, many a dome. */
export function spread(grow: Vec3, n: number, top: boolean): Vec3[] {
	const side = unit(cross(grow, Math.abs(grow.y) > 0.9 ? { x: 1, y: 0, z: 0 } : UP));
	const other = cross(side, grow);
	const at = (theta: number, phi: number): Vec3 => {
		const [c, s] = [Math.cos(theta), Math.sin(theta)];
		const [a, b] = [Math.cos(phi) * s, Math.sin(phi) * s];
		return unit({ x: grow.x * c + side.x * a + other.x * b, y: grow.y * c + side.y * a + other.y * b, z: grow.z * c + side.z * a + other.z * b });
	};
	if (n === 1) return [at(top ? 0 : 0.2, 0)];
	const wide = top ? 1.25 : 0.95;
	if (n <= 5) return Array.from({ length: n }, (_, i) => at(wide * 0.8, (i / n) * 2 * Math.PI + Math.PI / 2));
	const cap = 1 - Math.cos(wide * 1.15);
	return Array.from({ length: n }, (_, i) => at(Math.acos(1 - ((i + 0.5) / n) * cap), i * 2.399963 + Math.PI / 2));
}

function growing(tree: SpaceTree, o: LayoutOptions): Placed {
	const { kids, parent, depth, order } = walkTree(tree);
	const directions = o.directions ?? spread;
	// Down the tree: which way each branch grows.
	const grow = new Map<string, Vec3>([[TOP, UP]]);
	const all = [TOP, ...order];
	const alone = (kids.get(TOP) ?? []).length === 1;
	for (const id of all) {
		const ks = kids.get(id) ?? [];
		if (id === TOP) {
			for (const k of ks) grow.set(k, UP);
			continue;
		}
		directions(grow.get(id)!, ks.length, depth.get(id) === 0).forEach((d, i) => grow.set(ks[i]!, d));
	}
	// Up the tree: the ball each branch needs (its middle lies `off` along the way it grows), and
	// how far its children's balls sit so that none touches another.
	const card = o.cardRoom / 2;
	const ball = new Map<string, { r: number; off: number }>();
	const far = new Map<string, number>();
	for (const id of [...order].reverse()) {
		const ks = kids.get(id) ?? [];
		if (!ks.length) {
			ball.set(id, { r: card, off: 0 });
			continue;
		}
		let D = 0;
		for (let i = 0; i < ks.length; i++) {
			const a = ball.get(ks[i]!)!;
			const da = grow.get(ks[i]!)!;
			D = Math.max(D, card + a.r, o.levelGap + a.off);
			for (let j = i + 1; j < ks.length; j++) {
				const db = grow.get(ks[j]!)!;
				const gap = Math.hypot(da.x - db.x, da.y - db.y, da.z - db.z);
				if (gap > 1e-3) D = Math.max(D, (a.r + ball.get(ks[j]!)!.r) / gap);
			}
		}
		far.set(id, D);
		const g = grow.get(id)!;
		const along = (k: string) => {
			const d = grow.get(k)!;
			return (d.x * g.x + d.y * g.y + d.z * g.z) * D;
		};
		const off = Math.max(0, (Math.max(...ks.map((k) => along(k) + ball.get(k)!.r)) - card) / 2);
		let r = off + card;
		for (const k of ks) {
			const d = grow.get(k)!;
			r = Math.max(r, Math.hypot(d.x * D - g.x * off, d.y * D - g.y * off, d.z * D - g.z * off) + ball.get(k)!.r);
		}
		ball.set(id, { r, off });
	}
	const pos = new Map<string, Vec3>();
	// Several first cards: trees side by side, on a ring when they are many.
	const tops = kids.get(TOP) ?? [];
	const { near, reach } = pullIn(order, kids, grow, (id, k) => far.get(id)! - ball.get(k)!.off, o);
	const widest = Math.max(card, ...tops.map((k) => reach.get(k)! + o.cardRoom / 2));
	const ring = alone ? 0 : tops.length <= 2 ? widest : widest / Math.sin(Math.PI / tops.length);
	tops.forEach((k, i) => {
		const a = Math.PI + (i / tops.length) * 2 * Math.PI;
		pos.set(k, { x: ring * Math.cos(a), y: 0, z: tops.length <= 2 ? 0 : -ring * Math.sin(a) });
	});
	for (const id of order) {
		const p = pos.get(id)!;
		for (const k of kids.get(id) ?? []) {
			const d = grow.get(k)!;
			const at = near.get(k)!;
			pos.set(k, { x: p.x + d.x * at, y: p.y + d.y * at, z: p.z + d.z * at });
		}
	}
	return { pos, parent, depth, angle: new Map(), grow };
}

/**
 * How far each card stands from its mother: branches keep their directions and come as near as their
 * cards allow (27 Dec: the balls, most of them empty, left cards "infinitely far"). `reach`: how far a
 * whole branch goes from its first card.
 */
function pullIn(order: readonly string[], kids: ReadonlyMap<string, string[]>, grow: ReadonlyMap<string, Vec3>, most: (mother: string, kid: string) => number, o: LayoutOptions): { near: Map<string, number>; reach: Map<string, number> } {
	const out = new Map<string, number>();
	const reach = new Map<string, number>();
	const room = o.cardRoom;
	const step = room * 0.25;
	/** Every card of a branch, as seen from its first one. */
	const cards = new Map<string, Vec3[]>();
	for (const id of [...order].reverse()) {
		const mine: Vec3[] = [{ x: 0, y: 0, z: 0 }];
		const cells = new Map<string, Vec3[]>();
		const cell = (v: number) => Math.floor(v / room);
		const put = (p: Vec3) => {
			const key = `${cell(p.x)},${cell(p.y)},${cell(p.z)}`;
			const there = cells.get(key);
			if (there) there.push(p);
			else cells.set(key, [p]);
		};
		const free = (p: Vec3): boolean => {
			const [x, y, z] = [cell(p.x), cell(p.y), cell(p.z)];
			for (let i = x - 1; i <= x + 1; i++) for (let j = y - 1; j <= y + 1; j++) for (let k = z - 1; k <= z + 1; k++)
				for (const q of cells.get(`${i},${j},${k}`) ?? []) if (Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) < room) return false;
			return true;
		};
		put(mine[0]!);
		// The smallest branches first: they stay nearest.
		const ks = [...(kids.get(id) ?? [])].sort((a, b) => cards.get(a)!.length - cards.get(b)!.length);
		for (const k of ks) {
			const d = grow.get(k)!;
			const all = cards.get(k)!;
			let at = Math.min(most(id, k), Math.max(room, o.levelGap));
			while (!all.every((p) => free({ x: p.x + d.x * at, y: p.y + d.y * at, z: p.z + d.z * at }))) at += step;
			out.set(k, at);
			for (const p of all) {
				const q = { x: p.x + d.x * at, y: p.y + d.y * at, z: p.z + d.z * at };
				mine.push(q);
				put(q);
			}
			cards.delete(k);
		}
		cards.set(id, mine);
		reach.set(id, Math.max(...mine.map((p) => Math.hypot(p.x, p.y, p.z))));
	}
	return { near: out, reach };
}

/** Places round a card, the nearest first. */
type Step = Vec3 & { far: number };
let around: Step[] | null = null;
function steps(): Step[] {
	if (around) return around;
	const out: Step[] = [];
	const R = 12;
	for (let x = -R; x <= R; x++)
		for (let y = -R; y <= R; y++)
			for (let z = -R; z <= R; z++) {
				const far = Math.hypot(x, y, z);
				if (far > 0 && far <= R) out.push({ x, y, z, far });
			}
	return (around = out.sort((a, b) => a.far - b.far));
}

function close(tree: SpaceTree, o: LayoutOptions): Placed {
	const { kids, parent, depth } = walkTree(tree);
	const pitch = o.pitch ?? { across: o.cardRoom, up: o.cardRoom };
	const taken = new Set<string>();
	const at = new Map<string, Vec3>();
	const grow = new Map<string, Vec3>();
	const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
	const put = (id: string, c: Vec3) => {
		at.set(id, c);
		taken.add(key(c.x, c.y, c.z));
	};
	/** The free place that is near `m` and lies the most along `d`. */
	const find = (m: Vec3, d: Vec3): Vec3 => {
		let best: Vec3 | null = null;
		let least = Infinity;
		for (const s of steps()) {
			if (s.far >= least) break;
			const c = { x: m.x + s.x, y: m.y + s.y, z: m.z + s.z };
			if (taken.has(key(c.x, c.y, c.z))) continue;
			let cost = s.far + 1.2 * (1 - (s.x * d.x + s.y * d.y + s.z * d.z) / s.far);
			// A card right in between would stand on the branch.
			if (!(s.x % 2 || s.y % 2 || s.z % 2) && taken.has(key(m.x + s.x / 2, m.y + s.y / 2, m.z + s.z / 2))) cost += 0.8;
			if (cost < least) [least, best] = [cost, c];
		}
		if (best) return best;
		// Full all round: on along the branch until there is room.
		const main = Math.abs(d.y) >= Math.abs(d.x) && Math.abs(d.y) >= Math.abs(d.z) ? { x: 0, y: Math.sign(d.y) || -1, z: 0 } : Math.abs(d.x) >= Math.abs(d.z) ? { x: Math.sign(d.x), y: 0, z: 0 } : { x: 0, y: 0, z: Math.sign(d.z) };
		let c = { ...m };
		while (taken.has(key(c.x, c.y, c.z))) c = { x: c.x + main.x, y: c.y + main.y, z: c.z + main.z };
		return c;
	};
	(kids.get(TOP) ?? []).forEach((k, i) => {
		// Several first cards: side by side, with room for their first children.
		put(k, i ? find({ x: (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 4, y: 0, z: 0 }, { x: i % 2 ? 1 : -1, y: 0, z: 0 }) : { x: 0, y: 0, z: 0 });
		grow.set(k, UP);
	});
	// Branch by branch, so a card's children find room beside it before other branches come near.
	const next = [...(kids.get(TOP) ?? [])].reverse();
	while (next.length) {
		const id = next.pop()!;
		const ks = kids.get(id) ?? [];
		const m = at.get(id)!;
		const g = grow.get(id)!;
		spread(g, ks.length, depth.get(id) === 0).forEach((d, i) => {
			const c = find(m, d);
			put(ks[i]!, c);
			const way = unit({ x: c.x - m.x, y: c.y - m.y, z: c.z - m.z });
			// The branch goes on where it went, still a little up and outward as before.
			grow.set(ks[i]!, unit({ x: way.x + g.x * 0.3, y: way.y + g.y * 0.3, z: way.z + g.z * 0.3 }));
		});
		next.push(...[...ks].reverse());
	}
	const pos = new Map([...at].map(([id, c]) => [id, { x: c.x * pitch.across, y: c.y * pitch.up, z: c.z * pitch.across }]));
	return { pos, parent, depth, angle: new Map(), grow };
}

function cone(tree: SpaceTree, o: LayoutOptions): Placed {
	const { kids, parent, depth } = walkTree(tree);
	// Bottom-up: each card's circle radius, and the width its whole cone needs.
	const radius = new Map<string, number>();
	const span = new Map<string, number>();
	const size = (id: string): number => {
		const ks = kids.get(id) ?? [];
		let total = 0;
		for (const k of ks) total += size(k);
		const r = ks.length <= 1 ? 0 : Math.max(o.cardRoom * 0.6, total / (2 * Math.PI));
		radius.set(id, r);
		const w = Math.max(o.cardRoom, 2 * r + o.cardRoom * 0.4);
		span.set(id, w);
		return w;
	};
	size(TOP);
	const pos = new Map<string, Vec3>();
	const angle = new Map<string, number>();
	const place = (id: string, p: Vec3) => {
		if (id !== TOP) pos.set(id, p);
		const ks = kids.get(id) ?? [];
		const r = radius.get(id) ?? 0;
		const total = ks.reduce((s, k) => s + span.get(k)!, 0) || 1;
		const spin = o.spins?.get(id) ?? 0;
		// The first child faces the viewer (angle π/2 = toward +z), the others go round.
		let acc = ks.length ? -span.get(ks[0] as string)! / total / 2 : 0;
		const y = id === TOP ? 0 : p.y + o.levelGap;
		for (const k of ks) {
			const share = span.get(k)! / total;
			const a = Math.PI / 2 + (acc + share / 2) * 2 * Math.PI;
			acc += share;
			angle.set(k, a);
			const at = a + spin;
			place(k, { x: p.x + r * Math.cos(at), y, z: p.z + r * Math.sin(at) });
		}
	};
	place(TOP, { x: 0, y: -o.levelGap, z: 0 });
	return { pos, parent, depth, angle };
}

function sphere(tree: SpaceTree, o: LayoutOptions): Placed {
	const { kids, parent, depth } = walkTree(tree);
	const leaves = new Map<string, number>();
	const count = (id: string): number => {
		const ks = kids.get(id) ?? [];
		const n = ks.length ? ks.reduce((s, k) => s + count(k), 0) : 1;
		leaves.set(id, n);
		return n;
	};
	count(TOP);
	const pos = new Map<string, Vec3>();
	const angle = new Map<string, number>();
	const tops = kids.get(TOP) ?? [];
	// One root: at the center. Several: the virtual top is the center, roots on the first sphere.
	const lift = tops.length === 1 ? 0 : 1;
	const place = (id: string, az0: number, az1: number, el0: number, el1: number) => {
		const d = (depth.get(id) ?? -1) + lift;
		const az = (az0 + az1) / 2;
		const el = (el0 + el1) / 2;
		const r = d * o.levelGap * 1.3;
		if (id !== TOP) {
			pos.set(id, { x: r * Math.cos(el) * Math.cos(az), y: -r * Math.sin(el), z: r * Math.cos(el) * Math.sin(az) });
			angle.set(id, az);
		}
		const ks = kids.get(id) ?? [];
		if (!ks.length) return;
		const total = leaves.get(id)!;
		// Split the patch by azimuth on even levels (and always at the center), by height on odd.
		const byAz = d <= 0 || d % 2 === 0 || el1 - el0 < 0.2;
		let acc = 0;
		for (const k of ks) {
			const a = acc / total;
			acc += leaves.get(k)!;
			const b = acc / total;
			if (byAz) place(k, az0 + (az1 - az0) * a, az0 + (az1 - az0) * b, el0, el1);
			else place(k, az0, az1, el0 + (el1 - el0) * a, el0 + (el1 - el0) * b);
		}
	};
	const spin = o.spins?.get(TOP) ?? 0;
	place(TOP, Math.PI / 2 + spin, Math.PI / 2 + spin + 2 * Math.PI, -1.1, 1.1);
	return { pos, parent, depth, angle };
}

/** Every card under `id`, `id` included. */
export function branchOf(placed: Placed, id: string): Set<string> {
	const out = new Set<string>([id]);
	for (const k of placed.pos.keys()) {
		for (let p = placed.parent.get(k); p && p !== TOP; p = placed.parent.get(p)) {
			if (p === id) {
				out.add(k);
				break;
			}
		}
	}
	return out;
}

/** The path from the top to `id` (both included). */
export function pathTo(placed: Placed, id: string): string[] {
	const out: string[] = [];
	for (let p: string | undefined = id; p && p !== TOP; p = placed.parent.get(p)) out.unshift(p);
	return out;
}

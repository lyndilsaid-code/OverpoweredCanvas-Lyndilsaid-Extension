/**
 * The indented table in space (29 Dec): every card is the roof of a building as long as all the
 * buildings of its children together, which stand beside it, one step lower. The cards keep their own
 * sizes; the roof of a long building moves along it, to stay beside the card looked at. Pure math (y
 * grows downward, as in the whole view; heights here are given upward).
 */
import type { Rgb } from "./boxes";
import { TOP, walkTree, type SpaceTree } from "./layout";
import type { Lot, Model, Place } from "./model";
import { Kit } from "./shapes";

export interface StepsOptions {
	/** Width of a card. */
	card: number;
	wide(id: string): number;
	high(id: string): number;
	rtl: boolean;
	/** The card looked at: the cards above it stand beside it. */
	current: string | null;
}

export interface Steps extends Model {
	/** Which family a building is of: sisters the same, the next family in the column another one. */
	family: Map<string, number>;
}

/** Height of a step, room between two columns, between sisters and round a roof, in widths of a card. */
export const STEP = 0.42;
export const AISLE = 0.09;
export const SISTERS = 0.05;
export const RIM = 0.05;
/** More room at the end of a family, for each level it closes. */
export const FAMILY = 0.13;

export function layoutSteps(tree: SpaceTree, o: StepsOptions): Steps {
	const { kids, parent, depth, order } = walkTree(tree);
	const out: Steps = { pos: new Map(), parent, depth, angle: new Map(), places: new Map(), quarters: [], tiles: [], family: familiesOf(order, (id) => kids.get(id) ?? [], parent, depth) };
	const mine = (id: string) => kids.get(id) ?? [];
	const c = o.card;
	const wide: number[] = [];
	for (const id of order) wide[depth.get(id)!] = Math.max(wide[depth.get(id)!] ?? 0, c * o.wide(id) + 2 * RIM * c);
	const left: number[] = [];
	wide.forEach((w, l) => (left[l] = l ? left[l - 1]! + wide[l - 1]! + AISLE * c : 0));
	const total = left.length ? left.at(-1)! + wide.at(-1)! : 0;

	/** How long the building of a card has to be, and the rooms between its children. */
	const own = (id: string) => c * o.wide(id) * o.high(id) + 2 * RIM * c;
	const long = new Map<string, number>();
	/** Levels under a card (0: none). */
	const deep = new Map<string, number>();
	const between = (a: string, b: string) => c * (SISTERS + FAMILY * Math.max(deep.get(a)!, deep.get(b)!));
	const sum = (list: readonly string[]) => list.reduce((s, k, i) => s + long.get(k)! + (i ? between(list[i - 1]!, k) : 0), 0);
	for (const id of [...order].reverse()) {
		deep.set(id, mine(id).reduce((d, k) => Math.max(d, deep.get(k)! + 1), 0));
		long.set(id, Math.max(own(id), sum(mine(id))));
	}

	/** Where the card looked at is along the columns, once it has its place. */
	const spans = new Map<string, { z: number; d: number }>();
	const put = (list: readonly string[], z: number, room: number) => {
		// What a long mother has left goes to her children, each in proportion.
		const need = sum(list);
		const free = list.reduce((s, k) => s + long.get(k)!, 0);
		const more = 1 + Math.max(0, room - need) / (free || 1);
		let at = z;
		list.forEach((k, i) => {
			if (i) at += between(list[i - 1]!, k);
			const d = long.get(k)! * more;
			spans.set(k, { z: at, d });
			put(mine(k), at, d);
			at += d;
		});
	};
	const tops = mine(TOP);
	const all = sum(tops);
	put(tops, -all / 2, all);

	const last = Math.max(0, wide.length - 1);
	const me = o.current ? spans.get(o.current) : undefined;
	const middle = me ? me.z + me.d / 2 : null;
	for (const id of order) {
		const s = spans.get(id)!;
		const l = depth.get(id)!;
		const up = c * STEP * (last - l + 1);
		const w = wide[l]!;
		const x = (o.rtl ? -1 : 1) * (left[l]! + w / 2 - total / 2);
		const lot: Lot = { x, z: s.z + s.d / 2, w, d: s.d, up };
		const half = { x: (c * o.wide(id)) / 2, y: c * 0.02, z: (c * o.wide(id) * o.high(id)) / 2 };
		const room = Math.max(0, s.d / 2 - half.z - RIM * c);
		const z = middle === null ? lot.z : Math.max(lot.z - room, Math.min(lot.z + room, middle));
		const roof = { pos: { x, y: -(up + half.y), z }, half };
		const place: Place = { id, room: TOP, lot, opens: false, tall: up, lid: roof, sign: roof, wall: 0 };
		out.places.set(id, place);
		out.pos.set(id, roof.pos);
	}
	return out;
}

/** Families down each column: the next one never in the colors of the one before. */
export function familiesOf(order: Iterable<string>, mine: (id: string) => readonly string[], parent: ReadonlyMap<string, string>, depth: ReadonlyMap<string, number>): Map<string, number> {
	const family = new Map<string, number>();
	const seen: number[] = [];
	for (const id of order) {
		const p = parent.get(id) ?? TOP;
		const l = depth.get(id)!;
		if (mine(p)[0] === id || !family.has(mine(p)[0]!)) {
			seen[l] = (seen[l] ?? l - 1) + 1;
			for (const k of mine(p)) family.set(k, seen[l]!);
		}
	}
	return family;
}

export interface StepsColors {
	/** Of a building: its card's own, else its family's. */
	building(id: string): Rgb;
	pale(c: Rgb, k: number): Rgb;
	ground: Rgb;
}

/** Where the picture is drawn from, and how large: the graphics card counts with few digits, so what is deep in the table is brought near first. */
export interface Frame {
	k: number;
	x: number;
	y: number;
	z: number;
}
/** As far as buildings are drawn, in units of the picture. */
const REACH = 60000;

/** The buildings, on one ground. */
export function stepsShapes(m: Steps, card: number, c: StepsColors, f: Frame = { k: 1, x: 0, y: 0, z: 0 }): Float32Array {
	const kit = new Kit();
	const cut = (v: number) => Math.max(-REACH, Math.min(REACH, v));
	const lots = [...m.places.values()].map((p) => p.lot);
	const ground = cut(-f.y * f.k);
	if (lots.length) {
		const [x0, x1] = [Math.min(...lots.map((l) => l.x - l.w / 2)), Math.max(...lots.map((l) => l.x + l.w / 2))];
		const [z0, z1] = [Math.min(...lots.map((l) => l.z - l.d / 2)), Math.max(...lots.map((l) => l.z + l.d / 2))];
		const t = card * 0.04 * f.k;
		const [l, r] = [cut((x0 - card * 0.25 - f.x) * f.k), cut((x1 + card * 0.25 - f.x) * f.k)];
		const [n, s] = [cut((z0 - card * 0.25 - f.z) * f.k), cut((z1 + card * 0.25 - f.z) * f.k)];
		kit.place({ x: (l + r) / 2, y: ground + t, z: (n + s) / 2 });
		kit.box(0, 0, 0, r - l, t, s - n, c.ground, c.ground);
	}
	for (const p of m.places.values()) {
		const [w, d] = [p.lot.w * f.k, p.lot.d * f.k];
		const [x, z] = [(p.lot.x - f.x) * f.k, (p.lot.z - f.z) * f.k];
		if (w < 0.02 || Math.abs(x) - w / 2 > REACH || Math.abs(z) - d / 2 > REACH) continue;
		const [x0, x1, z0, z1] = [cut(x - w / 2), cut(x + w / 2), cut(z - d / 2), cut(z + d / 2)];
		const l = { x: (x0 + x1) / 2, z: (z0 + z1) / 2, w: x1 - x0, d: z1 - z0, up: ground - cut((-p.lot.up - f.y) * f.k) };
		const color = c.building(p.id);
		kit.place({ x: l.x, y: ground, z: l.z });
		// A cornice under the roof, so the edge of each building shows from above too.
		const rim = Math.min(w * 0.027, d * 0.1, card * 0.03 * f.k);
		kit.box(0, 0, 0, l.w - rim, l.up - rim, l.d - rim, c.pale(color, 0.35), c.pale(color, 0.35));
		kit.box(0, l.up - rim, 0, l.w, rim, l.d, color, c.pale(color, 0.72));
	}
	return kit.data();
}

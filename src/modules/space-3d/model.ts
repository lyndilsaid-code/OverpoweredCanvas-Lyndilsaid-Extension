/**
 * The grid as a model seen from above (27 Dec). Every card with children is a room with low walls, laid
 * out inside as its grid; its card is the lid. Come near and the lid lifts and lies down at the room's
 * entrance, as its sign. A group is a raised quarter with a wall in its color, a sub-group a courtyard
 * with a lower wall; the streets round groups are wide, those between single cards narrow.
 *
 * Nothing shrinks from level to level: a room is as large as what stands in it, so the deepest card is
 * as sharp as the first. Small sisters are enlarged instead, to be read beside a large one. As in the
 * grid, the cells of a level cover it whole: what is left over in a row or a column goes to its cells,
 * and each card grows to fill its own, so none stands alone far from the others (28 Dec). Pure math
 * (y grows downward, as in the whole view; heights here are given upward).
 */
import type { TocLine } from "../../data/schema";
import type { Half, Rgb } from "./boxes";
import { TOP, walkTree, type Placed, type SpaceTree, type Vec3 } from "./layout";
import { Kit } from "./shapes";

/** What stands side by side ("row") or one below the other ("col"); a group has a ground of its own. */
export interface ModelSplit {
	dir: "row" | "col";
	items: (string | ModelSplit)[];
	group?: { id: string; color: Rgb | null; name?: string; width?: number; line?: TocLine };
}

export interface ModelOptions {
	/** Width of a card. */
	card: number;
	wide(id: string): number;
	high(id: string): number;
	/** The grid of a level: of the card's room, or of the cards at the top (TOP). */
	grid(id: string, kids: readonly string[]): ModelSplit;
	rtl: boolean;
}

/** A piece of ground, seen from above: its middle and its sizes, and how high it lies. */
export interface Lot {
	x: number;
	z: number;
	w: number;
	d: number;
	up: number;
}

export interface Place {
	id: string;
	/** The room it stands in (TOP: none). */
	room: string;
	/** Its ground: a room's walls, a card's own size, a group's ground for the card that names it. */
	lot: Lot;
	/** A card with a room of its own under it. */
	opens: boolean;
	/** How tall it stands while shut. */
	tall: number;
	/** The card: on top of its room, and as the sign at its entrance (the same for a card without a room). */
	lid: { pos: Vec3; half: Half };
	sign: { pos: Vec3; half: Half };
	/** Thickness of its walls. */
	wall: number;
}

export interface Quarter {
	room: string;
	lot: Lot;
	/** Groups 0, their sub-groups 1, … */
	level: number;
	color: Rgb | null;
	wall: number;
	/** The entrance: how wide the sign in it is (0: a group without a name), and its middle. */
	gate: number;
	gateX: number;
}

/** The cell of a card in its level's grid; `color`: of the group it is in. */
export interface Tile {
	room: string;
	lot: Lot;
	color: Rgb | null;
	thick: number;
}

export interface Model extends Placed {
	places: Map<string, Place>;
	quarters: Quarter[];
	tiles: Tile[];
}

/** The smallest sister is enlarged to this share of the largest one. */
const LEAST = 0.4;
/** Where there is room for it, a card grows up to this share. */
const FILL = 0.75;

interface Item {
	w: number;
	d: number;
	group: boolean;
	/** Puts it in a cell of `cw` by `cd` (at least its own size) with its top left corner at (x, z), everything `s` times as large, standing `up` high. */
	put(x: number, z: number, s: number, up: number, level: number, cw: number, cd: number): void;
}

export function layoutModel(tree: SpaceTree, o: ModelOptions): Model {
	const { kids, parent, depth, order } = walkTree(tree);
	const out: Model = { pos: new Map(), parent, depth, angle: new Map(), places: new Map(), quarters: [], tiles: [] };
	/** Cards under each one, itself not counted. */
	const under = new Map<string, number>();
	for (const id of [...order].reverse()) under.set(id, (kids.get(id) ?? []).reduce((a, k) => a + 1 + under.get(k)!, 0));

	/** A flat card of width `w` with its top left corner at (x, z). */
	const flat = (id: string, w: number, x: number, z: number, up: number, thick: number) => ({ pos: { x: x + w / 2, y: -(up + thick / 2), z: z + (w * o.high(id)) / 2 }, half: { x: w / 2, y: thick / 2, z: (w * o.high(id)) / 2 } });

	const level = (room: string): Item => {
		const grid = o.grid(room, kids.get(room) ?? []);
		const items = new Map<string, Item>();
		const names = new Set<string>();
		const gather = (s: ModelSplit) => {
			if (s.group?.name) names.add(s.group.name);
			for (const i of s.items) typeof i === "string" ? items.set(i, card(i, room)) : gather(i);
		};
		gather(grid);
		const sizes = [...items.values()].map((i) => Math.sqrt(i.w * i.d));
		const largest = Math.max(...sizes, 1);
		/** The measure of this level's streets and walls. */
		const unit = Math.max(largest * 0.6, o.card * 0.5);
		const grow = (i: Item) => Math.max(1, (LEAST * largest) / Math.sqrt(i.w * i.d));

		const lay = (s: ModelSplit, nested: number, around: Rgb | null): Item => {
			const tint = s.group ? s.group.color : around;
			const parts = s.items.map((i): Item => {
				if (typeof i !== "string") return lay(i, nested + (s.group ? 1 : 0), tint);
				const it = items.get(i)!;
				const k = grow(it);
				const most = Math.max(k, (FILL * largest) / Math.sqrt(it.w * it.d));
				return {
					w: it.w * k,
					d: it.d * k,
					group: false,
					put: (x, z, by, up, l, cw, cd) => {
						out.tiles.push({ room, lot: { x: x + (cw * by) / 2, z: z + (cd * by) / 2, w: cw * by, d: cd * by, up }, color: tint, thick: o.card * 0.006 * by });
						const g = Math.max(k, Math.min(most, cw / it.w, cd / it.d));
						it.put(x + ((cw - it.w * g) / 2) * by, z + ((cd - it.d * g) / 2) * by, by * g, up, l, it.w, it.d);
					},
				};
			});
			const row = s.dir === "row";
			// Wide streets round groups, narrower between their sub-groups, paths between cards.
			const gap = (a: Item, b: Item) => unit * (a.group || b.group ? (nested || s.group ? 0.16 : 0.32) : 0.1);
			const size = (p: Item) => (row ? p.w : p.d);
			const gaps = parts.map((p, i) => (i ? gap(parts[i - 1]!, p) : 0));
			const filled = parts.reduce((a, p) => a + size(p), 0);
			const long = filled + gaps.reduce((a, g) => a + g, 0);
			const across = Math.max(0, ...parts.map((p) => (row ? p.d : p.w)));
			const [iw, id] = row ? [long, across] : [across, long];
			const putAll = (x: number, z: number, by: number, up: number, l: number, cw: number, cd: number) => {
				// What is left over goes to the cells, to each in proportion to its size.
				const more = 1 + Math.max(0, (row ? cw : cd) - long) / (filled || 1);
				let at = 0;
				parts.forEach((p, i) => {
					at += gaps[i]!;
					const own = size(p) * more;
					if (row) p.put(x + (o.rtl ? cw - at - own : at) * by, z, by, up, l, own, cd);
					else p.put(x, z + at * by, by, up, l, cw, own);
					at += own;
				});
			};
			const g = s.group;
			if (!g) return { w: iw, d: id, group: parts.length === 1 && parts[0]!.group, put: putAll };
			const pad = unit * 0.12;
			const wall = unit * 0.035;
			const name = g.name;
			const sw = name ? Math.max(o.card * o.wide(name) * 0.8, unit * 0.7) : 0;
			const sd = name ? sw * o.high(name) + pad : 0;
			const w = Math.max(iw, sw) + 2 * pad;
			const d = id + sd + 2 * pad;
			return {
				w,
				d,
				group: true,
				put: (x, z, by, up, l, w, d) => {
					const lot = { x: x + (w * by) / 2, z: z + (d * by) / 2, w: w * by, d: d * by, up: up + unit * 0.05 * by };
					out.quarters.push({ room, lot, level: l, color: g.color, wall: wall * by, gate: (name ? sw + pad : 0) * by, gateX: o.rtl ? x + (w - pad - sw / 2) * by : x + (pad + sw / 2) * by });
					if (name) {
						const sign = flat(name, sw * by, o.rtl ? x + (w - pad - sw) * by : x + pad * by, z + pad * 0.7 * by, lot.up, unit * 0.03 * by);
						out.places.set(name, { id: name, room, lot, opens: false, tall: sign.half.y * 2, lid: sign, sign, wall: 0 });
						out.pos.set(name, sign.pos);
					}
					putAll(x + pad * by, z + (sd + pad) * by, by, lot.up, l + 1, w - 2 * pad, d - sd - 2 * pad);
				},
			};
		};
		const all = lay(grid, 0, null);
		// A name that is no cell of the level still has to be somewhere: cards the grid leaves out stand below it.
		const left = (kids.get(room) ?? []).filter((k) => !items.has(k) && !names.has(k));
		if (!left.length) return { ...all, group: false };
		const rest = left.map((k) => card(k, room));
		const w = Math.max(all.w, rest.reduce((a, r) => a + r.w + unit * 0.1, 0));
		const d = all.d + unit * 0.1 + Math.max(...rest.map((r) => r.d));
		return {
			w,
			d,
			group: false,
			put: (x, z, by, up, l) => {
				all.put(x, z, by, up, l, w, all.d);
				let cx = x;
				for (const r of rest) {
					r.put(cx, z + (all.d + unit * 0.1) * by, by, up, l, r.w, r.d);
					cx += (r.w + unit * 0.1) * by;
				}
			},
		};
	};

	const card = (id: string, room: string): Item => {
		const own = o.card * o.wide(id);
		if (!kids.get(id)?.length) {
			const d = own * o.high(id);
			return {
				w: own,
				d,
				group: false,
				put: (x, z, by, up) => {
					const tall = o.card * 0.14 * by;
					const at = flat(id, own * by, x, z, up, tall);
					out.places.set(id, { id, room, lot: { x: at.pos.x, z: at.pos.z, w: own * by, d: d * by, up }, opens: false, tall, lid: at, sign: at, wall: 0 });
					out.pos.set(id, at.pos);
				},
			};
		}
		const inner = level(id);
		const size = Math.sqrt(inner.w * inner.d);
		const pad = Math.max(o.card * 0.1, size * 0.045);
		const wall = pad * 0.3;
		// The sign can be read from as far as the whole room is seen, and never takes most of it.
		const sw = Math.max(own, Math.min(inner.w * 0.55, (inner.d * 0.35) / o.high(id)));
		const sd = sw * o.high(id);
		const w = Math.max(inner.w, sw) + 2 * pad;
		const d = inner.d + sd + 3 * pad;
		const tall = Math.sqrt(w * d) * 0.1 + o.card * 0.07 * Math.log2(1 + under.get(id)!);
		return {
			w,
			d,
			group: false,
			put: (x, z, by, up) => {
				const lot = { x: x + (w * by) / 2, z: z + (d * by) / 2, w: w * by, d: d * by, up };
				const floor = up + pad * 0.12 * by;
				const lw = Math.min(w * 0.92, (d * 0.9) / o.high(id)) * by;
				const thick = pad * 0.25 * by;
				const lid = flat(id, lw, lot.x - lw / 2, lot.z - (lw * o.high(id)) / 2, up + tall * by, thick);
				const sign = flat(id, sw * by, o.rtl ? x + (w - pad - sw) * by : x + pad * by, z + pad * by, floor, thick);
				out.places.set(id, { id, room, lot, opens: true, tall: tall * by, lid, sign, wall: wall * by });
				out.pos.set(id, sign.pos);
				inner.put(x + pad * by, z + (sd + 2 * pad) * by, by, floor, 0, w - 2 * pad, inner.d);
			},
		};
	};
	if (kids.get(TOP)?.length) {
		const all = level(TOP);
		all.put(-all.w / 2, -all.d / 2, 1, 0, 0, all.w, all.d);
	}
	return out;
}

/** A room opens when it fills this share of the view, and shuts below the other; the ones round the card looked at stay open longer. */
export const OPEN_AT = 0.55;
export const SHUT_AT = 0.42;
export const HELD_AT = 0.2;

/** Whether a room is open, from the share of the view it fills (pure). */
export const stands = (share: number, open: boolean, held: boolean): boolean => share >= (held ? HELD_AT : open ? SHUT_AT : OPEN_AT);

/** The rooms a card stands in, the nearest first. */
export function roomsOf(m: Model, id: string): string[] {
	const out: string[] = [];
	for (let r = m.places.get(id)?.room; r !== undefined && r !== TOP; r = m.places.get(r)?.room) out.push(r);
	return out;
}

/** Halfway between the lid and the sign, in an arc over the room. */
export function lifted(p: Place, t: number): { pos: Vec3; half: Half } {
	const l = (a: number, b: number) => a + (b - a) * t;
	const { lid, sign } = p;
	return {
		pos: { x: l(lid.pos.x, sign.pos.x), y: l(lid.pos.y, sign.pos.y) - Math.sin(Math.PI * t) * p.lot.w * 0.12, z: l(lid.pos.z, sign.pos.z) },
		half: { x: l(lid.half.x, sign.half.x), y: l(lid.half.y, sign.half.y), z: l(lid.half.z, sign.half.z) },
	};
}

/** The corners of a piece of ground. */
export const lotCorners = (l: Lot): Vec3[] => [-1, 1].flatMap((a) => [-1, 1].map((b) => ({ x: l.x + (a * l.w) / 2, y: -l.up, z: l.z + (b * l.d) / 2 })));

export interface ModelColors {
	/** Of a room's walls and its shut body: its branch's. */
	room(id: string): Rgb;
	/** Mixed toward the background: 0 the color itself, 1 the background. */
	pale(c: Rgb, k: number): Rgb;
	/** Groups without a color. */
	plain: Rgb;
}

/** The grounds, walls and shut rooms as the graphics card draws them; `shown`: the rooms whose inside is seen. */
export function modelShapes(m: Model, shown: ReadonlySet<string>, c: ModelColors): Float32Array {
	const kit = new Kit();
	/** Low walls round a piece of ground, with a way in at the back left (or right), beside the sign. */
	const walls = (l: Lot, t: number, h: number, color: Rgb, top: Rgb, gate = 0, signX = 0) => {
		kit.place({ x: l.x, y: -l.up, z: l.z });
		const [hw, hd] = [l.w / 2, l.d / 2];
		kit.box(0, 0, hd - t / 2, l.w, h, t, color, top);
		for (const s of [-1, 1]) kit.box(s * (hw - t / 2), 0, 0, t, h, l.d - 2 * t, color, top);
		if (!gate) return kit.box(0, 0, -hd + t / 2, l.w, h, t, color, top);
		const [a, b] = [Math.max(-hw + t, signX - l.x - gate / 2), Math.min(hw - t, signX - l.x + gate / 2)];
		if (a > -hw) kit.box((a - hw) / 2, 0, -hd + t / 2, a + hw, h, t, color, top);
		if (b < hw) kit.box((b + hw) / 2, 0, -hd + t / 2, hw - b, h, t, color, top);
	};
	for (const p of m.places.values()) {
		if (!p.opens || (p.room !== TOP && !shown.has(p.room))) continue;
		const color = c.room(p.id);
		const l = p.lot;
		if (!shown.has(p.id)) {
			kit.place({ x: l.x, y: -l.up, z: l.z });
			// A little narrower at the top, so neighbors stay apart from every side.
			kit.taper(0, 0, 0, l.w, l.d, l.w * 0.97, l.d * 0.97, p.tall, c.pale(color, 0.35), c.pale(color, 0.62));
			continue;
		}
		const floor = p.sign.pos.y + p.sign.half.y;
		kit.place({ x: l.x, y: -l.up, z: l.z });
		kit.box(0, 0, 0, l.w, -floor - l.up, l.d, c.pale(color, 0.5), c.pale(color, 0.86));
		walls(l, p.wall, p.wall * 2.6, c.pale(color, 0.25), c.pale(color, 0.1), p.sign.half.x * 2, p.sign.pos.x);
	}
	for (const t of m.tiles) {
		if (t.room !== TOP && !shown.has(t.room)) continue;
		const color = c.pale(t.color ?? (t.room === TOP ? c.plain : c.room(t.room)), 0.93);
		kit.place({ x: t.lot.x, y: -t.lot.up, z: t.lot.z });
		kit.box(0, 0, 0, t.lot.w, t.thick, t.lot.d, color, color);
	}
	for (const q of m.quarters) {
		if (q.room !== TOP && !shown.has(q.room)) continue;
		const color = q.color ?? c.plain;
		const l = q.lot;
		const rise = q.wall * 1.4;
		kit.place({ x: l.x, y: -(l.up - rise), z: l.z });
		kit.box(0, 0, 0, l.w, rise, l.d, c.pale(color, 0.45), c.pale(color, q.level ? 0.7 : 0.78));
		// A courtyard's wall is lower than its quarter's.
		walls(l, q.wall, q.wall * (q.level ? 1.4 : 2.8), c.pale(color, 0.15), color, q.gate, q.gateX);
	}
	return kit.data();
}

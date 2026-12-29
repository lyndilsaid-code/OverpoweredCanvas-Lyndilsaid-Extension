/**
 * "One card at a time" (29 Dec: the organic layout joined with the columns): only the card in hand,
 * its mother and its children (and theirs) are laid out, as near as they fit. Either each keeps the
 * direction it has in the whole organic map, or they have an arrangement of their own round the card.
 * Pure (no DOM), so it is tested alone.
 */
import { WORLD, type Box, type MapDir, type Placed, type Rel } from "./layout";

export interface WalkOptions {
	/** Each card on the side it has in the whole map (drawn faded behind), or an own arrangement. */
	places: "map" | "near";
	/** The children's (and the mother's) size against their real one, the card in hand at 100% (%). */
	size: number;
	/** The children's children too, smaller. */
	grand: boolean;
	/** How much of the rest of the map is seen (%; 0 = not at all). */
	rest: number;
	/** Zooming into a card goes to it, zooming out goes back to its mother. */
	zoom: boolean;
	/** Room between cards (px at 100%). */
	gap: number;
}

export const WALK_DEFAULTS: WalkOptions = { places: "map", size: 80, grand: false, rest: 12, zoom: true, gap: 40 };
export const WALK_LIMITS = { size: [30, 100], rest: [0, 40], gap: [10, 160] } as const;

export function readWalk(raw: unknown): WalkOptions {
	const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const d = WALK_DEFAULTS;
	const num = (id: keyof typeof WALK_LIMITS) => {
		const v = r[id];
		return typeof v === "number" && Number.isFinite(v) ? Math.min(WALK_LIMITS[id][1], Math.max(WALK_LIMITS[id][0], v)) : d[id];
	};
	return {
		places: r.places === "near" || r.places === "map" ? r.places : d.places,
		size: num("size"),
		grand: typeof r.grand === "boolean" ? r.grand : d.grand,
		rest: num("rest"),
		zoom: typeof r.zoom === "boolean" ? r.zoom : d.zoom,
		gap: num("gap"),
	};
}

export interface WalkMap {
	size(id: string): { w: number; h: number } | undefined;
	mother(id: string): string | null;
	kids(id: string): readonly string[];
	/** Where a card is in the whole map, in the units of `of` (null: not known). */
	place(id: string, of: string): Rel | null;
	/** Where a card was put by hand: its middle from the middle of its mother, in her units. */
	byHand(id: string): readonly [number, number] | null;
}

/** The children's children against the children. */
const GRAND = 0.55;

interface R {
	x: number;
	y: number;
	w: number;
	h: number;
}
type Seg = [number, number, number, number];

const dirOf = (dx: number, dy: number): MapDir => (Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? "left" : "right") : dy < 0 ? "up" : "down");
const meet = (a: R, b: R, gap: number) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/** Whether a line touches a box (with room round it). */
export function hits([x1, y1, x2, y2]: Seg, r: R, gap: number): boolean {
	let lo = 0;
	let hi = 1;
	for (const [p, d, a, b] of [[x1, x2 - x1, r.x - gap, r.x + r.w + gap], [y1, y2 - y1, r.y - gap, r.y + r.h + gap]] as const) {
		if (Math.abs(d) < 1e-9) {
			if (p <= a || p >= b) return false;
			continue;
		}
		const t1 = (a - p) / d;
		const t2 = (b - p) / d;
		lo = Math.max(lo, Math.min(t1, t2));
		hi = Math.min(hi, Math.max(t1, t2));
	}
	return lo < hi;
}

/** How far from a box's middle its edge is, that way. */
function edge(w: number, h: number, a: number): number {
	const c = Math.abs(Math.cos(a));
	const s = Math.abs(Math.sin(a));
	return Math.min(c > 1e-9 ? w / 2 / c : Infinity, s > 1e-9 ? h / 2 / s : Infinity);
}

/** A card with what goes round it (its own children), measured from its middle. */
interface Cluster {
	id: string;
	/** The card first, then its children. */
	boxes: R[];
	/** The connectors to its children. */
	lines?: Seg[];
	/** The way it would like to go (radians, 0 = right, clockwise). */
	want: number;
	/** Put by hand: its middle. */
	at?: readonly [number, number] | null;
}

/** Whether two connectors cross. */
export function cross([ax, ay, bx, by]: Seg, [cx, cy, dx, dy]: Seg): boolean {
	const side = (px: number, py: number, qx: number, qy: number, x: number, y: number) => (qx - px) * (y - py) - (qy - py) * (x - px);
	return side(ax, ay, bx, by, cx, cy) * side(ax, ay, bx, by, dx, dy) < 0 && side(cx, cy, dx, dy, ax, ay) * side(cx, cy, dx, dy, bx, by) < 0;
}

/** Room round a card; with many children the ring starts further out, until every one has its own way in. */
function around(w: number, h: number, list: readonly Cluster[], gap: number, strict: number, shut: Seg | null): Map<string, [number, number]> {
	let out = tryAround(w, h, list, gap, strict, shut, 0);
	for (let far = 0.4; out.crowded && far < 60; far *= 1.6) out = tryAround(w, h, list, gap, strict, shut, far * (w + h));
	return out.spots;
}

/** Room round a card: every cluster as near as it fits, near the way it wants, no line under a card. */
function tryAround(w: number, h: number, list: readonly Cluster[], gap: number, strict: number, shut: Seg | null, start: number): { spots: Map<string, [number, number]>; crowded: boolean } {
	let crowded = false;
	const inner: Seg[] = [];
	const boxes: R[] = [{ x: -w / 2, y: -h / 2, w, h }];
	const lines: Seg[] = shut ? [shut] : [];
	const out = new Map<string, [number, number]>();
	const line = (c: Cluster, x: number, y: number): Seg => {
		const a = Math.atan2(y, x);
		const from = edge(w, h, a);
		const to = Math.hypot(x, y) - edge(c.boxes[0]!.w, c.boxes[0]!.h, a);
		return [Math.cos(a) * from, Math.sin(a) * from, Math.cos(a) * to, Math.sin(a) * to];
	};
	const put = (c: Cluster, x: number, y: number) => {
		out.set(c.id, [x, y]);
		for (const b of c.boxes) boxes.push({ ...b, x: b.x + x, y: b.y + y });
		lines.push(line(c, x, y));
		for (const [a, b, d, e] of c.lines ?? []) inner.push([a + x, b + y, d + x, e + y]);
	};
	for (const c of list) if (c.at) put(c, c.at[0], c.at[1]);
	const slim = gap * 0.35;
	for (const c of list) {
		if (c.at) continue;
		const card = c.boxes[0]!;
		const step = Math.max(8, Math.min(card.w, card.h) * 0.2);
		let best: { cost: number; x: number; y: number } | null = null;
		for (let i = 0; i < 72; i++) {
			const dev = ((i % 2 ? 1 : -1) * Math.ceil(i / 2) * Math.PI) / 36;
			const a = c.want + dev;
			const cos = Math.cos(a);
			const sin = Math.sin(a);
			// How far a card may be turned from the way it wants before going further out is better.
			const turn = Math.abs(dev) * strict * (w + h + card.w + card.h) * 0.25;
			let r = edge(w, h, a) + edge(card.w, card.h, a) + gap + start;
			for (let k = 0; k < 160 && (!best || r + turn < best.cost); k++, r += step) {
				const x = cos * r;
				const y = sin * r;
				if (c.boxes.some((b) => boxes.some((o, n) => meet({ ...b, x: b.x + x, y: b.y + y }, o, n ? gap * 0.8 : gap * 0.6)))) continue;
				const l = line(c, x, y);
				if (boxes.some((o, n) => n && hits(l, o, slim)) || c.boxes.some((b, n) => n && hits(l, { ...b, x: b.x + x, y: b.y + y }, slim))) break;
				if (lines.some((o) => c.boxes.some((b) => hits(o, { ...b, x: b.x + x, y: b.y + y }, slim)))) continue;
				if (inner.some((o) => cross(l, o)) || c.lines?.some(([a, b, d, e]) => lines.some((o) => cross(o, [a + x, b + y, d + x, e + y])))) continue;
				best = { cost: r + turn, x, y };
				break;
			}
		}
		// No room left: the caller tries again with a wider ring.
		if (!best) crowded = true;
		put(c, best?.x ?? Math.cos(c.want) * (w + h + 160 * step), best?.y ?? Math.sin(c.want) * (w + h + 160 * step));
	}
	return { spots: out, crowded };
}

/** The mother, the card in hand, its children (and theirs), as near as they fit. */
export function walkLayout(map: WalkMap, at: string, o: WalkOptions): Map<string, Placed> {
	const placed = new Map<string, Placed>();
	const me = map.size(at);
	if (!me) return placed;
	const f = o.size / 100;
	const mother = map.mother(at);
	const mom = mother ? map.size(mother) : undefined;
	/** The way from one card's middle to another's in the whole map. */
	const wayTo = (id: string, of: string): number | null => {
		if (o.places !== "map") return null;
		const rel = map.place(id, of);
		const a = map.size(id);
		const b = map.size(of);
		if (!rel || !a || !b) return null;
		const dx = rel.tx + (rel.s * a.w) / 2 - b.w / 2;
		const dy = rel.ty + (rel.s * a.h) / 2 - b.h / 2;
		return Math.hypot(dx, dy) < 1e-6 ? null : Math.atan2(dy, dx);
	};
	const toMother = mother && mom ? (wayTo(mother, at) ?? Math.PI) : null;
	const kids = map.kids(at).filter((k) => k !== mother && k !== at && map.size(k));

	/** In their own arrangement children go clockwise from beside the mother, evenly. */
	const spread = (i: number, n: number) => (toMother === null ? -Math.PI / 2 + (i / n) * 2 * Math.PI : toMother + (Math.PI * 2) / 7 + ((i + 0.5) / n) * ((Math.PI * 10) / 7));
	const clusters: Cluster[] = [];
	const inner = new Map<string, Map<string, [number, number]>>();
	if (mother && mom) clusters.push({ id: mother, boxes: [boxOf(mom, f)], want: toMother! });
	kids.forEach((k, i) => {
		const s = map.size(k)!;
		const want = wayTo(k, at) ?? spread(i, kids.length);
		const boxes = [boxOf(s, f)];
		const lines: Seg[] = [];
		const own = o.grand ? map.kids(k).filter((g) => g !== at && g !== k && g !== mother && map.size(g)) : [];
		if (own.length) {
			// Round the child, never back toward the card in hand.
			const back = want + Math.PI;
			const spots = around(
				s.w,
				s.h,
				own.map((g, n) => ({ id: g, boxes: [boxOf(map.size(g)!, GRAND)], want: wayTo(g, k) ?? want + ((n + 0.5) / own.length - 0.5) * Math.PI * 1.2 })),
				o.gap * 0.6,
				o.places === "map" ? 1 : 0.6,
				[0, 0, Math.cos(back) * 1e5, Math.sin(back) * 1e5],
			);
			inner.set(k, spots);
			for (const [g, [x, y]] of spots) {
				const b = boxOf(map.size(g)!, GRAND * f);
				boxes.push({ ...b, x: b.x + x * f, y: b.y + y * f });
				lines.push([0, 0, x * f, y * f]);
			}
		}
		clusters.push({ id: k, boxes, lines, want, at: map.byHand(k) });
	});
	const spots = around(me.w, me.h, clusters, o.gap, o.places === "map" ? 1.6 : 0.8, null);

	const card = (id: string, parent: string, x: number, y: number, size: number, extra: Partial<Placed>): Placed => {
		const s = map.size(id)!;
		const p: Placed = { parent, x, y, f: size, sub: { minX: 0, minY: 0, maxX: s.w, maxY: s.h }, w: s.w, h: s.h, dir: "right", kids: [], ...extra };
		placed.set(id, p);
		return p;
	};
	/** A child put with its middle at (x, y) from its mother's middle (her units), its connector straight between them. */
	const child = (id: string, parent: string, pw: number, ph: number, x: number, y: number, size: number) => {
		const s = map.size(id)!;
		return card(id, parent, pw / 2 + x - (s.w * size) / 2, ph / 2 + y - (s.h * size) / 2, size, { dir: dirOf(x, y), path: walkWire(pw, ph, x, y, s.w * size, s.h * size), smooth: true });
	};
	const mine = card(at, WORLD, 0, 0, 1, {});
	for (const k of kids) {
		const [x, y] = spots.get(k)!;
		const p = child(k, at, me.w, me.h, x, y, f);
		mine.kids.push(k);
		for (const [g, [gx, gy]] of inner.get(k) ?? []) {
			const q = child(g, k, p.w, p.h, gx, gy, GRAND);
			p.kids.push(g);
			p.sub = join(p.sub, q);
		}
		mine.sub = join(mine.sub, p);
	}
	if (mother && mom) {
		// The mother is the start of this little map: the card in hand in her units.
		const [x, y] = spots.get(mother)!;
		mine.parent = mother;
		mine.f = 1 / f;
		mine.x = mom.w / 2 - x / f - (me.w / f) / 2;
		mine.y = mom.h / 2 - y / f - (me.h / f) / 2;
		mine.dir = dirOf(-x, -y);
		mine.path = walkWire(mom.w, mom.h, -x / f, -y / f, me.w / f, me.h / f);
		mine.smooth = true;
		const p = card(mother, WORLD, 0, 0, 1, { kids: [at] });
		p.sub = join(p.sub, mine);
	}
	return placed;
}

/** The straight connector from a card to one whose middle is at (x, y) from its middle (the first card's units). */
export function walkWire(w: number, h: number, x: number, y: number, kw: number, kh: number): [number, number][] {
	const a = Math.atan2(y, x);
	const from = edge(w, h, a);
	const to = Math.max(from, Math.hypot(x, y) - edge(kw, kh, a));
	return [from, (from + to) / 2, to].map((r) => [w / 2 + Math.cos(a) * r, h / 2 + Math.sin(a) * r]);
}

const boxOf = (s: { w: number; h: number }, f: number): R => ({ x: (-s.w * f) / 2, y: (-s.h * f) / 2, w: s.w * f, h: s.h * f });
const join = (b: Box, p: Placed): Box => ({ minX: Math.min(b.minX, p.x + p.sub.minX * p.f), minY: Math.min(b.minY, p.y + p.sub.minY * p.f), maxX: Math.max(b.maxX, p.x + p.sub.maxX * p.f), maxY: Math.max(b.maxY, p.y + p.sub.maxY * p.f) });

/** The next (or the previous) card, in the order the map is read: a card, then its branch, then its sisters. */
export function nextCard(map: Pick<WalkMap, "mother" | "kids">, roots: readonly string[], at: string, by: 1 | -1): string | null {
	const sisters = (id: string) => {
		const m = map.mother(id);
		return m ? map.kids(m) : roots;
	};
	if (by > 0) {
		const kid = map.kids(at)[0];
		if (kid) return kid;
		for (let id: string | null = at; id; id = map.mother(id)) {
			const list = sisters(id);
			const next = list[list.indexOf(id) + 1];
			if (next) return next;
		}
		return null;
	}
	const list = sisters(at);
	let id = list[list.indexOf(at) - 1];
	if (!id) return map.mother(at);
	for (let guard = 0; guard < 1e5; guard++) {
		const kids: readonly string[] = map.kids(id);
		if (!kids.length) break;
		id = kids[kids.length - 1]!;
	}
	return id;
}

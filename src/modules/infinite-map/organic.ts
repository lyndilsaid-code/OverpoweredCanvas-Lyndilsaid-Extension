/**
 * The organic layout (pure, unit-tested): a radial map with no empty rings.
 *
 * Branches leave their card in every direction, on curved connectors, and each one slides toward
 * it until its real outline (its cards and connectors, not the box round them) touches what is
 * there, so cards go into the hollows between the other branches. From the last cards up: a branch
 * is one stiff figure in its mother's layout. Every branch is worked out for the four ways it can
 * grow; its mother takes the way, the angle and the distance that keep her own figure smallest.
 * A strip behind each card stays free: the connector to its mother comes in there.
 */
import { childEnd, clampScale, crossGap, layoutTree, mainGap, type Box, type MapDir, type MapItem, type Placed } from "./layout";
import { wireMap } from "./wires";
import type { IMAP_SECTORS } from "../../data/schema";

type Rect = Box;
type Pt = [number, number];

interface Spot {
	id: string;
	/** Its card's top-left corner, in its mother's units. */
	x: number;
	y: number;
	dir: MapDir;
	path: Pt[];
	/** The branch under it, as it stands here. */
	shape: Branch;
}

/** A card with all that is under it, in its own units. */
interface Branch {
	spots: Spot[];
	/** Every card and connector piece; `card` first. */
	exact: Rect[];
	/** The same outline in few rectangles. */
	coarse: Rect[];
	sub: Box;
	/** How much smaller its children are drawn: the branch is a sector, opened by zooming in. */
	by: number;
	/** The mirror image of `of`, left to right, top to bottom or both: `spots` are then still those of `of`. */
	mirror?: { of: Branch; x: boolean; y: boolean };
	/** Laid out by another layout: its cards as that one placed them. */
	stiff?: Map<string, Placed>;
}

const ANGLE: Record<MapDir, number> = { right: 0, down: Math.PI / 2, left: Math.PI, up: -Math.PI / 2 };
const DIRS: readonly MapDir[] = ["right", "down", "left", "up"];
/** How far from its own way a card's children may leave it. */
const SPREAD = (115 / 180) * Math.PI;
/** Angles tried for each branch (more when a card has many). */
const TURNS = 16;
/** Room round a connector. */
const WIRE = 9;
/** Pieces of a curved connector. */
const PIECES = 12;
/** A map with more cards than this is laid out with fewer tries, so that it opens as fast. */
const HUGE = 180;
/** With more children than this they stand along a trunk. */
const MANY = 20;
/** Outlines with more rectangles than this are simplified. */
const FEW = 24;
const KEPT = 12000;

const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const nearest = (a: number): MapDir[] => [...DIRS].sort((p, q) => Math.abs(wrap(a - ANGLE[p])) - Math.abs(wrap(a - ANGLE[q])));

/** Branches worked out before, by what they are made of: a change only redoes those it is in. */
const cache = new Map<string, Branch>();

export interface OrganicResult {
	/** Every card under `id`. */
	placed: Map<string, Placed>;
	kids: string[];
	sub: Box;
}

/** A sector takes no more room than this many of its card, by how strongly sectors shrink (0: never). */
export type Sectors = (typeof IMAP_SECTORS)[number];
export const SECTORS: Readonly<Record<Sectors, number>> = { off: 0, light: 6, medium: 3.6, strong: 2.2 };
/** A sector's cards are never smaller than this against their mother: the next zoom still reaches them. */
const LEAST = 0.12;

/**
 * Lays out what is under `id`; `grows`: the way it grows from its mother (null: a first card, all round).
 * `sectors`: what is under a card that would take too much room is drawn smaller round it, all together
 * (sizes set by hand stay as they are).
 */
export function layoutOrganic(items: ReadonlyMap<string, MapItem>, id: string, grows: MapDir | null, sectors: Sectors = "off"): OrganicResult {
	const most = SECTORS[sectors];
	let quick = false;
	const kidsOf = new Map<string, string[]>();
	const sigs = new Map<string, string>();
	const order: string[] = [];
	const seen = new Set<string>([id]);
	const stack = [id];
	while (stack.length) {
		const at = stack.pop()!;
		order.push(at);
		const kids = items.get(at)!.kids.filter((k) => items.has(k) && !seen.has(k));
		for (const k of kids) seen.add(k);
		kidsOf.set(at, kids);
		stack.push(...kids);
	}
	quick = order.length > HUGE;
	for (const at of order.slice().reverse()) {
		const it = items.get(at)!;
		const mine = it.style === "organic" || !it.kids.length ? "" : `${it.style ?? "-"}:${it.dir}`;
		sigs.set(at, hash(`${at}|${it.w}|${it.h}|${it.f}|${it.fixed ? it.dir : ""}|${it.sized ? 1 : 0}|${mine}|${mine ? inner(at) : ""}|${kidsOf.get(at)!.map((k) => sigs.get(k)).join()}`));
	}
	/** Under another layout every card's own way counts. */
	function inner(at: string): string {
		return kidsOf.get(at)!.map((k) => `${items.get(k)!.dir}${JSON.stringify(items.get(k)!.hang ?? "")}`).join();
	}
	/** Branches with something placed by hand or by another layout: their mirror image would move it. */
	const uneven = new Set<string>();
	for (const at of order.slice().reverse()) {
		const kids = kidsOf.get(at)!;
		if ((kids.length && items.get(at)!.style !== "organic") || kids.some((k) => uneven.has(k) || items.get(k)!.fixed)) uneven.add(at);
	}
	const local = new Map<string, Branch>();
	const branch = (at: string, way: MapDir | null): Branch => {
		const it = items.get(at)!;
		const kids = kidsOf.get(at)!;
		const stiff = kids.length > 0 && it.style !== "organic" && at !== id;
		const key = `${sigs.get(at)}|${kids.length && !stiff ? (way ?? "round") : ""}|${most}${quick ? "q" : ""}`;
		const known = local.get(key) ?? cache.get(key);
		if (known) return known;
		if ((way === "left" || way === "up") && !uneven.has(at)) {
			const made = mirrored(branch(at, way === "left" ? "right" : "down"), it, way === "left");
			local.set(key, made);
			cache.set(key, made);
			return made;
		}
		const lay = (by: number) => arrange(it, kids, way, branch, items, by, quick);
		let made: Branch;
		if (stiff) made = stiffBranch(at);
		else if (!most || !kids.length || (at === id && !grows)) made = lay(1);
		else if (way === "down" && !uneven.has(at)) made = lay(branch(at, "right").by);
		else {
			// The first card's own children keep their size; from there on, a branch too big for its card shrinks.
			made = lay(1);
			const side = Math.sqrt((made.sub.maxX - made.sub.minX) * (made.sub.maxY - made.sub.minY));
			const by = Math.max(LEAST, (most * Math.sqrt(it.w * it.h)) / side);
			if (by < 0.95) made = lay(by);
		}
		local.set(key, made);
		if (cache.size > KEPT) cache.clear();
		cache.set(key, made);
		return made;
	};
	const stiffBranch = (at: string): Branch => {
		const placed = layoutTree(items, [at], sectors);
		const root = placed.get(at)!;
		const m = wireMap(placed);
		const moved = (r: Rect): Rect => ({ minX: r.minX - root.x, minY: r.minY - root.y, maxX: r.maxX - root.x, maxY: r.maxY - root.y });
		const exact: Rect[] = [{ minX: 0, minY: 0, maxX: root.w, maxY: root.h }];
		for (const [c, r] of m.cards) if (c !== at) exact.push(moved({ minX: r.x, minY: r.y, maxX: r.x + r.w, maxY: r.y + r.h }));
		for (const segs of m.wires.values()) for (const s of segs) exact.push(moved(rectOf([s[0], s[1]], [s[2], s[3]])));
		return { spots: [], exact, coarse: simplify(exact), sub: root.sub, by: 1, stiff: placed };
	};
	const top = branch(id, grows);
	const out = new Map<string, Placed>();
	const put = (from: string, shown: Branch, mx: boolean, my: boolean) => {
		const b = shown.mirror?.of ?? shown;
		const fx = mx !== !!shown.mirror?.x;
		const fy = my !== !!shown.mirror?.y;
		const mum = items.get(from)!;
		for (const s of b.spots) {
			const it = items.get(s.id)!;
			const own = s.shape;
			const f = sizeOf(it, b.by);
			const x = fx ? mum.w - s.x - it.w * f : s.x;
			const y = fy ? mum.h - s.y - it.h * f : s.y;
			const path = s.path.map(([a, c]) => [fx ? mum.w - a : a, fy ? mum.h - c : c] as Pt);
			const place = { parent: from, x, y, f, dir: turned(s.dir, fx, fy), path, smooth: true };
			if (own.stiff) {
				for (const [k, p] of own.stiff) out.set(k, p.parent === "" ? { ...p, ...place } : p);
				continue;
			}
			out.set(s.id, { ...place, sub: flip(own.sub, it, fx, fy), w: it.w, h: it.h, kids: kidsOf.get(s.id)! });
			put(s.id, own, fx, fy);
		}
	};
	put(id, top, false, false);
	return { placed: out, kids: kidsOf.get(id)!, sub: { ...top.sub } };
}

const flip = (r: Rect, it: MapItem, x: boolean, y: boolean): Rect => ({
	minX: x ? it.w - r.maxX : r.minX,
	minY: y ? it.h - r.maxY : r.minY,
	maxX: x ? it.w - r.minX : r.maxX,
	maxY: y ? it.h - r.minY : r.maxY,
});
const turned = (d: MapDir, x: boolean, y: boolean): MapDir => (d === "left" || d === "right" ? (x === (d === "left") ? "right" : "left") : y === (d === "up") ? "down" : "up");

/** The same branch growing the other way: half the work, and its cards keep their order from top to bottom (or left to right). */
function mirrored(b: Branch, it: MapItem, x: boolean): Branch {
	const other = (r: Rect) => flip(r, it, x, !x);
	return { spots: b.spots, exact: b.exact.map(other), coarse: b.coarse.map(other), sub: other(b.sub), by: b.by, mirror: { of: b, x, y: !x } };
}

/** A card's size against its mother in a sector drawn `by` smaller. */
const sizeOf = (it: MapItem, by: number): number => clampScale(it.sized ? it.f : it.f * by);

/** What is placed, one entry per branch or connector: far ones are passed over at once. */
interface Block {
	box: Rect;
	parts: Rect[];
}

const union = (rs: readonly Rect[]): Rect => {
	const b = { ...rs[0]! };
	for (const r of rs) {
		if (r.minX < b.minX) b.minX = r.minX;
		if (r.minY < b.minY) b.minY = r.minY;
		if (r.maxX > b.maxX) b.maxX = r.maxX;
		if (r.maxY > b.maxY) b.maxY = r.maxY;
	}
	return b;
};

interface Try {
	spot: Spot;
	shape: Branch;
}

function arrange(it: MapItem, kids: readonly string[], way: MapDir | null, branch: (id: string, way: MapDir) => Branch, items: ReadonlyMap<string, MapItem>, by: number, quick: boolean): Branch {
	const own: Rect = { minX: 0, minY: 0, maxX: it.w, maxY: it.h };
	if (!kids.length) return { spots: [], exact: [own], coarse: [own], sub: { ...own }, by };
	const cx = it.w / 2;
	const cy = it.h / 2;
	const size = new Map(
		kids.map((k) => {
			const s = branch(k, items.get(k)!.fixed ? items.get(k)!.dir : (way ?? "right")).sub;
			const f = sizeOf(items.get(k)!, by);
			return [k, Math.sqrt((s.maxX - s.minX) * (s.maxY - s.minY)) * f + crossGap(f)] as const;
		}),
	);
	const all = kids.reduce((a, k) => a + size.get(k)!, 0);
	const scale = Math.sqrt(kids.reduce((a, k) => a + size.get(k)! ** 2, 0));
	// Clockwise in the outline's order, each with a share of the turn as big as it is.
	const turn = way ? 2 * SPREAD : 2 * Math.PI;
	const ideal = new Map<string, number>();
	let done = 0;
	for (const k of kids) {
		const s = size.get(k)!;
		ideal.set(k, (way ? ANGLE[way] - SPREAD : -Math.PI / 2) + (turn * (done + s / 2)) / all);
		done += s;
	}
	// The strip its own connector comes in by.
	const far = 1e7;
	const half = crossGap(1) * 0.6;
	const strip: Rect | null = !way
		? null
		: way === "right"
			? { minX: -far, minY: cy - half, maxX: 0, maxY: cy + half }
			: way === "left"
				? { minX: it.w, minY: cy - half, maxX: far, maxY: cy + half }
				: way === "down"
					? { minX: cx - half, minY: -far, maxX: cx + half, maxY: 0 }
					: { minX: cx - half, minY: it.h, maxX: cx + half, maxY: far };

	/** Places them in this order, `apart` times farther than needed; the card no connector can reach, when there is one. */
	const run = (list: readonly string[], apart: number): { spots: Spot[]; exact: Rect[]; box: Box } | string => {
		const spots: Spot[] = [];
		const exact: Rect[] = [own];
		const blocks: Block[] = strip ? [{ box: strip, parts: [strip] }] : [];
		/** The same without the connectors: what a new connector must stay away from. */
		const solid: Rect[] = strip ? [strip] : [];
		const links: Pt[][] = [];
		const box: Box = { ...own };
		for (const k of list) {
			const kid = items.get(k)!;
			const f = sizeOf(kid, by);
			const gap = crossGap(f) * apart;
			const leaf = !kid.kids.length;
			let best: Try | null = null;
			// Best first: every angle and way with the least it could cost; the most promising is worked
			// out (the nearest free distances), and the first one a connector reaches is the best there is.
			const consider = (n: number) => {
				const open: { cost: number; at?: number; more: number[]; way: MapDir; a: number; u: Pt; costAt: (t: number) => number; mine: Rect[] }[] = [];
				const add = (e: (typeof open)[number]) => {
					let lo = 0;
					for (let hi = open.length; lo < hi; ) {
						const mid = (lo + hi) >> 1;
						if (open[mid]!.cost > e.cost) lo = mid + 1;
						else hi = mid;
					}
					open.splice(lo, 0, e);
				};
				const hw = (kid.w * f) / 2;
				const hh = (kid.h * f) / 2;
				const near = mainGap(f) * 0.45 * apart;
				const outline = new Map<MapDir, Rect[]>();
				for (let i = 0; i < n; i++) {
					const a = ideal.get(k)! + ((i % 2 ? 1 : -1) * Math.ceil(i / 2) * 2 * Math.PI) / n;
					if (way && Math.abs(wrap(a - ANGLE[way])) > SPREAD) continue;
					if (kid.fixed && Math.abs(wrap(a - ANGLE[kid.dir])) > (50 / 180) * Math.PI) continue;
					const u: Pt = [Math.cos(a), Math.sin(a)];
					const off = Math.abs(wrap(a - ideal.get(k)!)) * scale * 0.05;
					for (const v of kid.fixed ? [kid.dir] : nearest(a).slice(0, 2)) {
						// A single card faces its mother with the side the way meets first.
						if (leaf && !kid.fixed && v !== facing(kid, u)) continue;
						const b = branch(k, v);
						let mine = outline.get(v);
						if (!mine) outline.set(v, (mine = b.coarse.map((r) => ({ minX: r.minX * f - hw, minY: r.minY * f - hh, maxX: r.maxX * f - hw, maxY: r.maxY * f - hh }))));
						const costAt = (t: number) => {
							const x = cx + u[0] * t - hw;
							const y = cy + u[1] * t - hh;
							return (Math.max(box.maxX, x + b.sub.maxX * f) - Math.min(box.minX, x + b.sub.minX * f) + Math.max(box.maxY, y + b.sub.maxY * f) - Math.min(box.minY, y + b.sub.minY * f)) / 2 + t + off;
						};
						add({ cost: costAt(freeAt(mine, [], own, [cx, cy], u, gap, near)[0] ?? 0), more: [], way: v, a, u, costAt, mine });
					}
				}
				while (open.length) {
					const e = open.pop()!;
					const { way: v, u, a } = e;
					if (e.at === undefined) {
						const [t, ...more] = freeAt(e.mine, blocks, own, [cx, cy], u, gap, near);
						if (t !== undefined) add({ ...e, at: t, more, cost: e.costAt(t) });
						continue;
					}
					const b = branch(k, v);
					const x = cx + u[0] * e.at - hw;
					const y = cy + u[1] * e.at - hh;
					const end = childEnd({ x, y, f, w: kid.w, h: kid.h, dir: v } as Placed);
					const card: Rect = { minX: x, minY: y, maxX: x + 2 * hw, maxY: y + 2 * hh };
					const back = f * (v === "right" ? -b.sub.minX : v === "left" ? b.sub.maxX - kid.w : v === "down" ? -b.sub.minY : b.sub.maxY - kid.h);
					const good = (p: Pt[]) => clear(p, solid, own, card, links) && enters(p.map(([q, r]) => [(q - x) / f, (r - y) / f]), b.exact);
					let path = link(own, u, end, v, back).find(good);
					// Something nearer stands in the way: out of another point of the mother, and round it.
					for (let q = 1; !path && q <= 10; q++) {
						const o = a + ((q % 2 ? 1 : -1) * Math.ceil(q / 2) * Math.PI) / 10;
						if (way && Math.abs(wrap(o - ANGLE[way])) > (150 / 180) * Math.PI) continue;
						path = link(own, [Math.cos(o), Math.sin(o)], end, v, back).find(good);
					}
					if (path) {
						best = { spot: { id: k, x, y, dir: v, path, shape: b }, shape: b };
						return;
					}
					const [t, ...more] = e.more;
					if (t !== undefined) add({ ...e, at: t, more, cost: e.costAt(t) });
				}
			};
			consider(Math.max(quick ? 10 : way ? TURNS : 2 * TURNS, Math.min(96, 2 * list.length)));
			// Between two cards already there, a narrow way may still be open.
			if (!best && apart > 1.2) consider(120);
			if (!best) return k;
			const { spot, shape } = best as Try;
			const at = (r: Rect): Rect => ({ minX: spot.x + r.minX * f, minY: spot.y + r.minY * f, maxX: spot.x + r.maxX * f, maxY: spot.y + r.maxY * f });
			spots.push(spot);
			links.push(spot.path);
			const wire = spot.path.slice(1).map((p, i) => rectOf(spot.path[i]!, p));
			const body = shape.coarse.map(at);
			solid.push(...body);
			// Two pieces of the connector in one box: as good, and half the work.
			const half: Rect[] = [];
			for (let i = 0; i < wire.length; i += 2) half.push(wire[i + 1] ? union([wire[i]!, wire[i + 1]!]) : wire[i]!);
			blocks.push({ box: union(body), parts: body }, { box: union(half), parts: half });
			const added = [...shape.exact.map(at), ...wire];
			exact.push(...added);
			for (const r of [at(shape.sub), ...wire]) {
				box.minX = Math.min(box.minX, r.minX);
				box.minY = Math.min(box.minY, r.minY);
				box.maxX = Math.max(box.maxX, r.maxX);
				box.maxY = Math.max(box.maxY, r.maxY);
			}
		}
		return { spots, exact, box };
	};
	// A first card: how large the map can be shown on a screen wider than tall; else the room it takes.
	const bulk = (b: Box) => (way ? (b.maxX - b.minX) * (b.maxY - b.minY) : Math.max(b.maxX - b.minX, 1.4 * (b.maxY - b.minY)));
	// The biggest first, so the small ones fill what is left; or all in order, when that takes less.
	const solve = (from: readonly string[]) => {
		// A card shut in by its sisters goes first at the next try, then all stand farther apart.
		const list = [...from];
		for (let i = 0; i < 6; i++) {
			const r = run(list, 1.3 ** Math.max(0, i - 1));
			if (typeof r !== "string") return r;
			list.unshift(...list.splice(list.indexOf(r), 1));
		}
		return null;
	};
	const big = [...kids].sort((a, b) => size.get(b)! - size.get(a)!);
	let best = kids.length > (quick ? 6 : MANY) ? null : solve(big);
	// Other orders may take less room; the first card, what the eye meets first, is worth a few more tries.
	const others: (readonly string[])[] = kids.length < 2 || kids.length > MANY || quick ? [] : !way ? [kids, [...big].reverse(), [...kids].reverse(), ...big.slice(1, 3).map((k) => [k, ...big.filter((o) => o !== k)])] : kids.length <= 5 ? [kids] : [];
	for (const o of others) {
		const r = solve(o);
		if (r && (!best || bulk(r.box) < bulk(best.box))) best = r;
	}
	best ??= comb(it, kids, way, branch, items, by);
	return { spots: best.spots, exact: best.exact, coarse: simplify(best.exact), sub: best.box, by };
}

/**
 * Very many children (or a knot no curve gets into): a trunk with twigs, cards on both sides of each
 * twig. Always free of crossings: every connector runs in the trunk and in a twig, where no card is.
 */
function comb(it: MapItem, kids: readonly string[], way: MapDir | null, branch: (id: string, way: MapDir) => Branch, items: ReadonlyMap<string, MapItem>, by: number): { spots: Spot[]; exact: Rect[]; box: Box } {
	const own: Rect = { minX: 0, minY: 0, maxX: it.w, maxY: it.h };
	const made = (list: readonly string[], side: "right" | "left" | "down" | "up", twigs: number): { spots: Spot[]; exact: Rect[]; box: Box } => {
		const across = side === "right" || side === "left";
		const sx = side === "left" ? -1 : 1;
		const sy = side === "up" ? -1 : 1;
		const fs = list.map((k) => sizeOf(items.get(k)!, by));
		const gap = crossGap(Math.max(...fs));
		const near = mainGap(Math.max(...fs)) * 0.45;
		const spots: Spot[] = [];
		const exact: Rect[] = [];
		const per = Math.ceil(list.length / twigs);
		// Out from the mother: `at` along the trunk; right and down as they are, the other two mirrored.
		let at = across ? it.w + near : 0;
		const trunk = across ? it.h / 2 : it.h + near;
		for (let c = 0; c < twigs; c++) {
			const mine = list.slice(c * per, (c + 1) * per).map((k, i) => ({ k, f: fs[c * per + i]! }));
			if (!mine.length) break;
			/** Above and below the trunk (only below when it runs under the mother), left and right of the twig. */
			const stacks = (across ? [-1, 1] : [1]).flatMap((v) => (["left", "right"] as const).map((h) => ({ v, h, to: gap, wide: 0, cards: [] as { k: string; f: number; b: Branch; y: number }[] })));
			for (const { k, f } of mine) {
				const st = stacks.reduce((a, b) => (b.to < a.to - 1 ? b : a));
				const b = branch(k, (st.h === "left") === (sx > 0) ? "left" : "right");
				const high = (b.sub.maxY - b.sub.minY) * f;
				// The box from the trunk outward; the card's corner in it.
				const up = st.v * sy < 0;
				st.cards.push({ k, f, b, y: up ? -(st.to + high) - b.sub.minY * f : st.to - b.sub.minY * f });
				st.to += high + gap;
				st.wide = Math.max(st.wide, (b.sub.maxX - b.sub.minX) * f);
			}
			const wide = (h: "left" | "right") => Math.max(0, ...stacks.filter((s) => s.h === h).map((s) => s.wide));
			const twig = at + wide("left") + gap / 2;
			at = twig + wide("right") + gap * 1.5;
			const X = side === "left" ? it.w - twig : twig;
			const Y = side === "up" ? it.h - trunk : trunk;
			for (const st of stacks)
				for (const { k, f, b, y } of st.cards) {
					const kid = items.get(k)!;
					const right = (st.h === "right") === (sx > 0);
					const x = right ? X + gap / 2 - b.sub.minX * f : X - gap / 2 - b.sub.maxX * f;
					const end: Pt = [right ? x : x + kid.w * f, Y + y + (kid.h * f) / 2];
					const path = rounded(across ? [[side === "left" ? 0 : it.w, Y], [X, Y], [X, end[1]], end] : [[it.w / 2, side === "up" ? 0 : it.h], [it.w / 2, Y], [X, Y], [X, end[1]], end], gap / 3);
					spots.push({ id: k, x, y: Y + y, dir: right ? "right" : "left", path, shape: b });
				}
		}
		if (!across) {
			// The twigs spread evenly to both sides of the mother.
			const move = it.w / 2 - (at - gap) / 2;
			for (const s of spots) {
				s.x += move;
				const first = s.path[0]!;
				const Y = side === "up" ? it.h - trunk : trunk;
				const end = s.path[s.path.length - 1]!;
				const X = s.dir === "right" ? s.x + s.shape.sub.minX * sizeOf(items.get(s.id)!, by) - gap / 2 : s.x + s.shape.sub.maxX * sizeOf(items.get(s.id)!, by) + gap / 2;
				s.path = rounded([first, [first[0], Y], [X, Y], [X, end[1]], [end[0] + move, end[1]]], gap / 3);
			}
		}
		for (const s of spots) {
			const f = sizeOf(items.get(s.id)!, by);
			for (const q of s.shape.exact) exact.push({ minX: s.x + q.minX * f, minY: s.y + q.minY * f, maxX: s.x + q.maxX * f, maxY: s.y + q.maxY * f });
			for (let i = 1; i < s.path.length; i++) exact.push(rectOf(s.path[i - 1]!, s.path[i]!));
		}
		return { spots, exact, box: union([own, ...exact]) };
	};
	let best: ReturnType<typeof made> | null = null;
	for (let twigs = 1; twigs <= Math.min(12, kids.length); twigs++) {
		let next: ReturnType<typeof made>;
		if (way) next = made(kids, way, twigs);
		else {
			// A first card: half to the right, half to the left.
			const half = Math.ceil(kids.length / 2);
			const [a, b] = [made(kids.slice(0, half), "right", twigs), kids.length > 1 ? made(kids.slice(half), "left", twigs) : null];
			next = { spots: [...a.spots, ...(b?.spots ?? [])], exact: [...a.exact, ...(b?.exact ?? [])], box: b ? union([a.box, b.box]) : a.box };
		}
		const half = (q: Box) => q.maxX - q.minX + q.maxY - q.minY;
		if (!best || half(next.box) < half(best.box)) best = next;
	}
	return { ...best!, exact: [own, ...best!.exact] };
}

/** A path of straight pieces with a point just before and after each corner, so that only the corner is drawn round. */
function rounded(path: Pt[], by: number): Pt[] {
	const out: Pt[] = [path[0]!];
	for (let i = 1; i < path.length - 1; i++) {
		const [a, b, c] = [path[i - 1]!, path[i]!, path[i + 1]!];
		const toward = (q: Pt): Pt => {
			const d = Math.hypot(q[0] - b[0], q[1] - b[1]);
			const t = d ? Math.min(by, d / 2) / d : 0;
			return [b[0] + (q[0] - b[0]) * t, b[1] + (q[1] - b[1]) * t];
		};
		out.push(toward(a), b, toward(c));
	}
	out.push(path[path.length - 1]!);
	return out;
}

/** The way a single card is entered: through the side that faces its mother, along `u`. */
function facing(it: MapItem, u: Pt): MapDir {
	return Math.abs(u[0]) * it.h > Math.abs(u[1]) * it.w ? (u[0] > 0 ? "right" : "left") : u[1] > 0 ? "down" : "up";
}

/** Where the ray from the middle of `r` along `u` leaves it. */
function exitOf(r: Rect, u: Pt): Pt {
	const cx = (r.minX + r.maxX) / 2;
	const cy = (r.minY + r.maxY) / 2;
	const t = Math.min(u[0] ? (r.maxX - r.minX) / 2 / Math.abs(u[0]) : Infinity, u[1] ? (r.maxY - r.minY) / 2 / Math.abs(u[1]) : Infinity);
	return [cx + u[0] * t, cy + u[1] * t];
}

/** The connector to a card, the ways to draw it, the nicest first. `back`: how far the branch reaches behind its card. */
function link(own: Rect, u: Pt, end: Pt, dir: MapDir, back: number): Pt[][] {
	const from = exitOf(own, u);
	const D: Pt = [Math.cos(ANGLE[dir]), Math.sin(ANGLE[dir])];
	const curve = (c: number, to: Pt): Pt[] => {
		const L = Math.hypot(to[0] - from[0], to[1] - from[1]);
		const a: Pt = [from[0] + u[0] * L * c, from[1] + u[1] * L * c];
		const b: Pt = [to[0] - D[0] * L * c, to[1] - D[1] * L * c];
		return Array.from({ length: PIECES + 1 }, (_, i) => {
			const t = i / PIECES;
			const s = 1 - t;
			const w = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t] as const;
			return [w[0] * from[0] + w[1] * a[0] + w[2] * b[0] + w[3] * to[0], w[0] * from[1] + w[1] * a[1] + w[2] * b[1] + w[3] * to[1]] as Pt;
		});
	};
	const out = [curve(0.42, end), curve(0.2, end), [from, end]];
	// Cards of the branch stand beside and behind its first one: round to the free strip first, then along it.
	if (back > 1) {
		const gate: Pt = [end[0] - D[0] * (back + WIRE), end[1] - D[1] * (back + WIRE)];
		out.push([...curve(0.42, gate), end], [...curve(0.2, gate), end]);
	}
	return out;
}

const around = (path: readonly Pt[]): Rect => {
	const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
	for (const [x, y] of path) {
		if (x < b.minX) b.minX = x;
		if (y < b.minY) b.minY = y;
		if (x > b.maxX) b.maxX = x;
		if (y > b.maxY) b.maxY = y;
	}
	return b;
};

function hits(path: readonly Pt[], all: Rect, r: Rect, m: number): boolean {
	if (r.minX - m >= all.maxX || r.maxX + m <= all.minX || r.minY - m >= all.maxY || r.maxY + m <= all.minY) return false;
	for (let i = 1; i < path.length; i++) if (cuts(path[i - 1]!, path[i]!, r, m)) return true;
	return false;
}

/** Whether a connector (in the units of the branch it leads to) reaches its card without touching what is under it. */
function enters(path: Pt[], branch: readonly Rect[]): boolean {
	const all = around(path);
	for (let i = 1; i < branch.length; i++) if (hits(path, all, branch[i]!, 2)) return false;
	return true;
}

/** Whether a connector runs clear of what is placed, and of its sisters' connectors. */
function clear(path: Pt[], blocks: readonly Rect[], own: Rect, card: Rect, links: readonly Pt[][]): boolean {
	const all = around(path);
	// Its sisters' connectors start close to it: those may be near, never crossed.
	for (const r of blocks) if (hits(path, all, r, WIRE)) return false;
	// Away from its mother, not back over her; it ends on its card's side, not through the card.
	for (let i = 1; i < path.length; i++) if (cuts(path[i - 1]!, path[i]!, own, -1)) return false;
	for (let i = 1; i < path.length - 1; i++) if (cuts(path[i - 1]!, path[i]!, card, -1)) return false;
	for (const l of links) for (let i = 1; i < l.length; i++) for (let j = 1; j < path.length; j++) if (crosses(l[i - 1]!, l[i]!, path[j - 1]!, path[j]!)) return false;
	return true;
}

const rectOf = (a: Pt, b: Pt): Rect => ({ minX: Math.min(a[0], b[0]), minY: Math.min(a[1], b[1]), maxX: Math.max(a[0], b[0]), maxY: Math.max(a[1], b[1]) });

function crosses(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
	const s = (p: Pt, q: Pt, r: Pt) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
	return s(a, b, c) * s(a, b, d) < 0 && s(c, d, a) * s(c, d, b) < 0;
}

/** Does the piece a–b go into `r`, made `m` bigger all round? */
function cuts(a: Pt, b: Pt, r: Rect, m: number): boolean {
	let t0 = 0;
	let t1 = 1;
	for (const i of [0, 1] as const) {
		const lo = (i ? r.minY : r.minX) - m;
		const hi = (i ? r.maxY : r.maxX) + m;
		const d = b[i] - a[i];
		if (Math.abs(d) < 1e-9) {
			if (a[i] <= lo || a[i] >= hi) return false;
			continue;
		}
		const p = (lo - a[i]) / d;
		const q = (hi - a[i]) / d;
		t0 = Math.max(t0, Math.min(p, q));
		t1 = Math.min(t1, Math.max(p, q));
		if (t0 >= t1) return false;
	}
	return true;
}

/** The nearest distances along `u` from `c` where `mine` (round its card's middle) is `gap` clear of all: also in a hollow. */
function freeAt(mine: readonly Rect[], blocks: readonly Block[], own: Rect, c: Pt, u: Pt, gap: number, near: number): number[] {
	const taken: Pt[] = [];
	// The same for every pair, so worked out once (this is the hot part of the layout).
	const [ux, uy] = u;
	const [cx, cy] = c;
	const ix = 1 / (Math.abs(ux) < 1e-9 ? 1e-9 : ux);
	const iy = 1 / (Math.abs(uy) < 1e-9 ? 1e-9 : uy);
	const meets = (r: Rect, o: Rect, g: number, keep: boolean): boolean => {
		const a = (o.minX - r.maxX - g - cx) * ix;
		const b = (o.maxX - r.minX + g - cx) * ix;
		const d = (o.minY - r.maxY - g - cy) * iy;
		const e = (o.maxY - r.minY + g - cy) * iy;
		const t0 = Math.max(0, a < b ? a : b, d < e ? d : e);
		const t1 = Math.min(a < b ? b : a, d < e ? e : d);
		if (t0 >= t1 || t1 <= least) return false;
		if (keep) taken.push([t0, t1]);
		return true;
	};
	// Clear of its mother first: nothing nearer counts.
	let least = 0;
	for (const r of mine) meets(r, own, near, true);
	for (const [a, b] of taken.sort((p, q) => p[0] - q[0])) if (a <= least) least = Math.max(least, b);
	const whole = union(mine);
	for (const b of blocks) {
		if (!meets(whole, b.box, gap, false)) continue;
		for (const o of b.parts) if (meets(whole, o, gap, false)) for (const r of mine) meets(r, o, gap, true);
	}
	taken.sort((a, b) => a[0] - b[0]);
	const out: number[] = [];
	let t = least;
	for (const [a, b] of taken) {
		if (a > t + 1e-6 && t > 0) {
			out.push(t);
			if (out.length === 4) return out;
		}
		t = Math.max(t, b);
	}
	if (Number.isFinite(t)) out.push(t);
	return out;
}

/** The same outline in few rectangles: rows of a fine grid, equal rows joined. */
function simplify(rects: Rect[]): Rect[] {
	if (rects.length <= FEW) return rects;
	const b = rects.reduce<Rect>((a, r) => ({ minX: Math.min(a.minX, r.minX), minY: Math.min(a.minY, r.minY), maxX: Math.max(a.maxX, r.maxX), maxY: Math.max(a.maxY, r.maxY) }), { ...rects[0]! });
	const cell = Math.max(b.maxX - b.minX, b.maxY - b.minY) / 24;
	const nx = Math.max(1, Math.ceil((b.maxX - b.minX) / cell));
	const ny = Math.max(1, Math.ceil((b.maxY - b.minY) / cell));
	const on = new Uint8Array(nx * ny);
	for (const r of rects) {
		const x1 = Math.min(nx - 1, Math.floor((r.maxX - b.minX) / cell));
		const y1 = Math.min(ny - 1, Math.floor((r.maxY - b.minY) / cell));
		for (let y = Math.max(0, Math.floor((r.minY - b.minY) / cell)); y <= y1; y++) for (let x = Math.max(0, Math.floor((r.minX - b.minX) / cell)); x <= x1; x++) on[y * nx + x] = 1;
	}
	const out: Rect[] = [];
	let open = new Map<string, Rect>();
	for (let y = 0; y < ny; y++) {
		const now = new Map<string, Rect>();
		for (let x = 0; x < nx; x++) {
			if (!on[y * nx + x]) continue;
			const from = x;
			while (x + 1 < nx && on[y * nx + x + 1]) x++;
			const k = `${from}:${x}`;
			const r = open.get(k) ?? { minX: b.minX + from * cell, minY: b.minY + y * cell, maxX: Math.min(b.maxX, b.minX + (x + 1) * cell), maxY: 0 };
			r.maxY = Math.min(b.maxY, b.minY + (y + 1) * cell);
			if (!open.has(k)) out.push(r);
			now.set(k, r);
		}
		open = now;
	}
	return out;
}

/** A short hash of a text (two rounds of FNV-1a). */
function hash(text: string): string {
	let a = 0x811c9dc5;
	let b = 0x1000193;
	for (let i = 0; i < text.length; i++) {
		const c = text.charCodeAt(i);
		a = Math.imul(a ^ c, 0x01000193);
		b = Math.imul(b ^ c, 0x5bd1e995);
	}
	return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

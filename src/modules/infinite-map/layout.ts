/**
 * The infinite mind map's layout (pure, unit-tested).
 *
 * Every card lives in its own coordinate system: its box is (0, 0)–(w, h) in its own units (its
 * size on the board). A child is placed in its parent's units: at (x, y), drawn `f` times as big as
 * a card of the parent's level (f = the branch size the user picked, 1 = the same size). Nothing
 * is ever stored or computed in one global system: a card deep down a branch of 25% steps has a
 * size of 0.25^n of the root, which a global system cannot hold precisely. Positions are only
 * combined relative to a card near the camera (see relative()), so precision never runs out.
 *
 * Children grow from their parent in a direction of their own (right, left, up, down): a branch
 * moved "up" grows above its parent while its siblings grow to the right.
 */

export type MapDir = "right" | "left" | "up" | "down";

export interface MapItem {
	id: string;
	/** Size of the card in its own units (its size on the board). */
	w: number;
	h: number;
	/** Size relative to its parent's level (1 = same size, 0.5 = half). */
	f: number;
	/** Where it grows from its parent. */
	dir: MapDir;
	/** Children, in outline order. */
	kids: string[];
}

export interface Box {
	minX: number;
	minY: number;
	maxX: number;
	maxY: number;
}

export interface Placed {
	/** The parent ("" for a root: the map's own frame). */
	parent: string;
	/** Top-left of the card in its parent's units. */
	x: number;
	y: number;
	/** Size relative to the parent's units. */
	f: number;
	/** The card with its whole branch, in its own units. */
	sub: Box;
	w: number;
	h: number;
	dir: MapDir;
	kids: string[];
}

/** The map's own frame: roots are placed in it. */
export const WORLD = "";

/** Room between a parent and its children (parent units), for a child of size f. */
export const mainGap = (f: number): number => 90 * Math.sqrt(f);
/** Room between two siblings (parent units). */
export const crossGap = (f: number): number => 26 * Math.sqrt(f);
/** Room between two roots (map units). */
const ROOT_GAP = 160;

const horizontal = (d: MapDir) => d === "right" || d === "left";

/**
 * Lays the map out: every card's place in its parent's units and the box of its branch. Roots are
 * stacked top to bottom in the map's frame. Cycles and unknown ids are skipped.
 */
export function layoutTree(items: ReadonlyMap<string, MapItem>, roots: readonly string[]): Map<string, Placed> {
	const out = new Map<string, Placed>();
	const busy = new Set<string>();

	const place = (id: string, parent: string): Placed | null => {
		const it = items.get(id);
		if (!it || busy.has(id) || out.has(id)) return null;
		busy.add(id);
		const f = parent === WORLD ? 1 : clampScale(it.f);
		const sub: Box = { minX: 0, minY: 0, maxX: it.w, maxY: it.h };
		const placedKids: string[] = [];
		const groups: Record<MapDir, { id: string; p: Placed }[]> = { right: [], left: [], up: [], down: [] };
		for (const kid of it.kids) {
			const p = place(kid, id);
			if (!p) continue;
			placedKids.push(kid);
			groups[p.dir].push({ id: kid, p });
		}
		for (const dir of ["up", "left", "right", "down"] as MapDir[]) {
			// The outline goes round clockwise: above left to right, right top to bottom, below right
			// to left, left bottom to top. Below and left are laid out from the other end.
			const list = dir === "down" || dir === "left" ? groups[dir].slice().reverse() : groups[dir];
			if (!list.length) continue;
			const along = horizontal(dir);
			// Extent of each child's branch across the direction, in this card's units.
			const sizes = list.map(({ p }) => (along ? (p.sub.maxY - p.sub.minY) * p.f : (p.sub.maxX - p.sub.minX) * p.f));
			let total = 0;
			list.forEach(({ p }, i) => {
				total += sizes[i]!;
				if (i) total += crossGap(Math.max(p.f, list[i - 1]!.p.f));
			});
			let cursor = along ? it.h / 2 - total / 2 : it.w / 2 - total / 2;
			list.forEach(({ p }, i) => {
				if (i) cursor += crossGap(Math.max(p.f, list[i - 1]!.p.f));
				const g = mainGap(p.f);
				if (dir === "right") {
					p.x = it.w + g - p.sub.minX * p.f;
					p.y = cursor - p.sub.minY * p.f;
				} else if (dir === "left") {
					p.x = -g - p.sub.maxX * p.f;
					p.y = cursor - p.sub.minY * p.f;
				} else if (dir === "down") {
					p.x = cursor - p.sub.minX * p.f;
					p.y = it.h + g - p.sub.minY * p.f;
				} else {
					p.x = cursor - p.sub.minX * p.f;
					p.y = -g - p.sub.maxY * p.f;
				}
				cursor += sizes[i]!;
				sub.minX = Math.min(sub.minX, p.x + p.sub.minX * p.f);
				sub.minY = Math.min(sub.minY, p.y + p.sub.minY * p.f);
				sub.maxX = Math.max(sub.maxX, p.x + p.sub.maxX * p.f);
				sub.maxY = Math.max(sub.maxY, p.y + p.sub.maxY * p.f);
			});
		}
		const placed: Placed = { parent, x: 0, y: 0, f, sub, w: it.w, h: it.h, dir: it.dir, kids: placedKids };
		out.set(id, placed);
		busy.delete(id);
		return placed;
	};

	let y = 0;
	for (const root of roots) {
		const p = place(root, WORLD);
		if (!p) continue;
		p.x = -p.sub.minX;
		p.y = y - p.sub.minY;
		y += p.sub.maxY - p.sub.minY + ROOT_GAP;
	}
	return out;
}

/** Branch sizes are kept between 1/1000 and 4 of the level above. */
export function clampScale(f: number): number {
	return Number.isFinite(f) && f > 0 ? Math.min(4, Math.max(0.001, f)) : 1;
}

/** A card's units → the anchor's units: p ↦ s·p + (tx, ty). */
export interface Rel {
	s: number;
	tx: number;
	ty: number;
}

/**
 * Walks the map outward from `anchor`, giving each card visited its transform into the anchor's
 * units (built step by step from neighbor to neighbor, so it stays precise however deep the map
 * goes). `descend(id, rel)` says whether to visit a card's children (culling: false when its
 * branch is off screen or too small to see); ancestors are always visited. Returns the
 * transforms of the cards visited.
 */
export function relative(placed: ReadonlyMap<string, Placed>, anchor: string, descend: (id: string, rel: Rel) => boolean, visit?: (id: string, rel: Rel) => void): Map<string, Rel> {
	const out = new Map<string, Rel>();
	const down = (id: string, rel: Rel, skip: string | null) => {
		const p = placed.get(id);
		if (!p) return;
		for (const kid of p.kids) {
			if (kid === skip) continue;
			const k = placed.get(kid);
			if (!k) continue;
			const r: Rel = { s: rel.s * k.f, tx: rel.tx + rel.s * k.x, ty: rel.ty + rel.s * k.y };
			out.set(kid, r);
			visit?.(kid, r);
			if (descend(kid, r)) down(kid, r, null);
		}
	};
	const start = placed.get(anchor);
	if (!start) return out;
	const self: Rel = { s: 1, tx: 0, ty: 0 };
	out.set(anchor, self);
	visit?.(anchor, self);
	if (descend(anchor, self)) down(anchor, self, null);
	// Up the chain: each parent from the child below it, then its other branches.
	let child = anchor;
	let rel = self;
	let p = start;
	while (p.parent !== WORLD) {
		const parent = placed.get(p.parent);
		if (!parent) break;
		// child = (x, y) + f·q in the parent's units  ⇒  parent point q ↦ child point (q - (x, y)) / f.
		const s = rel.s / p.f;
		const r: Rel = { s, tx: rel.tx - s * p.x, ty: rel.ty - s * p.y };
		out.set(p.parent, r);
		visit?.(p.parent, r);
		down(p.parent, r, child);
		child = p.parent;
		rel = r;
		p = parent;
	}
	// The other roots, in the map's frame (the root reached above is at (x, y) there, size 1).
	const world: Rel = { s: rel.s, tx: rel.tx - rel.s * p.x, ty: rel.ty - rel.s * p.y };
	for (const [id, q] of placed) {
		if (q.parent !== WORLD || id === child) continue;
		const r: Rel = { s: world.s, tx: world.tx + world.s * q.x, ty: world.ty + world.s * q.y };
		out.set(id, r);
		visit?.(id, r);
		if (descend(id, r)) down(id, r, null);
	}
	return out;
}

/** The transform of card `id` into the anchor's units (null when it is not in the map). */
export function relOf(placed: ReadonlyMap<string, Placed>, anchor: string, id: string): Rel | null {
	return relative(placed, anchor, () => true).get(id) ?? null;
}

/** The cards on the way from a root down to `id` (the root first). */
export function pathOf(placed: ReadonlyMap<string, Placed>, id: string): string[] {
	const out: string[] = [];
	let cur: string | undefined = id;
	const seen = new Set<string>();
	while (cur && cur !== WORLD && !seen.has(cur)) {
		seen.add(cur);
		out.unshift(cur);
		cur = placed.get(cur)?.parent;
	}
	return out;
}

/** Size of card `id` relative to the roots' level: the product of the branch sizes on its way. */
export function depthScale(placed: ReadonlyMap<string, Placed>, id: string): number {
	return pathOf(placed, id).reduce((s, c) => s * (placed.get(c)?.parent === WORLD ? 1 : (placed.get(c)?.f ?? 1)), 1);
}

const DIR_RANK: Record<MapDir, number> = { up: 0, right: 1, down: 2, left: 3 };

/**
 * Where a card growing toward `dir` goes in its parent's outline, so the outline follows the map
 * clockwise (above, then right, below, left): after the last sibling whose direction comes no
 * later, or first (null) when there is none.
 */
export function afterForDir(siblings: readonly { id: string; dir: MapDir }[], dir: MapDir): string | null {
	let after: string | null = null;
	for (const s of siblings) if (DIR_RANK[s.dir] <= DIR_RANK[dir]) after = s.id;
	return after;
}

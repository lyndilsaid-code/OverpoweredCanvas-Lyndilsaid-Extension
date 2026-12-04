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
	/** Hangs on the connector to a sibling (see OpcNode.mapHang) instead of leaving the parent. */
	hang?: Hang;
}

/** A branch on a piece of the connector to sibling `on`: 0 out of the parent, 1 the stem, 2 into `on`. */
export interface Hang {
	on: string;
	piece: 0 | 1 | 2;
	t: number;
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
	/**
	 * A branch hanging on a sibling's connector: the point of that connector its own connector
	 * leaves from (parent units), and where it hangs.
	 */
	from?: { x: number; y: number; hang: Hang };
	/** A usual child: how far along its growth from the parent's side its connector bends (parent units). */
	stem?: number;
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

export const OPPOSITE: Record<MapDir, MapDir> = { right: "left", left: "right", up: "down", down: "up" };
const DIR_VEC: Record<MapDir, { x: number; y: number }> = { right: { x: 1, y: 0 }, left: { x: -1, y: 0 }, down: { x: 0, y: 1 }, up: { x: 0, y: -1 } };
/** Room kept around a branch hanging on a connector (its parent's units, for a branch of size f). */
const HANG_MARGIN = 16;
/** Length of the short connector from a connector to a branch hanging on it. */
export const stubGap = (f: number): number => 50 * Math.sqrt(f);

/**
 * The connector from a parent to a child laid out the usual way, as an elbow, in the parent's
 * units: it leaves the parent at (ax, ay), runs `stem` along the growth `D` (piece 0), across to
 * the child's level (piece 1, the stem) and along again into the child (piece 2).
 */
export function elbowPieces(c: Placed, ax: number, ay: number, stem: number, D: { x: number; y: number }): [number, number, number, number][] {
	const [bx, by] = childEnd(c);
	const m0x = D.x ? ax + D.x * stem : ax;
	const m0y = D.y ? ay + D.y * stem : ay;
	const m1x = D.x ? m0x : bx;
	const m1y = D.x ? by : m0y;
	return [
		[ax, ay, m0x, m0y],
		[m0x, m0y, m1x, m1y],
		[m1x, m1y, bx, by],
	];
}

/** Where a child's connector reaches it (its parent's units). */
export function childEnd(c: Placed): [number, number] {
	const f = c.f;
	if (c.dir === "left") return [c.x + f * c.w, c.y + (f * c.h) / 2];
	if (c.dir === "up") return [c.x + (f * c.w) / 2, c.y + f * c.h];
	if (c.dir === "down") return [c.x + (f * c.w) / 2, c.y];
	return [c.x, c.y + (f * c.h) / 2];
}

/**
 * Places a branch hanging on the connector to its host (the host already placed) and returns its
 * box (parent units). It hangs `stubGap` away from its point of the piece, across the piece, its
 * card's connector end in line with the point. On the pieces along the growth it stays between
 * the parent and the stem (piece 0) or past the stem (piece 2): its point moves along the piece as
 * far as needed.
 */
function hangBox(h: { p: Placed; hang: Hang }, host: Placed, ax: number, ay: number, stem: number, D: { x: number; y: number }): Box {
	const { p, hang } = h;
	const pieces = elbowPieces(host, ax, ay, stem, D);
	const [x1, y1, x2, y2] = pieces[hang.piece]!;
	let qx = x1 + (x2 - x1) * hang.t;
	let qy = y1 + (y2 - y1) * hang.t;
	const f = p.f;
	const gk = stubGap(f);
	const m = HANG_MARGIN * Math.sqrt(f);
	const endX = p.dir === "right" ? 0 : p.dir === "left" ? f * p.w : (f * p.w) / 2;
	const endY = p.dir === "down" ? 0 : p.dir === "up" ? f * p.h : (f * p.h) / 2;
	const put = () => {
		if (p.dir === "up") {
			p.y = qy - gk - p.sub.maxY * f;
			p.x = qx - endX;
		} else if (p.dir === "down") {
			p.y = qy + gk - p.sub.minY * f;
			p.x = qx - endX;
		} else if (p.dir === "right") {
			p.x = qx + gk - p.sub.minX * f;
			p.y = qy - endY;
		} else {
			p.x = qx - gk - p.sub.maxX * f;
			p.y = qy - endY;
		}
	};
	put();
	if (hang.piece === 1) {
		// Beside the stem, off the piece that leaves the parent: on the stem's side of it.
		const aCross = D.x ? y1 : x1;
		const end = D.x ? y2 : x2;
		const bLo = D.x ? p.y + p.sub.minY * f : p.x + p.sub.minX * f;
		const bHi = D.x ? p.y + p.sub.maxY * f : p.x + p.sub.maxX * f;
		let shift = 0;
		if (end >= aCross && bLo < aCross + m) shift = aCross + m - bLo;
		else if (end < aCross && bHi > aCross - m) shift = aCross - m - bHi;
		if (shift) {
			if (D.x) qy += shift;
			else qx += shift;
			put();
		}
	} else {
		// Along the growth, the branch stays inside its stretch of the connector: between the
		// parent and the stem (piece 0), past the stem (piece 2).
		const lo = D.x ? Math.min(x1, x2) : Math.min(y1, y2);
		const hi = D.x ? Math.max(x1, x2) : Math.max(y1, y2);
		const bLo = D.x ? p.x + p.sub.minX * f : p.y + p.sub.minY * f;
		const bHi = D.x ? p.x + p.sub.maxX * f : p.y + p.sub.maxY * f;
		const stem = hang.piece === 0 ? (D.x + D.y > 0 ? hi : lo) : D.x + D.y > 0 ? lo : hi;
		let shift = 0;
		if (hang.piece === 0) {
			// Between the parent's side and the stem.
			const minAt = (D.x + D.y > 0 ? lo : stem) + m;
			const maxAt = (D.x + D.y > 0 ? stem : hi) - m;
			if (bLo < minAt) shift = minAt - bLo;
			else if (bHi > maxAt) shift = maxAt - bHi;
		} else {
			// Past the stem and before the card it leads to.
			const end = D.x + D.y > 0 ? hi : lo;
			if (D.x + D.y > 0) shift = bLo < stem + m ? stem + m - bLo : bHi > end - m ? Math.max(stem + m - bLo, end - m - bHi) : 0;
			else shift = bHi > stem - m ? stem - m - bHi : bLo < end + m ? Math.min(stem - m - bHi, end + m - bLo) : 0;
		}
		if (shift) {
			if (D.x) qx += shift;
			else qy += shift;
			put();
		}
	}
	p.from = { x: qx, y: qy, hang };
	return { minX: p.x + p.sub.minX * f, minY: p.y + p.sub.minY * f, maxX: p.x + p.sub.maxX * f, maxY: p.y + p.sub.maxY * f };
}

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
		const hung: { id: string; p: Placed; hang: Hang }[] = [];
		for (const kid of it.kids) {
			const p = place(kid, id);
			if (!p) continue;
			placedKids.push(kid);
			const hang = items.get(kid)?.hang;
			if (hang && hang.on !== kid && it.kids.includes(hang.on) && !items.get(hang.on)?.hang) hung.push({ id: kid, p, hang });
			else groups[p.dir].push({ id: kid, p });
		}
		// A branch hangs only across its piece (0 and 2 run along the growth, 1 across it) and only
		// on a sibling laid out the usual way; any other is laid out as a usual child.
		const hosts = new Map<string, { id: string; p: Placed; hang: Hang }[]>();
		for (const h of hung) {
			const host = Object.values(groups).flat().find((g) => g.id === h.hang.on);
			const fits = host && (h.hang.piece === 1 ? h.p.dir === OPPOSITE[host.p.dir] : horizontal(h.p.dir) !== horizontal(host.p.dir));
			if (!host || !fits) {
				groups[h.p.dir].push({ id: h.id, p: h.p });
				continue;
			}
			(hosts.get(h.hang.on) ?? hosts.set(h.hang.on, []).get(h.hang.on)!).push(h);
		}
		const grow = (b: Box) => {
			sub.minX = Math.min(sub.minX, b.minX);
			sub.minY = Math.min(sub.minY, b.minY);
			sub.maxX = Math.max(sub.maxX, b.maxX);
			sub.maxY = Math.max(sub.maxY, b.maxY);
		};
		for (const dir of ["up", "left", "right", "down"] as MapDir[]) {
			// The outline goes round clockwise: above left to right, right top to bottom, below right
			// to left, left bottom to top. Below and left are laid out from the other end.
			const list = dir === "down" || dir === "left" ? groups[dir].slice().reverse() : groups[dir];
			if (!list.length) continue;
			const along = horizontal(dir);
			const D = DIR_VEC[dir];
			// Where the connectors leave this card, and the room before the stem: wide enough for
			// the branches hanging there (out of this card, or on the stem's inner side).
			const ax = dir === "right" ? it.w : dir === "left" ? 0 : it.w / 2;
			const ay = dir === "down" ? it.h : dir === "up" ? 0 : it.h / 2;
			let inner = 0;
			for (const { id: host } of list)
				for (const h of hosts.get(host) ?? []) {
					if (h.hang.piece === 2) continue;
					const lenD = (along ? h.p.sub.maxX - h.p.sub.minX : h.p.sub.maxY - h.p.sub.minY) * h.p.f;
					const m = HANG_MARGIN * Math.sqrt(h.p.f);
					inner = Math.max(inner, h.hang.piece === 0 ? lenD + 2 * m : lenD + stubGap(h.p.f) + m);
				}
			// The stem stays at half the usual gap, further when branches hang before it; the child
			// sits as far again past it, further when branches hang on its last piece.
			const stemOf = (p: Placed) => Math.max(mainGap(p.f) / 2, inner);
			const past = (kid: string, p: Placed) => {
				let need = mainGap(p.f) / 2;
				for (const h of hosts.get(kid) ?? []) {
					if (h.hang.piece !== 2) continue;
					const lenD = (along ? h.p.sub.maxX - h.p.sub.minX : h.p.sub.maxY - h.p.sub.minY) * h.p.f;
					need = Math.max(need, lenD + 2 * HANG_MARGIN * Math.sqrt(h.p.f));
				}
				return need;
			};
			const gapOf = (kid: string, p: Placed) => stemOf(p) + past(kid, p);
			// Each child's branch across the direction (its slot), with what hangs on its connector
			// close to it, relative to its own place. Its place along the direction comes first.
			const slots = list.map(({ id: kid, p }) => {
				const g = gapOf(kid, p);
				p.stem = stemOf(p);
				if (dir === "right") p.x = it.w + g - p.sub.minX * p.f;
				else if (dir === "left") p.x = -g - p.sub.maxX * p.f;
				else if (dir === "down") p.y = it.h + g - p.sub.minY * p.f;
				else p.y = -g - p.sub.maxY * p.f;
				if (along) p.y = 0;
				else p.x = 0;
				let lo = along ? p.sub.minY * p.f : p.sub.minX * p.f;
				let hi = along ? p.sub.maxY * p.f : p.sub.maxX * p.f;
				for (const h of hosts.get(kid) ?? []) {
					if (h.hang.piece !== 2) continue;
					const b = hangBox(h, p, ax, ay, p.stem, D);
					lo = Math.min(lo, along ? b.minY : b.minX);
					hi = Math.max(hi, along ? b.maxY : b.maxX);
				}
				return { lo, hi };
			});
			let total = 0;
			list.forEach(({ p }, i) => {
				total += slots[i]!.hi - slots[i]!.lo;
				if (i) total += crossGap(Math.max(p.f, list[i - 1]!.p.f));
			});
			let cursor = along ? it.h / 2 - total / 2 : it.w / 2 - total / 2;
			list.forEach(({ id: kid, p }, i) => {
				if (i) cursor += crossGap(Math.max(p.f, list[i - 1]!.p.f));
				if (along) p.y = cursor - slots[i]!.lo;
				else p.x = cursor - slots[i]!.lo;
				cursor += slots[i]!.hi - slots[i]!.lo;
				grow({ minX: p.x + p.sub.minX * p.f, minY: p.y + p.sub.minY * p.f, maxX: p.x + p.sub.maxX * p.f, maxY: p.y + p.sub.maxY * p.f });
				for (const h of hosts.get(kid) ?? []) grow(hangBox(h, p, ax, ay, p.stem ?? 0, D));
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

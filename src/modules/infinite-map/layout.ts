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

import { IMAP_SHAPES } from "../../data/schema";
import { layoutOrganic, type Sectors } from "./organic";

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
	/** Its children are placed in a special layout (fishbone, timeline…) instead of by direction. */
	style?: MapStyle;
	/** Its direction was picked by hand (the organic layout chooses the others). */
	fixed?: boolean;
	/** Its size was set by hand. */
	sized?: boolean;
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
	/** A child of a special layout: its connector as points from the parent to it (parent units). */
	path?: [number, number][];
	/** `path` follows a curve: drawn round, not in straight pieces. */
	smooth?: boolean;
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
export function layoutTree(items: ReadonlyMap<string, MapItem>, roots: readonly string[], sectors: Sectors = "off"): Map<string, Placed> {
	const out = new Map<string, Placed>();
	const busy = new Set<string>();

	const place = (id: string, parent: string): Placed | null => {
		const it = items.get(id);
		if (!it || busy.has(id) || out.has(id)) return null;
		busy.add(id);
		const f = parent === WORLD ? 1 : clampScale(it.f);
		if (it.style === "organic") {
			const r = layoutOrganic(items, id, parent === WORLD ? null : it.dir, sectors);
			for (const [k, p] of r.placed) if (!out.has(k)) out.set(k, p);
			const placed: Placed = { parent, x: 0, y: 0, f, sub: r.sub, w: it.w, h: it.h, dir: it.dir, kids: r.kids };
			out.set(id, placed);
			busy.delete(id);
			return placed;
		}
		const sub: Box = { minX: 0, minY: 0, maxX: it.w, maxY: it.h };
		const placedKids: string[] = [];
		const groups: Record<MapDir, { id: string; p: Placed }[]> = { right: [], left: [], up: [], down: [] };
		const hung: { id: string; p: Placed; hang: Hang }[] = [];
		const all: Placed[] = [];
		for (const kid of it.kids) {
			const p = place(kid, id);
			if (!p) continue;
			placedKids.push(kid);
			all.push(p);
			const hang = items.get(kid)?.hang;
			if (hang && hang.on !== kid && it.kids.includes(hang.on) && !items.get(hang.on)?.hang) hung.push({ id: kid, p, hang });
			else groups[p.dir].push({ id: kid, p });
		}
		if (it.style) {
			placeSpecial(it.style, it, all, sub, f, (p) => p.kids.map((k) => out.get(k)).filter((x): x is Placed => !!x));
			const placed: Placed = { parent, x: 0, y: 0, f, sub, w: it.w, h: it.h, dir: it.dir, kids: placedKids };
			out.set(id, placed);
			busy.delete(id);
			return placed;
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
		const members: Record<MapDir, { p: Placed; box: Box }[]> = { right: [], left: [], up: [], down: [] };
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
				members[dir].push({ p, box: { minX: p.x + p.sub.minX * p.f, minY: p.y + p.sub.minY * p.f, maxX: p.x + p.sub.maxX * p.f, maxY: p.y + p.sub.maxY * p.f } });
				for (const h of hosts.get(kid) ?? []) members[dir].push({ p: h.p, box: hangBox(h, p, ax, ay, p.stem ?? 0, D) });
			});
		}
		// Branches going different ways can meet at the corners (a tall stack on the right and a wide
		// one above): the one that needs to move less goes further out, along its own way.
		const boxOf = (list: { box: Box }[]): Box | null =>
			list.length ? list.reduce<Box>((b, m) => ({ minX: Math.min(b.minX, m.box.minX), minY: Math.min(b.minY, m.box.minY), maxX: Math.max(b.maxX, m.box.maxX), maxY: Math.max(b.maxY, m.box.maxY) }), { ...list[0]!.box }) : null;
		const shift = (dir: MapDir, dx: number, dy: number) => {
			for (const m of members[dir]) {
				m.p.x += dx;
				m.p.y += dy;
				if (m.p.from) m.p.from = { ...m.p.from, x: m.p.from.x + dx, y: m.p.from.y + dy };
				// The connectors' run across goes out with the branches, past the group they cleared,
				// so it never crosses that group's cards or connectors.
				else if (m.p.stem !== undefined) m.p.stem += Math.abs(horizontal(dir) ? dx : dy);
				m.box = { minX: m.box.minX + dx, minY: m.box.minY + dy, maxX: m.box.maxX + dx, maxY: m.box.maxY + dy };
			}
		};
		/**
		 * A group's cards with the run of its connectors across the growth (the stem), which moves
		 * out with them: a group clear of this never has a connector of the other one under it.
		 */
		const zoneOf = (dir: MapDir): Box | null => {
			const b = boxOf(members[dir]);
			if (!b) return null;
			const ax = dir === "right" ? it.w : dir === "left" ? 0 : it.w / 2;
			const ay = dir === "down" ? it.h : dir === "up" ? 0 : it.h / 2;
			const D = DIR_VEC[dir];
			for (const { p } of members[dir]) {
				if (p.from || p.stem === undefined) continue;
				const [ex, ey] = childEnd(p);
				const sx = D.x ? ax + D.x * p.stem : ax;
				const sy = D.y ? ay + D.y * p.stem : ay;
				b.minX = Math.min(b.minX, sx, D.x ? sx : ex);
				b.maxX = Math.max(b.maxX, sx, D.x ? sx : ex);
				b.minY = Math.min(b.minY, sy, D.y ? sy : ey);
				b.maxY = Math.max(b.maxY, sy, D.y ? sy : ey);
			}
			return b;
		};
		const room = crossGap(1);
		for (let round = 0; round < 3; round++) {
			let moved = false;
			for (const v of ["up", "down"] as MapDir[])
				for (const hz of ["right", "left"] as MapDir[]) {
					const a = zoneOf(v);
					const b = zoneOf(hz);
					if (!a || !b) continue;
					if (!(a.minX < b.maxX + room && b.minX < a.maxX + room && a.minY < b.maxY + room && b.minY < a.maxY + room)) continue;
					// What each would need to clear the other.
					const dy = v === "up" ? a.maxY - b.minY + room : b.maxY - a.minY + room;
					const dx = hz === "right" ? a.maxX - b.minX + room : b.maxX - a.minX + room;
					if (dy <= dx) shift(v, 0, v === "up" ? -dy : dy);
					else shift(hz, hz === "right" ? dx : -dx, 0);
					moved = true;
				}
			if (!moved) break;
		}
		for (const dir of ["up", "left", "right", "down"] as MapDir[]) for (const m of members[dir]) grow(m.box);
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

/** Layouts that place a card's children in a figure of their own instead of by direction. */
export const SPECIAL_SHAPES = ["fishbone-right", "fishbone-left", "timeline", "timeline-h", "outline", "radial", "organic", "fan", "shelves", "chain-down", "chain-right", "chain-left", "snake", "table"] as const;
export type MapStyle = (typeof SPECIAL_SHAPES)[number];
export const isSpecial = (s: string | undefined): s is MapStyle => !!s && (SPECIAL_SHAPES as readonly string[]).includes(s);

/** The box of a placed branch in its parent's units. */
function boxIn(p: Placed): Box {
	return { minX: p.x + p.sub.minX * p.f, minY: p.y + p.sub.minY * p.f, maxX: p.x + p.sub.maxX * p.f, maxY: p.y + p.sub.maxY * p.f };
}

/**
 * Places the children of `it` (already laid out, each with its branch) in a special layout, in
 * `it`'s units, sets each one's connector (`path`) and grows `sub` round them.
 * - fishbone-right / -left: a spine out of the card's side; the children on bones slanting off it,
 *   above and below in turn (their side is their direction, up or down);
 * - timeline-h: the same with straight bones; timeline: a spine down, children right and left;
 * - outline: children stacked under the card, indented, on a rail (a file list);
 * - radial: children round the card on a circle, straight connectors; fan: the same on the side it
 *   grows to only;
 * - shelves: children in rows hung from rails, their own branches as lists under them.
 */
function placeSpecial(style: MapStyle, it: MapItem, kids: Placed[], sub: Box, ownF = 1, kidsOf: (p: Placed) => Placed[] = () => []): void {
	const grow = (b: Box) => {
		sub.minX = Math.min(sub.minX, b.minX);
		sub.minY = Math.min(sub.minY, b.minY);
		sub.maxX = Math.max(sub.maxX, b.maxX);
		sub.maxY = Math.max(sub.maxY, b.maxY);
	};
	for (const p of kids) {
		p.stem = undefined;
		p.from = undefined;
	}
	if (style === "fishbone-right" || style === "fishbone-left" || style === "timeline-h") {
		const s = style === "fishbone-left" ? -1 : 1;
		const cy = it.h / 2;
		const x0 = s > 0 ? it.w : 0;
		const gap0 = mainGap(1) * 0.6;
		const t: Record<"up" | "down", number> = { up: gap0, down: gap0 };
		let last = -Infinity;
		for (const p of kids) {
			const side = p.dir === "down" ? "down" : "up";
			const rib = mainGap(p.f) * 1.1;
			const slant = style === "timeline-h" ? 0 : rib * 0.7;
			// Above: the card's lower side on the bone's end; below: its upper side. Its branch keeps clear of the spine.
			if (side === "up") {
				p.y = cy - rib - p.f * p.h;
				const over = p.y + p.sub.maxY * p.f - (cy - rib / 2);
				if (over > 0) p.y -= over;
			} else {
				p.y = cy + rib;
				const over = cy + rib / 2 - (p.y + p.sub.minY * p.f);
				if (over > 0) p.y += over;
			}
			const at = (dist: number) => {
				// The branch's near side `dist` away from the card, along the spine.
				p.x = s > 0 ? x0 + dist - p.sub.minX * p.f : x0 - dist - p.sub.maxX * p.f;
				const ex = p.x + (p.f * p.w) / 2;
				return { ex, sx: ex - s * slant };
			};
			let { ex, sx } = at(t[side]);
			const along = s * (sx - x0);
			const need = Math.max(0, gap0 / 2 - along, last + crossGap(1) * 2 - along);
			if (need > 0) ({ ex, sx } = at(t[side] + need));
			last = s * (sx - x0);
			t[side] = (s > 0 ? p.x + p.sub.maxX * p.f - x0 : x0 - (p.x + p.sub.minX * p.f)) + crossGap(p.f) * 2;
			const ey = side === "up" ? p.y + p.f * p.h : p.y;
			p.path = [
				[x0, cy],
				[sx, cy],
				[ex, ey],
			];
			grow(boxIn(p));
		}
		return;
	}
	if (style === "timeline") {
		const cx = it.w / 2;
		const y0 = it.h;
		const gap0 = mainGap(1) * 0.6;
		const t: Record<"left" | "right", number> = { left: gap0, right: gap0 };
		let last = -Infinity;
		for (const p of kids) {
			const side = p.dir === "left" ? "left" : "right";
			const rib = mainGap(p.f) * 0.9;
			if (side === "right") {
				p.x = cx + rib;
				const over = cx + rib / 2 - (p.x + p.sub.minX * p.f);
				if (over > 0) p.x += over;
			} else {
				p.x = cx - rib - p.f * p.w;
				const over = p.x + p.sub.maxX * p.f - (cx - rib / 2);
				if (over > 0) p.x -= over;
			}
			const at = (dist: number) => {
				p.y = y0 + dist - p.sub.minY * p.f;
				return p.y + (p.f * p.h) / 2;
			};
			let ey = at(t[side]);
			const need = Math.max(0, last + crossGap(1) * 2 - (ey - y0));
			if (need > 0) ey = at(t[side] + need);
			last = ey - y0;
			t[side] = p.y + p.sub.maxY * p.f - y0 + crossGap(p.f) * 2;
			const ex = side === "right" ? p.x : p.x + p.f * p.w;
			p.path = [
				[cx, y0],
				[cx, ey],
				[ex, ey],
			];
			grow(boxIn(p));
		}
		return;
	}
	if (style === "outline") {
		const rx = Math.min(it.w / 2, 24);
		let y = it.h + crossGap(1);
		for (const p of kids) {
			p.x = Math.max(rx + 22, rx + 10 - p.sub.minX * p.f);
			p.y = y - p.sub.minY * p.f;
			const ey = p.y + (p.f * p.h) / 2;
			p.path = [
				[rx, it.h],
				[rx, ey],
				[p.x, ey],
			];
			y = p.y + p.sub.maxY * p.f + crossGap(p.f);
			grow(boxIn(p));
		}
		return;
	}
	if (style === "table") {
		// A nested table: the children in a column to the right, each in a cell as tall as its own
		// rows; the card in the middle of its rows. The cells' borders are the connectors.
		const pad = crossGap(1) / 2;
		// The children's column starts at this card's own cell's right side (drawn in its mother's units).
		const l = it.w + pad / ownF;
		const x0 = l + pad;
		const kw = Math.max(...kids.map((p) => p.f * p.w), 0);
		// A cell with cells of its own is as tall as they are; a last one holds its card with room round it.
		const band = (p: Placed) => (p.kids.length ? Math.max((p.sub.maxY - p.sub.minY) * p.f, p.f * p.h + pad * 2) : p.f * p.h + pad * 2);
		let y = it.h / 2 - kids.reduce((a, p) => a + band(p), 0) / 2;
		for (const p of kids) {
			const b = band(p);
			p.x = x0;
			p.y = y + b / 2 - (p.f * p.h) / 2;
			const r = x0 + kw + pad;
			// Its own cells start at its column's right side, whatever its card's width.
			const d = (kw - p.f * p.w) / p.f;
			if (d > 1e-6 && p.kids.length) {
				for (const g of kidsOf(p)) {
					g.x += d;
					if (g.path) g.path = g.path.map(([x, y]) => [x + d, y] as [number, number]);
				}
				p.sub.maxX += d;
			}
			p.path = [
				[l, y],
				[r, y],
				[r, y + b],
				[l, y + b],
				[l, y],
			];
			grow({ minX: l, minY: y, maxX: Math.max(r, p.x + p.sub.maxX * p.f + pad), maxY: y + b });
			y += b;
		}
		return;
	}
	if (style === "chain-down") {
		// One after the other downward, each joined to the one before; their branches grow to the right.
		let y = it.h;
		let from: [number, number] = [it.w / 2, it.h];
		for (const p of kids) {
			y += mainGap(p.f) * 0.7;
			p.x = it.w / 2 - (p.f * p.w) / 2;
			p.y = y - p.sub.minY * p.f;
			const top: [number, number] = [p.x + (p.f * p.w) / 2, p.y];
			p.path = [from, top];
			from = [top[0], p.y + p.f * p.h];
			y = p.y + p.sub.maxY * p.f;
			grow(boxIn(p));
		}
		return;
	}
	if (style === "chain-right" || style === "chain-left") {
		// One after the other in a line, each joined to the one before; their branches grow downward.
		const s = style === "chain-left" ? -1 : 1;
		let x = s > 0 ? it.w : 0;
		let from: [number, number] = [x, it.h / 2];
		for (const p of kids) {
			x += s * mainGap(p.f) * 0.7;
			p.x = s > 0 ? x - p.sub.minX * p.f : x - p.sub.maxX * p.f;
			p.y = it.h / 2 - (p.f * p.h) / 2;
			const near: [number, number] = [s > 0 ? p.x : p.x + p.f * p.w, p.y + (p.f * p.h) / 2];
			p.path = [from, near];
			from = [s > 0 ? p.x + p.f * p.w : p.x, near[1]];
			x = s > 0 ? p.x + p.sub.maxX * p.f : p.x + p.sub.minX * p.f;
			grow(boxIn(p));
		}
		return;
	}
	if (style === "snake") {
		// The card and its children in rows that go back and forth (a snake), each joined to the one before.
		const n = kids.length;
		if (!n) return;
		const per = Math.max(2, Math.min(6, Math.round(Math.sqrt(n + 1) * 1.3)));
		const cellW = Math.max(it.w, ...kids.map((p) => (p.sub.maxX - p.sub.minX) * p.f));
		const rows = Math.ceil((n + 1) / per);
		const rowH = Array.from({ length: rows }, (_, r) => (r === 0 ? it.h : 0));
		kids.forEach((p, i) => {
			const r = Math.floor((i + 1) / per);
			rowH[r] = Math.max(rowH[r]!, (p.sub.maxY - p.sub.minY) * p.f);
		});
		const gx = mainGap(1) * 0.7;
		const gy = mainGap(1) * 0.9;
		const ox = it.w / 2 - cellW / 2;
		const tops: number[] = [];
		rowH.reduce((y, h, r) => ((tops[r] = y), y + h + gy), 0);
		const cellOf = (j: number) => {
			const r = Math.floor(j / per);
			const c = r % 2 ? per - 1 - (j % per) : j % per;
			return { r, cx: ox + c * (cellW + gx) + cellW / 2, top: tops[r]! };
		};
		// Ends of a card (parent units): where the snake comes in and goes out along its row.
		let prev = { left: [0, it.h / 2] as [number, number], right: [it.w, it.h / 2] as [number, number], r: 0 };
		kids.forEach((p, i) => {
			const cell = cellOf(i + 1);
			p.x = cell.cx - (p.f * p.w) / 2;
			p.y = cell.top - p.sub.minY * p.f;
			const mid = p.y + (p.f * p.h) / 2;
			const left: [number, number] = [p.x, mid];
			const right: [number, number] = [p.x + p.f * p.w, mid];
			const forward = cell.r % 2 === 0;
			if (cell.r === prev.r) p.path = forward ? [prev.right, left] : [prev.left, right];
			else {
				// Round the end of the row, down to the next one (a half circle out past the cards).
				const goingRight = prev.r % 2 === 0;
				const a = goingRight ? prev.right : prev.left;
				const b = goingRight ? right : left;
				// Out past the whole row of cells (branches hang under the cards, wider than them).
				const edge = goingRight ? Math.max(a[0], b[0], ox + (per - 1) * (cellW + gx) + cellW) : Math.min(a[0], b[0], ox);
				const R = Math.max(10, (b[1] - a[1]) / 2);
				const cy = (a[1] + b[1]) / 2;
				const out = goingRight ? 1 : -1;
				const arc: [number, number][] = [];
				for (let k = 0; k <= 10; k++) {
					const t = -Math.PI / 2 + (Math.PI * k) / 10;
					arc.push([edge + out * (gx / 2 + Math.cos(t) * Math.min(R, gx)), cy + Math.sin(t) * ((b[1] - a[1]) / 2)]);
				}
				p.path = [a, ...arc, b];
			}
			prev = { left, right, r: cell.r };
			grow(boxIn(p));
		});
		return;
	}
	if (style === "shelves") {
		// Children in rows, hung from rails that leave a trunk down the card's left side.
		const rx = Math.min(it.w / 2, 24);
		const x0 = rx + 34;
		const gx = crossGap(1) * 1.6;
		const drop = mainGap(1) * 0.35;
		const wide = kids.map((p) => (p.sub.maxX - p.sub.minX) * p.f);
		const high = kids.map((p) => (p.sub.maxY - p.sub.minY) * p.f);
		const rowsOf = (width: number): number[][] => {
			const rows: number[][] = [];
			let used = 0;
			kids.forEach((_, i) => {
				if (!rows.length || used + gx + wide[i]! > width) {
					rows.push([i]);
					used = wide[i]!;
				} else {
					rows.at(-1)!.push(i);
					used += gx + wide[i]!;
				}
			});
			return rows;
		};
		// As many rows as make the whole nearest to a screen's shape.
		let best: number[][] = [];
		let least = Infinity;
		let width = 0;
		for (const w of wide) {
			width += (width ? gx : 0) + w;
			const rows = rowsOf(Math.max(width, ...wide));
			const W = Math.max(...rows.map((r) => r.reduce((a, i) => a + wide[i]! + gx, -gx)));
			const H = rows.reduce((a, r) => a + Math.max(...r.map((i) => high[i]!)) + drop * 2, 0);
			const cost = W * H * (1 + 0.3 * Math.abs(Math.log(W / Math.max(1e-9, H) / 1.6)));
			if (cost < least - 1e-6) [least, best] = [cost, rows];
		}
		let y = it.h;
		for (const row of best) {
			const rail = y + drop;
			let x = x0;
			// The cards of a row side by side, their upper sides in line.
			const above = Math.max(...row.map((i) => -kids[i]!.sub.minY * kids[i]!.f));
			let low = rail;
			for (const i of row) {
				const p = kids[i]!;
				p.x = x - p.sub.minX * p.f;
				p.y = rail + drop + above;
				const cx = p.x + (p.f * p.w) / 2;
				p.path = [
					[rx, it.h],
					[rx, rail],
					[cx, rail],
					[cx, p.y],
				];
				x += wide[i]! + gx;
				low = Math.max(low, p.y + p.sub.maxY * p.f);
				grow({ ...boxIn(p), minY: rail });
			}
			y = low;
		}
		grow({ minX: rx, minY: 0, maxX: rx, maxY: it.h });
		return;
	}
	// radial: all round the card; fan: round the side it grows to, the way it came from left free.
	const n = kids.length;
	if (!n) return;
	const turn = style === "fan" ? fanTurn(n) : 2 * Math.PI;
	const cx = it.w / 2;
	const cy = it.h / 2;
	const size = (p: Placed) => Math.hypot((p.sub.maxX - p.sub.minX) * p.f, (p.sub.maxY - p.sub.minY) * p.f);
	const biggest = Math.max(...kids.map(size));
	const ring = kids.reduce((a, p) => a + size(p) + crossGap(p.f), 0);
	let R = Math.max(Math.hypot(it.w, it.h) / 2 + mainGap(1) + biggest / 2, ring / turn);
	const put = () =>
		kids.map((p, i) => {
			const a = style === "fan" ? fanAngle(i, n, it.dir) : -Math.PI / 2 + (2 * Math.PI * i) / n;
			const mx = cx + R * Math.cos(a);
			const my = cy + R * Math.sin(a);
			p.x = mx - ((p.sub.minX + p.sub.maxX) / 2) * p.f;
			p.y = my - ((p.sub.minY + p.sub.maxY) / 2) * p.f;
			return boxIn(p);
		});
	const hit = (a: Box, b: Box, m: number) => a.minX < b.maxX + m && b.minX < a.maxX + m && a.minY < b.maxY + m && b.minY < a.maxY + m;
	const own: Box = { minX: 0, minY: 0, maxX: it.w, maxY: it.h };
	let boxes = put();
	for (let round = 0; round < 30; round++) {
		const m = crossGap(1);
		// Also when a spoke (center to card) runs through another branch.
		const spokeHits = (i: number) => {
			const [ex, ey] = childEnd(kids[i]!);
			return boxes.some((b, j) => j !== i && segInBox(cx, cy, ex, ey, b));
		};
		const bad = boxes.some((b, i) => hit(b, own, m) || boxes.some((c, j) => j > i && hit(b, c, m)) || spokeHits(i));
		if (!bad) break;
		R *= 1.12;
		boxes = put();
	}
	kids.forEach((p, i) => {
		const [ex, ey] = childEnd(p);
		const dx = ex - cx;
		const dy = ey - cy;
		const k = Math.min(dx ? it.w / 2 / Math.abs(dx) : Infinity, dy ? it.h / 2 / Math.abs(dy) : Infinity, 1);
		p.path = [
			[cx + dx * k, cy + dy * k],
			[ex, ey],
		];
		grow(boxes[i]!);
	});
}

/** Does the piece (x0,y0)–(x1,y1) run through the box (not only touch it)? */
function segInBox(x0: number, y0: number, x1: number, y1: number, b: Box): boolean {
	let t0 = 0;
	let t1 = 1;
	const dx = x1 - x0;
	const dy = y1 - y0;
	for (const [p, q] of [
		[-dx, x0 - b.minX],
		[dx, b.maxX - x0],
		[-dy, y0 - b.minY],
		[dy, b.maxY - y0],
	] as [number, number][]) {
		if (Math.abs(p) < 1e-12) {
			if (q <= 0) return false;
			continue;
		}
		const t = q / p;
		if (p < 0) t0 = Math.max(t0, t);
		else t1 = Math.min(t1, t);
		if (t0 >= t1) return false;
	}
	return true;
}

/** How much of a circle a fan of `n` children takes: more with more of them, never the way back to the parent. */
const fanTurn = (n: number): number => Math.min((5 / 3) * Math.PI, n * (Math.PI / 4));
/** Where child `i` of a fan sits (clockwise, in the outline's order), round a card that grows toward `dir`. */
const fanAngle = (i: number, n: number, dir: MapDir): number => {
	const D = DIR_VEC[dir];
	return Math.atan2(D.y, D.x) + (n > 1 ? (i / (n - 1) - 0.5) * fanTurn(n) : 0);
};

/** The way a child of a radial layout (or a fan, `grown` its card's direction) grows and faces its parent: by where it sits on the circle. */
export function radialDir(i: number, n: number, grown?: MapDir): MapDir {
	const a = grown ? fanAngle(i, n, grown) : -Math.PI / 2 + (2 * Math.PI * i) / Math.max(1, n);
	const c = Math.cos(a);
	const sn = Math.sin(a);
	return Math.abs(c) >= Math.abs(sn) - 1e-9 ? (c > 0 ? "right" : "left") : sn > 0 ? "down" : "up";
}

/** Branch sizes are kept between 1/1000 and 1000 times the level above (a card left as it was under one made small is far bigger than it). */
export function clampScale(f: number): number {
	return Number.isFinite(f) && f > 0 ? Math.min(1000, Math.max(0.001, f)) : 1;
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

/**
 * The map's layout: where branches grow when they have no direction of their own.
 * - right, left, up, down: all one way;
 * - both: the first card's branches on both sides (right and left), as few as possible on each;
 * - vertical: the same above and below;
 * - compact (pseudo-radial): branches in every direction, each one wherever the map stays smallest
 *   (not all at the same distance, they may go toward other branches), at every level;
 * - organic: a radial map with curved branches, each slid into the free room nearest its card (see organic.ts);
 * - mix: for every card the small layout that suits its own branches (see mixShapes).
 */
export const MAP_SHAPES = IMAP_SHAPES;
export type MapShape = (typeof IMAP_SHAPES)[number];
/** In the order of the menus: the mix, which picks among the others, first. */
export const MENU_SHAPES: readonly MapShape[] = ["organic", "mix", ...IMAP_SHAPES.filter((s) => s !== "mix" && s !== "organic")];

/** The way branches grow first in a layout (new branches, folded ones). */
export function shapeBase(shape: MapShape): MapDir {
	if (shape === "fishbone-left" || shape === "chain-left") return "left";
	if (shape === "timeline" || shape === "org" || shape === "chain-down") return "down";
	if (isSpecial(shape) || shape === "mix") return "right";
	return shape === "both" || shape === "compact" ? "right" : shape === "vertical" ? "down" : shape;
}

export interface ShapeOpts {
	shape: MapShape;
	/** A card with this many children (or more, 0 = never) spreads them in more directions, in groups. */
	splitFrom: number;
	/** Children per group when they spread. */
	splitPer: number;
	/** A card's own layout for its children (card menu), over the map's. */
	kidsShape?: (id: string) => MapShape | undefined;
	/** Cards that show their children inside them (table, grid): every 3 children are one branch (a column there). */
	kidsRuns?: (id: string) => boolean;
	/** Compact: branches arranged before, kept between layouts (a change only redoes the branches it is in). */
	cache?: Map<string, { ext: Ext; rel: [string, MapDir][] }>;
	/** Mix: the layouts chosen before, by what each branch looks like. */
	mixCache?: Map<string, MapShape | null>;
}

/** A short hash of a text (FNV-1a, two rounds), for the compact layout's cache keys. */
function hashOf(text: string): string {
	let a = 0x811c9dc5;
	let b = 0x01000193;
	for (let i = 0; i < text.length; i++) {
		const c = text.charCodeAt(i);
		a = Math.imul(a ^ c, 0x01000193);
		b = Math.imul(b ^ c, 0x5bd1e995);
	}
	return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

/** Clockwise (the outline's order round a card): above, right, below, left. */
const CLOCKWISE: readonly MapDir[] = ["up", "right", "down", "left"];
const cw = (d: MapDir, n: number): MapDir => CLOCKWISE[(CLOCKWISE.indexOf(d) + n + 4) % 4]!;

/** The directions a card's children may take: all four round a first card, else not back toward its parent (clockwise). */
function around(dir: MapDir | null): MapDir[] {
	return dir === null ? [...CLOCKWISE] : [cw(dir, -1), dir, cw(dir, 1)];
}

export interface Ext {
	/** Room along the growth and across it (parent units). */
	along: number;
	across: number;
}

/** The box round a card with its children laid out this way (the card in its middle). */
function extentOf(w: number, h: number, stacks: Map<MapDir, Ext[]>): { W: number; H: number } {
	const stack = (d: MapDir) => {
		const list = stacks.get(d) ?? [];
		if (!list.length) return { along: 0, across: 0 };
		return { along: Math.max(...list.map((e) => e.along)) + mainGap(1), across: list.reduce((s, e) => s + e.across, 0) + crossGap(1) * (list.length - 1) };
	};
	const r = stack("right");
	const l = stack("left");
	const u = stack("up");
	const d = stack("down");
	const xp = Math.max(w / 2, w / 2 + r.along, u.across / 2, d.across / 2);
	const xm = Math.max(w / 2, w / 2 + l.along, u.across / 2, d.across / 2);
	const yp = Math.max(h / 2, h / 2 + d.along, r.across / 2, l.across / 2);
	const ym = Math.max(h / 2, h / 2 + u.along, r.across / 2, l.across / 2);
	return { W: xp + xm, H: yp + ym };
}

/** How big it is: the smallest box; between two of the same size, the one closer to a screen's shape. */
function areaOf(w: number, h: number, stacks: Map<MapDir, Ext[]>): number {
	const { W, H } = extentOf(w, h, stacks);
	return W * H * (1 + 0.05 * Math.abs(Math.log(W / Math.max(1e-9, H) / 1.5)));
}

/**
 * The children (in outline order) cut into one run per direction, in the order given (some runs
 * may be empty), so that the card with its branches takes the least room. Children with a direction
 * of their own stay where they are and count where they are.
 */
export function bestRuns(w: number, h: number, free: readonly Ext[], fixed: readonly { dir: MapDir; ext: Ext }[], dirs: readonly MapDir[]): MapDir[] {
	return topRuns(w, h, free, fixed, dirs, 1)[0] ?? free.map(() => dirs[0]!);
}

/** The `keep` best cuts by the estimate (the real layout then picks among them). */
export function topRuns(w: number, h: number, free: readonly Ext[], fixed: readonly { dir: MapDir; ext: Ext }[], dirs: readonly MapDir[], keep: number): MapDir[][] {
	const n = free.length;
	const k = dirs.length;
	const best: { a: number; out: MapDir[] }[] = [];
	const cuts: number[] = [];
	const tryCuts = () => {
		const out: MapDir[] = [];
		let at = 0;
		for (let i = 0; i < k; i++) {
			const end = i === k - 1 ? n : cuts[i]!;
			for (; at < end; at++) out.push(dirs[i]!);
		}
		const stacks = new Map<MapDir, Ext[]>();
		for (const f of fixed) (stacks.get(f.dir) ?? stacks.set(f.dir, []).get(f.dir)!).push(f.ext);
		out.forEach((d, i) => (stacks.get(d) ?? stacks.set(d, []).get(d)!).push(free[i]!));
		const a = areaOf(w, h, stacks);
		if (best.length < keep || a < best[best.length - 1]!.a - 1e-6) {
			best.push({ a, out });
			best.sort((x, y) => x.a - y.a);
			if (best.length > keep) best.pop();
		}
	};
	const rec = (i: number, from: number) => {
		if (i === k - 1) return tryCuts();
		for (let c = from; c <= n; c++) {
			cuts[i] = c;
			rec(i + 1, c);
		}
	};
	rec(0, 0);
	return best.map((b) => b.out);
}

/** Children cut into groups of about `per` (the first groups take one more when it does not divide), one direction each. */
export function splitRuns(n: number, base: MapDir, first: boolean, per: number): MapDir[] {
	const avail = first ? [base, OPPOSITE[base], cw(base, 1), cw(base, -1)] : [base, cw(base, 1), cw(base, -1)];
	const g = Math.min(avail.length, Math.floor(n / Math.max(1, per)));
	if (g < 2) return Array.from({ length: n }, () => base);
	const chosen = avail.slice(0, g);
	// In the outline's order round the card, starting from the way it grows (or before it).
	const start = first ? base : cw(base, -1);
	const order = [0, 1, 2, 3].map((i) => cw(start, i)).filter((d) => chosen.includes(d));
	const size = Math.floor(n / g);
	const extra = n - size * g;
	const out: MapDir[] = [];
	order.forEach((d, i) => {
		for (let j = 0; j < size + (i < extra ? 1 : 0); j++) out.push(d);
	});
	return out;
}

/** Children per column (and branch) of a table shown inside a card. */
export const RUN = 3;

/**
 * Directions for `n` children taken 3 by 3 (a card showing them as a table): one way per run,
 * toward the ways a spread uses (the growth first, then beside it; past the ways there are, they
 * start again), in the outline's order round the card.
 */
export function runsOf(n: number, base: MapDir, first: boolean): MapDir[] {
	const runs = Math.ceil(n / RUN);
	const avail = first ? [base, OPPOSITE[base], cw(base, 1), cw(base, -1)] : [base, cw(base, 1), cw(base, -1)];
	const start = first ? base : cw(base, -1);
	const chosen = avail.slice(0, Math.min(runs, avail.length));
	const order = [0, 1, 2, 3].map((i) => cw(start, i)).filter((d) => chosen.includes(d));
	return Array.from({ length: n }, (_, i) => order[Math.floor(i / RUN) % order.length]!);
}

/** Larger branches than this are not tried out in every layout. */
const MIX_MOST = 3000;

/**
 * Mix: for each card, from the last ones up, the small layout with which its branches take the least
 * room: a stack, a fan of single cards, a tree list, a timeline, or rows hung from rails. Not only the size
 * counts: single cards read best in a fan, long lists in a tree list, many large branches in rows. Cards
 * with a layout of their own keep it. The layouts are the ones that can also be picked card by card.
 */
export function mixShapes(items: Map<string, MapItem>, roots: readonly string[], own: (id: string) => MapDir | undefined, o: ShapeOpts): Map<string, MapShape> {
	const out = new Map<string, MapShape>();
	const sigs = new Map<string, string>();
	const count = new Map<string, number>();
	const seen = new Set<string>();
	const visit = (id: string, isRoot: boolean, on: boolean) => {
		if (seen.has(id)) return;
		seen.add(id);
		const it = items.get(id);
		if (!it) return;
		const mine = o.kidsShape?.(id);
		// Under a list, a table or an org chart the cards follow it.
		const active = mine === "mix" || (mine === undefined ? on : on && !["outline", "table", "org", "shelves"].includes(mine));
		const kids = it.kids.filter((k) => items.has(k) && !seen.has(k));
		for (const k of kids) visit(k, false, active);
		const all = kids.reduce((a, k) => a + (count.get(k) ?? 1), 1);
		count.set(id, all);
		const sig = hashOf(`${isRoot}|${active}|${mine ?? ""}|${own(id) ?? ""}|${it.w}|${it.h}|${it.f}|${it.hang ? `${it.hang.on}:${it.hang.piece}` : ""}|${kids.map((k) => sigs.get(k) ?? "").join()}`);
		sigs.set(id, sig);
		if (!active || (mine && mine !== "mix") || kids.length < 3) return;
		const known = o.mixCache?.get(sig);
		if (known !== undefined) {
			if (known) out.set(id, known);
			return;
		}
		const n = kids.length;
		const mothers = kids.filter((k) => items.get(k)!.kids.length).length;
		// Children placed or hung by hand stay so: only the usual stack knows how.
		const free = !kids.some((k) => own(k) || items.get(k)!.hang) && !o.kidsRuns?.(id);
		const tries: [MapShape | null, number][] = [[null, 1]];
		if (free) {
			if (isRoot) tries.push(["both", 0.95]);
			// A few cards that are not wide lines make a small cluster, even with some room lost.
			const wide = kids.reduce((a, k) => a + items.get(k)!.w / items.get(k)!.h, 0) / n;
			if (!mothers && n <= 9) tries.push([isRoot ? "radial" : "fan", n <= 6 && wide < 2.5 ? 0.35 : 0.65]);
			else if (n <= 7 && isRoot) tries.push(["radial", 0.8]);
			if (n >= 4 && mothers * 2 <= n) tries.push(["outline", 1.1]);
			if (n >= 4 && mothers) tries.push(["timeline", 1.05]);
			if (n >= 4 && mothers * 2 >= n) tries.push(["shelves", 0.95]);
		}
		let best: MapShape | null = null;
		if (all > MIX_MOST) best = free && n >= 4 && mothers * 2 >= n ? "shelves" : isRoot && free ? "both" : null;
		else if (tries.length > 1) {
			const sub = new Map<string, MapItem>();
			const take = (k: string) => {
				const x = items.get(k);
				if (!x || sub.has(k)) return;
				sub.set(k, x);
				x.kids.forEach(take);
			};
			take(id);
			// Measured as it will stand: growing out of a mother, unless it is a first card.
			const top = isRoot ? id : "\u0000mix";
			if (!isRoot) sub.set(top, { id: top, w: 1, h: 1, f: 1, dir: "right", kids: [id] });
			let least = Infinity;
			for (const [shape, taste] of tries) {
				shapeDirs(sub, [top], own, { ...o, shape: "right", cache: undefined, kidsShape: (k) => (k === id ? (shape ?? undefined) : fixedShape(o, k) ?? out.get(k)) });
				const p = layoutTree(sub, [top]).get(id);
				if (!p) continue;
				const [W, H] = [p.sub.maxX - p.sub.minX, p.sub.maxY - p.sub.minY];
				const cost = W * H * (1 + 0.3 * Math.abs(Math.log(W / Math.max(1e-9, H) / 1.5))) * taste;
				if (cost < least - 1e-6) [least, best] = [cost, shape];
			}
		}
		if (best) out.set(id, best);
		if (o.mixCache) {
			if (o.mixCache.size > 20000) o.mixCache.clear();
			o.mixCache.set(sig, best);
		}
	};
	for (const r of roots) visit(r, true, o.shape === "mix");
	return out;
}

/** A card's own layout, unless it is the mix (which gives each card one of the others). */
const fixedShape = (o: ShapeOpts, id: string): MapShape | undefined => {
	const s = o.kidsShape?.(id);
	return s === "mix" ? undefined : s;
};

/**
 * Gives every branch without a direction of its own one, as the layout says (see MapShape). Its
 * branches (and theirs) grow the same way unless they spread. Sizes come from a first layout with
 * every branch as its parent; a branch turned keeps its shape, turned.
 */
export function shapeDirs(items: Map<string, MapItem>, roots: readonly string[], own: (id: string) => MapDir | undefined, o: ShapeOpts): void {
	if (o.shape === "mix" || (o.kidsShape && [...items.keys()].some((id) => o.kidsShape!(id) === "mix"))) {
		const mixed = mixShapes(items, roots, own, o);
		const plain = { ...o, shape: o.shape === "mix" ? ("right" as const) : o.shape, kidsShape: (id: string) => fixedShape(o, id) ?? mixed.get(id) };
		return shapeDirs(items, roots, own, plain);
	}
	const base = shapeBase(o.shape);
	// First: each branch as its parent (as before layouts), to measure them.
	const seen = new Set<string>();
	const inherit = (id: string, dir: MapDir) => {
		if (seen.has(id)) return;
		seen.add(id);
		const it = items.get(id);
		if (!it) return;
		it.dir = own(id) ?? dir;
		for (const k of it.kids) inherit(k, it.dir);
	};
	for (const r of roots) {
		const it = items.get(r);
		if (!it || seen.has(r)) continue;
		seen.add(r);
		for (const k of it.kids) inherit(k, base);
	}
	let placed: Map<string, Placed> | null = null;
	const extOf = (id: string): Ext => {
		placed ??= layoutTree(items, roots);
		const p = placed.get(id);
		if (!p) return { along: 0, across: 0 };
		const W = (p.sub.maxX - p.sub.minX) * p.f;
		const H = (p.sub.maxY - p.sub.minY) * p.f;
		return horizontal(p.dir) ? { along: W, across: H } : { along: H, across: W };
	};
	// Compact: each branch arranged as if it grew to the right (its children above, beside, below,
	// wherever it stays smallest), from the leaves up; turned as a whole where it goes. A quick
	// estimate keeps a few ways to cut the children; laying them out for real picks the smallest.
	const rel = new Map<string, MapDir>();
	const canon = new Map<string, Ext>();
	const sigs = new Map<string, string>();
	const turn = (d: MapDir, to: MapDir) => cw(d, CLOCKWISE.indexOf(to) - CLOCKWISE.indexOf("right"));
	/** Sets the directions under `id` (growing `abs`) from the arrangement chosen for each branch. */
	const applyUnder = (id: string, abs: MapDir, guard: Set<string>) => {
		if (guard.has(id)) return;
		guard.add(id);
		const it = items.get(id);
		if (!it) return;
		for (const k of it.kids) {
			const kid = items.get(k);
			if (!kid || guard.has(k)) continue;
			kid.dir = own(k) ?? (kid.hang ? abs : turn(rel.get(k) ?? "right", abs));
			applyUnder(k, kid.dir, guard);
		}
	};
	/** The real box of `id` with its branches as set now (laid out as a map of its own). */
	const realSize = (id: string, abs: MapDir): { W: number; H: number } => {
		applyUnder(id, abs, new Set());
		const p = layoutTree(items, [id]).get(id);
		return p ? { W: p.sub.maxX - p.sub.minX, H: p.sub.maxY - p.sub.minY } : { W: 0, H: 0 };
	};
	const score = ({ W, H }: { W: number; H: number }) => W * H * (1 + 0.05 * Math.abs(Math.log(W / Math.max(1e-9, H) / 1.5)));
	const KEEP = 6;
	const choose = (id: string, kids: string[], free: string[], exts: Map<string, Ext>, dirs: readonly MapDir[], abs: MapDir, extra: MapDir[][], spread = false) => {
		const it = items.get(id)!;
		const fixed = kids.filter((k) => !free.includes(k)).map((k) => ({ dir: rel.get(k) ?? "right", ext: exts.get(k)! }));
		// The plain ones first: between two of the same size, the plainer one stays.
		const options = [...extra, ...topRuns(it.w, it.h, free.map((k) => exts.get(k)!), fixed, dirs, KEEP)];
		let best: MapDir[] = options[0] ?? free.map(() => dirs[0]!);
		let bestScore = Infinity;
		for (const o of options) {
			free.forEach((k, i) => rel.set(k, o[i]!));
			// Round a first card, between maps of nearly the same size, the one spread round it more.
			const used = new Set(o).size;
			const sc = score(realSize(id, abs)) * (spread && free.length >= 3 ? 1 + 0.02 * Math.max(0, 3 - used) : 1);
			if (sc < bestScore - 1e-6) {
				bestScore = sc;
				best = o;
			}
		}
		free.forEach((k, i) => rel.set(k, best[i]!));
	};
	const canonOf = (id: string, guard: Set<string>): Ext => {
		const known = canon.get(id);
		if (known) return known;
		const it = items.get(id);
		if (!it || guard.has(id)) return { along: 0, across: 0 };
		guard.add(id);
		const kids = it.kids.filter((k) => items.has(k) && !guard.has(k));
		const exts = new Map(kids.map((k) => [k, canonOf(k, guard)]));
		const free = kids.filter((k) => !own(k) && !items.get(k)!.hang);
		for (const k of kids) if (!free.includes(k)) rel.set(k, own(k) ?? "right");
		// The same branch as last time (same cards, sizes, children): as it was then.
		const sig = `${id}|${it.w}|${it.h}|${it.f}|${it.hang ? `${it.hang.on}:${it.hang.piece}:${it.hang.t}` : ""}|${kids.map((k) => `${k}:${own(k) ?? ""}:${sigs.get(k) ?? ""}`).join(",")}|${o.splitFrom}|${o.splitPer}`;
		const key = hashOf(sig);
		sigs.set(id, key);
		const hit = o.cache?.get(key);
		if (hit) {
			for (const [k, d] of hit.rel) rel.set(k, d);
			canon.set(id, hit.ext);
			guard.delete(id);
			return hit.ext;
		}
		if (free.length >= 2 && free.length <= 24) choose(id, kids, free, exts, around("right"), "right", [free.map(() => "right" as MapDir)]);
		else if (free.length > 24 && o.splitFrom > 0) splitRuns(free.length, "right", false, o.splitPer).forEach((d, i) => rel.set(free[i]!, d));
		else for (const k of free) rel.set(k, "right");
		const { W, H } = realSize(id, "right");
		const f = clampScale(it.f);
		const ext = { along: W * f, across: H * f };
		canon.set(id, ext);
		if (o.cache) {
			if (o.cache.size > 20000) o.cache.clear();
			o.cache.set(key, { ext, rel: kids.map((k) => [k, rel.get(k) ?? "right"]) });
		}
		guard.delete(id);
		return ext;
	};
	/**
	 * Cards with a layout of their own for their children (card menu): their children are laid out
	 * that way, each turning its whole branch with it. Top down, so a card's own layout comes after
	 * its mother's.
	 */
	const spin = (id: string, turnBy: number, guard: Set<string>) => {
		for (const k of items.get(id)?.kids ?? []) {
			const kid = items.get(k);
			if (!kid || guard.has(k)) continue;
			guard.add(k);
			if (!own(k)) kid.dir = cw(kid.dir, turnBy);
			spin(k, turnBy, guard);
		}
	};
	/**
	 * Special layouts (fishbone, timeline, outline, radial): the map's for its first cards (for
	 * every card in an outline), a card's own over it. Each child gets the side it sits on, its
	 * whole branch turned with it. Last and top down, so nothing turns them again.
	 */
	const applySpecials = () => {
		const seen = new Set<string>();
		// `deep`: the layout every card under this one takes (a tree list, or the lists under an org chart's row).
		// `once`: only this card takes it, those under it are laid out the usual way again.
		const walk = (id: string, isRoot: boolean, deep: MapStyle | undefined, once = false) => {
			if (seen.has(id)) return;
			seen.add(id);
			const it = items.get(id);
			if (!it) return;
			const ks = o.kidsShape?.(id);
			const pick = ks ?? (deep ? undefined : isRoot ? o.shape : undefined);
			let style: MapStyle | undefined = pick ? (isSpecial(pick) ? pick : undefined) : deep;
			let next = once ? undefined : deep;
			let row = false;
			if (pick === "org") {
				// An org chart: the children in a row below, everything under them as tree lists.
				style = undefined;
				row = true;
				next = "outline";
			} else if (pick && isSpecial(pick)) next = pick === "outline" || pick === "table" || pick === "organic" ? pick : pick === "shelves" ? "outline" : ks ? next : undefined;
			it.style = style;
			const kids = it.kids.filter((k) => items.has(k));
			if (row)
				for (const k of kids) {
					const kid = items.get(k)!;
					if (own(k)) continue;
					const turnBy = CLOCKWISE.indexOf("down") - CLOCKWISE.indexOf(kid.dir);
					kid.dir = "down";
					if (turnBy) spin(k, turnBy, new Set([id, k]));
				}
			if (style)
				kids.forEach((k, i) => {
					const kid = items.get(k)!;
					const mine = own(k);
					kid.fixed = !!mine;
					const d: MapDir =
						style === "organic"
							? (mine ?? radialDir(i, kids.length, isRoot ? undefined : it.dir))
							: style === "timeline"
							? mine === "left" || mine === "right"
								? mine
								: i % 2
									? "left"
									: "right"
							: style === "outline" || style === "chain-down" || style === "table"
								? "right"
								: style === "chain-right" || style === "chain-left" || style === "snake" || style === "shelves"
									? "down"
								: style === "radial" || style === "fan"
									? radialDir(i, kids.length, style === "fan" ? it.dir : undefined)
									: mine === "up" || mine === "down"
										? mine
										: i % 2
											? "down"
											: "up";
					const turnBy = CLOCKWISE.indexOf(d) - CLOCKWISE.indexOf(kid.dir);
					kid.dir = d;
					if (turnBy) spin(k, turnBy, new Set([id, k]));
					// In a chain or a snake the links run through each card: its children all grow
					// its own way (none spread beside it, onto the links).
					if (style.startsWith("chain") || style === "snake")
						for (const g of kid.kids) {
							const gk = items.get(g);
							if (!gk || own(g) || gk.dir === d) continue;
							const by = CLOCKWISE.indexOf(d) - CLOCKWISE.indexOf(gk.dir);
							gk.dir = d;
							spin(g, by, new Set([id, k, g]));
						}
				});
			for (const k of kids) walk(k, false, next, pick === "shelves");
		};
		for (const r of roots) walk(r, true, undefined);
	};
	const ownLayouts = () => {
		if (!o.kidsShape) return;
		const seen = new Set<string>();
		const walk = (id: string, isRoot: boolean) => {
			if (seen.has(id)) return;
			seen.add(id);
			const it = items.get(id);
			if (!it) return;
			const ks = o.kidsShape!(id);
			const kids = it.kids.filter((k) => items.has(k));
			if (ks && !isSpecial(ks) && ks !== "org") {
				const free = kids.filter((k) => !own(k) && !items.get(k)!.hang);
				if (free.length) {
					placed = null;
					const fixed = kids.filter((k) => !free.includes(k)).map((k) => ({ dir: items.get(k)!.dir, ext: extOf(k) }));
					const from = isRoot ? null : it.dir;
					const dirs =
						ks === "compact"
							? free.length <= 24
								? bestRuns(it.w, it.h, free.map(extOf), fixed, around(from))
								: splitRuns(free.length, from ?? "right", isRoot, o.splitPer)
							: ks === "both" || ks === "vertical"
								? bestRuns(it.w, it.h, free.map(extOf), fixed, ks === "both" ? ["right", "left"] : ["up", "down"])
								: free.map(() => ks as MapDir);
					free.forEach((k, i) => {
						const kid = items.get(k)!;
						const turnBy = CLOCKWISE.indexOf(dirs[i]!) - CLOCKWISE.indexOf(kid.dir);
						kid.dir = dirs[i]!;
						if (turnBy) spin(k, turnBy, new Set([id, k]));
					});
				}
			}
			for (const k of kids) walk(k, false);
		};
		for (const r of roots) walk(r, true);
	};
	/**
	 * Cards that show their children inside them: every 3 children in order are one branch (one
	 * column of the table), toward the ways a spread uses; the order alone decides, so moving an
	 * entry in the table moves its card's branch with it.
	 */
	const tableRuns = () => {
		if (!o.kidsRuns) return;
		const rootSet = new Set(roots);
		for (const [id, it] of items) {
			if (it.style || !o.kidsRuns(id)) continue;
			const kids = it.kids.filter((k) => items.has(k) && !items.get(k)!.hang);
			if (!kids.length) continue;
			const first = rootSet.has(id);
			const dirs = runsOf(kids.length, first ? base : it.dir, first);
			kids.forEach((k, i) => {
				const kid = items.get(k)!;
				const d = dirs[i]!;
				const turnBy = CLOCKWISE.indexOf(d) - CLOCKWISE.indexOf(kid.dir);
				kid.dir = d;
				if (turnBy) spin(k, turnBy, new Set([id, k]));
			});
		}
	};
	const done = new Set<string>();
	if (o.shape === "compact") {
		for (const r of roots) {
			const it = items.get(r);
			if (!it || done.has(r)) continue;
			done.add(r);
			const kids = it.kids.filter((k) => items.has(k));
			const exts = new Map(kids.map((k) => [k, canonOf(k, new Set([r]))]));
			const free = kids.filter((k) => !own(k) && !items.get(k)!.hang);
			// A first card's children are absolute: "right" in rel is right, turned by nothing.
			for (const k of kids) if (!free.includes(k)) rel.set(k, own(k) ?? base);
			const rootKey = hashOf(`root|${r}|${it.w}|${it.h}|${kids.map((k) => `${k}:${own(k) ?? ""}:${sigs.get(k) ?? ""}`).join(",")}|${o.splitFrom}|${o.splitPer}`);
			const known = o.cache?.get(rootKey);
			if (known) for (const [k, d] of known.rel) rel.set(k, d);
			else if (free.length <= 60) {
				const half = Math.ceil(free.length / 2);
				// Besides the estimate's best, the branches shared evenly among 2, 3 and 4 directions.
				const even = [2, 3, 4].filter((g) => free.length >= g).map((g) => splitRuns(free.length, "right", true, Math.floor(free.length / g)));
				// And the two-sided and above-and-below ways, so compact is never bigger than those.
				const fixedR = kids.filter((k) => !free.includes(k)).map((k) => ({ dir: rel.get(k) ?? base, ext: exts.get(k)! }));
				const sides = (["right", "up"] as MapDir[]).map((d) => bestRuns(it.w, it.h, free.map((k) => exts.get(k)!), fixedR, [d, OPPOSITE[d]]));
				choose(r, kids, free, exts, around(null), "right", [free.map((_, i) => (i < half ? "right" : "left") as MapDir), free.map(() => "right" as MapDir), ...even, ...sides], true);
			} else splitRuns(free.length, base, true, o.splitPer).forEach((d, i) => rel.set(free[i]!, d));
			if (!known && o.cache) o.cache.set(rootKey, { ext: { along: 0, across: 0 }, rel: kids.map((k) => [k, rel.get(k) ?? base]) });
			applyUnder(r, "right", new Set());
		}
		ownLayouts();
		applySpecials();
		tableRuns();
		return;
	}
	const visit = (id: string, dir: MapDir | null) => {
		if (done.has(id)) return;
		done.add(id);
		const it = items.get(id);
		if (!it) return;
		const kids = it.kids.filter((k) => items.has(k));
		const free = kids.filter((k) => !own(k) && !items.get(k)!.hang);
		const fixed = kids.filter((k) => !free.includes(k)).map((k) => ({ dir: own(k) ?? items.get(k)!.dir, ext: extOf(k) }));
		const D = dir ?? base;
		let dirs: MapDir[] = free.map(() => D);
		if (free.length) {
			if (dir === null && (o.shape === "both" || o.shape === "vertical") && free.length <= 400) dirs = bestRuns(it.w, it.h, free.map(extOf), fixed, o.shape === "both" ? ["right", "left"] : ["up", "down"]);
			else if (o.splitFrom > 0 && free.length >= o.splitFrom) dirs = splitRuns(free.length, D, dir === null, o.splitPer);
		}
		free.forEach((k, i) => (items.get(k)!.dir = dirs[i]!));
		for (const k of kids) {
			const kid = items.get(k)!;
			if (kid.hang && !own(k)) kid.dir = D;
			visit(k, kid.dir);
		}
	};
	for (const r of roots) visit(r, null);
	ownLayouts();
	applySpecials();
	tableRuns();
	// Cards in a cycle with no root were left as they were.
}

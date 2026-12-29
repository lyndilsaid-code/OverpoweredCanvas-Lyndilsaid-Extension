/**
 * Schema mode, automatic placing (Lyndilsaid Extension, 15 Dec 21:00): where a card dropped with
 * the indicators goes, and which symbols are made, so that the outline read by `interpret` is the
 * one the indicator promised. Pure: cards and symbols in, new places and symbols out. Coordinates
 * are one frame (the camera's).
 *
 * Nothing already placed is drawn again or reflowed: room is made by moving what lies past a line
 * (`insertSpace`), the way the grid makes room for a card, and boxes grow along with what they hold.
 */
import { boundsOf, center, inside, rectPoly, area, type Rect } from "./geometry";
import { snapBarEnds } from "./recognize";
import type { Pt, SchemaBar, SchemaBox, SchemaConseq, SchemaDots, SchemaHead, SchemaLink, SchemaShape } from "./model";

export type Side = "left" | "right" | "top" | "bottom";
export const SIDES: readonly Side[] = ["left", "right", "top", "bottom"];

export interface AutoCard {
	id: string;
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface AutoState {
	cards: readonly AutoCard[];
	shapes: readonly SchemaShape[];
	/** The room between cards (board units); boxes keep this much inside their outline. */
	gap: number;
	newId(): string;
	/** Look of the bars that set a sub-group apart inside a box (default: the level-2 preset). */
	sub?: SchemaPreset;
}

/** A choice an indicator offers while cards are dragged. */
export type DropOption =
	/** `tight` (standard mode, user 16 Dec 16:00): the child goes right beside the card, as close as a sibling, still read as its child. */
	| { kind: "sibling" | "child"; side: Side; target: string; tight?: boolean; connector?: boolean; at?: Pt }
	/** A box round the two: the dropped card goes below the target (29 Dec), or beside it. */
	| { kind: "group"; target: string; side?: "right" }
	| { kind: "title"; box: string }
	| { kind: "section" | "childBox" | "siblingBox"; side: Side; box: string }
	/**
	 * Standard indicators (user, 16 Dec): just beside the card, no arrow and no box of their own.
	 * `at`: where it was let go; along the side the card stays there (free, as in the grid: several
	 * small cards can sit beside a tall one), snapped to the target's edges when near them.
	 */
	| { kind: "beside"; side: Side; target: string; at?: Pt }
	/** A child box of a card (user, 16 Dec 16:43): a new box near the card, linked from it. */
	| { kind: "cardBox"; side: Side; target: string }
	/** Into the section of a box at `at` (after its last card), or as that section's title (framed in its corner). */
	| { kind: "into" | "secTitle"; box: string; at: Pt; near?: Pt }
	/** The portal (15 Dec 21:00): the card goes to a new page, linked from the sheet's edge by the target's connector (done by the view). */
	| { kind: "portal"; target: string };

/** Which indicators a card dropped on a card shows: mind map (child, sibling, box) or standard (beside it). */
export type DropStyle = "map" | "standard";

/** What the finger is over while dragging: a card, a box's border, or the inside of a box (one section, or the two beside a bar). */
export type Hover = { card: string } | { box: string; side: Side } | { box: string; sections: Rect[]; bar?: string };

/** A title's frame: room between the card and its frame. */
export const titlePad = (g: number) => g * 0.35;

export interface DropResult {
	/** New top-left corners of the cards that move (the dropped ones included). */
	moves: Map<string, Pt>;
	shapes: SchemaShape[];
	/** Where the dropped cards should be in the end (their bounds), for the placement check. */
	placed: Rect;
}

/** A symbol of the palette. */
export type SymbolKind = "box" | "bar" | "short" | "dots" | "bracket" | "arrow" | "conseq" | "brace" | "head";

/** How a bar or bracket looks and what level it gives (settings: Schema presets). */
export interface SchemaPreset {
	id: string;
	name: string;
	/** "" = the text color. */
	color: string;
	width: number;
	/** Heading level its section (or the cards it holds) gets; 0 = none. */
	level: number;
}

export const DEFAULT_PRESETS: readonly SchemaPreset[] = [
	{ id: "p1", name: "+", color: "#8b5cf6", width: 4, level: 1 },
	{ id: "p2", name: "++", color: "#3b82f6", width: 3, level: 2 },
	{ id: "p3", name: "+++", color: "#10b981", width: 2.5, level: 3 },
	{ id: "p4", name: "+4", color: "#eab308", width: 2.5, level: 4 },
	{ id: "p5", name: "+5", color: "#ec4899", width: 2, level: 5 },
	{ id: "p6", name: "+6", color: "#38bdf8", width: 2, level: 6 },
	{ id: "p7", name: "+7", color: "#f97316", width: 2, level: 7 },
	{ id: "black", name: "■", color: "#000000", width: 2, level: 0 },
	{ id: "plain", name: "—", color: "", width: 2, level: 0 },
];

/** A symbol's look that follows the level where it sits (user, 16 Dec). */
export const AUTO_LOOK = "auto";

/**
 * Settings made before 16 Dec hold the four first presets only: the new ones are added (the user's
 * changes to the old ones kept).
 */
export function upgradePresets(list: readonly SchemaPreset[]): SchemaPreset[] {
	const ids = list.map((p) => p.id).join(",");
	if (ids !== "p1,p2,p3,plain") return [...list];
	const add = DEFAULT_PRESETS.filter((p) => !list.some((q) => q.id === p.id));
	return [...list.filter((p) => p.id !== "plain"), ...add.filter((p) => p.id !== "plain"), ...list.filter((p) => p.id === "plain")];
}

const EPS = 0.01;

// ------------------------------------------------------------------------------------- helpers

const rectOf = (c: AutoCard): Rect => ({ x: c.x, y: c.y, w: c.w, h: c.h });
const overlaps = (a: Rect, b: Rect, m = 0) => a.x < b.x + b.w + m && b.x < a.x + a.w + m && a.y < b.y + b.h + m && b.y < a.y + a.h + m;
const pad = (r: Rect, p: number): Rect => ({ x: r.x - p, y: r.y - p, w: r.w + 2 * p, h: r.h + 2 * p });
const union = (rs: readonly Rect[]): Rect => boundsOf(rs.flatMap((r) => rectPoly(r)));

/** Every point of a symbol, so a move or a stretch reaches all of them. */
export function mapShape<T extends SchemaShape>(s: T, f: (p: Pt) => Pt): T {
	switch (s.kind) {
		case "box":
		case "dots":
		case "link":
			return { ...s, pts: s.pts.map(f) };
		case "bar":
			return { ...s, pts: s.pts.map(f), ...(s.arrows ? { arrows: s.arrows.map(f) } : {}), ...(s.tags ? { tags: s.tags.map((t) => ({ level: t.level, at: f(t.at) })) } : {}) };
		case "conseq":
			return { ...s, pts: s.pts.map(f), toward: f(s.toward) };
		case "head":
			return { ...s, at: f(s.at) };
	}
	return s;
}

export function shapePoints(s: SchemaShape): Pt[] {
	switch (s.kind) {
		case "head":
			return [s.at];
		case "conseq":
			return [...s.pts, s.toward];
		case "bar":
			return [...s.pts, ...(s.arrows ?? []), ...(s.tags ?? []).map((t) => t.at)];
		default:
			return [...s.pts];
	}
}

/** A box's bounds (boxes made here are rectangles). */
export const boxRect = (b: SchemaBox): Rect => boundsOf(b.pts);

/** The innermost box around a point. */
export function boxAt(shapes: readonly SchemaShape[], p: Pt, not?: string): SchemaBox | null {
	let best: SchemaBox | null = null;
	for (const s of shapes) {
		if (s.kind !== "box" || s.id === not || !inside(s.pts, p)) continue;
		if (!best || area(s.pts) < area(best.pts)) best = s;
	}
	return best;
}

/** The work copy an operation changes. */
class Plan {
	cards: Map<string, Rect>;
	shapes: SchemaShape[];
	moved = new Set<string>();
	private readonly gap: number;

	constructor(
		state: AutoState,
		private readonly fixed: ReadonlySet<string>,
	) {
		this.gap = state.gap;
		this.cards = new Map(state.cards.filter((c) => !fixed.has(c.id)).map((c) => [c.id, rectOf(c)]));
		this.shapes = state.shapes.map((s) => mapShape(s, (p) => ({ ...p })));
	}

	/**
	 * Makes room: what lies past the line `axis = at` (beyond it in `dir`) and across the band moves
	 * by `delta` in `dir`. Cards move whole (by their middle); symbols move point by point, so a box
	 * across the line grows and a bar across it stretches.
	 */
	insertSpace(axis: "x" | "y", at: number, delta: number, band: [number, number], dir: 1 | -1 = 1): void {
		if (delta <= 0) return;
		const cross = axis === "x" ? "y" : "x";
		const past = (v: number) => (dir > 0 ? v >= at : v <= at);
		const inBand = (lo: number, hi: number) => hi >= band[0] - EPS && lo <= band[1] + EPS;
		// Only what is in the way moves: when the first thing past the line is far enough already
		// (the new room plus a gap), nothing moves (a card far off on the same row stays put).
		let free = Infinity;
		const reach = (v: number) => {
			if (past(v)) free = Math.min(free, Math.abs(v - at));
		};
		for (const r of this.cards.values()) {
			const lo = cross === "x" ? r.x : r.y;
			const len = cross === "x" ? r.w : r.h;
			const mid = axis === "x" ? r.x + r.w / 2 : r.y + r.h / 2;
			if (!inBand(lo, lo + len) || !past(mid)) continue;
			reach(dir > 0 ? (axis === "x" ? r.x : r.y) : axis === "x" ? r.x + r.w : r.y + r.h);
		}
		for (const s of this.shapes) {
			const b = boundsOf(shapePoints(s));
			const lo = cross === "x" ? b.x : b.y;
			const len = cross === "x" ? b.w : b.h;
			if (!inBand(lo, lo + len)) continue;
			for (const p of shapePoints(s)) reach(p[axis]);
		}
		if (free >= delta + this.gap) return;
		for (const [id, r] of this.cards) {
			const lo = cross === "x" ? r.x : r.y;
			const len = cross === "x" ? r.w : r.h;
			const mid = axis === "x" ? r.x + r.w / 2 : r.y + r.h / 2;
			if (!inBand(lo, lo + len) || !past(mid)) continue;
			if (axis === "x") r.x += dir * delta;
			else r.y += dir * delta;
			this.moved.add(id);
		}
		this.shapes = this.shapes.map((s) => {
			const pts = shapePoints(s);
			const b = boundsOf(pts);
			const lo = cross === "x" ? b.x : b.y;
			const len = cross === "x" ? b.w : b.h;
			if (!inBand(lo, lo + len)) return s;
			return mapShape(s, (p) => (past(p[axis]) ? { ...p, [axis]: p[axis] + dir * delta } : p));
		});
	}

	/**
	 * Makes room for `r` the way the grid does (user, 16 Dec 16:43: "as if there were cell limits"):
	 * only the cards that `r` actually touches move, along `axis` in `dir`, just far enough; the cards
	 * they then touch follow, and nothing else (no whole rows or bands).
	 */
	pushChain(r: Rect, axis: "x" | "y", dir: 1 | -1, keep: ReadonlySet<string>): void {
		const g = this.gap;
		const queue: Rect[] = [r];
		for (let round = 0; queue.length && round < 200; round++) {
			const a = queue.shift()!;
			for (const [id, c] of this.cards) {
				if (keep.has(id) || c === a || !overlaps(a, c, g - EPS)) continue;
				const to = dir > 0 ? (axis === "x" ? a.x + a.w : a.y + a.h) + g : (axis === "x" ? a.x : a.y) - g - (axis === "x" ? c.w : c.h);
				const now = axis === "x" ? c.x : c.y;
				if (dir > 0 ? to <= now + EPS : to >= now - EPS) continue;
				if (axis === "x") c.x = to;
				else c.y = to;
				this.moved.add(id);
				queue.push(c);
			}
		}
	}

	/** Free spot for `r` sliding along `axis` (the other one fixed), nearest to where it is, within [lo, hi] of its start. */
	slide(r: Rect, axis: "x" | "y", lo: number, hi: number, keep: ReadonlySet<string>): Rect | null {
		const g = this.gap;
		const others = [...this.cards].filter(([id]) => !keep.has(id)).map(([, c]) => c);
		const free = (q: Rect) => !others.some((c) => overlaps(q, c, g - EPS));
		const start = axis === "x" ? r.x : r.y;
		const len = axis === "x" ? r.w : r.h;
		// Candidates: where it is, and just past each card's edges.
		const cands = [start];
		for (const c of others) {
			const cl = axis === "x" ? c.x : c.y;
			const cw = axis === "x" ? c.w : c.h;
			cands.push(cl + cw + g, cl - g - len);
		}
		cands.sort((a, b) => Math.abs(a - start) - Math.abs(b - start));
		for (const v of cands) {
			if (v < lo - EPS || v > hi + EPS) continue;
			const q = axis === "x" ? { ...r, x: v } : { ...r, y: v };
			if (free(q)) return q;
		}
		return null;
	}

	box(id: string): SchemaBox | undefined {
		return this.shapes.find((s): s is SchemaBox => s.kind === "box" && s.id === id);
	}

	setShape(s: SchemaShape): void {
		const i = this.shapes.findIndex((x) => x.id === s.id);
		if (i >= 0) this.shapes[i] = s;
		else this.shapes.push(s);
	}

	/** The boxes around a point, innermost first. */
	boxesAround(p: Pt, not?: string): SchemaBox[] {
		return this.shapes.filter((s): s is SchemaBox => s.kind === "box" && s.id !== not && inside(s.pts, p)).sort((a, b) => area(a.pts) - area(b.pts));
	}

	/**
	 * Pushes cards and boxes that overlap `r` out of it (to the right or down, whichever is nearer
	 * to their place), so a new box or card never sits on others. `keep`: cards inside `r`.
	 */
	clear(r: Rect, keep: ReadonlySet<string>, gap: number, own?: string): void {
		for (let round = 0; round < 12; round++) {
			let hit: Rect | null = null;
			for (const [id, c] of this.cards) if (!keep.has(id) && overlaps(c, r, gap / 2 - EPS)) {
				hit = c;
				break;
			}
			if (!hit) for (const s of this.shapes) {
				if (s.kind !== "box" || s.id === own) continue;
				const b = boxRect(s);
				// Boxes around `r` grow with what moves; only boxes beside or inside it are in the way.
				if (b.x <= r.x + EPS && b.y <= r.y + EPS && b.x + b.w >= r.x + r.w - EPS && b.y + b.h >= r.y + r.h - EPS) continue;
				if (overlaps(b, r, gap / 2 - EPS) && !(r.x <= b.x && r.y <= b.y && r.x + r.w >= b.x + b.w && r.y + r.h >= b.y + b.h && [...keep].some((k) => { const kc = this.cards.get(k); return kc && inside(s.pts, center(kc)); }))) {
					hit = b;
					break;
				}
			}
			if (!hit) return;
			const right = r.x + r.w + gap - hit.x;
			const down = r.y + r.h + gap - hit.y;
			if (right <= down) this.insertSpace("x", hit.x - EPS, right, [r.y, r.y + r.h]);
			else this.insertSpace("y", hit.y - EPS, down, [r.x, r.x + r.w]);
		}
	}
}

// ------------------------------------------------------------------------------------- drops

/** The bars drawn inside a box (not those of boxes inside it). */
function barsOf(shapes: readonly SchemaShape[], box: SchemaBox): SchemaBar[] {
	return shapes.filter((s): s is SchemaBar => s.kind === "bar" && s.pts.every((q) => inside(box.pts, q) || toEdge(box.pts, q) < 1.5) && boxAt(shapes, center(boundsOf(s.pts)))?.id === box.id);
}

/** The section of a box a point is in: the box cut by its bars (the nearest runs round the point), and the bar above it. */
export function sectionAt(shapes: readonly SchemaShape[], box: SchemaBox, p: Pt): { r: Rect; top: SchemaBar | null } {
	const B = boxRect(box);
	let t = B.y;
	let b = B.y + B.h;
	let l = B.x;
	let r = B.x + B.w;
	let top: SchemaBar | null = null;
	for (const bar of barsOf(shapes, box))
		for (let i = 1; i < bar.pts.length; i++) {
			const a = bar.pts[i - 1]!;
			const c = bar.pts[i]!;
			if (Math.abs(a.y - c.y) < EPS && p.x >= Math.min(a.x, c.x) - EPS && p.x <= Math.max(a.x, c.x) + EPS) {
				if (a.y <= p.y && a.y > t) {
					t = a.y;
					top = bar;
				} else if (a.y > p.y && a.y < b) b = a.y;
			} else if (Math.abs(a.x - c.x) < EPS && p.y >= Math.min(a.y, c.y) - EPS && p.y <= Math.max(a.y, c.y) + EPS) {
				if (a.x <= p.x && a.x > l) l = a.x;
				else if (a.x > p.x && a.x < r) r = a.x;
			}
		}
	return { r: { x: l, y: t, w: r - l, h: b - t }, top };
}

/** What a point while dragging is over: a card (not a dragged one), the border of a box, or the inside of a box. */
export function hoverAt(state: AutoState, moving: ReadonlySet<string>, p: Pt, near: number): Hover | null {
	let card: AutoCard | null = null;
	for (const c of state.cards) {
		if (moving.has(c.id)) continue;
		if (p.x >= c.x && p.x <= c.x + c.w && p.y >= c.y && p.y <= c.y + c.h && (!card || c.w * c.h < card.w * card.h)) card = c;
	}
	if (card) return { card: card.id };
	let best: { box: string; side: Side; d: number } | null = null;
	for (const s of state.shapes) {
		if (s.kind !== "box") continue;
		const b = boxRect(s);
		if (p.x < b.x - near || p.x > b.x + b.w + near || p.y < b.y - near || p.y > b.y + b.h + near) continue;
		const ds: [Side, number][] = [
			["left", Math.abs(p.x - b.x)],
			["right", Math.abs(p.x - b.x - b.w)],
			["top", Math.abs(p.y - b.y)],
			["bottom", Math.abs(p.y - b.y - b.h)],
		];
		for (const [side, d] of ds) if (d <= near && (!best || d < best.d)) best = { box: s.id, side, d };
	}
	if (best) return { box: best.box, side: best.side };
	// Inside a box: its section (user, 16 Dec: cards go into a section, above or below a line, or head it).
	const home = boxAt(state.shapes, p);
	if (!home) return null;
	for (const bar of barsOf(state.shapes, home))
		for (let i = 1; i < bar.pts.length; i++) {
			const a = bar.pts[i - 1]!;
			const c = bar.pts[i]!;
			if (segDistPt(p, a, c) > near) continue;
			const horiz = Math.abs(a.y - c.y) < EPS;
			const off = near * 1.5;
			const before = sectionAt(state.shapes, home, horiz ? { x: p.x, y: a.y - off } : { x: a.x - off, y: p.y }).r;
			const after = sectionAt(state.shapes, home, horiz ? { x: p.x, y: a.y + off } : { x: a.x + off, y: p.y }).r;
			return { box: home.id, sections: [before, after], bar: bar.id };
		}
	return { box: home.id, sections: [sectionAt(state.shapes, home, p).r] };
}

/**
 * Where a card let go at `p` goes in the standard mode, as in the grid (user, 16 Dec: "the same
 * drop as the Grid mode"): beside the card under the point, on its side nearest to the point; or
 * beside the nearest card within `reach` in the same box (or outside any box), on the side the
 * point is. Null: no card near, the card stays where it is let go.
 */
export function besideAt(state: AutoState, moving: ReadonlySet<string>, p: Pt, reach: number): { target: string; side: Side } | null {
	let under: AutoCard | null = null;
	for (const c of state.cards) {
		if (moving.has(c.id)) continue;
		if (p.x >= c.x && p.x <= c.x + c.w && p.y >= c.y && p.y <= c.y + c.h && (!under || c.w * c.h < under.w * under.h)) under = c;
	}
	if (under) {
		const fx = (p.x - under.x) / Math.max(1, under.w);
		const fy = (p.y - under.y) / Math.max(1, under.h);
		const sides: [Side, number][] = [
			["left", fx],
			["right", 1 - fx],
			["top", fy],
			["bottom", 1 - fy],
		];
		sides.sort((a, b) => a[1] - b[1]);
		return { target: under.id, side: sides[0]![0] };
	}
	const home = boxAt(state.shapes, p)?.id ?? null;
	let best: { c: AutoCard; d: number; dx: number; dy: number } | null = null;
	for (const c of state.cards) {
		if (moving.has(c.id)) continue;
		if ((boxAt(state.shapes, center(c))?.id ?? null) !== home) continue;
		const dx = p.x < c.x ? p.x - c.x : p.x > c.x + c.w ? p.x - c.x - c.w : 0;
		const dy = p.y < c.y ? p.y - c.y : p.y > c.y + c.h ? p.y - c.y - c.h : 0;
		const d = Math.hypot(dx, dy);
		if (d <= reach && (!best || d < best.d)) best = { c, d, dx, dy };
	}
	if (!best) return null;
	const side: Side = Math.abs(best.dx) > Math.abs(best.dy) ? (best.dx < 0 ? "left" : "right") : best.dy < 0 ? "top" : "bottom";
	return { target: best.c.id, side };
}

/**
 * Standard mode (16 Dec 16:43): the point is on the middle of a card (not near its sides), where a
 * box with it or a child box of it is offered. The card's id, or null.
 */
export function middleOfCard(state: AutoState, moving: ReadonlySet<string>, p: Pt): string | null {
	let under: AutoCard | null = null;
	for (const c of state.cards) {
		if (moving.has(c.id)) continue;
		if (p.x >= c.x && p.x <= c.x + c.w && p.y >= c.y && p.y <= c.y + c.h && (!under || c.w * c.h < under.w * under.h)) under = c;
	}
	if (!under) return null;
	const fx = (p.x - under.x) / Math.max(1, under.w);
	const fy = (p.y - under.y) / Math.max(1, under.h);
	return fx > 0.28 && fx < 0.72 && fy > 0.28 && fy < 0.72 ? under.id : null;
}

/** A box already has a title: a card across its top border, or one in a tab on it. */
function titled(state: AutoState, box: SchemaBox, moving: ReadonlySet<string>): boolean {
	const tab = state.shapes.some((s) => s.kind === "head" && s.frame === "tab" && s.box === box.id && !!s.card && !moving.has(s.card) && state.cards.some((c) => c.id === s.card));
	return tab || state.cards.some((c) => !moving.has(c.id) && crossesRect(rectOf(c), boxRect(box)));
}

/** The options an indicator set offers for what is under the point. */
export function dropOptions(state: AutoState, hover: Hover, moving: ReadonlySet<string> = new Set(), style: DropStyle = "map", portal = false): DropOption[] {
	if ("card" in hover) {
		const t = hover.card;
		const gate: DropOption[] = portal ? [{ kind: "portal", target: t }] : [];
		if (style === "standard") return [...SIDES.map((side): DropOption => ({ kind: "beside", side, target: t })), ...gate];
		return [{ kind: "group", target: t }, { kind: "cardBox", side: "right", target: t }, ...SIDES.flatMap((side): DropOption[] => [{ kind: "child", side, target: t }, { kind: "sibling", side, target: t }]), ...gate];
	}
	if ("sections" in hover) {
		const b = state.shapes.find((s): s is SchemaBox => s.kind === "box" && s.id === hover.box);
		if (!b) return [];
		const B = boxRect(b);
		const out: DropOption[] = [];
		for (const S of hover.sections) {
			const at = center(S);
			out.push({ kind: "into", box: hover.box, at });
			if (moving.size !== 1) continue;
			// The whole top of the box: its title, in a tab; any other section: framed in its corner.
			const whole = Math.abs(S.y - B.y) < EPS && Math.abs(S.x - B.x) < EPS && Math.abs(S.w - B.w) < EPS;
			if (whole && !titled(state, b, moving)) out.push({ kind: "title", box: hover.box });
			else if (!whole) out.push({ kind: "secTitle", box: hover.box, at });
		}
		return out;
	}
	const { box, side } = hover;
	const b = state.shapes.find((s): s is SchemaBox => s.kind === "box" && s.id === box);
	const hasTitle = !!b && titled(state, b, moving);
	return [...(side === "top" && !hasTitle ? [{ kind: "title", box } as DropOption] : []), { kind: "section", side, box }, { kind: "childBox", side, box }, { kind: "siblingBox", side, box }];
}

/** A card lies across a rectangle's outline (a box's title). */
function crossesRect(c: Rect, b: Rect): boolean {
	const inX = c.x < b.x + b.w && c.x + c.w > b.x;
	const inY = c.y < b.y + b.h && c.y + c.h > b.y;
	if (!inX || !inY) return false;
	const fully = c.x >= b.x && c.y >= b.y && c.x + c.w <= b.x + b.w && c.y + c.h <= b.y + b.h;
	return !fully;
}

/** Applies a drop choice: the dropped cards' new place, the cards moved to make room, the symbols made. */
export function applyDrop(state: AutoState, movingIds: readonly string[], opt: DropOption): DropResult | null {
	const moving = state.cards.filter((c) => movingIds.includes(c.id));
	if (!moving.length) return null;
	const fixed = new Set(movingIds);
	const plan = new Plan(state, fixed);
	const M = union(moving.map(rectOf));
	const g = state.gap;
	let place: Pt | null = null;
	const bandOf = (t: Rect, axis: "x" | "y"): [number, number] => {
		// Rows move whole inside a box (its columns stay lined up); outside one, only the target's row.
		const box = plan.boxesAround(center(t))[0];
		const r = box ? boxRect(box) : t;
		return axis === "x" ? [r.y, r.y + r.h] : [r.x, r.x + r.w];
	};

	switch (opt.kind) {
		case "portal":
			return null;
		case "beside":
		case "child":
		case "sibling": {
			if (opt.kind === "beside" || (opt.kind === "child" && opt.tight)) {
				// Standard mode, as in the grid (16 Dec 16:43): the card goes right beside the target,
				// where it was let go along that side; only what it would touch moves, just enough.
				const t = plan.cards.get(opt.target);
				if (!t) return null;
				place = besidePlace(plan, t, M, opt.side, opt.at, fixed, g);
				if (opt.kind === "child") {
					const to: Rect = { x: place.x, y: place.y, w: M.w, h: M.h };
					const s = opt.side;
					const a = edgeMid(t, s, g * 0.15);
					const z = edgeMid(to, opposite(s), g * 0.15);
					// Across the part both share (straight), else between their middles.
					const tail = s === "left" || s === "right" ? { x: a.x, y: sharedMid(t.y, t.h, to.y, to.h) } : { x: sharedMid(t.x, t.w, to.x, to.w), y: a.y };
					const tip = s === "left" || s === "right" ? { x: z.x, y: tail.y } : { x: tail.x, y: z.y };
					const dir = unit(tail, tip);
					plan.shapes.push({ id: state.newId(), kind: "conseq", form: "arrow", pts: [tail, tip], toward: { x: tip.x + dir.x * g * 0.15, y: tip.y + dir.y * g * 0.15 }, look: AUTO_LOOK, thin: true } as SchemaConseq);
				}
				break;
			}
			const t0 = plan.cards.get(opt.target);
			if (!t0) return null;
			// A tight child (user, 16 Dec 16:01): as close as a sibling, with a small arrow between them.
			const far = opt.kind === "child" && !opt.tight ? 3 * g : g;
			const s = opt.side;
			const axis = s === "left" || s === "right" ? "x" : "y";
			const size = axis === "x" ? M.w : M.h;
			if (s === "right" || s === "bottom") {
				const end = axis === "x" ? t0.x + t0.w : t0.y + t0.h;
				plan.insertSpace(axis, end + EPS, size + far, bandOf(t0, axis));
			} else {
				// The target and what follows it make room; the dropped cards take its place.
				plan.insertSpace(axis, (axis === "x" ? t0.x : t0.y) - EPS, size + far, bandOf(t0, axis));
			}
			const t = plan.cards.get(opt.target)!;
			const cx = t.x + t.w / 2 - M.w / 2;
			const cy = t.y + t.h / 2 - M.h / 2;
			const alignX = opt.kind === "child" && !opt.tight ? cx : t.x;
			const alignY = opt.kind === "child" && !opt.tight ? cy : t.y;
			place =
				s === "right" ? { x: t.x + t.w + far, y: alignY } : s === "left" ? { x: t.x - far - M.w, y: alignY } : s === "bottom" ? { x: alignX, y: t.y + t.h + far } : { x: alignX, y: t.y - far - M.h };
			// Mind map mode (16 Dec 15:49): the view draws a real connector instead of an arrow sign.
			if (opt.kind === "child" && !opt.connector) {
				const to: Rect = { x: place.x, y: place.y, w: M.w, h: M.h };
				const inset = opt.tight ? g * 0.15 : g * 0.35;
				const a = edgeMid(t, s, inset);
				const z = edgeMid(to, opposite(s), inset);
				// Straight across when the two lie side by side.
				const tail = s === "left" || s === "right" ? { x: a.x, y: (a.y + z.y) / 2 } : { x: (a.x + z.x) / 2, y: a.y };
				const tip = s === "left" || s === "right" ? { x: z.x, y: tail.y } : { x: tail.x, y: z.y };
				const dir = unit(tail, tip);
				const head = opt.tight ? g * 0.15 : g * 0.3;
				const arrow: SchemaConseq = { id: state.newId(), kind: "conseq", form: "arrow", pts: [tail, tip], toward: { x: tip.x + dir.x * head, y: tip.y + dir.y * head }, look: AUTO_LOOK, ...(opt.tight ? { thin: true } : {}) };
				plan.shapes.push(arrow);
			}
			// Two cards put together outside any box: the box is born with them (user, 16 Dec).
			if (!plan.boxesAround(center(t)).length) {
				const R = pad(union([t, { x: place.x, y: place.y, w: M.w, h: M.h }]), g);
				const box: SchemaBox = { id: state.newId(), kind: "box", form: "rect", pts: rectPoly(R), look: AUTO_LOOK, fit: true };
				plan.clear(R, new Set([opt.target, ...movingIds]), g, box.id);
				plan.shapes.push(box);
			}
			break;
		}
		case "group": {
			const t0 = plan.cards.get(opt.target);
			if (!t0) return null;
			const pd = g;
			const around = plan.boxesAround(center(t0))[0];
			if (around) {
				// Inside a box (user, 15 Dec 21:00): a sub-group set apart by level-2 bars from the box's borders.
				place = subGroup(plan, state, around, opt.target, M, opt.side === "right");
				if (!place) return null;
				break;
			}
			// Beside the target, as in the grid: only what is in the way moves (16 Dec 16:43).
			const t = t0;
			place = besidePlace(plan, t, M, opt.side ?? "bottom", undefined, fixed, g);
			const keep = new Set([opt.target, ...movingIds]);
			const R2 = pad(union([t, { x: place.x, y: place.y, w: M.w, h: M.h }]), pd);
			const box: SchemaBox = { id: state.newId(), kind: "box", form: "rect", pts: rectPoly(R2), look: AUTO_LOOK, fit: true };
			plan.clear(R2, keep, g, box.id);
			plan.shapes.push(box);
			break;
		}
		case "title": {
			// In a tab on the box's top border, at its left (user, 15 Dec drawing): the box stays as it is.
			const box = plan.box(opt.box);
			if (!box) return null;
			const b = boxRect(box);
			const tp = titlePad(g);
			place = { x: b.x + tp, y: b.y - M.h - tp };
			const tab: Rect = { x: b.x, y: place.y - tp, w: M.w + 2 * tp, h: M.h + 2 * tp };
			plan.clear(tab, fixed, g, box.id);
			plan.shapes = plan.shapes.filter((x) => !(x.kind === "head" && x.frame === "tab" && x.box === box.id));
			plan.shapes.push({ id: state.newId(), kind: "head", frame: "tab", box: box.id, card: movingIds[0]!, at: { ...place }, look: AUTO_LOOK } as SchemaHead);
			break;
		}
		case "into": {
			// Into a section (above or below a line): after its last card, in its last row.
			const box = plan.box(opt.box);
			if (!box) return null;
			const S = sectionAt(plan.shapes, box, opt.at).r;
			const inS = [...plan.cards.values()].filter((c) => {
				const m = center(c);
				return m.x > S.x && m.x < S.x + S.w && m.y > S.y && m.y < S.y + S.h && plan.boxesAround(m)[0]?.id === box.id;
			});
			// Let go next to a card of the section (16 Dec: under a card it went to the right): right
			// beside that card, on the side it was let go.
			if (opt.near && inS.length) {
				const ids = new Set([...plan.cards].filter(([, r]) => inS.includes(r)).map(([id]) => id));
				const only: AutoState = { ...state, cards: state.cards.filter((c) => fixed.has(c.id) || ids.has(c.id)) };
				const at = besideAt(only, fixed, opt.near, Infinity);
				if (at) return applyDrop(state, movingIds, { kind: "beside", ...at });
			}
			if (!inS.length) {
				place = { x: S.x + g, y: S.y + g };
				plan.insertSpace("y", S.y + g / 2, M.h + g, [S.x, S.x + S.w]);
				break;
			}
			const lastTop = Math.max(...inS.map((c) => c.y));
			const row = inS.filter((c) => c.y + c.h > lastTop + EPS);
			const last = row.sort((a, b) => a.x + a.w - (b.x + b.w))[row.length - 1]!;
			plan.insertSpace("x", last.x + last.w + EPS, M.w + g, [last.y, last.y + last.h]);
			place = { x: last.x + last.w + g, y: last.y };
			break;
		}
		case "secTitle": {
			// The section's title, framed in its top-left corner: its cards go down to make room.
			const box = plan.box(opt.box);
			if (!box) return null;
			const sec = sectionAt(plan.shapes, box, opt.at);
			const S = sec.r;
			const tp = titlePad(g);
			// The line's level tag (just under it) stays; the section's cards go down.
			plan.insertSpace("y", S.y + g * 0.8, M.h + 2 * tp + g * 0.5, [S.x + EPS, S.x + S.w - EPS]);
			// In line with the section's cards (their column), just under the line.
			place = { x: S.x + g, y: S.y + tp };
			// Its level tag moves right of the title's frame (not over the card).
			const top = sec.top && plan.shapes.find((x): x is SchemaBar => x.id === sec.top!.id);
			if (top?.tags?.length) plan.setShape({ ...top, tags: top.tags.map((tg) => (tg.at.y > S.y && tg.at.y < S.y + g * 0.8 ? { ...tg, at: { x: place!.x + M.w + tp + g * 0.7, y: tg.at.y } } : tg)) });
			plan.shapes = plan.shapes.filter((x) => !(x.kind === "head" && x.card === movingIds[0]));
			plan.shapes.push({ id: state.newId(), kind: "head", frame: "corner", card: movingIds[0]!, at: { ...place }, look: AUTO_LOOK } as SchemaHead);
			break;
		}
		case "section": {
			const box = plan.box(opt.box);
			if (!box) return null;
			const b = boxRect(box);
			const s = opt.side;
			const axis = s === "left" || s === "right" ? "x" : "y";
			const delta = (axis === "x" ? M.w : M.h) + 2 * g;
			const band: [number, number] = axis === "x" ? [b.y, b.y + b.h] : [b.x, b.x + b.w];
			const titleCards = [...plan.cards.entries()].filter(([, c]) => crossesRect(c, b) && c.y < b.y + EPS + c.h).map(([id]) => id);
			const titleBottom = Math.max(b.y, ...titleCards.map((id) => plan.cards.get(id)!.y + plan.cards.get(id)!.h));
			// The box grows outward on that side; what is past it moves away; nothing inside reflows.
			if (s === "right" || s === "bottom") {
				const edge = axis === "x" ? b.x + b.w : b.y + b.h;
				plan.insertSpace(axis, edge + EPS, delta, band);
				plan.setShape(mapShape(plan.box(opt.box)!, (p) => (Math.abs(p[axis] - edge) < EPS ? { ...p, [axis]: p[axis] + delta } : p)));
				const bar: Pt[] = axis === "x" ? [{ x: edge, y: b.y }, { x: edge, y: b.y + b.h }] : [{ x: b.x, y: edge }, { x: b.x + b.w, y: edge }];
				plan.shapes.push({ id: state.newId(), kind: "bar", pts: bar } as SchemaBar);
				place = axis === "x" ? { x: edge + g, y: titleBottom + g } : { x: b.x + g, y: edge + g };
			} else {
				const edge = axis === "x" ? b.x : b.y;
				plan.insertSpace(axis, edge - EPS, delta, band, -1);
				plan.setShape(mapShape(plan.box(opt.box)!, (p) => (Math.abs(p[axis] - edge) < EPS ? { ...p, [axis]: p[axis] - delta } : p)));
				// A title on the top border goes up with it.
				if (s === "top") for (const id of titleCards) {
					plan.cards.get(id)!.y -= delta;
					plan.moved.add(id);
				}
				const nb = boxRect(plan.box(opt.box)!);
				const bar: Pt[] = axis === "x" ? [{ x: edge, y: nb.y }, { x: edge, y: nb.y + nb.h }] : [{ x: nb.x, y: edge }, { x: nb.x + nb.w, y: edge }];
				plan.shapes.push({ id: state.newId(), kind: "bar", pts: bar } as SchemaBar);
				const tb = s === "top" ? Math.max(nb.y, ...titleCards.map((id) => plan.cards.get(id)!.y + plan.cards.get(id)!.h)) : titleBottom;
				place = axis === "x" ? { x: nb.x + g, y: tb + g } : { x: nb.x + g, y: tb + g };
			}
			break;
		}
		case "childBox":
		case "siblingBox": {
			const box = plan.box(opt.box);
			if (!box) return null;
			place = boxBeside(plan, state, boxRect(box), opt.side, M, box.id, opt.kind === "childBox" ? box.id : null);
			break;
		}
		case "cardBox": {
			// A child box of a card (16 Dec 16:43): a new box beside it, linked from the card.
			const t = plan.cards.get(opt.target);
			if (!t) return null;
			place = boxBeside(plan, state, t, opt.side, M, null, opt.target);
			break;
		}
	}
	if (!place) return null;
	const moves = new Map<string, Pt>();
	for (const id of plan.moved) {
		const r = plan.cards.get(id);
		if (r) moves.set(id, { x: r.x, y: r.y });
	}
	for (const c of moving) moves.set(c.id, { x: place.x + (c.x - M.x), y: place.y + (c.y - M.y) });
	// Boxes fit what they now hold; bars the cards now sit on step round them.
	const final = state.cards.map((c) => ({ ...rectOf(c), ...(moves.get(c.id) ?? {}) }));
	plan.shapes = fitBoxes(final, plan.shapes, g) ?? plan.shapes;
	plan.shapes = adaptBars(final, plan.shapes, g) ?? plan.shapes;
	// Box titles stay in their tab, at the top left of their box.
	for (const [id, at] of tabMoves(final.map((c, i) => ({ ...c, id: state.cards[i]!.id })), plan.shapes, g)) {
		moves.set(id, at);
		if (fixed.has(id)) place = { x: at.x - (moving.find((c) => c.id === id)!.x - M.x), y: at.y - (moving.find((c) => c.id === id)!.y - M.y) };
	}
	return { moves, shapes: plan.shapes, placed: { x: place.x, y: place.y, w: M.w, h: M.h } };
}

/** The middle of the part two spans share (or between them when they share none). */
function sharedMid(a: number, al: number, b: number, bl: number): number {
	const lo = Math.max(a, b);
	const hi = Math.min(a + al, b + bl);
	return hi > lo ? (lo + hi) / 2 : (a + al / 2 + b + bl / 2) / 2;
}

/**
 * Standard mode, as in the grid (user, 16 Dec 16:43): the dropped cards (bounds `M`) right beside
 * `t` on side `side`, at the usual distance. Along that side they stay where they were let go
 * (`at`), snapped to the target's edges or under/over the cards already there when near them, so
 * several small cards stack beside a tall one. A free spot near there is taken; only when there is
 * none do the cards in the way move, just enough (`pushChain`), never whole rows.
 */
function besidePlace(plan: Plan, t: Rect, M: Rect, side: Side, at: Pt | undefined, keep: ReadonlySet<string>, g: number): Pt {
	const across = side === "left" || side === "right";
	const main = side === "right" ? t.x + t.w + g : side === "left" ? t.x - g - M.w : side === "bottom" ? t.y + t.h + g : t.y - g - M.h;
	const tl = across ? t.y : t.x;
	const tlen = across ? t.h : t.w;
	const len = across ? M.h : M.w;
	let v = at ? (across ? at.y : at.x) - len / 2 : tl;
	// Beside the target: sharing at least a bit of its side.
	v = Math.min(tl + tlen - g, Math.max(tl - len + g, v));
	const mk = (u: number): Rect => (across ? { x: main, y: u, w: M.w, h: M.h } : { x: u, y: main, w: M.w, h: M.h });
	// Snaps: the target's start and end, and just past the cards already on that side.
	const snaps = [tl, tl + tlen - len];
	const lane = mk(v);
	for (const c of plan.cards.values()) {
		if (c === t) continue;
		const inLane = across ? c.x < lane.x + lane.w && c.x + c.w > lane.x : c.y < lane.y + lane.h && c.y + c.h > lane.y;
		if (!inLane) continue;
		const cl = across ? c.y : c.x;
		const cw = across ? c.h : c.w;
		snaps.push(cl + cw + g, cl - g - len, cl);
	}
	let best = Infinity;
	let snapped = v;
	for (const sv of snaps)
		if (Math.abs(sv - v) < Math.min(best, g * 1.5)) {
			best = Math.abs(sv - v);
			snapped = sv;
		}
	const want = mk(snapped);
	const ids = new Set([...keep, ...[...plan.cards].filter(([, c]) => c === t).map(([id]) => id)]);
	const free = plan.slide(want, across ? "y" : "x", tl - len + g, tl + tlen - g, ids);
	if (free) return { x: free.x, y: free.y };
	plan.pushChain(want, across ? "x" : "y", side === "right" || side === "bottom" ? 1 : -1, ids);
	return { x: want.x, y: want.y };
}

/**
 * A new box for the dropped cards beside `b` (a box or a card) on side `s`, at the first free spot
 * near it, like a mind map (15 Dec 21:00); linked from `from` when it is a child box. Returns where
 * the cards go.
 */
function boxBeside(plan: Plan, state: AutoState, b: Rect, s: Side, M: Rect, ownId: string | null, from: string | null): Pt {
	const g = state.gap;
	const W = M.w + 2 * g;
	const H = M.h + 2 * g;
	const far = 4 * g;
	const at = (side: Side, shift: number): Rect => {
		const across = side === "left" || side === "right";
		const r: Rect = side === "right" ? { x: b.x + b.w + far, y: b.y, w: W, h: H } : side === "left" ? { x: b.x - far - W, y: b.y, w: W, h: H } : side === "bottom" ? { x: b.x, y: b.y + b.h + far, w: W, h: H } : { x: b.x, y: b.y - far - H, w: W, h: H };
		return across ? { ...r, y: r.y + shift } : { ...r, x: r.x + shift };
	};
	const taken = (r: Rect) => [...plan.cards.values()].some((c) => overlaps(c, r, g)) || plan.shapes.some((x) => x.kind === "box" && x.id !== ownId && overlaps(boxRect(x), r, g) && !inside(x.pts, center(r)));
	// Like a mind map (15 Dec 21:00): the first free spot near the side asked, sliding along it
	// (then round the other sides), so nothing has to move; boxes moved by hand stay where they are.
	let nb = at(s, 0);
	if (taken(nb)) {
		const order: Side[] = [s, ...SIDES.filter((x) => x !== s && x !== opposite(s)), opposite(s)];
		let found: Rect | null = null;
		for (const side of order) {
			const step = (side === "left" || side === "right" ? H : W) + far;
			for (let k = 0; k <= 6 && !found; k++)
				for (const sign of k ? [1, -1] : [1]) {
					const r = at(side, sign * k * step);
					if (!taken(r)) {
						found = r;
						break;
					}
				}
			if (found) break;
		}
		if (found) nb = found;
	}
	const id = state.newId();
	const nbox: SchemaBox = { id, kind: "box", form: "rect", pts: rectPoly(nb), look: AUTO_LOOK, fit: true };
	const busy = taken(nb);
	if (busy) {
		// Room beside the box: what is past it on that side moves away.
		const axis = s === "left" || s === "right" ? "x" : "y";
		const band: [number, number] = axis === "x" ? [nb.y, nb.y + nb.h] : [nb.x, nb.x + nb.w];
		const edge = s === "right" ? b.x + b.w : s === "left" ? b.x : s === "bottom" ? b.y + b.h : b.y;
		plan.insertSpace(axis, edge + (s === "right" || s === "bottom" ? EPS : -EPS), (axis === "x" ? W : H) + far, band, s === "right" || s === "bottom" ? 1 : -1);
	}
	plan.shapes.push(nbox);
	const place = { x: nb.x + g, y: nb.y + g };
	if (!!from) {
		// From the side of the box the new one went to.
		const cn = center(nb);
		const ds = cn.x >= b.x + b.w ? "right" : cn.x <= b.x ? "left" : cn.y >= b.y + b.h ? "bottom" : "top";
		const a = edgeMid(b, ds, 0);
		const z = edgeMid(nb, opposite(ds), 0);
		const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
		let pts: Pt[];
		if (ds === "left" || ds === "right") {
			const y = clamp(z.y, b.y + g, b.y + b.h - g);
			const mx = (a.x + z.x) / 2;
			pts = Math.abs(y - z.y) < EPS ? [{ x: a.x, y }, z] : [{ x: a.x, y }, { x: mx, y }, { x: mx, y: z.y }, z];
		} else {
			const x = clamp(z.x, b.x + g, b.x + b.w - g);
			const my = (a.y + z.y) / 2;
			pts = Math.abs(x - z.x) < EPS ? [{ x, y: a.y }, z] : [{ x, y: a.y }, { x, y: my }, { x: z.x, y: my }, z];
		}
		plan.shapes.push({ id: state.newId(), kind: "link", from: from!, to: [id], pts, look: AUTO_LOOK } as SchemaLink);
	}
	return place;
}

/**
 * Cards dropped as "group" on a card inside a box: the target's row splits into what is before the
 * target, the sub-group (target + dropped cards) and what is after it, one above the other, with a
 * bar from border to border between them in the sub-group look (level 2 by default). Order kept.
 */
function subGroup(plan: Plan, state: AutoState, around: SchemaBox, target: string, M: Rect, beside: boolean): Pt | null {
	const g = state.gap;
	const t = plan.cards.get(target);
	if (!t) return null;
	const inBox = (c: Rect) => inside(around.pts, center(c)) && !plan.boxesAround(center(c)).some((b) => b.id !== around.id && area(b.pts) < area(around.pts));
	const row = [...plan.cards.entries()].filter(([, c]) => inBox(c) && c.y < t.y + t.h && c.y + c.h > t.y);
	const before = row.filter(([id, c]) => id !== target && c.x + c.w / 2 < t.x + t.w / 2);
	const after = row.filter(([id, c]) => id !== target && c.x + c.w / 2 >= t.x + t.w / 2);
	const y0 = Math.min(...row.map(([, c]) => c.y));
	const rowBottom = Math.max(...row.map(([, c]) => c.y + c.h));
	const left = Math.min(...row.map(([, c]) => c.x));
	const hOf = (cs: [string, Rect][]) => (cs.length ? Math.max(...cs.map(([, c]) => c.y + c.h)) - Math.min(...cs.map(([, c]) => c.y)) : 0);
	const beforeBottom = before.length ? Math.max(...before.map(([, c]) => c.y + c.h)) : y0;
	const sy = before.length ? beforeBottom + 2 * g : y0;
	const H = beside ? Math.max(t.h, M.h) : t.h + g + M.h;
	const ay = sy + H + 2 * g;
	const newBottom = after.length ? ay + hOf(after) : sy + H;
	const b0 = boxRect(around);
	plan.insertSpace("y", rowBottom + EPS, newBottom - rowBottom + (after.length ? 0 : g), [b0.x, b0.x + b0.w]);
	// The sub-group: the target at the row's start, the dropped cards below it (or beside it).
	t.x = left;
	t.y = sy;
	plan.moved.add(target);
	const place = beside ? { x: left + t.w + g, y: sy } : { x: left, y: sy + t.h + g };
	if (after.length) {
		const ax = Math.min(...after.map(([, c]) => c.x));
		const atop = Math.min(...after.map(([, c]) => c.y));
		for (const [id, c] of after) {
			c.x += left - ax;
			c.y += ay - atop;
			plan.moved.add(id);
		}
	}
	// The box widens when the sub-group row is wider than it.
	const need = place.x + M.w + g - (b0.x + b0.w);
	if (need > 0) plan.insertSpace("x", b0.x + b0.w - EPS, need, [b0.y, b0.y + b0.h + newBottom - rowBottom + g]);
	const b = boxRect(plan.box(around.id) ?? around);
	const look = state.sub ?? DEFAULT_PRESETS[1]!;
	const level = levelAt(plan.shapes, center(t)) + 1;
	const bar = (y: number): SchemaBar => {
		const made = applyPreset({ id: state.newId(), kind: "bar", pts: [{ x: b.x, y }, { x: b.x + b.w, y }] }, look, g) as SchemaBar;
		// Its look follows its level (blue for a sub-group of a first box).
		const { color: _c, width: _w, ...rest } = made;
		return { ...rest, look: AUTO_LOOK, tags: [{ level, at: made.tags?.[0]?.at ?? { x: b.x, y } }] };
	};
	const top = before.length ? beforeBottom + g : sy - g / 2;
	const bottom = sy + H + (after.length ? g : g / 2);
	const upper = bar(top);
	// The level tag hangs into the sub-group, under its upper bar.
	if (upper.tags) upper.tags = upper.tags.map((x) => ({ ...x, at: { x: b.x + g * 0.7, y: top + g * 0.45 } }));
	plan.shapes.push(upper);
	// A lower bar only when cards follow (its tag hangs up into the sub-group: what is under it is not in it).
	if (after.length) {
		const lower = bar(bottom);
		if (lower.tags) lower.tags = lower.tags.map((x) => ({ ...x, at: { x: b.x + g * 0.7, y: bottom - g * 0.45 } }));
		plan.shapes.push(lower);
	}
	return place;
}

/**
 * A sub-section round selected cards inside a box (16 Dec 15:49): no card moves. A line of the next
 * level goes just above the first of them and, when cards follow, one just after the last; each
 * steps round the cards of a row it shares with cards outside the sub-section, at right angles,
 * through the middle of the gaps. Null when the cards are not all in one box.
 */
export function subSection(state: AutoState, ids: readonly string[]): DropResult | null {
	const g = state.gap;
	const sel = state.cards.filter((c) => ids.includes(c.id));
	if (!sel.length) return null;
	const home = boxAt(state.shapes, center(sel[0]!));
	if (!home || sel.some((c) => boxAt(state.shapes, center(c))?.id !== home.id)) return null;
	const B = boxRect(home);
	const all = state.cards.filter((c) => boxAt(state.shapes, center(c))?.id === home.id && !crossesRect(rectOf(c), B));
	// Rows, top to bottom; each row left to right.
	const rows: AutoCard[][] = [];
	for (const c of [...all].sort((a, b) => a.y - b.y)) {
		const row = rows.find((r) => r.some((x) => c.y < x.y + x.h - EPS && c.y + c.h > x.y + EPS));
		if (row) row.push(c);
		else rows.push([c]);
	}
	for (const r of rows) r.sort((a, b) => a.x - b.x);
	rows.sort((a, b) => Math.min(...a.map((c) => c.y)) - Math.min(...b.map((c) => c.y)));
	const order = rows.flat();
	const chosen = new Set(ids);
	const first = order.findIndex((c) => chosen.has(c.id));
	let last = -1;
	order.forEach((c, i) => chosen.has(c.id) && (last = i));
	if (first < 0) return null;
	const rowOf = (c: AutoCard) => rows.findIndex((r) => r.includes(c));
	const top = (r: AutoCard[]) => Math.min(...r.map((c) => c.y));
	const bottom = (r: AutoCard[]) => Math.max(...r.map((c) => c.y + c.h));
	// The middle of the gap above / below a row (or half a gap inside the border).
	// `f`: where in the gap (0 = just under the upper row). The upper line's step runs a little higher
	// in a gap than the lower line's, so the sub-section between them stays one piece.
	const above = (i: number, f = 0.5) => (i > 0 ? bottom(rows[i - 1]!) + f * (top(rows[i]!) - bottom(rows[i - 1]!)) : (B.y + top(rows[i]!)) / 2);
	const below = (i: number, f = 0.5) => (i < rows.length - 1 ? bottom(rows[i]!) + f * (top(rows[i + 1]!) - bottom(rows[i]!)) : (bottom(rows[i]!) + B.y + B.h) / 2);
	const level = levelAt(state.shapes, center(order[first]!)) + 1;
	const shapes = [...state.shapes];
	const line = (pts: Pt[], tagAt: Pt): SchemaBar => ({ id: state.newId(), kind: "bar", pts, look: AUTO_LOOK, tags: [{ level, at: tagAt }] } as SchemaBar);
	// Above the first: straight, or stepping down under the cards before it in its row.
	{
		const F = order[first]!;
		const i = rowOf(F);
		const yT = above(i);
		const before = rows[i]!.filter((c) => c.x + c.w <= F.x + EPS);
		if (!before.length) shapes.push(line([{ x: B.x, y: yT }, { x: B.x + B.w, y: yT }], { x: B.x + g * 0.7, y: yT + g * 0.45 }));
		else {
			const xs = (Math.max(...before.map((c) => c.x + c.w)) + F.x) / 2;
			const yB = below(i, 0.35);
			shapes.push(line([{ x: B.x, y: yB }, { x: xs, y: yB }, { x: xs, y: yT }, { x: B.x + B.w, y: yT }], { x: xs + g * 0.7, y: yT + g * 0.45 }));
		}
	}
	// After the last, when cards follow: its tag hangs up (what is under it is not in it).
	if (last < order.length - 1) {
		const L = order[last]!;
		const i = rowOf(L);
		const yB = below(i);
		const after = rows[i]!.filter((c) => c.x >= L.x + L.w - EPS && !chosen.has(c.id));
		if (!after.length) shapes.push(line([{ x: B.x, y: yB }, { x: B.x + B.w, y: yB }], { x: B.x + g * 0.7, y: yB - g * 0.45 }));
		else {
			const xs = (L.x + L.w + Math.min(...after.map((c) => c.x))) / 2;
			const yT = above(i, 0.65);
			shapes.push(line([{ x: B.x, y: yB }, { x: xs, y: yB }, { x: xs, y: yT }, { x: B.x + B.w, y: yT }], { x: B.x + g * 0.7, y: yB - g * 0.45 }));
		}
	}
	return { moves: new Map(), shapes, placed: union(sel.map(rectOf)) };
}

/**
 * Selected cards grouped (user, 15 Dec 21:00: multi-select "Group" = same level): side by side in
 * reading order, beside the first of them, in a box of their own (inside a box: a sub-group between
 * level-2 bars). Same rules as dropping them on the first card's "Box with this".
 */
export function groupCards(state: AutoState, ids: readonly string[]): DropResult | null {
	const sel = state.cards.filter((c) => ids.includes(c.id));
	if (sel.length < 2) return null;
	// Inside a box: a sub-section round them where they are (16 Dec 15:49: no card moves).
	const sub = subSection(state, ids);
	if (sub) return sub;
	const rowOf = (a: AutoCard, b: AutoCard) => Math.abs(a.y + a.h / 2 - (b.y + b.h / 2)) < Math.min(a.h, b.h) / 2;
	const sorted = [...sel].sort((a, b) => (rowOf(a, b) ? a.x - b.x : a.y - b.y));
	const [first, ...rest] = sorted;
	// The others lined up in a row (their relative place is what the drop keeps).
	let x = 0;
	const lined = new Map<string, AutoCard>();
	for (const c of rest) {
		lined.set(c.id, { ...c, x, y: 0 });
		x += c.w + state.gap;
	}
	const tmp: AutoState = { ...state, cards: state.cards.map((c) => lined.get(c.id) ?? c) };
	return applyDrop(tmp, rest.map((c) => c.id), { kind: "group", target: first!.id, side: "right" });
}

function opposite(s: Side): Side {
	return s === "left" ? "right" : s === "right" ? "left" : s === "top" ? "bottom" : "top";
}

function edgeMid(r: Rect, s: Side, off: number): Pt {
	switch (s) {
		case "left":
			return { x: r.x - off, y: r.y + r.h / 2 };
		case "right":
			return { x: r.x + r.w + off, y: r.y + r.h / 2 };
		case "top":
			return { x: r.x + r.w / 2, y: r.y - off };
		case "bottom":
			return { x: r.x + r.w / 2, y: r.y + r.h + off };
	}
}

function unit(a: Pt, b: Pt): Pt {
	const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
	return { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
}

// ------------------------------------------------------------------------------------- symbols

/** The lines bars end on: boxes, other bars, pages. */
export function outlinesOf(shapes: readonly SchemaShape[], sheets: readonly Rect[]): Pt[][] {
	const out: Pt[][] = [];
	for (const s of shapes) {
		if (s.kind === "box") out.push([...s.pts, s.pts[0]!]);
		else if (s.kind === "bar") out.push(s.pts);
	}
	for (const r of sheets) {
		const p = rectPoly(r);
		out.push([...p, p[0]!]);
	}
	return out;
}

/**
 * The symbol a palette item makes when let go at `p`, fitted to the cards around: a bar runs along
 * the gap it is dropped in, with right-angled steps where the cards on each side are not lined up
 * (from border to border for a full bar, along the cards for a short one); dots, arrows and braces
 * go between the cards nearest to the point. Null: nothing it fits there.
 */
export function placeSymbol(state: AutoState, kind: SymbolKind, p: Pt, sheets: readonly Rect[], preset?: SchemaPreset): SchemaShape | null {
	const g = state.gap;
	const id = state.newId();
	const cards = state.cards.map(rectOf);
	const box = boxAt(state.shapes, p);
	const inZone = (c: Rect) => (box ? inside(box.pts, center(c)) : !boxAt(state.shapes, center(c)));
	const zone = cards.filter(inZone);
	const look = preset ? { look: preset.id, ...(preset.color ? { color: preset.color } : {}), width: preset.width } : {};
	switch (kind) {
		case "box": {
			const w = Math.max(g * 12, ...cards.map((c) => c.w * 2));
			const h = Math.max(g * 8, ...cards.map((c) => c.h * 3));
			return { id, kind: "box", form: "rect", pts: rectPoly({ x: p.x - w / 2, y: p.y - h / 2, w, h }), ...look };
		}
		case "head": {
			const c = cards.find((r) => p.x >= r.x - g && p.x <= r.x + r.w + g && p.y >= r.y && p.y <= r.y + r.h);
			const cid = c && state.cards.find((x) => x.x === c.x && x.y === c.y)?.id;
			if (!c) return null;
			return { id, kind: "head", at: { x: c.x - g * 0.6, y: c.y + c.h / 2 }, ...(cid ? { card: cid } : {}), ...look } as SchemaHead;
		}
		case "bar":
		case "short": {
			const horiz = gapAxis(zone, p) === "y";
			const route = routeBar(zone, p, horiz, g);
			let pts: Pt[];
			if (kind === "bar") {
				// Border to border: the box it is in, else the page; on the endless paper, as long as the cards around plus a gap.
				const sheet = sheets.find((r) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h);
				pts = box || sheet ? snapBarEnds(route, outlinesOf(state.shapes, sheet ? [sheet] : []), Infinity) : stretch(route, zone, horiz, g * 2);
			} else pts = route;
			const bar: SchemaBar = { id, kind: "bar", pts, ...look } as SchemaBar;
			if (preset?.level) bar.tags = [{ level: preset.level, at: tagSpot(pts, horiz, g) }];
			return bar;
		}
		case "bracket": {
			// Under the row of cards just above the point (or beside the column just left of it).
			const horiz = gapAxis(zone, p) === "y";
			const held = zone.filter((c) => (horiz ? c.y + c.h <= p.y + g && c.y + c.h >= p.y - 3 * g : c.x + c.w <= p.x + g && c.x + c.w >= p.x - 3 * g));
			const near = held.length ? held : zone.filter((c) => (horiz ? Math.abs(c.x + c.w / 2 - p.x) < c.w : Math.abs(c.y + c.h / 2 - p.y) < c.h)).slice(0, 1);
			const span = near.length ? union(near) : { x: p.x - 3 * g, y: p.y - 3 * g, w: 6 * g, h: 6 * g };
			const line = horiz ? Math.max(...near.map((c) => c.y + c.h), p.y - g) + g * 0.5 : Math.max(...near.map((c) => c.x + c.w), p.x - g) + g * 0.5;
			const pts = horiz ? [{ x: span.x, y: line }, { x: span.x + span.w, y: line }] : [{ x: line, y: span.y }, { x: line, y: span.y + span.h }];
			return { id, kind: "dots", bracket: true, pts, ...(preset?.level ? { level: preset.level } : {}), ...look } as SchemaDots;
		}
		case "dots": {
			const [a, b] = nearestPair(zone, p);
			if (!a || !b) return { id, kind: "dots", pts: [-g, 0, g].map((d) => ({ x: p.x + d, y: p.y })), ...look } as SchemaDots;
			const from = edgeToward(a, center(b));
			const to = edgeToward(b, center(a));
			return { id, kind: "dots", pts: [0.25, 0.5, 0.75].map((t) => ({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t })), ...look } as SchemaDots;
		}
		case "arrow":
		case "conseq":
		case "brace": {
			const horiz = gapAxis(zone, p) === "y";
			// What the sign follows: the cards just before the gap (above it, or left of it).
			const before = zone.filter((c) => (horiz ? c.y + c.h <= p.y + EPS && c.x < p.x + 4 * g && c.x + c.w > p.x - 4 * g : c.x + c.w <= p.x + EPS && c.y < p.y + 4 * g && c.y + c.h > p.y - 4 * g));
			const after = zone.filter((c) => (horiz ? c.y >= p.y - EPS : c.x >= p.x - EPS));
			const lastBefore = horiz ? Math.max(...before.map((c) => c.y + c.h), p.y - 2 * g) : Math.max(...before.map((c) => c.x + c.w), p.x - 2 * g);
			const nearAfter = after.filter((c) => (horiz ? c.x < p.x + 4 * g && c.x + c.w > p.x - 4 * g : c.y < p.y + 4 * g && c.y + c.h > p.y - 4 * g));
			const firstAfter = horiz ? Math.min(...nearAfter.map((c) => c.y), lastBefore + 3 * g) : Math.min(...nearAfter.map((c) => c.x), lastBefore + 3 * g);
			const a0 = lastBefore + (firstAfter - lastBefore) * 0.2;
			const a1 = lastBefore + (firstAfter - lastBefore) * 0.8;
			if (kind === "arrow") {
				const pts = horiz ? [{ x: p.x, y: a0 }, { x: p.x, y: a1 }] : [{ x: a0, y: p.y }, { x: a1, y: p.y }];
				const tip = pts[1]!;
				return { id, kind: "conseq", form: "arrow", pts, toward: horiz ? { x: tip.x, y: tip.y + g * 0.3 } : { x: tip.x + g * 0.3, y: tip.y }, ...look } as SchemaConseq;
			}
			const span = before.length ? union(before) : { x: p.x - 3 * g, y: p.y - 3 * g, w: 6 * g, h: 6 * g };
			const mid = (lastBefore + firstAfter) / 2;
			const pts = horiz ? [{ x: span.x, y: mid }, { x: span.x + span.w, y: mid }] : [{ x: mid, y: span.y }, { x: mid, y: span.y + span.h }];
			const m = { x: (pts[0]!.x + pts[1]!.x) / 2, y: (pts[0]!.y + pts[1]!.y) / 2 };
			return { id, kind: "conseq", form: kind === "brace" ? "brace" : "bar", pts, toward: horiz ? { x: m.x, y: m.y + g } : { x: m.x + g, y: m.y }, ...look } as SchemaConseq;
		}
	}
	return null;
}

/** Which way the gap at a point runs between the cards: "y" = cards above and below (a bar across). */
function gapAxis(cards: readonly Rect[], p: Pt): "x" | "y" {
	const dist = (axis: "x" | "y") => {
		let best = Infinity;
		for (const c of cards) {
			const inCol = axis === "y" ? p.x >= c.x && p.x <= c.x + c.w : p.y >= c.y && p.y <= c.y + c.h;
			if (!inCol) continue;
			const d = axis === "y" ? Math.min(Math.abs(p.y - c.y), Math.abs(p.y - c.y - c.h)) : Math.min(Math.abs(p.x - c.x), Math.abs(p.x - c.x - c.w));
			best = Math.min(best, d);
		}
		return best;
	};
	const dy = dist("y");
	const dx = dist("x");
	if (dy === Infinity && dx === Infinity) return "y";
	return dy <= dx ? "y" : "x";
}

/**
 * The bar along a gap: cards before the line (above it, or left of it) stay on one side, the rest on
 * the other; where they are not lined up the bar steps around them at right angles.
 */
export function routeBar(cards: readonly Rect[], p: Pt, horiz: boolean, g: number): Pt[] {
	const B = horiz ? "y" : "x";
	const mid = (c: Rect) => (B === "x" ? c.x + c.w / 2 : c.y + c.h / 2);
	return routeSplit(
		cards.filter((c) => mid(c) < p[B]),
		cards.filter((c) => mid(c) >= p[B]),
		p,
		horiz,
		g,
	);
}

/** The bar between two given sets of cards (before = above / left), over `span` when given. */
function routeSplit(before: readonly Rect[], after: readonly Rect[], p: Pt, horiz: boolean, g: number, span?: [number, number]): Pt[] {
	const A = horiz ? "x" : "y";
	const B = horiz ? "y" : "x";
	const lo = (c: Rect, k: "x" | "y") => (k === "x" ? c.x : c.y);
	const len = (c: Rect, k: "x" | "y") => (k === "x" ? c.w : c.h);
	const all = [...before, ...after];
	if (!all.length && !span) return horiz ? [{ x: p.x - 3 * g, y: p.y }, { x: p.x + 3 * g, y: p.y }] : [{ x: p.x, y: p.y - 3 * g }, { x: p.x, y: p.y + 3 * g }];
	const start = span ? span[0] : Math.min(...all.map((c) => lo(c, A))) - g;
	const end = span ? span[1] : Math.max(...all.map((c) => lo(c, A) + len(c, A))) + g;
	// Breakpoints along the bar: where a card begins or ends.
	const xs = [...new Set([start, end, ...all.flatMap((c) => [lo(c, A) - g / 2, lo(c, A) + len(c, A) + g / 2])])].filter((v) => v >= start && v <= end).sort((a, b) => a - b);
	// Where the bar may run over each stretch: below the cards before it, above the cards after it.
	const range = (a: number, b: number): [number, number] => {
		const m = (a + b) / 2;
		const covers = (c: Rect) => lo(c, A) - g / 2 <= m && lo(c, A) + len(c, A) + g / 2 >= m;
		const top = Math.max(-Infinity, ...before.filter(covers).map((c) => lo(c, B) + len(c, B)));
		const bottom = Math.min(Infinity, ...after.filter(covers).map((c) => lo(c, B)));
		const l = top + g / 2;
		const h = bottom - g / 2;
		if (l <= h) return [l, h];
		const mid = Number.isFinite(top) && Number.isFinite(bottom) ? (top + bottom) / 2 : Number.isFinite(top) ? top + g / 2 : bottom - g / 2;
		return [mid, mid];
	};
	// As few steps as possible: a run goes on while one level suits every stretch it passes.
	const clampP = (r: [number, number]) => Math.max(r[0], Math.min(r[1], p[B]));
	const steps: { a: number; b: number; v: number }[] = [];
	let cur: { a: number; b: number; r: [number, number] } | null = null;
	for (let i = 1; i < xs.length; i++) {
		const r = range(xs[i - 1]!, xs[i]!);
		if (cur) {
			const both: [number, number] = [Math.max(cur.r[0], r[0]), Math.min(cur.r[1], r[1])];
			if (both[0] <= both[1] + EPS) {
				cur = { a: cur.a, b: xs[i]!, r: [both[0], Math.max(both[0], both[1])] };
				continue;
			}
			steps.push({ a: cur.a, b: cur.b, v: clampP(cur.r) });
		}
		cur = { a: xs[i - 1]!, b: xs[i]!, r };
	}
	if (cur) steps.push({ a: cur.a, b: cur.b, v: clampP(cur.r) });
	const mk = (a: number, v: number): Pt => (horiz ? { x: a, y: v } : { x: v, y: a });
	const pts: Pt[] = [];
	for (const s of steps) {
		pts.push(mk(s.a, s.v));
		pts.push(mk(s.b, s.v));
	}
	// Drop points that sit on a straight run.
	return pts.filter((q, i) => {
		if (i === 0 || i === pts.length - 1) return true;
		const a = pts[i - 1]!;
		const c = pts[i + 1]!;
		const same = (Math.abs(a.x - q.x) < EPS && Math.abs(c.x - q.x) < EPS) || (Math.abs(a.y - q.y) < EPS && Math.abs(c.y - q.y) < EPS);
		const dup = Math.abs(a.x - q.x) < EPS && Math.abs(a.y - q.y) < EPS;
		return !same && !dup;
	});
}

/** A segment crosses the inside of a rectangle (Liang–Barsky clipping). */
function segHitsRect(a: Pt, b: Pt, r: Rect): boolean {
	let t0 = 0;
	let t1 = 1;
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	const clip = (p: number, q: number): boolean => {
		if (Math.abs(p) < 1e-9) return q > 0;
		const t = q / p;
		if (p < 0) {
			if (t > t1) return false;
			if (t > t0) t0 = t;
		} else {
			if (t < t0) return false;
			if (t < t1) t1 = t;
		}
		return true;
	};
	return clip(-dx, a.x - r.x) && clip(dx, r.x + r.w - a.x) && clip(-dy, a.y - r.y) && clip(dy, r.y + r.h - a.y) && t1 - t0 > 1e-6;
}

/**
 * Bars follow the cards (user, 15 Dec 21:00): a bar that a card now sits on is routed again at right
 * angles, each card kept on the side of the bar its middle is on, over the bar's own length (its ends
 * stay on the borders they reach). Returns the new symbols, or null when no bar had to change.
 */
export function adaptBars(cards: readonly Rect[], shapes: readonly SchemaShape[], g: number): SchemaShape[] | null {
	let changed = false;
	const out = shapes.map((s) => {
		if (s.kind !== "bar" || s.pts.length < 2) return s;
		const inner = (c: Rect): Rect => ({ x: c.x + 1, y: c.y + 1, w: c.w - 2, h: c.h - 2 });
		if (!cards.some((c) => s.pts.some((q, i) => i > 0 && segHitsRect(s.pts[i - 1]!, q, inner(c))))) return s;
		const first = s.pts[0]!;
		const last = s.pts[s.pts.length - 1]!;
		const horiz = isH(first, last);
		const A = horiz ? "x" : "y";
		const B = horiz ? "y" : "x";
		const aMin = Math.min(...s.pts.map((q) => q[A]));
		const aMax = Math.max(...s.pts.map((q) => q[A]));
		// Where the bar runs at a point along it: its run there (a slanted run: in between).
		const levelAt = (a: number): number | undefined => {
			for (let i = 1; i < s.pts.length; i++) {
				const p = s.pts[i - 1]!;
				const q = s.pts[i]!;
				const l = Math.min(p[A], q[A]);
				const h = Math.max(p[A], q[A]);
				if (a < l - EPS || a > h + EPS || h - l < EPS) continue;
				return p[B] + ((q[B] - p[B]) * (a - p[A])) / (q[A] - p[A] || 1);
			}
			return undefined;
		};
		const levelAt0 = levelAt;
		const before: Rect[] = [];
		const after: Rect[] = [];
		for (const c of cards) {
			const ca = A === "x" ? c.x + c.w / 2 : c.y + c.h / 2;
			if (ca <= aMin || ca >= aMax) continue;
			const v = levelAt(ca);
			if (v === undefined) continue;
			const cb = B === "x" ? c.x + c.w / 2 : c.y + c.h / 2;
			(cb < v ? before : after).push(c);
		}
		// The level it prefers: its longest run.
		let best = 0;
		let pref = first[B];
		for (let i = 1; i < s.pts.length; i++) {
			const l = Math.abs(s.pts[i]![A] - s.pts[i - 1]![A]);
			if (l > best) {
				best = l;
				pref = s.pts[i]![B];
			}
		}
		let pts = routeSplit(before, after, horiz ? { x: aMin, y: pref } : { x: pref, y: aMin }, horiz, g, [aMin, aMax]);
		if (first[A] > last[A]) pts = pts.reverse();
		if (pts.length === s.pts.length && pts.every((q, i) => Math.abs(q.x - s.pts[i]!.x) < EPS && Math.abs(q.y - s.pts[i]!.y) < EPS)) return s;
		changed = true;
		const next: SchemaBar = { ...s, pts };
		if (s.tags?.length)
			next.tags = s.tags.map((t, i) => {
				if (i > 0) return t;
				// Kept on the side of the bar it hung into (a sub-group's lower bar has its tag above).
				const was = levelAt0(t.at[A]);
				const before = was !== undefined && t.at[B] < was;
				const spot = tagSpot(pts, horiz, g);
				return { level: t.level, at: before ? { ...spot, [B]: spot[B] - 1.4 * g } : spot };
			});
		return next;
	});
	return changed ? out : null;
}

function stretch(pts: Pt[], cards: readonly Rect[], horiz: boolean, extra: number): Pt[] {
	if (!cards.length) return pts;
	const out = pts.map((q) => ({ ...q }));
	const k = horiz ? "x" : "y";
	out[0]![k] -= extra;
	out[out.length - 1]![k] += extra;
	return out;
}

/** Where a level tag goes: just past the bar's longest run, on the side of the section it heads. */
function tagSpot(pts: readonly Pt[], horiz: boolean, g: number): Pt {
	let best = 0;
	let at = pts[0]!;
	for (let i = 1; i < pts.length; i++) {
		const a = pts[i - 1]!;
		const b = pts[i]!;
		const l = Math.hypot(b.x - a.x, b.y - a.y);
		if (l > best) {
			best = l;
			at = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
		}
	}
	return horiz ? { x: at.x, y: at.y + g * 0.7 } : { x: at.x + g * 0.7, y: at.y };
}

function nearestPair(cards: readonly Rect[], p: Pt): [Rect | undefined, Rect | undefined] {
	const d = (c: Rect) => {
		const dx = Math.max(c.x - p.x, 0, p.x - c.x - c.w);
		const dy = Math.max(c.y - p.y, 0, p.y - c.y - c.h);
		return Math.hypot(dx, dy);
	};
	const sorted = [...cards].sort((a, b) => d(a) - d(b));
	const a = sorted[0];
	if (!a) return [undefined, undefined];
	// The second: the nearest on the other side of the point.
	const side = (c: Rect) => Math.sign((center(c).x - p.x) * (center(a).x - p.x) + (center(c).y - p.y) * (center(a).y - p.y));
	const b = sorted.slice(1).find((c) => side(c) < 0) ?? sorted[1];
	return [a, b];
}

function edgeToward(c: Rect, to: Pt): Pt {
	const m = center(c);
	const dx = to.x - m.x;
	const dy = to.y - m.y;
	if (!dx && !dy) return m;
	const t = Math.min(dx ? c.w / 2 / Math.abs(dx) : Infinity, dy ? c.h / 2 / Math.abs(dy) : Infinity);
	return { x: m.x + dx * t, y: m.y + dy * t };
}

// ------------------------------------------------------------------------------------- editing

/** The nearest symbol to a point (within `tol`), for a tap that selects it. */
export function shapeAt(shapes: readonly SchemaShape[], p: Pt, tol: number): SchemaShape | null {
	let best: { s: SchemaShape; d: number } | null = null;
	for (const s of shapes) {
		let d = Infinity;
		if (s.kind === "head") d = Math.hypot(s.at.x - p.x, s.at.y - p.y);
		else {
			const pts = s.kind === "box" ? [...s.pts, s.pts[0]!] : s.pts;
			if (pts.length === 1) d = Math.hypot(pts[0]!.x - p.x, pts[0]!.y - p.y);
			for (let i = 1; i < pts.length; i++) d = Math.min(d, segDist(p, pts[i - 1]!, pts[i]!));
			if (s.kind === "dots" && !s.bracket) for (const q of s.pts) d = Math.min(d, Math.hypot(q.x - p.x, q.y - p.y));
		}
		if (d <= tol && (!best || d < best.d || (d === best.d && s.kind !== "box"))) best = { s, d };
	}
	return best?.s ?? null;
}

export function segDist(p: Pt, a: Pt, b: Pt): number {
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	const l2 = dx * dx + dy * dy;
	const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
	return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** The points a selected symbol can be dragged by: its corners and the middle of each run. */
export function handlesOf(s: SchemaShape): { at: Pt; kind: "vertex" | "segment"; i: number }[] {
	if (s.kind === "head") return [];
	const pts = s.pts;
	const out: { at: Pt; kind: "vertex" | "segment"; i: number }[] = pts.map((at, i) => ({ at, kind: "vertex" as const, i }));
	if (s.kind === "dots" && !s.bracket) return [];
	const closed = s.kind === "box";
	const n = closed ? pts.length : pts.length - 1;
	for (let i = 0; i < n; i++) {
		const a = pts[i]!;
		const b = pts[(i + 1) % pts.length]!;
		out.push({ at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, kind: "segment", i });
	}
	return out;
}

const isH = (a: Pt, b: Pt) => Math.abs(a.y - b.y) <= Math.abs(a.x - b.x);

/**
 * Drags a corner of a symbol to `to`, keeping right angles: the runs on each side follow it.
 * A box stays a rectangle.
 */
export function moveVertex(s: SchemaShape, i: number, to: Pt): SchemaShape {
	if (s.kind === "head") return s;
	if (s.kind === "box") {
		const b = boundsOf(s.pts);
		const right = Math.abs(s.pts[i]!.x - (b.x + b.w)) < Math.abs(s.pts[i]!.x - b.x);
		const down = Math.abs(s.pts[i]!.y - (b.y + b.h)) < Math.abs(s.pts[i]!.y - b.y);
		const x0 = right ? b.x : to.x;
		const x1 = right ? to.x : b.x + b.w;
		const y0 = down ? b.y : to.y;
		const y1 = down ? to.y : b.y + b.h;
		return { ...s, pts: rectPoly({ x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) }) };
	}
	const pts = s.pts.map((p) => ({ ...p }));
	const old = pts[i]!;
	const prev = pts[i - 1];
	const next = pts[i + 1];
	if (pts.length === 2) {
		// A straight symbol: its end moves along it (a bar keeps its direction).
		const other = pts[1 - i]!;
		if (s.kind === "bar" || s.kind === "conseq" || s.kind === "dots") {
			if (isH(old, other)) pts[i] = { x: to.x, y: old.y };
			else pts[i] = { x: old.x, y: to.y };
		} else pts[i] = to;
		return withPts(s, pts);
	}
	if (prev) {
		if (isH(prev, old)) prev.y = to.y;
		else prev.x = to.x;
	}
	if (next) {
		if (isH(old, next)) next.y = to.y;
		else next.x = to.x;
	}
	pts[i] = to;
	return withPts(s, pts);
}

/**
 * Drags the run between points i and i+1 across itself by `d`: the run moves, its ends stay joined
 * by right angles (a run at an end of the symbol gets a new corner, so the end stays put).
 */
export function moveSegment(s: SchemaShape, i: number, to: Pt): SchemaShape {
	if (s.kind === "head") return s;
	if (s.kind === "box") {
		const b = boundsOf(s.pts);
		const a = s.pts[i]!;
		const c = s.pts[(i + 1) % s.pts.length]!;
		const r = { ...b };
		if (isH(a, c)) {
			if (Math.abs(a.y - b.y) < Math.abs(a.y - b.y - b.h)) {
				r.h += r.y - to.y;
				r.y = to.y;
			} else r.h = to.y - r.y;
		} else if (Math.abs(a.x - b.x) < Math.abs(a.x - b.x - b.w)) {
			r.w += r.x - to.x;
			r.x = to.x;
		} else r.w = to.x - r.x;
		if (r.w <= 0 || r.h <= 0) return s;
		return { ...s, pts: rectPoly(r) };
	}
	let pts = s.pts.map((p) => ({ ...p }));
	const h = isH(pts[i]!, pts[i + 1]!);
	// Ends stay where they are: a run at an end gets a corner first.
	if (i + 1 === pts.length - 1) pts.push({ ...pts[pts.length - 1]! });
	if (i === 0) {
		pts = [{ ...pts[0]! }, ...pts];
		i += 1;
	}
	if (h) {
		pts[i]!.y = to.y;
		pts[i + 1]!.y = to.y;
	} else {
		pts[i]!.x = to.x;
		pts[i + 1]!.x = to.x;
	}
	return withPts(s, pts);
}

function withPts(s: SchemaShape, pts: Pt[]): SchemaShape {
	if (s.kind === "head") return s;
	if (s.kind === "conseq" && s.form === "arrow") {
		const a = pts[pts.length - 2]!;
		const b = pts[pts.length - 1]!;
		const u = unit(a, b);
		const l = Math.hypot(s.toward.x - s.pts[s.pts.length - 1]!.x, s.toward.y - s.pts[s.pts.length - 1]!.y) || 10;
		return { ...s, pts, toward: { x: b.x + u.x * l, y: b.y + u.y * l } };
	}
	if (s.kind === "bar" && s.tags?.length) {
		// Tags stay beside the bar: they follow its middle.
		const b0 = boundsOf(s.pts);
		const b1 = boundsOf(pts);
		const dx = b1.x + b1.w / 2 - (b0.x + b0.w / 2);
		const dy = b1.y + b1.h / 2 - (b0.y + b0.h / 2);
		return { ...s, pts, tags: s.tags.map((t) => ({ level: t.level, at: { x: t.at.x + dx, y: t.at.y + dy } })) };
	}
	return { ...s, pts } as SchemaShape;
}

export function translateShape(s: SchemaShape, dx: number, dy: number): SchemaShape {
	return mapShape(s, (p) => ({ x: p.x + dx, y: p.y + dy }));
}

/** A bar's look and level from a preset (its tag moves to the new level). */
export function applyPreset(s: SchemaShape, preset: SchemaPreset, g: number): SchemaShape {
	if (s.kind === "bar") {
		const horiz = isH(s.pts[0]!, s.pts[s.pts.length - 1]!);
		const next: SchemaBar = { ...s, look: preset.id, width: preset.width };
		if (preset.color) next.color = preset.color;
		else delete next.color;
		if (preset.level) next.tags = [{ level: preset.level, at: s.tags?.[0]?.at ?? tagSpot(s.pts, horiz, g) }];
		else delete next.tags;
		return next;
	}
	if (s.kind === "dots" && s.bracket) {
		const next: SchemaDots = { ...s, look: preset.id, width: preset.width };
		if (preset.color) next.color = preset.color;
		else delete next.color;
		if (preset.level) next.level = preset.level;
		else delete next.level;
		return next;
	}
	// Every other symbol takes the preset's color and width (user, 16 Dec: presets for every symbol).
	const next = { ...s, look: preset.id, width: s.kind === "box" ? boxWidth(preset.width) : preset.width } as SchemaShape & { color?: string; width?: number };
	if (preset.color) next.color = preset.color;
	else delete next.color;
	return next;
}

/** Back to the automatic look: the preset of the level where it sits (a bar keeps its level tag). */
export function applyAuto(s: SchemaShape): SchemaShape {
	const { color: _c, width: _w, ...rest } = s as SchemaShape & { color?: string; width?: number };
	return { ...rest, look: AUTO_LOOK } as SchemaShape;
}

// ------------------------------------------------------------------------------------- checks

/**
 * The placement check (user's ask, 15 Dec 21:02): after a drop, are the cards where the plan put
 * them, and does any card now sit on another? Returns what is wrong, empty when all is right.
 */
export function placementProblems(planned: ReadonlyMap<string, Pt>, actual: readonly AutoCard[], tol: number): string[] {
	const out: string[] = [];
	const byId = new Map(actual.map((c) => [c.id, c]));
	for (const [id, p] of planned) {
		const c = byId.get(id);
		if (!c) out.push(`${id}: gone`);
		else if (Math.abs(c.x - p.x) > tol || Math.abs(c.y - p.y) > tol) out.push(`${id}: planned ${Math.round(p.x)},${Math.round(p.y)} got ${Math.round(c.x)},${Math.round(c.y)}`);
	}
	for (let i = 0; i < actual.length; i++)
		for (let j = i + 1; j < actual.length; j++) {
			const a = actual[i]!;
			const b = actual[j]!;
			if ((planned.has(a.id) || planned.has(b.id)) && overlaps(a, b, -tol)) out.push(`${a.id} overlaps ${b.id}`);
		}
	return out;
}

// ------------------------------------------------------------------------------- automatic looks

/**
 * The level where a point sits (user, 16 Dec: symbols take the preset of their place in the
 * hierarchy). The boxes round it count one each (the outermost is level 1); inside its box, a point
 * under a bar whose level tag hangs down (a section, a sub-group) is at that level.
 */
export function levelAt(shapes: readonly SchemaShape[], p: Pt, not?: string): number {
	const boxes = shapes.filter((s): s is SchemaBox => s.kind === "box" && s.id !== not && inside(s.pts, p)).sort((a, b) => area(a.pts) - area(b.pts));
	let level = Math.max(1, boxes.length);
	const home = boxes[0];
	const bars = shapes.filter((s): s is SchemaBar => s.kind === "bar" && s.id !== not && !!s.tags?.length && (!home || s.pts.every((q) => inside(home.pts, q) || toEdge(home.pts, q) < 1)));
	// Nearest tagged bar run above and below the point (horizontal runs that pass over it).
	const runAt = (b: SchemaBar, dir: 1 | -1): number | null => {
		let best: number | null = null;
		for (let i = 1; i < b.pts.length; i++) {
			const a = b.pts[i - 1]!;
			const c = b.pts[i]!;
			if (Math.abs(a.y - c.y) > EPS || p.x < Math.min(a.x, c.x) || p.x > Math.max(a.x, c.x)) continue;
			const d = (p.y - a.y) * -dir;
			if (d > 0 && (best === null || d < best)) best = d;
		}
		return best;
	};
	const nearest = (dir: 1 | -1) => bars.map((b) => ({ b, d: runAt(b, dir) })).filter((x) => x.d !== null).sort((a, b) => a.d! - b.d!)[0]?.b;
	// The section a tagged bar opens below it has its level; a bar whose tag hangs up closes one.
	const up = nearest(-1);
	const tag = up?.tags?.[0];
	if (up && tag) {
		// Which way the tag hangs, from the run of the line nearest to it (a stepped line has runs
		// at several heights: 16 Dec, sub-sections round the cards where they are).
		let tagRun: { y: number; d: number } | null = null;
		for (let i = 1; i < up.pts.length; i++) {
			const a = up.pts[i - 1]!;
			const c = up.pts[i]!;
			if (Math.abs(a.y - c.y) > EPS) continue;
			const d = segDistPt(tag.at, a, c);
			if (!tagRun || d < tagRun.d) tagRun = { y: a.y, d };
		}
		if (tagRun && tag.at.y > tagRun.y) level = Math.max(level, tag.level);
	}
	return level;
}

function toEdge(poly: readonly Pt[], p: Pt): number {
	let d = Infinity;
	for (let i = 0; i < poly.length; i++) d = Math.min(d, segDistPt(p, poly[i]!, poly[(i + 1) % poly.length]!));
	return d;
}

function segDistPt(p: Pt, a: Pt, b: Pt): number {
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	const l = dx * dx + dy * dy;
	const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
	return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** The level a symbol itself shows: a bar's tag, a bracket's level, a box's depth, else where it sits. */
export function levelOf(s: SchemaShape, shapes: readonly SchemaShape[]): number {
	if (s.kind === "bar" && s.tags?.length) return s.tags[0]!.level;
	// A section's title frame takes the color of the line that opens its section (his drawing, 15 Dec 20:57).
	if (s.kind === "head" && s.frame === "corner") {
		const home = boxAt(shapes, s.at);
		const top = home ? sectionAt(shapes, home, { x: s.at.x + 1, y: s.at.y + 1 }).top : null;
		if (top) return levelOf(top, shapes);
	}
	// A line dividing a box is one level below the box (16 Dec 15:49: not the box's own purple).
	if (s.kind === "bar") {
		const m = center(boundsOf(s.pts));
		return levelAt(shapes, m, s.id) + (boxAt(shapes, m) ? 1 : 0);
	}
	if (s.kind === "dots" && s.bracket && s.level) return s.level;
	if (s.kind === "box") return 1 + shapes.filter((b) => b.kind === "box" && b.id !== s.id && inside(b.pts, center(boundsOf(s.pts))) && area(b.pts) > area(s.pts)).length;
	return levelAt(shapes, center(boundsOf(shapePoints(s))), s.id);
}

/** Where box titles in a tab must be (the top left of their box, above it) when they are not there. */
export function tabMoves(cards: readonly AutoCard[], shapes: readonly SchemaShape[], g: number): Map<string, Pt> {
	const out = new Map<string, Pt>();
	const tp = titlePad(g);
	for (const s of shapes) {
		if (s.kind !== "head" || s.frame !== "tab" || !s.box || !s.card) continue;
		const box = shapes.find((x): x is SchemaBox => x.kind === "box" && x.id === s.box);
		const c = cards.find((x) => x.id === s.card);
		if (!box || !c) continue;
		const B = boxRect(box);
		const at = { x: B.x + tp, y: B.y - c.h - tp };
		if (Math.abs(at.x - c.x) > 0.5 || Math.abs(at.y - c.y) > 0.5) out.set(c.id, at);
	}
	return out;
}

/** The frame of a title (head with a frame) round its card: a tab on the box's top border, or an L in its section's corner. */
export function titleFrame(s: SchemaHead, card: Rect, shapes: readonly SchemaShape[], g: number): Pt[] | null {
	const tp = titlePad(g);
	const L = card.x - tp;
	const R = card.x + card.w + tp;
	const T = card.y - tp;
	const Bt = card.y + card.h + tp;
	if (s.frame === "tab") {
		const box = shapes.find((x): x is SchemaBox => x.kind === "box" && x.id === s.box);
		if (!box) return null;
		const top = boxRect(box).y;
		// Left with its card far from the box: no tab.
		if (Math.abs(Bt - top) > g * 2) return null;
		return [{ x: L, y: top }, { x: L, y: T }, { x: R, y: T }, { x: R, y: top }];
	}
	// An L from the section's left border (a box keeps g inside its outline) to its line above.
	if (s.frame === "corner") return [{ x: card.x - g, y: Bt }, { x: R, y: Bt }, { x: R, y: T }];
	return null;
}

/** A box's border: thicker than the bars of its preset, so the box reads clearly (user, 16 Dec). */
export function boxWidth(w: number): number {
	return Math.max(3, w * 1.25);
}

/** The preset for a level (the last level preset past the deepest). */
export function presetFor(level: number, presets: readonly SchemaPreset[]): SchemaPreset | undefined {
	const lv = presets.filter((p) => p.level > 0).sort((a, b) => a.level - b.level);
	return lv.find((p) => p.level === level) ?? lv[lv.length - 1];
}

/** Color and width of an "auto" symbol (null: not auto). */
export function lookOf(s: SchemaShape, shapes: readonly SchemaShape[], presets: readonly SchemaPreset[]): { color?: string; width: number } | null {
	if ((s as { look?: string }).look !== AUTO_LOOK) return null;
	const pr = presetFor(levelOf(s, shapes), presets);
	if (!pr) return null;
	return { ...(pr.color ? { color: pr.color } : {}), width: s.kind === "box" ? boxWidth(pr.width) : pr.width };
}

// ------------------------------------------------------------------------------- boxes that fit

/**
 * Boxes follow their cards (user, 16 Dec, drawing of a stepped box): each `fit` box is drawn again
 * round what it holds, row by row, so it steps in and out with the rows (an L, a staircase). The
 * boxes inside it count as one block each, a title stays across the top border, and bars that
 * reached the old border reach the new one. Inner boxes first. Returns null when nothing changed.
 */
export function fitBoxes(cards: readonly Rect[] | readonly AutoCard[], shapes: readonly SchemaShape[], g: number): SchemaShape[] | null {
	let out = shapes.map((s) => s);
	let changed = false;
	const fits = out.filter((s): s is SchemaBox => s.kind === "box" && !!s.fit).sort((a, b) => area(a.pts) - area(b.pts));
	for (const f of fits) {
		const box = out.find((s): s is SchemaBox => s.id === f.id)!;
		const others = out.filter((s): s is SchemaBox => s.kind === "box" && s.id !== box.id);
		// Directly inside: not inside a smaller box that is itself inside this one.
		const inner = others.filter((o) => inside(box.pts, center(boundsOf(o.pts))) && area(o.pts) < area(box.pts));
		const direct = (p: Pt) => inside(box.pts, p) && !inner.some((o) => inside(o.pts, p));
		const old = boundsOf(box.pts);
		const titles = cards.filter((c) => crossesRect(c, old) && c.y < old.y && c.y + c.h > old.y);
		const items: Rect[] = [
			...cards.filter((c) => !titles.includes(c) && direct(center(c))).map((c) => ({ x: c.x, y: c.y, w: c.w, h: c.h })),
			...inner.filter((o) => !inner.some((q) => q !== o && inside(q.pts, center(boundsOf(o.pts))) && area(q.pts) > area(o.pts))).map((o) => boundsOf(o.pts)),
		];
		if (!items.length) continue;
		// Always a rectangle round what it holds (16 Dec 15:49: the stepped outline left holes and odd
		// shapes; a box cut into sections by lines reads as rectangles too).
		const pts = rectPoly(stepBounds(items, g, titles[0]));
		if (pts.length === box.pts.length && pts.every((q, i) => Math.abs(q.x - box.pts[i]!.x) < EPS && Math.abs(q.y - box.pts[i]!.y) < EPS)) continue;
		changed = true;
		const next: SchemaBox = { ...box, pts, form: pts.length === 4 ? "rect" : "poly" };
		// Bars that ended on the old outline end on the new one.
		out = out.map((s) => {
			if (s.id === box.id) return next;
			if (s.kind !== "bar") return s;
			const ends = [0, s.pts.length - 1].filter((i) => toEdge(box.pts, s.pts[i]!) < 1.5);
			if (!ends.length) return s;
			const np = s.pts.map((q) => ({ ...q }));
			for (const i of ends) {
				const from = np[i === 0 ? 1 : np.length - 2]!;
				const end = np[i]!;
				// A straight end run: from border to border of the outline where it runs (on a step
				// between two rows, as wide as the wider of them).
				const horiz = Math.abs(end.y - from.y) < EPS;
				const vert = Math.abs(end.x - from.x) < EPS;
				const span = horiz ? spanAt(pts, "y", end.y) : vert ? spanAt(pts, "x", end.x) : null;
				if (span) {
					const k = horiz ? "x" : "y";
					np[i] = { ...end, [k]: end[k] < from[k] ? span[0] : span[1] };
					continue;
				}
				const hit = rayToPoly(from, end, pts);
				if (hit) np[i] = hit;
			}
			return { ...s, pts: np, ...(s.tags?.length && s.tags[0] ? { tags: s.tags } : {}) };
		});
	}
	// A line inside a box never runs past its border (16 Dec 15:49: a blue line went on past the box).
	for (const box of out.filter((s): s is SchemaBox => s.kind === "box")) {
		const R = boundsOf(box.pts);
		out = out.map((s) => {
			if (s.kind !== "bar" || boxAt(out, center(boundsOf(s.pts)))?.id !== box.id) return s;
			const clip = (q: Pt): Pt => ({ x: Math.max(R.x, Math.min(R.x + R.w, q.x)), y: Math.max(R.y, Math.min(R.y + R.h, q.y)) });
			if (s.pts.every((q) => q.x >= R.x - EPS && q.x <= R.x + R.w + EPS && q.y >= R.y - EPS && q.y <= R.y + R.h + EPS)) return s;
			changed = true;
			return { ...s, pts: s.pts.map(clip) };
		});
	}
	return changed ? out : null;
}

/** The bounds of the stepped outline (a plain rectangle round the same rows). */
function stepBounds(items: readonly Rect[], g: number, title?: Rect): Rect {
	return boundsOf(stepOutline(items, g, title));
}

/** The stepped outline round rows of rectangles (pad g); a title card keeps the top border across its middle. */
function stepOutline(items: readonly Rect[], g: number, title?: Rect): Pt[] {
	const sorted = [...items].sort((a, b) => a.y - b.y);
	const rows: { x0: number; x1: number; y0: number; y1: number }[] = [];
	for (const r of sorted) {
		const row = rows.find((w) => r.y < w.y1 - EPS && r.y + r.h > w.y0 + EPS);
		if (row) {
			row.x0 = Math.min(row.x0, r.x);
			row.x1 = Math.max(row.x1, r.x + r.w);
			row.y0 = Math.min(row.y0, r.y);
			row.y1 = Math.max(row.y1, r.y + r.h);
		} else rows.push({ x0: r.x, x1: r.x + r.w, y0: r.y, y1: r.y + r.h });
	}
	rows.sort((a, b) => a.y0 - b.y0);
	if (title) {
		rows[0]!.x0 = Math.min(rows[0]!.x0, title.x);
		rows[0]!.x1 = Math.max(rows[0]!.x1, title.x + title.w);
	}
	const bands = rows.map((r, i) => ({
		l: r.x0 - g,
		r: r.x1 + g,
		t: i === 0 ? (title ? title.y + title.h / 2 : r.y0 - g) : (rows[i - 1]!.y1 + r.y0) / 2,
		b: i === rows.length - 1 ? r.y1 + g : (r.y1 + rows[i + 1]!.y0) / 2,
	}));
	// Rows that do not overlap side to side would cut the outline in two: one rectangle then.
	const joined = bands.every((b, i) => i === 0 || (b.l < bands[i - 1]!.r && b.r > bands[i - 1]!.l));
	if (!joined || bands.length === 1) {
		const x0 = Math.min(...bands.map((b) => b.l));
		const x1 = Math.max(...bands.map((b) => b.r));
		return rectPoly({ x: x0, y: bands[0]!.t, w: x1 - x0, h: bands[bands.length - 1]!.b - bands[0]!.t });
	}
	const pts: Pt[] = [];
	for (const b of bands) pts.push({ x: b.r, y: b.t }, { x: b.r, y: b.b });
	for (const b of [...bands].reverse()) pts.push({ x: b.l, y: b.b }, { x: b.l, y: b.t });
	// Drop points on a straight run and repeats.
	const clean: Pt[] = [];
	for (const q of pts) {
		const last = clean[clean.length - 1];
		if (last && Math.abs(last.x - q.x) < EPS && Math.abs(last.y - q.y) < EPS) continue;
		clean.push(q);
	}
	let changed = true;
	while (changed && clean.length > 4) {
		changed = false;
		for (let i = 0; i < clean.length; i++) {
			const a = clean[(i + clean.length - 1) % clean.length]!;
			const q = clean[i]!;
			const c = clean[(i + 1) % clean.length]!;
			if ((Math.abs(a.x - q.x) < EPS && Math.abs(c.x - q.x) < EPS) || (Math.abs(a.y - q.y) < EPS && Math.abs(c.y - q.y) < EPS) || (Math.abs(a.x - q.x) < EPS && Math.abs(a.y - q.y) < EPS)) {
				clean.splice(i, 1);
				changed = true;
				break;
			}
		}
	}
	return clean;
}

/** How far an outline reaches along the line `axis = v` (its edges across it or ending on it). */
function spanAt(poly: readonly Pt[], axis: "x" | "y", v: number): [number, number] | null {
	const o = axis === "y" ? "x" : "y";
	let lo = Infinity;
	let hi = -Infinity;
	for (let i = 0; i < poly.length; i++) {
		const a = poly[i]!;
		const b = poly[(i + 1) % poly.length]!;
		if (Math.min(a[axis], b[axis]) - EPS > v || Math.max(a[axis], b[axis]) + EPS < v) continue;
		const t = Math.abs(b[axis] - a[axis]) < EPS ? null : (v - a[axis]) / (b[axis] - a[axis]);
		const vals = t === null ? [a[o], b[o]] : [a[o] + (b[o] - a[o]) * t];
		for (const x of vals) {
			lo = Math.min(lo, x);
			hi = Math.max(hi, x);
		}
	}
	return lo < hi ? [lo, hi] : null;
}

/** Where the ray from `from` through `to` (axis-aligned or not) meets a polygon, nearest past `from`. */
function rayToPoly(from: Pt, to: Pt, poly: readonly Pt[]): Pt | null {
	const dx = to.x - from.x;
	const dy = to.y - from.y;
	let best: { t: number; p: Pt } | null = null;
	for (let i = 0; i < poly.length; i++) {
		const a = poly[i]!;
		const b = poly[(i + 1) % poly.length]!;
		const ex = b.x - a.x;
		const ey = b.y - a.y;
		const den = dx * ey - dy * ex;
		if (Math.abs(den) < 1e-9) continue;
		const t = ((a.x - from.x) * ey - (a.y - from.y) * ex) / den;
		const u = ((a.x - from.x) * dy - (a.y - from.y) * dx) / den;
		if (t <= EPS || u < -EPS || u > 1 + EPS) continue;
		if (!best || t < best.t) best = { t, p: { x: from.x + dx * t, y: from.y + dy * t } };
	}
	return best?.p ?? null;
}

/**
 * Symbols left behind by cards that are gone (16 Dec 17:08: cards deleted, their box and lines
 * stayed and could not be taken away): a box that follows its cards (`fit`) and holds no card and
 * no box any more goes, with every symbol lying inside it; a title frame whose card is gone goes;
 * a link to or from a box that went goes. Boxes drawn by hand (no `fit`) stay. Null: nothing to do.
 */
export function pruneEmpty(cards: readonly Rect[] | readonly AutoCard[], shapes: readonly SchemaShape[], only?: readonly Rect[]): SchemaShape[] | null {
	const ids = new Set((cards as AutoCard[]).map((c) => c.id).filter(Boolean));
	let out = [...shapes];
	const gone = new Set<string>();
	for (let round = 0; round < 8; round++) {
		const empty = out.filter(
			(s): s is SchemaBox =>
				s.kind === "box" &&
				!!s.fit &&
				!gone.has(s.id) &&
				(!only || only.some((r) => inside(s.pts, center(r)))) &&
				!cards.some((c) => inside(s.pts, center(c))) &&
				!out.some((o) => o.kind === "box" && o.id !== s.id && !gone.has(o.id) && area(o.pts) < area(s.pts) && inside(s.pts, center(boundsOf(o.pts)))),
		);
		if (!empty.length) break;
		for (const b of empty) {
			gone.add(b.id);
			for (const s of out) if (s.id !== b.id && s.kind !== "box" && shapePoints(s).length && shapePoints(s).every((p) => inside(b.pts, p) || toEdge(b.pts, p) < 2)) gone.add(s.id);
		}
	}
	for (const s of out) {
		if (s.kind === "head" && s.frame && s.card && ids.size && !ids.has(s.card)) gone.add(s.id);
		if (s.kind === "head" && s.frame === "tab" && s.box && gone.has(s.box)) gone.add(s.id);
		if (s.kind === "link" && (gone.has(s.from) || s.to.every((t) => gone.has(t)))) gone.add(s.id);
	}
	if (!gone.size) return null;
	out = out.filter((s) => !gone.has(s.id));
	return out;
}

/** A symbol and every symbol lying inside it (a box taken away takes its lines and signs with it). */
export function withInside(shapes: readonly SchemaShape[], id: string): Set<string> {
	const out = new Set([id]);
	const b = shapes.find((s): s is SchemaBox => s.kind === "box" && s.id === id);
	if (!b) return out;
	for (const s of shapes) {
		if (s.id === id) continue;
		if (s.kind === "box" ? inside(b.pts, center(boundsOf(s.pts))) && area(s.pts) < area(b.pts) : shapePoints(s).length > 0 && shapePoints(s).every((p) => inside(b.pts, p) || toEdge(b.pts, p) < 2)) out.add(s.id);
		if (s.kind === "head" && s.frame === "tab" && s.box === id) out.add(s.id);
		if (s.kind === "link" && (s.from === id || s.to.includes(id))) out.add(s.id);
	}
	return out;
}

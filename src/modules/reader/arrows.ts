/**
 * Arrows between highlights (Lyndilsaid Extension, 18 Dec): drawn with the pen while the arrows
 * button of the reader is on, from a mother highlight to a child. They build a hierarchy: a mother
 * dragged out of the book (onto the board, a map, the drawer) brings its children as branches.
 *
 * Cost: an arrow is one field of the child highlight (`parent`), so nothing is stored per page and
 * nothing is drawn while the button is off. When it is on, only the pages drawn now (a few around
 * the one read) get arrows, in one SVG; an arrow whose other end is on a page not drawn shows a
 * small sign with that page, which goes there when tapped.
 *
 * The geometry and the hierarchy helpers are pure (unit-tested); `renderArrows` draws them.
 */
import type { Anchor } from "./links";

export interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
}

type Pt = { x: number; y: number };

/** An arrow to draw: from the mother's highlight to the child's (keys of the shown highlights). */
export interface ShownArrow {
	/** The arrow's own key: the child's (a highlight has one mother). */
	key: string;
	from: string;
	to: string;
	color: string;
	fromAnchor: Anchor;
	toAnchor: Anchor;
	/** What the sign of an end out of sight says ("p. 37"). */
	fromLabel: string;
	toLabel: string;
	/** The book's order of each end (the sign points up or down to it). */
	fromOrder: number;
	toOrder: number;
	/** The end that is in another book: its path. */
	fromBook?: string;
	toBook?: string;
}

/** A small square on an arrow's way (where an arrow was let go in the empty page). */
export interface ShownSquare {
	key: string;
	anchor: Anchor;
	color: string;
}

/** Half the side of a square, in px. */
export const SQUARE = 7;

/** A drawn arrow, as points in the boxes' units (to find it under the pen). */
export interface ArrowHit {
	key: string;
	pts: Pt[];
}

// ---------- the hierarchy ----------

/** True when making `mother` the mother of `child` would close a loop (or is the same highlight). */
export function wouldLoop(parentOf: (id: string) => string | undefined, child: string, mother: string): boolean {
	let at: string | undefined = mother;
	for (let guard = 0; at && guard < 10_000; guard++) {
		if (at === child) return true;
		at = parentOf(at);
	}
	return false;
}

/**
 * The outline of highlights under `roots` (each with its children, in order), one bullet per
 * highlight, a tab deeper per level: what a mother dropped out of the book becomes.
 */
export function treeOutline(roots: readonly string[], childrenOf: (id: string) => readonly string[], lineOf: (id: string) => string): string {
	const out: string[] = [];
	const seen = new Set<string>();
	const walk = (id: string, depth: number) => {
		if (seen.has(id)) return;
		seen.add(id);
		out.push(`${"\t".repeat(depth)}- ${lineOf(id)}`);
		for (const c of childrenOf(id)) walk(c, depth + 1);
	};
	for (const r of roots) walk(r, 0);
	return out.join("\n");
}

// ---------- the geometry ----------

export function unionBox(boxes: readonly Box[]): Box | null {
	if (!boxes.length) return null;
	let l = Infinity;
	let t = Infinity;
	let r = -Infinity;
	let b = -Infinity;
	for (const q of boxes) {
		l = Math.min(l, q.x);
		t = Math.min(t, q.y);
		r = Math.max(r, q.x + q.w);
		b = Math.max(b, q.y + q.h);
	}
	return { x: l, y: t, w: r - l, h: b - t };
}

const center = (b: Box): Pt => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/** Where the line from the box's center toward `p` leaves the box (a little outside it). */
export function edgePoint(b: Box, p: Pt, gap = 2): Pt {
	const c = center(b);
	const dx = p.x - c.x;
	const dy = p.y - c.y;
	if (!dx && !dy) return c;
	const hw = b.w / 2 + gap;
	const hh = b.h / 2 + gap;
	const k = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
	return { x: c.x + dx * Math.min(1, k), y: c.y + dy * Math.min(1, k) };
}

const HEAD = 9;

/** An arrow head at `tip`, coming from `from`. */
function head(tip: Pt, from: Pt): string {
	const a = Math.atan2(tip.y - from.y, tip.x - from.x);
	const p = (da: number) => `${(tip.x - HEAD * Math.cos(a + da)).toFixed(1)},${(tip.y - HEAD * Math.sin(a + da)).toFixed(1)}`;
	return `M${tip.x.toFixed(1)},${tip.y.toFixed(1)} L${p(0.45)} L${p(-0.45)} Z`;
}

/** A gently bent arrow from box `a` (the mother) to box `b` (the child). */
export function arrowGeometry(a: Box, b: Box): { d: string; head: string; start: Pt; pts: Pt[] } {
	const ca = center(a);
	const cb = center(b);
	const len = Math.hypot(cb.x - ca.x, cb.y - ca.y) || 1;
	// Bent to its right: two arrows between the same places (both ways) stay apart.
	const bend = Math.min(60, len * 0.2);
	const ctl = { x: (ca.x + cb.x) / 2 + ((cb.y - ca.y) / len) * bend, y: (ca.y + cb.y) / 2 - ((cb.x - ca.x) / len) * bend };
	const s = edgePoint(a, ctl);
	const e = edgePoint(b, ctl, 3);
	const pts: Pt[] = [];
	for (let i = 0; i <= 16; i++) {
		const t = i / 16;
		const u = 1 - t;
		pts.push({ x: u * u * s.x + 2 * u * t * ctl.x + t * t * e.x, y: u * u * s.y + 2 * u * t * ctl.y + t * t * e.y });
	}
	const f = (p: Pt) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
	return { d: `M${f(s)} Q${f(ctl)} ${f(e)}`, head: head(e, pts[14]!), start: s, pts };
}

const STUB = 30;

/**
 * Half an arrow: its other end is out of sight. From the mother (`end` "from") it leaves the box
 * toward `dir` (1 down, -1 up) and stops at a sign; to the child it comes from a sign.
 */
export function stubGeometry(box: Box, dir: 1 | -1, end: "from" | "to"): { d: string; head: string; start: Pt; pts: Pt[]; sign: Pt } {
	const c = center(box);
	const at = { x: c.x, y: dir > 0 ? box.y + box.h + 2 : box.y - 2 };
	const far = { x: c.x, y: at.y + dir * STUB };
	const f = (p: Pt) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
	const sign = { x: far.x, y: far.y + dir * 9 };
	if (end === "from") return { d: `M${f(at)} L${f(far)}`, head: head(far, at), start: at, pts: [at, far], sign };
	return { d: `M${f(far)} L${f(at)}`, head: head(at, far), start: far, pts: [far, at], sign };
}

/** How far (x, y) is from a line through `pts`. */
export function distToPolyline(pts: readonly Pt[], x: number, y: number): number {
	let best = Infinity;
	for (let i = 1; i < pts.length; i++) {
		const a = pts[i - 1]!;
		const b = pts[i]!;
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		const l2 = dx * dx + dy * dy;
		const t = l2 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / l2)) : 0;
		best = Math.min(best, Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy)));
	}
	return best;
}

/** The arrow nearest (x, y), within `reach`. */
export function arrowNear(hits: readonly ArrowHit[], x: number, y: number, reach: number): string | null {
	let best: string | null = null;
	let dist = reach;
	for (const h of hits) {
		const d = distToPolyline(h.pts, x, y);
		if (d <= dist) {
			dist = d;
			best = h.key;
		}
	}
	return best;
}

// ---------- drawing ----------

const NS = "http://www.w3.org/2000/svg";

/**
 * Draws `arrows` into `svg` (emptied first). `boxOf` gives where a highlight is drawn now (in the
 * SVG's units, before `dy` is added), or null when it is not; a tap on the sign of an end out of
 * sight calls `jump` with that end's place.
 */
export function renderArrows(svg: SVGSVGElement, arrows: readonly ShownArrow[], boxOf: (key: string) => Box | null, fill: (color: string) => string, jump: (anchor: Anchor, book?: string) => void, dy = 0, squares: readonly ShownSquare[] = []): ArrowHit[] {
	while (svg.firstChild) svg.removeChild(svg.firstChild);
	const hits: ArrowHit[] = [];
	const g = svg.ownerDocument.createElementNS(NS, "g");
	g.setAttribute("transform", `translate(0,${dy})`);
	svg.appendChild(g);
	const el = (name: string, attrs: Record<string, string>, parent: Element = g) => {
		const e = svg.ownerDocument.createElementNS(NS, name);
		for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
		parent.appendChild(e);
		return e;
	};
	for (const a of arrows) {
		const from = boxOf(a.from);
		const to = boxOf(a.to);
		if (!from && !to) continue;
		const color = fill(a.color);
		const group = el("g", { class: "opc-reader-arrow", "data-key": a.key });
		let geo: { d: string; head: string; start: Pt; pts: Pt[] };
		if (from && to) geo = arrowGeometry(from, to);
		else {
			const end = from ? "from" : "to";
			const dir: 1 | -1 = from ? (a.toOrder >= a.fromOrder ? 1 : -1) : a.fromOrder <= a.toOrder ? -1 : 1;
			const stub = stubGeometry((from ?? to)!, dir, end);
			geo = stub;
			// The sign: where the other end is; a tap goes there.
			const label = from ? a.toLabel : a.fromLabel;
			const w = Math.max(26, label.length * 7 + 14);
			const sign = el("g", { class: "opc-reader-arrow-sign", "data-key": a.key }, group);
			el("rect", { x: (stub.sign.x - w / 2).toFixed(1), y: (stub.sign.y - 9).toFixed(1), width: String(w), height: "18", rx: "9", fill: color }, sign);
			const text = el("text", { x: stub.sign.x.toFixed(1), y: (stub.sign.y + 4).toFixed(1), "text-anchor": "middle" }, sign);
			text.textContent = label;
			const target = from ? a.toAnchor : a.fromAnchor;
			const book = from ? a.toBook : a.fromBook;
			let down: { x: number; y: number } | null = null;
			sign.addEventListener("pointerdown", (e) => {
				e.stopPropagation();
				e.preventDefault();
				down = { x: (e as PointerEvent).clientX, y: (e as PointerEvent).clientY };
			});
			sign.addEventListener("pointerup", (e) => {
				const pe = e as PointerEvent;
				if (down && Math.hypot(pe.clientX - down.x, pe.clientY - down.y) < 12) jump(target, book);
				down = null;
			});
		}
		el("path", { class: "opc-reader-arrow-halo", d: geo.d }, group);
		el("path", { class: "opc-reader-arrow-line", d: geo.d, stroke: color }, group);
		el("path", { class: "opc-reader-arrow-head", d: geo.head, fill: color }, group);
		el("circle", { class: "opc-reader-arrow-dot", cx: geo.start.x.toFixed(1), cy: geo.start.y.toFixed(1), r: "3", fill: color }, group);
		hits.push({ key: a.key, pts: geo.pts });
	}
	// The squares, over the arrows (a square is pressed to go on from it).
	for (const q of squares) {
		const b = boxOf(q.key);
		if (!b) continue;
		el("rect", { class: "opc-reader-square", "data-key": q.key, x: b.x.toFixed(1), y: b.y.toFixed(1), width: b.w.toFixed(1), height: b.h.toFixed(1), rx: "2", stroke: fill(q.color) });
	}
	return hits;
}

export function makeArrowSvg(parent: HTMLElement): SVGSVGElement {
	const svg = parent.ownerDocument.createElementNS(NS, "svg");
	svg.setAttribute("class", "opc-reader-arrows");
	parent.appendChild(svg);
	return svg;
}

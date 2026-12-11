/**
 * The Infinite paper's renderer: the board's ink (and, for now, its cards as plain boxes) drawn on
 * one 2D canvas for the camera, however deep it is.
 *
 * - Only what is on screen is drawn: a carrier off screen is skipped whole, then each stroke out of
 *   sight; a stroke smaller than half a pixel is not drawn and one smaller than two pixels is a dot
 *   (level of detail), so a page with thousands of strokes zoomed out stays fast.
 * - Each stroke's outline is worked out once (in its carrier's stored units) and kept as a Path2D;
 *   the canvas places it with one transform per carrier, computed from the carrier's own origin, so
 *   the numbers the browser gets (it keeps about seven digits) stay small at any depth.
 * - A stroke many thousands of pixels wide on screen (deep inside a line drawn far out) is placed
 *   point by point here instead, in full precision.
 */
import type { Stroke } from "../../data/schema";
import { strokeOutline, unpack } from "../../geometry/ink";
import type { Frame } from "../drawing/carriers";
import { convertAxis } from "../../geometry/frames";

export interface PaperCamera {
	/**
	 * The nested frame (geometry/frames.ts) the camera is in: cx, cy and z are in its units.
	 * Absent or "": the board.
	 */
	f?: string;
	/** Point at the middle of the view. */
	cx: number;
	cy: number;
	/** Screen pixels per unit. */
	z: number;
}

export interface PaperCarrier {
	id: string;
	frame: Frame;
	strokes: Stroke[];
	/** The carrier card's box on the board (it holds all its strokes). */
	box: { x: number; y: number; width: number; height: number };
	zIndex: number;
	/**
	 * Ink stored in a frame above the camera's: its frame there, and the camera's frame. A stroke
	 * placed point by point is converted from there point by point, so its edge stays exact at any
	 * depth (the frame and box above are the same thing in the camera's units).
	 */
	src?: { f: string; x: number; y: number; s: number; to: string };
	/** Ink of a card's own inner paper: seen from outside only within the card (its box, cards' units). */
	clip?: { x: number; y: number; w: number; h: number };
}

export interface PaperCard {
	id: string;
	x: number;
	y: number;
	w: number;
	h: number;
	/** Resolved CSS colors, or "" for the theme's. */
	fill: string;
	border: string;
	label: string;
	group: boolean;
	zIndex: number;
	/** A link to another page (Pages): marked, and a tap follows it. */
	link?: boolean;
	/** A text card's whole text (as read: marks and link targets taken out), wrapped to the card. */
	text?: string;
	/** Its text size in its own px (16 when absent). */
	fontSize?: number;
	/** Board units per unit of its content (cards made deep in the zoom); 1 when absent. */
	scale?: number;
	/** A frame or a group's outline around cards (not a card): how it is drawn. */
	box?: PaperBoxLook;
	/** The nested frame its box is in (a card placed deep in the paper); absent: the board. */
	f?: string;
	/** Folded away (a collapsed branch, a collapsed frame or group): kept for moving, not drawn. */
	hidden?: boolean;
	/** A free line or an infinite line: its box is not drawn, only its line (a connector of its own with points). */
	bare?: boolean;
	/**
	 * How the board shows the card (read from its element): drawn so when the canvas draws it
	 * (too large on screen for a real card), not as a plain outline with the theme's text (10 Dec).
	 */
	look?: CardLook;
	/**
	 * The lines of its text exactly as the real card lays them out (read from it, in its own px):
	 * drawn so when the canvas draws it, so zooming in never wraps the text differently (11 Dec).
	 */
	lines?: TextLine[];
}

/** A line of a card's text as laid out on the real card: its words, place (card px, top left) and font. */
export interface TextLine {
	t: string;
	x: number;
	y: number;
	/** Font size (card px). */
	fs: number;
	/** Font family (CSS). */
	font: string;
	/** Font style and weight (CSS, before the size), e.g. "italic 700". */
	pre: string;
	color: string;
}

/** A card's own look as the board shows it: resolved CSS colors, border width in card px, font family. */
export interface CardLook {
	bg: string;
	edge: string;
	edgeW: number;
	ink: string;
	font: string;
}

/** A collapse / expand button beside a card with children (view px). */
export interface PaperBadge {
	id: string;
	x: number;
	y: number;
	r: number;
	/** How many cards it hides ("" = expanded: a minus). */
	count: string;
}

/** How a frame or a group is drawn: sizes in px of a card at scale 1 (they zoom with the paper). */
export interface PaperBoxLook {
	kind: "frame" | "group";
	/** CSS color of the outline ("" = the theme's border). */
	color: string;
	width: number;
	line: "solid" | "dashed" | "dotted";
	radius: number;
	/** Frames: CSS background ("" = the theme's card color, lightly). */
	bg?: string;
	/** Frames: the height of the band on top, where it is taken to be moved (no title: the grid names a frame after its card). */
	head?: number;
	/** Collapsed: what it holds, written in it ("4 hidden"). */
	folded?: string;
	/** Groups: its name (a named group, a level of the hierarchy), written above its top-left corner. */
	name?: string;
	/** Lines dividing it, in its border's look: ends as fractions (0–1) of the box. */
	dividers?: { x1: number; y1: number; x2: number; y2: number }[];
}

/** A connector between two cards (board data; drawn between the cards as they are drawn). */
export interface PaperEdge {
	/** The board's connector id (absent in older tests). */
	id?: string;
	from: string;
	to: string;
	fromSide: "top" | "right" | "bottom" | "left";
	toSide: "top" | "right" | "bottom" | "left";
	color: string;
	fromEnd: boolean;
	toEnd: boolean;
	label: string;
	/** Its route as on the board (right angles, straight, hand-placed bends), in the camera's frame; absent: the curve. */
	points?: { x: number; y: number }[];
	/** Its thickness in px (absent: the board's 3 px). */
	width?: number;
	/** Board units per px of it: the smaller scale of its two cards (connectors of small cards are thin). */
	scale?: number;
}

/** A sheet of paper (page format) on the board. */
export interface PaperSheet {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** Ruling of the sheets: squares or dots 5 mm apart, lines 7.5 mm apart (board px, 96 dpi). */
export type SheetPattern = "grid" | "lines" | "dots" | undefined;
const MM = 96 / 25.4;
/** The ruling's look: color, line width (screen px) and gap (mm). */
export interface Ruling {
	color?: string;
	width?: number;
	gap?: number;
}

export interface PaperTheme {
	dark: boolean;
	/** Font style and weight put before the size (a card's own lines: bold, italic). */
	fontPre?: string;
	/** The sheets' color and the color around them. */
	page?: string;
	desk?: string;
	accent?: string;
	/** Page link icons: their size (28 = as made); they are part of the page, sized from their card. */
	linkSize?: number;
	/** Page link icons show the page's name beside them. */
	linkNames?: boolean;
	card: string;
	border: string;
	text: string;
	font: string;
}

export interface DrawStats {
	carriers: number;
	strokes: number;
	dots: number;
	precise: number;
	cards: number;
	sheets: number;
	edges: number;
	/** Where each page link icon (and its name) was drawn, in view px: what a tap hits. */
	links: { id: string; x0: number; y0: number; x1: number; y1: number }[];
	/** Cards shown as real cards (cards.ts) over the canvas. */
	real?: number;
}

/** Farthest zoom: a million board units in a pixel. */
export const MIN_ZOOM = 1e-6;

/** Board units per stored unit for ink drawn now: 1/zoom rounded to a power of two (1 at the board's own zoom). */
export function inkBucket(z: number): number {
	const e = Math.round(Math.log2(1 / Math.max(1e-300, z)));
	return Math.abs(e) <= 1 ? 1 : 2 ** e;
}

interface Geom {
	/** Outline points, flat [x, y, …], stored units. */
	outline: Float64Array;
	minX: number;
	minY: number;
	maxX: number;
	maxY: number;
	path: Path2D | null;
}

const geoms = new WeakMap<Stroke, Geom>();

/** A stroke's outline and its bounds (stored units), worked out once per stroke. */
export function strokeGeom(s: Stroke): Geom {
	let g = geoms.get(s);
	if (g) return g;
	const outline = strokeOutline(unpack(s.pts, s.tilt), s.tool, s.size, s.smoothing, s.uniform);
	const flat = new Float64Array(outline.length * 2);
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	outline.forEach((p, i) => {
		const x = p[0] ?? 0;
		const y = p[1] ?? 0;
		flat[i * 2] = x;
		flat[i * 2 + 1] = y;
		if (x < minX) minX = x;
		if (x > maxX) maxX = x;
		if (y < minY) minY = y;
		if (y > maxY) maxY = y;
	});
	if (!outline.length) {
		// A single point: a dot of the stroke's size.
		const x = s.pts[0] ?? 0;
		const y = s.pts[1] ?? 0;
		minX = x - s.size / 2;
		maxX = x + s.size / 2;
		minY = y - s.size / 2;
		maxY = y + s.size / 2;
	}
	g = { outline: flat, minX, minY, maxX, maxY, path: null };
	geoms.set(s, g);
	return g;
}

/** The outline as a path (the same curves through midpoints as the board's SVG). */
function tracePath(target: Path2D | CanvasRenderingContext2D, o: Float64Array, map: (v: number, axis: 0 | 1) => number): void {
	const n = o.length / 2;
	if (n < 2) return;
	target.moveTo(map(o[0]!, 0), map(o[1]!, 1));
	for (let i = 1; i < n; i++) {
		const x0 = o[(i - 1) * 2]!;
		const y0 = o[(i - 1) * 2 + 1]!;
		const x1 = o[i * 2]!;
		const y1 = o[i * 2 + 1]!;
		target.quadraticCurveTo(map(x0, 0), map(y0, 1), map((x0 + x1) / 2, 0), map((y0 + y1) / 2, 1));
	}
	target.closePath();
}

const same = (v: number) => v;

export function strokeOpacity(s: Stroke): number {
	return s.opacity ?? (s.tool === "highlighter" ? 0.35 : s.tool === "pencil" ? 0.85 : 1);
}

/** The default near-black ink reads as near-white in dark themes (as on the board). */
export function inkColor(color: string, dark: boolean): string {
	return dark && color.toLowerCase() === "#1e1e1e" ? "#e8e8e8" : color;
}

/** Past this size on screen (px) a stroke is placed point by point (see the top). */
const PRECISE_PX = 20000;
/** Screen coordinates are kept within this (px): beyond it the browser's own numbers get coarse. */
const CLAMP_PX = 1e6;

/**
 * Draws the view. `w`, `h`: the view's size in CSS px; `dpr`: device pixels per CSS px. Carriers
 * and cards must come sorted by zIndex.
 */
/**
 * What one call draws: "all"; "under" everything but the ink (the cards shown as real cards are
 * left out, `skip`); or the "ink" alone, on a canvas of its own over those cards.
 */
export interface DrawPart {
	part?: "all" | "under" | "ink";
	skip?: ReadonlySet<string>;
	/** Ink shows around the sheets too (the paper without limits around them). */
	free?: boolean;
}

export function drawPaper(g: CanvasRenderingContext2D, w: number, h: number, dpr: number, cam: PaperCamera, cards: PaperCard[], carriers: PaperCarrier[], theme: PaperTheme, sheets: PaperSheet[] = [], pattern?: SheetPattern, ruling: Ruling = {}, edges: PaperEdge[] = [], only: DrawPart = {}): DrawStats {
	const stats: DrawStats = { carriers: 0, strokes: 0, dots: 0, precise: 0, cards: 0, sheets: 0, edges: 0, links: [] };
	const part = only.part ?? "all";
	g.setTransform(1, 0, 0, 1, 0, 0);
	g.globalAlpha = 1;
	g.globalCompositeOperation = "source-over";
	g.clearRect(0, 0, w * dpr, h * dpr);
	const z = cam.z;
	const mx = w / 2;
	const my = h / 2;
	const sx = (x: number) => (x - cam.cx) * z + mx;
	const sy = (y: number) => (y - cam.cy) * z + my;
	const visible = (x0: number, y0: number, x1: number, y1: number) => x1 >= -2 && y1 >= -2 && x0 <= w + 2 && y0 <= h + 2;

	// Sheets of paper under everything, on a desk of another shade, numbered at their foot.
	g.setTransform(dpr, 0, 0, dpr, 0, 0);
	const M = 64;
	const cut = (v: number, max: number) => Math.max(-M, Math.min(max + M, v));
	if (part !== "ink") drawUnder();
	if (part !== "under") drawInk();
	g.setTransform(1, 0, 0, 1, 0, 0);
	g.globalAlpha = 1;
	g.globalCompositeOperation = "source-over";
	return stats;

	function drawUnder(): void {
		g.setTransform(dpr, 0, 0, dpr, 0, 0);
		if (sheets.length) {
			g.fillStyle = theme.desk ?? (theme.dark ? "#111111" : "#c9c9c9");
			g.fillRect(0, 0, w, h);
			sheets.forEach((s, i) => {
				const x0 = sx(s.x);
				const y0 = sy(s.y);
				const x1 = sx(s.x + s.width);
				const y1 = sy(s.y + s.height);
				if (!visible(x0, y0, x1, y1)) return;
				stats.sheets++;
				const bx = cut(x0, w);
				const by = cut(y0, h);
				const bw = cut(x1, w) - bx;
				const bh = cut(y1, h) - by;
				g.fillStyle = theme.page ?? (theme.dark ? "#2a2a2a" : "#ffffff");
				g.fillRect(bx, by, bw, bh);
				if (pattern) drawRuling(g, pattern, ruling, s, bx, by, bw, bh, sx, sy, z, theme);
				g.strokeStyle = theme.border;
				g.lineWidth = 1;
				g.strokeRect(bx, by, bw, bh);
				const size = Math.min(14, Math.max(0, 14 * z * 2));
				if (size >= 7 && y1 + 4 <= h + 20) {
					g.fillStyle = theme.text;
					g.globalAlpha = 0.5;
					g.font = `${size}px ${theme.font}`;
					g.textBaseline = "top";
					g.textAlign = "center";
					g.fillText(String(i + 1), (Math.max(x0, 0) + Math.min(x1, w)) / 2, y1 + 4);
					g.textAlign = "start";
					g.globalAlpha = 1;
				}
			});
		}

		// Cards first (ink lies over them, as on the board). Shapes are cut to just around the view:
		// the browser keeps its own numbers in single precision, so a card millions of pixels wide is
		// drawn as the part on screen, with its edges exactly where they are.
		for (const c of cards) {
			const x0 = sx(c.x);
			const y0 = sy(c.y);
			const x1 = sx(c.x + c.w);
			const y1 = sy(c.y + c.h);
			if (!visible(x0, y0, x1, y1) || x1 - x0 < 1) continue;
			stats.cards++;
			if (c.box) {
				drawBox(g, c, c.box, x0, y0, x1, y1, z * (c.scale ?? 1), cut, w, h, theme, dpr);
				continue;
			}
			// Shown as a real card over this canvas; a line drawn as a line only.
			if (only.skip?.has(c.id) || c.bare) continue;
			if (c.link) {
				drawLinkIcon(g, c, x0, y0, y1 - y0, w, h, theme, stats);
				continue;
			}
			const bx = cut(x0, w);
			const by = cut(y0, h);
			const bw = cut(x1, w) - bx;
			const bh = cut(y1, h) - by;
			g.globalAlpha = 1;
			const look = c.group ? undefined : c.look;
			if (look) {
				// As the board shows it: its fill, its border (inside the card, as CSS draws it), its text.
				const kz = z * (c.scale ?? 1);
				g.fillStyle = theme.card;
				g.fillRect(bx, by, bw, bh);
				if (look.bg) {
					g.fillStyle = look.bg;
					g.fillRect(bx, by, bw, bh);
				}
				const bwid = look.edgeW * kz;
				if (bwid > 0 && look.edge) {
					g.fillStyle = look.edge;
					const ix0 = x0 + bwid;
					const iy0 = y0 + bwid;
					const ix1 = x1 - bwid;
					const iy1 = y1 - bwid;
					// Four bands, each cut to the view (a border metres wide stays drawable).
					g.fillRect(bx, by, bw, cut(iy0, h) - by);
					g.fillRect(bx, cut(iy1, h), bw, by + bh - cut(iy1, h));
					g.fillRect(bx, cut(iy0, h), cut(ix0, w) - bx, cut(iy1, h) - cut(iy0, h));
					g.fillRect(cut(ix1, w), cut(iy0, h), bx + bw - cut(ix1, w), cut(iy1, h) - cut(iy0, h));
				}
				const fs = (c.fontSize ?? 16) * (c.scale ?? 1) * z;
				const own = { ...theme, text: look.ink || theme.text, font: look.font || theme.font };
				if (c.text && fs >= 3) {
					g.save();
					g.beginPath();
					g.rect(bx, by, bw, bh);
					g.clip();
					drawText(g, c, x0, y0, z, w, h, own, dpr);
					g.restore();
				} else if (c.label && 16 * z >= 5) {
					g.save();
					g.beginPath();
					g.rect(bx, by, bw, bh);
					g.clip();
					drawLabel(g, c.label, x0 + 12 * z, y0 + 10 * z, 16 * z, w, h, own, dpr);
					g.restore();
				}
				continue;
			}
			if (!c.group) {
				g.fillStyle = theme.card;
				g.fillRect(bx, by, bw, bh);
				if (c.fill) {
					g.globalAlpha = 0.18;
					g.fillStyle = c.fill;
					g.fillRect(bx, by, bw, bh);
					g.globalAlpha = 1;
				}
			}
			g.strokeStyle = c.border || theme.border;
			g.lineWidth = Math.min(2, Math.max(0.5, 2 * z));
			g.setLineDash(c.group ? [6, 4] : []);
			g.strokeRect(bx, by, bw, bh);
			const fs = (c.fontSize ?? 16) * (c.scale ?? 1) * z;
			if (c.text && !c.group && fs >= 3) {
				g.save();
				g.beginPath();
				g.rect(bx, by, bw, bh);
				g.clip();
				drawText(g, c, x0, y0, z, w, h, theme, dpr);
				g.restore();
			} else if (c.label && 16 * z >= 5) {
				g.save();
				g.beginPath();
				g.rect(bx, by, bw, bh);
				g.clip();
				drawLabel(g, c.label, x0 + 12 * z, c.group ? y0 : y0 + 10 * z, 16 * z, w, h, theme, dpr);
				g.restore();
			}
		}
		g.setLineDash([]);

		// Connectors over the cards, as on the board: a curve out of each card's side, arrow heads at their ends.
		if (edges.length) {
			const byId = new Map(cards.map((c) => [c.id, c]));
			for (const e of edges) {
				const a = byId.get(e.from);
				const b = byId.get(e.to);
				if (!a || !b) continue;
				if (drawEdge(g, e, a, b, sx, sy, z, w, h, theme)) stats.edges++;
			}
		}
	}

	function drawInk(): void {
		// With sheets, ink shows only on paper (a line past the edge is cut there), unless the desk is paper too.
		g.save();
		if (sheets.length && !only.free) {
			g.setTransform(dpr, 0, 0, dpr, 0, 0);
			g.beginPath();
			for (const s of sheets) {
				const x0 = cut(sx(s.x), w);
				const y0 = cut(sy(s.y), h);
				g.rect(x0, y0, cut(sx(s.x + s.width), w) - x0, cut(sy(s.y + s.height), h) - y0);
			}
			g.clip();
		}
		for (const c of carriers) {
			const bx0 = sx(c.box.x);
			const by0 = sy(c.box.y);
			if (!visible(bx0, by0, sx(c.box.x + c.box.width), sy(c.box.y + c.box.height))) continue;
			if (c.clip) {
				// Only what lies inside its card shows from outside (a window on the card's own paper).
				const cx0 = cut(sx(c.clip.x), w);
				const cy0 = cut(sy(c.clip.y), h);
				const cx1 = cut(sx(c.clip.x + c.clip.w), w);
				const cy1 = cut(sy(c.clip.y + c.clip.h), h);
				if (cx1 <= cx0 || cy1 <= cy0) continue;
				g.save();
				g.setTransform(dpr, 0, 0, dpr, 0, 0);
				g.beginPath();
				g.rect(cx0, cy0, cx1 - cx0, cy1 - cy0);
				g.clip();
			}
			const k = c.frame.s ?? 1;
			const sk = k * z;
			const ox = sx(c.frame.x);
			const oy = sy(c.frame.y);
			let any = false;
			for (const s of c.strokes) {
				const geo = strokeGeom(s);
				const x0 = ox + geo.minX * sk;
				const y0 = oy + geo.minY * sk;
				const x1 = ox + geo.maxX * sk;
				const y1 = oy + geo.maxY * sk;
				if (!visible(x0, y0, x1, y1)) continue;
				const size = Math.max(x1 - x0, y1 - y0);
				if (size < 0.5) continue;
				any = true;
				g.globalAlpha = strokeOpacity(s);
				g.globalCompositeOperation = s.tool === "highlighter" ? (theme.dark ? "screen" : "multiply") : "source-over";
				g.fillStyle = inkColor(s.color, theme.dark);
				if (size < 2) {
					// Too small to show its shape: a dot.
					g.setTransform(dpr, 0, 0, dpr, 0, 0);
					g.fillRect(x0, y0, Math.max(0.75, x1 - x0), Math.max(0.75, y1 - y0));
					stats.dots++;
					continue;
				}
				stats.strokes++;
				if (size > PRECISE_PX || Math.abs(ox) > PRECISE_PX || Math.abs(oy) > PRECISE_PX) {
					stats.precise++;
					g.setTransform(dpr, 0, 0, dpr, 0, 0);
					const src = c.src;
					const at = src ? (v: number, axis: 0 | 1) => (axis === 0 ? sx(convertAxis(src.f, src.x + v * src.s, src.to, 0)) : sy(convertAxis(src.f, src.y + v * src.s, src.to, 1))) : (v: number, axis: 0 | 1) => (axis === 0 ? ox + v * sk : oy + v * sk);
					fillPrecise(g, geo.outline, at, w, h);
					continue;
				}
				if (!geo.path) {
					geo.path = new Path2D();
					tracePath(geo.path, geo.outline, same);
				}
				g.setTransform(dpr * sk, 0, 0, dpr * sk, dpr * ox, dpr * oy);
				g.fill(geo.path, "nonzero");
			}
			if (c.clip) g.restore();
			if (any) stats.carriers++;
		}
		g.restore();
	}
}

/**
 * A stroke's outline placed point by point (`at`: an outline value to view px). Close enough, its
 * curves as usual; with points far off screen (a stroke millions of pixels wide), the curves are
 * cut into short lines and the polygon is clipped to just around the view in full precision (the
 * browser keeps its own numbers in single precision: points far out would bend the edges).
 */
function fillPrecise(g: CanvasRenderingContext2D, o: Float64Array, at: (v: number, axis: 0 | 1) => number, w: number, h: number): void {
	const n = o.length / 2;
	if (n < 2) return;
	const xs = new Float64Array(n);
	const ys = new Float64Array(n);
	let far = false;
	for (let i = 0; i < n; i++) {
		xs[i] = at(o[i * 2]!, 0);
		ys[i] = at(o[i * 2 + 1]!, 1);
		if (!(Math.abs(xs[i]!) <= CLAMP_PX && Math.abs(ys[i]!) <= CLAMP_PX)) far = true;
	}
	g.beginPath();
	if (!far) {
		g.moveTo(xs[0]!, ys[0]!);
		for (let i = 1; i < n; i++) g.quadraticCurveTo(xs[i - 1]!, ys[i - 1]!, (xs[i - 1]! + xs[i]!) / 2, (ys[i - 1]! + ys[i]!) / 2);
		g.closePath();
		g.fill("nonzero");
		return;
	}
	// The same curves as short lines, then clipped.
	const poly: number[] = [xs[0]!, ys[0]!];
	let px = xs[0]!;
	let py = ys[0]!;
	for (let i = 1; i < n; i++) {
		const cx = xs[i - 1]!;
		const cy = ys[i - 1]!;
		const ex = (xs[i - 1]! + xs[i]!) / 2;
		const ey = (ys[i - 1]! + ys[i]!) / 2;
		for (const t of [0.25, 0.5, 0.75, 1]) {
			const u = 1 - t;
			poly.push(u * u * px + 2 * u * t * cx + t * t * ex, u * u * py + 2 * u * t * cy + t * t * ey);
		}
		px = ex;
		py = ey;
	}
	const clipped = clipPolygon(poly, -64, -64, w + 64, h + 64);
	if (clipped.length < 6) return;
	g.moveTo(clipped[0]!, clipped[1]!);
	for (let i = 2; i < clipped.length; i += 2) g.lineTo(clipped[i]!, clipped[i + 1]!);
	g.closePath();
	g.fill("nonzero");
}

/** A polygon (flat [x, y, …]) cut to a box, one side after the other (Sutherland–Hodgman). */
export function clipPolygon(pts: number[], x0: number, y0: number, x1: number, y1: number): number[] {
	let cur = pts.filter((v) => Number.isFinite(v)).length === pts.length ? pts : [];
	const sides: [(x: number, y: number) => boolean, (ax: number, ay: number, bx: number, by: number) => [number, number]][] = [
		[(x) => x >= x0, (ax, ay, bx, by) => [x0, ay + ((by - ay) * (x0 - ax)) / (bx - ax)]],
		[(x) => x <= x1, (ax, ay, bx, by) => [x1, ay + ((by - ay) * (x1 - ax)) / (bx - ax)]],
		[(_x, y) => y >= y0, (ax, ay, bx, by) => [ax + ((bx - ax) * (y0 - ay)) / (by - ay), y0]],
		[(_x, y) => y <= y1, (ax, ay, bx, by) => [ax + ((bx - ax) * (y1 - ay)) / (by - ay), y1]],
	];
	for (const [inside, cut] of sides) {
		const n = cur.length / 2;
		if (n < 3) return [];
		const next: number[] = [];
		for (let i = 0; i < n; i++) {
			const ax = cur[((i + n - 1) % n) * 2]!;
			const ay = cur[((i + n - 1) % n) * 2 + 1]!;
			const bx = cur[i * 2]!;
			const by = cur[i * 2 + 1]!;
			const ain = inside(ax, ay);
			const bin = inside(bx, by);
			if (bin) {
				if (!ain) next.push(...cut(ax, ay, bx, by));
				next.push(bx, by);
			} else if (ain) next.push(...cut(ax, ay, bx, by));
		}
		cur = next;
	}
	return cur;
}

/**
 * A page link as a round icon with a chain link in it, its name beside it (not the card's box).
 * It is part of the page: 0.64 of its card's height (`ch`, view px), so it grows and shrinks with
 * the zoom like the writing around it.
 */
function drawLinkIcon(g: CanvasRenderingContext2D, c: PaperCard, x0: number, y0: number, ch: number, w: number, h: number, theme: PaperTheme, stats: DrawStats): void {
	const d = ch * 0.64 * ((theme.linkSize ?? 28) / 28);
	if (!(d >= 3)) return;
	y0 += (ch - d) / 2;
	const r = d / 2;
	const cx = x0 + r;
	const cy = y0 + r;
	if (cx + r < -2 || cy + r < -2 || cx - r > w + 2 || cy - r > h + 2) return;
	g.globalAlpha = 1;
	g.setLineDash([]);
	g.fillStyle = theme.accent ?? "#7b6cd9";
	g.beginPath();
	g.arc(cx, cy, r, 0, Math.PI * 2);
	g.fill();
	// Two rounded links across each other.
	g.save();
	g.translate(cx, cy);
	g.rotate(-Math.PI / 4);
	g.strokeStyle = "#ffffff";
	g.lineWidth = Math.max(1.4, d / 14);
	const lw = d * 0.34;
	const lh = d * 0.2;
	const link = (ox: number) => {
		g.beginPath();
		if (typeof g.roundRect === "function") g.roundRect(ox - lw / 2, -lh / 2, lw, lh, lh / 2);
		else g.rect(ox - lw / 2, -lh / 2, lw, lh);
		g.stroke();
	};
	link(-d * 0.12);
	link(d * 0.12);
	g.restore();
	let x1 = cx + r;
	const size = d * 0.56;
	if (c.label && theme.linkNames && size >= 6 && size <= 2000) {
		g.font = `${size}px ${theme.font}`;
		g.textBaseline = "middle";
		g.fillStyle = theme.text;
		const tx = cx + r + d * 0.28;
		g.fillText(c.label, tx, cy);
		x1 = tx + g.measureText(c.label).width;
	}
	stats.links.push({ id: c.id, x0: cx - r, y0: cy - r, x1, y1: cy + r });
}

/** The ruling of one sheet's visible part (skipped when lines would be closer than 4 px). */
function drawRuling(g: CanvasRenderingContext2D, pattern: NonNullable<SheetPattern>, ruling: Ruling, s: PaperSheet, bx: number, by: number, bw: number, bh: number, sx: (x: number) => number, sy: (y: number) => number, z: number, theme: PaperTheme): void {
	const rule = (ruling.gap ?? 5) * MM;
	const stepY = (pattern === "lines" ? rule * 1.5 : rule) * z;
	const stepX = rule * z;
	if (stepX < (pattern === "dots" ? 8 : 4)) return;
	g.save();
	g.beginPath();
	g.rect(bx, by, bw, bh);
	g.clip();
	const color = ruling.color ?? theme.border;
	const lw = ruling.width ?? 1;
	g.strokeStyle = color;
	g.fillStyle = color;
	g.lineWidth = lw;
	g.globalAlpha = ruling.color ? 1 : pattern === "dots" ? 0.9 : 0.6;
	const ox = sx(s.x);
	const oy = sy(s.y);
	const i0 = Math.max(1, Math.ceil((by - oy) / stepY));
	const i1 = Math.floor((by + bh - oy) / stepY);
	const j0 = Math.max(1, Math.ceil((bx - ox) / stepX));
	const j1 = Math.floor((bx + bw - ox) / stepX);
	if (pattern === "dots") {
		const r = Math.max(0.8, Math.min(2, stepX / 14)) * lw;
		for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) g.fillRect(ox + j * stepX - r / 2, oy + i * stepY - r / 2, r, r);
	} else {
		g.beginPath();
		for (let i = i0; i <= i1; i++) {
			const y = Math.round(oy + i * stepY) + (Math.round(lw) % 2 ? 0.5 : 0);
			g.moveTo(bx, y);
			g.lineTo(bx + bw, y);
		}
		if (pattern === "grid")
			for (let j = j0; j <= j1; j++) {
				const x = Math.round(ox + j * stepX) + (Math.round(lw) % 2 ? 0.5 : 0);
				g.moveTo(x, by);
				g.lineTo(x, by + bh);
			}
		g.stroke();
	}
	g.restore();
}

const SIDE: Record<PaperEdge["fromSide"], [number, number]> = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] };

function sidePoint(c: PaperCard, side: PaperEdge["fromSide"]): { x: number; y: number } {
	// A page link: its connector goes right into the round icon (which sits on a sheet's edge when the
	// connector went past it), so it reads as going on through the link.
	if (c.link) return { x: c.x + c.h * 0.32, y: c.y + c.h / 2 };
	return side === "top" ? { x: c.x + c.w / 2, y: c.y } : side === "bottom" ? { x: c.x + c.w / 2, y: c.y + c.h } : side === "left" ? { x: c.x, y: c.y + c.h / 2 } : { x: c.x + c.w, y: c.y + c.h / 2 };
}

/**
 * Points along a connector as it is drawn (its route, or its curve in 24 pieces), in the cards'
 * units: what a tap on it hits, and where its selection is shown.
 */
export function edgeSamples(e: PaperEdge, a: PaperCard, b: PaperCard): { x: number; y: number }[] {
	if (e.points && e.points.length >= 2) return e.points;
	const p0 = sidePoint(a, e.fromSide);
	const p1 = sidePoint(b, e.toSide);
	const k = Math.min(Math.hypot(p1.x - p0.x, p1.y - p0.y) * 0.5, 150);
	const [ax, ay] = SIDE[e.fromSide];
	const [bx, by] = SIDE[e.toSide];
	const c0 = { x: p0.x + ax * k, y: p0.y + ay * k };
	const c1 = { x: p1.x + bx * k, y: p1.y + by * k };
	const out: { x: number; y: number }[] = [];
	for (let i = 0; i <= 24; i++) {
		const t = i / 24;
		const u = 1 - t;
		out.push({ x: u * u * u * p0.x + 3 * u * u * t * c0.x + 3 * u * t * t * c1.x + t * t * t * p1.x, y: u * u * u * p0.y + 3 * u * u * t * c0.y + 3 * u * t * t * c1.y + t * t * t * p1.y });
	}
	return out;
}

/** One connector (false: not on screen). Widths are part of the page: 3 board px, at least 1 px on screen. */
function drawEdge(g: CanvasRenderingContext2D, e: PaperEdge, a: PaperCard, b: PaperCard, sx: (x: number) => number, sy: (y: number) => number, z: number, w: number, h: number, theme: PaperTheme): boolean {
	if (e.points && e.points.length >= 2) return drawRoute(g, e, e.points, sx, sy, z, w, h, theme);
	const p0 = sidePoint(a, e.fromSide);
	const p1 = sidePoint(b, e.toSide);
	const x0 = sx(p0.x);
	const y0 = sy(p0.y);
	const x1 = sx(p1.x);
	const y1 = sy(p1.y);
	const len = Math.hypot(x1 - x0, y1 - y0);
	// The curve's handles: out of each side, as far as the board's (half the distance, up to 150 board px).
	const k = Math.min(len * 0.5, 150 * z);
	const [ax, ay] = SIDE[e.fromSide];
	const [bx, by] = SIDE[e.toSide];
	const c0x = x0 + ax * k;
	const c0y = y0 + ay * k;
	const c1x = x1 + bx * k;
	const c1y = y1 + by * k;
	const minX = Math.min(x0, x1, c0x, c1x);
	const maxX = Math.max(x0, x1, c0x, c1x);
	const minY = Math.min(y0, y1, c0y, c1y);
	const maxY = Math.max(y0, y1, c0y, c1y);
	if (!(maxX >= -2 && maxY >= -2 && minX <= w + 2 && minY <= h + 2)) return false;
	// Too far in to place the curve in the browser's numbers: a straight line between the ends, clipped.
	const huge = Math.max(Math.abs(minX), Math.abs(maxX), Math.abs(minY), Math.abs(maxY)) > CLAMP_PX;
	const lw = Math.max(0.75, (e.width ?? 3) * (e.scale ?? 1) * z);
	const color = e.color || theme.text;
	g.globalAlpha = 1;
	g.strokeStyle = color;
	g.fillStyle = color;
	g.lineWidth = lw;
	g.lineCap = "round";
	g.beginPath();
	if (huge) {
		const seg = clipPolygon([x0, y0, x1, y1, x1 + (y1 - y0) * 1e-9, y1 - (x1 - x0) * 1e-9], -64, -64, w + 64, h + 64);
		if (seg.length < 4) return false;
		g.moveTo(seg[0]!, seg[1]!);
		for (let i = 2; i < seg.length; i += 2) g.lineTo(seg[i]!, seg[i + 1]!);
	} else {
		g.moveTo(x0, y0);
		g.bezierCurveTo(c0x, c0y, c1x, c1y, x1, y1);
	}
	g.stroke();
	const head = Math.max(6, lw * 4);
	if (!huge && head < 2000) {
		const arrow = (x: number, y: number, dx: number, dy: number) => {
			// Points into the card, along the side's way in.
			const ux = -dx;
			const uy = -dy;
			g.beginPath();
			g.moveTo(x, y);
			g.lineTo(x - ux * head - uy * head * 0.5, y - uy * head + ux * head * 0.5);
			g.lineTo(x - ux * head + uy * head * 0.5, y - uy * head - ux * head * 0.5);
			g.closePath();
			g.fill();
		};
		if (e.toEnd) arrow(x1, y1, bx, by);
		if (e.fromEnd) arrow(x0, y0, ax, ay);
	}
	if (e.label && 14 * z >= 6 && 14 * z <= 400 && !huge) {
		const mx = (x0 + 3 * c0x + 3 * c1x + x1) / 8;
		const my = (y0 + 3 * c0y + 3 * c1y + y1) / 8;
		g.font = `${14 * z}px ${theme.font}`;
		g.textAlign = "center";
		g.textBaseline = "middle";
		const tw = g.measureText(e.label).width;
		g.fillStyle = theme.page ?? (theme.dark ? "#1e1e1e" : "#ffffff");
		g.fillRect(mx - tw / 2 - 4 * z, my - 10 * z, tw + 8 * z, 20 * z);
		g.fillStyle = theme.text;
		g.fillText(e.label, mx, my);
		g.textAlign = "start";
	}
	return true;
}

/** A connector along its route (polyline), with its arrow heads and label. */
function drawRoute(g: CanvasRenderingContext2D, e: PaperEdge, pts: { x: number; y: number }[], sx: (x: number) => number, sy: (y: number) => number, z: number, w: number, h: number, theme: PaperTheme): boolean {
	const xs = pts.map((p) => sx(p.x));
	const ys = pts.map((p) => sy(p.y));
	const minX = Math.min(...xs);
	const maxX = Math.max(...xs);
	const minY = Math.min(...ys);
	const maxY = Math.max(...ys);
	if (!(maxX >= -2 && maxY >= -2 && minX <= w + 2 && minY <= h + 2)) return false;
	const huge = Math.max(Math.abs(minX), Math.abs(maxX), Math.abs(minY), Math.abs(maxY)) > CLAMP_PX;
	const lw = Math.max(0.75, (e.width ?? 3) * (e.scale ?? 1) * z);
	const color = e.color || theme.text;
	g.globalAlpha = 1;
	g.strokeStyle = color;
	g.fillStyle = color;
	g.lineWidth = lw;
	g.lineCap = "round";
	g.lineJoin = "round";
	g.beginPath();
	if (huge) {
		// Each piece clipped to the view (the numbers stay within what the browser can place).
		for (let i = 1; i < xs.length; i++) {
			const x0 = xs[i - 1]!;
			const y0 = ys[i - 1]!;
			const x1 = xs[i]!;
			const y1 = ys[i]!;
			const seg = clipPolygon([x0, y0, x1, y1, x1 + (y1 - y0) * 1e-9, y1 - (x1 - x0) * 1e-9], -64, -64, w + 64, h + 64);
			if (seg.length < 4) continue;
			g.moveTo(seg[0]!, seg[1]!);
			for (let k = 2; k < seg.length; k += 2) g.lineTo(seg[k]!, seg[k + 1]!);
		}
	} else {
		g.moveTo(xs[0]!, ys[0]!);
		for (let i = 1; i < xs.length; i++) g.lineTo(xs[i]!, ys[i]!);
	}
	g.stroke();
	const head = Math.max(6, lw * 4);
	const n = xs.length;
	const arrow = (x: number, y: number, px: number, py: number) => {
		// Along the last piece, pointing at (x, y).
		const d = Math.hypot(x - px, y - py) || 1;
		const ux = (x - px) / d;
		const uy = (y - py) / d;
		g.beginPath();
		g.moveTo(x, y);
		g.lineTo(x - ux * head - uy * head * 0.5, y - uy * head + ux * head * 0.5);
		g.lineTo(x - ux * head + uy * head * 0.5, y - uy * head - ux * head * 0.5);
		g.closePath();
		g.fill();
	};
	if (!huge && head < 2000) {
		if (e.toEnd) arrow(xs[n - 1]!, ys[n - 1]!, xs[n - 2]!, ys[n - 2]!);
		if (e.fromEnd) arrow(xs[0]!, ys[0]!, xs[1]!, ys[1]!);
	}
	if (e.label && 14 * z >= 6 && 14 * z <= 400 && !huge) {
		// In the middle of the route's length.
		let total = 0;
		for (let i = 1; i < n; i++) total += Math.hypot(xs[i]! - xs[i - 1]!, ys[i]! - ys[i - 1]!);
		let left = total / 2;
		let mx = xs[0]!;
		let my = ys[0]!;
		for (let i = 1; i < n; i++) {
			const l = Math.hypot(xs[i]! - xs[i - 1]!, ys[i]! - ys[i - 1]!);
			if (left <= l) {
				const t = l ? left / l : 0;
				mx = xs[i - 1]! + (xs[i]! - xs[i - 1]!) * t;
				my = ys[i - 1]! + (ys[i]! - ys[i - 1]!) * t;
				break;
			}
			left -= l;
		}
		g.font = `${14 * z}px ${theme.font}`;
		g.textAlign = "center";
		g.textBaseline = "middle";
		const tw = g.measureText(e.label).width;
		g.fillStyle = theme.page ?? (theme.dark ? "#1e1e1e" : "#ffffff");
		g.fillRect(mx - tw / 2 - 4 * z, my - 10 * z, tw + 8 * z, 20 * z);
		g.fillStyle = theme.text;
		g.fillText(e.label, mx, my);
		g.textAlign = "start";
	}
	return true;
}

/** Lines of a card's text wrapped to `width` board px at 16 px (cached; sizes scale from there). */
const wraps = new Map<string, string[]>();
function wrapText(g: CanvasRenderingContext2D, text: string, width: number, font: string): string[] {
	const key = `${font}|${Math.round(width)}|${text}`;
	let lines = wraps.get(key);
	if (lines) return lines;
	g.save();
	g.setTransform(1, 0, 0, 1, 0, 0);
	g.font = `16px ${font}`;
	lines = [];
	for (const para of text.split("\n")) {
		if (!para.trim()) {
			lines.push("");
			continue;
		}
		let line = "";
		for (const word of para.split(/(\s+)/)) {
			const next = line + word;
			if (line && g.measureText(next.trimEnd()).width > width) {
				lines.push(line.trimEnd());
				line = word.trimStart();
			} else line = next;
		}
		if (line.trim()) lines.push(line.trimEnd());
	}
	g.restore();
	if (wraps.size > 3000) wraps.clear();
	wraps.set(key, lines);
	return lines;
}

/** A text card's text, wrapped as on the board (12 px padding, 1.5 line height), only the lines in view. */
function drawText(g: CanvasRenderingContext2D, c: PaperCard, x0: number, y0: number, z: number, w: number, h: number, theme: PaperTheme, dpr: number): void {
	const k = c.scale ?? 1;
	if (c.lines?.length) {
		// Its real card's own lines, at their places: the same words on each line at every zoom.
		const kz = k * z;
		for (const l of c.lines) {
			const fs = l.fs * kz;
			const y = y0 + l.y * kz;
			if (y > h || y + fs * 1.6 < 0) continue;
			if (fs < 5) {
				g.globalAlpha = 0.35;
				g.fillStyle = l.color || theme.text;
				g.fillRect(x0 + l.x * kz, y + fs * 0.3, Math.max(1, l.t.length * l.fs * 0.5 * kz), Math.max(0.5, fs * 0.6));
				g.globalAlpha = 1;
				continue;
			}
			drawLabel(g, l.t, x0 + l.x * kz, y, fs, w, h, { ...theme, text: l.color || theme.text, font: l.font || theme.font, fontPre: l.pre }, dpr);
		}
		return;
	}
	const size = (c.fontSize ?? 16) / 16;
	const lines = wrapText(g, c.text ?? "", Math.max(10, (c.w / k - 24) / size), theme.font);
	const fs = 16 * size * k * z;
	const lh = fs * 1.5;
	const pad = 12 * k * z;
	const top = y0 + pad + fs * 0.25;
	const first = Math.max(0, Math.floor((0 - top) / lh) - 1);
	const last = Math.min(lines.length - 1, Math.ceil((h - top) / lh) + 1);
	for (let i = first; i <= last; i++) {
		const line = lines[i];
		if (!line) continue;
		const y = top + i * lh;
		if (y > h || y + lh < 0) continue;
		if (fs < 5) {
			// Too small to read: a gray bar where the line is.
			g.globalAlpha = 0.35;
			g.fillStyle = theme.text;
			g.fillRect(x0 + pad, y + fs * 0.2, Math.min(c.w / k - 24, line.length * 8 * size) * k * z, Math.max(0.5, fs * 0.6));
			g.globalAlpha = 1;
			continue;
		}
		drawLabel(g, line, x0 + pad, y, fs, w, h, theme, dpr);
	}
}

const fontOk = new Map<string, string>();
let fontProbe: CanvasRenderingContext2D | null = null;

/**
 * A font family the canvas can use: a family list it cannot read (a theme's value still holding
 * var(), a name it refuses) left the canvas on its last font, and big text came out in another font
 * with the letters spread apart (10 Dec). Falls back to the family read from an element, then sans-serif.
 */
export function canvasFont(family: string, el?: Element): string {
	const known = fontOk.get(family);
	if (known !== undefined) return known;
	fontProbe ??= document.createElement("canvas").getContext("2d");
	let ok = "sans-serif";
	if (fontProbe) {
		const test = (f: string) => {
			fontProbe!.font = "13px monospace";
			fontProbe!.font = `13px ${f}`;
			return fontProbe!.font !== "13px monospace";
		};
		if (family && !family.includes("var(") && test(family)) ok = family;
		else if (el) {
			const computed = el.win.getComputedStyle(el).fontFamily;
			if (computed && test(computed)) ok = computed;
		}
	}
	if (fontOk.size > 200) fontOk.clear();
	fontOk.set(family, ok);
	return ok;
}

/** Letters are drawn at this size and scaled: a font size of millions of pixels is not drawn at all. */
const BASE_FONT = 128;
const advances = new Map<string, number[]>();

/**
 * A card's label at any size: each letter is placed on its own from its advance (worked out once at
 * BASE_FONT), letters off screen are skipped, and each is drawn scaled from a point near it, so the
 * edge between a letter and the card stays where it is however far in the view goes.
 */
function drawLabel(g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, w: number, h: number, theme: PaperTheme, dpr: number): void {
	g.fillStyle = theme.text;
	g.textBaseline = "top";
	const pre = theme.fontPre ? `${theme.fontPre} ` : "";
	if (size <= BASE_FONT * 2) {
		g.font = `${pre}${size}px ${theme.font}`;
		g.fillText(text, x, y);
		return;
	}
	g.font = `${pre}${BASE_FONT}px ${theme.font}`;
	const key = `${pre}${theme.font}|${text}`;
	let adv = advances.get(key);
	const chars = Array.from(text);
	if (!adv) {
		adv = [];
		let at = 0;
		for (let i = 0; i <= chars.length; i++) {
			adv.push(at);
			if (i < chars.length) at = g.measureText(chars.slice(0, i + 1).join("")).width;
		}
		if (advances.size > 2000) advances.clear();
		advances.set(key, adv);
	}
	const k = size / BASE_FONT;
	// A letter's box: its advance across, about 1.3 em down (and a little to each side).
	if (y > h || y + size * 1.3 < 0) return;
	for (let i = 0; i < chars.length; i++) {
		const cx0 = x + adv[i]! * k;
		const cx1 = x + adv[i + 1]! * k;
		if (cx1 < -size * 0.2 || cx0 > w + size * 0.2) continue;
		g.setTransform(dpr * k, 0, 0, dpr * k, dpr * cx0, dpr * y);
		g.fillText(chars[i]!, 0, 0);
	}
	g.setTransform(dpr, 0, 0, dpr, 0, 0);
}

/** A frame (a light box with its band on top) or a group's outline, cut to just around the view. */
function drawBox(g: CanvasRenderingContext2D, c: PaperCard, look: PaperBoxLook, x0: number, y0: number, x1: number, y1: number, k: number, cut: (v: number, max: number) => number, w: number, h: number, theme: PaperTheme, dpr: number): void {
	const bx = cut(x0, w);
	const by = cut(y0, h);
	const bw = cut(x1, w) - bx;
	const bh = cut(y1, h) - by;
	if (bw < 2 || bh < 2) return;
	// Round corners only while the whole box is near the view (a cut box keeps square ends off screen).
	const whole = bx === x0 && by === y0 && bw === x1 - x0 && bh === y1 - y0;
	const r = whole ? Math.min(look.radius * k, bw / 2, bh / 2) : 0;
	const path = () => {
		g.beginPath();
		if (r > 0.5) g.roundRect(bx, by, bw, bh, r);
		else g.rect(bx, by, bw, bh);
	};
	g.save();
	if (look.kind === "frame") {
		path();
		g.fillStyle = look.bg || theme.card;
		g.globalAlpha = look.bg ? 0.35 : 0.55;
		g.fill();
		g.globalAlpha = 1;
		// The band on top, a shade darker: where the frame is taken to be moved.
		const head = Math.min((look.head ?? 0) * k, bh);
		if (head >= 3 && by === y0) {
			g.save();
			path();
			g.clip();
			g.fillStyle = look.color || theme.border;
			g.globalAlpha = 0.18;
			g.fillRect(bx, by, bw, head);
			g.restore();
		}
	}
	const lw = Math.max(0.5, Math.min(look.width * k, 40));
	g.lineWidth = lw;
	g.strokeStyle = look.color || theme.border;
	g.setLineDash(look.line === "dashed" ? [lw * 4, lw * 3] : look.line === "dotted" ? [lw, lw * 2] : []);
	path();
	g.stroke();
	if (look.dividers?.length) {
		g.beginPath();
		for (const d of look.dividers) {
			g.moveTo(x0 + d.x1 * (x1 - x0), y0 + d.y1 * (y1 - y0));
			g.lineTo(x0 + d.x2 * (x1 - x0), y0 + d.y2 * (y1 - y0));
		}
		g.stroke();
	}
	if (look.name && by === y0) {
		const size = Math.min(15 * k, 96);
		if (size >= 5) {
			g.setLineDash([]);
			g.fillStyle = look.color || theme.text;
			g.font = `600 ${size}px ${theme.font}`;
			g.textBaseline = "bottom";
			g.fillText(look.name, bx + Math.max(r, 4 * k), by - 3 * k, Math.max(1, bw - 8));
		}
	}
	if (look.folded && whole) {
		const size = Math.min(16 * k, bh * 0.5, 64);
		if (size >= 6) {
			g.setLineDash([]);
			g.fillStyle = theme.text;
			g.font = `${size}px ${theme.font}`;
			g.textAlign = "center";
			g.textBaseline = "middle";
			const head = look.kind === "frame" ? Math.min((look.head ?? 0) * k, bh) : 0;
			g.fillText(look.folded, bx + bw / 2, by + head + (bh - head) / 2, Math.max(1, bw - 8));
			g.textAlign = "start";
		}
	}
	g.restore();
	void c;
	void dpr;
}

/** The collapse / expand buttons beside cards with children, over the connectors (view px). */
export function drawBadges(g: CanvasRenderingContext2D, badges: PaperBadge[], dpr: number, theme: PaperTheme): void {
	if (!badges.length) return;
	const accent = theme.accent || "#7c5cff";
	g.save();
	g.setTransform(dpr, 0, 0, dpr, 0, 0);
	g.setLineDash([]);
	for (const b of badges) {
		g.beginPath();
		g.arc(b.x, b.y, b.r, 0, Math.PI * 2);
		g.fillStyle = b.count ? accent : theme.page || theme.card;
		g.fill();
		g.lineWidth = 1.5;
		g.strokeStyle = b.count ? accent : theme.border;
		g.stroke();
		g.fillStyle = b.count ? "#fff" : theme.text;
		if (b.count) {
			g.font = `600 ${Math.round(b.r * (b.count.length > 2 ? 0.8 : 1.05))}px ${theme.font}`;
			g.textAlign = "center";
			g.textBaseline = "middle";
			g.fillText(b.count, b.x, b.y + 0.5);
		} else g.fillRect(b.x - b.r * 0.5, b.y - 0.75, b.r, 1.5);
	}
	g.restore();
}

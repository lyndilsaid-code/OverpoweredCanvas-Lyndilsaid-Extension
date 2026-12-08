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
	/** Where each page link icon (and its name) was drawn, in view px: what a tap hits. */
	links: { id: string; x0: number; y0: number; x1: number; y1: number }[];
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
export function drawPaper(g: CanvasRenderingContext2D, w: number, h: number, dpr: number, cam: PaperCamera, cards: PaperCard[], carriers: PaperCarrier[], theme: PaperTheme, sheets: PaperSheet[] = [], pattern?: SheetPattern, ruling: Ruling = {}): DrawStats {
	const stats: DrawStats = { carriers: 0, strokes: 0, dots: 0, precise: 0, cards: 0, sheets: 0, links: [] };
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
		if (c.link) {
			drawLinkIcon(g, c, x0, y0, y1 - y0, w, h, theme, stats);
			continue;
		}
		const bx = cut(x0, w);
		const by = cut(y0, h);
		const bw = cut(x1, w) - bx;
		const bh = cut(y1, h) - by;
		g.globalAlpha = 1;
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
		if (c.label && 16 * z >= 5) {
			g.save();
			g.beginPath();
			g.rect(bx, by, bw, bh);
			g.clip();
			drawLabel(g, c.label, x0 + 12 * z, c.group ? y0 : y0 + 10 * z, 16 * z, w, h, theme, dpr);
			g.restore();
		}
	}
	g.setLineDash([]);

	// With sheets, ink shows only on paper (a line past the edge is cut there).
	g.save();
	if (sheets.length) {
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
		if (any) stats.carriers++;
	}
	g.restore();
	g.setTransform(1, 0, 0, 1, 0, 0);
	g.globalAlpha = 1;
	g.globalCompositeOperation = "source-over";
	return stats;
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
	if (size <= BASE_FONT * 2) {
		g.font = `${size}px ${theme.font}`;
		g.fillText(text, x, y);
		return;
	}
	g.font = `${BASE_FONT}px ${theme.font}`;
	const key = `${theme.font}|${text}`;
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

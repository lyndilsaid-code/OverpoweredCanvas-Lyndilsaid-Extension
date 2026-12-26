/**
 * Enhanced Markdown, phase 7: the pen on the text (pure, unit-tested). A stroke drawn over the
 * words of a block is read as a mark tied to those words, drawn neatly and kept with them when the
 * text changes or wraps:
 * - a closed loop round words: a box (square-ish loop) or an ellipse (round loop);
 * - a line under words, or through them: an underline, as in a word processor, from the first to
 *   the last (26 Dec: the pen never highlights, that is the highlighter's work);
 * - a vertical stroke (a zig-zag or a straight one) across a line of text: a divider between two words;
 * - an open bracket over words (up, across above them, down: ⊓): a half box (session 9).
 * Anything else stays a free stroke.
 */
import { inPolygon } from "../../geometry/ink";

export type MarkKind = "box" | "ellipse" | "underline" | "highlight" | "divider" | "halfbox";

/** A word of a block, where it is (sheet px) and its characters in the block's text [start, end). */
export interface WordBox {
	start: number;
	end: number;
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface Recognized {
	kind: MarkKind;
	/** Characters of the block's text the mark covers (a divider: from = to = the place between two words). */
	from: number;
	to: number;
	/** An underline: how far the stroke is from the foot of its words (the nearest line wins among blocks). */
	d?: number;
}

export interface SmartKinds {
	box: boolean;
	underline: boolean;
	divider: boolean;
}

type Pt = { x: number; y: number };

function bbox(pts: readonly Pt[]) {
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const p of pts) {
		minX = Math.min(minX, p.x);
		minY = Math.min(minY, p.y);
		maxX = Math.max(maxX, p.x);
		maxY = Math.max(maxY, p.y);
	}
	return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
}

function pathLength(pts: readonly Pt[]): number {
	let n = 0;
	for (let i = 1; i < pts.length; i++) n += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
	return n;
}

/** How many times the stroke turns back along an axis (small wobbles under `min` ignored). */
export function reversals(pts: readonly Pt[], axis: "x" | "y", min: number): number {
	let n = 0;
	let dir = 0;
	let anchor = pts[0]?.[axis] ?? 0;
	for (const p of pts) {
		const d = p[axis] - anchor;
		if (Math.abs(d) < min) continue;
		const s = Math.sign(d);
		if (dir && s !== dir) n++;
		dir = s;
		anchor = p[axis];
	}
	return n;
}

function area(pts: readonly Pt[]): number {
	let a = 0;
	for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j]!.x + pts[i]!.x) * (pts[j]!.y - pts[i]!.y);
	return Math.abs(a / 2);
}

/** Words by line (top to bottom), each line left to right. */
function lines(words: readonly WordBox[]): WordBox[][] {
	const sorted = [...words].sort((a, b) => a.y - b.y || a.x - b.x);
	const out: WordBox[][] = [];
	for (const w of sorted) {
		const line = out.find((l) => Math.abs(l[0]!.y + l[0]!.h / 2 - (w.y + w.h / 2)) < Math.min(l[0]!.h, w.h) * 0.5);
		if (line) line.push(w);
		else out.push([w]);
	}
	for (const l of out) l.sort((a, b) => a.x - b.x);
	return out;
}

const span = (ws: readonly WordBox[]) => ({ from: Math.min(...ws.map((w) => w.start)), to: Math.max(...ws.map((w) => w.end)) });

/** A stroke read against a block's words (`em`: the text size, px). */
export function recognize(pts: readonly Pt[], words: readonly WordBox[], em: number, kinds: SmartKinds): Recognized | null {
	if (pts.length < 2 || !words.length) return null;
	const b = bbox(pts);
	const first = pts[0]!;
	const last = pts[pts.length - 1]!;
	const diag = Math.hypot(b.w, b.h);
	const gap = Math.hypot(last.x - first.x, last.y - first.y);
	const len = pathLength(pts);
	// Closed: the ends meet, or the stroke went most of the way round (23 Dec: a loop left a little
	// open stayed a free stroke; the mark itself is always drawn closed).
	const closed = gap < Math.max(diag * 0.3, em * 0.6) || (gap < diag * 0.5 && len > diag * 2.2);
	// A loop round words: a box or an ellipse.
	if (kinds.box && closed && b.w > em * 0.8 && b.h > em * 0.6 && len > diag * 1.6) {
		const ring = gap > 0 ? [...pts, first] : pts;
		const inside = words.filter((w) => inPolygon({ x: w.x + w.w / 2, y: w.y + w.h / 2 }, ring as Pt[]));
		if (inside.length) return { kind: loopShape(ring), ...span(inside) };
	}
	// Session 9: up, across above words and down again (open at the bottom): a half box round them.
	if (kinds.box && !closed && b.w > em * 0.8 && b.h > em * 0.5) {
		const low = b.minY + b.h * 0.55;
		const ends = first.y > low && last.y > low && Math.abs(first.x - last.x) > b.w * 0.6;
		const mid = pts.filter((p) => p.x > b.minX + b.w * 0.25 && p.x < b.maxX - b.w * 0.25);
		const high = mid.length > 0 && mid.filter((p) => p.y < b.minY + b.h * 0.35).length >= mid.length * 0.7;
		if (ends && high) {
			const inside = words.filter((w) => w.x + w.w / 2 > b.minX && w.x + w.w / 2 < b.maxX && w.y + w.h / 2 > b.minY && w.y + w.h / 2 < b.maxY + em * 0.6);
			if (inside.length) return { kind: "halfbox", ...span(inside) };
		}
	}
	// Mostly sideways, under words or through them: an underline of the line whose foot is nearest.
	// A long stroke may slope a little (26 Dec), and big words (a heading's) leave more room under them.
	const scribble = reversals(pts, "x", em * 0.3) >= 3 || reversals(pts, "y", em * 0.3) >= 3;
	if (kinds.underline && !scribble && b.w > em * 0.8 && b.w > b.h) {
		const my = pts.reduce((s, p) => s + p.y, 0) / pts.length;
		let best: Recognized | null = null;
		for (const line of lines(words)) {
			const top = Math.min(...line.map((w) => w.y));
			const h = Math.max(...line.map((w) => w.h));
			if (b.h > Math.max(em * 1.6, h * 1.2, b.w * 0.12)) continue;
			const covered = line.filter((w) => Math.min(w.x + w.w, b.maxX) - Math.max(w.x, b.minX) > Math.min(w.w, em) * 0.4);
			if (!covered.length || my < top + h * 0.2 || my > top + h + Math.max(em * 0.8, h * 0.45)) continue;
			const d = Math.abs(my - (top + h));
			if (!best || d < best.d!) best = { kind: "underline", ...span(covered), d };
		}
		if (best) return best;
	}
	// Mostly up and down across a line of text: a divider between two words.
	if (kinds.divider && b.h > em * 0.7 && b.w < b.h * 0.9) {
		const mx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
		const mid = (b.minY + b.maxY) / 2;
		const line = lines(words).find((l) => l.some((w) => mid >= w.y - em * 0.3 && mid <= w.y + w.h + em * 0.3));
		if (line && mx > line[0]!.x - em && mx < line[line.length - 1]!.x + line[line.length - 1]!.w + em) {
			const before = line.filter((w) => w.x + w.w / 2 < mx);
			const at = before.length ? before[before.length - 1]!.end : line[0]!.start;
			return { kind: "divider", from: at, to: at };
		}
	}
	return null;
}

/**
 * A loop: a box or an ellipse (23 Dec: most hand-drawn rectangles came out as ellipses). A
 * rectangle reaches into the corners of its bounding box, an ellipse stays about 0.15 of the
 * diagonal away from them; when the corners are unclear, how much of the box it fills decides.
 */
export function loopShape(pts: readonly Pt[]): "box" | "ellipse" {
	const b = bbox(pts);
	const diag = Math.max(1, Math.hypot(b.w, b.h));
	const corners = [
		[b.minX, b.minY],
		[b.maxX, b.minY],
		[b.maxX, b.maxY],
		[b.minX, b.maxY],
	] as const;
	const near = corners.map(([cx, cy]) => Math.min(...pts.map((p) => Math.hypot(p.x - cx, p.y - cy))) / diag);
	const mean = near.reduce((a, v) => a + v, 0) / 4;
	if (mean < 0.075) return "box";
	if (mean > 0.11) return "ellipse";
	return area(pts) / Math.max(1, b.w * b.h) > 0.8 ? "box" : "ellipse";
}

/** Which of the same quotes in a text a place is (0 = the first). */
export function occurrenceAt(text: string, quote: string, at: number): number {
	let n = 0;
	for (let i = text.indexOf(quote); i >= 0 && i < at; i = text.indexOf(quote, i + 1)) n++;
	return n;
}

/** Where the n-th quote is now (the nearest one left when there are fewer, then without case; -1: gone). */
export function findQuote(text: string, quote: string, n: number): number {
	if (!quote) return -1;
	const at: number[] = [];
	for (let i = text.indexOf(quote); i >= 0; i = text.indexOf(quote, i + 1)) at.push(i);
	if (at.length) return at[Math.min(n, at.length - 1)]!;
	const low = text.toLocaleLowerCase().indexOf(quote.toLocaleLowerCase());
	return low;
}

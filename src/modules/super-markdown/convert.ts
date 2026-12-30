/**
 * Enhanced Markdown, phase 5: a part of the note shown in another form (pure, unit-tested).
 *
 * The note's text never changes when a part is converted: which blocks are shown as a mind map,
 * a diagram, a table or a grid is kept beside the note (in its ink file), by the anchors of the
 * part's first and last block. The hierarchy comes from the Markdown itself: headings by level,
 * list items by nesting, other blocks under the heading or item above them.
 *
 * This file builds the tree of a part, lays it out in each style (boxes and the lines between
 * them, in px, from the boxes' measured sizes), writes it as Mermaid, and reads a canvas back into
 * Markdown lines (the part edited on the Infinite paper).
 */
import type { CanvasFileData } from "../../data/json-canvas";
import { buildStructure } from "../canvas-markdown/structure";
import type { OutlineItem } from "../canvas-markdown/outline";
import type { MdBlock } from "./blocks";
import { blockAnchor, resolveAnchor, type InkAnchor } from "./ink";
import type { TableOptions } from "../infinite-map/indent-table";
import { subtreeEnd } from "./outline-edit";

export const CONV_KINDS = ["map", "radial", "fishbone", "tree", "diagram", "table", "columns", "grid", "zgrid", "itable", "mermaid", "para"] as const;
export type ConvKind = (typeof CONV_KINDS)[number];
/**
 * 23 Dec (session 7): conversions that draw nothing of their own, only change how the lines look:
 * as headings one level under the section's, or moved to a section of their own (shown alone
 * through a link on the line above).
 */
export const LOOK_KINDS = ["headings", "section", "page"] as const;
export type LookKind = (typeof LOOK_KINDS)[number];
/** What a conversion takes: the line's children (the line stays as it is), its sisters' children too, or the line itself. */
export type ConvTarget = "children" | "sisters" | "self";
/** The kinds drawn as boxes and lines (the others are tables and grids). */
export const BOX_KINDS: readonly ConvKind[] = ["map", "radial", "fishbone", "tree", "diagram"];

export type BoxShape = "rounded" | "rect" | "pill" | "plain";
export type LineStyle = "curve" | "elbow" | "straight";

export interface ConvStyle {
	/** Widest a box gets before its text wraps (em). */
	boxWidth: number;
	/** Room between boxes across and along the levels (em). */
	gapX: number;
	gapY: number;
	shape: BoxShape;
	line: LineStyle;
	/** Boxes take the level colors. */
	colors: boolean;
	/** Shrunk to the page's width, or let past the edge. */
	fit: "fit" | "overflow";
	/** Text size in the boxes (% of the note's). */
	size: number;
	/** 23 Dec. Shrunk to the page: a tap on a box zooms to it. */
	zoomCell: boolean;
	/** Deeper levels a little smaller, step by step (maps and diagrams, nested tables). */
	shrink: boolean;
	/** Starts at the indent of its first line, or at the left margin (the real indent never changes). */
	start: "indent" | "margin";
	/** The colors as the boxes' background, or as their text. */
	paint: "fill" | "text";
	/** One color per column (level), or per family (sisters share one, another mother another). */
	by: "column" | "family";
	/** Borders and connectors (px). */
	border: number;
	/** 23 Dec (session 6). Levels shown in the part (0: the whole hierarchy); what is deeper goes on after it as `rest` says. */
	depth: number;
	/** How the sub-outlines cut from the part go on (only the view: the note's indents never change). */
	rest: RestMode;
	/** Column table: entries in one column, then it goes on in the next; columns in one row, then a new row. */
	perColumn: number;
	perRow: number;
	/** The sign after a box whose sub-outline goes on outside the part (a tap goes there). */
	linkMark: string;
	/** A page of its own (26 Dec): the way back after its title's words ("" = in words). */
	backMark: string;
	/** Session 8: lines shown as headings outside a part go on one level under the section's heading, or start again from the first level. */
	heads: "next" | "top";
	/** 23 Dec (session 12b), zoom grid: a box's sub-grid shows once zoomed in on it, by its button, or small under its text. */
	reveal: ZgReveal;
	/** 29 Dec (session 8), one paragraph: the mother line above it as it is, or opening it in bold. */
	lead: "line" | "bold";
	/** 30 Dec, indented table: a line's children as rows, as a titled grid, or as that grid and a list; beside her or under her. */
	kids: TableOptions["kids"];
	flow: TableOptions["flow"];
}

/** How a zoom grid part shows a box's sub-grid (as the zoom grid view's choice). */
export const ZG_REVEALS = ["zoom", "icon", "inline"] as const;
export type ZgReveal = (typeof ZG_REVEALS)[number];

/**
 * What follows a part for the sub-outlines cut from it: as an outline from the left edge, as
 * headings from the edge, with a symbol, in the box's color, at their own indent, or in a
 * section of their own (shown alone through the box's link).
 */
export const REST_MODES = ["outline", "headings", "symbol", "color", "indent", "section"] as const;
export type RestMode = (typeof REST_MODES)[number];

/** What every kind has the same (23 Dec: the text as the note's, colors as cell backgrounds). */
const COMMON = { size: 100, zoomCell: false, shrink: true, start: "indent", paint: "fill", by: "family", border: 1.5, depth: 0, rest: "outline", perColumn: 5, perRow: 5, linkMark: "↘", backMark: "", heads: "next", reveal: "zoom", lead: "line", kids: "rows", flow: "right" } as const;

export const DEFAULT_STYLES: Record<ConvKind, ConvStyle> = {
	map: { ...COMMON, boxWidth: 14, gapX: 3, gapY: 0.8, shape: "rounded", line: "curve", colors: true, fit: "fit" },
	radial: { ...COMMON, boxWidth: 10, gapX: 2, gapY: 0.6, shape: "pill", line: "straight", colors: true, fit: "fit" },
	fishbone: { ...COMMON, boxWidth: 12, gapX: 2, gapY: 0.5, shape: "rect", line: "straight", colors: true, fit: "fit" },
	tree: { ...COMMON, boxWidth: 14, gapX: 2.5, gapY: 0.6, shape: "rect", line: "elbow", colors: true, fit: "fit" },
	diagram: { ...COMMON, boxWidth: 12, gapX: 1.5, gapY: 2, shape: "rounded", line: "elbow", colors: true, fit: "fit" },
	table: { ...COMMON, boxWidth: 12, gapX: 0.6, gapY: 0.4, shape: "rect", line: "straight", colors: true, fit: "fit", border: 1 },
	columns: { ...COMMON, boxWidth: 12, gapX: 0.6, gapY: 0.4, shape: "rect", line: "straight", colors: true, fit: "fit", by: "column", border: 1 },
	grid: { ...COMMON, boxWidth: 14, gapX: 0.8, gapY: 0.6, shape: "rounded", line: "straight", colors: true, fit: "fit" },
	zgrid: { ...COMMON, boxWidth: 12, gapX: 0, gapY: 0, shape: "rect", line: "straight", colors: true, fit: "fit", border: 1, perRow: 4, shrink: false },
	itable: { ...COMMON, boxWidth: 14, gapX: 0.5, gapY: 0.8, shape: "rect", line: "straight", colors: true, fit: "fit", border: 1.5, perRow: 3, shrink: false },
	mermaid: { ...COMMON, boxWidth: 14, gapX: 3, gapY: 0.8, shape: "rounded", line: "curve", colors: true, fit: "fit" },
	para: { ...COMMON, boxWidth: 60, gapX: 0, gapY: 0, shape: "plain", line: "straight", colors: false, paint: "text", fit: "fit", shrink: false, start: "margin" },
};

/** A level's text size when deeper levels shrink step by step (times the part's). */
export const shrinkAt = (depth: number): number => Math.max(0.62, 1 - 0.09 * Math.max(0, depth));

const SHAPES: readonly BoxShape[] = ["rounded", "rect", "pill", "plain"];
const LINES: readonly LineStyle[] = ["curve", "elbow", "straight"];

/** A converted part as kept with the note. */
export interface Conv {
	id: string;
	/** Its first and last block. */
	a: InkAnchor;
	z: InkAnchor;
	kind: ConvKind | LookKind;
	/** 23 Dec (session 7): "children": `a` is the mother line, shown as it is; the part is what is under it, starting from a box with her text. */
	target?: "children";
	/** This part's own style (over the settings). */
	opts?: Partial<ConvStyle>;
	/** Opened on the Infinite paper: the canvas, what each card was in the note, and the part's text then. */
	canvas?: string;
	cards?: Record<string, CardOrigin>;
	snap?: string;
	/** The canvas read back as it was written (a canvas only saved again, not changed, writes nothing). */
	base?: string;
	/** 23 Dec (session 6). A box's own choices, by its block's key (`cellKey`): its branch out of the part, its color. */
	cells?: Record<string, CellOpts>;
}

export interface CellOpts {
	/** Its sub-outline goes on outside the part (as the part's `rest` says), with a link both ways. */
	cut?: boolean;
	/** Its own color (over the level or family color). */
	color?: string;
}

/** The key a box's own choices are kept by (its text's key and which of the same). */
export function cellKey(blocks: readonly MdBlock[], i: number): string {
	const a = blockAnchor(blocks, i) as { b: string; n: number };
	return `${a.n}:${a.b}`;
}

/** What a card on the part's canvas was in the note: its kind, heading level, and the start of its line (marker, checkbox). */
export interface CardOrigin {
	k: string;
	l?: number;
	p?: string;
}

const num = (v: unknown, lo: number, hi: number): number | undefined => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined);

/** A style read from settings or a part (anything unreadable left out). */
export function readStyle(raw: unknown): Partial<ConvStyle> {
	if (!raw || typeof raw !== "object") return {};
	const r = raw as Record<string, unknown>;
	const out: Partial<ConvStyle> = {};
	const bw = num(r.boxWidth, 4, 60);
	if (bw !== undefined) out.boxWidth = bw;
	const gx = num(r.gapX, 0, 20);
	if (gx !== undefined) out.gapX = gx;
	const gy = num(r.gapY, 0, 20);
	if (gy !== undefined) out.gapY = gy;
	if (SHAPES.includes(r.shape as BoxShape)) out.shape = r.shape as BoxShape;
	if (LINES.includes(r.line as LineStyle)) out.line = r.line as LineStyle;
	if (typeof r.colors === "boolean") out.colors = r.colors;
	if (r.fit === "fit" || r.fit === "overflow") out.fit = r.fit;
	const size = num(r.size, 40, 200);
	if (size !== undefined) out.size = size;
	if (typeof r.zoomCell === "boolean") out.zoomCell = r.zoomCell;
	if (typeof r.shrink === "boolean") out.shrink = r.shrink;
	if (r.start === "indent" || r.start === "margin") out.start = r.start;
	if (r.paint === "fill" || r.paint === "text") out.paint = r.paint;
	if (r.by === "column" || r.by === "family") out.by = r.by;
	const border = num(r.border, 0, 8);
	if (border !== undefined) out.border = border;
	const depth = num(r.depth, 0, 12);
	if (depth !== undefined) out.depth = Math.round(depth);
	if (REST_MODES.includes(r.rest as RestMode)) out.rest = r.rest as RestMode;
	const pc = num(r.perColumn, 1, 50);
	if (pc !== undefined) out.perColumn = Math.round(pc);
	const pr = num(r.perRow, 1, 20);
	if (pr !== undefined) out.perRow = Math.round(pr);
	if (typeof r.linkMark === "string" && r.linkMark.length <= 40) out.linkMark = r.linkMark;
	if (typeof r.backMark === "string" && r.backMark.length <= 40) out.backMark = r.backMark;
	if (r.heads === "next" || r.heads === "top") out.heads = r.heads;
	if (r.lead === "line" || r.lead === "bold") out.lead = r.lead;
	if (r.kids === "rows" || r.kids === "grid" || r.kids === "both") out.kids = r.kids;
	if (r.flow === "right" || r.flow === "down") out.flow = r.flow;
	if (ZG_REVEALS.includes(r.reveal as ZgReveal)) out.reveal = r.reveal as ZgReveal;
	return out;
}

/** The style of every kind from settings (missing values from the defaults). */
export function readStyles(raw: unknown): Record<ConvKind, ConvStyle> {
	const out = {} as Record<ConvKind, ConvStyle>;
	const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
	for (const k of CONV_KINDS) out[k] = { ...DEFAULT_STYLES[k], ...readStyle(r[k]) };
	return out;
}

function readAnchor(raw: unknown): InkAnchor | null {
	const a = raw as Partial<{ b: string; n: number; line: number }> | undefined;
	if (!a || typeof a.b !== "string") return null;
	return { b: a.b, n: typeof a.n === "number" ? a.n : 0, line: typeof a.line === "number" ? a.line : 0 };
}

/** The converted parts kept with a note. */
export function readConvs(raw: unknown): Conv[] {
	if (!Array.isArray(raw)) return [];
	const out: Conv[] = [];
	for (const c of raw) {
		if (!c || typeof c !== "object") continue;
		const r = c as Record<string, unknown>;
		const a = readAnchor(r.a);
		const z = readAnchor(r.z);
		if (!a || !z || typeof r.id !== "string" || !(CONV_KINDS.includes(r.kind as ConvKind) || LOOK_KINDS.includes(r.kind as LookKind))) continue;
		const conv: Conv = { id: r.id, a, z, kind: r.kind as ConvKind | LookKind };
		if (r.target === "children") conv.target = "children";
		const opts = readStyle(r.opts);
		if (Object.keys(opts).length) conv.opts = opts;
		if (typeof r.canvas === "string") conv.canvas = r.canvas;
		if (r.cards && typeof r.cards === "object") conv.cards = r.cards as Record<string, CardOrigin>;
		if (typeof r.snap === "string") conv.snap = r.snap;
		if (typeof r.base === "string") conv.base = r.base;
		if (r.cells && typeof r.cells === "object") {
			const cells: Record<string, CellOpts> = {};
			for (const [k, v] of Object.entries(r.cells as Record<string, unknown>)) {
				const o = v as Partial<CellOpts> | null;
				if (!o || typeof o !== "object") continue;
				const c: CellOpts = {};
				if (o.cut === true) c.cut = true;
				if (typeof o.color === "string" && o.color.length < 40) c.color = o.color;
				if (Object.keys(c).length) cells[k] = c;
			}
			if (Object.keys(cells).length) conv.cells = cells;
		}
		out.push(conv);
	}
	return out;
}

/** A part's style: the settings for its kind, then the note's own choices, then the part's own. */
export function styleOf(conv: Conv, styles: Record<ConvKind, ConvStyle>, note?: Partial<ConvStyle>): ConvStyle {
	if (!CONV_KINDS.includes(conv.kind as ConvKind)) return { ...DEFAULT_STYLES.table, ...(note ?? {}), ...(conv.opts ?? {}) };
	const k = conv.kind as ConvKind;
	return { ...(styles[k] ?? DEFAULT_STYLES[k]), ...(note ?? {}), ...(conv.opts ?? {}) };
}

/**
 * Colors of a part's boxes (index into the palette): by column (level), or by family (each group
 * of sisters its own, in the order they come, so neighbors differ).
 */
export function familyColors(tree: ConvNode): Map<number, number> {
	const out = new Map<number, number>();
	let next = 0;
	const walk = (n: ConvNode) => {
		if (!n.children.length) return;
		const c = next++;
		for (const k of n.children) out.set(k.i, c);
		n.children.forEach(walk);
	};
	walk(tree);
	if (tree.i >= 0) out.set(tree.i, out.size ? next : 0);
	return out;
}

/** The blocks a part covers now [from, to), or null when it is gone. Parts that would overlap an earlier one are left out. */
export function convRanges(blocks: readonly MdBlock[], convs: readonly Conv[], shown: (i: number) => boolean = () => true): ConvRange[] {
	const found: ConvRange[] = [];
	for (const conv of convs) {
		if (isRoom(conv)) continue;
		const at = resolveAnchor(blocks, conv.a, shown);
		if (at < 0) continue;
		let last = resolveAnchor(blocks, conv.z, shown);
		if (last < at) last = subtreeEnd(blocks, at) - 1;
		// The mother's children: the part starts below her (she stays a line of her own).
		if (conv.target === "children") {
			last = Math.max(last, subtreeEnd(blocks, at) - 1);
			if (last <= at) continue;
			// A paragraph that she opens in bold takes her in.
			if (conv.kind === "para" && conv.opts?.lead === "bold") found.push({ conv, from: at, to: last + 1 });
			else found.push({ conv, from: at + 1, to: last + 1, mother: at });
			continue;
		}
		found.push({ conv, from: at, to: last + 1 });
	}
	found.sort((x, y) => x.from - y.from);
	const out: typeof found = [];
	let end = -1;
	for (const f of found) {
		if (f.from < end) continue;
		out.push(f);
		end = f.to;
	}
	return out;
}

/** What is under a line kept on a page of its own (26 Dec), or in a sub-section of its own (23 Dec): the same thing. */
export const isRoom = (c: Conv): boolean => c.target === "children" && (c.kind === "page" || c.kind === "section");

/**
 * The hidden pages of a note: each holds what is under its line, out of the note's own pages, and
 * is opened from that line. One may hold others. A page whose line went into a converted part (a
 * map, a table) shows there with the rest of the part.
 */
export function roomRanges(blocks: readonly MdBlock[], convs: readonly Conv[], ranges: readonly ConvRange[], shown: (i: number) => boolean = () => true): (ConvRange & { mother: number })[] {
	const out = new Map<number, ConvRange & { mother: number }>();
	for (const conv of convs) {
		if (!isRoom(conv)) continue;
		const mother = resolveAnchor(blocks, conv.a, shown);
		if (mother < 0 || out.has(mother)) continue;
		const to = subtreeEnd(blocks, mother);
		if (to <= mother + 1) continue;
		if (ranges.some((r) => !(LOOK_KINDS as readonly string[]).includes(r.conv.kind) && r.from <= mother && mother < r.to)) continue;
		out.set(mother, { conv, from: mother + 1, to, mother });
	}
	return [...out.values()].sort((a, b) => a.mother - b.mother);
}

/** A part where it is now: blocks [from, to), and the mother line it hangs from (target "children"). */
export interface ConvRange {
	conv: Conv;
	from: number;
	to: number;
	mother?: number;
}

/** A conversion of a line's children: their tree hangs from a box of the mother's own text. */
export function motherTree(tree: ConvNode, mother: number): ConvNode {
	const tops = tree.i < 0 ? tree.children : [tree];
	const shift = (n: ConvNode, d: number): ConvNode => ({ i: n.i, depth: d, children: n.children.map((c) => shift(c, d + 1)) });
	return { i: mother, depth: 0, children: tops.map((c) => shift(c, 1)) };
}

/** The blocks a choice of blocks converts: a heading with its section, an item with its sub-items, several from the first to the end of the last. */
export function rangeFor(blocks: readonly MdBlock[], chosen: readonly number[]): [number, number] | null {
	const list = [...new Set(chosen)].filter((i) => blocks[i]).sort((a, b) => a - b);
	if (!list.length) return null;
	const from = list[0]!;
	let to = from + 1;
	for (const i of list) to = Math.max(to, subtreeEnd(blocks, i));
	return [from, to];
}

export interface ConvNode {
	/** Block index (-1: the part's own root, when it has several tops). */
	i: number;
	depth: number;
	children: ConvNode[];
}

/** How deep a block sits: headings by level, items under them by nesting, other blocks are leaves. */
function rank(b: MdBlock): number {
	if (b.kind === "heading") return b.level ?? 1;
	if (b.kind === "item") return 10 + (b.depth ?? 0);
	// 23 Dec: a paragraph at the left edge after a list belongs to the heading, not to the list's last
	// item (an indented one goes on that item).
	return /^\S/.test(b.text) ? 10 : 100;
}

/** The tree of blocks [from, to): a root of its own (i = -1) unless the part has a single top. */
export function convTree(blocks: readonly MdBlock[], from: number, to: number): ConvNode {
	const root: ConvNode = { i: -1, depth: -1, children: [] };
	const stack: { node: ConvNode; r: number }[] = [{ node: root, r: -1 }];
	for (let i = from; i < to; i++) {
		const b = blocks[i];
		if (!b || b.kind === "front" || b.kind === "comment" || b.kind === "hr") continue;
		const r = rank(b);
		while (stack.length > 1 && stack[stack.length - 1]!.r >= r) stack.pop();
		const parent = stack[stack.length - 1]!.node;
		const node: ConvNode = { i, depth: 0, children: [] };
		parent.children.push(node);
		stack.push({ node, r });
	}
	const top = root.children.length === 1 ? root.children[0]! : root;
	const setDepth = (n: ConvNode, d: number) => {
		n.depth = d;
		for (const c of n.children) setDepth(c, d + 1);
	};
	setDepth(top, 0);
	return top;
}

/**
 * The part's tree as shown (23 Dec, session 6): levels past `depth` (0: all) and the branches of
 * boxes cut on their own are taken out. `cuts` are the shown boxes whose sub-outline goes on
 * outside the part, in the note's order; `rest` each block taken out, with the box it hangs from.
 */
export function pruneTree(tree: ConvNode, depth: number, cut: (i: number) => boolean = () => false): { tree: ConvNode; cuts: number[]; rest: Map<number, number> } {
	const base = tree.i < 0 ? 1 : 0;
	const cuts: number[] = [];
	const rest = new Map<number, number>();
	const drop = (n: ConvNode, from: number) => {
		rest.set(n.i, from);
		n.children.forEach((c) => drop(c, from));
	};
	const copy = (n: ConvNode): ConvNode => {
		const level = n.depth - base;
		const stop = n.i >= 0 && n.children.length > 0 && ((depth > 0 && level >= depth - 1) || cut(n.i));
		if (stop) {
			cuts.push(n.i);
			n.children.forEach((c) => drop(c, n.i));
			return { i: n.i, depth: n.depth, children: [] };
		}
		return { i: n.i, depth: n.depth, children: n.children.map(copy) };
	};
	return { tree: copy(tree), cuts, rest };
}

/** Every node of a tree, the root first. */
export function allNodes(tree: ConvNode): ConvNode[] {
	const out: ConvNode[] = [];
	const walk = (n: ConvNode) => {
		out.push(n);
		n.children.forEach(walk);
	};
	walk(tree);
	return out;
}

function leaves(n: ConvNode): number {
	return n.children.length ? n.children.reduce((s, c) => s + leaves(c), 0) : 1;
}

export interface ConvBox {
	i: number;
	depth: number;
	x: number;
	y: number;
	w: number;
	h: number;
	/** Hidden: the root a forest hangs from (tree and diagram). */
	hidden?: boolean;
}

export interface ConvLink {
	from: number;
	to: number;
	/** SVG path. */
	d: string;
	arrow?: boolean;
}

export interface ConvDrawing {
	boxes: ConvBox[];
	links: ConvLink[];
	width: number;
	height: number;
}

export interface LayoutOpts {
	/** Px. */
	gapX: number;
	gapY: number;
	line: LineStyle;
}

type Size = (i: number) => { w: number; h: number };

/** A line from one point to another in a style; `across` says whether the levels go sideways (curves bend that way). */
export function linkPath(x1: number, y1: number, x2: number, y2: number, style: LineStyle, across: boolean): string {
	const r = (v: number) => Math.round(v * 10) / 10;
	if (style === "straight") return `M${r(x1)} ${r(y1)}L${r(x2)} ${r(y2)}`;
	if (across) {
		const xm = (x1 + x2) / 2;
		if (style === "elbow") return `M${r(x1)} ${r(y1)}H${r(xm)}V${r(y2)}H${r(x2)}`;
		return `M${r(x1)} ${r(y1)}C${r(xm)} ${r(y1)} ${r(xm)} ${r(y2)} ${r(x2)} ${r(y2)}`;
	}
	const ym = (y1 + y2) / 2;
	if (style === "elbow") return `M${r(x1)} ${r(y1)}V${r(ym)}H${r(x2)}V${r(y2)}`;
	return `M${r(x1)} ${r(y1)}C${r(x1)} ${r(ym)} ${r(x2)} ${r(ym)} ${r(x2)} ${r(y2)}`;
}

/** Moves everything so the top-left corner is (0, 0). */
function normalize(boxes: ConvBox[], links: { from: number; to: number; pts: [number, number, number, number]; across: boolean; arrow?: boolean }[], o: LayoutOpts): ConvDrawing {
	const shown = boxes.filter((b) => !b.hidden);
	const minX = Math.min(...shown.map((b) => b.x));
	const minY = Math.min(...shown.map((b) => b.y));
	for (const b of boxes) {
		b.x -= minX;
		b.y -= minY;
	}
	const width = Math.max(0, ...shown.map((b) => b.x + b.w));
	const height = Math.max(0, ...shown.map((b) => b.y + b.h));
	return {
		boxes,
		width,
		height,
		links: links.map((l) => ({ from: l.from, to: l.to, d: linkPath(l.pts[0] - minX, l.pts[1] - minY, l.pts[2] - minX, l.pts[3] - minY, o.line, l.across), ...(l.arrow ? { arrow: true } : {}) })),
	};
}

type RawLink = { from: number; to: number; pts: [number, number, number, number]; across: boolean; arrow?: boolean };

/** One side of a tree going sideways (dir 1: right, -1: left), its top at `top`; the parent box given. */
function sideTree(kids: ConvNode[], parent: ConvBox, dir: 1 | -1, top: number, size: Size, o: LayoutOpts, boxes: ConvBox[], links: RawLink[], column?: (depth: number) => number): void {
	const heights = new Map<ConvNode, number>();
	const height = (n: ConvNode): number => {
		const own = size(n.i).h;
		const sum = n.children.length ? n.children.reduce((s, c) => s + height(c), 0) + o.gapY * (n.children.length - 1) : 0;
		const h = Math.max(own, sum);
		heights.set(n, h);
		return h;
	};
	for (const k of kids) height(k);
	const place = (n: ConvNode, p: ConvBox, y0: number) => {
		const { w, h } = size(n.i);
		const sh = heights.get(n)!;
		const x = column ? (dir > 0 ? column(n.depth) : -column(n.depth) - w) : dir > 0 ? p.x + p.w + o.gapX : p.x - o.gapX - w;
		const box: ConvBox = { i: n.i, depth: n.depth, x, y: y0 + (sh - h) / 2, w, h };
		boxes.push(box);
		if (!p.hidden) {
			const x1 = dir > 0 ? p.x + p.w : p.x;
			const x2 = dir > 0 ? box.x : box.x + box.w;
			links.push({ from: p.i, to: n.i, pts: [x1, p.y + p.h / 2, x2, box.y + h / 2], across: true });
		}
		let y = y0 + (sh - (n.children.reduce((s, c) => s + heights.get(c)!, 0) + o.gapY * Math.max(0, n.children.length - 1))) / 2;
		for (const c of n.children) {
			place(c, box, y);
			y += heights.get(c)! + o.gapY;
		}
	};
	let y = top;
	for (const k of kids) {
		place(k, parent, y);
		y += heights.get(k)! + o.gapY;
	}
}

function sideHeight(kids: ConvNode[], size: Size, o: LayoutOpts): number {
	const h = (n: ConvNode): number => Math.max(size(n.i).h, n.children.length ? n.children.reduce((s, c) => s + h(c), 0) + o.gapY * (n.children.length - 1) : 0);
	return kids.length ? kids.reduce((s, k) => s + h(k), 0) + o.gapY * (kids.length - 1) : 0;
}

/** Classic mind map: the root in the middle, its branches shared between the right and the left. */
export function layoutMap(tree: ConvNode, size: Size, o: LayoutOpts): ConvDrawing {
	const boxes: ConvBox[] = [];
	const links: RawLink[] = [];
	const rs = size(tree.i);
	const root: ConvBox = { i: tree.i, depth: 0, x: -rs.w / 2, y: -rs.h / 2, w: rs.w, h: rs.h };
	boxes.push(root);
	const total = leaves(tree);
	const right: ConvNode[] = [];
	const left: ConvNode[] = [];
	let acc = 0;
	for (const c of tree.children) {
		if (right.length === 0 || acc + leaves(c) / 2 <= total / 2) {
			right.push(c);
			acc += leaves(c);
		} else left.push(c);
	}
	sideTree(right, root, 1, -sideHeight(right, size, o) / 2, size, o, boxes, links);
	sideTree(left, root, -1, -sideHeight(left, size, o) / 2, size, o, boxes, links);
	return normalize(boxes, links, o);
}

/** Tree: the root on the left, each level a column to its right (columns lined up); several tops one under the other. */
export function layoutTree(tree: ConvNode, size: Size, o: LayoutOpts): ConvDrawing {
	const boxes: ConvBox[] = [];
	const links: RawLink[] = [];
	const hidden = tree.i < 0;
	const shift = hidden ? 1 : 0;
	const widest: number[] = [];
	for (const n of allNodes(tree)) if (!(hidden && n === tree)) widest[n.depth - shift] = Math.max(widest[n.depth - shift] ?? 0, size(n.i).w);
	const columns: number[] = [];
	let x = 0;
	for (let d = 0; d < widest.length; d++) {
		columns[d] = x;
		x += (widest[d] ?? 0) + o.gapX * 1.5;
	}
	const column = (d: number) => columns[d - shift] ?? 0;
	if (hidden) {
		const ghost: ConvBox = { i: -1, depth: 0, x: -o.gapX, y: 0, w: 0, h: 0, hidden: true };
		boxes.push(ghost);
		sideTree(tree.children, ghost, 1, 0, size, o, boxes, links, column);
		return normalize(boxes, links, o);
	}
	const rs = size(tree.i);
	const sh = sideHeight(tree.children, size, o);
	const root: ConvBox = { i: tree.i, depth: 0, x: 0, y: Math.max(0, sh - rs.h) / 2, w: rs.w, h: rs.h };
	boxes.push(root);
	sideTree(tree.children, root, 1, Math.max(0, rs.h - sh) / 2, size, o, boxes, links, column);
	return normalize(boxes, links, o);
}

/** Diagram (top-down flowchart): each level a row, children centered under their parent, arrows down. */
export function layoutDiagram(tree: ConvNode, size: Size, o: LayoutOpts): ConvDrawing {
	const boxes: ConvBox[] = [];
	const links: RawLink[] = [];
	const hidden = tree.i < 0;
	const tallest: number[] = [];
	for (const n of allNodes(tree)) if (!(hidden && n === tree)) tallest[n.depth] = Math.max(tallest[n.depth] ?? 0, size(n.i).h);
	const rows: number[] = [];
	let y = 0;
	tallest.forEach((h, d) => {
		rows[d] = y;
		y += (h ?? 0) + o.gapY;
	});
	const widths = new Map<ConvNode, number>();
	const width = (n: ConvNode): number => {
		const own = hidden && n === tree ? 0 : size(n.i).w;
		const sum = n.children.length ? n.children.reduce((s, c) => s + width(c), 0) + o.gapX * (n.children.length - 1) : 0;
		const w = Math.max(own, sum);
		widths.set(n, w);
		return w;
	};
	width(tree);
	const place = (n: ConvNode, left: number, parent: ConvBox | null) => {
		const ghost = hidden && n === tree;
		const { w, h } = ghost ? { w: 0, h: 0 } : size(n.i);
		const sw = widths.get(n)!;
		const box: ConvBox = { i: n.i, depth: n.depth, x: left + (sw - w) / 2, y: ghost ? 0 : rows[n.depth]!, w, h, ...(ghost ? { hidden: true } : {}) };
		boxes.push(box);
		if (parent && !parent.hidden) links.push({ from: parent.i, to: n.i, pts: [parent.x + parent.w / 2, parent.y + parent.h, box.x + w / 2, box.y], across: false, arrow: true });
		const kidsW = n.children.reduce((s, c) => s + widths.get(c)!, 0) + o.gapX * Math.max(0, n.children.length - 1);
		let x = left + (sw - kidsW) / 2;
		for (const c of n.children) {
			place(c, x, box);
			x += widths.get(c)! + o.gapX;
		}
	};
	place(tree, 0, null);
	return normalize(boxes, links, o);
}

/** Radial map: the root in the middle, each level a ring, every branch a slice as wide as its leaves. */
export function layoutRadial(tree: ConvNode, size: Size, o: LayoutOpts): ConvDrawing {
	const boxes: ConvBox[] = [];
	const links: RawLink[] = [];
	const nodes = allNodes(tree);
	const all = leaves(tree);
	let diag = 0;
	let tall = 0;
	for (const n of nodes) {
		const s = size(n.i);
		diag = Math.max(diag, Math.hypot(s.w, s.h));
		tall = Math.max(tall, s.h);
	}
	const ring = Math.max(diag * 0.75 + o.gapX, (all * (tall + o.gapY)) / (2 * Math.PI));
	const centers = new Map<ConvNode, { x: number; y: number }>();
	const place = (n: ConvNode, a0: number, a1: number) => {
		const s = size(n.i);
		const r = n.depth * ring;
		const mid = (a0 + a1) / 2;
		const c = { x: Math.cos(mid) * r, y: Math.sin(mid) * r };
		centers.set(n, c);
		boxes.push({ i: n.i, depth: n.depth, x: c.x - s.w / 2, y: c.y - s.h / 2, w: s.w, h: s.h });
		let a = a0;
		const total = leaves(n);
		for (const k of n.children) {
			const span = ((a1 - a0) * leaves(k)) / total;
			place(k, a, a + span);
			const kc = centers.get(k)!;
			links.push({ from: n.i, to: k.i, pts: [c.x, c.y, kc.x, kc.y], across: Math.abs(kc.x - c.x) > Math.abs(kc.y - c.y) });
			a += span;
		}
	};
	place(tree, -Math.PI / 2, (3 * Math.PI) / 2);
	return normalize(boxes, links, o);
}

/** Fishbone: the root as the head on the right, a spine to it, each branch a bone above or below with its sub-items listed along it. */
export function layoutFishbone(tree: ConvNode, size: Size, o: LayoutOpts): ConvDrawing {
	const boxes: ConvBox[] = [];
	const links: RawLink[] = [];
	const indent = o.gapX * 0.6;
	type Bone = { node: ConvNode; items: { n: ConvNode; rel: number }[]; w: number; h: number };
	const bones: Bone[] = tree.children.map((node) => {
		const items: { n: ConvNode; rel: number }[] = [];
		const walk = (n: ConvNode, rel: number) => {
			items.push({ n, rel });
			n.children.forEach((c) => walk(c, rel + 1));
		};
		node.children.forEach((c) => walk(c, 0));
		const own = size(node.i);
		const w = Math.max(own.w, ...items.map((it) => size(it.n.i).w + it.rel * indent));
		const h = items.reduce((s, it) => s + size(it.n.i).h + o.gapY, 0);
		return { node, items, w, h };
	});
	const reach = (b: Bone) => size(b.node.i).h + o.gapY + b.h + o.gapY;
	const up = Math.max(0, ...bones.filter((_, k) => k % 2 === 0).map(reach));
	const spineY = up;
	const slant = o.gapX * 1.2;
	let x = 0;
	for (let k = 0; k < bones.length; k += 2) {
		const pair = [bones[k]!, bones[k + 1]].filter(Boolean) as Bone[];
		const slot = Math.max(...pair.map((b) => b.w));
		pair.forEach((b, j) => {
			const top = j === 0;
			const own = size(b.node.i);
			const ext = reach(b);
			const label: ConvBox = { i: b.node.i, depth: b.node.depth, x: x + slot - own.w, y: top ? spineY - ext : spineY + ext - own.h, w: own.w, h: own.h };
			boxes.push(label);
			// The bone: from the label's corner to the spine, leaning toward the head.
			const bx0 = x + slot + o.gapX * 0.3;
			const by0 = top ? label.y + own.h : label.y;
			const bx1 = bx0 + slant;
			links.push({ from: tree.i, to: b.node.i, pts: [bx1, spineY, bx0, by0], across: false });
			const boneX = (yy: number) => bx0 + ((yy - by0) / (spineY - by0 || 1)) * slant;
			// Sub-items along the bone, in the note's order from top to bottom (above the spine under the label, below it down to the label).
			let y = top ? label.y + own.h + o.gapY : spineY + o.gapY;
			for (const it of b.items) {
				const s = size(it.n.i);
				const bx = x + slot - s.w - it.rel * indent;
				boxes.push({ i: it.n.i, depth: it.n.depth, x: bx, y, w: s.w, h: s.h });
				const mid = y + s.h / 2;
				links.push({ from: b.node.i, to: it.n.i, pts: [bx + s.w, mid, boneX(mid), mid], across: true });
				y += s.h + o.gapY;
			}
		});
		x += slot + slant + o.gapX * 2;
	}
	const head = size(tree.i);
	const headBox: ConvBox = { i: tree.i, depth: 0, x: x + o.gapX, y: spineY - head.h / 2, w: head.w, h: head.h };
	boxes.push(headBox);
	links.push({ from: -3, to: tree.i, pts: [0, spineY, headBox.x, spineY], across: true, arrow: true });
	const out = normalize(boxes, links, { ...o, line: "straight" });
	return out;
}

/** The layout of a box kind. */
export function layoutConv(kind: ConvKind, tree: ConvNode, size: Size, o: LayoutOpts): ConvDrawing {
	if (kind === "radial") return layoutRadial(tree, size, o);
	if (kind === "fishbone") return layoutFishbone(tree, size, o);
	if (kind === "tree") return layoutTree(tree, size, o);
	if (kind === "diagram") return layoutDiagram(tree, size, o);
	return layoutMap(tree, size, o);
}

/** Table rows: one row per leaf, each node a cell spanning the rows of its leaves, levels as columns. */
export function tableRows(tree: ConvNode): { node: ConvNode; span: number; col: number }[][] {
	const rows: { node: ConvNode; span: number; col: number }[][] = [];
	const tops = tree.i < 0 ? tree.children : [tree];
	const base = tree.i < 0 ? 1 : 0;
	const walk = (n: ConvNode, row: { node: ConvNode; span: number; col: number }[]) => {
		row.push({ node: n, span: leaves(n), col: n.depth - base });
		if (!n.children.length) {
			rows.push(row);
			return;
		}
		n.children.forEach((c, k) => walk(c, k === 0 ? row : []));
	};
	for (const t of tops) walk(t, []);
	return rows;
}

/** Text without Markdown marks, for Mermaid labels. */
export function plainText(md: string): string {
	return md
		.replace(/!?\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
		.replace(/!?\[\[([^\]]+)\]\]/g, (_, t: string) => t.split("#")[0]!.replace(/\.md$/, ""))
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/(\*\*|__|==|~~|\*|_|`)/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

/** The part as a Mermaid flowchart (top-down for the diagram, left to right otherwise). */
export function mermaidOf(tree: ConvNode, text: (i: number) => string, kind: ConvKind): string {
	const dir = kind === "diagram" || kind === "tree" || kind === "table" || kind === "columns" || kind === "grid" || kind === "zgrid" || kind === "itable" ? "TD" : "LR";
	const lines = [`flowchart ${dir}`];
	const id = new Map<ConvNode, string>();
	let k = 0;
	const label = (s: string) => `"${s.replace(/"/g, "#quot;")}"`;
	const walk = (n: ConvNode, parent: ConvNode | null) => {
		if (n.i >= 0) {
			const name = `n${k++}`;
			id.set(n, name);
			lines.push(`\t${name}[${label(plainText(text(n.i)))}]`);
			if (parent && id.has(parent)) lines.push(`\t${id.get(parent)} --> ${name}`);
		}
		n.children.forEach((c) => walk(c, n.i >= 0 ? n : parent));
	};
	walk(tree, null);
	return lines.join("\n");
}

/** What a block shows in a box: a heading or an item without its marks, other blocks as written. */
export function boxMarkdown(b: MdBlock): string {
	if (b.kind === "heading" || b.kind === "item") return b.body;
	return b.text;
}

/** The start of an item's first line (marker and checkbox), kept so it comes back the same. */
export function itemPrefix(b: MdBlock): string | undefined {
	if (b.kind !== "item") return undefined;
	// A packed note's first-level line has no bullet (blocks.ts).
	if (b.marker === "") return "";
	const m = /^\s*((?:[-*+]|\d{1,9}[.)])(?:[ \t]+\[.\])?[ \t]*)/.exec(b.text);
	return m ? m[1] : undefined;
}

/** The part as a canvas for the Infinite paper: its boxes as cards where the layout put them, joined parent to child. */
export function convCanvas(blocks: readonly MdBlock[], drawing: ConvDrawing, tree: ConvNode, pad: number): { canvas: CanvasFileData; cards: Record<string, CardOrigin> } {
	const cards: Record<string, CardOrigin> = {};
	const nodes: NonNullable<CanvasFileData["nodes"]> = [];
	const edges: NonNullable<CanvasFileData["edges"]> = [];
	const byI = new Map(drawing.boxes.map((b) => [b.i, b]));
	const idOf = (i: number) => `smd${i}`;
	for (const box of drawing.boxes) {
		if (box.i < 0) continue;
		const b = blocks[box.i];
		if (!b) continue;
		const id = idOf(box.i);
		const origin: CardOrigin = { k: b.kind };
		if (b.level) origin.l = b.level;
		const p = itemPrefix(b);
		if (p !== undefined) origin.p = p;
		cards[id] = origin;
		nodes.push({ id, type: "text", text: boxMarkdown(b), x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.w + pad * 2), height: Math.round(box.h + pad * 2) });
	}
	const side = (a: ConvBox, b: ConvBox): ["top" | "bottom" | "left" | "right", "top" | "bottom" | "left" | "right"] => {
		const dx = b.x + b.w / 2 - (a.x + a.w / 2);
		const dy = b.y + b.h / 2 - (a.y + a.h / 2);
		if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? ["right", "left"] : ["left", "right"];
		return dy >= 0 ? ["bottom", "top"] : ["top", "bottom"];
	};
	const childOrder: Record<string, string[]> = {};
	const walk = (n: ConvNode) => {
		if (n.i >= 0 && n.children.length) childOrder[idOf(n.i)] = n.children.map((c) => idOf(c.i));
		for (const c of n.children) {
			const a = byI.get(n.i);
			const b = byI.get(c.i);
			if (n.i >= 0 && a && b) {
				const [fromSide, toSide] = side(a, b);
				edges.push({ id: `e${n.i}-${c.i}`, fromNode: idOf(n.i), toNode: idOf(c.i), fromSide, toSide });
			}
			walk(c);
		}
	};
	walk(tree);
	// The order of the note is the map's child order (moving cards around does not reorder lines by accident).
	return { canvas: { nodes, edges, "x-opc": { v: 1, paperView: true, childOrder } } as CanvasFileData, cards };
}

/**
 * A part's canvas read back as Markdown: the cards' hierarchy by their connections, each card what
 * it was in the note (a heading stays a heading, with the level its new place needs; an item keeps
 * its marker; a paragraph stays one where it has no children), new cards as list items.
 */
export function canvasToLines(canvas: CanvasFileData, cards: Record<string, CardOrigin>, unit: string): string {
	const s = buildStructure(canvas, { rtl: false, freeLabel: "" });
	const byAlias = new Map([...s.alias].map(([id, a]) => [a, id]));
	const out: string[] = [];
	const blank = () => {
		if (out.length && out[out.length - 1] !== "") out.push("");
	};
	// A part of a packed note: its first level goes back as lines without a bullet, all others with one.
	const packed = Object.values(cards).some((c) => c.p === "");
	const bullet = (item: OutlineItem, depth: number) => {
		const origin = cards[byAlias.get(item.id ?? "") ?? ""];
		const bare = packed && depth === 0;
		const prefix = bare ? "" : origin?.p || "- ";
		const [first = "", ...rest] = (bare ? item.text.split("\n").join("<br>") : item.text).split("\n");
		const ind = unit.repeat(packed ? Math.max(0, depth - 1) : depth);
		out.push(`${ind}${prefix}${first}`);
		for (const l of rest) out.push(l.trim() ? `${ind}${" ".repeat(prefix.length)}${l}` : "");
		for (const c of item.children) bullet(c, depth + 1);
	};
	const walk = (items: OutlineItem[], headingLevel: number | null) => {
		let listOpen = false;
		for (const item of items) {
			if (item.kind === "free") {
				walk(item.children, headingLevel);
				continue;
			}
			const origin = cards[byAlias.get(item.id ?? "") ?? ""];
			if (origin?.k === "heading") {
				const own = origin.l ?? 1;
				const level = Math.min(6, headingLevel === null ? own : own > headingLevel ? own : headingLevel + 1);
				blank();
				out.push(`${"#".repeat(level)} ${item.text.split("\n").join(" ")}`);
				out.push("");
				listOpen = false;
				walk(item.children, level);
				continue;
			}
			if (origin && origin.k !== "item" && !item.children.length) {
				blank();
				out.push(item.text);
				out.push("");
				listOpen = false;
				continue;
			}
			if (!listOpen) blank();
			listOpen = true;
			bullet(item, 0);
		}
	};
	walk(s.items, null);
	while (out.length && out[out.length - 1] === "") out.pop();
	while (out.length && out[0] === "") out.shift();
	return out.join("\n");
}

/**
 * Enhanced Markdown, phase 8: the same conversions on the Infinite paper (pure, unit-tested).
 *
 * Cards chosen with the lasso (a card and its children) are shown in another form:
 * - mind maps (classic, radial, fishbone, tree) and the diagram: the cards themselves are arranged
 *   in that layout and joined by connectors, so they stay the same cards;
 * - pseudo-grid: the cards themselves in columns side by side, each in a frame;
 * - the two tables: a new card holds the table, tied to the cards. When a card changes, the table
 *   follows; text typed in a cell of the table goes back to its card.
 *
 * The hierarchy comes from the canvas, as Canvas → Markdown reads it (connectors, groups, places).
 * The layouts are the Enhanced Markdown ones (super-markdown/convert.ts).
 */
import type { CanvasFileData } from "../../data/json-canvas";
import type { CardRep } from "../../data/schema";
import { buildStructure } from "../canvas-markdown/structure";
import type { OutlineItem } from "../canvas-markdown/outline";
import { DEFAULT_STYLES, layoutConv, tableRows, type ConvKind, type ConvNode } from "../super-markdown/convert";

/** How a selection can be shown: the cards arranged (maps, diagram, grid) or a table card tied to them. */
export const REP_KINDS = ["map", "radial", "fishbone", "tree", "diagram", "grid", "table", "columns"] as const;
export type RepKind = (typeof REP_KINDS)[number];
export const TABLE_KINDS: readonly RepKind[] = ["table", "columns"];

export interface RepTree {
	tree: ConvNode;
	/** Card ids, by the tree's indices. */
	ids: string[];
}

/** The tree of the chosen cards (a root of its own, i = -1, when there are several tops). */
export function repTree(data: CanvasFileData, scope: ReadonlySet<string>, rtl = false): RepTree {
	const s = buildStructure(data, { rtl, freeLabel: "", scope });
	const byAlias = new Map([...s.alias].map(([id, a]) => [a, id]));
	const types = new Map((data.nodes ?? []).map((n) => [n.id, n.type]));
	const ids: string[] = [];
	const make = (item: OutlineItem): ConvNode[] => {
		const id = byAlias.get(item.id ?? "");
		// Groups and the free-cards list are not cards: what is in them hangs where they are.
		if (!id || types.get(id) === "group" || item.kind === "free") return item.children.flatMap(make);
		const node: ConvNode = { i: ids.push(id) - 1, depth: 0, children: [] };
		node.children = item.children.flatMap(make);
		return [node];
	};
	const tops = s.items.flatMap(make);
	const tree: ConvNode = tops.length === 1 ? tops[0]! : { i: -1, depth: -1, children: tops };
	const setDepth = (n: ConvNode, d: number) => {
		n.depth = d;
		for (const c of n.children) setDepth(c, d + 1);
	};
	setDepth(tree, 0);
	return { tree, ids };
}

/** The chosen cards and every card hanging from them by a connector (children added later are in too). */
export function withChildren(data: CanvasFileData, ids: readonly string[]): Set<string> {
	const known = new Set((data.nodes ?? []).filter((n) => n.type !== "group").map((n) => n.id));
	const out = new Set(ids.filter((id) => known.has(id)));
	let grew = true;
	while (grew) {
		grew = false;
		for (const e of data.edges ?? []) {
			if (out.has(e.fromNode) && !out.has(e.toNode) && known.has(e.toNode)) {
				out.add(e.toNode);
				grew = true;
			}
		}
	}
	return out;
}

export interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface Side {
	from: "top" | "right" | "bottom" | "left";
	to: "top" | "right" | "bottom" | "left";
}

/** The sides a connector from one box to another leaves and enters by. */
export function sidesBetween(a: Box, b: Box): Side {
	const dx = b.x + b.w / 2 - (a.x + a.w / 2);
	const dy = b.y + b.h / 2 - (a.y + a.h / 2);
	// Sideways when the boxes are more apart across than down (relative to their sizes).
	if (Math.abs(dx) / Math.max(1, (a.w + b.w) / 2) >= Math.abs(dy) / Math.max(1, (a.h + b.h) / 2)) return dx >= 0 ? { from: "right", to: "left" } : { from: "left", to: "right" };
	return dy >= 0 ? { from: "bottom", to: "top" } : { from: "top", to: "bottom" };
}

export interface Arranged {
	/** New top-left of each card, in the same units as the sizes given. */
	at: Map<string, { x: number; y: number }>;
	/** Mother → child pairs (connectors to have). */
	links: [string, string][];
	/** Pseudo-grid: the frames round each column (cards inside). */
	frames: { box: Box; ids: string[] }[];
}

/**
 * The cards arranged as a mind map, the diagram or a pseudo-grid. The first card of the tree keeps
 * its place (`anchor`: its current top-left); gaps are the Enhanced Markdown styles' (em), `unit` px per em.
 */
export function arrange(kind: RepKind, rt: RepTree, size: (id: string) => { w: number; h: number }, anchor: { x: number; y: number }, unit = 16): Arranged {
	const links: [string, string][] = [];
	const walk = (n: ConvNode) => {
		for (const c of n.children) {
			if (n.i >= 0) links.push([rt.ids[n.i]!, rt.ids[c.i]!]);
			walk(c);
		}
	};
	walk(rt.tree);
	const at = new Map<string, { x: number; y: number }>();
	if (kind === "grid") return { at, links: [], frames: gridArrange(rt, size, anchor, unit, at) };
	const style = DEFAULT_STYLES[kind as ConvKind] ?? DEFAULT_STYLES.map;
	const d = layoutConv(kind as ConvKind, rt.tree, (i) => size(rt.ids[i]!), { gapX: style.gapX * unit, gapY: style.gapY * unit, line: style.line });
	const top = rt.tree.i >= 0 ? rt.tree.i : rt.tree.children[0]?.i;
	const first = d.boxes.find((b) => !b.hidden && b.i === top) ?? d.boxes.find((b) => !b.hidden && b.i >= 0);
	if (!first) return { at, links, frames: [] };
	for (const b of d.boxes) if (!b.hidden && b.i >= 0) at.set(rt.ids[b.i]!, { x: anchor.x + b.x - first.x, y: anchor.y + b.y - first.y });
	return { at, links, frames: [] };
}

/** Pseudo-grid: the root on top, then its branches side by side, each one a column (its title, then what is under it, stepped by level). */
function gridArrange(rt: RepTree, size: (id: string) => { w: number; h: number }, anchor: { x: number; y: number }, unit: number, at: Map<string, { x: number; y: number }>): { box: Box; ids: string[] }[] {
	// In em, as the Enhanced Markdown grid (unit = px per em).
	const gap = 1.5 * unit;
	const pad = 1 * unit;
	const step = 1.75 * unit;
	const tops = rt.tree.i < 0 ? rt.tree.children : [rt.tree];
	let y = anchor.y;
	let groups = tops;
	if (tops.length === 1 && tops[0]!.children.length) {
		const root = rt.ids[tops[0]!.i]!;
		at.set(root, { ...anchor });
		y += size(root).h + gap;
		groups = tops[0]!.children;
	}
	const frames: { box: Box; ids: string[] }[] = [];
	let x = anchor.x;
	for (const g of groups) {
		const ids: string[] = [];
		let cy = y + pad;
		let right = x + pad;
		const place = (n: ConvNode, rel: number) => {
			const id = rt.ids[n.i]!;
			const s = size(id);
			at.set(id, { x: x + pad + rel * step, y: cy });
			ids.push(id);
			right = Math.max(right, x + pad + rel * step + s.w);
			cy += s.h + gap / 2;
			for (const c of n.children) place(c, rel + 1);
		};
		place(g, 0);
		const box = { x, y, w: right + pad - x, h: cy - gap / 2 + pad - y };
		frames.push({ box, ids });
		x += box.w + gap;
	}
	return frames;
}

/** A card's text in one table cell (Markdown table rules: no line breaks, pipes escaped). */
export function cellText(text: string): string {
	return text
		.trim()
		.replace(/\|/g, "\\|")
		.replace(/\r?\n/g, "<br>");
}

/** The card's text from a cell (as cellText wrote it). */
export function cardText(cell: string): string {
	return cell
		.replace(/^(?:&nbsp;)+/, "")
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/\\\|/g, "|")
		.trim();
}

/** The table card's text and which card each cell shows (row 0 is the header). */
export function tableOf(kind: RepKind, rt: RepTree, text: (id: string) => string, levelLabel: (n: number) => string): { md: string; cells: string[][]; cap?: string } {
	const tops = rt.tree.i < 0 ? rt.tree.children : [rt.tree];
	const single = tops.length === 1 && tops[0]!.children.length > 0;
	const cap = single ? rt.ids[tops[0]!.i]! : undefined;
	const cells: string[][] = [];
	const shown: string[][] = [];
	if (kind === "columns") {
		// One column per branch: its title on top, what is under it listed below, stepped by level.
		const groups = single ? tops[0]!.children : tops;
		cells.push(groups.map((g) => rt.ids[g.i]!));
		shown.push(groups.map((g) => cellText(text(rt.ids[g.i]!))));
		const cols = groups.map((g) => {
			const list: [string, number][] = [];
			const walk = (n: ConvNode, rel: number) => {
				list.push([rt.ids[n.i]!, rel]);
				n.children.forEach((c) => walk(c, rel + 1));
			};
			g.children.forEach((c) => walk(c, 0));
			return list;
		});
		const rows = Math.max(0, ...cols.map((c) => c.length));
		for (let r = 0; r < rows; r++) {
			cells.push(cols.map((c) => c[r]?.[0] ?? ""));
			shown.push(cols.map((c) => (c[r] ? "&nbsp;&nbsp;".repeat(c[r]![1]) + cellText(text(c[r]![0])) : "")));
		}
	} else {
		// One column per level; a card spanning several rows is written in the first of them.
		const sub: ConvNode = single ? { ...tops[0]!, i: -1, depth: -1 } : rt.tree;
		const rows = tableRows(sub);
		const n = Math.max(1, ...rows.map((r) => Math.max(0, ...r.map((c) => c.col + 1))));
		cells.push(Array.from({ length: n }, () => ""));
		shown.push(Array.from({ length: n }, (_, k) => levelLabel(k + (single ? 2 : 1))));
		for (const row of rows) {
			const ids = Array.from({ length: n }, () => "");
			for (const c of row) if (c.col >= 0 && c.col < n) ids[c.col] = rt.ids[c.node.i] ?? "";
			cells.push(ids);
			shown.push(ids.map((id) => (id ? cellText(text(id)) : "")));
		}
	}
	const width = Math.max(1, ...cells.map((r) => r.length));
	const line = (r: string[]) => `| ${Array.from({ length: width }, (_, k) => r[k] ?? "").join(" | ")} |`;
	const out: string[] = [];
	if (cap) out.push(`**${text(cap).trim().replace(/\r?\n/g, " ")}**`, "");
	out.push(line(shown[0] ?? []), `|${Array.from({ length: width }, () => " --- ").join("|")}|`);
	for (const r of shown.slice(1)) out.push(line(r));
	return { md: out.join("\n"), cells, ...(cap ? { cap } : {}) };
}

/** Splits a table line into its cells (escaped pipes stay in the cell). */
function splitRow(line: string): string[] {
	const s = line.trim().replace(/^\|/, "").replace(/\|$/, "");
	const out: string[] = [];
	let cur = "";
	for (let i = 0; i < s.length; i++) {
		if (s[i] === "\\" && s[i + 1] === "|") {
			cur += "\\|";
			i++;
		} else if (s[i] === "|") {
			out.push(cur.trim());
			cur = "";
		} else cur += s[i];
	}
	out.push(cur.trim());
	return out;
}

/**
 * What was typed in the table card: the cards whose cell (or caption) now says something else than
 * the table last written. Cells without a card and the header of levels are not read.
 */
export function tableEdits(edited: string, rep: CardRep): Map<string, string> {
	const out = new Map<string, string>();
	const lines = edited.split(/\r?\n/);
	const prev = rep.last.split(/\r?\n/);
	const rowsOf = (ls: string[]) => ls.filter((l) => l.trim().startsWith("|")).filter((l) => !/^\|?\s*:?-{3,}/.test(l.trim().replace(/^\|\s*/, "")));
	const capOf = (ls: string[]) => ls.find((l) => l.trim() && !l.trim().startsWith("|"))?.trim().replace(/^\*\*(.*)\*\*$/, "$1");
	if (rep.cap) {
		const now = capOf(lines);
		const was = capOf(prev);
		if (now !== undefined && now !== was && now.trim()) out.set(rep.cap, now.trim());
	}
	const now = rowsOf(lines).map(splitRow);
	const was = rowsOf(prev).map(splitRow);
	rep.cells.forEach((row, r) => {
		row.forEach((id, c) => {
			if (!id) return;
			const a = now[r]?.[c];
			const b = was[r]?.[c];
			if (a === undefined || a === b) return;
			out.set(id, cardText(a));
		});
	});
	return out;
}

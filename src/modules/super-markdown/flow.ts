/**
 * Enhanced Markdown: blocks poured onto sheets of paper (pure, unit-tested). Each block keeps its
 * height (measured on screen at the sheet's text width); this says on which sheet it goes and how
 * far down. A heading never stays alone at the foot of a sheet; a block taller than a whole sheet
 * gets a sheet of its own, made as tall as it needs.
 */
import type { BlockKind } from "./blocks";

export interface FlowItem {
	kind: BlockKind;
	height: number;
	/** Left indent inside the text area (list nesting). */
	indent: number;
	/** Its width, when set by the caller (blocks going past the page's edge); else the text width less the indent. */
	width?: number;
	/** Hidden blocks (front matter, comments) take no room. */
	hidden?: boolean;
}

export interface Placed {
	sheet: number;
	x: number;
	y: number;
	w: number;
	/** The height shown here (only the block's first part when it goes on on the next page). */
	h: number;
	/** Set when the block is split across pages: its whole height (the rest is in `SectionFlow.pieces`). */
	full?: number;
}

export interface FlowPage {
	/** Sheet size and the margin around the text (sheet px). */
	width: number;
	height: number;
	margin: number;
	/** Room between blocks, in px at the text size (the base unit). */
	em: number;
}

export interface FlowResult {
	placed: (Placed | null)[];
	/** Each sheet's height (taller than the page only when one block needs it). */
	sheets: number[];
}

/** A heading lower than this share of the text area goes to the next sheet with its text. */
const HEADING_KEEP = 0.85;

/** Room above a block, after the block before it (in em). */
export function gapBefore(kind: BlockKind, prev: BlockKind | null): number {
	if (prev === null) return 0;
	if (kind === "heading") return 1.1;
	if (kind === "item" && prev === "item") return 0.15;
	if (prev === "heading") return 0.5;
	return 0.75;
}

export function flowBlocks(items: FlowItem[], page: FlowPage): FlowResult {
	const area = page.height - page.margin * 2;
	const width = page.width - page.margin * 2;
	const placed: (Placed | null)[] = [];
	const sheets: number[] = [page.height];
	let sheet = 0;
	/** How far down the text area is filled on the current sheet. */
	let y = 0;
	let prev: BlockKind | null = null;
	items.forEach((it, i) => {
		if (it.hidden) {
			placed.push(null);
			return;
		}
		const gap = y === 0 ? 0 : gapBefore(it.kind, prev) * page.em;
		let top = y + gap;
		const fits = top + it.height <= area;
		// A heading near the foot of the sheet goes on with what follows it.
		const next = items.slice(i + 1).find((n) => !n.hidden);
		const lonely = it.kind === "heading" && y > 0 && next && (top > area * HEADING_KEEP || top + it.height + page.em + next.height > area);
		if ((!fits || lonely) && y > 0) {
			sheet++;
			sheets.push(page.height);
			top = 0;
		}
		const indent = it.width === undefined ? Math.min(it.indent, width * 0.6) : it.indent;
		placed.push({ sheet, x: page.margin + indent, y: page.margin + top, w: it.width ?? width - indent, h: it.height });
		y = top + it.height;
		// Taller than the page: its sheet grows.
		if (y > area) sheets[sheet] = Math.max(sheets[sheet]!, y + page.margin * 2);
		prev = it.kind;
	});
	return { placed, sheets };
}

/** Where each sheet starts (sheets are stacked top to bottom with `gap` between them). */
export function sheetTops(heights: number[], gap: number): number[] {
	const out: number[] = [];
	let y = 0;
	for (const h of heights) {
		out.push(y);
		y += h + gap;
	}
	return out;
}

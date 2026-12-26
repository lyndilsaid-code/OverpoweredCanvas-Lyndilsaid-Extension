/**
 * Header cards (pure). A card marked as a header (x-opc `header`: 0 = automatic level, 1–6 = a
 * level of its own), or whose text starts with Markdown heading marks (`## …`), leaves the outline
 * in the Markdown note and becomes a real heading that starts its own block; its children go on
 * as the outline below it. Both kinds go through the same code (headerOf → extractHeaders).
 *
 * - Automatic level: one below the nearest heading above it (its map's root or a header card),
 *   at any depth: a header under plain lines of an H2 is an H3. A level of its own can only go
 *   deeper. Past H6 it stays in the outline, as pages do.
 * - Within a heading, the plain lines come first, then the sub-headings in outline order (a
 *   heading's block ends where the next heading starts). A header lifted out from under a plain
 *   line goes back under that line when the note is applied to the canvas (see apply.ts).
 * - Automatic header rules (a setting) make more cards headers at the automatic level: those with
 *   at least N children, or those down to depth N of their map (its first card is depth 1). A
 *   card's own setting wins: a level, "automatic", or "never a header" (`header: -1`).
 * - The automatic rules never change the hierarchy (26 Dec): a card under a plain line stays in the
 *   outline with it, and the plain sisters after a header sister are headers too (as plain lines
 *   they would be read as part of her section, or have to go before her).
 */
import type { CanvasNodeData } from "../../data/json-canvas";
import type { OutlineItem } from "./outline";

/** Which cards the automatic header rules make headers (off when absent). */
export interface AutoHeaders {
	rule: "children" | "depth";
	n: number;
}

/** A card's own "never a header" (wins over the automatic rules). */
export const NOT_HEADER = -1;

/** The rules the Canvas ⇄ Markdown settings set, for other views of the same outline (text pages). */
export const autoHeadersHost: { rules: AutoHeaders | null } = { rules: null };

/** Whether the rules make a card with `children` children at `depth` (its map's first card: 1) a header. */
export function autoHeader(rules: AutoHeaders | null | undefined, children: number, depth: number): boolean {
	if (!rules || rules.n < 1) return false;
	return rules.rule === "children" ? children >= rules.n : depth >= 2 && depth <= rules.n;
}

/** Heading marks at the start of a card's text. */
const MARKS = /^(#{1,6})[ \t]+(?=\S)/;

function isPlainObject(v: unknown): v is Record<string, unknown> {
	return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The heading marks a text starts with (1–6), else 0. */
export function headingMarks(text: string): number {
	return MARKS.exec(text)?.[1]!.length ?? 0;
}

/** The text without the heading marks it starts with. */
export function withoutMarks(text: string): string {
	return text.replace(MARKS, "");
}

/** The level a card's text marks or its x-opc data sets; 0: automatic; undefined: not a header. */
export function headerOf(node: CanvasNodeData): number | undefined {
	const own = headerSetting(node);
	return own === "never" ? undefined : own;
}

/**
 * A card's own header setting: a level (1–6), 0 (automatic), "never" (not a header, whatever the
 * automatic rules say), or undefined (nothing of its own: the rules decide).
 */
export function headerSetting(node: CanvasNodeData): number | "never" | undefined {
	const extra = node["x-opc"];
	const own = isPlainObject(extra) && typeof extra.header === "number" ? extra.header : undefined;
	if (own === NOT_HEADER) return "never";
	if (own !== undefined) return own;
	if (node.type !== "text" || typeof node.text !== "string") return undefined;
	return headingMarks(node.text) || undefined;
}

/** The header an outline item gets: its own setting, else the automatic rules'. */
export function headerWith(node: CanvasNodeData, rules: AutoHeaders | null | undefined, children: number, depth: number): number | undefined {
	const own = headerSetting(node);
	if (own === "never") return undefined;
	if (own !== undefined) return own;
	return autoHeader(rules, children, depth) ? 0 : undefined;
}

/**
 * Which of a heading's children (in order) the automatic rules make headers because of a sister:
 * those after the first header sister, unless they are "never a header".
 */
export function evenHeaders(sisters: readonly { node: CanvasNodeData; children: number }[], rules: AutoHeaders | null | undefined, depth: number): boolean[] {
	if (!rules) return sisters.map(() => false);
	let open = false;
	return sisters.map(({ node, children }) => {
		if (headerWith(node, rules, children, depth) !== undefined) {
			open = true;
			return false;
		}
		return open && headerSetting(node) !== "never";
	});
}

/** The heading level a header card takes under a heading of `parentLevel` (null: stays in the outline). */
export function headerLevel(parentLevel: number, own: number): number | null {
	const level = Math.max(parentLevel + 1, own || 0);
	return level <= 6 ? level : null;
}

/** A card that becomes a heading under a heading of `level` (null: it stays in the outline). */
function liftLevel(item: OutlineItem, level: number): number | null {
	if (item.kind !== "node" || item.header === undefined || item.heading !== undefined || item.page) return null;
	return headerLevel(level, item.header);
}

/** Whether a header card would be lifted out from somewhere inside `item`. */
function holdsHeader(item: OutlineItem): boolean {
	return item.children.some((c) => (c.kind === "node" && c.header !== undefined && c.heading === undefined && !c.page) || holdsHeader(c));
}

/**
 * Turns the header cards of an outline into headings (see the rules above). In place. Only a
 * card's heading (a map's root, a page's root, a header) takes header cards under it; the
 * free-cards list passes through. A group of the map (a named group) with header cards inside
 * becomes a heading one level below, so its cards stay in it.
 */
export function extractHeaders(items: OutlineItem[]): void {
	/** A heading: its outline keeps the plain lines, the headers found in it become its sub-headings. */
	const heading = (item: OutlineItem) => {
		const level = item.heading!;
		const plain: OutlineItem[] = [];
		const subs: OutlineItem[] = [];
		/** Plain lines at any depth: the headers among their children are lifted out (outline order). */
		const scan = (list: OutlineItem[], keep: OutlineItem[]) => {
			for (const child of list) {
				const to = liftLevel(child, level);
				if (to === null && child.kind === "group" && child.heading === undefined && level < 6 && holdsHeader(child)) {
					// A group of the map around header cards becomes a heading too, so they stay in it.
					child.heading = level + 1;
					subs.push(child);
					heading(child);
				} else if (to !== null) {
					child.heading = to;
					child.text = withoutMarks(child.text);
					subs.push(child);
					heading(child);
				} else if (child.heading !== undefined) {
					subs.push(child);
					visit(child);
				} else {
					keep.push(child);
					const kept: OutlineItem[] = [];
					scan(child.children, kept);
					child.children = kept;
				}
			}
		};
		scan(item.children, plain);
		item.children = [...plain, ...subs];
	};
	const visit = (item: OutlineItem) => {
		if (item.kind === "node" && item.heading !== undefined) heading(item);
		else for (const child of item.children) visit(child);
	};
	for (const item of items) {
		// A map's root written as a heading shows no marks of its own either.
		if (item.kind === "node" && item.heading !== undefined && item.header !== undefined) item.text = withoutMarks(item.text);
		visit(item);
	}
}

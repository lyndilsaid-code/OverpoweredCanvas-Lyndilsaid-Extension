/**
 * What a new card takes from the card it was made from (Mind map keys settings): its color,
 * text size and font, and whether a map with a recorded layout arranges itself again. Shared by
 * every way of adding a child or sibling (keys, card menu, Column and Grid mode).
 */
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import type { OpcNode } from "../../data/schema";
import { relayoutMap, type DataHost } from "../auto-layout/arrange";
import { logError } from "../../core/log";
import { nodeType } from "../shared";

export const newCardHost: { inherit: boolean; layout: boolean } = { inherit: true, layout: true };

/** What a new card copies from its card besides the color: how its text and outline look. */
const STYLE_KEYS = ["fontSize", "font", "fontFamily", "fontWeight", "styles", "border", "borderWidth", "borderColor", "background", "align", "valign", "dir"] as const satisfies readonly (keyof OpcNode)[];

/** How a card sizes itself to its text (auto-resize modes). */
const SIZE_KEYS = ["autoResize", "autoWidth", "autoFit", "autoWrap"] as const satisfies readonly (keyof OpcNode)[];

/** Gives `to` the color, text size, font and style attributes of `from` (not a group's). Run inside the undo step. */
export function copyCardStyle(ctx: DataHost, from: CanvasNodeLike | null | undefined, to: CanvasNodeLike, history = true, always = false): void {
	if ((!newCardHost.inherit && !always) || !from || nodeType(from) === "group") return;
	if (from.color && to.color !== from.color) to.setColor(from.color);
	const extra = ctx.data.node(from).get();
	const patch: Record<string, unknown> = {};
	for (const key of STYLE_KEYS) if (extra[key] !== undefined) patch[key] = key === "styles" ? { ...extra.styles } : extra[key];
	// Its size mode too (fit to the text, height, width), over the one new cards start with.
	if (nodeType(to) === "text" && SIZE_KEYS.some((k) => extra[k] !== undefined)) for (const key of SIZE_KEYS) patch[key] = extra[key];
	if (Object.keys(patch).length) ctx.data.node(to).set(patch as Partial<OpcNode>, { history });
}

/** Cards just added, laid out again once they are written (they grew with their text). */
const pending = new WeakSet<CanvasNodeLike>();

/** After a card was added to a map: a map with a recorded layout arranges itself again. */
export function layoutNewCard(ctx: DataHost, canvas: CanvasLike, card: CanvasNodeLike, after?: string): void {
	if (!newCardHost.layout || pending.has(card)) return;
	pending.add(card);
	void relayoutMap(ctx, canvas, card, after).catch((e) => logError("[overpowered-canvas] new card: layout", e));
}

/** Whether the card was just added through one of our paths (laid out already). */
export const isPendingNewCard = (card: CanvasNodeLike): boolean => pending.has(card);

/** The card stopped being edited: if it was just added, the map arranges itself around its real size. */
export function layoutAfterEditing(ctx: DataHost, card: CanvasNodeLike): void {
	if (!pending.has(card)) return;
	pending.delete(card);
	if (!newCardHost.layout || card.canvas.nodes.get(card.id) !== card) return;
	// Let auto-resize finish fitting the text first.
	window.setTimeout(() => void relayoutMap(ctx, card.canvas, card).catch((e) => logError("[overpowered-canvas] new card: layout", e)), 150);
}

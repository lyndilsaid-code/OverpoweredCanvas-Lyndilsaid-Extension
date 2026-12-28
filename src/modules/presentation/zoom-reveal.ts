/**
 * Zoom grid (23 Dec spec, session 11): when to show a card's sub-grid in its place, and when the
 * view goes into it or back up. Pure geometry on screen rectangles, so it can be tested alone.
 */
import type { TocArrangement, TocBlock } from "../../data/schema";
export interface ScreenRect {
	left: number;
	top: number;
	width: number;
	height: number;
}

/** A card shows its sub-grid once it takes this share of the view (width or height). */
export const REVEAL_AT = 0.4;
/** A shown sub-grid stays until its card is back under this share (no flicker at the edge). */
export const HIDE_AT = 0.32;
/** The view goes into a shown sub-grid once it fills this share of the view. */
export const ENTER_AT = 0.85;
/** The view goes back up once the grid worked on is under this share of the view, both ways. */
export const LEAVE_AT = 0.55;
/** While the fingers still move the view, going in or up waits longer: only once it cannot be put off. */
export const ENTER_MOVING = 2.4;
export const LEAVE_MOVING = 0.28;

const share = (view: ScreenRect, r: ScreenRect) => Math.max(r.width / Math.max(1, view.width), r.height / Math.max(1, view.height));

/** The rectangle is at least partly in the view. */
export function inView(view: ScreenRect, r: ScreenRect): boolean {
	return r.left < view.left + view.width && r.left + r.width > view.left && r.top < view.top + view.height && r.top + r.height > view.top;
}

/** A card big enough on screen to show its sub-grid (`shown`: it already does). */
export function showsSubGrid(view: ScreenRect, card: ScreenRect, shown: boolean): boolean {
	return inView(view, card) && share(view, card) >= (shown ? HIDE_AT : REVEAL_AT);
}

/** A shown sub-grid that fills the view (its middle in it): the view goes into it. */
export function entersSubGrid(view: ScreenRect, sub: ScreenRect, moving = false): boolean {
	const cx = sub.left + sub.width / 2;
	const cy = sub.top + sub.height / 2;
	const middleIn = cx > view.left && cx < view.left + view.width && cy > view.top && cy < view.top + view.height;
	return middleIn && share(view, sub) >= (moving ? ENTER_MOVING : ENTER_AT);
}

/** The grid worked on has become small in the view: the view goes back to the level above. */
export function leavesGrid(view: ScreenRect, grid: ScreenRect, moving = false): boolean {
	const at = moving ? LEAVE_MOVING : LEAVE_AT;
	return grid.width < view.width * at && grid.height < view.height * at;
}

/** One zoom for every card (26 Dec): past it their sub-grids show; a little under it they still do (no flicker). */
export function zoomPasses(zoom: number, threshold: number, shown: boolean): boolean {
	return zoom >= threshold * (shown ? 0.9 : 1);
}

/**
 * How thick a level's lines are in the table look, from the thickness set: the higher the level, the
 * thicker (the first twice as thick), down to the thickness set for deep ones.
 */
export function levelLine(line: number, depth: number): number {
	return Math.round(line * (1 + 1 / (depth + 1) ** 1.2) * 2) / 2;
}

/** A sub-grid is never shown bigger than this share of its own size (a lone small card stays small). */
export const MAX_SUB_SCALE = 0.6;

/**
 * The scale of a sub-grid of natural size `w` x `h` in a card `cardW` wide: as wide as the card,
 * unless it would be very tall for it (then at most `maxRatio` times the card's width high), and
 * never above MAX_SUB_SCALE.
 */
export function fitScale(cardW: number, w: number, h: number, maxRatio = 2.5): number {
	if (w <= 0 || h <= 0 || cardW <= 0) return 1;
	const k = Math.min(MAX_SUB_SCALE, cardW / w);
	return h * k > cardW * maxRatio ? (cardW * maxRatio) / h : k;
}

/**
 * A level never arranged by hand, filled column by column (session 12): `per` cards from top to
 * bottom, then the next column to the right. Each column is a stack (cells one under another, no
 * outline), so the grid reads it in the same order as the outline.
 */
export function columnArrangement(children: readonly string[], per: number): TocArrangement {
	const n = Math.max(1, Math.round(per));
	const row: TocBlock[] = [];
	for (let i = 0; i < children.length; i += n) {
		const items = children.slice(i, i + n);
		row.push(items.length === 1 ? { id: `b-${items[0]}`, tree: items[0]! } : { id: `c-${items[0]}`, tree: { dir: "col", items }, stack: true });
	}
	return { rows: row.length ? [row] : [] };
}

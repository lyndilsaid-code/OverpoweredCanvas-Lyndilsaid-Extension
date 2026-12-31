/**
 * Cards dragged out of the map they are in, over another one (a panel over a tab, two tabs side by
 * side): each view tells here what it drags; the link-arrows module shows where it would land in
 * the other map and asks what to do with it.
 */
import type { CanvasLike } from "../internals/types";
import type { DropItem } from "../modules/note-blocks/api";

/** What is dragged: cards of a map (with their branches), or lines of a page as cards to make. */
export type Carried = { canvas: CanvasLike; ids: readonly string[] } | { root: HTMLElement; items: () => DropItem[]; name: string };

export interface CarryStart {
	/** Gets a `pointercancel` when the cards are let go in another map: the view puts its own back. */
	el: HTMLElement;
	pointerId: number;
	/** The drag went over another map: the view's own signs go (they come back with its next move). */
	away?: () => void;
}

export const cardCarryHost: {
	/** A view began to drag these. From here on its moves over another map, and a release there, are not the view's. */
	begin: ((what: Carried, start: CarryStart) => void) | null;
	/** For a drag whose events are not the view's own (the board's): over another map? */
	over: ((what: Carried, x: number, y: number) => boolean) | null;
	/** Let go: true when another map took it (the drag is to be undone where it began). */
	drop: ((x: number, y: number) => boolean) | null;
	clear: () => void;
} = { begin: null, over: null, drop: null, clear: () => {} };

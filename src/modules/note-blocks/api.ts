/**
 * Note blocks shared with other modules (Lyndilsaid Extension): the drawer starts block drags of
 * its own (same targets as a block picked up in a note) and takes blocks dropped on it.
 */
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";

/**
 * `drawer`: the drag may end on a drawer. `tree`: an outline in the texts becomes cards under
 * cards (branches) whatever the "outline" setting says: the reader's highlights joined by arrows.
 */
export interface DragOptions {
	drawer?: boolean;
	tree?: boolean;
}

/** Where a dragged block went. */
/** "link": it joined something (a drawer entry dropped on a highlight of the reader makes an arrow), nothing was placed. */
export type DropResult = "canvas" | "note" | "drawer" | "view" | "link" | null;

export const noteBlocksHost: {
	/**
	 * Starts dragging `texts` (one block or several, in order) from (x, y) like a block picked up in a note: dropped on a canvas (with
	 * the child / sibling targets) or in a note. `done` says where it went. Null while the module is off.
	 */
	drag: ((texts: readonly string[], x: number, y: number, pointerId: number | null, done?: (where: DropResult) => void, opts?: DragOptions) => void) | null;
	/**
	 * Makes the cards of a dropped block on `canvas` (with its own children under it): a child or a
	 * sibling of `at.node`, or a card of its own centered on `pos`. Null while the module is off.
	 */
	place: ((canvas: CanvasLike, item: DropItem, at: { kind: "child" | "sibling"; node: CanvasNodeLike } | null, pos: { x: number; y: number }) => CanvasNodeLike[]) | null;
	/** For a drag of another kind (cards carried to another map). Null while the module is off. */
	aim: (() => BlockAim) | null;
} = { drag: null, place: null, aim: null };

/** The drawer, as a place blocks can be dropped on (set by the drawer module). */
export const drawerHost: {
	/** The drawer module is on (views show a button for it). */
	available: boolean;
	/** A drawer is open on screen. */
	isOpen: () => boolean;
	/** (x, y) is over an open drawer. */
	isOver: (x: number, y: number) => boolean;
	/** Adds a block of text at the end of the drawer under (x, y), else of the drawer last used. */
	add: (text: string, x?: number, y?: number) => void;
	/** Shows or hides the drawer. */
	toggle: () => void;
	/** Removes the drawer entries whose text passes `test`, in every drawer; resolves to how many. */
	removeMatching: (test: (text: string) => boolean) => Promise<number>;
	/**
	 * Puts the entry whose own line passes `child` under the entry whose own line passes `mother`
	 * (null: back to the top level), in every drawer that holds them; resolves to how many moved.
	 */
	nest: (child: (text: string) => boolean, mother: ((text: string) => boolean) | null) => Promise<number>;
} = { available: false, isOpen: () => false, isOver: () => false, add: () => {}, toggle: () => {}, removeMatching: async () => 0, nest: async () => 0 };

/** A dropped block as cards: its text, and (outline as a hierarchy) the cards under it. */
export interface DropItem {
	text: string;
	children: DropItem[];
}

/** A place in another view (the grid, the columns) where dragged blocks can land. */
export interface ViewSpot {
	/** Shows where they would land. */
	show(): void;
	hide(): void;
	/** Puts them there; false when nothing was added. */
	drop(items: readonly DropItem[]): boolean;
	/** What a drop here counts as (default "view": placed). */
	result?: DropResult;
	/** The card it would join, and how (none: a place of its own, or one only this view knows). */
	at?: { id: string; kind: "child" | "sibling" };
	/** Cards of this very map, brought from another view of it: they move to this place. */
	take?(ids: readonly string[]): void;
}

/** Follows a drag over every place that takes blocks: the views, and the boards themselves. */
export interface BlockAim {
	/** Shows where a release at a point of the screen would land; null where nothing takes blocks. */
	move(x: number, y: number): ViewSpot | null;
	/** Let go there: what it lands on, its signs gone. */
	take(x: number, y: number): ViewSpot | null;
	clear(): void;
}

/** Views that take dragged blocks: each says what is under a screen point (set by the views' modules). */
export const viewTargets = new Set<(x: number, y: number) => ViewSpot | null>();

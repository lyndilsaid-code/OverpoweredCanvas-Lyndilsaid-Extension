/**
 * Note blocks shared with other modules (Lyndilsaid Extension): the drawer starts block drags of
 * its own (same targets as a block picked up in a note) and takes blocks dropped on it.
 */

/** Where a dragged block went. */
export type DropResult = "canvas" | "note" | "drawer" | null;

export const noteBlocksHost: {
	/**
	 * Starts dragging `texts` (one block or several, in order) from (x, y) like a block picked up in a note: dropped on a canvas (with
	 * the child / sibling targets) or in a note. `done` says where it went. Null while the module is off.
	 */
	drag: ((texts: readonly string[], x: number, y: number, pointerId: number | null, done?: (where: DropResult) => void) => void) | null;
} = { drag: null };

/** The drawer, as a place blocks can be dropped on (set by the drawer module). */
export const drawerHost: {
	/** The drawer is open on screen. */
	isOpen: () => boolean;
	/** (x, y) is over the open drawer. */
	isOver: (x: number, y: number) => boolean;
	/** Adds a block of text at the end of the drawer's note. */
	add: (text: string) => void;
} = { isOpen: () => false, isOver: () => false, add: () => {} };

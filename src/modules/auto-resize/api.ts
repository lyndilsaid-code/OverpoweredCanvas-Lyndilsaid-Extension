import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import type { OpcNode } from "../../data/schema";

/** What other modules can ask of the auto-resize module while it is on. */
export interface AutoResizeApi {
	/**
	 * Gives the auto-sized cards among `nodes` their size now, off-screen ones and with the board
	 * zoomed out too (they are drawn and measured with the canvas's own styles and CSS classes).
	 * Auto layout runs it first, so it places cards at the size they will have and they don't
	 * overlap once they are shown.
	 */
	settle(canvas: CanvasLike, nodes: readonly CanvasNodeLike[]): Promise<void>;
	/** The size mode new text cards start in (the "New cards" setting), or null when that is off. */
	newCardPatch(): Partial<OpcNode> | null;
	/**
	 * Cards scaled as a whole (their text, border and box together): their content is the same in
	 * its own units, so they are not refitted for `ms` (a refit then broke their proportions).
	 */
	hold(nodes: readonly CanvasNodeLike[], ms: number): void;
}

/** A card's text measured where it is shown, in the card's own content units. */
export interface ShownText {
	/** Height of the text box now, and the height its text needs. */
	height: { available: number; needed: number };
	/** Width of the text box now, and the width its longest line needs. */
	width: { available: number; needed: number };
}

/**
 * Set while the auto-resize module is enabled. `shown` is set by a module that shows cards on
 * its own surface (the Infinite paper): sizes are then measured on what the user sees, not on
 * the board under it (12 Dec: the board measured scaled cards taller than the paper showed
 * them, so Fit text left empty room below the text).
 */
export const autoResizeHost: { api: AutoResizeApi | null; shown: ((node: CanvasNodeLike) => ShownText | null) | null } = { api: null, shown: null };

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

/** Set while the auto-resize module is enabled. */
export const autoResizeHost: { api: AutoResizeApi | null } = { api: null };

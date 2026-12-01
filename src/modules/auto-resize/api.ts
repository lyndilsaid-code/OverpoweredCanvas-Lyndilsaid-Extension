import type { CanvasLike, CanvasNodeLike } from "../../internals/types";

/** What other modules can ask of the auto-resize module while it is on. */
export interface AutoResizeApi {
	/**
	 * Gives the auto-sized cards among `nodes` their size now, off-screen ones and with the board
	 * zoomed out too (they are drawn and measured with the canvas's own styles and CSS classes).
	 * Auto layout runs it first, so it places cards at the size they will have and they don't
	 * overlap once they are shown.
	 */
	settle(canvas: CanvasLike, nodes: readonly CanvasNodeLike[]): Promise<void>;
}

/** Set while the auto-resize module is enabled. */
export const autoResizeHost: { api: AutoResizeApi | null } = { api: null };

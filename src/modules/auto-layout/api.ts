/**
 * Auto layout for other modules: a map that was arranged once arranges itself again, the same
 * way, after its cards change (the Infinite paper calls it after a child is added, cards are
 * dropped, taken out of a group or deleted).
 */
import type { CanvasLike } from "../../internals/types";

export interface AutoLayoutApi {
	/** The map holding `card` arranged again with its recorded layout (its root's), after a short pause; false if it has none. */
	relayout(canvas: CanvasLike, card: string): boolean;
}

/**
 * Set by the Infinite paper: its groups and frames (which are not canvas group nodes), each as
 * the cards in it. The layout moves each one as a rigid block, so the cards inside keep the
 * places and spacing the user gave them.
 */
export type RigidBlocks = (canvas: CanvasLike) => string[][];

export const autoLayoutHost: { api: AutoLayoutApi | null; rigid: RigidBlocks | null } = { api: null, rigid: null };

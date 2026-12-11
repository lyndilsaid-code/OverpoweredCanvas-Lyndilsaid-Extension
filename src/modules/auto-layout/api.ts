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

export const autoLayoutHost: { api: AutoLayoutApi | null } = { api: null };

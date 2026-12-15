/** What other modules may ask the lasso module (set while it is enabled, else null). */
import type { CanvasLike } from "../../internals/types";

export interface LassoApi {
	/** Turns the board's lasso on or off (as its button in the bottom bar does). */
	toggle(canvas: CanvasLike): void;
	active(canvas: CanvasLike): boolean;
	/** Turns the board's lasso off (the Infinite paper opening over the board). */
	stop?(canvas: CanvasLike): void;
	/** With the lasso on, fingers move and zoom the view instead of drawing a lasso (its "Fingers" setting). */
	fingersMove(): boolean;
}

export const lassoHost: { api: LassoApi | null } = { api: null };

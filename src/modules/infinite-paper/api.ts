/** What other parts of the plugin (the tutorials) may ask the Infinite paper: the paper open on a canvas. */
import type { CanvasLike } from "../../internals/types";
import type { InfinitePaper } from "./view";

export const infinitePaperHost: {
	paper: ((canvas: CanvasLike) => InfinitePaper | null) | null;
} = { paper: null };

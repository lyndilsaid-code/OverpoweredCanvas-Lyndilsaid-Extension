/** What other parts of the plugin (the tutorials) may ask the infinite map: the map open on a canvas. */
import type { CanvasLike } from "../../internals/types";
import type { InfiniteMap } from "./view";

export const infiniteMapHost: { map: ((canvas: CanvasLike) => InfiniteMap | null) | null } = { map: null };

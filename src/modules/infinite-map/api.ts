/** What other parts of the plugin (the tutorials) may ask the infinite map: the map open on a canvas, and its panes. */
import type { CanvasLike } from "../../internals/types";
import type { PaneLayout } from "../presentation/panes";
import type { InfiniteMap } from "./view";

export const infiniteMapHost: {
	/** The map open on a canvas (with panes: the one in use). */
	map: ((canvas: CanvasLike) => InfiniteMap | null) | null;
	setLayout: ((canvas: CanvasLike, layout: PaneLayout) => void) | null;
} = { map: null, setLayout: null };

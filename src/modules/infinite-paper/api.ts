/** What other parts of the plugin (the tutorials) may ask the Infinite paper: the paper open on a canvas. */
import type { CanvasLike } from "../../internals/types";
import type { InfinitePaper } from "./view";

export const infinitePaperHost: {
	paper: ((canvas: CanvasLike) => InfinitePaper | null) | null;
	/** Every open paper draws again (a setting changed). */
	refreshAll?: () => void;
	/** The canvas file about to be opened that must open straight in the paper (entering a paper card, going back). */
	openNext?: string;
	/** A paper card's canvas → the canvas it was entered from (its bar leads back there). */
	back: Map<string, string>;
} = { paper: null, back: new Map() };

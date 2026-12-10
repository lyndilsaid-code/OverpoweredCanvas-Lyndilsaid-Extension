/** What other parts of the plugin (the tutorials) may ask the Infinite paper: the paper open on a canvas. */
import type { CanvasLike } from "../../internals/types";
import type { InfinitePaper } from "./view";

export const infinitePaperHost: {
	paper: ((canvas: CanvasLike) => InfinitePaper | null) | null;
	/** Every open paper draws again (a setting changed). */
	refreshAll?: () => void;
	/**
	 * The grid or the column view zoomed past its own limit on a card: the paper opens over the
	 * view, on that card where it was on screen, so the zoom goes on without end (and the pen writes
	 * at any depth). `rect`: the card on screen; `back`: called once the paper gives the view back
	 * (its back button, or zoomed out past where it came in). False: the paper is not available.
	 */
	zoomInto?: (canvas: CanvasLike, id: string, rect: { left: number; top: number; width: number; height: number }, back: () => void) => boolean;
	/**
	 * The pinch that zoomed the view into the paper goes on (its fingers pressed on the view, so
	 * the paper never hears them): the paper zooms with them. Null: the pinch ended.
	 */
	pinchOver?: (canvas: CanvasLike, a: { x: number; y: number } | null, b: { x: number; y: number } | null) => void;
} = { paper: null };

/** What other parts of the plugin (the tutorials) may ask the Infinite paper: the paper open on a canvas. */
import type { CanvasLike } from "../../internals/types";
import type { InfinitePaper } from "./view";

export const infinitePaperHost: {
	paper: ((canvas: CanvasLike) => InfinitePaper | null) | null;
	/** Opens the paper on a canvas that does not show it. */
	openOn?: (canvas: CanvasLike) => InfinitePaper | null;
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

/** For screens that are slow to show a change (e-ink): how the paper is drawn while it moves. */
export const slowScreen: { movingDpr: number; frameMs: number; frames: number; total: number; longest: number; painted: number; moving: boolean; sharpPan?: boolean; onMove?: () => void; onRest?: () => void; hold?: () => boolean; held?: () => void } = {
	/** Pixels per CSS pixel while it moves (0: as sharp as at rest); sharp again once it stops. */
	movingDpr: 0,
	/** At least this long between two frames (ms). */
	frameMs: 0,
	/** Frames drawn, their time in all and the longest (ms), for a report. */
	frames: 0,
	total: 0,
	longest: 0,
	/** Frames that changed the screen (the others only prepared). */
	painted: 0,
	/** Moving without zooming stays as sharp as at rest: a fine grain drawn coarser shimmers. */
	sharpPan: false,
	/** This frame is one of a view that moves (drawn coarser). */
	moving: false,
	/** Called at each frame in which the view moved. */
	onMove: undefined,
	/** Called once it rests, a moment before it is drawn sharp. */
	onRest: undefined,
	/**
	 * True: something else shows the new strokes (a Boox's own ink), so the paper is not drawn for
	 * them, which the screen would show as a refresh at every stroke. A view that moves always is.
	 */
	hold: undefined,
	/** Set by a paper that was held: draws what waits. */
	held: undefined,
};

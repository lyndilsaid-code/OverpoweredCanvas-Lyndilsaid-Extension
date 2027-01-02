/**
 * What other modules may ask the drawing module (set while it is enabled, else null): drawing on
 * cards shown somewhere other than the board (the column view), into the same ink.
 */
import type { OpcNode, Point, Stroke } from "../../data/schema";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import type { Box, Fit, Frame } from "./carriers";
import type { ViewState } from "../../ui/palm-guard";

export interface InkPoint2 {
	x: number;
	y: number;
}

/** Where the pen draws: the board itself, or another view showing its cards at board scale. */
export interface InkSurface {
	/** The overlay and the toolbar go in here. */
	host: HTMLElement;
	/**
	 * The board point under a screen point, or null where nothing can be drawn. `press` is true
	 * at the start of a gesture: the surface may pick there what the gesture belongs to (a card).
	 */
	toCanvas(x: number, y: number, press: boolean): InkPoint2 | null;
	/** Screen pixels per board unit, where the gesture is. */
	scale(): number;
	/** Board units in one of the surface's own, when they are not the board's (lengths are said in the board's). */
	unit?(): number;
	/** Shows the live preview layer (board coordinates) where the pointer at (x, y) is. */
	placePreview(svg: SVGSVGElement, layer: SVGGElement, x: number, y: number): void;
	/** Moves the view by a screen distance (the drag button). */
	pan(dx: number, dy: number): void;
	/**
	 * Zooms the view by `factor` around a screen point. When given, two fingers on the drawing
	 * overlay pinch and pan the view (a stroke the first finger began is dropped).
	 */
	zoom?(factor: number, x: number, y: number): void;
	/** The view's position and zoom, so a palm's pan can be undone when the pen lands. */
	view?: ViewState;
	/** The card the stroke being drawn belongs to, when the surface knows it (a cell of the grid): the ink sticks to it. */
	card?(): string | null;
	/**
	 * Pen sizes are in board units (a stroke scales with its card). A view that shows cards at
	 * other sizes may scale them: the size is multiplied by this (the infinite map, "same width on
	 * screen").
	 */
	penScale?(): number;
	/** Whether the pen's width is kept on the paper or on screen while zooming, where it can be chosen. */
	widthOnPaper?: { get(): boolean; set(on: boolean): void };
	/**
	 * Board units per stored unit for new ink (the Infinite paper: ink drawn deep in the zoom keeps
	 * its numbers at screen size). Absent: 1, plain board ink.
	 */
	inkScale?(): number;
	/**
	 * What the preview layer's units are: layer point = (board point − (x, y)) / s. Absent: board
	 * units. A view that zooms very deep keeps the live stroke's numbers small with it (an SVG
	 * keeps only about seven digits, so board numbers far in would lose the stroke's shape).
	 */
	layerFrame?(): { x: number; y: number; s: number };
	/**
	 * The surface's own units, when they are not the board's (the Infinite paper deep in its
	 * zoom: the units of the nested frame its camera is in). `toCanvas`, `scale`, `inkScale` and
	 * `layerFrame` are then in these units, and ink is found, read and stored through this.
	 */
	space?: InkSpace;
	/** The private page new ink goes on where the pen is now ("": the board's cards), see pages/api.ts; ink of other places is left alone. */
	page?(): string;
	/** Attaches a note to lassoed strokes (their ids; `mid`: their middle on the board). */
	annotate?(strokes: Set<string>, mid: InkPoint2, link?: boolean): void;
	/** Keeps a link to a point of the screen's paper, to paste it somewhere else. */
	copyPlace?(x: number, y: number): void;
	/** Plays the recording these strokes were written during, from then; null when there is none. */
	heard?(strokes: Set<string>): (() => void) | null;
	/** Makes lassoed strokes a line of the note's contents. */
	contents?(strokes: Set<string>): void;
	/** Fingers always move and zoom the view here (as with "pen only"): the pen and mouse draw. */
	fingersNavigate?: boolean;
	/** Pens, eraser and lasso only: lines, arrows and recognized shapes would not show there. */
	inkOnly?: boolean;
	/**
	 * Resolves once this surface shows ink committed now (the board does within a frame or two;
	 * another view may redraw later). Until then the stroke's live preview stays on screen, so a
	 * stroke never blinks out between the pen lifting and the stroke being drawn for good.
	 */
	settled?(): Promise<void>;
}

export interface InkApi {
	/** Turns drawing on for this canvas, on `surface`; `onEnd` runs when it ends. */
	start(canvas: CanvasLike, surface: InkSurface, onEnd?: () => void): void;
	stop(canvas: CanvasLike): void;
	active(canvas: CanvasLike): boolean;
	/** The board itself as a surface (a view over the board adds its own options to it). */
	boardSurface?(canvas: CanvasLike): InkSurface;
	/** The size set for a pen tool (board units at 100%), for views that match a stroke's size. */
	penSize?(tool: string): number;
	/** Sets a pen tool's size (clamped to the toolbar's range) and picks that tool; returns the size set. */
	setPenSize?(canvas: CanvasLike, tool: string, size: number): number;
	/** Picks a tool (as its toolbar button does). */
	setTool?(canvas: CanvasLike, tool: string): void;
	tool?(): string;
	/** The pens of the rack and the one in use, for writing somewhere that is no canvas (a note in a book). */
	pens?(): { list: readonly PadPen[]; at: number };
	/** Takes a pen of the rack, at another size if one is given. */
	usePen?(at: number, size?: number): void;
	/** Fingers never draw. */
	penOnly?(): boolean;
	/** Handwriting was copied with the lasso. */
	copied?(): boolean;
	/** Pastes it at a point of the screen (drawing is on). */
	paste?(canvas: CanvasLike, x: number, y: number): void;
}

/** How a pen writes. */
export interface PadPen {
	tool: Stroke["tool"];
	color: string;
	size: number;
	pressure: boolean;
	smoothing?: number;
	opacity?: number;
	dash?: "dash" | "dot";
}

/** A sheet outside any canvas that the pen is writing on now (a note between the lines of a book). */
export interface InkPad {
	/** The part of it in sight, on screen. */
	box(): { left: number; top: number; right: number; bottom: number } | null;
	/** The pen in use (null: none, it rubs out). */
	pen(): PadPen | null;
	/** Shows strokes it held back (see shownElsewhere). */
	show(): void;
}

export const inkHost: {
	api: InkApi | null;
	/** Asked at each move of the pen: something else already shows the stroke under it (a Boox's own ink), so it is not drawn here too. */
	shownElsewhere?: () => boolean;
	/** Strokes drawn by the page rather than by what shows them elsewhere: they stay as the page drew them. */
	drawnHere?: (id: string) => void;
	/** No ring that follows the pen (a slow screen shows it late, in jumps); the eraser has one while it rubs. */
	noRing?: boolean;
	/**
	 * Draws a saved stroke with the pen that drew it live, when that is not the plugin's (a Boox's
	 * own). The canvas is set to the stroke's stored units, `scale` pixels each. False: not drawn, the
	 * plugin's pen draws it.
	 */
	paintPencil?: (g: CanvasRenderingContext2D, s: Stroke, color: string, scale: number) => boolean;
	/** A stroke became a shape: what shows elsewhere is no longer what is on the page. */
	onShape?: () => void;
	/** The sheet open outside the canvases, if any. */
	pad?: InkPad | null;
} = { api: null };

/** See InkSurface.space. */
export interface InkSpace {
	/** A carrier's frame in the surface's units. */
	frameOf(node: CanvasNodeLike, extra: OpcNode): Frame;
	/** Carriers that may lie within `margin` of a box (surface units). */
	near(box: { minX: number; minY: number; maxX: number; maxY: number }, margin: number): CanvasNodeLike[];
	/** Where a carrier refitted in surface units goes: its card's box on the board and the data that places its ink. */
	place(fit: Fit): { box: Box; extra: { inkScale: number | undefined; inkOffset: Point | undefined; inkFrame: string | undefined; inkAt: Point | undefined } };
	/** The units are a nested frame's, not the board's: ink stored now keeps its own place (it sticks to no card). */
	deep(): boolean;
	/** A surface point on the board (as closely as board numbers can). */
	toBoard(p: { x: number; y: number }): { x: number; y: number };
}

import { cardCarryHost } from "../../core/card-carry";
import { levelLayout } from "./level-layout";
import { canvasModes, numberIn } from "../../core/canvas-modes";
import { inPanel } from "../../core/panel-leaf";
import { placeBeside } from "./grid-places";
import { PlaceSigns } from "../../ui/place-signs";
import { tableDrop, tableMove } from "../infinite-map/table-edit";
import { ZoomInto } from "./zoom-into";
import { Component, Keymap, Menu, Notice, setIcon, type App, type EventRef } from "obsidian";
import { navSpeed, navSpeedHost } from "../nav-speed/layer";
import { fasterFactor } from "../nav-speed/gain";
import type { ModuleContext } from "../../core/module";
import { logError, logTrace } from "../../core/log";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { nodeText } from "../canvas-markdown/structure";
import { pagesHost } from "../pages/api";
import { canvasDirection, mutate, nodeType, randomId } from "../shared";
import { joinTopLane, LANE_RANK } from "../../ui/top-lane";
import { renderTitle, titleMarkdown } from "../../ui/card-title";
import { plainTitle } from "../../ui/title-text";
import { parentOf } from "../mindmap/tree";
import { addSubmenu } from "../../ui/submenu";
import { CardFaces, unscale } from "./card-face";
import { zoomAround, type View } from "./column-layout";
import { mapModel } from "./map-model";
import { cardToName, createNameBox, nameBox, nameOf, namedGroupsHost, nameToCard, relayoutAfter, setName, syncBoard } from "./named-groups";
import { TOC_LINES, type TocLine, type TocSeparator } from "../../data/schema";
import { inPolygon } from "../../geometry/ink";
import { copyCardStyle } from "../mindmap/new-card";
import { createCard } from "./walker";
import { pasteClip } from "./grid-actions";
import { COLOR_NAMES, MAX_SLOT, colorChoices, pickColor, showCardMenu, swatchItem, type ColorChoice } from "./card-menu";
import { entersSubGrid, fitScale, inView, LEAVE_AT, leavesGrid, levelLine, showsSubGrid, zoomPasses, type ScreenRect } from "./zoom-reveal";
import { readZoomGrid, renderZoomPanel } from "./zoom-panel";
import { divideRows, type Box, type LineDir } from "./toc-divide";
import { cardsOf, isDouble, normalize, rowFrame, findSub, groupCells, insertCells, isGroup, isSep, SEP_PREFIX, withoutCells, moveIn, sharesCell, namedGroups, restyle, setGroupName, styleOf, styleOfGroup, subGroupsOf, ungroup, framedRows, frameOfDrop, withFrame, frameLine, FRAME_LINE, MAX_FRAME_LINES, readingOrder, type TocFrames, type TocGroupStyle, type Side, type TocArrangement, type TocBlock, type TocDrop, type TocMoving, type TocTree, type TocSplit } from "./toc-layout";
import { orderedChildren, treeParent } from "./walk";
import { inkHost, type InkSurface } from "../drawing/api";
import { drawerHost, noteBlocksHost, viewTargets, type DropItem, type ViewSpot } from "../note-blocks/api";
import { marksHost, type MarkMode, type MarkSurface } from "../text-highlight/api";
import { autoResizeHost } from "../auto-resize/api";
import { PEN_STALE_MS, type ViewState } from "../../ui/palm-guard";
import { TOOL_OVERLAYS, type ColumnTool } from "./columns";
import { barButtonsHost } from "../bar-buttons/api";
import { clampSplits, defaultSplits, isPaneLayout, moveSplit, paneCount, paneDividers, paneRects, showPanesMenu, type PaneLayout } from "./panes";

export type TocMode = "simple" | "free";
/** Session 10 (23 Dec): the grid as it always was, or the new zoom grid (a table of cards, built for infinite zoom). */
export type TocKind = "classic" | "zoom";

/** The zoom grid's own choices (settings). */
export interface ZoomGridOptions {
	/** Cards at their real size (the default here). */
	actualSize: boolean;
	/** Groups shown with their outline, or by the color of their cards (no outline, no margin). */
	groupLook: "frames" | "colors";
	/** With groups by color: the cards' background or their text. */
	paint: "fill" | "text";
	/** Session 12: how a card shows its sub-grid: zoomed in, with its icon, or small under its text. */
	reveal?: "zoom" | "icon" | "inline";
	/** With the icon: a tap on a card shows or hides its sub-grid. */
	tap?: boolean;
	/** A level not arranged by hand: row by row, or column by column. */
	order?: "rows" | "columns";
	/** Cards per column (column by column). */
	per?: number;
	/** 26 Dec: a card opens by its own size on screen, or every card at one zoom (`threshold`). */
	when?: "card" | "all";
	threshold?: number;
	/** 26 Dec: a sub-grid made to fit its card's width, or its cards at the size of the others. */
	subSize?: "fit" | "real";
	/** 26 Dec: the table's lines (px), their color ("": the text's) and style, and the groups' outlines (px). */
	line?: number;
	lineColor?: string;
	lineStyle?: "solid" | "dashed" | "dotted";
	/** 27 Dec: a box of its own color and name for each card opened, and what is around it faded. */
	clear?: boolean;
	groupLine?: number;
	/** 28 Dec: one line round each box and between its cells, thicker for higher levels, groups drawn inside their cells. */
	table?: boolean;
	/** 28 Dec: a tap on a card with children goes into its sub-grid (when they show by zooming). */
	tapIn?: boolean;
	/** 29 Dec: a card dropped on another shares its cell without making a group; only the group sign makes one. */
	loose?: boolean;
	/** Groups with their outline: their color behind their cards too, this strong (%). */
	groupFill?: boolean;
	strength?: number;
}

export interface TocOptions {
	/** Simple: rows of `perRow` cells. Free: cells can be dragged into rows and cell groups. */
	mode: TocMode;
	perRow: number;
	/** Widest a cell gets (text wraps), unless cards keep their size on the board. */
	cellWidth: number;
	/** Cells at their size on the board, with the handwriting on them. */
	actualSize: boolean;
	/** A lasso that picked cards opens their menu at once. */
	lassoMenu?: boolean;
	/** Text size in px; 0 = as the canvas shows its cards. */
	fontSize: number;
	/** How group outlines look unless a group has its own (settings). */
	group: { width: number; line: TocLine; radius: number };
	/** The user's own group colors ("#rrggbb"). */
	palette: string[];
	/** Outline presets by depth (0 = groups, 1 = their sub-groups, …); a group's own style wins. */
	levels: TocLevelStyle[];
	/** Ready-made bars and arrows (settings): offered when adding one. */
	sepPresets?: TocSeparator[];
	/** The box around the grid: background and border color ("" = the theme's), border, corners, padding, width. */
	frame: { background: string; border: string; borderWidth: number; radius: number; padding: number; minWidth: number };
	/** Size of the button that goes into a cell (px). */
	/** Each frame opens at the zoom and place it was left at (on this device). */
	rememberView: boolean;
	openSize: number;
	/** Cascade view: a card's grid opens beside the grid it is in (to the right or below), which stays. */
	cascade: boolean;
	cascadeDir: "right" | "down";
	/** Cascade with every child frame: the frames of all the cards below the current one, by depth. */
	cascadeAll?: boolean;
	/** All-frames cascade: a tap dims the frames off its path (else it goes down to that frame). */
	branchDim?: boolean;
	/** All-frames cascade: numbers pair each card with its frame. */
	branchNumbers?: boolean;
	/** Session 10: the zoom grid's own choices. */
	zoomGrid?: ZoomGridOptions;
}

/** An outline preset for groups at one depth (settings). */
export interface TocLevelStyle {
	color?: string;
	width?: number;
	line?: TocLine;
	radius?: number;
}

/** What the table of contents shows: the children of `parent` on `page` ("" = the page's top cards). */
interface Level {
	page: string;
	parent: string;
}

/**
 * A grid shown on another surface (the grid pages' sheets): the surface keeps the zoom, the place
 * and the gestures on it; everything inside the grid (cells, groups, names, drags, menus) is the grid's own.
 */
export interface TocEmbed {
	parent: HTMLElement;
	/** Screen px per px of the grid. */
	scale(): number;
	/** How deep the grid is on that surface (0 = its first grids): higher grids have thicker lines. */
	depth(): number;
	/** Drawn again: its size may have changed. */
	/** Drawn; `whole`: with its texts too (they come a moment later). */
	drawn(whole?: boolean): void;
	pan(dx: number, dy: number): void;
	/** Pressed: this grid is the one the bar works on. */
	pressed(evt: PointerEvent): void;
	/** A press on the title. */
	grab(evt: PointerEvent): void;
	/** A press with the lasso on (not on a picked cell). */
	lasso(evt: PointerEvent): void;
	/** What the surface adds to a title and to a cell. */
	head(el: HTMLElement): void;
	cell(el: HTMLElement, id: string, children: number, filled: Promise<void> | null): void;
	/** A tap on a card (once no second tap followed), a double tap on it, or a tap beside the cards (""). Without it a double tap edits. */
	tap?(id: string, twice: boolean): void;
	/** The lasso button. */
	select(): void;
	/** The double line button. */
	divide(): void;
	/** How the surface wants its cells colored: by their card, all in the grid's own color, or not at all. */
	cells?(): "card" | "grid" | "none";
	/** Its place among the grids there (its color, when its card has none). */
	order?(): number;
}

/** Panes of a canvas's grid: the panes after the first, the layout and the lines between panes. */
interface PaneSet {
	layout: PaneLayout;
	splits: number[];
	views: TocView[];
	lines: HTMLElement[];
	/** The pane last touched (0 = the first). */
	active: number;
	stop: () => void;
}

/** Panes remembered per note on this device. */
interface StoredPanes {
	layout: PaneLayout;
	splits: number[];
	levels: Level[];
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;
/** Zoom grid, small under the text: the line's gap and the share of the card's width the sub-grid takes. */
const ZG_LINE_GAP = 6;
/** Zoom grid: the colors of opened boxes, neighbors in the list well apart. */
const ZG_TINTS = ["#228be6", "#f08c00", "#2f9e44", "#ae3ec9", "#e03131", "#0c8599", "#e8590c", "#6741d9"] as const;
const ZG_INLINE_W = 0.92;
/** The zoom grid zooms further: a card fills the view before its sub-grid is gone into. */
const MAX_ZOOM_ZG = 12;
/** A press that moves farther than this is a drag, not a tap. */
const DRAG_START = 8;
const DOUBLE_TAP_MS = 400;
/** Zoom grid: a tap goes into a card's sub-grid once no second tap (editing) followed for this long. */
const TAP_IN_MS = 300;
const inside = (r: ScreenRect, x: number, y: number) => x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height;
/** Zoom grid with the sub-grid button: the cards showing their sub-grid, per note (kept while Obsidian runs). */
const zgPins = new Map<string, Set<string>>();
/** How long a press on a group's name takes it out as a card. */
const LONG_PRESS_MS = 600;
/** How long the view glides on to a frame opened in the cascade (ms; see styles.css). */
const GLIDE_MS = 350;
/** Board changes are shown this long after the last one. */
const REFRESH_MS = 80;
/** Canvas colors offered for a group's outline, with their names. */

/** The key under which a level's arrangement is stored (see OpcRoot.tocLayouts). */
function sameFrames(a: TocFrames, b: TocFrames): boolean {
	const ka = Object.keys(a);
	return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
}

export function tocKey(level: Level): string {
	return level.parent || `page:${level.page}`;
}

interface Press {
	id: number;
	/** The pointer's kind (mouse, pen, touch). */
	type?: string;
	x: number;
	y: number;
	moved: boolean;
	/** What a drag of this press moves (free arrangement), if anything. */
	target: TocMoving | null;
	/** The card pressed, for taps. */
	card: string | null;
	grip: string | null;
	/** Under a tool's overlay: the cell whose arrow was tapped, or the box's back button. */
	open?: string | null;
	up?: boolean;
	/** Zoom grid: a press on the box's title, for taps. */
	title?: boolean;
	/** A named group's name or name icon (group or sub-group id): a tap edits it, a long press takes it out. */
	name?: string | null;
	/** The lasso is on: a drag draws it (instead of moving the view). */
	lasso?: boolean;
	/** A press on a picked cell with the lasso on: a drag moves all the picked cells. */
	many?: string[];
	/** A press on a frame of the cascade before the current one (its place in the trail). */
	trail?: number;
	/** A press on a child frame of the all-frames cascade: that frame's card. */
	branch?: string;
	/** …on a cell there that has a grid of its own. */
	trailCell?: string | null;
	/** Its card's menu is open: the finger going on closes it and takes the card along. */
	held?: { menu: Menu | null };
}
/** …once it goes this far (px): less is a hand that is not still. */
const HELD_MOVE = 14;

/** Text sizes offered in the lasso menu (px). */
/** A long card is not made narrower than this to wrap at the widest row (px). */
const MIN_WRAP = 160;
/** Smallest card a resize leaves (board units). */
const MIN_CARD = 40;

/** What drawing the cells needs. */
interface RenderEnv {
	kids: (id: string) => string[];
	/** Groups around what is drawn (for the level presets). */
	depth?: number;
	opts: TocOptions;
	font: number;
	canvasFont: number;
	pending: Promise<void>[];
	presets: Record<string, string>;
	free: boolean;
	/** The way the items around run: a bar stands across it, an arrow points along it. */
	axis?: "row" | "col";
}

/** Ink alone is drawn again this soon after a change (the pen's stroke waits for it). */
const INK_REFRESH_MS = 16;
/** How near a cell (screen px) a pen press still draws on it. */
const INK_REACH = 12;
const TOOL_ICONS: Record<ColumnTool, string> = { ink: "pen-tool", highlight: "highlighter", color: "baseline" };
const TOOL_LABELS = { ink: "drawing.command", highlight: "textHighlight.button", color: "textHighlight.color.button" } as const;

/** Highest color slot a theme can define (see the custom-colors module). */
/** Outline thicknesses and corner radii offered in a group's menu (px). */
const WIDTHS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32];
const RADII = [0, 4, 8, 16, 24];

/** Black or white, whichever reads better on `color` (the handle's icon on the group's color). */
const inks = new Map<string, string>();
function inkOn(doc: Document, color: string): string {
	const known = inks.get(color);
	if (known) return known;
	const g = createEl("canvas").getContext("2d");
	let ink = "var(--background-primary)";
	if (g) {
		g.fillStyle = "#000";
		g.fillStyle = color;
		const v = String(g.fillStyle);
		const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(v);
		const rgb = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(v);
		const [r, gg, b] = hex ? hex.slice(1).map((h) => Number.parseInt(h, 16)) : rgb ? rgb.slice(1).map(Number) : [NaN, NaN, NaN];
		if (Number.isFinite(r)) {
			const lum = (0.2126 * r! + 0.7152 * gg! + 0.0722 * b!) / 255;
			ink = lum > 0.55 ? "#000000" : "#ffffff";
		}
	}
	inks.set(color, ink);
	return ink;
}

/** A press on a handle or a button of the grid stays theirs while double lines are drawn. */
const onHandle = (el: HTMLElement): boolean => !!el.closest(".opc-toc-grip, button, a, .opc-toc-branch-panel, .opc-toc-trail-panel");
/** How thick a group's line is next to the line of what it is in (table look). */
const GROUP_THIN = 0.6;
/** A drop in the middle part of a cell (this share of its width and height) makes a sub-group. */
const SUB_ZONE = 0.5;
/** All-frames cascade: how deep it goes and how many frames it shows at most. */
const BRANCH_DEPTH = 6;
const BRANCH_FRAMES = 60;
/** The id a block dragged in from a note goes by while it is not a card yet. */
const DROP_ID = "__opc_drop__";

/** The side of a cell (fractions of its width and height) a point is closest to. */
function nearestSide(fx: number, fy: number): Side {
	const sides: [Side, number][] = [
		["left", fx],
		["right", 1 - fx],
		["top", fy],
		["bottom", 1 - fy],
	];
	sides.sort((a, b) => a[1] - b[1]);
	return sides[0]![0];
}

/** A group dragged out of a pane: what it carries, and its drop into a card (by the pane it left). */
interface GroupPayload {
	cells: string[];
	tree: TocTree;
	style: TocGroupStyle;
	labels: Map<string, string>;
}
interface CrossGroup {
	payload: () => GroupPayload | null;
	into: (card: string) => void;
}

interface Drag {
	moving: TocMoving;
	ghost: HTMLElement;
	dx: number;
	dy: number;
	drop: TocDrop | null;
	/** Over a group's name: the cell dropped there becomes the name (group or sub-group id). */
	name?: string | null;
	/** The cells picked with the lasso, moved together (in their order). */
	many?: string[];
	/** Over the middle of a card while moving picked cells: they go into that card's frame (its children). */
	into?: string | null;
	/** Over another pane of the same note: that pane, and what a release there does. */
	other?: TocView | null;
	cross?: (() => void) | null;
	/** Only out to another map: here the cells arrange themselves. */
	out?: boolean;
}

/**
 * The table of contents: the children of one card shown together as cells of a grid, inside a
 * box named after the card. A cell whose card has children has an arrow that opens its own grid;
 * the back button goes up a level. Simple grid: rows of N cells. Free arrangement: drag cells
 * beside or below each other into cell groups (colored outlines), move groups, start new rows;
 * the arrangement is stored with the canvas. A view of the same board: edits show everywhere.
 */
/** Zoom and position of each grid frame (canvas file + level), kept on this device. */
const tocViews = (() => {
	const KEY = "overpowered-canvas:toc-views";
	const MAX = 300;
	let map: Map<string, View> | null = null;
	let timer = 0;
	const load = (): Map<string, View> => {
		if (map) return map;
		map = new Map();
		try {
			const raw = JSON.parse(window.localStorage.getItem(KEY) ?? "[]") as unknown;
			if (Array.isArray(raw))
				for (const e of raw) {
					const [k, v] = e as [unknown, Partial<View>];
					if (typeof k === "string" && v && [v.zoom, v.x, v.y].every((n) => typeof n === "number" && Number.isFinite(n))) map.set(k, { zoom: v.zoom!, x: v.x!, y: v.y! });
				}
		} catch {
			// Nothing remembered.
		}
		return map;
	};
	return {
		get: (key: string): View | undefined => load().get(key),
		set(key: string, view: View): void {
			const m = load();
			m.delete(key);
			m.set(key, { zoom: view.zoom, x: Math.round(view.x), y: Math.round(view.y) });
			while (m.size > MAX) m.delete(m.keys().next().value!);
			window.clearTimeout(timer);
			timer = window.setTimeout(() => {
				try {
					window.localStorage.setItem(KEY, JSON.stringify([...m]));
				} catch {
					// Not remembered; harmless.
				}
			}, 400);
		},
	};
})();

/** The grids inside another view (a sheet of the grid pages, a column): cards dragged in find their places too. */
const embedded = new Set<TocView>();
/** Where cards dragged over (x, y) land in such a grid; null: none there, or one that only shows. */
export function embeddedSpot(x: number, y: number): ViewSpot | null {
	for (const view of embedded) {
		const spot = view.spotAt(x, y);
		if (spot) return spot;
	}
	return null;
}

export class TocView {
	private readonly options: () => TocOptions;
	private readonly setOptions: (patch: Partial<TocOptions>) => void;
	private readonly el: HTMLElement;
	private readonly zoomEl: HTMLElement;
	private readonly sheet: HTMLElement;
	/** Cascade view: the frames opened before the current one, each with the card opened from it. */
	private trail: { level: Level; opened: string }[] = [];
	private readonly trailEl: HTMLElement;
	/** All-frames cascade: the frames of the cards below the current frame, a column (or row) per depth. */
	private readonly branchEl: HTMLElement;
	/** The cascade view was on when the grid was last drawn. */
	private cascadeOn = false;
	/** The frame of each cell's row at this level (see toc-layout's frames). */
	private frames: TocFrames = {};
	private readonly guide: HTMLElement;
	/** Says what a drop there does (new sub-group, join a group, move here, new row). */
	private readonly guideLabel: HTMLElement;
	/** The places on a card of another grid than the one in hand. */
	private readonly signs: PlaceSigns;
	/** Over the middle of a card while dragging: "into its frame" and "group with it", the one in use lit. */
	private readonly dropIcons: HTMLElement;
	private readonly backEl: HTMLElement;
	private readonly controls: HTMLElement;
	private readonly faces: CardFaces;
	private readonly resizer: ResizeObserver;
	private component = new Component();
	private view: View = { zoom: 1, x: 0, y: 0 };
	/** Zoom grid: the level above drawn around this one (read only), and the sub-grids shown in their cards. */
	private zgCtxEl: HTMLElement | null = null;
	private zgSubsEl: HTMLElement | null = null;
	/** Zoom grid: the cards (here or in the level around) whose sub-grid shows in their place. */
	private zgShown = new Set<string>();
	/** Zoom grid: the level drawn around this one, the card it opens from there and its scale. */
	private zgCtx: { level: Level; opened: string; scale: number } | null = null;
	private zgEnv: RenderEnv | null = null;
	/** Cards already drawn, to be shown again as they are in the level drawn next (nothing flashes or is laid out twice). */
	private zgKeep: Map<string, HTMLElement> | null = null;
	/** What holds the content of the cards shown again (embeds, their listeners), let go at the next full draw. */
	private zgKept: Component[] = [];
	private zgWheelAt = 0;
	/** The level was chosen by a tap: it stays the one worked on until the next zoom by hand. */
	private zgStay = false;
	/** The frame asked for by a glide going on (see zgGlide). */
	private zgGliding = 0;
	private zgPanel: HTMLElement | null = null;
	private zgTimer = 0;
	private zgTapTimer = 0;
	/** Zoomed past the limit over a card: the Infinite paper goes on from there. */
	private readonly zoomInto: ZoomInto;
	private level: Level;
	private arrangement: TocArrangement = { rows: [] };
	private children: string[] = [];
	private pointers = new Map<number, { x: number; y: number }>();
	/** Every finger on the view, wherever it landed (buttons and handles keep their presses to themselves). */
	private fingers = new Map<number, { x: number; y: number }>();
	private fingerWin: Window = window;
	/** Pens pressed now, anywhere (the ink tool's overlay keeps its presses to itself). */
	private pensDown = new Set<number>();
	/** When a pen last pressed or moved over this view (0: never). */
	private penLast = 0;
	private press: Press | null = null;
	private pinch: { dist: number; zoom: number; mid: { x: number; y: number } } | null = null;
	private drag: Drag | null = null;
	private lastTap = { id: "", at: 0 };
	private editing: HTMLTextAreaElement | null = null;
	private longPress = 0;
	private timer = 0;
	private inkTimer = 0;
	private glideTimer = 0;
	/** The tool on (pen, highlighter, text color), if any. */
	private tool: ColumnTool | null = null;
	/** The pen shows the cells at their size on the board, whatever the setting. */
	private forcedActual = false;
	/** The cell a pen gesture draws on (from its press to its release). */
	private inkCard: string | null = null;
	/** The cell the last pen gesture started on (kept after the release, for the stroke's card). */
	private lastInkCard: string | null = null;
	/** The lasso is on (it stays on until turned off): taps and lassos pick cells. */
	private selecting = false;
	/** Double lines are drawn by a stroke (button); the stroke under way and its preview. */
	private dividing = false;
	private stroke: { id: number; x: number; y: number; to: { x: number; y: number }; cell: string | null; frame: number } | null = null;
	private lineEl: HTMLElement | null = null;
	/** The cells picked with the lasso. */
	private picked = new Set<string>();
	/** The lasso being drawn (screen points) and its line. */
	private lassoPath: { points: { x: number; y: number }[]; svg: SVGSVGElement; line: SVGPolylineElement } | null = null;
	/** Waiting for committed ink to show (see InkSurface.settled). */
	private settleWaiters: (() => void)[] = [];
	private readonly leaveLane: () => void;
	/** Panes: another grid of this note under (x, y), for cells dragged out of this one. */
	paneAt: ((x: number, y: number, from: TocView) => TocView | null) | null = null;
	/** Panes: the menu of layouts (set while panes are available). */
	panesMenu: ((at: { x: number; y: number }) => void) | null = null;

	constructor(
		private readonly app: App,
		private readonly ctx: ModuleContext<object>,
		private readonly canvas: CanvasLike,
		baseOptions: () => TocOptions,
		baseSetOptions: (patch: Partial<TocOptions>) => void,
		private readonly onClose: () => void,
		start: Level,
		readonly kind: TocKind = "classic",
		private readonly embed: TocEmbed | null = null,
	) {
		// Session 10: the zoom grid works like the grid (every tool, drop and menu is the grid's own),
		// with its own look and real size by default.
		const zg = (o: TocOptions): ZoomGridOptions => o.zoomGrid ?? { actualSize: true, groupLook: "frames", paint: "fill" };
		this.options = kind === "zoom" ? () => {
			const o = baseOptions();
			return { ...o, mode: "free", actualSize: zg(o).actualSize, cascade: false, cascadeAll: false };
		} : baseOptions;
		this.setOptions = kind === "zoom" ? (patch) => {
			const { actualSize, ...rest } = patch;
			const z = zg(baseOptions());
			baseSetOptions({ ...rest, ...(actualSize !== undefined || patch.zoomGrid ? { zoomGrid: { ...z, ...(actualSize !== undefined ? { actualSize } : {}), ...(patch.zoomGrid ?? {}) } } : {}) });
		} : baseSetOptions;
		this.level = start;
		this.faces = new CardFaces(app, ctx, canvas);
		this.el = (embed?.parent ?? canvas.wrapperEl).createDiv({ cls: "opc-toc", attr: { dir: "ltr" } });
		this.el.toggleClass("is-embedded", !!embed);
		if (embed) embedded.add(this);
		this.el.toggleClass("is-zoom-grid", kind === "zoom");
		this.zoomInto = new ZoomInto(canvas, this.el, ".opc-toc-card[data-id]");
		// The frames scroll and zoom inside a clip of their own, so a cell dragged out of a pane can
		// show over the pane next to it.
		this.zoomEl = this.el.createDiv({ cls: "opc-toc-clip" }).createDiv({ cls: "opc-toc-zoom" });
		// Cascade view: the frames opened before this one, then this one beside them.
		this.trailEl = this.zoomEl.createDiv({ cls: "opc-toc-trail" });
		// The frames of the level, side by side (one, unless cards were dragged out into new ones).
		this.sheet = this.zoomEl.createDiv({ cls: "opc-toc-frames" });
		this.branchEl = this.zoomEl.createDiv({ cls: "opc-toc-branch" });
		// Zoom grid (session 11): the level above around the grid worked on, and the sub-grids shown in place.
		if (kind === "zoom") {
			this.zgCtxEl = this.zoomEl.createDiv({ cls: "opc-zg-context" });
			this.zoomEl.insertBefore(this.zgCtxEl, this.sheet);
			this.zgSubsEl = this.zoomEl.createDiv({ cls: "opc-zg-subs" });
		}
		this.signs = new PlaceSigns((k) => ctx.t(k));
		this.guide = this.el.createDiv({ cls: "opc-toc-guide" });
		this.guideLabel = this.guide.createSpan({ cls: "opc-toc-guide-label" });
		this.dropIcons = this.el.createDiv({ cls: "opc-toc-drop-icons" });
		setIcon(this.dropIcons.createSpan({ cls: "opc-toc-drop-icon is-into", attr: { "aria-label": ctx.t("presentation.toc.drop.inside") } }), "log-in");
		setIcon(this.dropIcons.createSpan({ cls: "opc-toc-drop-icon is-group", attr: { "aria-label": ctx.t("presentation.toc.drop.group") } }), "group");
		this.dropIcons.hide();
		this.guide.hide();
		// The way back up, always at hand whatever the zoom (top right, below the pages bar).
		this.backEl = this.el.createEl("button", { cls: "clickable-icon opc-toc-back is-fixed", attr: { "aria-label": ctx.t("presentation.toc.back") } });
		setIcon(this.backEl, "corner-left-up");
		this.backEl.addEventListener("pointerdown", (e) => e.stopPropagation());
		this.backEl.addEventListener("click", (e) => {
			e.preventDefault();
			this.back();
		});
		this.leaveLane = embed ? () => undefined : joinTopLane(this.el, this.backEl, LANE_RANK.palette);
		this.controls = this.el.createDiv({ cls: "opc-toc-controls" });
		// (Embedded: its buttons are on the bar of the view it is in.)
		if (!embed) this.offBar = barButtonsHost.viewBar?.(this.controls, this.kind === "zoom" ? "zoom-grid" : "grid", { edge: "right" });
		// Two fingers zoom wherever they land: watched on the window, before any button or handle
		// keeps the press to itself (a finger on a cell's arrow was lost, and the other one panned)
		// and even on a bar over the grid, once the first finger is in the grid.
		// (Not on the component: it is unloaded on every redraw.)
		this.fingerWin = this.el.win;
		// (Embedded: two fingers zoom the surface it is on.)
		if (!embed) {
			this.fingerWin.addEventListener("pointerdown", this.onFingerDown, true);
			this.fingerWin.addEventListener("pointermove", this.onFingerMove, true);
			this.fingerWin.addEventListener("pointerup", this.onFingerUp, true);
			this.fingerWin.addEventListener("pointercancel", this.onFingerUp, true);
		}
		this.el.addEventListener("pointerdown", this.onDown);
		this.el.addEventListener("pointermove", this.onMove);
		this.el.addEventListener("pointerup", this.onUp);
		this.el.addEventListener("pointercancel", this.onCancel);
		this.el.addEventListener("wheel", this.onWheel, { passive: false });
		this.el.addEventListener("click", this.onClick, true);
		this.el.addEventListener("contextmenu", this.onContext);
		const release = () => (this.inkCard = null);
		this.el.addEventListener("pointerup", release, true);
		this.el.addEventListener("pointercancel", release, true);
		this.resizer = new ResizeObserver(() => this.applyView());
		this.resizer.observe(this.el);
		this.component.load();
		this.render(false);
	}

	private offBar: (() => void) | undefined;

	destroy(): void {
		embedded.delete(this);
		this.signs.clear();
		this.offBar?.();
		this.fingerWin.removeEventListener("pointerdown", this.onFingerDown, true);
		this.fingerWin.removeEventListener("pointermove", this.onFingerMove, true);
		this.fingerWin.removeEventListener("pointerup", this.onFingerUp, true);
		this.fingerWin.removeEventListener("pointercancel", this.onFingerUp, true);
		this.endTool();
		this.clearLongPress();
		this.el.win.clearTimeout(this.inkTimer);
		this.el.win.clearTimeout(this.timer);
		this.el.win.clearTimeout(this.glideTimer);
		this.el.win.clearTimeout(this.zgTimer);
		this.el.win.clearTimeout(this.zgTapTimer);
		this.zgTimer = 0;
		this.resizer.disconnect();
		this.editing?.blur();
		this.leaveLane();
		this.component.unload();
		for (const c of this.zgKept.splice(0)) c.unload();
		this.el.remove();
	}

	isEditing(): boolean {
		return !!this.editing;
	}

	/** The zoom and the part of the grid looked at. */
	shownView(): { zoom: number; x: number; y: number } {
		return { ...this.view };
	}

	/** Back at a zoom and place kept; out of sight there (another screen), the grid stays as it opened. */
	showView(v: { zoom?: unknown; x?: unknown; y?: unknown } | undefined): void {
		const [zoom, x, y] = [numberIn(v?.zoom, 0.01, 200), numberIn(v?.x), numberIn(v?.y)];
		if (zoom === null || x === null || y === null) return;
		const was = this.view;
		this.view = { zoom, x, y };
		this.applyView();
		if (this.frameInSight()) return void this.el.toggleClass("is-zoomed", Math.abs(zoom - 1) > 0.01);
		this.view = was;
		this.applyView();
	}

	/** The level shown (its page and the card whose grid it is). */
	shownLevel(): Level {
		return { ...this.level };
	}

	/** The view's element (a pane's place, focus). */
	element(): HTMLElement {
		return this.el;
	}

	// ---------- embedded in another surface (grid pages) ----------

	/** The grid's own size (px of the grid, without the surface's zoom). */
	size(): { w: number; h: number } {
		return { w: this.sheet.offsetWidth, h: this.sheet.offsetHeight };
	}

	/** The element that grows with the grid (watched for late images and fonts). */
	sheetElement(): HTMLElement {
		return this.sheet;
	}

	/** The surface's zoom changed. */
	rescale(): void {
		this.applyView();
	}

	/**
	 * Makes room in cells for other grids shown there (`holes`: the card and that grid's size, in px of
	 * this grid) and says where each goes, from this grid's top left.
	 */
	hold(holes: ReadonlyMap<string, { w: number; h: number }>): Map<string, { x: number; y: number }> {
		const card = (id: string) => this.sheet.querySelector<HTMLElement>(`.opc-toc-card[data-id="${CSS.escape(id)}"]`);
		for (const c of Array.from(this.sheet.querySelectorAll<HTMLElement>(".opc-toc-card.is-zg-holder"))) this.zgUnhold(c);
		if (!holes.size) return new Map();
		for (const [id, s] of holes) {
			const c = card(id);
			if (c) this.zgHold(c, s.w, s.h);
		}
		const out = new Map<string, { x: number; y: number }>();
		const at = this.sheet.getBoundingClientRect();
		const z = this.view.zoom || 1;
		for (const [id, s] of holes) {
			const c = card(id);
			if (!c) continue;
			const r = c.getBoundingClientRect();
			const spot = this.zgSpot(c, s.w, s.h);
			out.set(id, { x: (r.left - at.left) / z + spot.x, y: (r.top - at.top) / z + spot.y });
		}
		return out;
	}

	/** Whatever a press or drag was doing here ends without a trace (a second finger zooms instead). */
	letGo(): void {
		this.dropStroke();
		this.clearLongPress();
		this.cancelDrag();
		this.press = null;
		this.pointers.clear();
		this.el.removeClass("is-panning");
	}

	/** Double lines: a stroke over the grid draws one, across or down, dividing it into panels. */
	setDividing(on: boolean): void {
		if (this.dividing === on) return;
		this.dividing = on;
		this.dropStroke();
		if (on && !this.embed) this.setSelecting(false);
		this.el.toggleClass("is-dividing", on);
		this.renderControls(this.options());
	}

	isDividing(): boolean {
		return this.dividing;
	}

	private dropStroke(): void {
		this.stroke = null;
		this.lineEl?.remove();
		this.lineEl = null;
	}

	/** The double line a stroke draws: the rows it makes, where it goes, its frame's rows. */
	private lineOf(s: { x: number; y: number; to: { x: number; y: number }; frame: number }): { arr: TocArrangement; line: Box; dir: LineDir; frame: number; added: string[] } | null {
		const { x, y, to } = s;
		const dir: LineDir = Math.abs(to.x - x) >= Math.abs(to.y - y) ? "row" : "col";
		const cells = new Map<string, Box>();
		for (const el of Array.from(this.sheet.querySelectorAll<HTMLElement>(".opc-toc-cell"))) {
			if (!el.dataset.id || el.closest(".opc-zg-sub, .opc-zg-context, .opc-toc-branch-panel")) continue;
			const r = el.getBoundingClientRect();
			cells.set(el.dataset.id, { l: r.left, t: r.top, r: r.right, b: r.bottom });
		}
		const { rows } = this.arrangement;
		const mine = new Set(rows.filter((row) => rowFrame(row, this.frames) === s.frame));
		const made = divideRows([...mine], dir, { l: Math.min(x, to.x), r: Math.max(x, to.x), t: Math.min(y, to.y), b: Math.max(y, to.y) }, (c) => cells.get(c) ?? null, randomId);
		if (!made) return null;
		// The frame's rows stay where its first one was; the others keep their place.
		const first = rows.findIndex((r) => mine.has(r));
		const others = (from: number, end: number) => rows.slice(from, end).filter((r) => !mine.has(r));
		const had = new Set(rows.flat().flatMap((b) => cardsOf(b.tree)));
		return { arr: { rows: [...others(0, first), ...made.rows, ...others(first, rows.length)] }, line: made.line, dir, frame: s.frame, added: made.rows.flat().flatMap((b) => cardsOf(b.tree)).filter((c) => !had.has(c)) };
	}

	private moveStroke(evt: PointerEvent): void {
		const s = this.stroke!;
		s.to = { x: evt.clientX, y: evt.clientY };
		if (Math.hypot(s.to.x - s.x, s.to.y - s.y) < 14) return void this.lineEl?.hide();
		const at = this.lineOf(s);
		this.lineEl ??= this.el.createDiv({ cls: "opc-toc-line-guide" });
		this.lineEl.toggle(!!at);
		if (!at) return;
		const root = this.el.getBoundingClientRect();
		const down = at.dir === "col";
		this.lineEl.toggleClass("is-down", down);
		this.lineEl.setCssStyles({ left: `${at.line.l - root.left}px`, top: `${at.line.t - root.top}px`, width: down ? "" : `${at.line.r - at.line.l}px`, height: down ? `${at.line.b - at.line.t}px` : "" });
	}

	private endStroke(evt: PointerEvent): void {
		const s = this.stroke!;
		s.to = { x: evt.clientX, y: evt.clientY };
		this.dropStroke();
		if (Math.hypot(s.to.x - s.x, s.to.y - s.y) < 14) {
			// A tap: the menu of the line there (to take it away).
			if (s.cell && isDouble(s.cell)) this.sepMenu(s.cell, evt);
			return;
		}
		const at = this.lineOf(s);
		if (!at) return void new Notice(this.ctx.t("presentation.toc.double.none"));
		this.save(at.arr, Object.keys(this.frames).length ? withFrame(at.arr, this.frames, at.added, at.frame) : undefined);
	}

	setSelecting(on: boolean): void {
		if (on && this.dividing && !this.embed) this.setDividing(false);
		if (this.selecting !== on) this.toggleSelect();
	}

	/** The cells picked with the lasso. */
	pickedCells(): string[] {
		return [...this.picked];
	}

	/** A tap with the lasso on: the cell there is picked or dropped (beside the cells: none). */
	pickAt(x: number, y: number): void {
		const hit = this.el.doc.elementFromPoint(x, y)?.closest<HTMLElement>(".opc-toc-cell");
		this.pick(hit && this.sheet.contains(hit) ? (hit.dataset.id ?? null) : null);
	}

	/** Picks the cells whose middle is inside a lasso (screen points); how many are picked now. */
	pickInside(points: readonly { x: number; y: number }[]): number {
		this.pickLasso(points);
		this.render(true);
		return this.picked.size;
	}

	clearPicks(): void {
		if (!this.picked.size) return;
		this.picked.clear();
		this.render(true);
	}

	/** The menu of the picked cells. */
	pickedMenu(x: number, y: number): void {
		const first = [...this.picked][0];
		if (first) this.cardMenu(first, x, y);
	}

	/** The buttons of this grid, in the surface's bar. */
	toolsInto(el: HTMLElement): void {
		this.renderControls(this.options(), el);
	}

	/** Panes: this view's place on the board (fractions), or the whole board. */
	place(rect: { x: number; y: number; w: number; h: number } | null, active = false): void {
		this.el.toggleClass("is-pane", !!rect);
		this.el.toggleClass("is-active-pane", !!rect && active);
		if (!rect) {
			for (const k of ["left", "top", "width", "height", "right", "bottom"]) this.el.style.removeProperty(k);
			return;
		}
		const pct = (v: number) => `${(v * 100).toFixed(3)}%`;
		this.el.setCssStyles({ left: pct(rect.x), top: pct(rect.y), width: pct(rect.w), height: pct(rect.h), right: "auto", bottom: "auto" });
	}

	hideGuide(): void {
		this.guide.hide();
		this.dropIcons.hide();
	}

	/** The board changed: draw again soon (not while a card is edited or a cell dragged). */
	schedule(): void {
		const win = this.el.win;
		win.clearTimeout(this.timer);
		this.timer = win.setTimeout(() => {
			if (this.editing || this.drag) return this.schedule();
			this.render(true);
		}, REFRESH_MS);
	}

	/** Ink changed on the board: only the cells' ink is drawn again (soon: the pen's stroke waits for it). */
	scheduleInk(): void {
		const win = this.el.win;
		win.clearTimeout(this.inkTimer);
		this.inkTimer = win.setTimeout(() => this.refreshInk(), INK_REFRESH_MS);
	}

	/** The tool on in this view (pen, highlighter, text color), if any. */
	hasTool(): boolean {
		return !!this.tool;
	}

	/** Another page shown on the board: its top level. */
	pageShown(page: string): void {
		if (page === this.level.page) return;
		this.trail = [];
		this.cascadeOn = false;
		this.level = { page, parent: "" };
		this.render(false);
	}

	shownPage(): string {
		return this.level.page;
	}

	// ---------- levels ----------

	private model(page = this.level.page) {
		const { nodes, edges, order } = mapModel(this.ctx, this.canvas, page);
		const rtl = canvasDirection(this.canvas) === "rtl";
		const kids = (id: string) => orderedChildren(nodes, edges, id, rtl, order).map((n) => n.id);
		const roots = () =>
			[...nodes.values()]
				.filter((n) => !edges.some((e) => e.to === n.id))
				.sort((a, b) => a.y - b.y || a.x - b.x)
				.map((n) => n.id);
		return { nodes, edges, kids, roots };
	}

	/** Pages: a card whose branch is on a page of its own leads there. */
	private pageOfAnchor(id: string): { page: string; root: string } | null {
		const info = (this.ctx.data.root(this.canvas).get().pages ?? []).find((p) => p.anchor === id);
		return info && this.canvas.nodes.has(info.root) ? { page: info.id, root: info.root } : null;
	}

	/** All-frames cascade: the card whose frame is in focus (its path lit, the other frames dimmed). */
	private branchFocus: string | null = null;

	private go(level: Level, keepView = false): void {
		// The level first: showing its page on the board tells this view (pageShown) it is there.
		this.level = level;
		this.branchFocus = null;
		const api = pagesHost.api;
		if (api && level.page !== api.current(this.canvas)) api.show(this.canvas, level.page);
		this.render(keepView);
	}

	/** Into the grid of a cell's children (on its page, for a card that leads to a page). */
	enter(id: string): void {
		// Cascade view: the grid it is in stays, the card's grid opens beside it.
		if (this.options().cascade) this.trail.push({ level: this.level, opened: id });
		if (this.embed) return;
		const link = this.pageOfAnchor(id);
		if (link) this.go({ page: link.page, parent: link.root });
		else this.go({ page: this.level.page, parent: id });
	}

	/** The frame a card is in, shown with the card in the middle, flashing a moment (a link back from the reader). */
	revealCard(id: string): boolean {
		const node = this.canvas.nodes.get(id);
		if (!node) return false;
		const page = pagesHost.api?.pageOf(node) ?? this.level.page;
		const { nodes, edges } = this.model(page);
		let parent = treeParent(nodes, edges, id, new Map());
		for (let i = 0; parent && nameBox(this.canvas, parent) && i < 64; i++) parent = treeParent(nodes, edges, parent, new Map());
		this.trail = [];
		this.cascadeOn = false;
		this.go({ page, parent: parent ?? "" });
		const win = this.el.win;
		win.setTimeout(() => {
			const cell = this.sheet.querySelector<HTMLElement>(`.opc-toc-cell[data-id="${CSS.escape(id)}"]`);
			if (!cell) return;
			const r = cell.getBoundingClientRect();
			const box = this.el.getBoundingClientRect();
			this.view = { ...this.view, x: this.view.x + box.left + box.width / 2 - (r.left + r.width / 2), y: this.view.y + box.top + box.height / 2 - (r.top + r.height / 2) };
			this.applyView();
			cell.addClass("is-revealed");
			win.setTimeout(() => cell.removeClass("is-revealed"), 1800);
		}, 120);
		return true;
	}

	/** One level up: the parent's parent's grid; from a page's first card, back to its page's parent. */
	back(): void {
		// Cascade view: back to the frame before (the current one closes).
		const before = (this.options().cascade ? this.trail.pop() : undefined) ?? this.levelBefore(this.level);
		if (before) this.go(before.level);
	}

	/**
	 * The level one up from `level` and the card it is opened from there: the parent's parent's grid;
	 * from a page's first card (or the top of a page), the level of its page's anchor.
	 */
	private levelBefore(level: Level): { level: Level; opened: string } | null {
		const { parent, page } = level;
		const pages = this.ctx.data.root(this.canvas).get().pages ?? [];
		const info = parent ? pages.find((p) => p.root === parent && p.id === page) : pages.find((p) => p.id === page);
		if (info) {
			const { nodes, edges } = mapModel(this.ctx, this.canvas, info.parent ?? "");
			return { level: { page: info.parent ?? "", parent: treeParent(nodes, edges, info.anchor, new Map()) ?? "" }, opened: info.anchor };
		}
		if (!parent) return null;
		const { nodes, edges } = this.model(page);
		let up = treeParent(nodes, edges, parent, new Map());
		// A named group's box is a level of the hierarchy but not a frame of its own: the frame it is shown in.
		for (let i = 0; up && nameBox(this.canvas, up) && i < 64; i++) up = treeParent(nodes, edges, up, new Map());
		return { level: { page, parent: up ?? "" }, opened: parent };
	}

	/** Cascade view turned on deep in the map: the frames above the current one, from the top. */
	private trailFromTop(): { level: Level; opened: string }[] {
		const trail: { level: Level; opened: string }[] = [];
		const seen = new Set<string>([tocKey(this.level)]);
		for (let step = this.levelBefore(this.level); step && trail.length < 32 && !seen.has(tocKey(step.level)); step = this.levelBefore(step.level)) {
			seen.add(tocKey(step.level));
			trail.unshift(step);
		}
		return trail;
	}

	private canGoBack(): boolean {
		if (this.embed) return false;
		if (this.level.parent) return true;
		return (this.ctx.data.root(this.canvas).get().pages ?? []).some((p) => p.id === this.level.page);
	}

	/** The box's title: the parent card's first line, formatted as on the card (a group's name, the file's name). */
	private renderTitle(el: HTMLElement, level: Level = this.level): void {
		const { parent, page } = level;
		const node = parent ? this.canvas.nodes.get(parent) : undefined;
		const info = !node && page ? (this.ctx.data.root(this.canvas).get().pages ?? []).find((p) => p.id === page) : undefined;
		const card = node ?? (info ? this.canvas.nodes.get(info.root) : undefined);
		const path = this.canvas.view.file?.path ?? "";
		if (card && nodeType(card) !== "group") {
			const md = titleMarkdown(nodeText(card.getData()));
			if (md) return renderTitle(this.app, el, md, path);
		}
		el.addClass("opc-title");
		el.setText(card ? (nodeType(card) === "group" ? card.label ?? "" : "") || "…" : (this.canvas.view.file?.basename ?? ""));
	}

	// ---------- drawing ----------

	private render(keepView: boolean): void {
		const opts = { ...this.options() };
		// The pen writes on cells at their size on the board (strokes land where they show).
		if (this.forcedActual) opts.actualSize = true;
		// Cards shown again keep what makes them work.
		if (this.zgKeep) this.zgKept.push(this.component);
		else {
			this.component.unload();
			for (const c of this.zgKept.splice(0)) c.unload();
		}
		this.component = new Component();
		this.component.load();
		// The pen's live stroke may sit in a cell: out of the cells before they are drawn again.
		const preview = this.sheet.querySelector<SVGSVGElement>("svg.opc-ink-preview");
		if (preview) this.el.appendChild(preview);
		this.sheet.empty();
		const model = this.model();
		if (this.level.parent && !model.nodes.has(this.level.parent)) this.level = { page: this.level.page, parent: "" };
		const layout = this.levelLayout(this.level, model, opts);
		const children = layout.children;
		this.children = children;
		this.arrangement = layout.arrangement;
		// Locked: nothing moves (a drag pans the view); reading, the tools and going in and out still work.
		const free = opts.mode === "free" && this.editable() && !this.locked() && !this.tool;
		// Session 10: the zoom grid's look (groups by outline or by color, on the background or the text).
		if (this.kind === "zoom") {
			const z = this.zgOpts();
			this.el.setCssProps({ "--opc-zg-line": `${z.line}px`, "--opc-zg-line-color": z.lineColor || "var(--text-normal)", "--opc-zg-line-style": z.lineStyle });
			this.el.toggleClass("is-look-frames", z.groupLook === "frames");
			this.el.toggleClass("is-look-colors", z.groupLook === "colors");
			this.el.toggleClass("is-clear", z.clear);
			this.el.toggleClass("is-table", z.table);
			this.el.toggleClass("is-paint-fill", z.paint === "fill");
			this.el.toggleClass("is-paint-text", z.paint === "text");
			this.el.toggleClass("is-group-fill", z.groupFill && z.groupLook === "frames");
			const cells = this.embed?.cells?.() ?? "card";
			this.el.toggleClass("is-cells-grid", cells === "grid");
			this.el.toggleClass("is-cells-none", cells === "none");
			this.el.setCssProps({ "--opc-zg-strength": `${z.strength}%` });
		}
		this.el.toggleClass("is-free", free);
		this.el.toggleClass("is-locked", this.locked());
		this.el.toggleClass("is-actual-size", opts.actualSize);
		const canvasFont = this.faces.canvasFontSize();
		const font = opts.fontSize > 0 ? opts.fontSize : canvasFont;
		this.el.setCssProps({
			"--opc-columns-font-size": `${font}px`,
			"--opc-columns-width": `${opts.cellWidth}px`,
			// Group outlines by default (each group may have its own).
			"--opc-toc-group-width": `${this.kind === "zoom" ? this.zgOpts().groupLine : opts.group.width}px`,
			"--opc-toc-group-line": opts.group.line,
			"--opc-toc-group-radius": `${opts.group.radius}px`,
			// The box around the grid and the buttons into cells (settings).
			"--opc-toc-frame-bg": opts.frame.background || "var(--background-secondary)",
			"--opc-toc-frame-border": opts.frame.border || "var(--background-modifier-border)",
			// Zoom grid: the frame around a grid is as thick as the table's lines, so a sub-grid shown in
			// a card (drawn smaller) never has a thicker border than the grid that holds it.
			"--opc-toc-frame-bw": `${this.kind === "zoom" ? this.zgOpts().line : opts.frame.borderWidth}px`,
			"--opc-toc-frame-radius": `${opts.frame.radius}px`,
			"--opc-toc-frame-pad": `${opts.frame.padding}px`,
			"--opc-toc-frame-min": `${opts.frame.minWidth}px`,
			"--opc-toc-open-size": `${opts.openSize}px`,
		});
		this.backEl.toggle(this.canGoBack());

		this.frames = layout.frames;
		this.readPresets();
		const presets = this.presets;
		const pending: Promise<void>[] = [];
		const env: RenderEnv = { kids: model.kids, opts, font, canvasFont, pending, presets, free };
		this.zgEnv = env;
		// The cascade turned on or off, or cut short: the view goes to the current frame.
		const trailBefore = this.trail.length;
		const cascadeBefore = this.cascadeOn;
		this.renderTrail(opts, env);
		if (trailBefore !== this.trail.length || cascadeBefore !== this.cascadeOn) keepView = false;
		const shown = framedRows(this.arrangement, this.frames);
		const lines = this.renderSheets(this.sheet, this.level, this.arrangement, shown, env, true);
		this.renderBranch(opts, env);
		// The current frame shows it was opened from the card marked in the frame before.
		this.sheet.toggleClass("is-cascade-child", this.trail.length > 0);
		// While a cell is dragged: places for a new frame at the end of each line and on a new line.
		if (free && shown.length) {
			const add = (parent: HTMLElement, frame: number, below: boolean) => {
				const el = parent.createDiv({ cls: `opc-toc-newframe${below ? " is-below" : ""}`, attr: { "data-newframe": String(frame) } });
				setIcon(el.createSpan(), "plus");
				el.createSpan({ text: this.ctx.t("presentation.toc.drop.frame") });
			};
			const used = new Set(shown.map((s) => s.frame));
			for (const [line, el] of [...lines.entries()].sort((a, b) => a[0] - b[0])) {
				const last = Math.max(...[...used].filter((f) => frameLine(f) === line));
				if (last % FRAME_LINE < FRAME_LINE - 1) add(el, last + 1, false);
			}
			const nextLine = Math.max(...lines.keys()) + 1;
			if (nextLine < MAX_FRAME_LINES) add(this.sheet, nextLine * FRAME_LINE, true);
		}
		if (!this.embed) this.renderControls(opts);
		// On a page of grids the texts are wrapped once, when they are there (a page has many grids).
		if (this.kind === "zoom" && (!this.embed || !pending.length)) this.wrapLong();
		this.zgLayers(true);
		this.zgKeep = null;
		this.placeView(keepView);
		if (this.tool && !keepView) this.clearToolBar();
		// For the debug log: how the cards were drawn (a grid opened right after the Infinite paper
		// sometimes showed them plain, without their colors, until it was drawn again).
		if (!keepView && !this.embed) {
			const cards = Array.from(this.sheet.querySelectorAll<HTMLElement>(".opc-toc-card"));
			const nodes = children.map((id) => this.canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n);
			logTrace(
				"grid: drawn",
				`level ${this.level.parent || "top"}`,
				`cards ${cards.length}`,
				`colored ${cards.filter((c) => c.hasClass("has-color") || c.hasClass("has-fill")).length}/${nodes.filter((n) => !!n.color || !!this.ctx.data.node(n).get().background).length}`,
				`on board ${nodes.filter((n) => n.nodeEl.isConnected).length}`,
				`font ${Math.round(font)} (board ${Math.round(canvasFont)})`,
				`mode ${opts.mode}${opts.actualSize ? " actual" : ""}${this.tool ? ` tool ${this.tool}` : ""}`,
				`board zoom ${this.canvas.zoom?.toFixed?.(2) ?? "?"}`,
			);
		}
		this.settle();
		Promise.all(pending).then(
			() => {
				const settle = () => {
					if (!this.embed || pending.length) this.wrapLong();
					this.stretchSeps();
					this.zgLayers();
					this.embed?.drawn(true);
				};
				// (On a page of grids the page holds them where they are.)
				if (this.embed) return settle();
				if (this.kind === "zoom" && keepView) return this.zgStill(settle);
				settle();
				this.placeView(keepView);
			},
			(e) => logError("[overpowered-canvas] table of contents: render", e),
		);
		if (this.embed) return this.embed.drawn();
		this.ctx.events.emit("toc-shown", this.canvas, this.level.parent);
	}

	/** What a level shows: its cells, how they are arranged, and their frames. */
	private levelLayout(level: Level, model: ReturnType<TocView["model"]>, opts: TocOptions): { children: string[]; arrangement: TocArrangement; frames: TocFrames } {
		const kids = level.parent ? model.kids(level.parent) : model.roots();
		// Zoom grid, column by column (session 12): a level never arranged by hand.
		const zg = this.kind === "zoom" ? opts.zoomGrid : undefined;
		return levelLayout(this.ctx, this.canvas, tocKey(level), kids, model.kids, {
			simple: opts.mode === "simple",
			perRow: opts.perRow,
			presetColor: (d) => !!opts.levels[d]?.color,
			columns: zg?.order === "columns" ? (zg.per ?? 4) : null,
		});
	}

	/**
	 * The frames of a level in `container`, laid out in lines (frame number = line * FRAME_LINE +
	 * place), read left to right and line by line. `current`: the level worked on (the others are
	 * frames of the cascade before it).
	 */
	private renderSheets(container: HTMLElement, level: Level, arrangement: TocArrangement, shown: ReturnType<typeof framedRows>, env: RenderEnv, current: boolean): Map<number, HTMLElement> {
		const lines = new Map<number, HTMLElement>();
		const lineEl = (line: number) => {
			let el = lines.get(line);
			if (!el) {
				el = container.createDiv({ cls: "opc-toc-frame-line", attr: { "data-line": String(line) } });
				lines.set(line, el);
			}
			return el;
		};
		for (const { frame, rows } of shown) {
			const sheetEl = lineEl(frameLine(frame)).createDiv({ cls: "opc-toc-sheet", attr: { "data-frame": String(frame) } });
			const tint = this.kind === "zoom" && this.zgOpts().clear ? this.zgTint(level) : null;
			if (this.kind === "zoom" && this.zgOpts().table) sheetEl.setCssProps({ "--opc-zg-line": `${levelLine(this.zgOpts().line, this.embed?.depth() ?? this.zgDepth(level))}px` });
			if (tint) {
				sheetEl.addClass("is-tinted");
				sheetEl.setCssProps({ "--opc-zg-tint": tint });
			}
			const head = sheetEl.createDiv({ cls: "opc-toc-head" });
			// Every frame of the level is named after its card; the others show they are linked to the first.
			if (frame > 0) setIcon(head.createSpan({ cls: "opc-toc-linked", attr: { "aria-label": this.ctx.t("presentation.toc.frameLinked") } }), "link");
			this.renderTitle(head.createSpan({ cls: "opc-toc-title" }), level);
			// Zoom grid with the button: from inside a sub-grid, back to its card.
			if (current && frame === 0 && this.kind === "zoom" && this.level.parent && this.zgOpts().reveal === "icon") {
				const asCard = head.createEl("button", { cls: "clickable-icon opc-zg-tocard", attr: { "aria-label": this.ctx.t("presentation.zoomGrid.hideSub") } });
				setIcon(asCard, "minimize-2");
				asCard.addEventListener("pointerdown", (e) => e.stopPropagation());
				asCard.addEventListener("click", (e) => {
					e.preventDefault();
					this.zgBackToCard();
				});
			}
			if (current && frame === 0 && this.canGoBack()) {
				const up = head.createEl("button", { cls: "clickable-icon opc-toc-back", attr: { "aria-label": this.ctx.t("presentation.toc.back") } });
				setIcon(up, "corner-left-up");
				up.addEventListener("pointerdown", (e) => e.stopPropagation());
				up.addEventListener("click", (e) => {
					e.preventDefault();
					this.back();
				});
			}
			if (current && this.embed) {
				// On a page the title wears its card's own color, like the cells.
				const mother = level.parent ? this.canvas.nodes.get(level.parent) : undefined;
				const paint = this.embed.cells?.() ?? "card";
				const mine = this.colorOf(mother ? this.ctx.data.node(mother).get().background || mother.color : undefined);
				const own = paint === "grid" ? (mine ?? ZG_TINTS[(this.embed.order?.() ?? 0) % ZG_TINTS.length]!) : paint === "none" ? null : mine;
				if (own && paint === "grid") sheetEl.setCssProps({ "--opc-zg-line-color": own, "--opc-zg-own": own });
				if (own) {
					head.addClass("is-colored");
					head.setCssProps({ "--opc-toc-head-color": own });
				}
				if (frame === 0) this.embed.head(head);
			}
			const grid = sheetEl.createDiv({ cls: "opc-toc-grid", attr: { "data-frame": String(frame) } });
			if (current && frame === 0 && !this.children.length) grid.createDiv({ cls: "opc-toc-empty", text: this.ctx.t("presentation.toc.empty") });
			for (const r of rows) {
				const row = arrangement.rows[r]!;
				const rowEl = grid.createDiv({ cls: "opc-toc-row", attr: { "data-row": String(r) } });
				for (const block of row) {
					const blockEl = rowEl.createDiv({ cls: "opc-toc-block", attr: { "data-block": block.id } });
					// A separator alone in its row runs across the grid; beside other blocks, it stands between them.
					if (typeof block.tree === "string" && isSep(block.tree)) blockEl.addClass("is-sep-block");
					if (isGroup(block)) {
						blockEl.addClass("is-group");
						blockEl.toggleClass("is-plain-group", !!block.plain);
						this.paintGroup(blockEl, block, 0);
						const grip = env.free ? blockEl.createEl("button", { cls: "clickable-icon opc-toc-grip", attr: { "aria-label": this.ctx.t("presentation.toc.group"), "data-block": block.id } }) : null;
						if (grip) setIcon(grip, "grip-horizontal");
						if (!block.plain) this.renderName(blockEl, grip, block.id, block.card, env.free);
					}
					this.renderTree(blockEl, block.tree, { ...env, depth: isGroup(block) && !block.plain ? 1 : 0, axis: row.length === 1 ? "col" : "row" });
				}
			}
		}
		return lines;
	}

	/**
	 * Cascade view: the frames opened before the current one, in order, each read-only, with the
	 * card the next frame was opened from marked.
	 */
	private renderTrail(opts: TocOptions, env: RenderEnv): void {
		this.trailEl.empty();
		this.el.toggleClass("is-cascade", opts.cascade);
		this.el.toggleClass("is-cascade-down", opts.cascade && opts.cascadeDir === "down");
		const was = this.cascadeOn;
		this.cascadeOn = opts.cascade;
		if (!opts.cascade) {
			this.trail = [];
			return;
		}
		// Turned on (or the grid opened) deep in the map: the frames above it are shown at once.
		if (!was) this.trail = this.trailFromTop();
		for (let i = 0; i < this.trail.length; i++) {
			const { level, opened } = this.trail[i]!;
			const model = this.model(level.page);
			// A frame whose card is gone (deleted, or moved off the page) ends the cascade there.
			if ((level.parent && !model.nodes.has(level.parent)) || !this.canvas.nodes.has(opened)) {
				this.trail = this.trail.slice(0, i);
				break;
			}
			const layout = this.levelLayout(level, model, opts);
			const panel = this.trailEl.createDiv({ cls: "opc-toc-frames opc-toc-trail-panel", attr: { "data-index": String(i) } });
			this.renderSheets(panel, level, layout.arrangement, framedRows(layout.arrangement, layout.frames), { ...env, kids: model.kids, free: false }, false);
			const cell = panel.querySelector<HTMLElement>(`.opc-toc-cell[data-id="${CSS.escape(opened)}"]`);
			cell?.addClass("is-cascade-open");
			cell?.querySelector(".opc-toc-open")?.addClass("is-active");
		}
	}

	/**
	 * All-frames cascade: after the current frame, the frames of every card below it that has
	 * children, a column per depth (a row when the cascade goes down). Each card that has a frame
	 * there carries a number, and its frame the same number. Read only: a tap makes a frame the
	 * current one (its cards can then be edited), a drop from the drawer goes into it.
	 */
	private renderBranch(opts: TocOptions, env: RenderEnv): void {
		this.branchEl.empty();
		const all = opts.cascade && !!opts.cascadeAll;
		this.el.toggleClass("is-cascade-all", all);
		if (!all) return;
		const model = this.model(this.level.page);
		const withKids = (cells: readonly string[]) => cells.filter((id) => !isSep(id) && this.canvas.nodes.has(id) && model.kids(id).length > 0 && !this.pageOfAnchor(id));
		// The focused frame and the frames above it (as the column view lights its path; the rest dim).
		const focus = opts.branchDim !== false ? this.branchFocus : null;
		const onPath = new Set<string>();
		const path: string[] = [];
		for (let at: string | null = focus, i = 0; at && at !== this.level.parent && i < 64; i++) {
			onPath.add(at);
			path.unshift(at);
			at = treeParent(model.nodes, model.edges, at, new Map()) ?? null;
		}
		this.branchEl.toggleClass("has-focus", onPath.size > 0);
		const numbers = !!opts.branchNumbers;
		let parents: { id: string; label: string; holder: HTMLElement }[] = withKids(readingOrder(this.arrangement, this.frames)).map((id, i) => ({ id, label: String(i + 1), holder: this.sheet }));
		let frames = 0;
		for (let depth = 0; depth < BRANCH_DEPTH && parents.length && frames < BRANCH_FRAMES; depth++) {
			// A frame in focus works like the column view: each level shows the frames beside the path
			// (its sisters, dimmed), the level below the focus only its children's frames, nothing deeper.
			if (path.length) {
				if (depth > path.length) break;
				const holder = depth === 0 ? "" : path[depth - 1]!;
				parents = parents.filter((p) => (depth === 0 ? p.holder === this.sheet : p.holder.dataset.parent === holder));
				if (!parents.length) break;
			}
			const col = this.branchEl.createDiv({ cls: "opc-toc-depth", attr: { "data-depth": String(depth + 1) } });
			if (path.length && depth === path.length) col.addClass("is-children");
			const next: typeof parents = [];
			for (const p of parents) {
				if (frames++ >= BRANCH_FRAMES) break;
				// The card in the frame above carries the number of its frame here.
				const cell = p.holder.querySelector<HTMLElement>(`.opc-toc-cell[data-id="${CSS.escape(p.id)}"]`);
				cell?.addClass("has-branch");
				if (numbers) cell?.createSpan({ cls: "opc-toc-branch-num", text: p.label });
				if (onPath.has(p.id)) cell?.addClass("is-cascade-open");
				// In the frames above the focus, the mother's sisters dim (the card on the path stays lit).
				else if (path.length && p.holder.dataset.parent !== focus) cell?.addClass("is-off-path");
				const level: Level = { page: this.level.page, parent: p.id };
				const layout = this.levelLayout(level, model, opts);
				const panel = col.createDiv({ cls: "opc-toc-frames opc-toc-branch-panel", attr: { "data-parent": p.id } });
				if (path.length) panel.addClass(p.id === focus ? "is-focus" : onPath.has(p.id) ? "is-path" : depth === path.length ? "is-child" : "is-dim");
				this.renderSheets(panel, level, layout.arrangement, framedRows(layout.arrangement, layout.frames), { ...env, kids: model.kids, free: false }, false);
				if (numbers) {
					const num = this.el.doc.createElement("span");
					num.className = "opc-toc-branch-num is-head";
					num.textContent = p.label;
					panel.querySelector(".opc-toc-head")?.prepend(num);
				}
				withKids(readingOrder(layout.arrangement, layout.frames)).forEach((id, i) => next.push({ id, label: `${p.label}.${i + 1}`, holder: panel }));
			}
			parents = next;
		}
		if (path.length) {
			// The cards above the path in the current frame: the mother's sisters dim too.
			for (const cell of Array.from(this.sheet.querySelectorAll<HTMLElement>(".opc-toc-cell"))) if (!onPath.has(cell.dataset.id ?? "")) cell.addClass("is-off-path");
			this.alignPath(onPath);
		}
	}

	/**
	 * Lit path of the all-frames cascade: each column moves along so the frame on the path sits level
	 * with the card it opens from (as the column view keeps the mother beside her children).
	 */
	private alignPath(onPath: Set<string>): void {
		const down = this.options().cascadeDir === "down";
		const z = this.view.zoom || 1;
		for (const col of Array.from(this.branchEl.querySelectorAll<HTMLElement>(".opc-toc-depth"))) {
			col.style.transform = "";
			const panels = Array.from(col.querySelectorAll<HTMLElement>(".opc-toc-branch-panel"));
			let c: DOMRect;
			let f: { left: number; top: number; width: number; height: number };
			if (col.hasClass("is-children")) {
				// The focus's children: their row centered on the frame in focus.
				const focus = this.branchEl.querySelector<HTMLElement>(".opc-toc-branch-panel.is-focus");
				const first = panels[0]?.getBoundingClientRect();
				const last = panels[panels.length - 1]?.getBoundingClientRect();
				if (!focus || !first || !last) continue;
				c = focus.getBoundingClientRect();
				f = { left: first.left, top: first.top, width: last.right - first.left, height: last.bottom - first.top };
			} else {
				// The frame on the path centered on the card it opens from (its mother).
				const panel = panels.find((p) => onPath.has(p.dataset.parent ?? ""));
				const id = panel?.dataset.parent;
				const cell = id ? this.el.querySelector<HTMLElement>(`.opc-toc-cell.is-cascade-open[data-id="${CSS.escape(id)}"]`) : null;
				if (!panel || !cell) continue;
				c = cell.getBoundingClientRect();
				f = panel.getBoundingClientRect();
			}
			const at = down ? (c.left + c.width / 2 - (f.left + f.width / 2)) / z : (c.top + c.height / 2 - (f.top + f.height / 2)) / z;
			if (Math.abs(at) > 0.5) col.style.transform = down ? `translateX(${Math.round(at)}px)` : `translateY(${Math.round(at)}px)`;
		}
	}

	/** Glides so the frame in focus and the card it opens from are in the middle of the view. */
	private centerFocus(): void {
		const panel = this.branchEl.querySelector<HTMLElement>(".opc-toc-branch-panel.is-focus");
		const id = panel?.dataset.parent;
		if (!panel || !id) return;
		const cell = this.el.querySelector<HTMLElement>(`.opc-toc-cell.is-cascade-open[data-id="${CSS.escape(id)}"]`);
		const f = panel.getBoundingClientRect();
		const c = cell?.getBoundingClientRect() ?? f;
		const v = this.el.getBoundingClientRect();
		const mx = (Math.min(c.left, f.left) + Math.max(c.right, f.right)) / 2;
		const my = (Math.min(c.top, f.top) + Math.max(c.bottom, f.bottom)) / 2;
		this.zoomEl.addClass("is-gliding");
		this.el.win.clearTimeout(this.glideTimer);
		this.glideTimer = this.el.win.setTimeout(() => this.zoomEl.removeClass("is-gliding"), GLIDE_MS);
		this.view = { ...this.view, x: Math.round(this.view.x + v.left + v.width / 2 - mx), y: Math.round(this.view.y + v.top + v.height / 2 - my) };
		this.applyView();
	}

	/** A frame of the all-frames cascade (or a card with children in it) becomes the current frame: the cascade follows the path down to it. */
	private goDeep(target: string): void {
		const model = this.model(this.level.page);
		const path: string[] = [];
		for (let at: string | null = target, i = 0; at && at !== this.level.parent && i < 64; i++) {
			path.unshift(at);
			at = treeParent(model.nodes, model.edges, at, new Map()) ?? null;
		}
		let level = this.level;
		for (const id of path) {
			this.trail.push({ level, opened: id });
			level = { page: level.page, parent: id };
		}
		this.go(level);
	}

	/** A cell's arrow: its grid (in the cascade, from a frame before the current one: that frame's next one). */
	private openCell(id: string, from: HTMLElement): void {
		const panel = from.closest<HTMLElement>(".opc-toc-trail-panel");
		const i = panel ? Number(panel.dataset.index) : -1;
		const step = this.trail[i];
		if (step) {
			this.trail = this.trail.slice(0, i);
			this.level = step.level;
		}
		this.enter(id);
	}

	/** A tap on a frame of the cascade before the current one: on a cell with a grid, that grid; else that frame. */
	private tapTrail(i: number, cell: string | null | undefined): void {
		const step = this.trail[i];
		if (!step) return;
		if (cell && cell !== step.opened && this.el.querySelector(`.opc-toc-trail-panel[data-index="${i}"] .opc-toc-cell[data-id="${CSS.escape(cell)}"].has-children`)) {
			this.trail = this.trail.slice(0, i);
			this.level = step.level;
			return this.enter(cell);
		}
		if (cell === step.opened) return this.glideToCurrent();
		this.trail = this.trail.slice(0, i);
		this.go(step.level);
	}

	/**
	 * A named group's name, beside its handle, in the cards' font and wrapping at the group's width
	 * (a tap edits it, a long press takes it out as a card, a cell dropped on it becomes the name).
	 * An unnamed group in the free arrangement gets an icon there to give it one.
	 */
	private renderName(groupEl: HTMLElement, grip: HTMLElement | null, groupId: string, boxId: string | undefined, free: boolean): void {
		const box = nameBox(this.canvas, boxId);
		if (!box) {
			if (!free || !namedGroupsHost.enabled || !grip) return;
			const icon = groupEl.createEl("button", { cls: "clickable-icon opc-toc-name-icon", attr: { "aria-label": this.ctx.t("namedGroups.nameGroup"), "data-group": groupId } });
			icon.toggleClass("is-sub", grip.hasClass("is-sub"));
			setIcon(icon, "heading");
			return;
		}
		groupEl.addClass("has-name");
		const head = createDiv({ cls: "opc-toc-group-head" });
		groupEl.insertBefore(head, grip ? grip.nextSibling : groupEl.firstChild);
		if (grip) head.appendChild(grip);
		const name = head.createDiv({ cls: "opc-toc-name", attr: { dir: "auto", "data-name": box.id, "data-group": groupId } });
		// Formatted like a card's title: a link shows as its text (a PDF++ link as its 📖), not as Markdown.
		const label = nameOf(box);
		if (label.trim()) renderTitle(this.app, name, titleMarkdown(label), this.canvas.view.file?.path ?? "");
		else name.setText("…");
	}

	private renderTree(parentEl: HTMLElement, tree: TocTree, env: RenderEnv): void {
		const { kids, opts, font, canvasFont, pending } = env;
		if (typeof tree !== "string") {
			const split = parentEl.createDiv({ cls: `opc-toc-split is-${tree.dir}` });
			if (tree.group) {
				// A sub-group: an outline of its own (its own color), a handle to move it or open its menu.
				split.addClass("is-subgroup");
				split.toggleClass("is-plain-group", !!tree.group.plain);
				// A group in a cell of the grid that holds more (a panel between double lines): a cell of its own.
				split.toggleClass("is-cell-group", !env.depth && !tree.group.plain);
				split.dataset.sub = tree.group.id;
				this.paintGroup(split, tree.group, env.depth ?? 0);
				const grip = env.free ? split.createEl("button", { cls: "clickable-icon opc-toc-grip is-sub", attr: { "aria-label": this.ctx.t("presentation.toc.subgroup"), "data-sub": tree.group.id } }) : null;
				if (grip) setIcon(grip, "grip-horizontal");
				if (!tree.group.plain) this.renderName(split, grip, tree.group.id, tree.group.card, env.free);
			}
			const inner = { ...env, depth: (env.depth ?? 0) + (tree.group && !tree.group.plain ? 1 : 0), axis: tree.dir };
			for (const item of tree.items) this.renderTree(split, item, inner);
			return;
		}
		if (isSep(tree)) return this.renderSep(parentEl, tree, env.axis ?? "row");
		const node = this.canvas.nodes.get(tree);
		if (!node) return;
		const cell = parentEl.createDiv({ cls: "opc-toc-cell", attr: { "data-id": tree } });
		cell.toggleClass("is-picked", this.picked.has(tree));
		const kept = this.zgKeep?.get(tree);
		let card: HTMLElement;
		let drawing: Promise<void> | null = null;
		if (kept) {
			this.zgKeep!.delete(tree);
			card = kept;
			cell.appendChild(card);
		} else {
			card = cell.createDiv({ cls: "opc-columns-card opc-toc-card", attr: { dir: "auto", "data-id": tree } });
			card.toggleClass("is-group", nodeType(node) === "group");
			const filled = this.faces.fill(card, node, { actual: opts.actualSize, font, canvasFont }, this.component);
			this.faces.tintBackground(card);
			if (filled) pending.push((drawing = filled));
		}
		// At real size, a card can be made bigger or smaller right here (the board card follows).
		// (With the lasso on: on the picked ones, all sized together.)
		if (env.free && opts.actualSize && !this.forcedActual && (!this.selecting || this.picked.has(tree)) && nodeType(node) !== "group") this.addResizer(cell, card, node);
		if (this.embed) {
			// The cell is the card here: its color fills it to the lines, not only behind the text.
			for (const [cls, prop] of [["has-fill", "--opc-card-fill"], ["has-color", "--opc-card-color"]] as const)
				if (card.hasClass(cls)) {
					cell.addClass(cls);
					cell.setCssProps({ [prop]: card.style.getPropertyValue(prop) });
				}
			this.embed.cell(cell, tree, kids(tree).length, drawing);
			return;
		}
		if (kids(tree).length || this.pageOfAnchor(tree)) {
			cell.addClass("has-children");
			// Zoom grid with the button (session 12): this card's sub-grid in its place (and back).
			if (this.kind === "zoom" && kids(tree).length && !this.pageOfAnchor(tree) && this.zgOpts().reveal === "icon" && parentEl.closest(".opc-zg-sub, .opc-zg-context") === null) {
				const pin = cell.createEl("button", { cls: "clickable-icon opc-zg-pin", attr: { "aria-label": this.ctx.t("presentation.zoomGrid.showSub"), "data-id": tree } });
				setIcon(pin, "layout-grid");
				pin.addEventListener("pointerdown", (e) => e.stopPropagation());
				pin.addEventListener("click", (e) => {
					e.preventDefault();
					e.stopPropagation();
					this.zgToggle(tree, true);
				});
			}
			const open = cell.createEl("button", { cls: "clickable-icon opc-toc-open", attr: { "aria-label": this.ctx.t("presentation.toc.openCell"), "data-id": tree } });
			setIcon(open, "corner-down-right");
			open.addEventListener("pointerdown", (e) => e.stopPropagation());
			open.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				this.openCell(tree, open);
			});
		}
	}

	/** Zoom, the two options and closing, bottom right. */
	private renderControls(opts: TocOptions, into = this.controls): void {
		into.empty();
		const button = (cls: string, icon: string, label: string, run: (b: HTMLElement) => void, active = false) => {
			const b = into.createEl("button", { cls: `clickable-icon opc-toc-${cls}`, attr: { "aria-label": label } });
			setIcon(b, icon);
			b.toggleClass("is-active", active);
			b.addEventListener("pointerdown", (e) => e.stopPropagation());
			b.addEventListener("click", (e) => {
				e.preventDefault();
				run(b);
			});
		};
		if (this.editable()) {
			const t = this.ctx.t;
			button("undo", "undo-2", t("presentation.toc.undo"), () => this.undo());
			button("redo", "redo-2", t("presentation.toc.redo"), () => this.undo(true));
			button("add", "plus", t("presentation.toc.addCard"), () => this.addCard());
			if (opts.mode === "free" && !this.locked()) {
				button("bar", "separator-horizontal", t("presentation.toc.addBar"), (b) => this.addSepFrom(false, b));
				button("arrow", "move-right", t("presentation.toc.addArrow"), (b) => this.addSepFrom(true, b));
				if (this.kind === "zoom") button("double", "equal", t("presentation.toc.double"), () => (this.embed ? this.embed.divide() : this.setDividing(!this.dividing)), this.dividing);
			}
			button("select", "lasso", t("presentation.toc.select"), () => (this.embed ? this.embed.select() : this.toggleSelect()), this.selecting);
			if (this.picked.size || this.selecting)
				button("picked", "more-horizontal", t("presentation.toc.pickedMenu"), (b) => {
					const r = b.getBoundingClientRect();
					const first = [...this.picked][0];
					if (first) this.cardMenu(first, r.left, r.top);
					else new Notice(t("presentation.toc.pickFirst"));
				});
		}
		if (this.embed) {
			const locked = this.locked();
			if (this.editable()) button("lock", locked ? "lock" : "lock-open", this.ctx.t(locked ? "presentation.toc.unlock" : "presentation.toc.lock"), () => this.toggleLock(), locked);
			return;
		}
		// The pen, the highlighter and the text color tool, as in the column view.
		for (const tool of this.tools()) button(`tool is-${tool}`, TOOL_ICONS[tool], this.ctx.t(TOOL_LABELS[tool]), () => this.useTool(tool), this.tool === tool);
		if (drawerHost.available) button("drawer", "archive", this.ctx.t("drawer.toggle"), () => drawerHost.toggle());
		button("zoom-in", "zoom-in", this.ctx.t("presentation.walk.zoomIn"), () => this.zoomBy(fasterFactor(1.25, navSpeed.z)));
		button("zoom-out", "zoom-out", this.ctx.t("presentation.walk.zoomOut"), () => this.zoomBy(fasterFactor(0.8, navSpeed.z)));
		navSpeedHost.mountChip?.(this.controls, "clickable-icon opc-toc-speed");
		// The setting itself (the pen shows real size anyway while it is on).
		const actual = this.options().actualSize;
		button("actual", "scan", this.ctx.t("presentation.tocActualSize.name"), () => this.setOptions({ actualSize: !actual }), actual);
		if (opts.mode === "free" && this.editable()) {
			const locked = this.locked();
			button("lock", locked ? "lock" : "lock-open", this.ctx.t(locked ? "presentation.toc.unlock" : "presentation.toc.lock"), () => this.toggleLock(), locked);
		}
		// 26 Dec: every option of the zoom grid in one panel (its look, how and when sub-grids show, lines, sizes).
		if (this.kind === "zoom") {
			const zg = this.zgOpts();
			button("zg-options", "sliders-horizontal", this.ctx.t("presentation.zoomGrid.options"), () => this.zgTogglePanel(), !!this.zgPanel);
			button("zg-table", "table", this.ctx.t("presentation.zoomGrid.table.on"), () => this.setOptions({ zoomGrid: { ...zg, table: !zg.table } }), zg.table);
			if (this.zgPanel) this.zgFillPanel();
			if (zg.reveal === "icon") {
				const parents = this.zgParents();
				const pins = this.zgPinned();
				const allShown = parents.length > 0 && parents.every((id) => pins.has(id));
				button("zg-all", allShown ? "minimize-2" : "maximize-2", this.ctx.t(allShown ? "presentation.zoomGrid.hideAll" : "presentation.zoomGrid.showAll"), () => this.zgAll(!allShown), allShown);
			}
		}
		// Cascade view: a card's grid opens beside the one it is in.
		if (this.kind === "classic") button("cascade", opts.cascadeDir === "down" ? "rows-3" : "columns-3", this.ctx.t("presentation.toc.cascade"), () => this.setOptions({ cascade: !opts.cascade, ...(opts.cascade ? { cascadeAll: false } : {}) }), opts.cascade && !opts.cascadeAll);
		// Every child frame at once (turns the cascade on with it).
		const allOn = opts.cascade && !!opts.cascadeAll;
		if (this.kind === "classic") button("cascade-all", "network", this.ctx.t("presentation.toc.cascadeAll"), () => this.setOptions(allOn ? { cascadeAll: false } : { cascade: true, cascadeAll: true }), allOn);
		if (this.kind === "classic") button("mode", opts.mode === "free" ? "layout-dashboard" : "layout-grid", this.ctx.t(opts.mode === "free" ? "presentation.toc.toSimple" : "presentation.toc.toFree"), () => this.setOptions({ mode: opts.mode === "free" ? "simple" : "free" }), opts.mode === "free");
		const panes = this.panesMenu;
		if (panes)
			button("panes", "layout-panel-left", this.ctx.t("presentation.toc.panes"), (b) => {
				const r = b.getBoundingClientRect();
				panes({ x: r.left, y: r.top });
			});
		button("close", "x", this.ctx.t("presentation.toc.close"), () => this.onClose());
	}

	/** Re-draws with the options changed (zoom and scroll kept). */
	refresh(): void {
		this.render(true);
	}

	/** Where this level's frame was left (zoom and position), per canvas, remembered on this device. */
	private viewKey(): string {
		return `${this.canvas.view.file?.path ?? ""}|${tocKey(this.level)}`;
	}

	/** A level shown anew: at the zoom and place it was left at, else centered. */
	private placeView(keepView: boolean): void {
		if (keepView) return this.applyView();
		// Cascade view: the view glides on to the frame just opened.
		if (this.trail.length) return this.glideToCurrent();
		const kept = this.options().rememberView ? tocViews.get(this.viewKey()) : undefined;
		if (!kept) return this.applyView(true);
		this.view = { ...kept };
		this.applyView();
		// Left where it can't be seen (in a smaller pane, or left far off): in sight again.
		if (!this.frameInSight()) this.applyView(true);
		this.el.toggleClass("is-zoomed", Math.abs(this.view.zoom - 1) > 0.01);
	}

	/**
	 * Cascade view: the current frame in sight, at the zoom kept, with as much of the frame before
	 * (and its marked card) as fits beside it.
	 */
	private glideToCurrent(): void {
		const z = this.view.zoom;
		const w = this.el.clientWidth;
		const h = this.el.clientHeight;
		const sw = this.sheet.offsetWidth * z;
		const sh = this.sheet.offsetHeight * z;
		if (!w || !h) return this.applyView();
		const down = this.options().cascadeDir === "down";
		const sx = down ? (sw < w ? (w - sw) / 2 : 24) : Math.max(24, Math.min(w - sw - 24, w / 2));
		const sy = down ? Math.max(64, Math.min(h - sh - 24, h / 2)) : 64;
		const next = { zoom: z, x: Math.round(sx - this.sheet.offsetLeft * z), y: Math.round(sy - this.sheet.offsetTop * z) };
		if (Math.abs(next.x - this.view.x) > 1 || Math.abs(next.y - this.view.y) > 1) {
			this.zoomEl.addClass("is-gliding");
			this.el.win.clearTimeout(this.glideTimer);
			this.glideTimer = this.el.win.setTimeout(() => this.zoomEl.removeClass("is-gliding"), GLIDE_MS);
		}
		this.view = next;
		this.applyView();
	}

	/** A good part of the frame shows in the view (a third of it, or of the view). */
	private frameInSight(): boolean {
		const v = this.el.getBoundingClientRect();
		const f = this.sheet.getBoundingClientRect();
		if (!v.width || !v.height || !f.width || !f.height) return true;
		const w = Math.max(0, Math.min(v.right, f.right) - Math.max(v.left, f.left));
		const h = Math.max(0, Math.min(v.bottom, f.bottom) - Math.max(v.top, f.top));
		return w * h >= Math.min(f.width * f.height, v.width * v.height) / 3;
	}

	private applyView(center = false): void {
		if (this.embed) {
			this.view = { zoom: this.embed.scale(), x: 0, y: 0 };
			this.zoomEl.style.transform = `scale(${this.view.zoom})`;
			return;
		}
		if (center) {
			// The sheet's top-left a little in from the view's, at the zoom kept.
			this.view = { zoom: this.view.zoom, x: 24, y: 64 };
			const w = this.el.clientWidth;
			const sw = this.sheet.offsetWidth * this.view.zoom;
			if (w && sw < w) this.view.x = Math.round((w - sw) / 2);
		}
		this.zoomEl.style.transform = `translate(${this.view.x}px, ${this.view.y}px) scale(${this.view.zoom})`;
		if (this.options().rememberView) tocViews.set(this.viewKey(), this.view);
		if (this.kind === "zoom") this.zgSchedule();
	}

	// ---------- zoom grid: a card zoomed in shows its sub-grid in its place (session 11) ----------

	/** Looked at again shortly after the view moves (a pinch moves it on every frame). */
	private zgSchedule(): void {
		if (this.zgTimer) return;
		// A wheel turning: looked at once more when it stops.
		this.zgTimer = this.el.win.setTimeout(() => {
			this.zgTimer = 0;
			this.zgCheck();
			if (this.zgMoving()) this.zgSchedule();
		}, 60);
	}

	/** Fingers or the wheel are moving the view: only what cannot wait is drawn, the rest when they stop. */
	private zgMoving(): boolean {
		return !!this.zgGliding || !!this.pinch || !!this.press?.moved || performance.now() - this.zgWheelAt < 120;
	}

	/** Runs `change` (cards grow, shrink or are laid out) with the card in the middle of the view staying where it is. */
	private zgStill(change: () => void): void {
		const anchor = this.zgAnchor(this.el.getBoundingClientRect());
		const id = anchor?.dataset.id;
		const before = anchor?.getBoundingClientRect();
		change();
		const now = id ? (anchor!.isConnected ? anchor! : this.zgCard(id)) : null;
		if (now && before) {
			const after = now.getBoundingClientRect();
			const [dx, dy] = [before.left - after.left, before.top - after.top];
			if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) this.view = { ...this.view, x: this.view.x + dx, y: this.view.y + dy };
		}
		this.applyView();
	}

	/** A card of this grid or of the level around it, by id. */
	private zgCard(id: string): HTMLElement | null {
		const q = `.opc-toc-card[data-id="${CSS.escape(id)}"]`;
		return this.sheet.querySelector<HTMLElement>(q) ?? this.zgCtxEl?.querySelector<HTMLElement>(q) ?? null;
	}

	/**
	 * The view moved: into a sub-grid that fills it, back up when this grid has become small, else
	 * the cards big enough on screen show their sub-grid (one with children of its own, on this page).
	 */
	private zgCheck(force = false): void {
		if (this.kind !== "zoom" || !this.el.isConnected || this.drag || this.selecting || this.tool) return;
		const zg = this.zgOpts();
		const mode = zg.reveal;
		const vr = this.el.getBoundingClientRect();
		if (!vr.width || !vr.height) return;
		// Going in or up a level looks the same before and after (only what can be worked on changes),
		// so while the view moves it waits, unless what is around would be missing.
		const moving = this.zgMoving();
		// After a tap (on a card, on a title) the level is the one asked for: cards laid out again on the
		// way may make its box small or its cards' boxes big, and one level after another went by.
		if (!this.zgStay && this.zgCtx && leavesGrid(vr, this.sheet.getBoundingClientRect(), moving)) return this.zgLeave();
		if (!this.zgStay) for (const box of Array.from(this.zgSubsEl?.children ?? []) as HTMLElement[]) {
			const id = box.dataset.id;
			if (id && entersSubGrid(vr, box.getBoundingClientRect(), moving)) return this.zgEnter(id, box.getBoundingClientRect());
		}
		const want = new Set<string>();
		const model = this.model();
		const pins = this.zgPinned();
		const cardsIn = (el: HTMLElement | null) => Array.from(el?.querySelectorAll<HTMLElement>(".opc-toc-cell.has-children > .opc-toc-card") ?? []);
		const opened = (card: HTMLElement, id: string, zoom: number): boolean => {
			// With the button: the cards it was pressed on, whatever the zoom; else the cards big on
			// screen, or every card in sight once the grid is past one zoom.
			if (mode === "icon") return pins.has(id);
			const shown = this.zgShown.has(id);
			const r = card.getBoundingClientRect();
			if (zg.when === "all") return zoomPasses(zoom, zg.threshold, shown) && (shown || inView(vr, r));
			return showsSubGrid(vr, r, shown);
		};
		for (const [el, zoom] of [[this.sheet, this.view.zoom], [this.zgCtxEl, this.view.zoom * (this.zgCtx?.scale ?? 1)]] as const)
			for (const card of cardsIn(el)) {
				const id = card.dataset.id;
				if (!id || id === this.zgCtx?.opened || this.pageOfAnchor(id) || !model.kids(id).length) continue;
				if (opened(card, id, zoom)) want.add(id);
			}
		// While the view moves: one more at a time, and none goes (that would lay everything out again).
		if (moving && !force) {
			const next = [...want].find((id) => !this.zgShown.has(id));
			want.clear();
			for (const id of this.zgShown) want.add(id);
			if (next) want.add(next);
		}
		if (!force && want.size === this.zgShown.size && [...want].every((id) => this.zgShown.has(id))) return;
		this.zgStill(() => {
			this.zgShown = want;
			this.zgLayers();
		});
	}

	/** The card under the middle of the view (this grid's first, then the level around). */
	private zgAnchor(vr: DOMRect): HTMLElement | null {
		const cx = vr.left + vr.width / 2;
		const cy = vr.top + vr.height / 2;
		const all = [...Array.from(this.sheet.querySelectorAll<HTMLElement>(".opc-toc-card")), ...Array.from(this.zgCtxEl?.querySelectorAll<HTMLElement>(".opc-toc-card") ?? [])];
		return all.find((c) => {
			const r = c.getBoundingClientRect();
			return cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom;
		}) ?? null;
	}

	/** Into the sub-grid of `id`, shown at `at` on screen: it becomes the grid worked on, right where it was. */
	private zgEnter(id: string, at: DOMRect): void {
		logTrace("zoom grid: into the sub-grid", id);
		// The sisters' sub-grids stay as they are, in the level drawn around.
		this.zgShown.delete(id);
		this.zgHarvest();
		this.go({ page: this.level.page, parent: id }, true);
		this.zgLand(at, 1);
	}

	/** Back to the level above (this grid is small now): it is worked on again, this grid shown in its card. */
	private zgLeave(asCard = false): void {
		const ctx = this.zgCtx;
		if (!ctx || !this.zgCtxEl) return;
		const at = this.zgCtxEl.getBoundingClientRect();
		const opened = this.level.parent;
		logTrace("zoom grid: back up from", opened);
		if (opened && !asCard) this.zgShown.add(opened);
		this.zgHarvest();
		this.go(ctx.level, true);
		this.zgLand(at, ctx.scale);
	}

	/** The cards on screen, taken along into the level drawn next. */
	private zgHarvest(): void {
		// Now and then everything is drawn afresh (what the cards shown again hold on to is let go).
		if (this.zgKept.length >= 12) return;
		this.zgKeep = new Map();
		for (const card of Array.from(this.zoomEl.querySelectorAll<HTMLElement>(".opc-toc-card[data-id]"))) {
			if (card.hasClass("is-editing")) continue;
			this.zgUnhold(card);
			card.removeClass("is-wrapped");
			this.zgKeep.set(card.dataset.id!, card);
		}
	}

	/** The grid now worked on put at `at` on screen (its top-left, its width); a pinch going on carries on. */
	private zgLand(at: DOMRect, factor: number): void {
		const w = this.sheet.offsetWidth;
		if (!w) return;
		const zoom = Math.min(this.maxZoom(), Math.max(MIN_ZOOM, factor === 1 ? at.width / w : this.view.zoom * factor));
		if (this.pinch) this.pinch.zoom *= zoom / this.view.zoom;
		this.view = { ...this.view, zoom };
		this.applyView();
		const r = this.sheet.getBoundingClientRect();
		this.view = { ...this.view, x: this.view.x + at.left - r.left, y: this.view.y + at.top - r.top };
		this.applyView();
		this.el.toggleClass("is-zoomed", Math.abs(this.view.zoom - 1) > 0.01);
	}

	/** A card as it is without its sub-grid. */
	private zgUnhold(card: HTMLElement): void {
		card.removeClass("is-zg-holder", "is-zg-inline");
		card.style.minHeight = "";
		card.style.minWidth = "";
		delete card.dataset.zgText;
	}

	/** Makes a card hold a grid of natural size `w` x `h`: it grows downward (at the cards' real size, also in width). */
	private zgHold(card: HTMLElement, w: number, h: number): void {
		const { reveal, subSize } = this.zgOpts();
		const inline = reveal === "inline";
		const real = subSize === "real";
		const text = card.offsetHeight;
		if (real) card.style.minWidth = `${Math.ceil(inline ? w / ZG_INLINE_W : w)}px`;
		if (inline) card.dataset.zgText = String(text);
		card.addClass(inline ? "is-zg-inline" : "is-zg-holder");
		const { k } = this.zgSpot(card, w, h);
		card.style.minHeight = `${Math.ceil(h * k + (inline ? text + ZG_LINE_GAP * 2 : 0))}px`;
	}

	/**
	 * Where a grid of natural size `w` x `h` lies in the card holding it, and at which scale, in the
	 * card's own units: the one place this is decided, so that a sub-grid shown in its card and the
	 * same grid gone into look exactly alike.
	 */
	private zgSpot(card: HTMLElement, w: number, h: number): { k: number; x: number; y: number; line: number } {
		const real = this.zgOpts().subSize === "real";
		const cw = card.offsetWidth;
		const text = card.dataset.zgText === undefined ? -1 : Number(card.dataset.zgText);
		const k = real ? 1 : fitScale(text >= 0 ? cw * ZG_INLINE_W : cw, w, h);
		return { k, x: (cw - w * k) / 2, y: text >= 0 ? text + ZG_LINE_GAP * 2 : (card.offsetHeight - h * k) / 2, line: text >= 0 ? text + ZG_LINE_GAP : -1 };
	}

	/**
	 * Draws the level around this one (its card holding this grid, grown to fit it) and the sub-grids
	 * shown in their cards (each card grown downward to hold it: its text keeps its size and place).
	 * What is drawn already stays (`redraw`: everything anew).
	 */
	private zgLayers(redraw = false): void {
		const ctxEl = this.zgCtxEl;
		const subsEl = this.zgSubsEl;
		const env = this.zgEnv;
		if (this.kind !== "zoom" || this.embed || !ctxEl || !subsEl || !env) return;
		if (redraw) {
			ctxEl.empty();
			subsEl.empty();
		}
		ctxEl.style.transform = "";
		this.zgCtx = null;
		for (const el of [this.sheet, ctxEl]) for (const c of Array.from(el.querySelectorAll<HTMLElement>(".opc-toc-card.is-zg-holder, .opc-toc-card.is-zg-inline"))) this.zgUnhold(c);
		const model = this.model();
		const late: Promise<void>[] = [];
		const quiet = { ...env, kids: model.kids, free: false, pending: late };
		const drawLevel = (into: HTMLElement, level: Level, m: typeof model) => {
			const lay = this.levelLayout(level, m, env.opts);
			this.renderSheets(into.createDiv({ cls: "opc-toc-frames" }), level, lay.arrangement, framedRows(lay.arrangement, lay.frames), { ...quiet, kids: m.kids }, false);
			this.zgTidy(into);
		};
		// The level above first (its cards may show their sub-grids too).
		const before = this.level.parent ? this.levelBefore(this.level) : null;
		if (before && !ctxEl.firstElementChild) drawLevel(ctxEl, before.level, this.model(before.level.page));
		// The sub-grids at their own size (their size sets their card's height); only for cards drawn here.
		const boxes = new Map(Array.from(subsEl.querySelectorAll<HTMLElement>(":scope > .opc-zg-sub")).map((b) => [b.dataset.id!, b]));
		const subs: { id: string; w: number; h: number }[] = [];
		for (const id of [...this.zgShown]) {
			if (!this.zgCard(id) || id === before?.opened) {
				this.zgShown.delete(id);
				continue;
			}
			let box = boxes.get(id);
			boxes.delete(id);
			if (!box) {
				box = subsEl.createDiv({ cls: "opc-zg-sub", attr: { "data-id": id } });
				drawLevel(box, { page: this.level.page, parent: id }, model);
			}
			box.show();
			subs.push({ id, w: box.offsetWidth, h: box.offsetHeight });
		}
		for (const box of boxes.values()) box.remove();
		const holdIn = (el: HTMLElement) => {
			for (const s of subs) {
				const card = el.querySelector<HTMLElement>(`.opc-toc-card[data-id="${CSS.escape(s.id)}"]`);
				if (card) this.zgHold(card, s.w, s.h);
			}
		};
		holdIn(this.sheet);
		// The level above: its card grown to hold this grid (and its other cards' sub-grids), put round it.
		if (before) {
			const mother = ctxEl.querySelector<HTMLElement>(`.opc-toc-card[data-id="${CSS.escape(before.opened)}"]`);
			const sw = this.sheet.offsetWidth;
			const sh = this.sheet.offsetHeight;
			if (mother && mother.offsetWidth && sw) {
				holdIn(ctxEl);
				this.zgHold(mother, sw, sh);
				const spot = this.zgSpot(mother, sw, sh);
				const scale = 1 / spot.k;
				ctxEl.style.transform = `scale(${scale})`;
				const z = this.view.zoom || 1;
				const m = mother.getBoundingClientRect();
				const g = this.sheet.getBoundingClientRect();
				ctxEl.style.transform = `translate(${(g.left - m.left) / z - spot.x * scale}px, ${(g.top - m.top) / z - spot.y * scale}px) scale(${scale})`;
				this.zgCtx = { level: before.level, opened: before.opened, scale };
			} else ctxEl.empty();
		}
		this.zgPlace();
		if (late.length)
			Promise.all(late).then(
				() => {
					if (!this.el.isConnected || this.zgEnv !== env) return;
					this.zgTidy(ctxEl);
					this.zgTidy(subsEl);
					this.zgStill(() => this.zgLayers());
				},
				(e) => logError("[overpowered-canvas] zoom grid: sub-grids", e),
			);
	}

	/** A level drawn beside the one worked on is laid out as that one is (long cards wrap, bars run across). */
	private zgTidy(el: HTMLElement): void {
		for (const grid of Array.from(el.querySelectorAll<HTMLElement>(".opc-toc-grid"))) {
			// Measured on screen: in the scale the grid is drawn at.
			const k = grid.offsetWidth ? grid.getBoundingClientRect().width / grid.offsetWidth : 0;
			if (!k) continue;
			this.wrapLongIn(grid, k);
			this.stretchSepsIn(grid, k);
		}
	}

	/**
	 * Each shown sub-grid laid over its card, or under its text past a thin line (third way). With
	 * the button, a button on it makes it a card again.
	 */
	private zgPlace(): void {
		const subsEl = this.zgSubsEl;
		if (!subsEl) return;
		for (const el of Array.from(subsEl.querySelectorAll(":scope > .opc-zg-line, :scope > .opc-zg-unpin"))) el.remove();
		const zr = this.zoomEl.getBoundingClientRect();
		const z = this.view.zoom || 1;
		const icon = this.zgOpts().reveal === "icon";
		for (const box of Array.from(subsEl.querySelectorAll<HTMLElement>(":scope > .opc-zg-sub"))) {
			const id = box.dataset.id;
			const card = id ? this.zgCard(id) : null;
			if (!card || !id || !card.offsetWidth) {
				box.hide();
				continue;
			}
			const w = box.offsetWidth;
			const h = box.offsetHeight;
			if (!w || !h) continue;
			const r = card.getBoundingClientRect();
			const spot = this.zgSpot(card, w, h);
			// The card's own units in this grid's (another scale for a card of the level around).
			const u = r.width / z / card.offsetWidth;
			const left = (r.left - zr.left) / z;
			const top = (r.top - zr.top) / z;
			if (spot.line >= 0) {
				const line = subsEl.createDiv({ cls: "opc-zg-line" });
				line.setCssStyles({ left: `${left + (card.offsetWidth * (1 - ZG_INLINE_W) * u) / 2}px`, top: `${top + spot.line * u}px`, width: `${card.offsetWidth * ZG_INLINE_W * u}px` });
			}
			box.style.transform = `translate(${left + spot.x * u}px, ${top + spot.y * u}px) scale(${spot.k * u})`;
			// With the button: its way back to a card, above the card's top right (only on this grid's cards).
			if (icon && this.sheet.contains(card)) {
				const b = subsEl.createEl("button", { cls: "clickable-icon opc-zg-unpin", attr: { "aria-label": this.ctx.t("presentation.zoomGrid.hideSub"), "data-id": id } });
				setIcon(b, "minimize-2");
				b.setCssStyles({ left: `${left + card.offsetWidth - 26}px`, top: `${top - 28}px` });
				b.addEventListener("pointerdown", (e) => e.stopPropagation());
				b.addEventListener("click", (e) => {
					e.preventDefault();
					e.stopPropagation();
					this.zgToggle(id, false);
				});
			}
		}
	}

	/**
	 * The color of an opened card's box: the card's own, else one that differs from its sisters' and
	 * from the box around it. The first level has none.
	 */
	private zgTint(level: Level): string | null {
		const step = level.parent ? this.levelBefore(level) : null;
		if (!step) return null;
		const own = this.colorOf(this.canvas.nodes.get(step.opened)?.getData().color);
		if (own) return own;
		const depth = this.zgDepth(step.level);
		const model = this.model(step.level.page);
		const at = Math.max(0, (step.level.parent ? model.kids(step.level.parent) : model.roots()).indexOf(step.opened));
		return ZG_TINTS[(depth * 3 + at) % ZG_TINTS.length]!;
	}

	/** How many levels are above this one. */
	private zgDepth(level: Level): number {
		let depth = 0;
		for (let up = level.parent ? this.levelBefore(level) : null; up && depth < 32; up = up.level.parent ? this.levelBefore(up.level) : null) depth++;
		return depth;
	}

	/**
	 * Glides the view until what `at` gives (measured on screen) fills it, in its middle, at most `most`
	 * times bigger than now. Measured on every frame: cards still being drawn change its size and
	 * place on the way (a CSS transition ended elsewhere). A press or the wheel stops it.
	 */
	private zgGlide(at: () => ScreenRect | null, most = Infinity, done?: () => void): void {
		this.zgGlideStop();
		const v = this.el.getBoundingClientRect();
		const first = at();
		if (!first?.width || !first.height || !v.width || !v.height) return;
		const from = this.view.zoom;
		const start = performance.now();
		let last = 0;
		const step = () => {
			this.zgGliding = 0;
			const r = this.el.isConnected ? at() : null;
			if (!r?.width || !r.height) return;
			const t = Math.min(1, (performance.now() - start) / GLIDE_MS);
			const eased = 1 - (1 - t) ** 3;
			// What is left of the way, and the part of it done in this frame.
			const s = t >= 1 ? 1 : (eased - last) / (1 - last);
			last = eased;
			// Room for the bars at the top and at the bottom; never so small that the view would go back up at once.
			const least = (LEAVE_AT + 0.05) / Math.max(r.width / v.width, r.height / v.height);
			const cap = Math.max((most * from) / this.view.zoom, least);
			const f = Math.min((v.width * 0.92) / r.width, Math.max(80, v.height - 150) / r.height, cap);
			const zoom = Math.min(this.maxZoom(), Math.max(MIN_ZOOM, this.view.zoom * f ** s));
			const k = zoom / this.view.zoom;
			const cx = r.left + r.width / 2 - v.left;
			const cy = r.top + r.height / 2 - v.top;
			this.view = { zoom, x: cx + (v.width / 2 - cx) * s - (cx - this.view.x) * k, y: cy + (v.height / 2 - cy) * s - (cy - this.view.y) * k };
			this.applyView();
			this.el.toggleClass("is-zoomed", Math.abs(zoom - 1) > 0.01);
			if (t < 1) this.zgGliding = this.el.win.requestAnimationFrame(step);
			else if (done) done();
			else this.zgCheck();
		};
		this.zgGliding = this.el.win.requestAnimationFrame(step);
	}

	private zgGlideStop(): void {
		if (this.zgGliding) this.el.win.cancelAnimationFrame(this.zgGliding);
		this.zgGliding = 0;
	}

	/** A tap on a card with children: the view goes in until its sub-grid takes its place, and into it. */
	private zgTapIn(id: string): void {
		if (!this.zgCard(id)) return;
		logTrace("zoom grid: tapped into", id);
		this.zgStay = true;
		this.zgStill(() => {
			this.zgShown.add(id);
			this.zgLayers();
		});
		const box = () => this.zgSubsEl?.querySelector<HTMLElement>(`:scope > .opc-zg-sub[data-id="${CSS.escape(id)}"]`) ?? null;
		this.zgGlide(
			() => box()?.getBoundingClientRect() ?? null,
			this.zgMost(box()),
			() => {
				const b = box();
				if (!b) return;
				this.zgEnter(id, b.getBoundingClientRect());
				// Past the most this level's zoom allowed: the rest of the way in the box itself.
				this.zgGlideLevel();
			},
		);
	}

	/** How much bigger a box may get by a tap: its cards up to twice their own size. */
	private zgMost(box: HTMLElement | null): number {
		const card = box?.querySelector<HTMLElement>(".opc-toc-card");
		const now = card?.offsetWidth ? card.getBoundingClientRect().width / card.offsetWidth : 0;
		return now ? 2 / now : Infinity;
	}

	/** A tap on a box's title: back to the level above, all of it in sight. */
	private zgTapUp(): void {
		if (!this.zgCtx) return this.canGoBack() ? this.back() : undefined;
		this.zgStay = true;
		this.zgLeave();
		this.zgGlideLevel();
	}

	/** Glides until the grid worked on is in sight; again when its boxes, drawn at the end, changed its size. */
	private zgGlideLevel(again = 2): void {
		this.zgGlide(
			() => this.sheet.getBoundingClientRect(),
			this.zgMost(this.sheet),
			() => {
				const before = this.sheet.offsetWidth * this.sheet.offsetHeight;
				this.zgCheck();
				if (again && this.sheet.offsetWidth * this.sheet.offsetHeight !== before) this.zgGlideLevel(again - 1);
			},
		);
	}

	/** A tap on what is around the grid worked on: on a card with children, up and into that one; on the title, up. */
	private zgTapAround(x: number, y: number): boolean {
		const at = (sel: string) =>
			Array.from(this.zgCtxEl?.querySelectorAll<HTMLElement>(sel) ?? []).find((el) => {
				const r = el.getBoundingClientRect();
				return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
			});
		if (!this.zgCtx || inside(this.sheet.getBoundingClientRect(), x, y)) return false;
		if (at(".opc-toc-head")) {
			this.zgTapUp();
			return true;
		}
		const id = at(".opc-toc-cell.has-children > .opc-toc-card")?.dataset.id;
		if (!id || id === this.zgCtx.opened || this.pageOfAnchor(id)) return false;
		this.zgLeave();
		this.zgTapIn(id);
		return true;
	}

	/** Opens or closes the panel with every option of this grid. */
	private zgTogglePanel(on = !this.zgPanel): void {
		if (!on) {
			this.zgPanel?.remove();
			this.zgPanel = null;
		} else if (!this.zgPanel) {
			this.zgPanel = this.el.createDiv({ cls: "opc-zg-panel" });
			for (const type of ["pointerdown", "wheel", "contextmenu"]) this.zgPanel.addEventListener(type, (e) => e.stopPropagation());
			this.zgFillPanel();
		}
		this.controls.querySelector(".opc-toc-zg-options")?.toggleClass("is-active", !!this.zgPanel);
	}

	private zgFillPanel(): void {
		if (!this.zgPanel) return;
		renderZoomPanel(this.zgPanel, {
			t: this.ctx.t,
			options: () => this.zgOpts(),
			set: (patch) => {
				this.setOptions({ zoomGrid: { ...this.zgOpts(), ...patch } });
				this.zgFillPanel();
			},
			zoom: () => this.view.zoom,
			colors: () => this.colorChoices(),
			pick: (current, done) => this.pickColor(current || undefined, done),
			close: () => this.zgTogglePanel(false),
		});
	}

	/** Undo and redo of the canvas, from the grid (the grid draws itself again after). */
	undo(redo = false): void {
		if (!this.editable()) return;
		if (redo) this.canvas.redo();
		else this.canvas.undo();
	}

	zoomBy(factor: number, at?: { x: number; y: number }, pinch = false): void {
		if (this.embed) return;
		this.zgGlideStop();
		this.zgStay = false;
		if (this.zoomInto.step(this.view.zoom, this.maxZoom(), factor, at, pinch)) return;
		const r = this.el.getBoundingClientRect();
		const point = at ? { x: at.x - r.left, y: at.y - r.top } : { x: r.width / 2, y: r.height / 2 };
		this.view = zoomAround(this.view, Math.min(this.maxZoom(), Math.max(MIN_ZOOM, this.view.zoom * factor)), point);
		this.applyView();
		this.el.toggleClass("is-zoomed", Math.abs(this.view.zoom - 1) > 0.01);
	}

	/** The zoom grid's own options (session 12 defaults for older settings). */
	private zgOpts(): Required<ZoomGridOptions> {
		return readZoomGrid(this.options().zoomGrid);
	}

	/** The cards showing their sub-grid by their button, in this note. */
	private zgPinned(): Set<string> {
		const key = this.canvas.view.file?.path ?? "";
		let set = zgPins.get(key);
		if (!set) zgPins.set(key, (set = new Set()));
		return set;
	}

	/** A card's sub-grid shown or hidden by its button (or a tap); `on` forces it. */
	private zgToggle(id: string, on?: boolean): void {
		const pins = this.zgPinned();
		const show = on ?? !pins.has(id);
		if (show) pins.add(id);
		else pins.delete(id);
		logTrace("zoom grid: sub-grid", show ? "shown" : "hidden", id);
		this.zgShown = new Set([...pins].filter((p) => this.zgParents().includes(p)));
		this.render(true);
	}

	/** This grid's cards with children of their own on this page (they can show a sub-grid). */
	private zgParents(): string[] {
		const model = this.model();
		return this.children.filter((id) => !isSep(id) && !this.pageOfAnchor(id) && model.kids(id).length > 0);
	}

	/** Every card of this grid shows its sub-grid, or every one is a card again. */
	private zgAll(show: boolean): void {
		const pins = this.zgPinned();
		for (const id of this.zgParents()) {
			if (show) pins.add(id);
			else pins.delete(id);
		}
		this.zgShown = new Set([...pins].filter((p) => this.zgParents().includes(p)));
		this.render(true);
	}

	/** From inside a sub-grid: back to the level above, the sub-grid a card again. */
	private zgBackToCard(): void {
		const id = this.level.parent;
		if (id) this.zgPinned().delete(id);
		if (this.zgCtx) this.zgLeave(true);
		else this.back();
	}

	private maxZoom(): number {
		return this.kind === "zoom" ? MAX_ZOOM_ZG : MAX_ZOOM;
	}

	private editable(): boolean {
		return !this.canvas.readonly;
	}

	/** The layout is locked on this canvas (stored with it). */
	locked(): boolean {
		return !!this.ctx.data.root(this.canvas).get().tocLocked;
	}

	/**
	 * Locks or unlocks the layout. Stored in the canvas (so every device shows it the same), as a
	 * view setting: not an undo step.
	 */
	toggleLock(): void {
		if (!this.editable()) return;
		const locked = !this.locked();
		try {
			this.ctx.data.root(this.canvas).set({ tocLocked: locked || undefined }, { history: false });
			// Undoing something else later must not lock or unlock it again: every undo step has it.
			// (Replaced, not changed in place: snapshots share objects with earlier states.)
			for (const snap of (this.canvas.history?.data ?? []) as { "x-opc"?: Record<string, unknown> }[]) {
				const { tocLocked: _old, ...rest } = snap["x-opc"] ?? { v: 1 };
				snap["x-opc"] = locked ? { ...rest, tocLocked: true } : rest;
			}
		} catch (e) {
			logError("[overpowered-canvas] table of contents: lock", e);
			return;
		}
		this.ctx.events.emit("toc-locked", this.canvas, locked);
		this.render(true);
	}

	// ---------- pointer ----------

	/** A touch to leave alone: a palm while the pen works, or (just after the pen) a touch as large as a palm. */
	private palmTouch(evt: PointerEvent): boolean {
		if (evt.pointerType !== "touch") return false;
		// The pen pressed: fingers wait (a press silent for seconds lost its release). Lifted: only a
		// moment, or a pinch right after a pen tap lost its fingers and nothing zoomed (5 Dec).
		// Fingers always move the grid, so once the pen is lifted they work at once, and a touch is
		// never a palm by its size alone: the tester's thumbs measure 104 to 125 px, and a pinch
		// right after the pen (or seconds later, by size) lost a finger and panned (5 Dec).
		return this.pensDown.size > 0 && Date.now() - this.penLast < PEN_STALE_MS;
	}

	/**
	 * After a pinch: the zoomed grid is painted again at its new zoom. While pinching it is one
	 * layer (will-change) that only scales; the iPad otherwise kept painting old tiles over new
	 * ones at high zoom, so letters faded, doubled or vanished (12 Dec, "il solito glitch").
	 */
	private sharpen(): void {
		const el = this.zoomEl;
		el.win.requestAnimationFrame(() => {
			el.removeClass("is-pinching");
			const t = el.style.transform;
			el.style.transform = "";
			void el.offsetWidth;
			el.style.transform = t;
		});
	}

	private startPinch(a: { x: number; y: number }, b: { x: number; y: number }): void {
		this.zgStay = false;
		this.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, zoom: this.view.zoom, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
		this.zoomEl.addClass("is-pinching");
		this.clearLongPress();
		this.cancelDrag();
		this.dropLasso();
		this.press = null;
		this.el.removeClass("is-panning");
	}

	private pinchTo(a: { x: number; y: number }, b: { x: number; y: number }): void {
		const pinch = this.pinch;
		if (!pinch) return;
		// The pinch went on into the Infinite paper (zoom-into.ts): the grid stays as it was, the
		// paper zooms with these fingers. Given back during the same pinch: it starts afresh here.
		if (this.zoomInto.over()) return this.zoomInto.follow(a, b);
		if (this.zoomInto.backFromOver()) return this.startPinch(a, b);
		const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
		// Two fingers move the view as well as zoom it.
		this.view = { ...this.view, x: this.view.x + mid.x - pinch.mid.x, y: this.view.y + mid.y - pinch.mid.y };
		pinch.mid = mid;
		const target = (pinch.zoom * Math.hypot(a.x - b.x, a.y - b.y)) / pinch.dist;
		this.zoomBy(target / this.view.zoom, mid, true);
	}

	private onFingerDown = (evt: PointerEvent) => {
		if (evt.pointerType === "pen") {
			this.pensDown.add(evt.pointerId);
			this.penLast = Date.now();
		}
		if (evt.pointerType !== "touch") return;
		const inside = this.el.isConnected && this.el.contains(evt.target as Node);
		// A first finger starts afresh (a finger whose release never came is forgotten).
		if (evt.isPrimary) {
			this.fingers.clear();
			this.pinch = null;
		}
		// Only gestures that start in the grid; then a second finger counts wherever it lands.
		if (!inside && this.fingers.size === 0) return;
		if (this.palmTouch(evt)) {
			const penAgo = Date.now() - this.penLast;
			logTrace("grid: finger", `#${evt.pointerId}`, "IGNORED as palm", `(pen ${penAgo} ms ago, size ${Math.round(evt.width)}x${Math.round(evt.height)})`);
			return;
		}
		this.fingers.set(evt.pointerId, { x: evt.clientX, y: evt.clientY });
		if (this.fingers.size < 2) return;
		logTrace("grid: PINCH", [...this.fingers.keys()].map((id) => `#${id}`).join(" "), `zoom ${this.view.zoom.toFixed(2)}`);
		// The second finger (or more): the view zooms, and nothing under the fingers takes the press.
		evt.stopPropagation();
		evt.preventDefault();
		if (this.fingers.size === 2) {
			const [a, b] = [...this.fingers.values()];
			this.startPinch(a!, b!);
		}
	};

	private onFingerMove = (evt: PointerEvent) => {
		if (evt.pointerType === "pen" && this.pensDown.has(evt.pointerId)) this.penLast = Date.now();
		if (evt.pointerType !== "touch" || !this.fingers.has(evt.pointerId)) return;
		this.fingers.set(evt.pointerId, { x: evt.clientX, y: evt.clientY });
		if (this.fingers.size < 2) return;
		evt.stopPropagation();
		evt.preventDefault();
		if (!this.pinch) return;
		const [a, b] = [...this.fingers.values()];
		this.pinchTo(a!, b!);
	};

	private onFingerUp = (evt: PointerEvent) => {
		if (evt.pointerType === "pen") this.pensDown.delete(evt.pointerId);
		if (evt.pointerType !== "touch" || !this.fingers.delete(evt.pointerId)) return;
		if (this.fingers.size < 2 && this.pinch) logTrace("grid: pinch end", `#${evt.pointerId} lifted`, `zoom ${this.view.zoom.toFixed(2)}`);
		if (this.fingers.size < 2) {
			if (this.pinch) this.sharpen();
			this.pinch = null;
			if (this.kind === "zoom") this.zgSchedule();
			this.zoomInto.end();
		}
	};

	private onDown = (evt: PointerEvent) => {
		// A glide cut short: the zoom reached decides the level again.
		if (this.zgGliding) this.zgStay = false;
		this.zgGlideStop();
		evt.stopPropagation();
		let target = evt.target as HTMLElement;
		// A finger the tool let through (it moves the view, or taps): what is under the overlay.
		const overlay = !!target.closest(TOOL_OVERLAYS);
		if (overlay && evt.pointerType === "touch") {
			// No emulated mouse press after it (it would take the focus from a cell opened for editing).
			evt.preventDefault();
			target = this.underOverlays(evt.clientX, evt.clientY) ?? target;
		}
		if (target.closest("textarea, .opc-toc-controls")) {
			if (evt.pointerType !== "mouse") logTrace("grid: press on a text box or the bar, left to it", `${evt.pointerType} #${evt.pointerId}`);
			return;
		}
		if (this.embed) {
			this.embed.pressed(evt);
			if (target.closest(".opc-toc-head") && !target.closest("a, button")) return this.embed.grab(evt);
		}
		if (evt.pointerType === "pen") this.penLast = Date.now();
		// A palm resting while the pen works (pressed, or just lifted between two moves): ignored.
		// Its touch was the first one, so it counted as a new gesture and took the pen's press: the
		// palm then moved the view instead of the card the pen was moving.
		// A pen press silent for seconds lost its release: fingers work again.
		if (evt.pointerType === "touch" && !this.fingers.has(evt.pointerId) && this.palmTouch(evt)) {
			evt.preventDefault();
			return;
		}
		// A primary press starts a new gesture: a pointer whose release never came (a pen or finger
		// lifted over another pane, or outside the view) would make this one a pinch, which moves
		// the view instead of the card and stops the lasso's picks from moving.
		if (evt.isPrimary) {
			this.pointers.clear();
			this.pinch = null;
			if (this.press && this.press.id !== evt.pointerId) {
				if (this.drag) this.cancelDrag();
				this.press = null;
				this.el.removeClass("is-panning");
			}
		}
		this.pointers.set(evt.pointerId, { x: evt.clientX, y: evt.clientY });
		if (this.pointers.size === 2) {
			const [a, b] = [...this.pointers.values()];
			logTrace("grid: PINCH (two presses)", [...this.pointers.keys()].map((id) => `#${id}`).join(" "));
			this.dropStroke();
			this.startPinch(a!, b!);
			return;
		}
		if (this.pointers.size > 2 || (evt.pointerType === "mouse" && evt.button !== 0)) return;
		if (this.dividing && !onHandle(target) && this.sheet.contains(target) && this.editable() && !this.locked()) {
			evt.preventDefault();
			try {
				this.el.setPointerCapture(evt.pointerId);
			} catch {
				// Gone already: the moves over the grid are enough.
			}
			this.press = null;
			this.stroke = { id: evt.pointerId, x: evt.clientX, y: evt.clientY, to: { x: evt.clientX, y: evt.clientY }, cell: target.closest<HTMLElement>(".opc-toc-cell")?.dataset.id ?? null, frame: Number(target.closest<HTMLElement>(".opc-toc-sheet")?.querySelector<HTMLElement>(".opc-toc-grid")?.dataset.frame ?? 0) };
			return;
		}
		// A child frame of the all-frames cascade: a drag moves the view, a tap makes it the current frame.
		const branchPanel = target.closest<HTMLElement>(".opc-toc-branch-panel");
		if (branchPanel) {
			this.clearLongPress();
			const tapped = target.closest<HTMLElement>(".opc-toc-cell.has-children")?.dataset.id;
			this.press = { id: evt.pointerId, x: evt.clientX, y: evt.clientY, moved: false, target: null, card: null, grip: null, branch: tapped ?? branchPanel.dataset.parent ?? "" };
			return;
		}
		// A frame of the cascade before the current one: a drag moves the view, a tap goes there.
		const trailPanel = target.closest<HTMLElement>(".opc-toc-trail-panel");
		if (trailPanel) {
			this.clearLongPress();
			const trailCell = target.closest<HTMLElement>(".opc-toc-cell")?.dataset.id ?? null;
			this.press = { id: evt.pointerId, x: evt.clientX, y: evt.clientY, moved: false, target: null, card: null, grip: null, trail: Number(trailPanel.dataset.index), trailCell };
			return;
		}
		const free = this.el.hasClass("is-free");
		const gripEl = target.closest<HTMLElement>(".opc-toc-grip");
		const gripSub = gripEl?.dataset.sub ?? null;
		const gripBlock = gripEl?.dataset.block ?? null;
		const grip = gripSub ?? gripBlock;
		const cell = gripEl ? null : (target.closest<HTMLElement>(".opc-toc-cell")?.dataset.id ?? null);
		// The outline of a sub-group, or of a group, around the cells.
		const sub = gripSub ?? (!cell && !gripEl ? (target.closest<HTMLElement>(".opc-toc-split.is-subgroup")?.dataset.sub ?? null) : null);
		const group = gripBlock ?? (!cell && !sub ? (target.closest<HTMLElement>(".opc-toc-block.is-group")?.dataset.block ?? null) : null);
		let moving: TocMoving | null = null;
		if (free && sub) moving = { kind: "sub", sub };
		else if (free && group) moving = { kind: "block", block: group };
		else if (free && cell) moving = { kind: "card", card: cell };
		// Under a tool's overlay the arrow into a cell and the box's back button take taps here.
		const open = overlay ? (target.closest<HTMLElement>(".opc-toc-open")?.dataset.id ?? null) : null;
		const up = overlay && !!target.closest(".opc-toc-back");
		// A named group's name or name icon: a tap edits it, a long press takes it out (a drag moves the group).
		const name = cell || gripEl ? null : (target.closest<HTMLElement>(".opc-toc-name, .opc-toc-name-icon")?.dataset.group ?? null);
		// The lasso is on: a drag draws it, a tap picks a cell (or clears the picks).
		// A press on a picked cell: a drag moves all the picked cells (where the arrangement can move).
		// (A grid that arranges itself moves nothing: there the picked cells can only go out to another map.)
		const many = this.selecting && (free || !!cardCarryHost.begin) && !!cell && this.picked.has(cell) ? [...this.picked].filter((id) => !isSep(id)) : undefined;
		const lasso = this.selecting && !many && !open && !up;
		if (lasso && this.embed) return this.embed.lasso(evt);
		if (lasso) moving = null;
		if (many) moving = { kind: "card", card: cell! };
		const title = this.kind === "zoom" && !lasso && !!target.closest(".opc-toc-head") && !target.closest("a, button");
		this.press = { id: evt.pointerId, type: evt.pointerType, x: evt.clientX, y: evt.clientY, moved: false, target: moving, card: open || up ? null : cell, grip, open, up, title, name: lasso ? null : name, lasso, ...(many ? { many } : {}) };
		this.clearLongPress();
		// A long press on a card: its menu (cut, copy, paste, look, delete), with the cells picked.
		if (cell && !isSep(cell) && !open && !up && this.editable() && evt.pointerType !== "mouse") {
			const pressed = this.press;
			this.longPress = this.el.win.setTimeout(() => {
				this.longPress = 0;
				if (this.press !== pressed || pressed.moved) return;
				pressed.held = { menu: this.cardMenu(cell, pressed.x, pressed.y) };
			}, LONG_PRESS_MS);
		}
		if (name && free && target.closest(".opc-toc-name")) {
			const pressed = this.press;
			this.longPress = this.el.win.setTimeout(() => {
				this.longPress = 0;
				if (this.press !== pressed || pressed.moved) return;
				this.press = null;
				this.takeOutName(name);
			}, LONG_PRESS_MS);
		}
	};

	private onMove = (evt: PointerEvent) => {
		if (evt.pointerType === "pen") this.penLast = Date.now();
		const prev = this.pointers.get(evt.pointerId);
		if (!prev) return;
		const now = { x: evt.clientX, y: evt.clientY };
		this.pointers.set(evt.pointerId, now);
		if (this.pinch && this.pointers.size >= 2) {
			evt.preventDefault();
			const [a, b] = [...this.pointers.values()];
			this.pinchTo(a!, b!);
			return;
		}
		// The other finger of a pinch is still down: no pan from this one.
		if (this.fingers.size >= 2) return;
		if (this.stroke?.id === evt.pointerId) return this.moveStroke(evt);
		const press = this.press;
		if (!press || press.id !== evt.pointerId) return;
		if (!press.moved && Math.hypot(now.x - press.x, now.y - press.y) < (press.held ? HELD_MOVE : DRAG_START)) return;
		evt.preventDefault();
		if (!press.moved) {
			press.moved = true;
			this.clearLongPress();
			if (press.held && press.card) {
				press.held.menu?.hide();
				press.lasso = false;
				const picked = [...this.picked].filter((id) => !isSep(id));
				if (this.picked.has(press.card)) press.many = picked;
				if (this.el.hasClass("is-free") || cardCarryHost.begin) press.target = { kind: "card", card: press.card };
			}
			try {
				this.el.setPointerCapture(evt.pointerId);
			} catch {
				// Synthetic pointers can't be captured; moves still arrive over the view.
			}
			if (press.lasso) this.startLasso(press.x, press.y);
			else if (press.target) this.startDrag(press.target, press.x, press.y, press.many);
			else {
				this.el.addClass("is-panning");
				logTrace("grid: PAN", `${evt.pointerType} #${evt.pointerId}`, `fingers ${this.fingers.size}`, `presses ${this.pointers.size}`);
			}
		}
		if (press.lasso) return this.moveLasso(now.x, now.y);
		if (this.drag) return this.moveDrag(now.x, now.y);
		const k = navSpeed.k;
		if (this.embed) return this.embed.pan((now.x - prev.x) * k, (now.y - prev.y) * k);
		this.view = { ...this.view, x: this.view.x + (now.x - prev.x) * k, y: this.view.y + (now.y - prev.y) * k };
		this.applyView();
	};

	private onUp = (evt: PointerEvent) => {
		this.pointers.delete(evt.pointerId);
		if (this.pointers.size < 2) this.pinch = null;
		this.clearLongPress();
		if (this.stroke?.id === evt.pointerId) return this.endStroke(evt);
		const press = this.press;
		if (!press || press.id !== evt.pointerId) return;
		this.press = null;
		this.el.removeClass("is-panning");
		if (this.drag) return this.endDrag();
		if (press.lasso && press.moved) return this.endLasso();
		if (press.moved || press.held) return;
		if (press.trail !== undefined) return this.tapTrail(press.trail, press.trailCell);
		if (press.branch) {
			// Dimming: the first tap puts a frame in focus (the others stay, dimmed); a tap on the
			// frame in focus goes down into it to edit it.
			if (this.options().branchDim !== false && this.branchFocus !== press.branch) {
				this.branchFocus = press.branch;
				this.render(true);
				return this.centerFocus();
			}
			return this.goDeep(press.branch);
		}
		if (press.open) return this.openCell(press.open, this.cardEl(press.open) ?? this.sheet);
		if (press.up) return this.back();
		if (press.lasso) return this.pick(press.card);
		if (press.card && isSep(press.card)) return this.editable() && this.el.hasClass("is-free") ? this.sepMenu(press.card, evt) : undefined;
		if (press.grip) return this.groupMenu(press.grip, evt);
		if (press.name) return this.editName(press.name);
		if (press.title && this.level.parent) return this.zgTapUp();
		if (!press.card) {
			if (this.embed?.tap) return this.embed.tap("", false);
			if (this.kind === "zoom" && !this.tool && this.zgOpts().tapIn && this.zgOpts().reveal !== "icon") this.zgTapAround(evt.clientX, evt.clientY);
			return;
		}
		const now = Date.now();
		const twice = this.lastTap.id === press.card && now - this.lastTap.at < DOUBLE_TAP_MS;
		this.lastTap = { id: press.card, at: now };
		this.el.win.clearTimeout(this.zgTapTimer);
		if (twice) {
			this.lastTap = { id: "", at: 0 };
			if (this.embed?.tap) return this.embed.tap(press.card, true);
			this.edit(press.card);
			return;
		}
		if (this.embed?.tap) {
			const id = press.card;
			this.zgTapTimer = this.el.win.setTimeout(() => {
				if (this.el.isConnected && !this.press && !this.drag) this.embed?.tap?.(id, false);
			}, TAP_IN_MS);
			return;
		}
		// Zoom grid, a tap shows the sub-grid (session 12): once no second tap (editing) follows.
		const zg = this.kind === "zoom" ? this.zgOpts() : null;
		const tapped = press.card;
		if (zg?.reveal === "icon" && zg.tap && this.zgParents().includes(tapped)) this.zgTapTimer = this.el.win.setTimeout(() => this.zgToggle(tapped), DOUBLE_TAP_MS);
		else if (zg?.tapIn && zg.reveal !== "icon" && !this.tool && !this.selecting && this.zgParents().includes(tapped))
			this.zgTapTimer = this.el.win.setTimeout(() => {
				if (this.el.isConnected && !this.press && !this.pinch && !this.drag) this.zgTapIn(tapped);
			}, TAP_IN_MS);
	};

	private onCancel = (evt: PointerEvent) => {
		if (this.stroke?.id === evt.pointerId) this.dropStroke();
		this.clearLongPress();
		this.pointers.delete(evt.pointerId);
		if (this.pointers.size < 2) this.pinch = null;
		if (this.press?.id === evt.pointerId) this.press = null;
		this.cancelDrag();
		this.dropLasso();
		this.el.removeClass("is-panning");
	};

	private onWheel = (evt: WheelEvent) => {
		if (this.embed) return;
		this.zgWheelAt = performance.now();
		evt.preventDefault();
		evt.stopPropagation();
		if (evt.ctrlKey || evt.metaKey) return this.zoomBy(Math.exp(-evt.deltaY / 300), { x: evt.clientX, y: evt.clientY });
		this.view = { ...this.view, x: this.view.x - (evt.shiftKey ? evt.deltaY : evt.deltaX), y: this.view.y - (evt.shiftKey ? 0 : evt.deltaY) };
		this.applyView();
	};

	/** Links in cells open; everything else is handled by the pointer events. */
	private onClick = (evt: MouseEvent) => {
		const target = evt.target as HTMLElement;
		if (target.closest(".opc-toc-controls, .opc-toc-back, .opc-toc-open, textarea")) return;
		const link = target.closest<HTMLAnchorElement>("a");
		if (!link || !target.closest(".opc-toc-sheet")) return;
		evt.preventDefault();
		evt.stopPropagation();
		const href = link.dataset.href ?? link.getAttribute("href") ?? "";
		if (link.hasClass("internal-link")) void this.app.workspace.openLinkText(href, this.canvas.view.file?.path ?? "", Keymap.isModEvent(evt));
		else if (/^[a-z][a-z0-9+.-]*:/i.test(href)) window.open(href, "_blank");
	};

	// ---------- free arrangement ----------

	private elementOf(moving: TocMoving): HTMLElement | null {
		if (moving.kind === "card") return this.sheet.querySelector<HTMLElement>(`.opc-toc-cell[data-id="${CSS.escape(moving.card)}"]`);
		if (moving.kind === "sub") return this.sheet.querySelector<HTMLElement>(`.opc-toc-split[data-sub="${CSS.escape(moving.sub)}"]`);
		return this.sheet.querySelector<HTMLElement>(`.opc-toc-block[data-block="${CSS.escape(moving.block)}"]`);
	}

	/** The block a moved cell or sub-group comes from. */
	private sourceBlock(moving: TocMoving): TocBlock | null {
		if (moving.kind === "block") return this.arrangement.rows.flat().find((b) => b.id === moving.block) ?? null;
		if (moving.kind === "sub") return findSub(this.arrangement, moving.sub)?.block ?? null;
		return this.blockOfCard(moving.card);
	}

	private blockOfCard(id: string): TocBlock | null {
		return this.arrangement.rows.flat().find((b) => cardsOf(b.tree).includes(id)) ?? null;
	}

	private startDrag(moving: TocMoving, x: number, y: number, many?: string[]): void {
		const source = this.elementOf(moving);
		if (!source) return;
		const root = this.el.getBoundingClientRect();
		// A small token above the finger stands for what moves, so the cards under it stay in
		// sight (a whole card's copy hid where it would land, 5 Dec).
		const ghost = this.el.createDiv({ cls: "opc-toc-ghost is-compact" });
		const cells = many ?? this.movedCells(moving);
		setIcon(ghost.createSpan({ cls: "opc-toc-ghost-icon" }), cells.length > 1 || moving.kind !== "card" ? "layers" : "square");
		const first = cells[0] ? this.canvas.nodes.get(cells[0]) : undefined;
		const name = first ? plainTitle(nodeText(first.getData())) : "";
		ghost.createSpan({ cls: "opc-toc-ghost-label", text: name.length > 28 ? `${name.slice(0, 27)}…` : name || "…" });
		source.addClass("is-dragged");
		this.drag = { moving, ghost, dx: 0, dy: 0, drop: null, ...(many ? { many } : {}), ...(this.el.hasClass("is-free") ? {} : { out: true }) };
		this.el.addClass("is-dragging-cell");
		if (many && many.length > 1) {
			// The picked cells go together: a badge says how many.
			ghost.createDiv({ cls: "opc-toc-ghost-count", text: String(many.length) });
			for (const id of many) this.sheet.querySelector(`.opc-toc-cell[data-id="${CSS.escape(id)}"]`)?.addClass("is-dragged");
		}
		this.positionGhost(x - root.left, y - root.top);
		const { drag, press } = this;
		if (press)
			cardCarryHost.begin?.(
				{ canvas: this.canvas, ids: this.draggedCells(drag) },
				{
					el: this.el,
					pointerId: press.id,
					away: () => {
						this.guide.hide();
						this.dropIcons.hide();
						drag.other?.hideGuide();
					},
				},
			);
	}

	private positionGhost(x: number, y: number): void {
		const d = this.drag;
		if (!d) return;
		d.ghost.setCssProps({ "--opc-ghost-x": `${Math.round(x - d.dx)}px`, "--opc-ghost-y": `${Math.round(y - d.dy)}px` });
	}

	private moveDrag(x: number, y: number): void {
		const d = this.drag;
		if (!d) return;
		const root = this.el.getBoundingClientRect();
		this.positionGhost(x - root.left, y - root.top);
		if (d.out) return;
		// Over another pane of the same note: that pane says where the cells would land.
		const other = this.paneAt?.(x, y, this) ?? null;
		if (d.other && d.other !== other) d.other.hideGuide();
		d.other = other;
		d.cross = null;
		this.el.toggleClass("is-over-other", !!other);
		if (other) {
			this.guide.hide();
			d.cross = other.crossSpot(x, y, this.draggedCells(d), this.level.page, this.draggedGroup(d));
			return;
		}
		this.dropIcons.hide();
		if (d.many) return this.moveMany(d, x, y);
		// Over the middle of a card two icons show: the left half takes what moves into that
		// card's frame, the right half groups a single card with it. A group or sub-group only
		// goes into the frame (the whole middle).
		const over = this.overCard(x, y, d.moving);
		d.into = over.into;
		if (d.into) {
			d.drop = null;
			d.name = null;
			return this.showIntoGuide(d.into);
		}
		d.name = d.moving.kind === "card" ? this.nameAt(x, y, d.moving.card) : null;
		d.drop = d.name ? null : this.dropAt(x, y, d.moving, over.group);
		if (d.name) this.showNameGuide(d.name);
		else this.showGuide(d.drop);
	}

	/**
	 * Moving the picked cells: the middle of another card takes them into its frame (as its
	 * children); its edges, a group's free space or a slot of the grid place them there, one
	 * below the other.
	 */
	private moveMany(d: Drag, x: number, y: number): void {
		const many = new Set(d.many ?? []);
		d.into = null;
		d.drop = null;
		const hit = this.el.doc.elementFromPoint(x, y);
		const cell = hit && this.sheet.contains(hit) ? hit.closest<HTMLElement>(".opc-toc-cell") : null;
		const id = cell?.dataset.id;
		if (cell && id && many.has(id)) return void this.guide.hide();
		if (cell && id && !isSep(id)) {
			const r = cell.getBoundingClientRect();
			const fx = (x - r.left) / Math.max(1, r.width);
			const fy = (y - r.top) / Math.max(1, r.height);
			const inner = (1 - SUB_ZONE) / 2;
			if (fx > inner && fx < 1 - inner && fy > inner && fy < 1 - inner) {
				d.into = id;
				this.showDropIcons(cell, "into", false);
				return this.showIntoGuide(id);
			}
		}
		const drop = this.dropAt(x, y, d.moving);
		// Never next to one of the cells being moved, never a group made of them.
		d.drop = drop && (drop.kind === "cell" || drop.kind === "sub") && many.has(drop.card) ? null : drop?.kind === "sub" ? { kind: "cell", card: drop.card, side: drop.side } : drop;
		this.showGuide(d.drop);
	}

	/**
	 * The signs over a card something is held over (shown here): into its frame, or a group with it (a
	 * single card only). Normally the left and right half of its middle; when cards may share a cell,
	 * only the signs themselves, at the cell's right: anywhere else on it no group is made.
	 */
	private overCard(x: number, y: number, moving: TocMoving, shape = this.el.hasClass("is-free")): { into: string | null; group: boolean } {
		const none = { into: null, group: false };
		const card = moving.kind === "card";
		if (card && isSep(moving.card)) return none;
		const loose = this.loose() && card && shape;
		const id = this.intoAt(x, y, moving, loose ? 1 : SUB_ZONE);
		const cell = id ? this.sheet.querySelector<HTMLElement>(`.opc-toc-cell[data-id="${CSS.escape(id)}"]`) : null;
		if (!id || !cell) return none;
		const both = card && shape;
		if (!loose) {
			const r = cell.getBoundingClientRect();
			const into = !both || x < r.left + r.width / 2;
			this.showDropIcons(cell, into ? "into" : "group", both);
			return { into: into ? id : null, group: !into };
		}
		const s = this.signsOf(cell);
		const on = Math.abs(y - s.y) > s.r ? null : Math.abs(x - s.into) <= s.r ? "into" : Math.abs(x - s.group) <= s.r ? "group" : null;
		this.showDropIcons(cell, on, true, s);
		return { into: on === "into" ? id : null, group: on === "group" };
	}

	/** Where a cell's two signs are (screen px): at its right, clear of the edge that places beside it. */
	private signsOf(cell: HTMLElement): { into: number; group: number; y: number; r: number } {
		const c = cell.getBoundingClientRect();
		const r = Math.max(9, Math.min(22, c.height * 0.32, c.width * 0.13));
		const group = c.right - c.width * 0.12 - r;
		return { group, into: group - 2 * r - 5, y: c.top + c.height / 2, r };
	}

	/** Cards dropped on a card share its cell; only the sign makes a group (an option of the grid). */
	private loose(): boolean {
		return this.kind === "zoom" && this.zgOpts().loose;
	}

	/** The cards go into the frame of card `into` (they become its children, with their branches). */
	private cardsInto(ids: string[], into: string): void {
		const target = this.canvas.nodes.get(into);
		const parent = this.level.parent ? (this.canvas.nodes.get(this.level.parent) ?? null) : null;
		if (target && !pasteClip(this.ctx, this.canvas, { canvas: this.canvas, ids, cut: true }, target, true, parent).length) new Notice(this.ctx.t("presentation.toc.lasso.cannotPaste"));
		this.picked.clear();
		this.render(true);
	}

	/** The card whose middle (x, y) is over, when it is not part of what moves: what moves can go into its frame. */
	private intoAt(x: number, y: number, moving: TocMoving, zone: number): string | null {
		const tree = moving.kind === "card" ? moving.card : moving.kind === "sub" ? findSub(this.arrangement, moving.sub)?.split : this.arrangement.rows.flat().find((b) => b.id === moving.block)?.tree;
		const moved = new Set(tree ? cardsOf(tree) : []);
		const hit = this.el.doc.elementFromPoint(x, y);
		const cell = hit && this.sheet.contains(hit) ? hit.closest<HTMLElement>(".opc-toc-cell") : null;
		const id = cell?.dataset.id;
		if (!cell || !id || isSep(id) || moved.has(id) || cell.hasClass("is-dragged")) return null;
		const node = this.canvas.nodes.get(id);
		if (!node || nodeType(node) === "group") return null;
		const r = cell.getBoundingClientRect();
		const fx = (x - r.left) / Math.max(1, r.width);
		const fy = (y - r.top) / Math.max(1, r.height);
		const inner = (1 - zone) / 2;
		return fx > inner && fx < 1 - inner && fy > inner && fy < 1 - inner ? id : null;
	}

	/**
	 * A group or sub-group dropped into a card: its cards become that card's children (with their
	 * branches) and keep their arrangement there, as one group with its sub-groups, outlines and
	 * names. One undo step.
	 */
	private groupInto(moving: TocMoving, into: string): void {
		const target = this.canvas.nodes.get(into);
		const p = this.groupPayload(moving);
		if (!target || !p) return;
		const parent = this.level.parent ? (this.canvas.nodes.get(this.level.parent) ?? null) : null;
		const stamp = Date.now().toString(36);
		const placed = pasteClip(this.ctx, this.canvas, { canvas: this.canvas, ids: p.cells, cut: true }, target, true, parent, () => {
			const block = this.groupBlock(p, stamp);
			if (!block) return;
			const key = tocKey({ page: this.level.page, parent: target.id });
			const root = this.ctx.data.root(this.canvas);
			const all = { ...(root.get().tocLayouts ?? {}) };
			const before = all[key];
			const arr: TocArrangement = before ? { ...before, rows: [...withoutCells(before, new Set(p.cells)).rows, [block]] } : { rows: [[block]] };
			all[key] = arr;
			root.set({ tocLayouts: all });
			if (namedGroups(arr).size) syncBoard(this.canvas, arr, before);
		});
		if (!placed.length) new Notice(this.ctx.t("presentation.toc.lasso.cannotPaste"));
		this.render(true);
	}

	/**
	 * A group or sub-group goes up one level: its cards leave the card above and go next to it
	 * (with their branches), and the group keeps its shape, outlines and names in the grid above,
	 * at its end. One undo step.
	 */
	private groupUp(moving: TocMoving): void {
		const above = this.level.parent ? this.canvas.nodes.get(this.level.parent) : undefined;
		const p = this.groupPayload(moving);
		if (!above || !p) return;
		const edges = [...this.canvas.edges.values()].map((e) => ({ from: e.from.node.id, to: e.to.node.id }));
		const upId = parentOf(edges, above.id);
		const up = upId ? (this.canvas.nodes.get(upId) ?? null) : null;
		const stamp = Date.now().toString(36);
		const placed = pasteClip(this.ctx, this.canvas, { canvas: this.canvas, ids: p.cells, cut: true }, above, false, up, () => {
			const block = this.groupBlock(p, stamp);
			if (!block) return;
			const key = tocKey({ page: this.level.page, parent: up?.id ?? "" });
			const root = this.ctx.data.root(this.canvas);
			const all = { ...(root.get().tocLayouts ?? {}) };
			const before = all[key];
			const arr: TocArrangement = before ? { ...before, rows: [...withoutCells(before, new Set(p.cells)).rows, [block]] } : { rows: [[block]] };
			all[key] = arr;
			root.set({ tocLayouts: all });
			if (namedGroups(arr).size) syncBoard(this.canvas, arr, before);
		});
		if (!placed.length) new Notice(this.ctx.t("presentation.toc.lasso.cannotMove"));
		this.render(true);
	}

	/** What a group or sub-group of this grid carries when it moves: cells, shape, outline, names. */
	private groupPayload(moving: TocMoving): GroupPayload | null {
		const source = moving.kind === "block" ? this.arrangement.rows.flat().find((b) => b.id === moving.block) : moving.kind === "sub" ? findSub(this.arrangement, moving.sub)?.split : undefined;
		if (!source || !this.editable()) return null;
		const tree: TocTree = "tree" in source ? source.tree : { dir: source.dir, items: source.items };
		const style: TocGroupStyle = "tree" in source ? styleOf(source) : styleOf(source.group ?? {});
		const cells = cardsOf(tree).filter((id) => !isSep(id) && this.canvas.nodes.has(id));
		if (!cells.length) return null;
		// The names go with the group: read now, the old boxes go away when the cards leave.
		const labels = new Map<string, string>();
		const boxes = [style.card, ...subGroupsOf(tree).map((g) => g.group?.card)];
		for (const card of boxes) {
			const box = nameBox(this.canvas, card);
			if (box) labels.set(box.id, nameOf(box));
		}
		return { cells, tree, style, labels };
	}

	/** The group as a block of a grid, with new name boxes (inside the paste's undo step). */
	private groupBlock(p: GroupPayload, stamp: string): TocBlock | null {
		const labelOf = (card: string | undefined) => (card ? (p.labels.get(card) ?? null) : null);
		let n = 0;
		const named = (style: TocGroupStyle, inner: TocTree): TocGroupStyle => {
			const label = labelOf(style.card);
			const { card: _old, ...rest } = style;
			if (label === null || !namedGroupsHost.enabled) return rest;
			const box = createNameBox(this.canvas, cardsOf(inner).map((c) => this.canvas.nodes.get(c)).filter((c): c is CanvasNodeLike => !!c), label);
			return box ? { ...rest, card: box.id } : rest;
		};
		const copy = (t: TocTree): TocTree | null => {
			if (typeof t === "string") return p.cells.includes(t) ? t : null;
			const items = t.items.map(copy).filter((i): i is TocTree => i !== null);
			if (!items.length) return null;
			const out: TocSplit = { dir: t.dir, items };
			if (t.group) out.group = { ...named(t.group, out), id: `g-${stamp}-${n++}` };
			return out;
		};
		const inner = copy(p.tree);
		if (!inner) return null;
		return { id: `b-${stamp}`, tree: inner, ...named(p.style, inner) };
	}

	/** The outline around a card the picked cells go into. */
	/** The two drop icons over the middle of `cell` (only "into" when `both` is off), `on` lit. */
	private showDropIcons(cell: HTMLElement, on: "into" | "group" | null, both: boolean, at?: { into: number; group: number; y: number; r: number }): void {
		const r = cell.getBoundingClientRect();
		const root = this.el.getBoundingClientRect();
		const icons = this.dropIcons;
		icons.toggleClass("is-single", !both);
		icons.dataset.on = on ?? "";
		icons.show();
		icons.setCssProps({ "--opc-drop-size": at ? `${2 * at.r}px` : "", "--opc-drop-gap": at ? "5px" : "", "--opc-drop-x": `${Math.round((at ? (at.into + at.group) / 2 : r.left + r.width / 2) - root.left)}px`, "--opc-drop-y": `${Math.round(r.top + r.height / 2 - root.top)}px` });
	}

	private showIntoGuide(id: string): void {
		const r = this.sheet.querySelector<HTMLElement>(`.opc-toc-cell[data-id="${CSS.escape(id)}"]`)?.getBoundingClientRect();
		if (!r) return void this.guide.hide();
		const root = this.el.getBoundingClientRect();
		const g = this.guide;
		g.toggleClass("is-sub", true);
		g.toggleClass("is-join", true);
		g.dataset.what = "inside";
		this.guideLabel.setText(this.ctx.t("presentation.toc.drop.inside"));
		g.show();
		g.setCssProps({ "--opc-guide-x": `${Math.round(r.left - 4 - root.left)}px`, "--opc-guide-y": `${Math.round(r.top - 4 - root.top)}px`, "--opc-guide-w": `${Math.round(r.width + 8)}px`, "--opc-guide-h": `${Math.round(r.height + 8)}px` });
	}

	/** A cell held over a group's name or name icon (not its own group's): that group's id. */
	private nameAt(x: number, y: number, card: string): string | null {
		if (!namedGroupsHost.enabled) return null;
		const hit = this.el.doc.elementFromPoint(x, y)?.closest<HTMLElement>(".opc-toc-name, .opc-toc-name-icon");
		const id = hit?.dataset.group;
		if (!id) return null;
		const node = this.canvas.nodes.get(card);
		return node && nodeType(node) === "text" ? id : null;
	}

	/** The guide around a name a cell is held over: "Drop as the name". */
	private showNameGuide(group: string): void {
		const el = this.sheet.querySelector<HTMLElement>(`.opc-toc-name[data-group="${CSS.escape(group)}"], .opc-toc-name-icon[data-group="${CSS.escape(group)}"]`);
		const r = el?.getBoundingClientRect();
		if (!r) return void this.guide.hide();
		const root = this.el.getBoundingClientRect();
		const T = 4;
		this.guide.toggleClass("is-sub", true);
		this.guide.toggleClass("is-join", true);
		this.guide.dataset.what = "name";
		this.guideLabel.setText(this.ctx.t("namedGroups.dropName"));
		this.guide.show();
		this.guide.setCssProps({ "--opc-guide-x": `${Math.round(r.left - T - root.left)}px`, "--opc-guide-y": `${Math.round(r.top - T - root.top)}px`, "--opc-guide-w": `${Math.round(r.width + 2 * T)}px`, "--opc-guide-h": `${Math.round(r.height + 2 * T)}px` });
	}

	/**
	 * Where a drag released at (x, y) lands. On a cell: beside it (joining its group), or, for a
	 * cell of the grid of its own, stacked beside it (edges) or into a new group with it (middle).
	 * In a group's or sub-group's free space (between a cell and the border): beside the nearest
	 * cell or sub-group in there, at every level. Elsewhere: a cell of the grid of its own. Over the
	 * moved item itself: nowhere (a tap or a short slip leaves everything where it was).
	 */
	private dropAt(x: number, y: number, moving: TocMoving, sign = false): TocDrop | null {
		const movedTree = moving.kind === "card" ? moving.card : moving.kind === "sub" ? findSub(this.arrangement, moving.sub)?.split : this.arrangement.rows.flat().find((b) => b.id === moving.block)?.tree;
		const moved = new Set(movedTree ? cardsOf(movedTree) : []);
		const hit = this.el.doc.elementFromPoint(x, y);
		if (hit?.closest(".opc-toc-newframe")) return this.slotAt(x, y);
		if (!hit || !this.sheet.contains(hit)) return this.blockEdgeAt(x, y, moving) ?? this.slotAt(x, y);
		const own = this.elementOf(moving);
		if (own && (own === hit || own.contains(hit))) return null;
		// (The edge of a group can lie over the last line of the card above it: that card, not the group.)
		const cell = hit.closest<HTMLElement>(".opc-toc-cell") ?? this.el.doc.elementsFromPoint(x, y).find((e): e is HTMLElement => e.instanceOf(HTMLElement) && e.hasClass("opc-toc-cell") && this.sheet.contains(e)) ?? null;
		const id = cell?.dataset.id;
		if (cell && id) {
			if (moved.has(id)) return null;
			const r = cell.getBoundingClientRect();
			const fx = (x - r.left) / Math.max(1, r.width);
			const fy = (y - r.top) / Math.max(1, r.height);
			const inner = (1 - SUB_ZONE) / 2;
			const inMiddle = fx > inner && fx < 1 - inner && fy > inner && fy < 1 - inner;
			const loose = this.loose();
			// On a card (not at an edge of it): below it, never beside it (29 Dec).
			const side = sign || inMiddle ? "bottom" : nearestSide(fx, fy);
			const block = this.blockOfCard(id);
			// A separator never makes a group: it stands beside or below what it is dropped on.
			if (isSep(id) || (moving.kind === "card" && isSep(moving.card))) return { kind: "cell", card: id, side, ...(block && !isGroup(block) ? { stack: true } : {}) };
			const shares = !!block && sharesCell(block, id);
			if (loose && moving.kind !== "block") {
				// The sign: a group. Elsewhere on the card: in its cell with it, no group. Its edges: a place of its own.
				if (sign) return !block || (typeof block.tree === "string" && !isGroup(block)) ? { kind: "cell", card: id, side } : { kind: "sub", card: id, side };
				if (shares) return { kind: "cell", card: id, side };
				if (inMiddle) return !block || (typeof block.tree === "string" && !isGroup(block)) ? { kind: "cell", card: id, side, plain: true } : { kind: "sub", card: id, side, plain: true };
			}
			const middle = !loose && inMiddle;
			// Cards that only share a cell: a group is made of the two, not of all in the cell.
			if (middle && shares && moving.kind !== "block") return { kind: "sub", card: id, side };
			if (block && !isGroup(block)) {
				// A cell of its own (or of a stack): only a drop on its middle makes a group; near
				// its edges the moved cell is placed beside or below it, without an outline.
				if (middle && block.stack && moving.kind !== "block") return { kind: "sub", card: id, side };
				return middle ? { kind: "cell", card: id, side } : { kind: "cell", card: id, side, stack: true };
			}
			// The middle of a cell of the same group: the two make a sub-group there.
			if (middle && moving.kind !== "block" && block && (block === this.sourceBlock(moving) || (sign && moving.kind === "card" && moving.card === DROP_ID))) return { kind: "sub", card: id, side };
			return { kind: "cell", card: id, side };
		}
		// The free space inside a group or sub-group: next to the nearest thing in there.
		const container = hit.closest<HTMLElement>(".opc-toc-split, .opc-toc-block.is-group, .opc-toc-block");
		if (container && this.sheet.contains(container)) {
			const near = this.nearestIn(container, x, y, moved);
			if (near) return near;
		}
		return this.blockEdgeAt(x, y, moving) ?? this.slotAt(x, y);
	}

	/**
	 * Just above or below a group (or a stack) of the grid, outside its outline: the same cell of
	 * the grid, above or below it, without joining it.
	 */
	private blockEdgeAt(x: number, y: number, moving: TocMoving): TocDrop | null {
		const reach = 48 * this.view.zoom;
		for (const el of Array.from(this.sheet.querySelectorAll<HTMLElement>(".opc-toc-row > .opc-toc-block"))) {
			const id = el.dataset.block;
			if (!id || (moving.kind === "block" && moving.block === id)) continue;
			const block = this.arrangement.rows.flat().find((b) => b.id === id);
			if (!block || !(isGroup(block) || block.stack)) continue;
			const r = el.getBoundingClientRect();
			if (x < r.left || x > r.right) continue;
			if (y > r.bottom && y <= r.bottom + reach) return { kind: "block", block: id, side: "bottom" };
			if (y < r.top && y >= r.top - reach) return { kind: "block", block: id, side: "top" };
		}
		return null;
	}

	/** Beside the item (cell or sub-group) of `container` nearest to (x, y), looking into plain rows and columns. */
	private nearestIn(container: HTMLElement, x: number, y: number, moved: ReadonlySet<string>): TocDrop | null {
		const distance = (r: DOMRect) => Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
		let el: HTMLElement | null = container;
		for (let depth = 0; el && depth < 16; depth++) {
			const items: HTMLElement[] = Array.from(el.children).filter((c): c is HTMLElement => c instanceof HTMLElement && (c.hasClass("opc-toc-cell") || c.hasClass("opc-toc-split")) && !c.hasClass("is-dragged"));
			let best: { item: HTMLElement; d: number } | null = null;
			for (const candidate of items) {
				const d = distance(candidate.getBoundingClientRect());
				if (!best || d < best.d) best = { item: candidate, d };
			}
			if (!best) return null;
			const item: HTMLElement = best.item;
			const r = item.getBoundingClientRect();
			const side = nearestSide((x - r.left) / Math.max(1, r.width), (y - r.top) / Math.max(1, r.height));
			if (item.hasClass("opc-toc-cell")) {
				const id = item.dataset.id;
				if (!id || moved.has(id)) return null;
				const block = this.blockOfCard(id);
				return { kind: "cell", card: id, side, ...(block && !isGroup(block) ? { stack: true } : {}) };
			}
			if (item.hasClass("is-subgroup") && item.dataset.sub && best.d > 0) return { kind: "beside", sub: item.dataset.sub, side };
			// A plain row or column, or the point is inside a sub-group: look at what it holds.
			el = item;
		}
		return null;
	}

	/** A cell of the grid of its own: a new row, or between two cells or groups of a row. */
	private slotAt(x: number, y: number): TocDrop | null {
		const grids = Array.from(this.sheet.querySelectorAll<HTMLElement>(".opc-toc-grid"));
		if (!grids.length) return null;
		// A place for a new frame (shown while dragging).
		for (const el of Array.from(this.sheet.querySelectorAll<HTMLElement>(".opc-toc-newframe"))) {
			const r = el.getBoundingClientRect();
			if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return { kind: "slot", row: this.arrangement.rows.length, index: 0, newRow: true, frame: Number(el.dataset.newframe) || 0 };
		}
		const margin = 80 * this.view.zoom;
		const free = this.options().mode === "free";
		// The frame under the point (or nearest, within the margin).
		const near = grids
			.map((el) => ({ el, r: el.getBoundingClientRect() }))
			.filter(({ r }) => x >= r.left - margin && x <= r.right + margin && y >= r.top - margin && y <= r.bottom + margin)
			.sort((a, b) => Math.abs(a.r.left + a.r.width / 2 - x) - Math.abs(b.r.left + b.r.width / 2 - x))[0];
		if (!near) {
			// Far from every frame: nothing (new frames have their own places).
			return null;
		}
		const grid = near.el;
		const frame = Number(grid.dataset.frame) || 0;
		const rows = Array.from(grid.querySelectorAll<HTMLElement>(":scope > .opc-toc-row"));
		for (const rowEl of rows) {
			const i = Number(rowEl.dataset.row);
			const rr = rowEl.getBoundingClientRect();
			if (y < rr.top) return { kind: "slot", row: i, index: 0, newRow: true, frame };
			if (y <= rr.bottom) {
				const blocks = Array.from(rowEl.querySelectorAll<HTMLElement>(":scope > .opc-toc-block"));
				const index = blocks.filter((b) => {
					const br = b.getBoundingClientRect();
					return br.left + br.width / 2 < x;
				}).length;
				return { kind: "slot", row: i, index, newRow: false, frame };
			}
		}
		const lastRow = rows[rows.length - 1];
		return { kind: "slot", row: lastRow ? Number(lastRow.dataset.row) + 1 : this.arrangement.rows.length, index: 0, newRow: true, frame };
	}

	/** The line that shows where the dragged cell or group will land. */
	private showGuide(drop: TocDrop | null): void {
		const g = this.guide;
		if (!drop) return void g.hide();
		const root = this.el.getBoundingClientRect();
		const T = 4;
		let box: { x: number; y: number; w: number; h: number } | null = null;
		const moving = this.drag?.moving;
		let what: "sub" | "join" | "group" | "move" | "row" | "stack" | "under" | "over" | "inside" | "frame" | "share" = "move";
		g.toggleClass("is-sub", drop.kind === "sub");
		if (drop.kind === "block") {
			const r = this.sheet.querySelector<HTMLElement>(`.opc-toc-block[data-block="${CSS.escape(drop.block)}"]`)?.getBoundingClientRect();
			if (r) box = drop.side === "top" ? { x: r.left, y: r.top - 2 * T, w: r.width, h: T } : { x: r.left, y: r.bottom + T, w: r.width, h: T };
			what = drop.side === "top" ? "over" : "under";
		} else if (drop.kind === "sub") {
			const r = this.sheet.querySelector<HTMLElement>(`.opc-toc-cell[data-id="${CSS.escape(drop.card)}"]`)?.getBoundingClientRect();
			if (r) box = { x: r.left - T, y: r.top - T, w: r.width + 2 * T, h: r.height + 2 * T };
			g.toggleClass("is-join", false);
			what = drop.plain ? "share" : "sub";
		} else if (drop.kind === "cell" || drop.kind === "beside") {
			const cell =
				drop.kind === "cell" ? this.sheet.querySelector<HTMLElement>(`.opc-toc-cell[data-id="${CSS.escape(drop.card)}"]`) : this.sheet.querySelector<HTMLElement>(`.opc-toc-split[data-sub="${CSS.escape(drop.sub)}"]`);
			const r = cell?.getBoundingClientRect();
			if (r) {
				box =
					drop.side === "left"
						? { x: r.left - T, y: r.top, w: T, h: r.height }
						: drop.side === "right"
							? { x: r.right, y: r.top, w: T, h: r.height }
							: drop.side === "top"
								? { x: r.left, y: r.top - T, w: r.width, h: T }
								: { x: r.left, y: r.bottom, w: r.width, h: T };
			}
			g.toggleClass("is-join", true);
			const block = drop.kind === "cell" ? this.blockOfCard(drop.card) : (findSub(this.arrangement, drop.sub)?.block ?? null);
			what = "plain" in drop && drop.plain ? "share" : drop.kind === "cell" && drop.stack ? "stack" : moving && block === this.sourceBlock(moving) ? "move" : block && isGroup(block) ? "join" : "group";
		} else {
			g.toggleClass("is-join", false);
			const grids = Array.from(this.sheet.querySelectorAll<HTMLElement>(".opc-toc-grid"));
			const grid = grids.find((el) => Number(el.dataset.frame) === (drop.frame ?? 0));
			what = drop.newRow ? "row" : "move";
			if (!grid) {
				// A new frame: its place, lit.
				const place = this.sheet.querySelector<HTMLElement>(`.opc-toc-newframe[data-newframe="${drop.frame ?? 0}"]`)?.getBoundingClientRect();
				if (place) box = { x: place.left, y: place.top, w: place.width, h: place.height };
				what = "frame";
			} else if (drop.newRow) {
				const gr = grid.getBoundingClientRect();
				const rows = Array.from(grid.querySelectorAll<HTMLElement>(":scope > .opc-toc-row"));
				const at = (r: HTMLElement) => Number(r.dataset.row);
				const above = [...rows].reverse().find((r) => at(r) < drop.row)?.getBoundingClientRect();
				const below = rows.find((r) => at(r) >= drop.row)?.getBoundingClientRect();
				const y = above && below ? (above.bottom + below.top) / 2 : above ? above.bottom + 6 : below ? below.top - 6 : gr.top;
				box = { x: gr.left, y: y - T / 2, w: Math.max(60, gr.width), h: T };
			} else {
				const row = grid.querySelector<HTMLElement>(`:scope > .opc-toc-row[data-row="${drop.row}"]`);
				if (!row) return void g.hide();
				const rr = row.getBoundingClientRect();
				const blocks = Array.from(row.querySelectorAll<HTMLElement>(":scope > .opc-toc-block")).map((b) => b.getBoundingClientRect());
				const before = blocks[drop.index - 1];
				const after = blocks[drop.index];
				const x = before && after ? (before.right + after.left) / 2 : before ? before.right + 6 : after ? after.left - 6 : rr.left;
				box = { x: x - T / 2, y: rr.top, w: T, h: rr.height };
			}
		}
		if (!box) return void g.hide();
		// Joining or making a group: the accent; moving within a group or to a slot: muted.
		g.toggleClass("is-join", what === "join" || what === "group");
		g.dataset.what = what;
		this.guideLabel.setText(this.ctx.t(`presentation.toc.drop.${what}`));
		g.show();
		g.setCssProps({ "--opc-guide-x": `${Math.round(box.x - root.left)}px`, "--opc-guide-y": `${Math.round(box.y - root.top)}px`, "--opc-guide-w": `${Math.round(box.w)}px`, "--opc-guide-h": `${Math.round(box.h)}px` });
	}

	private cancelDrag(): void {
		const d = this.drag;
		if (!d) return;
		this.drag = null;
		this.el.removeClass("is-dragging-cell");
		this.el.removeClass("is-over-other");
		d.ghost.remove();
		this.guide.hide();
		this.dropIcons.hide();
		d.other?.hideGuide();
		this.sheet.querySelectorAll(".is-dragged").forEach((el) => el.removeClass("is-dragged"));
	}

	private endDrag(): void {
		const d = this.drag;
		this.cancelDrag();
		if (d?.out) return;
		if (d?.other) {
			d.cross?.();
			// The cells left this grid: draw it again now (the board's events follow).
			this.picked.clear();
			return this.render(true);
		}
		if (d?.many) return this.endMany(d);
		if (d?.into && d.moving.kind !== "card") return this.groupInto(d.moving, d.into);
		if (d?.into && d.moving.kind === "card") return this.cardsInto([d.moving.card], d.into);
		if (d?.name && d.moving.kind === "card") return this.nameFromCard(d.name, d.moving.card);
		if (!d?.drop) return;
		const frame = frameOfDrop(this.arrangement, this.frames, d.drop);
		const moved = this.movedCells(d.moving);
		const next = moveIn(this.arrangement, d.moving, d.drop, this.children, `b-${Date.now().toString(36)}`);
		const frames = withFrame(next, this.frames, moved, frame);
		if (next === this.arrangement && sameFrames(frames, this.frames)) return;
		this.save(next, frames);
	}

	/** The cards a drag moves (bars and arrows stay in their grid). */
	private draggedCells(d: Drag): string[] {
		return (d.many ?? this.movedCells(d.moving)).filter((id) => !isSep(id) && this.canvas.nodes.has(id));
	}

	/**
	 * Panes: cells dragged in from another pane of the same note, over (x, y). Shows where they
	 * would land (the same rules as a drag inside this grid) and returns what the release does, or
	 * null when they can't land here (a grid that can't change, another page).
	 */
	crossSpot(x: number, y: number, ids: string[], page: string, group: CrossGroup | null = null): (() => void) | null {
		const none = () => {
			this.hideGuide();
			return null;
		};
		if (!ids.length || !this.editable() || this.locked() || page !== this.level.page) return none();
		const hit = this.el.doc.elementFromPoint(x, y);
		if (!hit || !this.el.contains(hit) || hit.closest(".opc-toc-controls, .opc-toc-back")) return none();
		const moving: TocMoving = { kind: "card", card: DROP_ID };
		const moved = new Set(ids);
		// The same signs as for a card of this grid.
		this.dropIcons.hide();
		const over = this.overCard(x, y, moving, ids.length === 1 && !group && this.el.hasClass("is-free"));
		let into = over.into;
		if (into && moved.has(into)) into = null;
		let drop = into || !this.el.hasClass("is-free") ? null : this.dropAt(x, y, moving, over.group);
		if (drop && "card" in drop && moved.has(drop.card)) drop = null;
		if (drop?.kind === "sub" && (ids.length > 1 || group)) drop = { kind: "cell", card: drop.card, side: drop.side };
		if (into) this.showIntoGuide(into);
		else this.showGuide(drop);
		return () => {
			this.hideGuide();
			// A group (or sub-group) keeps its shape, outlines and names in the other pane too.
			if (group) {
				if (into) group.into(into);
				else this.takeGroup(group.payload(), drop);
				return this.render(true);
			}
			this.takeCells(ids, into, drop);
		};
	}

	/** A dragged group, for another pane: what it carries, and its drop into a card (done here). */
	private draggedGroup(d: Drag): CrossGroup | null {
		const moving = d.moving;
		if (d.many || moving.kind === "card") return null;
		return { payload: () => this.groupPayload(moving), into: (card) => this.groupInto(moving, card) };
	}

	/**
	 * Panes: a group from another pane lands in this grid, whole: its cards come to this level (cut
	 * and pasted, with their branches) and the group is placed where it was dropped (at the end
	 * without a place). One undo step.
	 */
	private takeGroup(p: GroupPayload | null, drop: TocDrop | null): void {
		if (!p) return;
		const parent = this.level.parent ? (this.canvas.nodes.get(this.level.parent) ?? null) : null;
		const anchorId = parent ? null : ((drop && "card" in drop ? drop.card : null) ?? this.children.find((c) => !isSep(c) && !p.cells.includes(c)) ?? null);
		const target = parent ?? (anchorId ? (this.canvas.nodes.get(anchorId) ?? null) : null);
		if (!target) return void new Notice(this.ctx.t("presentation.toc.lasso.cannotPaste"));
		const stamp = Date.now().toString(36);
		const placed = pasteClip(this.ctx, this.canvas, { canvas: this.canvas, ids: p.cells, cut: true }, target, !!parent, parent, () => {
			// Room for the group's name boxes: they must not reach over the cards already there
			// (a box drawn over the card above took it in, and it showed squashed, 0.50.0).
			clearOf(this.canvas, p.cells);
			const block = this.groupBlock(p, stamp);
			if (!block) return;
			const set = new Set(p.cells);
			const children = [...this.children.filter((c) => !set.has(c)), ...p.cells];
			const base = withoutCells(this.arrangement, set);
			let arr: TocArrangement = { ...base, rows: [...base.rows, [block]] };
			if (drop) arr = moveIn(arr, { kind: "block", block: block.id }, drop, children, `b-${stamp}-m`);
			const frame = drop ? frameOfDrop(this.arrangement, this.frames, drop) : 0;
			this.save(arr, withFrame(arr, this.frames, p.cells, frame));
		});
		if (!placed.length) new Notice(this.ctx.t("presentation.toc.lasso.cannotPaste"));
		this.picked.clear();
	}

	/**
	 * Panes: cells from another pane land here, with their branches: into a card's frame, or in this
	 * grid (where they were dropped in the free layout, else at the end). One undo step.
	 */
	private takeCells(ids: string[], into: string | null, drop: TocDrop | null): void {
		if (into) return this.cardsInto(ids, into);
		const parent = this.level.parent ? (this.canvas.nodes.get(this.level.parent) ?? null) : null;
		const place = (tops: string[]) => {
			if (!drop) return;
			const set = new Set(tops);
			const children = [...this.children.filter((c) => !set.has(c)), ...tops];
			const base = withoutCells(this.arrangement, set);
			let arr: TocArrangement = { ...base, rows: [...base.rows, tops.map((id) => ({ id: `b-${id}`, tree: id }))] };
			let prev: string | null = null;
			const stamp = Date.now().toString(36);
			tops.forEach((id, i) => {
				const at: TocDrop = prev === null ? drop : { kind: "cell", card: prev, side: "bottom", stack: true };
				arr = moveIn(arr, { kind: "card", card: id }, at, children, `b-${stamp}-${i}`);
				prev = id;
			});
			this.save(arr, withFrame(arr, this.frames, tops, frameOfDrop(this.arrangement, this.frames, drop)));
		};
		// Already cards of this grid (two panes on the same level): only the arrangement changes.
		if (ids.every((id) => this.children.includes(id))) {
			place(ids);
			this.picked.clear();
			return this.render(true);
		}
		// A page's top level has no card above it: they go next to a card of this grid.
		const anchorId = parent ? null : ((drop && "card" in drop ? drop.card : null) ?? this.children.find((c) => !isSep(c) && !ids.includes(c)) ?? null);
		const target = parent ?? (anchorId ? (this.canvas.nodes.get(anchorId) ?? null) : null);
		const placed = target ? pasteClip(this.ctx, this.canvas, { canvas: this.canvas, ids, cut: true }, target, !!parent, parent, (cards) => place(cards.map((c) => c.id))) : [];
		if (!placed.length) new Notice(this.ctx.t("presentation.toc.lasso.cannotPaste"));
		this.picked.clear();
		this.render(true);
	}

	/** The cells a drag moves. */
	private movedCells(moving: TocMoving): string[] {
		if (moving.kind === "card") return [moving.card];
		const tree = moving.kind === "sub" ? findSub(this.arrangement, moving.sub)?.split : this.arrangement.rows.flat().find((b) => b.id === moving.block)?.tree;
		return tree ? cardsOf(tree) : [];
	}

	/** Drops the picked cells: into a card's frame (they become its children), or one below the other where they land. */
	private endMany(d: Drag): void {
		const many = (d.many ?? []).filter((id) => this.canvas.nodes.has(id));
		if (!many.length) return;
		if (d.into) return this.cardsInto(many, d.into);
		if (!d.drop) return;
		const frame = frameOfDrop(this.arrangement, this.frames, d.drop);
		let arr = this.arrangement;
		let prev: string | null = null;
		const stamp = Date.now().toString(36);
		many.forEach((id, i) => {
			const drop: TocDrop = prev === null ? d.drop! : { kind: "cell", card: prev, side: "bottom", stack: true };
			arr = moveIn(arr, { kind: "card", card: id }, drop, this.children, `b-${stamp}-${i}`);
			prev = id;
		});
		this.picked.clear();
		const frames = withFrame(arr, this.frames, many, frame);
		if (arr === this.arrangement && sameFrames(frames, this.frames)) return this.render(true);
		this.save(arr, frames);
	}

	// ---------- blocks dragged in from a note or the drawer ----------

	/** Cards were dropped on a locked grid: why nothing landed, and the way out at hand. */
	private lockedNotice(): void {
		const notice = new Notice(
			createFragment((f) => {
				f.createDiv({ text: this.ctx.t("place.locked") });
				f.createEl("button", { cls: "opc-unlock", text: this.ctx.t("place.unlock") }).addEventListener("click", () => {
					if (this.locked()) this.toggleLock();
					notice.hide();
				});
			}),
			10000,
		);
	}

	/** Where blocks dragged over (x, y) would land: into a card's frame, or a place in the grid. */
	spotAt(x: number, y: number): ViewSpot | null {
		const hit = this.el.doc.elementFromPoint(x, y);
		if (!hit || !this.el.contains(hit)) return null;
		// Over the grid, never on the board hidden under it: a grid that can't change takes nothing.
		if (!this.editable() || this.locked() || !noteBlocksHost.place) {
			const why = this.editable() && this.locked();
			const hide = () => (this.guide.hide(), this.signs.clear());
			return { show: () => (this.guide.hide(), why && this.signs.say(this.el.doc, x, y, this.ctx.t("place.locked"))), hide, drop: () => (hide(), why && this.lockedNotice(), false) };
		}
		// A child frame of the all-frames cascade: the blocks go into it (children of its card).
		const branch = hit.closest<HTMLElement>(".opc-toc-branch-panel");
		if (branch?.dataset.parent) {
			const parent = branch.dataset.parent;
			return {
				show: () => {
					this.guide.hide();
					this.dropIcons.hide();
					branch.addClass("is-drop-target");
				},
				hide: () => branch.removeClass("is-drop-target"),
				drop: (items) => {
					branch.removeClass("is-drop-target");
					return this.dropItems(items, parent, null);
				},
				at: { id: parent, kind: "child" },
			};
		}
		if (hit.closest(".opc-toc-trail-panel")) return { show: () => this.guide.hide(), hide: () => this.guide.hide(), drop: () => false };
		const other = this.otherLevelSpot(x, y) ?? this.orderSpot(x, y);
		if (other) return other;
		const moving: TocMoving = { kind: "card", card: DROP_ID };
		// As for a card moved in the grid: over the middle of a card two icons show, the left half
		// takes the blocks into its frame, the right half makes a group with it (free layout).
		const free = this.options().mode === "free";
		this.dropIcons.hide();
		const { into, group } = this.overCard(x, y, moving, free);
		const drop = into || !free ? null : this.dropAt(x, y, moving, group);
		return {
			show: () => {
				this.dropIcons.hide();
				this.overCard(x, y, moving, free);
				if (into) this.showIntoGuide(into);
				else this.showGuide(drop);
			},
			hide: () => {
				this.guide.hide();
				this.dropIcons.hide();
			},
			drop: (items) => {
				this.dropIcons.hide();
				return this.dropItems(items, into, drop);
			},
			take: (ids) => this.takeCells([...ids], into, drop && "card" in drop && ids.includes(drop.card) ? null : drop),
			...(into ? { at: { id: into, kind: "child" as const } } : {}),
		};
	}

	/**
	 * Zoom grid: a cell of a grid shown in a card, or of the grid around this one. In its middle the
	 * cards become its children, at an edge they stand there beside it, in its group (1 Jan: they
	 * went to the level in hand, at its end).
	 */
	private otherLevelSpot(x: number, y: number): ViewSpot | null {
		const over = (r: DOMRect) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
		const cells = (root: HTMLElement | null) => Array.from(root?.querySelectorAll<HTMLElement>(".opc-toc-cell[data-id]") ?? []).filter((c) => over(c.getBoundingClientRect()));
		const found = cells(this.zgSubsEl);
		if (!found.length && !over(this.sheet.getBoundingClientRect())) found.push(...cells(this.zgCtxEl));
		const area = (c: HTMLElement) => c.getBoundingClientRect().width * c.getBoundingClientRect().height;
		const cell = found.sort((a, b) => area(a) - area(b))[0];
		return cell ? this.cellSpot(cell, x, y, ["top", "bottom", "left", "right"], true) : null;
	}

	/** A grid that arranges itself: a card stands before or after another one, or goes in it. */
	private orderSpot(x: number, y: number): ViewSpot | null {
		if (this.options().mode === "free") return null;
		const cell = this.el.doc.elementFromPoint(x, y)?.closest<HTMLElement>(".opc-toc-cell");
		return cell && this.sheet.contains(cell) ? this.cellSpot(cell, x, y, ["left", "right"], false) : null;
	}

	/** The places on one cell, with their signs. `grid`: her mother's arrangement takes the cards where they were let go. */
	private cellSpot(cell: HTMLElement, x: number, y: number, sides: readonly Side[], grid: boolean): ViewSpot | null {
		const id = cell.dataset.id;
		const node = id && !isSep(id) ? this.canvas.nodes.get(id) : undefined;
		if (!id || !node || nodeType(node) === "group") return null;
		const mother = [...this.canvas.edges.values()].find((e) => e.to.node === node)?.from.node;
		const r = cell.getBoundingClientRect();
		const spot = tableDrop(id, { x: r.left, y: r.top, w: r.width, h: r.height }, x, y, mother ? sides : []);
		if (!grid && spot.side === "group") spot.side = "in";
		const inside = spot.side === "in" || !mother;
		const clear = () => this.signs.clear();
		const settle = (tops: string[]) => {
			if (!inside) placeBeside(this.ctx, this.canvas, mother, tops, id, spot.side === "top" || spot.side === "left");
			tableMove(this.ctx, this.canvas, inside ? id : mother.id, tops, spot, grid);
		};
		return {
			show: () => {
				this.guide.hide();
				this.dropIcons.hide();
				this.signs.show(this.el.doc, spot.box, spot.side, grid && !!mother);
			},
			hide: clear,
			drop: (items) => {
				clear();
				const place = noteBlocksHost.place;
				if (!place) return false;
				const all: CanvasNodeLike[] = [];
				mutate(this.ctx, this.canvas, () => {
					const tops: string[] = [];
					for (const item of items) {
						const made = place(this.canvas, item, { kind: "child", node: inside ? node : mother }, { x: node.x, y: node.y });
						if (!made.length) continue;
						tops.push(made[0]!.id);
						all.push(...made);
						copyCardStyle(this.ctx, node, made[0]!);
					}
					if (tops.length) settle(tops);
				});
				if (!all.length) return false;
				this.render(true);
				this.settleNew(all);
				this.ctx.events.emit("view-blocks-dropped", this.canvas, "grid", all.length);
				return true;
			},
			take: (ids) => {
				clear();
				const moved = pasteClip(this.ctx, this.canvas, { canvas: this.canvas, ids: [...ids], cut: true }, inside ? node : mother, true, null, (cards) => settle(cards.map((c) => c.id)));
				if (!moved.length) new Notice(this.ctx.t("presentation.toc.lasso.cannotPaste"));
				this.render(true);
			},
			at: inside ? { id, kind: "child" } : { id, kind: "sibling" },
		};
	}

	/**
	 * Cards for dropped blocks (one undo step): children of the card they went into, else cards of
	 * this grid, placed where they were dropped (free layout) or at the end.
	 */
	private dropItems(items: readonly DropItem[], into: string | null, drop: TocDrop | null): boolean {
		const place = noteBlocksHost.place;
		if (!place || !this.editable() || !items.length) return false;
		const parent = into ? (this.canvas.nodes.get(into) ?? null) : this.level.parent ? (this.canvas.nodes.get(this.level.parent) ?? null) : null;
		if (into && !parent) return false;
		const tops: string[] = [];
		const all: CanvasNodeLike[] = [];
		// Their look and size mode: the card they are dropped beside, else the last card of this
		// level (siblings look alike), over what they took from the card they hang under.
		const beside = drop && "card" in drop ? this.canvas.nodes.get(drop.card) : undefined;
		const look = into ? null : (beside ?? this.children.map((id) => this.canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n && nodeType(n) === "text").pop() ?? null);
		const ok = mutate(this.ctx, this.canvas, () => {
			const size = this.canvas.config.defaultTextNodeDimensions;
			for (const item of items) {
				let pos = { x: 0, y: 0 };
				if (!parent) {
					// A page's top level: below the lowest card.
					const cells = [...this.children, ...tops].map((id) => this.canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n);
					const low = cells.reduce<CanvasNodeLike | null>((a, n) => (!a || n.y + n.height > a.y + a.height ? n : a), null);
					if (low) pos = { x: low.x + size.width / 2, y: low.y + low.height + 30 + size.height / 2 };
				}
				const made = place(this.canvas, item, parent ? { kind: "child", node: parent } : null, pos);
				if (!made.length) continue;
				tops.push(made[0]!.id);
				all.push(...made);
				if (look) copyCardStyle(this.ctx, look, made[0]!);
				if (this.level.page) for (const n of made) this.ctx.data.node(n).set({ page: this.level.page });
			}
			if (into || !drop || !tops.length) return;
			// Free layout: where they were dropped, one below the other.
			const frame = frameOfDrop(this.arrangement, this.frames, drop);
			const children = [...this.children, ...tops];
			let arr: TocArrangement = { rows: [...this.arrangement.rows, tops.map((id) => ({ id: `b-${id}`, tree: id }))] };
			let prev: string | null = null;
			const stamp = Date.now().toString(36);
			tops.forEach((id, i) => {
				const at: TocDrop = prev === null ? drop : { kind: "cell", card: prev, side: "bottom", stack: true };
				arr = moveIn(arr, { kind: "card", card: id }, at, children, `b-${stamp}-${i}`);
				prev = id;
			});
			this.save(arr, withFrame(arr, this.frames, tops, frame));
		});
		if (!ok || !tops.length) return false;
		this.render(true);
		this.settleNew(all);
		this.ctx.events.emit("view-blocks-dropped", this.canvas, "grid", tops.length);
		return true;
	}

	/**
	 * New cards that fit themselves to their text: the board under the grid is hidden, so they
	 * would keep the new-card size until shown on the board. The auto-resize module sizes them
	 * now and the grid draws again.
	 */
	private settleNew(nodes: CanvasNodeLike[]): void {
		const api = autoResizeHost.api;
		if (!api || !nodes.length) return;
		const sized = () => nodes.map((n) => `${n.width}x${n.height}`).join();
		const before = sized();
		api.settle(this.canvas, nodes).then(
			() => {
				if (sized() !== before) this.render(true);
			},
			(e) => logError("[overpowered-canvas] grid: size new cards", e),
		);
	}

	/** Stores this level's arrangement with the canvas (one undo step). */
	private save(next: TocArrangement | (() => TocArrangement), frames?: TocFrames): void {
		if (!this.editable()) return;
		const key = tocKey(this.level);
		let boardChanged = false;
		const ok = mutate(this.ctx, this.canvas, () => {
			const arrangement = typeof next === "function" ? next() : next;
			const root = this.ctx.data.root(this.canvas);
			// Only this level changes. Other levels' arrangements are never dropped here: a card can be
			// missing from the board for a moment (a board still loading, a branch being moved to a
			// page, an undo) and its arrangement must still be there when it comes back.
			const all = { ...(root.get().tocLayouts ?? {}) };
			const before = all[key];
			all[key] = arrangement;
			root.set({ tocLayouts: all });
			if (frames) {
				const byLevel = { ...(root.get().tocFrames ?? {}) };
				if (Object.keys(frames).length) byLevel[key] = frames;
				else delete byLevel[key];
				root.set({ tocFrames: Object.keys(byLevel).length ? byLevel : undefined });
			}
			// Named groups are groups on the board: their cards go into and out of the boxes.
			if (namedGroups(arrangement).size || namedGroups(before).size) boardChanged = syncBoard(this.canvas, arrangement, before);
			// With several frames, the reading order (frame by frame) is the cards' order among
			// their siblings: on the board and in the outline, frame 2's cards come after frame 1's.
			if (frames && (Object.keys(frames).length || Object.keys(this.frames).length)) boardChanged = this.orderSiblings(arrangement, frames) || boardChanged;
		});
		if (!ok) return;
		if (boardChanged) relayoutAfter(this.ctx, this.canvas, this.level.parent);
		this.ctx.events.emit("toc-arranged", this.canvas, this.level.parent);
		this.render(true);
	}

	/** Gives the level's card its children in the grid's reading order (inside the change). True when it changed. */
	private orderSiblings(arr: TocArrangement, frames: TocFrames): boolean {
		const parentId = this.level.parent;
		if (!parentId || !this.canvas.nodes.has(parentId)) return false;
		const up = new Map<string, string>();
		for (const e of this.canvas.edges.values()) up.set(e.to.node.id, e.from.node.id);
		const kids = [...this.canvas.edges.values()].filter((e) => e.from.node.id === parentId).map((e) => e.to.node.id);
		// A cell of a named group hangs under the group's box: the box is the parent's child.
		const childOf = (id: string): string | null => {
			let at = id;
			for (let i = 0; i < 64; i++) {
				const p = up.get(at);
				if (!p) return null;
				if (p === parentId) return at;
				at = p;
			}
			return null;
		};
		const order: string[] = [];
		for (const cell of readingOrder(arr, frames)) {
			const kid = isSep(cell) ? null : childOf(cell);
			if (kid && !order.includes(kid)) order.push(kid);
		}
		const root = this.ctx.data.root(this.canvas);
		const stored = root.get().childOrder ?? {};
		const current = stored[parentId] ?? [];
		for (const id of [...current, ...kids]) if (kids.includes(id) && !order.includes(id)) order.push(id);
		if (order.length === current.length && order.every((id, i) => current[i] === id)) return false;
		root.set({ childOrder: { ...stored, [parentId]: order } });
		return true;
	}

	// ---------- group outlines ----------

	/** Canvas colors 1–6 and a theme's extra colors 7–32, as CSS colors (read on each draw: themes change). */
	private presets: Record<string, string> = {};
	private readPresets(): void {
		const body = getComputedStyle(this.el.doc.body);
		this.presets = {};
		for (let i = 1; i <= MAX_SLOT; i++) {
			const v = body.getPropertyValue(`--canvas-color-${i}`).trim();
			if (v) this.presets[String(i)] = /^\d+\s*,/.test(v) ? `rgb(${v})` : v;
		}
	}

	/** A stored group color as a CSS color (a slot number, or "#rrggbb"). */
	private colorOf(color: string | undefined): string | null {
		if (!color) return null;
		return /^\d+$/.test(color) ? (this.presets[color] ?? null) : color;
	}

	/** Draws a group's or sub-group's outline: its color and, when it has them, its own thickness, line and corners. */
	private paintGroup(el: HTMLElement, own: TocGroupStyle, depth: number): void {
		if (own.plain) return;
		// The table look: a group's line is thinner than its cells', a sub-group's thinner than its
		// group's, whatever thickness each was given (29 Dec).
		if (this.kind === "zoom" && this.zgOpts().table) {
			const width = own.width ?? this.options().levels[depth]?.width;
			const most = `calc(var(--opc-zg-line, 2px) * ${GROUP_THIN ** (depth + 1)})`;
			el.setCssProps({ "--opc-zg-inner": `max(${depth ? 0.6 : 1}px, ${width === undefined ? most : `min(${width}px, ${most})`})` });
		}
		// The group's own outline first, then the preset of its depth (settings), then the defaults.
		const preset = this.options().levels[depth] ?? {};
		// A color picked by hand wins; an automatic one gives way to the level's preset.
		const style: TocGroupStyle = { color: (own.colorSet ? own.color : undefined) ?? preset.color ?? own.color, width: own.width ?? preset.width, line: own.line ?? preset.line, radius: own.radius ?? preset.radius };
		const color = this.colorOf(style.color);
		if (color) el.setCssProps({ "--opc-toc-group": color, "--opc-toc-group-ink": inkOn(el.doc, color) });
		if (style.width !== undefined) el.setCssProps({ "--opc-toc-own-width": `${style.width}px` });
		if (style.line) el.setCssProps({ "--opc-toc-own-line": style.line });
		if (style.radius !== undefined) el.setCssProps({ "--opc-toc-own-radius": `${style.radius}px` });
		el.toggleClass("has-own-width", style.width !== undefined);
		el.toggleClass("has-own-line", !!style.line);
		el.toggleClass("has-own-radius", style.radius !== undefined);
	}

	/**
	 * A tap on a group's or sub-group's handle: its color (canvas colors, the theme's extra colors,
	 * your own colors, any color), its outline (thickness, line, corners), or ungrouping.
	 */
	private groupMenu(id: string, evt: PointerEvent): void {
		const t = this.ctx.t;
		const style = styleOfGroup(this.arrangement, id) ?? {};
		const set = (patch: TocGroupStyle) => this.save(restyle(this.arrangement, id, patch));
		const menu = new Menu();
		/** A submenu on desktop; on tablets and phones a tap opens the choices as a menu of their own. */
		const submenu = (title: string, icon: string, fill: (m: Menu) => void) => addSubmenu(menu, title, icon, fill, this.el.doc);
		const swatch = (m: Menu, title: string, value: string | undefined, css: string | null) =>
			m.addItem((i) => {
				i.setTitle(title).setIcon(css ? "circle" : "circle-dashed").setChecked(style.color === value).onClick(() => set({ color: value, colorSet: true }));
				const dom = (i as unknown as { dom?: HTMLElement }).dom;
				if (dom && css) {
					dom.addClass("opc-toc-swatch-item");
					dom.setCssProps({ "--opc-swatch": css });
				}
			});
		submenu(t("presentation.toc.style.color"), "palette", (m) => {
			for (const slot of Object.keys(COLOR_NAMES) as (keyof typeof COLOR_NAMES)[]) swatch(m, t(COLOR_NAMES[slot]), slot, this.colorOf(slot));
			for (let n = 7; n <= MAX_SLOT; n++) if (this.presets[String(n)]) swatch(m, t("customColors.item", { n }), String(n), this.presets[String(n)]!);
			for (const hex of this.options().palette) swatch(m, hex, hex, hex);
			m.addSeparator();
			m.addItem((i) => i.setTitle(t("presentation.toc.style.pick")).setIcon("pipette").onClick(() => this.pickColor(style.color, (hex) => set({ color: hex, colorSet: true }))));
			m.addItem((i) => i.setTitle(t("presentation.toc.style.auto")).setIcon("refresh-ccw").onClick(() => set({ color: undefined, colorSet: undefined })));
		});
		const defaults = this.options().group;
		submenu(t("presentation.toc.style.outline"), "square-dashed", (m) => {
			m.addItem((i) => i.setTitle(t("presentation.toc.style.widthDefault", { px: defaults.width })).setIcon("minus").setChecked(style.width === undefined).onClick(() => set({ width: undefined })));
			for (const px of WIDTHS) m.addItem((i) => i.setTitle(t("presentation.toc.style.width", { px })).setIcon("minus").setChecked(style.width === px).onClick(() => set({ width: px })));
			m.addSeparator();
			m.addItem((i) => i.setTitle(t("presentation.toc.style.lineDefault", { line: t(`presentation.toc.line.${defaults.line}`) })).setIcon("square").setChecked(!style.line).onClick(() => set({ line: undefined })));
			for (const line of TOC_LINES) m.addItem((i) => i.setTitle(t(`presentation.toc.line.${line}`)).setIcon(line === "solid" ? "square" : "square-dashed").setChecked(style.line === line).onClick(() => set({ line })));
			m.addSeparator();
			m.addItem((i) => i.setTitle(t("presentation.toc.style.radiusDefault", { px: defaults.radius })).setIcon("square-round-corner").setChecked(style.radius === undefined).onClick(() => set({ radius: undefined })));
			for (const px of RADII) m.addItem((i) => i.setTitle(t("presentation.toc.style.radius", { px })).setIcon("square-round-corner").setChecked(style.radius === px).onClick(() => set({ radius: px })));
		});
		if (this.kind === "zoom" && !style.card && this.editable())
			menu.addItem((i) => i.setTitle(t(style.plain ? "presentation.toc.plain.off" : "presentation.toc.plain.on")).setIcon(style.plain ? "group" : "square").onClick(() => set({ plain: style.plain ? undefined : true })));
		menu.addSeparator();
		if (this.level.parent && this.editable() && !this.locked()) {
			const moving: TocMoving = findSub(this.arrangement, id) ? { kind: "sub", sub: id } : { kind: "block", block: id };
			menu.addItem((i) =>
				i
					.setTitle(t("presentation.toc.levelUp"))
					.setIcon("corner-left-up")
					.onClick(() => this.groupUp(moving)),
			);
		}
		this.nameItems(menu, id, style.card);
		menu.addItem((i) =>
			i
				.setTitle(t("presentation.toc.ungroup"))
				.setIcon("ungroup")
				.onClick(() => this.save(ungroup(this.arrangement, id))),
		);
		menu.showAtPosition({ x: evt.clientX, y: evt.clientY }, this.el.doc);
	}

	/**
	 * Named groups (Lyndilsaid Extension): give the group a name (a group on the board with the
	 * standard name, edited right away), edit it, take it out as a card of its own (the group gets
	 * the standard name again), or take the name away (the box goes, the cards stay).
	 */
	private nameItems(menu: Menu, id: string, boxId: string | undefined): void {
		const t = this.ctx.t;
		const box = nameBox(this.canvas, boxId);
		if (!box) {
			if (!namedGroupsHost.enabled) return;
			menu.addItem((i) => i.setTitle(t("namedGroups.nameGroup")).setIcon("heading").onClick(() => this.nameGroup(id)));
			return;
		}
		menu.addItem((i) => i.setTitle(t("namedGroups.rename")).setIcon("pencil").onClick(() => this.editName(id)));
		if (nameOf(box).trim() !== namedGroupsHost.defaultName().trim()) menu.addItem((i) => i.setTitle(t("namedGroups.takeOut")).setIcon("log-out").onClick(() => this.takeOutName(id)));
		menu.addItem((i) => i.setTitle(t("namedGroups.unname")).setIcon("x").onClick(() => this.save(setGroupName(this.arrangement, id, undefined))));
	}

	/** The cells of group or sub-group `id`, on the board. */
	private groupCells(id: string): CanvasNodeLike[] {
		const found = this.arrangement.rows.flat().find((b) => b.id === id)?.tree ?? findSub(this.arrangement, id)?.split;
		return (found ? cardsOf(found) : []).map((c) => this.canvas.nodes.get(c)).filter((n): n is CanvasNodeLike => !!n);
	}

	/** The box naming group or sub-group `id`, if it has one. */
	private boxOfGroup(id: string): CanvasNodeLike | null {
		const card = this.arrangement.rows.flat().find((b) => b.id === id)?.card ?? findSub(this.arrangement, id)?.split.group?.card;
		return nameBox(this.canvas, card);
	}

	/** Gives group `id` a name: a box on the board with the standard name around its cells. One undo step. */
	private nameGroup(id: string, edit = true): CanvasNodeLike | null {
		if (!this.editable() || !namedGroupsHost.enabled) return null;
		const cells = this.groupCells(id);
		if (!cells.length) return null;
		let created: CanvasNodeLike | null = null;
		this.save(() => {
			created = createNameBox(this.canvas, cells);
			return created ? setGroupName(this.arrangement, id, created.id) : this.arrangement;
		});
		if (created && edit) this.editName(id);
		return created;
	}

	/** Edits the name of group `id` right where it is shown (a group without one gets one first). */
	private editName(id: string): void {
		if (!this.editable() || this.editing) return;
		const box = this.boxOfGroup(id);
		if (!box) return void this.nameGroup(id);
		const el = this.sheet.querySelector<HTMLElement>(`.opc-toc-name[data-group="${CSS.escape(id)}"]`);
		if (!el) return;
		const before = nameOf(box);
		el.empty();
		el.addClass("is-editing");
		const input = el.createEl("textarea", { cls: "opc-toc-name-editor", attr: { dir: "auto", rows: "1" } });
		input.value = before;
		const fit = () => {
			input.setCssProps({ height: "auto" });
			input.setCssProps({ height: `${input.scrollHeight + 2}px` });
		};
		let cancelled = false;
		input.addEventListener("input", fit);
		input.addEventListener("pointerdown", (e) => e.stopPropagation());
		input.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.key === "Escape") {
				cancelled = true;
				input.blur();
			} else if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
				e.preventDefault();
				input.blur();
			}
		});
		input.addEventListener("blur", () => {
			this.editing = null;
			const value = input.value.replace(/\s*\n\s*/g, " ").trim() || namedGroupsHost.defaultName();
			if (!cancelled && value !== before) {
				const ok = mutate(this.ctx, this.canvas, () => setName(box, value));
				if (!ok) new Notice(this.ctx.t("presentation.columns.saveFailed"));
			}
			this.render(true);
		});
		this.editing = input;
		input.focus();
		input.select();
		fit();
	}

	/** A long press on a name: the name becomes a card of this level, the group gets the standard name. */
	private takeOutName(id: string): void {
		const box = this.boxOfGroup(id);
		if (!box || !this.editable() || nameOf(box).trim() === namedGroupsHost.defaultName().trim()) return;
		const parent = this.level.parent ? (this.canvas.nodes.get(this.level.parent) ?? null) : null;
		this.save(() => {
			nameToCard(this.canvas, box, parent);
			return this.arrangement;
		});
	}

	/** A cell dropped on a group's name: its text is the name now, and the card goes. One undo step. */
	private nameFromCard(id: string, cardId: string): void {
		const card = this.canvas.nodes.get(cardId);
		if (!card || !this.editable()) return;
		const box = this.boxOfGroup(id);
		this.save(() => {
			let arr = this.arrangement;
			let target = box;
			if (!target) {
				target = createNameBox(this.canvas, this.groupCells(id).filter((c) => c !== card));
				if (!target) return arr;
				arr = setGroupName(arr, id, target.id);
			}
			cardToName(this.canvas, card, target);
			return arr;
		});
	}

	private clearLongPress(): void {
		if (!this.longPress) return;
		this.el.win.clearTimeout(this.longPress);
		this.longPress = 0;
	}

	/** The system's color picker; the color picked is kept among your own colors too. */
	private pickColor(current: string | undefined, done: (hex: string) => void): void {
		pickColor(this.el, current, (hex) => this.keepColor(hex), done, this.ctx.t("common.colorPop"));
	}

	private keepColor(hex: string): void {
		const palette = this.options().palette;
		if (!palette.includes(hex)) this.setOptions({ palette: [...palette, hex].slice(-24) });
	}

	/** A menu item showing its color as a dot (canvas colors, theme colors, your own colors). */
	private swatchItem(m: Menu, title: string, css: string | null, checked: boolean, run: () => void): void {
		swatchItem(m, title, css, checked, run);
	}

	/** Every color offered: canvas colors, the theme's extra colors, your own colors. */
	private colorChoices(): ColorChoice[] {
		return colorChoices(this.ctx.t, this.presets, this.options().palette);
	}

	// ---------- separators: bars and arrows ----------

	private sepStyle(cell: string): TocSeparator {
		return this.ctx.data.root(this.canvas).get().tocSeparators?.[cell.slice(SEP_PREFIX.length)] ?? {};
	}

	/** Writes a separator's look (null: it goes). Inside the caller's undo step. */
	private writeSep(cell: string, style: TocSeparator | null): void {
		const root = this.ctx.data.root(this.canvas);
		const all = { ...(root.get().tocSeparators ?? {}) };
		const key = cell.slice(SEP_PREFIX.length);
		if (style) {
			// Only the fields set, and never an empty look (it would not be stored).
			const clean = Object.fromEntries(Object.entries(style).filter(([, v]) => v !== undefined)) as TocSeparator;
			all[key] = { width: 3, ...clean };
		} else delete all[key];
		root.set({ tocSeparators: Object.keys(all).length ? all : undefined });
	}

	/** A bar (across the row or column it stands in) or an arrow (along it). No place in the hierarchy. */
	private renderSep(parentEl: HTMLElement, id: string, axis: "row" | "col"): void {
		const style = this.sepStyle(id);
		const cell = parentEl.createDiv({ cls: `opc-toc-cell is-sep is-along-${axis}`, attr: { "data-id": id } });
		if (isDouble(id)) {
			// Two of the grid's own lines: nothing of its own to look after.
			cell.addClass("is-double");
			parentEl.closest(".opc-toc-sheet")?.addClass("has-doubles");
			return;
		}
		const color = this.colorOf(style.color);
		if (color) cell.setCssProps({ "--opc-sep-color": color });
		cell.setCssProps({ "--opc-sep-width": `${style.width ?? 3}px`, "--opc-sep-line": style.line ?? "solid" });
		if (style.arrow) {
			cell.addClass("is-arrow");
			const icon = cell.createDiv({ cls: "opc-toc-sep-arrow" });
			setIcon(icon, axis === "row" ? (style.reverse ? "move-left" : "move-right") : style.reverse ? "move-up" : "move-down");
		} else {
			cell.createDiv({ cls: "opc-toc-sep-line" });
			// Across the whole frame, border to border, unless set shorter (15 Dec: bars stopped short of the frame's edges).
			cell.toggleClass("is-full", style.full !== false);
		}
	}

	/** Bars set to full length run across the whole frame, from its first to its last cell. */
	private stretchSeps(): void {
		for (const grid of this.gridsHere()) this.stretchSepsIn(grid);
	}

	private stretchSepsIn(grid: HTMLElement, k = this.view.zoom || 1): void {
		const rows = Array.from(grid.querySelectorAll<HTMLElement>(":scope > .opc-toc-row")).map((r) => r.getBoundingClientRect());
		if (!rows.length) return;
		// To the frame's own borders (inside them): the grid of a frame fills it, its padding included.
		const sheet = grid.parentElement?.hasClass("opc-toc-sheet") ? grid.parentElement : null;
		const g = grid.getBoundingClientRect();
		const s = sheet?.getBoundingClientRect();
		const left = sheet && s ? s.left + sheet.clientLeft * k : Math.min(...rows.map((r) => r.left));
		const right = sheet && s ? s.left + (sheet.clientLeft + sheet.clientWidth) * k : Math.max(...rows.map((r) => r.right));
		const top = sheet ? g.top : rows[0]!.top;
		const bottom = sheet && s ? s.top + (sheet.clientTop + sheet.clientHeight) * k : rows[rows.length - 1]!.bottom;
		for (const cell of Array.from(grid.querySelectorAll<HTMLElement>(".opc-toc-cell.is-sep.is-full"))) {
			const line = cell.querySelector<HTMLElement>(":scope > .opc-toc-sep-line");
			if (!line) continue;
			const r = cell.getBoundingClientRect();
			if (cell.hasClass("is-along-col")) line.setCssStyles({ left: `${(left - r.left) / k}px`, width: `${(right - left) / k}px`, top: "50%", height: "0" });
			else line.setCssStyles({ top: `${(top - r.top) / k}px`, height: `${(bottom - top) / k}px`, left: "50%", width: "0" });
		}
	}

	/** "Add a bar" / "Add an arrow": with ready-made ones in the settings, a menu to pick which. */
	private addSepFrom(arrow: boolean, from: HTMLElement): void {
		const presets = (this.options().sepPresets ?? []).filter((p) => !!p.arrow === arrow);
		if (!presets.length) return this.addSep(arrow);
		const t = this.ctx.t;
		const menu = new Menu();
		menu.addItem((i) => i.setTitle(t(arrow ? "presentation.toc.addArrow" : "presentation.toc.addBar")).setIcon(arrow ? "move-right" : "separator-horizontal").onClick(() => this.addSep(arrow)));
		presets.forEach((p, n) =>
			menu.addItem((i) =>
				i
					.setTitle(t("presentation.tocSepPresets.item", { n: n + 1 }) + ` · ${p.width ?? 3} px${p.line && p.line !== "solid" ? ` · ${p.line}` : ""}`)
					.setIcon(arrow ? "move-right" : "minus")
					.onClick(() => this.addSep(arrow, p)),
			),
		);
		const r = from.getBoundingClientRect();
		menu.showAtPosition({ x: r.left, y: r.bottom + 4 });
	}

	/** Adds a bar (a row of its own: across the grid) or an arrow (after the last cell); drag it where it goes. */
	private addSep(arrow: boolean, look?: TocSeparator): void {
		if (!this.editable() || this.locked()) return;
		const id = `${SEP_PREFIX}${randomId()}`;
		this.save(() => {
			this.writeSep(id, look ? { ...look, ...(arrow ? { arrow: true } : {}) } : arrow ? { arrow: true } : { width: 3 });
			const rows = this.arrangement.rows.map((row) => [...row]);
			const block = { id: `b-${id}`, tree: id };
			if (arrow && rows.length) rows[rows.length - 1]!.push(block);
			else rows.push([block]);
			return { rows };
		});
	}

	/** A tap on a separator: its color, thickness and line, bar or arrow, the arrow's way, delete. */
	private sepMenu(cell: string, evt: PointerEvent): void {
		const t = this.ctx.t;
		if (isDouble(cell)) {
			const menu = new Menu();
			menu.addItem((i) => i.setTitle(t("presentation.toc.double.delete")).setIcon("trash-2").onClick(() => this.save(normalize(withoutCells(this.arrangement, new Set([cell])), this.children, Number.POSITIVE_INFINITY))));
			menu.showAtPosition({ x: evt.clientX, y: evt.clientY }, this.el.doc);
			return;
		}
		const style = this.sepStyle(cell);
		const set = (patch: TocSeparator) =>
			this.save(() => {
				this.writeSep(cell, { ...style, ...patch });
				return this.arrangement;
			});
		const menu = new Menu();
		const submenu = (title: string, icon: string, fill: (m: Menu) => void) => addSubmenu(menu, title, icon, fill, this.el.doc);
		submenu(t("presentation.toc.style.color"), "palette", (m) => {
			m.addItem((i) => i.setTitle(t("presentation.toc.sep.textColor")).setIcon("circle-dashed").setChecked(!style.color).onClick(() => set({ color: undefined })));
			for (const c of this.colorChoices()) this.swatchItem(m, c.title, c.css, style.color === c.value, () => set({ color: c.value }));
			m.addItem((i) => i.setTitle(t("presentation.toc.style.pick")).setIcon("pipette").onClick(() => this.pickColor(style.color, (hex) => set({ color: hex }))));
		});
		submenu(t("presentation.toc.sep.thickness"), "minus", (m) => {
			for (const px of WIDTHS) m.addItem((i) => i.setTitle(t("presentation.toc.style.width", { px })).setIcon("minus").setChecked((style.width ?? 3) === px).onClick(() => set({ width: px })));
		});
		if (!style.arrow)
			submenu(t("presentation.toc.sep.line"), "square-dashed", (m) => {
				for (const line of TOC_LINES) m.addItem((i) => i.setTitle(t(`presentation.toc.line.${line}`)).setIcon(line === "solid" ? "minus" : "ellipsis").setChecked((style.line ?? "solid") === line).onClick(() => set({ line })));
			});
		menu.addSeparator();
		menu.addItem((i) =>
			i
				.setTitle(t(style.arrow ? "presentation.toc.sep.toBar" : "presentation.toc.sep.toArrow"))
				.setIcon(style.arrow ? "separator-horizontal" : "move-right")
				.onClick(() => set({ arrow: style.arrow ? undefined : true, reverse: undefined })),
		);
		if (!style.arrow) menu.addItem((i) => i.setTitle(t("presentation.toc.sep.full")).setIcon("move-horizontal").setChecked(style.full !== false).onClick(() => set({ full: style.full !== false ? false : undefined })));
		if (style.arrow) menu.addItem((i) => i.setTitle(t("presentation.toc.sep.reverse")).setIcon("arrow-left-right").onClick(() => set({ reverse: style.reverse ? undefined : true })));
		menu.addItem((i) => {
			i.setTitle(t("presentation.toc.sep.delete"))
				.setIcon("trash-2")
				.onClick(() =>
					this.save(() => {
						this.writeSep(cell, null);
						return withoutCells(this.arrangement, new Set([cell]));
					}),
				);
			(i as unknown as { setWarning?(on: boolean): void }).setWarning?.(true);
		});
		menu.showAtPosition({ x: evt.clientX, y: evt.clientY }, this.el.doc);
	}

	// ---------- new cards, sizes, long text ----------

	/** A new card at the end of this grid (a child of the box's card), edited right away. */
	private addCard(): void {
		if (!this.editable()) return;
		const parent = this.level.parent ? (this.canvas.nodes.get(this.level.parent) ?? null) : null;
		const cells = this.children.map((id) => this.canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n);
		const last = cells[cells.length - 1] ?? null;
		let created: CanvasNodeLike | null = null;
		if (parent) created = createCard(this.ctx, this.canvas, parent, cells.map((n) => ({ id: n.id, x: n.x, y: n.y, width: n.width, height: n.height })), null);
		else {
			// A page's top level: a card of its own below the lowest one.
			const size = this.canvas.config.defaultTextNodeDimensions;
			const low = cells.reduce<CanvasNodeLike | null>((a, n) => (!a || n.y + n.height > a.y + a.height ? n : a), null);
			mutate(this.ctx, this.canvas, () => {
				const card = this.canvas.createTextNode({ pos: low ? { x: low.x, y: low.y + low.height + 30 } : { x: 0, y: 0 }, size, save: false, focus: false });
				if (this.level.page) this.ctx.data.node(card).set({ page: this.level.page });
				copyCardStyle(this.ctx, last, card);
				created = card;
			});
		}
		if (!created) return;
		this.render(true);
		this.edit((created as CanvasNodeLike).id, true);
	}

	/**
	 * The handle at a cell's bottom-right corner (real size): drag it to make the card bigger or
	 * smaller. The cell follows live; the board card takes the size on release (one undo step).
	 */
	private addResizer(cell: HTMLElement, card: HTMLElement, node: CanvasNodeLike): void {
		const handle = cell.createEl("button", { cls: "clickable-icon opc-toc-resize", attr: { "aria-label": this.ctx.t("presentation.columns.resize") } });
		setIcon(handle, "move-diagonal-2");
		let drag: { id: number; x: number; y: number; size: { width: number; height: number } } | null = null;
		handle.addEventListener("pointerdown", (e) => {
			e.preventDefault();
			e.stopPropagation();
			drag = { id: e.pointerId, x: e.clientX, y: e.clientY, size: { width: node.width, height: node.height } };
			try {
				handle.setPointerCapture(e.pointerId);
			} catch {
				// Synthetic pointers can't be captured; the drag still follows over the handle.
			}
			cell.addClass("is-resizing");
		});
		handle.addEventListener("pointermove", (e) => {
			if (!drag || e.pointerId !== drag.id) return;
			e.preventDefault();
			e.stopPropagation();
			// A card scaled in the Infinite paper is shown at its own size (u times its board size).
			const u = unscale(this.ctx, node);
			const k = (this.view.zoom || 1) * u;
			const min = MIN_CARD / u;
			const round = (v: number) => (u === 1 ? Math.round(v) : v);
			drag.size = { width: Math.max(min, round(node.width + (e.clientX - drag.x) / k)), height: Math.max(min, round(node.height + (e.clientY - drag.y) / k)) };
			card.setCssProps({ "--opc-card-width": `${drag.size.width * u}px`, "--opc-card-height": `${drag.size.height * u}px` });
			card.querySelector<HTMLElement>(":scope > .opc-columns-replica")?.setCssProps({ "--canvas-node-width": `${drag.size.width * u}px`, "--canvas-node-height": `${drag.size.height * u}px` });
		});
		const end = (e: PointerEvent) => {
			if (!drag || e.pointerId !== drag.id) return;
			e.stopPropagation();
			const size = drag.size;
			drag = null;
			cell.removeClass("is-resizing");
			// Only a real change (a resize to the same size is not free, see CLAUDE.md).
			if (size.width === node.width && size.height === node.height) return;
			const ok = this.sizeCards(node, size, this.picked.has(node.id) ? [...this.picked] : [node.id]);
			if (!ok) new Notice(this.ctx.t("presentation.columns.saveFailed"));
		};
		handle.addEventListener("pointerup", end);
		handle.addEventListener("pointercancel", end);
	}

	/** `node` takes `size`; the others in `ids` grow or shrink by the same share. One undo step. */
	private sizeCards(node: CanvasNodeLike, size: { width: number; height: number }, ids: readonly string[]): boolean {
		const kw = size.width / node.width;
		const kh = size.height / node.height;
		return mutate(this.ctx, this.canvas, () => {
			for (const id of ids) {
				const n = this.canvas.nodes.get(id);
				if (!n || nodeType(n) === "group") continue;
				const min = MIN_CARD / unscale(this.ctx, n);
				const to = n === node ? size : { width: Math.max(min, n.width * kw), height: Math.max(min, n.height * kh) };
				if (to.width === n.width && to.height === n.height) continue;
				n.moveAndResize({ x: n.x, y: n.y, ...to });
				// Sized by hand: the card no longer fits itself to its text (as after a resize on the board).
				this.ctx.data.node(n).set({ autoResize: undefined, autoWidth: undefined, autoFit: undefined, autoWrap: undefined, sizedByHand: true });
			}
		});
	}

	/** The picked cards made bigger or smaller together. */
	resizePicked(k: number): void {
		const node = [...this.picked].map((id) => this.canvas.nodes.get(id)).find((n) => !!n && nodeType(n) !== "group");
		if (!node || !this.editable()) return;
		const min = MIN_CARD / unscale(this.ctx, node);
		if (this.sizeCards(node, { width: Math.max(min, Math.round(node.width * k)), height: Math.max(min, Math.round(node.height * k)) }, [...this.picked])) this.render(true);
	}

	/**
	 * Long text wraps at the grid's widest row: a card wider than every row of several cells is
	 * drawn narrower (its text wraps, it grows in height). The board card keeps its size.
	 */
	private wrapLong(): void {
		if (this.forcedActual) return;
		for (const grid of this.gridsHere()) this.wrapLongIn(grid);
	}

	/** The grids at this view's own scale (the zoom grid's other levels have theirs, see zgTidy). */
	private gridsHere(): HTMLElement[] {
		return Array.from(this.zoomEl.querySelectorAll<HTMLElement>(".opc-toc-grid")).filter((g) => this.kind !== "zoom" || this.sheet.contains(g));
	}

	private wrapLongIn(grid: HTMLElement, k = this.view.zoom || 1): void {
		for (const c of Array.from(grid.querySelectorAll<HTMLElement>(".opc-toc-card.is-wrapped"))) c.removeClass("is-wrapped");
		const rows = Array.from(grid.querySelectorAll<HTMLElement>(":scope > .opc-toc-row"));
		const widthOf = (row: HTMLElement) => {
			const blocks = Array.from(row.querySelectorAll<HTMLElement>(":scope > .opc-toc-block"));
			if (!blocks.length) return 0;
			return (blocks[blocks.length - 1]!.getBoundingClientRect().right - blocks[0]!.getBoundingClientRect().left) / k;
		};
		let limit = 0;
		for (const row of rows) if (row.querySelectorAll(".opc-toc-cell:not(.is-sep)").length > 1) limit = Math.max(limit, widthOf(row));
		if (!limit) return;
		for (const row of rows) {
			const excess = widthOf(row) - limit;
			if (excess <= 1) continue;
			const widest = Array.from(row.querySelectorAll<HTMLElement>(".opc-toc-card")).reduce<HTMLElement | null>((a, c) => (!a || c.offsetWidth > a.offsetWidth ? c : a), null);
			if (!widest) continue;
			const w = Math.max(MIN_WRAP, Math.round(widest.offsetWidth - excess));
			if (w >= widest.offsetWidth) continue;
			widest.addClass("is-wrapped");
			widest.setCssProps({ "--opc-wrap-width": `${w}px` });
		}
	}

	// ---------- lasso: pick cells, then cut, copy, paste, look, delete ----------

	/** Turns the lasso on or off (it stays on until turned off; a tool turns it off). */
	private toggleSelect(): void {
		this.selecting = !this.selecting;
		if (this.selecting) {
			this.endTool();
			this.tool = null;
			this.forcedActual = false;
			this.el.removeClass("has-tool");
		} else this.picked.clear();
		this.el.toggleClass("is-selecting", this.selecting);
		this.render(true);
	}

	/** A tap with the lasso on: picks the cell or drops it again; a tap beside the cells clears the picks. */
	private pick(cell: string | null): void {
		if (cell && isSep(cell)) return;
		if (!cell) this.picked.clear();
		else if (this.picked.has(cell)) this.picked.delete(cell);
		else this.picked.add(cell);
		this.render(true);
	}

	private startLasso(x: number, y: number): void {
		this.dropLasso();
		const ns = "http://www.w3.org/2000/svg";
		const svg = this.el.doc.createElementNS(ns, "svg");
		svg.addClass("opc-toc-lasso");
		const line = this.el.doc.createElementNS(ns, "polyline");
		svg.appendChild(line);
		this.el.appendChild(svg);
		this.lassoPath = { points: [{ x, y }], svg, line };
		this.moveLasso(x, y);
	}

	private moveLasso(x: number, y: number): void {
		const l = this.lassoPath;
		if (!l) return;
		l.points.push({ x, y });
		const r = this.el.getBoundingClientRect();
		l.line.setAttribute("points", l.points.map((p) => `${Math.round(p.x - r.left)},${Math.round(p.y - r.top)}`).join(" "));
	}

	/** The cells whose middle is inside the lasso join the picks. */
	private endLasso(): void {
		const l = this.lassoPath;
		this.dropLasso();
		if (!l || l.points.length < 3) return;
		this.pickLasso(l.points);
		this.render(true);
		// The menu of what was picked, where the lasso ended (setting, on by default).
		const first = [...this.picked][0];
		const end = l.points[l.points.length - 1]!;
		if (first && this.options().lassoMenu !== false) this.cardMenu(first, end.x, end.y);
	}

	private pickLasso(points: readonly { x: number; y: number }[]): void {
		for (const cell of Array.from(this.sheet.querySelectorAll<HTMLElement>(".opc-toc-cell[data-id]"))) {
			const id = cell.dataset.id!;
			if (isSep(id)) continue;
			const r = cell.getBoundingClientRect();
			if (inPolygon({ x: r.left + r.width / 2, y: r.top + r.height / 2 }, [...points])) this.picked.add(id);
		}
	}

	private dropLasso(): void {
		this.lassoPath?.svg.remove();
		this.lassoPath = null;
	}

	/** Right click on a card: its menu (as a long press with a finger or the pen). */
	private onContext = (evt: MouseEvent) => {
		const cell = (evt.target as HTMLElement).closest<HTMLElement>(".opc-toc-cell")?.dataset.id;
		if (!cell || isSep(cell) || !this.editable()) return;
		evt.preventDefault();
		evt.stopPropagation();
		this.cardMenu(cell, evt.clientX, evt.clientY);
	};

	/**
	 * The menu of a card and the cells picked with it: cut, copy, paste next to it or inside it
	 * (as its children), background, border, text size, font, delete.
	 */
	private cardMenu(cell: string, x: number, y: number): Menu | null {
		if (!this.editable()) return null;
		const ids = (this.picked.has(cell) ? [...this.picked] : [cell]).filter((id) => !isSep(id) && this.canvas.nodes.has(id));
		const target = this.canvas.nodes.get(cell);
		if (!target || !ids.length) return null;
		return showCardMenu(
			{
				ctx: this.ctx,
				canvas: this.canvas,
				el: this.el,
				palette: () => this.options().palette,
				keepColor: (hex) => this.keepColor(hex),
				levelParent: () => (this.level.parent ? (this.canvas.nodes.get(this.level.parent) ?? null) : null),
				// Next to a card: in its group and sub-group in this grid, right below it.
				placePasted: (placed, inside) => {
					if (inside) return;
					const root = this.ctx.data.root(this.canvas);
					const key = tocKey(this.level);
					const all = { ...(root.get().tocLayouts ?? {}) };
					const pasted = placed.map((n) => n.id);
					const next = insertCells(withoutCells(all[key] ?? this.arrangement, new Set(pasted)), pasted, cell);
					const before = all[key];
					all[key] = next;
					root.set({ tocLayouts: all });
					if (namedGroups(next).size) syncBoard(this.canvas, next, before);
				},
				done: () => {
					this.picked.clear();
					this.render(true);
				},
				// Free layout only: the arrangement is where groups live.
				...(this.options().mode === "free" && !this.locked() ? { group: (cells: string[]) => this.save(groupCells(this.arrangement, cells, this.children, `g-${Date.now().toString(36)}`)) } : {}),
			},
			ids,
			target,
			x,
			y,
		);
	}

	// ---------- tools: pen, highlighter, text color ----------

	/** The tools offered here (by the modules that are on; none on a read-only board). */
	private tools(): ColumnTool[] {
		if (!this.editable()) return [];
		const out: ColumnTool[] = [];
		if (inkHost.api) out.push("ink");
		if (marksHost.api) out.push("highlight", "color");
		return out;
	}

	/** A tool button: turns the tool on (or off, when it is on). The same ink and marks as on the board. */
	private useTool(tool: ColumnTool): void {
		// Tools are exclusive: a tool ends the lasso.
		if (this.selecting) {
			this.selecting = false;
			this.picked.clear();
			this.el.removeClass("is-selecting");
		}
		const was = this.tool;
		this.endTool();
		if (was === tool) return this.toolChanged();
		this.tool = tool;
		const ended = () => {
			if (this.tool !== tool) return;
			this.tool = null;
			this.toolChanged();
		};
		this.toolChanged();
		if (tool === "ink") inkHost.api?.start(this.canvas, this.inkSurface(), ended);
		else marksHost.api?.start(this.canvas, tool satisfies MarkMode, this.markSurface(), ended);
		// A tool that could not start (a read-only board): nothing is on.
		if (tool === "ink" ? !inkHost.api?.active(this.canvas) : !marksHost.api?.active(this.canvas)) ended();
		else {
			this.clearToolBar();
			this.ctx.events.emit("toc-tool", this.canvas, tool);
		}
	}

	/** The tool's bar (top of the view) must not hide the box's title: the sheet moves down below it. */
	private clearToolBar(): void {
		const win = this.el.win;
		win.requestAnimationFrame(() => {
			const bar = this.el.querySelector<HTMLElement>(":scope > .opc-ink-toolbar, :scope > .opc-hl-bar");
			const head = this.sheet.querySelector<HTMLElement>(".opc-toc-head");
			if (!bar || !head) return;
			const below = bar.getBoundingClientRect().bottom + 8 - head.getBoundingClientRect().top;
			if (below <= 0) return;
			this.view = { ...this.view, y: this.view.y + below };
			this.applyView();
		});
	}

	private endTool(): void {
		const tool = this.tool;
		this.tool = null;
		if (tool === "ink") inkHost.api?.stop(this.canvas);
		else if (tool) marksHost.api?.stop(this.canvas);
	}

	/** Draws again for the tool now on: cells at their real size while the pen is on, no arranging. */
	private toolChanged(): void {
		this.forcedActual = this.tool === "ink" && !this.options().actualSize;
		this.el.toggleClass("has-tool", !!this.tool);
		this.render(true);
	}

	private cardEl(id: string): HTMLElement | null {
		// The current frame first, then the cascade's frames (above it and the child frames).
		const sel = `.opc-toc-card[data-id="${CSS.escape(id)}"]`;
		return this.sheet.querySelector<HTMLElement>(sel) ?? this.zoomEl.querySelector<HTMLElement>(sel);
	}

	/** The element of the view under a screen point, below the tools' overlays. */
	private underOverlays(x: number, y: number): HTMLElement | null {
		for (const el of this.el.doc.elementsFromPoint(x, y)) {
			if (!el.instanceOf(HTMLElement) || !this.el.contains(el)) continue;
			if (el.closest(TOOL_OVERLAYS) || el.closest(".opc-ink-preview")) continue;
			return el;
		}
		return null;
	}

	/** The cell shown at its board size under (or right next to) a screen point. */
	private actualCardAt(x: number, y: number): string | null {
		let best: { id: string; d: number } | null = null;
		// Every card shown at its size: the cascade's child frames too (11 Dec: the pen only panned there).
		for (const card of Array.from(this.zoomEl.querySelectorAll<HTMLElement>(".opc-toc-card.is-actual"))) {
			const r = card.getBoundingClientRect();
			const d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
			if (d <= INK_REACH && card.dataset.id && (!best || d < best.d)) best = { id: card.dataset.id, d };
		}
		return best?.id ?? null;
	}

	/** The board point a screen point over cell `id` stands for. */
	private toBoard(id: string, x: number, y: number): { x: number; y: number } | null {
		const node = this.canvas.nodes.get(id);
		const r = this.cardEl(id)?.getBoundingClientRect();
		if (!node || !r || !r.width) return null;
		const k = node.width / r.width;
		return { x: node.x + (x - r.left) * k, y: node.y + (y - r.top) * k };
	}

	/** The zoom and pan, to put back when a palm moved them before the pen came. */
	private viewState(): ViewState {
		return {
			get: () => ({ ...this.view }),
			set: (state) => {
				this.view = { ...(state as View) };
				this.applyView();
			},
		};
	}

	/**
	 * Where the pen draws here: on the cells at their board size, in board coordinates, into the
	 * same ink as on the board and in the column view (a stroke lands on the same words). Ink only.
	 */
	inkSurface(): InkSurface {
		return {
			host: this.el,
			inkOnly: true,
			toCanvas: (x, y, press) => {
				if (press) this.inkCard = this.lastInkCard = this.actualCardAt(x, y);
				const id = this.inkCard ?? this.actualCardAt(x, y);
				return id ? this.toBoard(id, x, y) : null;
			},
			scale: () => {
				const id = this.inkCard ?? "";
				const node = this.canvas.nodes.get(id);
				const r = this.cardEl(id)?.getBoundingClientRect();
				return node && r?.width ? r.width / node.width : this.view.zoom;
			},
			placePreview: (svg, layer, x, y) => {
				const id = this.inkCard ?? (Number.isFinite(x) ? this.actualCardAt(x, y) : null);
				const card = id ? this.cardEl(id) : null;
				const node = id ? this.canvas.nodes.get(id) : undefined;
				if (!card || !node) return;
				if (svg.parentElement !== card) card.appendChild(svg);
				// A card scaled in the Infinite paper shows u times its board size: so does its live stroke.
				const u = unscale(this.ctx, node);
				layer.setAttribute("transform", u === 1 ? `translate(${-node.x} ${-node.y})` : `scale(${u}) translate(${-node.x} ${-node.y})`);
				for (const el of Array.from(this.zoomEl.querySelectorAll(".opc-toc-cell.is-inking"))) el.removeClass("is-inking");
				card.closest(".opc-toc-cell")?.addClass("is-inking");
			},
			settled: () => new Promise<void>((resolve) => this.settleWaiters.push(resolve)),
			// Drawn on a cell: the ink belongs to that card, wherever the card goes later.
			card: () => this.lastInkCard,
			view: this.viewState(),
			pan: (dx, dy) => {
				this.view = { ...this.view, x: this.view.x + dx, y: this.view.y + dy };
				this.applyView();
			},
		};
	}

	/** Where the highlighter and the text color tool mark words here. */
	markSurface(): MarkSurface {
		return {
			host: this.el,
			view: this.viewState(),
			cardAt: (x, y) => {
				const hit = this.el.doc.elementFromPoint(x, y);
				const card = hit && this.zoomEl.contains(hit) ? hit.closest<HTMLElement>(".opc-toc-card") : null;
				const node = card?.dataset.id ? this.canvas.nodes.get(card.dataset.id) : undefined;
				if (!card || !node || card.hasClass("is-editing")) return null;
				const root = card.querySelector<HTMLElement>(".markdown-preview-sizer") ?? card.querySelector<HTMLElement>(".opc-columns-body");
				return root ? { node, root } : null;
			},
		};
	}

	/** Draws the cells' ink again (strokes added, erased or moved), nothing else. */
	refreshInk(): void {
		for (const card of Array.from(this.zoomEl.querySelectorAll<HTMLElement>(".opc-toc-card.is-actual, .opc-toc-card.is-drawing"))) {
			const node = card.dataset.id ? this.canvas.nodes.get(card.dataset.id) : undefined;
			if (!node) continue;
			card.querySelector(".opc-columns-ink")?.remove();
			this.faces.drawInk(card, node, card.hasClass("is-drawing"));
			// The pen's live preview stays on top.
			const preview = card.querySelector(":scope > svg.opc-ink-preview");
			if (preview) card.appendChild(preview);
		}
		this.settle();
	}

	/** Committed ink is in the DOM now: resolve those waiting once it is painted. */
	private settle(): void {
		if (!this.settleWaiters.length) return;
		const waiting = this.settleWaiters;
		this.settleWaiters = [];
		const win = this.el.win;
		win.requestAnimationFrame(() => win.requestAnimationFrame(() => waiting.forEach((f) => f())));
	}

	// ---------- editing ----------

	/** Edits a text card in its cell; the change goes to the board card (one undo step). */
	edit(id: string, fresh = false): void {
		const node = this.canvas.nodes.get(id);
		const card = this.sheet.querySelector<HTMLElement>(`.opc-toc-card[data-id="${CSS.escape(id)}"]`);
		if (!node || !card || nodeType(node) !== "text" || this.editing || !this.editable()) return;
		const before = node.text ?? "";
		// (A drawing in the card is an SVG, which has no hide().)
		for (const c of Array.from(card.children)) (c as HTMLElement | SVGElement).style.display = "none";
		card.addClass("is-editing");
		const input = card.createEl("textarea", { cls: "opc-columns-editor", attr: { dir: "auto", rows: "2" } });
		input.value = before;
		const fit = () => {
			input.setCssProps({ height: "auto" });
			input.setCssProps({ height: `${input.scrollHeight + 2}px` });
		};
		let cancelled = false;
		input.addEventListener("input", fit);
		input.addEventListener("pointerdown", (e) => e.stopPropagation());
		input.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (this.ctx.isShortcut("edit.cancel", e)) {
				cancelled = true;
				input.blur();
			} else if (this.ctx.isShortcut("edit.save", e)) input.blur();
		});
		input.addEventListener("blur", () => {
			this.editing = null;
			// A card just added stays even when left empty (it can be written on with the pen).
			void fresh;
			if (!cancelled && input.value !== before) {
				const ok = mutate(this.ctx, this.canvas, () => node.setData({ ...node.getData(), text: input.value }));
				if (!ok) new Notice(this.ctx.t("presentation.columns.saveFailed"));
			}
			this.render(true);
		});
		this.editing = input;
		input.focus();
		fit();
	}
}

/**
 * The table of contents on each canvas: opening and closing it, following the board's changes
 * and its pages, keys (Esc closes, Backspace goes up a level).
 */
export function enableToc(ctx: ModuleContext<object>, options: () => TocOptions, setOptions: (patch: Partial<TocOptions>) => void, beforeOpen: (canvas: CanvasLike) => void) {
	/** The grid of each canvas (its first pane). */
	const views = new Map<CanvasLike, TocView>();
	/** Panes: the other panes of a canvas's grid, the layout and the lines between panes. */
	const paneSets = new Map<CanvasLike, PaneSet>();

	/** Every grid view of a canvas: the first pane, then the others. */
	const allOf = (canvas: CanvasLike): TocView[] => {
		const first = views.get(canvas);
		return first ? [first, ...(paneSets.get(canvas)?.views ?? [])] : [];
	};
	/** The pane last touched (keys, reveal), else the first. */
	const activeOf = (canvas: CanvasLike): TocView | undefined => {
		const set = paneSets.get(canvas);
		const all = allOf(canvas);
		return (set && all[set.active]) ?? all[0];
	};

	const removePanes = (canvas: CanvasLike) => {
		const set = paneSets.get(canvas);
		if (!set) return;
		paneSets.delete(canvas);
		for (const v of set.views) v.destroy();
		for (const d of set.lines) d.remove();
		set.stop();
	};

	const close = (canvas: CanvasLike) => {
		const view = views.get(canvas);
		if (!view) return;
		removePanes(canvas);
		views.delete(canvas);
		view.destroy();
		canvas.wrapperEl.removeClass("opc-in-toc");
		ctx.events.emit("toc-closed", canvas);
	};

	// ---------- panes ----------

	const paneKey = (canvas: CanvasLike) => `opc-toc-panes|${ctx.app.vault.getName()}|${canvas.view.file?.path ?? ""}`;
	const loadPanes = (canvas: CanvasLike): StoredPanes | null => {
		if (inPanel(canvas)) return null;
		try {
			const raw = JSON.parse(window.localStorage.getItem(paneKey(canvas)) ?? "null") as Partial<StoredPanes> | null;
			if (!raw || !isPaneLayout(raw.layout)) return null;
			const levels = Array.isArray(raw.levels) ? raw.levels.filter((l): l is Level => !!l && typeof l.page === "string" && typeof l.parent === "string") : [];
			return { layout: raw.layout, splits: Array.isArray(raw.splits) ? raw.splits.map(Number) : [], levels };
		} catch {
			return null;
		}
	};
	const storePanes = (canvas: CanvasLike) => {
		if (inPanel(canvas)) return;
		const set = paneSets.get(canvas);
		try {
			if (!set || set.layout === "1") window.localStorage.removeItem(paneKey(canvas));
			else window.localStorage.setItem(paneKey(canvas), JSON.stringify({ layout: set.layout, splits: set.splits, levels: allOf(canvas).map((v) => v.shownLevel()) } satisfies StoredPanes));
		} catch {
			// Storage full or blocked: the panes just aren't remembered.
		}
	};

	/** Places every pane and the lines between them. */
	const placePanes = (canvas: CanvasLike) => {
		const set = paneSets.get(canvas);
		const all = allOf(canvas);
		if (!set) {
			all[0]?.place(null);
			return;
		}
		const rects = paneRects(set.layout, set.splits);
		all.forEach((v, i) => v.place(rects[i] ?? null, i === set.active));
		for (const d of set.lines) d.remove();
		set.lines = paneDividers(set.layout, set.splits).map((div) => {
			const line = canvas.wrapperEl.createDiv({ cls: `opc-toc-pane-line is-${div.axis}` });
			const pct = (v: number) => `${(v * 100).toFixed(3)}%`;
			line.setCssStyles({ left: pct(div.x), top: pct(div.y), width: div.axis === "x" ? "" : pct(div.w), height: div.axis === "y" ? "" : pct(div.h) });
			line.addEventListener("pointerdown", (e) => {
				e.preventDefault();
				e.stopPropagation();
				try {
					line.setPointerCapture(e.pointerId);
				} catch {
					// Synthetic pointers can't be captured.
				}
				line.addClass("is-dragging");
				const box = canvas.wrapperEl.getBoundingClientRect();
				const move = (ev: PointerEvent) => {
					const at = div.axis === "x" ? (ev.clientX - box.left) / Math.max(1, box.width) : (ev.clientY - box.top) / Math.max(1, box.height);
					set.splits = moveSplit(set.layout, set.splits, div.split, at);
					const rects = paneRects(set.layout, set.splits);
					allOf(canvas).forEach((v, i) => v.place(rects[i] ?? null, i === set.active));
					const next = paneDividers(set.layout, set.splits)[set.lines.indexOf(line)];
					if (next) line.setCssStyles({ left: pct(next.x), top: pct(next.y), width: next.axis === "x" ? "" : pct(next.w), height: next.axis === "y" ? "" : pct(next.h) });
				};
				const up = () => {
					line.removeEventListener("pointermove", move);
					line.removeEventListener("pointerup", up);
					line.removeEventListener("pointercancel", up);
					line.removeClass("is-dragging");
					placePanes(canvas);
					storePanes(canvas);
				};
				line.addEventListener("pointermove", move);
				line.addEventListener("pointerup", up);
				line.addEventListener("pointercancel", up);
			});
			return line;
		});
	};

	/** The pane under a point, for cells dragged out of `from`. */
	const paneAt = (canvas: CanvasLike) => (x: number, y: number, from: TocView): TocView | null => {
		if (!paneSets.has(canvas)) return null;
		for (const v of allOf(canvas)) {
			if (v === from) continue;
			const r = v.element().getBoundingClientRect();
			if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return v;
		}
		return null;
	};

	/** A grid view of `canvas` wired for panes (the first pane or another). */
	const wire = (canvas: CanvasLike, view: TocView) => {
		view.paneAt = paneAt(canvas);
		view.panesMenu = (at) => panesMenu(canvas, at);
		// The pane touched last is the one keys and the pages bar act on.
		view.element().addEventListener(
			"pointerdown",
			() => {
				const set = paneSets.get(canvas);
				if (!set) return;
				const i = allOf(canvas).indexOf(view);
				if (i < 0 || i === set.active) return;
				set.active = i;
				allOf(canvas).forEach((v, k) => v.element().toggleClass("is-active-pane", k === i));
			},
			true,
		);
		return view;
	};

	/** Shows the grid in `layout` (one pane: the panes close). New panes open at the level of the active one. */
	const setLayout = (canvas: CanvasLike, layout: PaneLayout, stored?: StoredPanes) => {
		const first = views.get(canvas);
		if (!first) return;
		if (layout === "1") {
			removePanes(canvas);
			first.place(null);
			storePanes(canvas);
			first.refresh();
			return;
		}
		let set = paneSets.get(canvas);
		if (!set) {
			const stop = () => undefined;
			set = { layout, splits: defaultSplits(layout), views: [], lines: [], active: 0, stop };
			paneSets.set(canvas, set);
		}
		const from = (activeOf(canvas) ?? first).shownLevel();
		if (set.layout !== layout) set.splits = defaultSplits(layout);
		set.layout = layout;
		if (stored) set.splits = clampSplits(layout, stored.splits);
		const want = paneCount(layout) - 1;
		while (set.views.length > want) set.views.pop()?.destroy();
		while (set.views.length < want) {
			const level = stored?.levels[set.views.length + 1];
			const start = level && validLevel(canvas, level) ? level : from;
			set.views.push(wire(canvas, new TocView(ctx.app, ctx, canvas, options, setOptions, () => close(canvas), start, views.get(canvas)?.kind ?? "classic")));
		}
		if (set.active >= paneCount(layout)) set.active = 0;
		placePanes(canvas);
		storePanes(canvas);
		ctx.events.emit("toc-panes", canvas, layout);
	};

	/** A stored level still exists (its card is on the board, on its page). */
	const validLevel = (canvas: CanvasLike, level: Level) => !level.parent || canvas.nodes.has(level.parent);

	const panesMenu = (canvas: CanvasLike, at: { x: number; y: number }) => showPanesMenu((k) => ctx.t(k), paneSets.get(canvas)?.layout ?? "1", at, (layout) => setLayout(canvas, layout));

	const open = (canvas: CanvasLike, from?: CanvasNodeLike, kind: TocKind = "classic", level?: string) => {
		if (views.has(canvas)) return;
		beforeOpen(canvas);
		const page = pagesHost.api?.current(canvas) ?? "";
		const { nodes, edges } = mapModel(ctx, canvas, page);
		const picked = from ?? [...canvas.selection].find((i): i is CanvasNodeLike => "nodeEl" in i);
		let parent = "";
		if (picked && nodes.has(picked.id)) {
			// A card with children: its grid; else the grid it is a cell of.
			parent = edges.some((e) => e.from === picked.id) && !nameBox(canvas, picked.id) ? picked.id : (treeParent(nodes, edges, picked.id, new Map()) ?? "");
			// A named group's box is shown inside its parent's frame.
			for (let i = 0; parent && nameBox(canvas, parent) && i < 64; i++) parent = treeParent(nodes, edges, parent, new Map()) ?? "";
		}
		if (level && nodes.has(level)) parent = level;
		canvas.deselectAll();
		canvas.wrapperEl.addClass("opc-in-toc");
		try {
			views.set(canvas, wire(canvas, new TocView(ctx.app, ctx, canvas, options, setOptions, () => close(canvas), { page, parent }, kind)));
		} catch (e) {
			// The grid could not be built: the board stays usable (its bars were hidden for good, 10 Dec).
			canvas.wrapperEl.removeClass("opc-in-toc");
			canvas.wrapperEl.querySelectorAll(":scope > .opc-toc").forEach((el) => el.remove());
			logError("[overpowered-canvas] grid: open", e);
			return;
		}
		// The panes this note had last time (on this device), the first one at the level just opened.
		const stored = loadPanes(canvas);
		if (stored && stored.layout !== "1") setLayout(canvas, stored.layout, stored);
		canvasModes.changed(canvas);
	};
	ctx.register(
		canvasModes.register({
			id: "grid",
			rank: 1,
			state: (canvas) => {
				const v = activeOf(canvas);
				return v ? { kind: v.kind, ...v.shownLevel(), view: v.shownView() } : null;
			},
			open: (canvas, s) => {
				const parent = typeof s.parent === "string" ? s.parent : "";
				open(canvas, undefined, s.kind === "zoom" ? "zoom" : "classic", parent && canvas.nodes.has(parent) ? parent : undefined);
				if (!paneSets.has(canvas) && (!parent || canvas.nodes.has(parent))) views.get(canvas)?.showView(s.view as object | undefined);
			},
		}),
	);

	const toggle = (canvas: CanvasLike) => (views.has(canvas) ? close(canvas) : open(canvas));
	/** Session 10: the zoom grid on or off (the classic grid, if open, gives way to it). */
	const toggleZoom = (canvas: CanvasLike) => {
		const was = views.get(canvas)?.kind;
		if (was) close(canvas);
		if (was !== "zoom") open(canvas, undefined, "zoom");
	};

	// A board marked as showing the grid while no grid is open hides its bars for good (10 Dec):
	// put right whenever the workspace changes.
	const heal = () => {
		for (const canvas of ctx.canvases()) {
			if (!canvas.wrapperEl.hasClass("opc-in-toc") || views.has(canvas)) continue;
			canvas.wrapperEl.removeClass("opc-in-toc");
			logError("[overpowered-canvas] grid: the board was marked as in the grid with no grid open; its bars are back", new Error("stale opc-in-toc"));
		}
	};
	ctx.registerEvent(ctx.app.workspace.on("active-leaf-change", heal));
	ctx.registerEvent(ctx.app.workspace.on("layout-change", heal));
	ctx.registerInterval(window.setInterval(heal, 3000));

	// Blocks dragged from a note or the drawer can land in an open grid.
	const target = (x: number, y: number): ViewSpot | null => {
		for (const canvas of views.keys())
			for (const view of allOf(canvas)) {
				const spot = view.spotAt(x, y);
				if (spot) return spot;
			}
		return embeddedSpot(x, y);
	};
	viewTargets.add(target);
	ctx.register(() => viewTargets.delete(target));

	const schedule = (canvas: CanvasLike) => allOf(canvas).forEach((v) => v.schedule());
	// Ink changes only draw the ink again (fast, the pen's stroke stays until it shows); the rest redraws.
	const isInk = (node: CanvasNodeLike) => ctx.data.node(node).get().kind === "ink";
	const changed = (node: CanvasNodeLike) => (isInk(node) ? allOf(node.canvas).forEach((v) => v.scheduleInk()) : schedule(node.canvas));
	ctx.on("node-set-data", changed);
	ctx.on("node-extra-change", changed);
	ctx.on("node-added", changed);
	ctx.on("node-removed", changed);
	ctx.on("node-moved", (node) => {
		if (isInk(node)) allOf(node.canvas).forEach((v) => v.scheduleInk());
	});
	ctx.on("edge-added", (edge) => schedule(edge.canvas));
	ctx.on("edge-removed", (edge) => schedule(edge.canvas));
	ctx.on("history-apply", schedule);
	ctx.on("selection-change", (canvas) => {
		if (views.has(canvas) && canvas.selection.size) queueMicrotask(() => canvas.deselectAll());
	});
	ctx.on("data-load", close);
	const workspace = ctx.app.workspace as unknown as { on(name: string, cb: (canvas: CanvasLike, page: string) => void): EventRef };
	ctx.registerEvent(workspace.on("overpowered-canvas:page-shown", (canvas, page) => activeOf(canvas)?.pageShown(page)));

	ctx.onCanvas((canvas) => {
		const win = canvas.wrapperEl.win;
		const onKey = (evt: KeyboardEvent) => {
			const view = activeOf(canvas);
			if (!view || ctx.activeCanvas() !== canvas || allOf(canvas).some((v) => v.isEditing())) return;
			if ((evt.target as HTMLElement | null)?.closest?.("textarea, input, [contenteditable=true]")) return;
			// Esc with a tool on ends the tool (the tool handles it), not the view.
			if (evt.key === "Escape" && view.hasTool()) return;
			const mod = evt.ctrlKey || evt.metaKey;
			if (evt.key === "Escape") close(canvas);
			else if (evt.key === "Backspace") view.back();
			else if (mod && evt.key.toLowerCase() === "z") view.undo(evt.shiftKey);
			else if (mod && evt.key.toLowerCase() === "y") view.undo(true);
			else return;
			evt.preventDefault();
			evt.stopPropagation();
		};
		win.addEventListener("keydown", onKey, true);
		return () => {
			win.removeEventListener("keydown", onKey, true);
			close(canvas);
		};
	});
	ctx.register(() => {
		for (const canvas of [...views.keys()]) close(canvas);
	});

	return {
		open,
		close,
		toggle,
		toggleZoom,
		kindOf: (canvas: CanvasLike): TocKind | null => views.get(canvas)?.kind ?? null,
		isOpen: (canvas: CanvasLike) => views.has(canvas),
		/** Shows a card in the open grid of its canvas (its frame, the card flashing); false when no grid is open. */
		reveal: (canvas: CanvasLike, id: string) => activeOf(canvas)?.revealCard(id) ?? false,
		toggleLock: (canvas: CanvasLike) => activeOf(canvas)?.toggleLock(),
		refresh: () => views.forEach((_, canvas) => allOf(canvas).forEach((v) => v.refresh())),
		/** Panes: shows the grid of `canvas` in a layout (opening the grid first if needed). */
		setLayout: (canvas: CanvasLike, layout: PaneLayout) => {
			if (!views.has(canvas)) open(canvas);
			setLayout(canvas, layout);
		},
		layoutOf: (canvas: CanvasLike): PaneLayout => paneSets.get(canvas)?.layout ?? "1",
	};
}

/**
 * Moves `ids` (with their branches) down on the board until the box around them, with room for
 * named group boxes, is clear of every other card. Run inside the caller's undo step.
 */
function clearOf(canvas: CanvasLike, ids: readonly string[]): void {
	const ROOM = 72;
	const edges = [...canvas.edges.values()].map((e) => ({ from: e.from.node.id, to: e.to.node.id }));
	const moving = new Set<string>();
	const add = (id: string) => {
		if (moving.has(id)) return;
		moving.add(id);
		for (const e of edges) if (e.from === id) add(e.to);
	};
	for (const id of ids) add(id);
	const nodes = [...moving].map((id) => canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n);
	if (!nodes.length) return;
	const others = [...canvas.nodes.values()].filter((n) => !moving.has(n.id) && nodeType(n) !== "group");
	for (let round = 0; round < 8; round++) {
		const minX = Math.min(...nodes.map((n) => n.x)) - ROOM;
		const minY = Math.min(...nodes.map((n) => n.y)) - ROOM;
		const maxX = Math.max(...nodes.map((n) => n.x + n.width)) + ROOM;
		const maxY = Math.max(...nodes.map((n) => n.y + n.height)) + ROOM;
		const hit = others.filter((o) => o.x < maxX && o.x + o.width > minX && o.y < maxY && o.y + o.height > minY);
		if (!hit.length) return;
		const dy = Math.max(...hit.map((o) => o.y + o.height)) + ROOM - minY;
		if (dy <= 0) return;
		for (const n of nodes) n.moveTo({ x: n.x, y: Math.round(n.y + dy) });
	}
}

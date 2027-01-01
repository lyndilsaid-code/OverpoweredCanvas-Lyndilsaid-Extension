import { cardCarryHost } from "../../core/card-carry";
import { ZoomInto } from "./zoom-into";
import { Component, Keymap, Notice, setIcon, type App, type Menu } from "obsidian";
import { inPolygon } from "../../geometry/ink";
import { showCardMenu } from "./card-menu";
import { autoResizeHost } from "../auto-resize/api";
import { logError } from "../../core/log";
import type { ModuleContext } from "../../core/module";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import type { InkSurface } from "../drawing/api";
import { nodeType } from "../shared";
import type { MarkSurface } from "../text-highlight/api";
import type { ViewState } from "../../ui/palm-guard";
import { CardFaces, unscale } from "./card-face";
import { barButtonsHost } from "../bar-buttons/api";
import { plainTitle } from "../../ui/title-text";
import { gridOptionsHost } from "./api";
import { COLUMN_WAYS, ColumnGrids, SmallGrids, EXTRA_WAYS, threes, WAY_ICONS, type ColumnWay } from "./column-grid";
import { ColumnStudy } from "./column-study";
import { cardBeside, DropZones, dropPlace, inSmallGrid, smallCellAt } from "./column-drop";
import type { Place } from "../../ui/place-signs";
import { studyHost } from "./study-host";
import { columnClips, columnPositions, fitBox, keepZoom, zoomAround, type Box, type View } from "./column-layout";

export { firstStrongDir, wrapBlocks } from "./card-face";

export interface Column {
	ids: string[];
	/** The card of this column on the way to the current one; "" in the children's column. */
	active: string;
}

export interface ColumnOptions {
	/** Card text size in px; 0 = as the canvas shows its cards (its CSS classes included). */
	fontSize: number;
	/** Widest a card gets (text wraps), unless cards keep their size on the board. */
	width: number;
	/** Cards at their size on the board, with the ink drawn on them. */
	actualSize: boolean;
	/**
	 * Top to bottom: the root on top, each level a row of cards below the one before (read like
	 * a text). Otherwise left to right, each level a column.
	 */
	vertical: boolean;
	/** Longest card (px; 0 = no limit): taller cards (columns) or wider ones (rows) are cut there, except the current one. */
	maxHeight: number;
	/** Space (px) between where a column is cut and the next column. */
	cutGap: number;
	/** The children of the card in hand (and the mother of the one in hand) in full color. */
	bright: boolean;
	/** The sign that shows the children of the card in hand as a grid. */
	gridSign: boolean;
	/** How the levels are built: in a line, the last as a grid… */
	ways: ColumnWay;
	/** In a grid the cards are its cells; off: each card with its own box inside its cell. */
	cells: boolean;
	/** How wide the small grid attached to a card is, in hundredths of the card. */
	small: number;
}

/** A tool of the column view: drawing, the highlighter, the text color tool. */
export type ColumnTool = "ink" | "highlight" | "color";

export interface ColumnHost {
	/** A card was tapped. */
	open(id: string): void;
	/** A scroll over the columns. */
	sibling(delta: number): void;
	options(): ColumnOptions;
	/** A card's text was edited here: write it to the canvas. */
	save(id: string, text: string): boolean;
	/** Cards can be added and edited (the board is not read-only). */
	editable(): boolean;
	/** Adds a child of the current card, or a sibling after it. */
	add(kind: "child" | "sibling"): void;
	/** A card just added here was left empty: take it away. */
	discard(id: string): void;
	/** The tools offered (by the modules that are on). */
	tools(): ColumnTool[];
	/** A tool button was pressed: turn it on (or off, when it is on). */
	useTool(tool: ColumnTool): void;
	/** A card was resized here (actual size): write its new size to the canvas. */
	resize(id: string, size: { width: number; height: number }): boolean;
	/** The orientation button: left to right ⇄ top to bottom. */
	flip(): void;
	/** The card a card hangs from on the map (null: a root). */
	parentOf(id: string): string | null;
	/** The page of the map a card is on. */
	pageOf(id: string): string;
	/** The children of any card, in order (the map is read once, for a whole drawing). */
	childrenOf(near: string): (id: string) => string[];
	/** Every card from `start` down (null: the whole map of the card `near`), mothers before their children. */
	outline(near: string, start: string | null): string[];
	/** The roots of that map and their children. */
	branches(near: string): string[];
	/** Cards moved with their branches: under `target`, beside it, or in a group with it. `grid`: on its cell in a small grid. False: that can't be. */
	move(ids: string[], target: string, place: Place, grid: boolean): boolean;
	/** The cards under `id`, at any depth. */
	below(id: string): string[];
	/** One of the view's own options was changed in its bar. */
	setOption(change: Partial<Pick<ColumnOptions, "bright" | "gridSign" | "ways" | "cells" | "small">>): void;
	/** Your own colors (shared with the grid). */
	palette(): readonly string[];
	/** Keeps a color picked among your own colors. */
	keepColor(hex: string): void;
	/** The menu of pane layouts, at a point (the view in panes). */
	panesMenu?(at: { x: number; y: number }): void;
}

const TOOL_ICONS: Record<ColumnTool, string> = { ink: "pen-tool", highlight: "highlighter", color: "baseline" };
const TOOL_LABELS = { ink: "drawing.command", highlight: "textHighlight.button", color: "textHighlight.color.button" } as const;
/** A card held (its menu open) comes along once the finger goes this far (px): less is a hand that is not still. */
const HELD_MOVE = 14;
/** A press held this long without moving opens the card's menu (finger or pen). */
const LONG_PRESS_MS = 550;
/** How near a card (screen px) a pen press still draws on it. */
const INK_REACH = 12;

/** Wheel distance that counts as one step along the siblings. */
const WHEEL_STEP = 60;
/** Inertial wheels keep sending events: at most one step in this time. */
const WHEEL_PAUSE = 160;
/** A press that moves farther than this is a drag, not a tap. */
const TAP_MOVE = 6;
/** Two taps on the same card within this time edit it. */
const DOUBLE_TAP_MS = 400;
/** Room between two columns, in px at zoom 1. */
/** How far a card wider than the card its next column continues from may reach before it is cut (px). */
const CUT_ROOM = 16;
/** Smallest card a resize leaves (board units). */
const MIN_CARD = 40;
/** Arrow keys on the resize handle: this many board units a press (Shift: five times). */
const KEY_STEP = 10;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;
/** Room (px) left round a grid brought into view. */
const FIT_MARGIN = 56;
/** Names of children written in a cell; the rest is a number. */
const MOST_NAMES = 8;
/** How tall a small grid attached to a card gets, as a share of its width across. */
const SMALL_TALL = 0.8;
/** A dragged card held this long over another one opens it: the levels go there. */
const OPEN_MS = 550;
/** After that the levels lie differently: nothing opens until the drag has gone this far (px). */
const OPEN_AGAIN = 14;
/** A drag this near an edge (px) moves the view that way, this much a frame. */
const EDGE = 48;
const EDGE_STEP = 9;
/** The overlays of the drawing tools and the highlighter / text color tool. */
export const TOOL_OVERLAYS = ".opc-ink-overlay, .opc-hl-overlay";

interface Placed {
	column: HTMLElement;
	/** The level shown as a grid. */
	grid: HTMLElement | null;
	/** The mother whose grid it is. */
	mother: string;
	/** The card the column is centered on (the way to the current card), if any. */
	card: HTMLElement | null;
	/** Width the next column is shifted by: the active card's in actual size, else the column's. */
	reach: number;
	width: number;
}

/**
 * The map as levels: left to right (each level a column, siblings stacked down it) or top to
 * bottom (each level a row, siblings side by side). One view, one layout: only the axes swap.
 */

/**
 * The map as columns: each ancestor's level to the left, the current card's siblings stacked in
 * the middle, its children to the right, centered on the card they belong to. Pinch or Ctrl/Cmd +
 * wheel zooms, a press-and-drag moves a column up or down (and the columns sideways), a tap on a
 * card goes there, a second tap edits it. The walk drives it.
 */
export class ColumnView {
	readonly el: HTMLElement;
	private readonly zoomEl: HTMLElement;
	private readonly track: HTMLElement;
	private component = new Component();
	private wheel = 0;
	private lastStep = 0;
	private placed: Placed[] = [];
	private middle = -1;
	/** Zoom and pan of the whole view (screen px). */
	private view: View = { zoom: 1, x: 0, y: 0 };
	/** Zoomed past the limit over a card: the Infinite paper goes on from there. */
	private readonly zoomInto: ZoomInto;
	/** Extra vertical shift of each column, from dragging it (px at zoom 1). */
	private shifts: number[] = [];
	private pointers = new Map<number, { x: number; y: number }>();
	private press: { id: number; x: number; y: number; column: number; moved: boolean; pinch: boolean; carried: string | null; title?: string; held?: { id: string; menu: Menu | null } } | null = null;
	private pinch: { dist: number; zoom: number } | null = null;
	/** The last tap on a card, for a second tap that edits it. */
	private lastTap = { id: "", at: 0 };
	/** A drag or pinch just ended: a click right after it is not a tap. */
	private swallowUntil = 0;
	private editing: { id: string; input: HTMLTextAreaElement } | null = null;
	private last: { columns: Column[]; current: string; path: string[] } | null = null;
	private readonly resizer: ResizeObserver;
	private readonly toolsEl: HTMLElement;
	/** The tool on, if any. */
	private tool: ColumnTool | null = null;
	/** Drawing shows every card at its size on the board, whatever the setting. */
	private forcedActual = false;
	/** The card a pen gesture draws on (from its press to its release). */
	private inkCard: string | null = null;
	/** The card of the last press, still known when its stroke is committed (`inkCard` is let go before). */
	private lastInkCard: string | null = null;
	/** Draws the cards (shared with the table of contents). */
	private readonly faces: CardFaces;
	/** Waiting for committed ink to show (see InkSurface.settled). */
	private settleWaiters: (() => void)[] = [];
	/** Levels run top to bottom (rows) instead of left to right (columns). */
	private vertical = false;
	/** The lasso is on: taps pick cards, a drag draws a loop around cards to pick them. */
	private picking = false;
	private readonly picked = new Set<string>();
	private dressing: { current: string; path: string[]; editable: boolean; names: ((id: string) => string[]) | null } | null = null;
	private cardWidth = 340;
	private lasso: { points: { x: number; y: number }[]; svg: SVGSVGElement; line: SVGPolylineElement } | null = null;
	private longPress = 0;
	/** When a card menu last opened (a long press may also fire a context menu). */
	private menuAt = 0;
	/** The mothers whose children are shown as a grid, until the sign is pressed again. */
	private readonly asGrid = new Set<string>();
	/** With a grid in sight the view is on it (the zoom stays), until it is moved by hand. */
	private fit = false;
	/** The next card opened comes to the middle itself, not its children's grid (a grid's title was tapped). */
	private aimCard = false;
	/** Gone back to by the title of its children's grid (1 Jan): that grid is closed, and this card's own level is the grid, until a card is tapped. */
	private closed = "";
	/** How each level was last shown, by its mother: once in a line, a card of it tapped leaves it so. */
	private shownAs = new Map<string, "line" | "grid">();
	/** The grids, each the Grid mode's own, over the columns. */
	private readonly grids: ColumnGrids;
	/** The grids attached to the cards ("attached"). */
	private readonly small: SmallGrids;
	private kidsOf: (id: string) => string[] = () => [];
	private layoutFrame = 0;
	/** Fingers on the view, also on a grid (which keeps the first one to itself). */
	private readonly touches = new Map<number, { x: number; y: number }>();
	/** The way the levels were last built. */
	private shownWay: ColumnWay | null = null;
	/** The list of ways, while it is open. */
	private waysEl: HTMLElement | null = null;
	/** Flash cards in place, while they are on. */
	private study: ColumnStudy | null = null;
	/** Moving is on: a card dragged goes elsewhere in the map. */
	private moving = false;
	private carry: { away?: boolean; ids: string[]; under: Set<string>; from: string; ghost: HTMLElement; x: number; y: number; over: string; timer: number; frame: number; still: { x: number; y: number } | null; spot: { id: string; kind: Place; grid: boolean } | null } | null = null;
	private readonly zones = new DropZones((k) => this.ctx.t(k));
	/** Size of each level along the way down, as last measured (top to bottom only). */
	private actualLevels = false;

	constructor(
		private readonly app: App,
		private readonly ctx: ModuleContext<object>,
		private readonly canvas: CanvasLike,
		private readonly host: ColumnHost,
	) {
		this.faces = new CardFaces(app, ctx, canvas);
		this.el = canvas.wrapperEl.createDiv({ cls: "opc-columns" });
		this.zoomInto = new ZoomInto(canvas, this.el, ".opc-columns-card[data-id]");
		this.zoomEl = this.el.createDiv({ cls: "opc-columns-zoom" });
		// The root is always on the left, as the arrows expect; card text keeps its own direction.
		this.track = this.zoomEl.createDiv({ cls: "opc-columns-track", attr: { dir: "ltr" } });
		this.grids = new ColumnGrids(app, ctx, canvas, this.el, {
			page: (mother) => this.host.pageOf(mother),
			zoom: () => this.view.zoom,
			options: () => ({ ...this.host.options(), actualSize: this.host.options().actualSize || this.forcedActual, width: this.cardWidth }),
			drawn: () => this.queueLayout(),
			pan: (dx, dy) => {
				this.fit = false;
				this.el.addClass("is-moved");
				this.el.removeClass("is-settling");
				this.view = { ...this.view, x: this.view.x + dx, y: this.view.y + dy };
				this.applyView();
			},
			title: (evt, mother) => {
				this.onDown(evt);
				if (this.press) this.press.title = mother;
			},
			cell: (cell, card, id, filled) => this.dressCell(cell, card, id, filled),
			tap: (id, twice) => {
				if (!id) return this.recenter();
				if (twice) return this.edit(id);
				if (id === this.last?.current) return this.closed ? this.reopen() : this.recenter();
				this.host.open(id);
			},
			tools: () => this.renderTools(),
		});
		this.small = new SmallGrids(app, ctx, canvas, this.el.win, {
			page: (mother) => this.host.pageOf(mother),
			options: () => ({ ...this.host.options(), actualSize: this.host.options().actualSize || this.forcedActual, width: this.cardWidth }),
			sign: (mother) => this.signOf(mother),
			drawn: () => this.queueLayout(),
		});
		for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel"] as const) this.el.addEventListener(type, this.onEarly, true);
		this.el.addEventListener("pointerdown", this.onDown);
		this.el.addEventListener("pointermove", this.onMove);
		this.el.addEventListener("pointerup", this.onUp);
		this.el.addEventListener("pointercancel", this.onCancel);
		this.el.addEventListener("click", this.onClick, true);
		this.el.addEventListener("wheel", this.onWheel, { passive: false });
		this.el.addEventListener("contextmenu", this.onContext);
		const release = () => (this.inkCard = null);
		this.el.addEventListener("pointerup", release, true);
		this.el.addEventListener("pointercancel", release, true);
		this.toolsEl = this.el.createDiv({ cls: "opc-columns-tools", attr: { role: "toolbar" } });
		this.toolsEl.addEventListener("pointerdown", () => {
			this.toolsPressed = true;
			this.toolsLate = false;
			const win = this.el.win;
			const free = () => {
				win.removeEventListener("pointerup", free, true);
				win.removeEventListener("pointercancel", free, true);
				// After the click that this release makes.
				win.setTimeout(() => {
					this.toolsPressed = false;
					if (this.toolsLate && this.el.isConnected) this.renderTools();
				}, 60);
			};
			win.addEventListener("pointerup", free, true);
			win.addEventListener("pointercancel", free, true);
		}, true);
		this.offBar = barButtonsHost.viewBar?.(this.toolsEl, "columns");
		// The view's own size (window, split, a tablet turned): the columns stay centered.
		this.resizer = new ResizeObserver(() => {
			this.view = keepZoom(this.view.zoom, this.size());
			this.layout(false);
		});
		this.resizer.observe(this.el);
		this.component.load();
	}

	// ---------- drawing ----------

	/** `keep`: the same zoom, scroll and dragged columns (the board changed, not the card). */
	show(all: Column[], current: string, path: string[], keep = false): void {
		this.last = { columns: all, current, path };
		if (this.closed !== current) this.closed = "";
		const columns = this.closed && all.length > 2 && !all[all.length - 1]!.active ? all.slice(0, -1) : all;
		const shut = columns !== all;
		this.editing = null;
		const way = this.host.options().ways;
		if (this.shownWay !== null && this.shownWay !== way) {
			// Built in another way: seen from the start.
			keep = false;
			this.shownAs.clear();
		}
		this.shownWay = way;
		this.component.unload();
		this.component = new Component();
		this.component.load();
		this.track.empty();
		const asked = { ...this.host.options() };
		if (this.forcedActual) asked.actualSize = true;
		// A column never takes more than about three quarters of the view (phones), so the next shows.
		const room = this.el.clientWidth ? Math.max(160, Math.round(this.el.clientWidth * 0.72)) : asked.width;
		const opts = { ...asked, width: Math.min(asked.width, room) };
		this.cardWidth = opts.width;
		this.vertical = opts.vertical;
		this.actualLevels = opts.actualSize;
		this.el.toggleClass("is-vertical", opts.vertical);
		this.el.toggleClass("is-actual-size", opts.actualSize);
		this.el.toggleClass("has-max-size", opts.maxHeight > 0);
		this.el.toggleClass("is-bright", opts.bright);
		const canvasFont = this.faces.canvasFontSize();
		const columnFont = opts.fontSize > 0 ? opts.fontSize : canvasFont;
		this.el.setCssProps({ "--opc-columns-font-size": `${columnFont}px`, "--opc-columns-width": `${opts.width}px`, "--opc-columns-max-height": opts.maxHeight ? `${opts.maxHeight}px` : "none" });
		const editable = this.host.editable() && !this.study;
		const onPath = new Set(path);
		const pending: Promise<void>[] = [];
		this.placed = [];
		this.middle = -1;
		const childrenOf = way === "next" || way === "names" || way === "attached" ? this.host.childrenOf(current) : () => [];
		this.kidsOf = childrenOf;
		this.dressing = { current, path, editable, names: way === "names" && !this.study ? childrenOf : null };
		const gridded = new Map<string, HTMLElement>();
		const shownAs = new Map<string, "line" | "grid">();
		// Each with its children's grid beside it (under it, top to bottom); no answers given away while studying.
		const attached = way === "attached" && !this.study;
		const small = { w: Math.round(opts.vertical ? opts.width : (opts.width * opts.small) / 100), h: Math.round(((opts.width * opts.small) / 100) * SMALL_TALL) };
		const smalls: { mother: string; holder: HTMLElement; room: { w: number; h: number } }[] = [];
		columns.forEach((column, level) => {
			const columnEl = this.track.createDiv({ cls: "opc-columns-column" });
			let activeCard: HTMLElement | null = null;
			let widest = 0;
			let activeWidth = 0;
			const draw = (holder: HTMLElement, id: string): void => {
				const node = this.canvas.nodes.get(id);
				if (!node) return;
				const near = attached && (level >= columns.length - 2 || (id === column.active && this.asGrid.has(id)));
				const pair = near && childrenOf(id).length ? holder.createDiv({ cls: "opc-columns-pair" }) : null;
				const card = (pair ?? holder).createDiv({ cls: "opc-columns-card", attr: { dir: "auto", "data-id": id } });
				card.toggleClass("is-group", nodeType(node) === "group");
				if (id === column.active) activeCard = card;
				if (id === current) this.middle = this.placed.length;
				// A group is its name: at its size on the board it would be a big empty box.
				const actual = opts.actualSize && nodeType(node) !== "group";
				const own = actual ? node.width * unscale(this.ctx, node) : opts.width;
				const width = own + (pair && !opts.vertical ? small.w : 0);
				if (pair) {
					pair.toggleClass("is-actual-size", actual);
					const room = opts.vertical ? { w: Math.round(own), h: small.h } : small;
					const open = this.asGrid.has(id) && id === column.active;
					const part = pair.createDiv({ cls: "opc-columns-small", attr: { role: "button", "data-mother": id, "aria-pressed": String(open), "aria-label": this.ctx.t(open ? "presentation.columns.asList" : "presentation.columns.asGrid", { name: this.nameOf(id) }) } });
					part.toggleClass("is-open", open);
					smalls.push({ mother: id, holder: part, room });
				}
				const filled = this.faces.fill(card, node, { actual: opts.actualSize, font: columnFont, canvasFont }, this.component);
				if (filled) pending.push(filled);
				this.dress(card, id, !column.active, filled ?? null);
				if (id === current && editable && actual) this.addResizer(card, node);
				widest = Math.max(widest, width);
				if (id === column.active) activeWidth = width;
			};
			const mother = level ? columns[level - 1]!.active : "";
			let grid: HTMLElement | null = null;
			if (level && shut ? level === columns.length - 1 : level && this.isGrid(way, opts.gridSign, mother, column.active, current, level === columns.length - 1)) {
				// Its place among the levels; the grid itself, the Grid mode's own, lies over it.
				grid = columnEl.createDiv({ cls: "opc-columns-grid", attr: { "data-mother": mother } });
				gridded.set(mother, grid);
				if (column.ids.includes(current)) this.middle = this.placed.length;
			} else for (const id of column.ids) draw(columnEl, id);
			if (level) shownAs.set(mother, grid ? "grid" : "line");
			columnEl.toggleClass("has-grid", !!grid);
			columnEl.setCssProps({ "--opc-column-width": `${widest}px` });
			this.placed.push({ column: columnEl, card: activeCard, grid, mother: grid ? mother : "", reach: opts.actualSize && activeWidth ? activeWidth : widest, width: widest });
			// Beside the grid, once more, its cards that go on.
			const further = way === "next" && grid ? column.ids.filter((id) => childrenOf(id).length) : [];
			if (!further.length) return;
			const next = this.track.createDiv({ cls: "opc-columns-column has-grid" });
			const beside = next.createDiv({ cls: "opc-columns-beside" });
			for (const line of threes(further)) {
				const lineEl = beside.createDiv({ cls: "opc-columns-beside-line" });
				for (const id of line) draw(lineEl, id);
			}
			this.placed.push({ column: next, card: null, grid: null, mother: "", reach: widest, width: widest });
		});
		this.shownAs = shownAs;
		this.grids.show([...gridded.keys()]);
		// The card in hand first, then her children, then her sisters.
		const rank = (id: string) => (id === current ? 0 : columns[columns.length - 1]!.ids.includes(id) ? 1 : 2);
		this.small.show(smalls.sort((a, b) => rank(a.mother) - rank(b.mother)));
		// A grid brings its own buttons.
		this.renderTools();
		this.renderSign(way === "line" && opts.gridSign);
		if (!gridded.size) this.fit = false;
		if (keep) {
			const before = this.shifts;
			this.shifts = this.placed.map((_, i) => before[i] ?? 0);
		} else {
			this.shifts = this.placed.map(() => 0);
			this.el.removeClass("is-moved");
			this.fit = gridded.size > 0 && !this.aimCard;
			this.view = keepZoom(this.view.zoom, this.size());
		}
		this.aimCard = false;
		this.markPicked();
		this.study?.at(current);
		if (opts.actualSize) this.settleSizes(columns);
		this.layout(!keep);
		this.settle();
		// Rendered text and images change the heights the columns are centered by.
		Promise.all(pending).then(
			() => this.layout(!keep),
			(e) => logError("[overpowered-canvas] columns: render", e),
		);
	}

	/**
	 * At their real size cards show the size saved on the board. A card that grows with its text
	 * but was never shown on the board since its text changed (or was measured while the board was
	 * zoomed far out) can have a wrong, tiny size saved: the auto-resize module sizes the cards
	 * shown here now, off-screen ones too, and the view draws again if any size changed.
	 */
	private settling = false;
	private settleSizes(columns: Column[]): void {
		const api = autoResizeHost.api;
		if (!api || this.settling) return;
		const nodes = columns.flatMap((c) => c.ids).map((id) => this.canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n && nodeType(n) === "text");
		const sized = (list: CanvasNodeLike[]) => list.map((n) => `${n.width}x${n.height}`).join();
		const before = sized(nodes);
		this.settling = true;
		api.settle(this.canvas, nodes).then(
			() => {
				this.settling = false;
				if (sized(nodes) !== before && !this.editing) this.redraw(true);
			},
			(e) => {
				this.settling = false;
				logError("[overpowered-canvas] columns: settle sizes", e);
			},
		);
	}

	/** Is this level a grid? The last one, its cards not gone past; by the sign, in the usual way. */
	private isGrid(way: ColumnWay, sign: boolean, mother: string, active: string, current: string, last: boolean): boolean {
		if (way === "line" || way === "attached") return (sign || way === "attached") && this.asGrid.has(mother) && (!active || active === current);
		if (!last) return false;
		// The card in hand has no children: its own level stays as it was shown.
		return !active || this.shownAs.get(mother) !== "line";
	}

	/** A card with a level of its own above it: its children's grid can close, its level taking its place. */
	private closes(id: string): boolean {
		const at = this.last?.path.indexOf(id) ?? -1;
		return at > 0;
	}

	/** The children of the card in hand are shown again. */
	private reopen(): void {
		this.closed = "";
		this.redraw();
	}

	/** What the small grid of a mother shows: her children, their places and the settings. */
	private signOf(mother: string): string {
		const root = this.ctx.data.root(this.canvas).get();
		const { fontSize, cells } = this.host.options();
		const kids = this.kidsOf(mother).map((id) => {
			const { x: _x, y: _y, ...data } = this.canvas.nodes.get(id)?.getData() ?? { x: 0, y: 0 };
			return data;
		});
		return JSON.stringify([this.nameOf(mother), kids, root.tocLayouts?.[mother], root.tocFrames?.[mother], fontSize, cells, this.cardWidth, this.actualLevels, gridOptionsHost.get?.().zoomGrid]);
	}

	/** What every card shows here, in a line or in a grid: where it is on the way, its buttons, its cover. */
	private dress(card: HTMLElement, id: string, child: boolean, filled: Promise<void> | null): void {
		const d = this.dressing;
		const node = this.canvas.nodes.get(id);
		if (!d || !node) return;
		card.toggleClass("is-current", id === d.current);
		card.toggleClass("is-path", d.path.includes(id) && id !== d.current);
		card.toggleClass("is-child", child);
		card.toggleClass("is-mother", id === d.path[d.path.length - 2]);
		card.toggleClass("is-editable", nodeType(node) === "text");
		if (this.study) this.veil(card, id, id === d.current, filled);
		if (id === d.current && d.editable) this.addButtons(card, d.path.length > 1);
	}

	/** A cell of a grid drawn: its card dressed as the others, and the names of its children beside it. */
	private dressCell(cell: HTMLElement, card: HTMLElement, id: string, filled: Promise<void> | null): void {
		const d = this.dressing;
		if (!d) return;
		this.dress(card, id, !this.last?.columns.some((c) => c.active && c.ids.includes(id)), filled);
		card.toggleClass("is-picked", this.picked.has(id));
		if (d.names) this.drawNames(cell, d.names(id));
	}

	/** The card in hand as drawn in level `p`. */
	private currentIn(p: Placed | undefined): HTMLElement | null {
		return (p?.grid ? this.grids.element(p.mother) : p?.column)?.querySelector<HTMLElement>(".opc-columns-card.is-current") ?? null;
	}

	/** A grid drew again (an image came, a card moved): the levels take its size. */
	private queueLayout(): void {
		if (this.layoutFrame) return;
		this.layoutFrame = this.el.win.requestAnimationFrame(() => {
			this.layoutFrame = 0;
			// A card dragged in a grid: the places offered at its ends make it grow, but nothing moves under the finger.
			if (this.grids.dragging()) return;
			this.layout(this.el.hasClass("is-settling"));
		});
	}

	/** Columns back where the current card puts them (after dragging), keeping the zoom. */
	recenter(): void {
		this.el.removeClass("is-moved");
		this.shifts = this.placed.map(() => 0);
		this.fit = this.placed.some((p) => p.grid);
		this.view = keepZoom(this.view.zoom, this.size());
		this.layout(true);
	}

	/** A card's name in one line. */
	private nameOf(id: string): string {
		const n = this.canvas.nodes.get(id);
		const data = n?.getData() as { file?: string; label?: string; url?: string } | undefined;
		return plainTitle(n?.text ?? "") || data?.label || data?.url || (data?.file ?? "").replace(/^.*\//, "").replace(/\.[^.]+$/, "");
	}

	/** The names of a card's children, beside it in its cell: a tap goes there. */
	private drawNames(cell: HTMLElement, kids: string[]): void {
		if (!kids.length) return;
		cell.addClass("has-names");
		const list = cell.createDiv({ cls: "opc-columns-names" });
		// (A press on a name is not a press on the cell, which would drag it.)
		list.addEventListener("pointerdown", (e) => e.stopPropagation());
		for (const id of kids.slice(0, MOST_NAMES)) list.createDiv({ cls: "opc-columns-name", text: this.nameOf(id) || "…", attr: { dir: "auto", "data-kid": id } });
		if (kids.length > MOST_NAMES) list.createDiv({ cls: "opc-columns-name is-more", text: `+${kids.length - MOST_NAMES}` });
	}

	/** The list of ways to build the levels: it stays open, to try one after the other. */
	private toggleWays(): void {
		if (this.waysEl) {
			this.waysEl.remove();
			this.waysEl = null;
		} else {
			this.waysEl = this.el.createDiv({ cls: "opc-columns-ways", attr: { role: "radiogroup", "aria-label": this.ctx.t("presentation.columns.ways") } });
			for (const name of ["pointerdown", "wheel"] as const) this.waysEl.addEventListener(name, (e) => e.stopPropagation());
		}
		this.renderTools();
		if (this.fit) this.layout(true);
	}

	private renderWays(): void {
		const box = this.waysEl;
		if (!box) return;
		const top = box.scrollTop;
		box.empty();
		const now = this.host.options().ways;
		for (const way of COLUMN_WAYS) {
			if (way === EXTRA_WAYS[0]) box.createDiv({ cls: "opc-columns-ways-part", text: this.ctx.t("presentation.columns.ways.extra") });
			const b = box.createEl("button", { cls: "opc-columns-way", attr: { role: "radio", "aria-checked": String(way === now), "data-way": way } });
			setIcon(b.createSpan({ cls: "opc-columns-way-icon" }), WAY_ICONS[way]);
			const text = b.createDiv({ cls: "opc-columns-way-text" });
			text.createDiv({ cls: "opc-columns-way-name", text: this.ctx.t(`presentation.columns.way.${way}`) });
			text.createDiv({ cls: "opc-columns-way-desc", text: this.ctx.t(`presentation.columns.way.${way}.desc`) });
			b.toggleClass("is-active", way === now);
			b.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				if (this.host.options().ways !== way) this.host.setOption({ ways: way });
			});
		}
		if (this.grids.any() || now !== "line" || this.host.options().gridSign) {
			box.createDiv({ cls: "opc-columns-ways-part", text: this.ctx.t("presentation.columns.ways.grid") });
			const { cells } = this.host.options();
			const b = box.createEl("button", { cls: "opc-columns-way", attr: { role: "switch", "aria-checked": String(cells), "data-option": "cells" } });
			setIcon(b.createSpan({ cls: "opc-columns-way-icon" }), cells ? "square-check" : "square");
			const text = b.createDiv({ cls: "opc-columns-way-text" });
			text.createDiv({ cls: "opc-columns-way-name", text: this.ctx.t("presentation.columnCells.name") });
			text.createDiv({ cls: "opc-columns-way-desc", text: this.ctx.t("presentation.columnCells.desc") });
			b.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				this.host.setOption({ cells: !cells });
			});
			if (now === "attached") {
				const { small } = this.host.options();
				const row = box.createDiv({ cls: "opc-columns-way is-slider" });
				row.createDiv({ cls: "opc-columns-way-name", text: this.ctx.t("presentation.columnSmall.name") });
				const input = row.createEl("input", { attr: { type: "range", min: "25", max: "120", step: "5", "data-option": "small", "aria-label": this.ctx.t("presentation.columnSmall.name") } });
				input.value = String(small);
				input.addEventListener("change", () => this.host.setOption({ small: Number(input.value) }));
			}
		}
		box.scrollTop = top;
	}

	// ---------- flash cards in place ----------

	/** Covers what is marked on a card just drawn (it stays hidden until then). */
	private veil(card: HTMLElement, id: string, asked: boolean, filled: Promise<void> | null): void {
		if (this.study?.isOpen(id)) card.addClass("is-revealed");
		card.addClass("is-veiling");
		const cover = () => {
			studyHost.api?.cover(card.querySelector<HTMLElement>(".opc-columns-body") ?? card, id, asked);
			card.removeClass("is-veiling");
		};
		if (filled) void filled.then(cover, cover);
		else cover();
	}

	/** Flash cards on or off; they start from the card in hand. */
	toggleStudy(): void {
		if (this.study) {
			this.study.destroy();
			this.study = null;
			this.el.removeClass("is-studying");
			this.redraw(true);
			return;
		}
		const near = this.last?.current;
		if (!near || !studyHost.api) return;
		if (this.tool) this.host.useTool(this.tool);
		if (this.picking) this.endPicking();
		if (this.waysEl) this.toggleWays();
		this.setMoving(false);
		this.el.addClass("is-studying");
		this.study = new ColumnStudy(this.el, this.ctx, this.canvas, {
			order: (start) => this.host.outline(near, start),
			starts: () => this.host.branches(near),
			name: (id) => this.nameOf(id),
			go: (id) => (id === this.last?.current ? this.redraw() : this.host.open(id)),
			redraw: () => this.redraw(true),
			end: () => this.toggleStudy(),
		});
		this.study.from(near);
	}

	/** A key for the flash cards in place; false: not one of theirs. */
	studyKey(evt: KeyboardEvent): boolean {
		return !!this.last && !!this.study?.key(evt, this.last.current);
	}

	// ---------- moving cards ----------

	private setMoving(on: boolean): void {
		this.moving = on;
		this.el.toggleClass("is-moving-cards", on);
		if (!on) this.endCarry(false);
	}

	/** Does a drag from this card move cards? With moving on, or from a card picked with the lasso. */
	private carries(x: number, y: number): string | null {
		if (!this.host.editable() || this.study || this.tool) return null;
		const id = this.cardElAt(x, y)?.dataset.id;
		if (!id || (this.picking ? !this.picked.has(id) : !this.moving)) return null;
		const n = this.canvas.nodes.get(id);
		return n && nodeType(n) !== "group" ? id : null;
	}

	/** The card in sight under a screen point (nothing under the bars). */
	private cardElAt(x: number, y: number): HTMLElement | null {
		const hit = this.el.doc.elementFromPoint(x, y);
		return hit && this.el.contains(hit) ? hit.closest<HTMLElement>(".opc-columns-card") : null;
	}

	/** The card something held at a point would be dropped by: the one there, or the nearest of the line in the room between two. */
	dropCardAt(x: number, y: number): HTMLElement | null {
		if (!this.el.contains(this.el.doc.elementFromPoint(x, y))) return null;
		// (The "+" at a card's edges lies over the cards beside it.)
		const hit = this.el.doc.elementsFromPoint(x, y).find((e) => !e.closest("button"));
		if (!hit || !this.el.contains(hit)) return null;
		const small = hit.closest<HTMLElement>(".opc-columns-small");
		if (small) return smallCellAt(small, x, y);
		return hit.closest<HTMLElement>(".opc-columns-card") ?? (hit.closest(".opc-toc") ? null : cardBeside(this.el, this.vertical, x, y));
	}

	private startCarry(id: string, x: number, y: number): void {
		const all = this.picked.has(id) ? [id, ...[...this.picked].filter((i) => i !== id)] : [id];
		const there = all.filter((i) => this.canvas.nodes.has(i));
		const below = new Set(there.flatMap((i) => this.host.below(i)));
		// A card picked together with one above it goes along with that one.
		const ids = there.filter((i) => !below.has(i));
		if (!ids.length) return;
		const ghost = this.el.createDiv({ cls: "opc-columns-ghost" });
		ghost.createDiv({ cls: "opc-columns-ghost-name", text: `${this.nameOf(ids[0]!) || "…"}${ids.length > 1 ? ` +${ids.length - 1}` : ""}`, attr: { dir: "auto" } });
		ghost.createDiv({ cls: "opc-columns-ghost-to", attr: { dir: "auto" } });
		this.carry = { ids, under: new Set([...ids, ...below]), from: this.last?.current ?? id, ghost, x, y, over: "", timer: 0, frame: 0, still: null, spot: null };
		this.el.addClass("is-carrying");
		this.markCarried();
		this.moveCarry(x, y);
		const edge = () => {
			const c = this.carry;
			if (!c) return;
			if (c.away) {
				c.frame = this.el.win.requestAnimationFrame(edge);
				return;
			}
			const r = this.el.getBoundingClientRect();
			const push = (at: number, from: number, to: number) => (at < from + EDGE ? EDGE_STEP : at > to - EDGE ? -EDGE_STEP : 0);
			const dx = push(c.x, r.left, r.right);
			const dy = push(c.y, r.top, r.bottom);
			if (dx || dy) {
				this.fit = false;
				this.el.removeClass("is-settling");
				this.view = { ...this.view, x: this.view.x + dx, y: this.view.y + dy };
				this.applyView();
				this.aimCarry();
			}
			c.frame = this.el.win.requestAnimationFrame(edge);
		};
		this.carry.frame = this.el.win.requestAnimationFrame(edge);
		if (this.press) cardCarryHost.begin?.({ canvas: this.canvas, ids }, { el: this.el, pointerId: this.press.id, away: () => this.restCarry() });
	}

	/** The drag is over another map: nothing moves, lights up or opens here until it is back. */
	private restCarry(): void {
		const c = this.carry;
		if (!c) return;
		c.away = true;
		c.spot = null;
		c.over = "";
		this.el.win.clearTimeout(c.timer);
		this.zones.clear();
		c.ghost.hide();
		for (const el of Array.from(this.el.querySelectorAll(".is-drop-mother"))) el.removeClass("is-drop-mother");
	}

	private moveCarry(x: number, y: number): void {
		const c = this.carry;
		if (!c) return;
		if (c.away) {
			c.away = false;
			c.ghost.show();
		}
		c.x = x;
		c.y = y;
		const r = this.el.getBoundingClientRect();
		c.ghost.style.transform = `translate(${Math.round(x - r.left + 14)}px, ${Math.round(y - r.top + 14)}px)`;
		if (c.still && Math.hypot(x - c.still.x, y - c.still.y) > OPEN_AGAIN) c.still = null;
		this.aimCarry();
	}

	/** What the drag is over: its card lit with the two places, the mother it would get lit too; held there, it opens. */
	private aimCarry(): void {
		const c = this.carry;
		if (!c) return;
		const card = this.dropCardAt(c.x, c.y);
		const id = card?.dataset.id ?? "";
		const node = this.canvas.nodes.get(id);
		const able = !!card && !!node && !c.under.has(id) && nodeType(node) !== "group";
		// Held over a card, it opens: its sisters and its children come into sight.
		const wait = able && !c.still && id !== this.last?.current ? id : "";
		if (wait !== c.over) {
			this.el.win.clearTimeout(c.timer);
			c.over = wait;
			if (wait)
				c.timer = this.el.win.setTimeout(() => {
					if (this.carry !== c || c.over !== wait) return;
					c.over = "";
					c.still = { x: c.x, y: c.y };
					this.host.open(wait);
					this.markCarried();
					// Where the levels come to rest under the finger.
					c.timer = this.el.win.setTimeout(() => this.aimCarry(), 220);
				}, OPEN_MS);
		}
		for (const el of Array.from(this.el.querySelectorAll(".is-drop-mother"))) el.removeClass("is-drop-mother");
		const to = c.ghost.querySelector<HTMLElement>(".opc-columns-ghost-to")!;
		if (!able) {
			c.spot = null;
			this.zones.clear();
			to.setText("");
			return;
		}
		const mother = this.host.parentOf(id);
		const kind = dropPlace(card, this.vertical, !!mother, c.x, c.y);
		c.spot = { id, kind, grid: inSmallGrid(card) };
		this.zones.show(card, !!mother, kind);
		if (kind !== "in" && mother) this.cardEl(mother)?.addClass("is-drop-mother");
		to.setText(kind === "in" ? this.ctx.t("presentation.columns.move.child", { name: this.nameOf(id) }) : this.ctx.t("presentation.columns.move.sibling", { name: this.nameOf(id), mother: this.nameOf(mother ?? "") }));
	}

	private markCarried(): void {
		for (const card of Array.from(this.el.querySelectorAll<HTMLElement>(".opc-columns-card[data-id]"))) card.toggleClass("is-carried", !!this.carry?.ids.includes(card.dataset.id!));
	}

	/** Let go: the cards go where the light is; elsewhere all stays, back where the drag began. */
	private endCarry(drop: boolean): void {
		const c = this.carry;
		if (!c) return;
		if (drop) this.aimCarry();
		this.carry = null;
		this.el.win.clearTimeout(c.timer);
		this.el.win.cancelAnimationFrame(c.frame);
		c.ghost.remove();
		this.zones.clear();
		this.el.removeClass("is-carrying");
		this.markCarried();
		for (const el of Array.from(this.el.querySelectorAll(".is-drop-mother"))) el.removeClass("is-drop-mother");
		if (drop && c.spot) {
			if (this.host.move(c.ids, c.spot.id, c.spot.kind, c.spot.grid)) {
				if (this.picking) {
					this.picked.clear();
					this.markPicked();
					this.renderTools();
				}
				return;
			}
			new Notice(this.ctx.t("presentation.toc.lasso.cannotMove"));
		}
		if (this.last && this.last.current !== c.from && this.canvas.nodes.has(c.from)) this.host.open(c.from);
	}

	/** The small grid of a card tapped: her children take that arrangement, or go back in a line. */
	private turnGrid(mother: string): void {
		const shown = this.asGrid.has(mother) && !!this.last?.path.includes(mother);
		if (shown) this.asGrid.delete(mother);
		else this.asGrid.add(mother);
		if (mother === this.last?.current) this.redraw();
		else this.host.open(mother);
	}

	private signEl: HTMLElement | null = null;

	/** The mothers the signs act on: the card in hand, and its own mother while it is in her grid (or has no children). */
	private signsFor(): string[] {
		const last = this.last;
		if (!last) return [];
		const above = last.path[last.path.length - 2];
		const under = last.columns.some((c) => !c.active);
		return [...(above && (!under || this.asGrid.has(above)) ? [above] : []), ...(under ? [last.current] : [])];
	}

	/** The signs in the top right corner: the children as a grid, and back as they were. */
	private renderSign(on: boolean): void {
		this.signEl?.remove();
		this.signEl = null;
		const mothers = on ? this.signsFor() : [];
		if (!mothers.length) return;
		const box = (this.signEl = this.el.createDiv({ cls: "opc-columns-signs" }));
		for (const mother of mothers) {
			const grid = this.asGrid.has(mother);
			const label = this.ctx.t(grid ? "presentation.columns.asList" : "presentation.columns.asGrid", { name: this.nameOf(mother) });
			const b = box.createEl("button", { cls: "clickable-icon opc-columns-sign", attr: { "aria-label": label, "aria-pressed": String(grid), "data-id": mother } });
			setIcon(b, grid ? "list" : "layout-grid");
			b.toggleClass("is-active", grid);
			b.addEventListener("pointerdown", (e) => e.stopPropagation());
			b.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				if (grid) this.asGrid.delete(mother);
				else this.asGrid.add(mother);
				this.redraw();
			});
		}
	}

	/** Draws the walk again, keeping zoom (after an edit or a change on the board). */
	redraw(keep = false): void {
		if (this.last) this.show(this.last.columns, this.last.current, this.last.path, keep);
	}

	/** Draws the ink of the cards again (strokes added, erased or moved), nothing else. */
	refreshInk(): void {
		for (const card of Array.from(this.el.querySelectorAll<HTMLElement>(".opc-columns-card.is-actual"))) {
			const node = card.dataset.id ? this.canvas.nodes.get(card.dataset.id) : undefined;
			if (!node) continue;
			card.querySelector(".opc-columns-ink")?.remove();
			this.faces.drawInk(card, node);
			// The pen's live preview stays on top.
			const preview = card.querySelector(":scope > svg.opc-ink-preview");
			if (preview) card.appendChild(preview);
		}
		this.small.stale();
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

	// ---------- tools and new cards ----------

	private toolsPressed = false;
	private toolsLate = false;

	/** The tool buttons at the side of the view (drawing, highlighter, text color). */
	private renderTools(): void {
		// A button is under the finger (its press may just have ended an edit, which draws again): once it is let go.
		if (this.toolsPressed) return void (this.toolsLate = true);
		this.toolsEl.empty();
		const tools = this.host.tools();
		// Left to right ⇄ top to bottom: always offered.
		const flip = this.toolsEl.createEl("button", { cls: "clickable-icon opc-columns-tool opc-columns-flip", attr: { "aria-label": this.ctx.t(this.vertical ? "presentation.columns.toAcross" : "presentation.columns.toDown") } });
		setIcon(flip, this.vertical ? "columns-3" : "rows-3");
		flip.addEventListener("pointerdown", (e) => e.stopPropagation());
		flip.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			this.host.flip();
		});
		const now = this.host.options();
		const ways = this.toolsEl.createEl("button", { cls: "clickable-icon opc-columns-tool", attr: { "aria-label": this.ctx.t("presentation.columns.ways"), "aria-expanded": String(!!this.waysEl), "data-tool": "ways" } });
		setIcon(ways, "layout-template");
		ways.toggleClass("is-active", !!this.waysEl);
		ways.addEventListener("pointerdown", (e) => e.stopPropagation());
		ways.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			this.toggleWays();
		});
		this.renderWays();
		for (const [name, icon, label] of [["gridSign", "layout-grid", "presentation.columns.gridSign"], ["bright", "sun", "presentation.columns.bright"]] as const) {
			// The sign is of the levels in a line; the other ways have their grid already.
			if (name === "gridSign" && now.ways !== "line") continue;
			const b = this.toolsEl.createEl("button", { cls: "clickable-icon opc-columns-tool", attr: { "aria-label": this.ctx.t(label), "data-tool": name } });
			setIcon(b, icon);
			b.toggleClass("is-active", now[name]);
			b.addEventListener("pointerdown", (e) => e.stopPropagation());
			b.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				this.host.setOption({ [name]: !this.host.options()[name] });
			});
		}
		const own = (name: string, icon: string, label: string, on: boolean, run: () => void) => {
			const b = this.toolsEl.createEl("button", { cls: "clickable-icon opc-columns-tool", attr: { "aria-label": label, "data-tool": name } });
			setIcon(b, icon);
			b.toggleClass("is-active", on);
			b.addEventListener("pointerdown", (e) => e.stopPropagation());
			b.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				run();
			});
		};
		if (studyHost.api) own("study", "gallery-vertical-end", this.ctx.t("presentation.columns.study"), !!this.study, () => this.toggleStudy());
		if (this.host.editable() && !this.study)
			own("move", "move", this.ctx.t("presentation.columns.move"), this.moving, () => {
				if (!this.moving) {
					if (this.tool) this.host.useTool(this.tool);
					if (this.picking) this.endPicking();
				}
				this.setMoving(!this.moving);
				this.renderTools();
			});
		if (this.host.editable() && !this.owned()) this.grids.toolsInto(this.toolsEl);
		const panesMenu = this.host.panesMenu;
		if (panesMenu) {
			const panes = this.toolsEl.createEl("button", { cls: "clickable-icon opc-columns-tool opc-columns-panes", attr: { "aria-label": this.ctx.t("presentation.columns.panes") } });
			setIcon(panes, "layout-grid");
			panes.addEventListener("pointerdown", (e) => e.stopPropagation());
			panes.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				const r = panes.getBoundingClientRect();
				panesMenu.call(this.host, { x: r.left, y: r.top });
			});
		}
		if (this.host.editable() && !this.study) {
			const lasso = this.toolsEl.createEl("button", { cls: "clickable-icon opc-columns-tool", attr: { "aria-label": this.ctx.t("presentation.columns.pick"), "data-tool": "pick" } });
			setIcon(lasso, "lasso-select");
			lasso.toggleClass("is-active", this.picking);
			lasso.addEventListener("pointerdown", (e) => e.stopPropagation());
			lasso.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				this.togglePicking();
			});
			if (this.picking && this.picked.size) {
				const more = this.toolsEl.createEl("button", { cls: "clickable-icon opc-columns-tool", attr: { "aria-label": this.ctx.t("presentation.columns.pickMenu", { n: this.picked.size }) } });
				setIcon(more, "more-horizontal");
				more.addEventListener("pointerdown", (e) => e.stopPropagation());
				more.addEventListener("click", (e) => {
					e.preventDefault();
					e.stopPropagation();
					const first = [...this.picked].find((id) => this.canvas.nodes.has(id));
					const r = more.getBoundingClientRect();
					if (first) this.cardMenu(first, r.left, r.top);
				});
			}
		}
		for (const tool of this.study ? [] : tools) {
			const b = this.toolsEl.createEl("button", { cls: "clickable-icon opc-columns-tool", attr: { "aria-label": this.ctx.t(TOOL_LABELS[tool]), "data-tool": tool } });
			setIcon(b, TOOL_ICONS[tool]);
			b.toggleClass("is-active", this.tool === tool);
			b.addEventListener("pointerdown", (e) => e.stopPropagation());
			b.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				this.host.useTool(tool);
			});
		}
	}

	/** The tool now on (null: none). Drawing shows the cards at their size on the board. */
	setTool(tool: ColumnTool | null): void {
		this.tool = tool;
		// Tools take turns: a drawing tool ends the lasso.
		if (tool && this.picking) this.endPicking();
		if (tool) this.setMoving(false);
		this.el.toggleClass("has-tool", !!tool);
		this.el.toggleClass("is-marking", tool === "highlight" || tool === "color");
		const force = tool === "ink" && !this.host.options().actualSize;
		if (force !== this.forcedActual) {
			this.forcedActual = force;
			this.redraw(true);
		} else this.renderTools();
	}

	/** "+" buttons on the current card: a child (beside it) and a sibling (below it). */
	private addButtons(card: HTMLElement, sibling: boolean): void {
		const button = (kind: "child" | "sibling", label: string) => {
			const b = card.createEl("button", { cls: `clickable-icon opc-columns-add is-${kind}`, attr: { "aria-label": label } });
			setIcon(b, "plus");
			b.addEventListener("pointerdown", (e) => e.stopPropagation());
			b.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				this.host.add(kind);
			});
		};
		button("child", this.ctx.t("presentation.columns.addChild"));
		if (sibling) button("sibling", this.ctx.t("presentation.columns.addSibling"));
	}

	/**
	 * The handle at the bottom-right corner of the current card at its real size: drag it (finger,
	 * pen or mouse) or use the arrow keys on it to make the card bigger or smaller. The card and
	 * the columns after it follow live; the size is written to the board card on release, so every
	 * view shows the same card (its ink stays where it is on the card, from its top-left corner).
	 */
	private addResizer(card: HTMLElement, node: CanvasNodeLike): void {
		const handle = card.createEl("button", { cls: "clickable-icon opc-columns-resize", attr: { "aria-label": this.ctx.t("presentation.columns.resize") } });
		setIcon(handle, "move-diagonal-2");
		const ratio = this.faces.imageOf(node) ? (node as CanvasNodeLike & { aspectRatio?: number }).aspectRatio || node.width / Math.max(1, node.height) : 0;
		const sizeFor = (width: number, height: number) => {
			const w = Math.max(MIN_CARD, Math.round(width));
			// Pictures keep their shape, as on the board.
			return { width: w, height: ratio ? Math.max(MIN_CARD, Math.round(w / ratio)) : Math.max(MIN_CARD, Math.round(height)) };
		};
		const apply = (size: { width: number; height: number }) => {
			card.setCssProps({ "--opc-card-width": `${size.width}px`, "--opc-card-height": `${size.height}px` });
			card.querySelector<HTMLElement>(":scope > .opc-columns-replica")?.setCssProps({ "--canvas-node-width": `${size.width}px`, "--canvas-node-height": `${size.height}px` });
			const placed = this.placed[this.middle];
			if (placed && placed.card === card && !this.vertical) {
				placed.reach = size.width;
				placed.width = Math.max(placed.width, size.width);
				placed.column.setCssProps({ "--opc-column-width": `${placed.width}px` });
			}
			this.layout(false);
		};
		// Sizes here are as shown: a card scaled in the Infinite paper is shown u times its board size.
		const u = unscale(this.ctx, node);
		const commit = (shown: { width: number; height: number }) => {
			const size = u === 1 ? shown : { width: shown.width / u, height: shown.height / u };
			if (size.width === node.width && size.height === node.height) return;
			if (!this.host.resize(node.id, size)) new Notice(this.ctx.t("presentation.columns.saveFailed"));
		};
		let drag: { id: number; x: number; y: number; width: number; height: number; size: { width: number; height: number } } | null = null;
		handle.addEventListener("pointerdown", (e) => {
			e.preventDefault();
			e.stopPropagation();
			drag = { id: e.pointerId, x: e.clientX, y: e.clientY, width: node.width * u, height: node.height * u, size: { width: node.width * u, height: node.height * u } };
			try {
				handle.setPointerCapture(e.pointerId);
			} catch {
				// Synthetic pointers can't be captured; the drag still follows over the handle.
			}
			card.addClass("is-resizing");
		});
		handle.addEventListener("pointermove", (e) => {
			if (!drag || e.pointerId !== drag.id) return;
			e.preventDefault();
			e.stopPropagation();
			const k = this.view.zoom || 1;
			drag.size = sizeFor(drag.width + (e.clientX - drag.x) / k, drag.height + (e.clientY - drag.y) / k);
			apply(drag.size);
		});
		const end = (e: PointerEvent) => {
			if (!drag || e.pointerId !== drag.id) return;
			e.stopPropagation();
			const size = drag.size;
			drag = null;
			card.removeClass("is-resizing");
			// A release right after a drag is not a tap on the card.
			this.swallowUntil = performance.now() + 300;
			commit(size);
		};
		handle.addEventListener("pointerup", end);
		handle.addEventListener("pointercancel", end);
		handle.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
		});
		handle.addEventListener("keydown", (e) => {
			const step = e.shiftKey ? KEY_STEP * 5 : KEY_STEP;
			const keys: Record<string, [number, number]> = { ArrowRight: [step, 0], ArrowLeft: [-step, 0], ArrowDown: [0, step], ArrowUp: [0, -step] };
			const d = keys[e.key];
			if (!d) return;
			e.preventDefault();
			e.stopPropagation();
			const size = sizeFor(node.width * u + d[0], node.height * u + d[1]);
			apply(size);
			commit(size);
		});
	}

	private cardEl(id: string): HTMLElement | null {
		const all = Array.from(this.el.querySelectorAll<HTMLElement>(`.opc-columns-card[data-id="${CSS.escape(id)}"]`));
		// Shown once more beside its grid: the one in the grid is the card.
		return all.find((c) => !c.closest(".opc-columns-beside")) ?? all[0] ?? null;
	}

	/** The card shown at its board size under (or right next to) a screen point. */
	private actualCardAt(x: number, y: number): string | null {
		let best: { id: string; d: number } | null = null;
		for (const card of Array.from(this.el.querySelectorAll<HTMLElement>(".opc-columns-card.is-actual"))) {
			// Shown once more beside its grid: drawn on in the grid only.
			if (card.closest(".opc-columns-beside")) continue;
			const r = card.getBoundingClientRect();
			const dx = Math.max(r.left - x, 0, x - r.right);
			const dy = Math.max(r.top - y, 0, y - r.bottom);
			const d = Math.hypot(dx, dy);
			if (d <= INK_REACH && card.dataset.id && (!best || d < best.d)) best = { id: card.dataset.id, d };
		}
		return best?.id ?? null;
	}

	/** The board point a screen point over card `id` stands for. */
	private toBoard(id: string, x: number, y: number): { x: number; y: number } | null {
		const node = this.canvas.nodes.get(id);
		const r = this.cardEl(id)?.getBoundingClientRect();
		if (!node || !r || !r.width) return null;
		const k = node.width / r.width;
		return { x: node.x + (x - r.left) * k, y: node.y + (y - r.top) * k };
	}

	/**
	 * Where the pen draws in this view: on the cards at their board size, in board coordinates
	 * (strokes land on the board exactly where they show here). Ink only: lines and shapes are
	 * cards of their own, which the columns don't show.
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
			card: () => this.lastInkCard,
			scale: () => {
				const id = this.inkCard ?? this.last?.current ?? "";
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
				this.raiseInked(card);
			},
			settled: () => new Promise<void>((resolve) => this.settleWaiters.push(resolve)),
			view: this.viewState(),
			pan: (dx, dy) => {
				this.el.addClass("is-moved");
				this.fit = false;
				this.view = { ...this.view, x: this.view.x + dx, y: this.view.y + dy };
				this.applyView();
			},
		};
	}

	/** The zoom, pan and dragged levels, to put back when a palm moved them before the pen came. */
	private viewState(): ViewState {
		return {
			get: () => ({ view: { ...this.view }, shifts: [...this.shifts] }),
			set: (state) => {
				const s = state as { view: View; shifts: number[] };
				this.fit = false;
				this.view = { ...s.view };
				this.shifts = [...s.shifts];
				this.layout(false);
			},
		};
	}

	/** Where the highlighter and the text color tool mark words in this view. */
	markSurface(): MarkSurface {
		return {
			host: this.el,
			view: this.viewState(),
			cardAt: (x, y) => {
				const card = this.el.doc.elementFromPoint(x, y)?.closest<HTMLElement>(".opc-columns-card");
				const node = card?.dataset.id ? this.canvas.nodes.get(card.dataset.id) : undefined;
				if (!card || !node || card.hasClass("is-editing")) return null;
				const root = card.querySelector<HTMLElement>(".markdown-preview-sizer") ?? card.querySelector<HTMLElement>(".opc-columns-body");
				return root ? { node, root } : null;
			},
		};
	}

	/**
	 * The card drawn on (and its column) above the others: the stroke being drawn lies in that
	 * card, and cards are stacking contexts of their own (faded ones have an opacity), so without
	 * this a stroke running onto the next card or column would go under it.
	 */
	private raiseInked(card: HTMLElement): void {
		for (const el of Array.from(this.el.querySelectorAll(".is-inking"))) if (el !== card && el !== card.parentElement) el.removeClass("is-inking");
		card.addClass("is-inking");
		card.parentElement?.addClass("is-inking");
	}

	private size(): { width: number; height: number } {
		return { width: this.el.clientWidth, height: this.el.clientHeight };
	}

	/**
	 * Places the columns: side by side, each one shifted by the width of the card it continues
	 * from; the current card's column in the middle of the screen; each column's card on the way
	 * at mid-height and the children's block centered on their parent.
	 */
	/** From one column to the next: a little room past a card (where wider cards are cut), then the space set. */
	private gap(): number {
		return CUT_ROOM + this.host.options().cutGap;
	}

	/** Where a part of a level is in its column, as large as it is drawn there. */
	private boxIn(p: Placed, el: HTMLElement): Box {
		const inGrid = p.grid && el !== p.grid ? this.grids.boxOf(p.mother, el) : null;
		if (inGrid) return { ...inGrid, x: p.grid!.offsetLeft + inGrid.x, y: p.grid!.offsetTop + inGrid.y };
		let x = 0;
		let y = 0;
		for (let n: HTMLElement | null = el; n && n !== p.column; ) {
			x += n.offsetLeft;
			y += n.offsetTop;
			const up = n.offsetParent as HTMLElement | null;
			if (up && up !== p.column) {
				x += up.clientLeft;
				y += up.clientTop;
			}
			n = up;
		}
		return { x, y, w: el.offsetWidth, h: el.offsetHeight };
	}

	/** The middle of what a level is placed by: its card on the way, else all of it. */
	private anchorOf(p: Placed): { x: number; y: number } {
		const cards = p.column.children;
		const on = p.card ?? (p.grid ? this.currentIn(p) : null);
		const first = (on ?? cards[0]) as HTMLElement | undefined;
		const last = (on ?? cards[cards.length - 1]) as HTMLElement | undefined;
		if (!first || !last) return { x: 0, y: 0 };
		const a = this.boxIn(p, first);
		const b = this.boxIn(p, last);
		return { x: (a.x + b.x + b.w) / 2, y: (a.y + b.y + b.h) / 2 };
	}

	private layout(animate: boolean): void {
		const { width, height } = this.size();
		// Hidden (a background tab, a minimized window): placed when it shows again.
		if (width === 0 || height === 0) return;
		this.el.toggleClass("is-settling", animate);
		for (const p of this.placed) if (p.grid) this.grids.size(p.mother, p.grid);
		if (this.vertical) return this.layoutRows(width, height);
		const xs = columnPositions(this.placed.map((p) => (p.grid ? p.grid.offsetWidth : p.reach)), this.gap());
		const mid = this.placed[this.middle];
		const cur = this.currentIn(mid);
		// In a grid the card in hand is not at the start of its column.
		const centerX = mid ? xs[this.middle]! + (cur && mid.grid ? this.boxIn(mid, cur).x - mid.grid.offsetLeft : 0) + (cur ? cur.offsetWidth : mid.width) / 2 : 0;
		const left = Math.round(width / 2 - centerX);
		const tops: number[] = [];
		this.track.style.transform = `translateX(${left}px)`;
		const clips = columnClips(xs, this.host.options().cutGap);
		this.placed.forEach((p, i) => {
			p.column.style.left = `${xs[i]}px`;
			// Nothing of this column shows past the start of the next one (wide siblings, big images).
			const clip = clips[i];
			p.column.toggleClass("is-clipped", clip !== null);
			p.column.setCssProps({ "--opc-column-clip": clip === null ? "" : `${clip}px` });
			// The children's block: its middle, so it sits level with its parent.
			tops[i] = Math.round(height / 2 - this.anchorOf(p).y + (this.shifts[i] ?? 0));
			p.column.style.transform = `translateY(${tops[i]}px)`;
		});
		this.frame((i, el) => {
			const p = this.placed[i]!;
			const b = this.boxIn(p, el);
			return { ...b, x: left + xs[i]! + b.x - (p.column.hasClass("is-clipped") ? 8 : 0), y: tops[i]! + b.y };
		});
		this.applyView();
	}

	/**
	 * Top to bottom: each level a row, the next row right below the card it continues from (its
	 * height at actual size, else the tallest card of the row: heights are only known once the
	 * text is laid out, so they are measured here); the current card's row in the middle of the
	 * screen; each row's card on the way at mid-width and the children's row centered under it.
	 */
	private layoutRows(width: number, height: number): void {
		const reach = this.placed.map((p) => {
			if (p.grid) return p.grid.offsetHeight;
			const cards = Array.from(p.column.children).filter((c): c is HTMLElement => c.instanceOf(HTMLElement) && (c.hasClass("opc-columns-card") || c.hasClass("opc-columns-pair")));
			const tallest = Math.max(0, ...cards.map((c) => c.offsetHeight));
			return this.actualLevels && p.card ? (p.card.closest<HTMLElement>(".opc-columns-pair") ?? p.card).offsetHeight : tallest;
		});
		const ys = columnPositions(reach, this.gap());
		const clips = columnClips(ys, this.host.options().cutGap);
		const mid = this.placed[this.middle];
		const cur = this.currentIn(mid);
		const centerY = mid ? ys[this.middle]! + (cur && mid.grid ? this.boxIn(mid, cur).y - mid.grid.offsetTop : 0) + (cur ? cur.offsetHeight : reach[this.middle]!) / 2 : 0;
		const top = Math.round(height / 2 - centerY);
		const lefts: number[] = [];
		this.track.style.transform = `translateY(${top}px)`;
		this.placed.forEach((p, i) => {
			p.column.style.top = `${ys[i]}px`;
			const clip = clips[i];
			p.column.toggleClass("is-clipped", clip !== null);
			p.column.setCssProps({ "--opc-column-clip": clip === null ? "" : `${clip}px` });
			lefts[i] = Math.round(width / 2 - this.anchorOf(p).x + (this.shifts[i] ?? 0));
			p.column.style.transform = `translateX(${lefts[i]}px)`;
		});
		this.frame((i, el) => {
			const p = this.placed[i]!;
			const b = this.boxIn(p, el);
			return { ...b, x: lefts[i]! + b.x, y: top + ys[i]! + b.y - (p.column.hasClass("is-clipped") ? 8 : 0) };
		});
		this.applyView();
	}

	/**
	 * Places the grids, and brings the last one into view: the zoom stays as it is, only the view moves
	 * (31 Dec 12:43). With its mother beside it when there is room, else the grid, else its start.
	 * `at`: where a part of level `i` is.
	 */
	private frame(at: (level: number, el: HTMLElement) => Box): void {
		for (const [i, p] of this.placed.entries()) if (p.grid) this.grids.put(p.mother, at(i, p.grid));
		if (!this.fit) return;
		// By the sign the grid first opened; otherwise the last one.
		const i = this.shownWay === "line" || this.shownWay === "attached" ? this.placed.findIndex((p) => p.grid) : this.placed.reduce((n, p, m) => (p.grid ? m : n), -1);
		if (i < 0) return;
		const grid = at(i, this.placed[i]!.grid!);
		const before = this.placed[i - 1];
		const mother = before?.card ?? this.currentIn(before);
		const under = this.placed[i + 1]?.column.firstElementChild;
		const { zoom } = this.view;
		const size = this.size();
		// The open list of ways never lies over the grid, where there is room beside it.
		const list = this.waysEl ? this.waysEl.offsetLeft + this.waysEl.offsetWidth : 0;
		const taken = list * 2 < size.width ? list : 0;
		const over = this.study?.height() ?? 0;
		const cur = this.currentIn(this.placed[i]);
		const card = cur ? at(i, cur) : null;
		const up = mother ? [at(i - 1, mother)] : [];
		const down = under?.instanceOf(HTMLElement) ? [at(i + 1, under)] : [];
		// What goes on from the grid comes before what it came from.
		const wishes = [[...up, ...down], ...(under?.hasClass("opc-columns-beside") ? [down, up] : [up]), []];
		const along = (from: "x" | "y", len: "w" | "h", room: number, start: number): number => {
			const spans = wishes.map((list) => {
				const all = [grid, ...list];
				const a = Math.min(...all.map((b) => b[from]));
				return { a, l: Math.max(...all.map((b) => b[from] + b[len])) - a };
			});
			const fits = spans.find((s) => s.l * zoom + FIT_MARGIN <= room);
			if (fits) return start + (room - fits.l * zoom) / 2 - fits.a * zoom;
			// Larger than the view: the card in hand in the middle, else from its start; no empty room past its ends.
			const first = start + FIT_MARGIN / 2 - grid[from] * zoom;
			if (!card) return first;
			const end = start + room - FIT_MARGIN / 2 - (grid[from] + grid[len]) * zoom;
			return Math.min(first, Math.max(end, start + room / 2 - (card[from] + card[len] / 2) * zoom));
		};
		this.view = { zoom, x: Math.round(along("x", "w", size.width - taken, taken)), y: Math.round(along("y", "h", size.height - over, over)) };
	}

	private applyView(): void {
		this.zoomEl.style.transform = `translate(${this.view.x}px, ${this.view.y}px) scale(${this.view.zoom})`;
		this.grids.place(this.view);
		this.el.toggleClass("is-zoomed", Math.abs(this.view.zoom - 1) > 0.01);
	}

	shownZoom(): number {
		return this.view.zoom;
	}

	showZoom(zoom: number): void {
		const { fit } = this;
		this.zoomBy(zoom / this.view.zoom);
		// Opened again at the zoom it was left: still on its grid.
		if (fit) {
			this.fit = true;
			this.layout(false);
		}
	}

	/** Zooms by `factor` around a screen point (default: the middle). */
	zoomBy(factor: number, at?: { x: number; y: number }, pinch = false): void {
		if (this.zoomInto.step(this.view.zoom, MAX_ZOOM, factor, at, pinch)) return;
		const { width, height } = this.size();
		const r = this.el.getBoundingClientRect();
		this.fit = false;
		const point = at ? { x: at.x - r.left, y: at.y - r.top } : { x: width / 2, y: height / 2 };
		this.view = zoomAround(this.view, Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, this.view.zoom * factor)), point);
		this.applyView();
	}

	// ---------- touch, mouse and wheel ----------

	private columnAt(target: EventTarget | null): number {
		const el = (target as HTMLElement | null)?.closest?.(".opc-columns-column");
		return el ? this.placed.findIndex((p) => p.column === el) : -1;
	}

	/**
	 * The column under a screen point, by where the columns are (not by the element hit: with a
	 * tool on, its overlay lies over the columns and gets every press).
	 */
	private columnAtPoint(x: number, y: number): number {
		return this.placed.findIndex((p) => {
			const r = p.column.getBoundingClientRect();
			return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
		});
	}

	/** The view's own work on the cards (moving, lasso, a tool, flash cards): the grids are cards like the others. */
	private owned(): boolean {
		return this.moving || this.picking || !!this.tool || !!this.study;
	}

	/** Before a grid takes a press: the second finger of a pinch, and every press while the view itself works on the cards. */
	private onEarly = (evt: PointerEvent) => {
		const touch = evt.pointerType === "touch";
		const at = { x: evt.clientX, y: evt.clientY };
		if (evt.type !== "pointerdown") {
			if (evt.type === "pointermove") {
				if (this.touches.has(evt.pointerId)) this.touches.set(evt.pointerId, at);
			} else this.touches.delete(evt.pointerId);
			return;
		}
		if (touch && evt.isPrimary) this.touches.clear();
		if (touch) this.touches.set(evt.pointerId, at);
		const target = evt.target as HTMLElement;
		if (!this.grids.holds(target) || target.closest("textarea")) return;
		if (touch && this.touches.size === 2) {
			const [first] = [...this.touches.entries()];
			this.grids.letGo();
			this.pointers = new Map([first!]);
			this.press = null;
			this.onDown(evt);
		} else if (this.owned() && !target.closest(".opc-columns-add, .opc-columns-names")) this.onDown(evt);
	};

	private onDown = (evt: PointerEvent) => {
		evt.stopPropagation();
		if (this.editing && (evt.target as HTMLElement).closest(".opc-columns-editor")) return;
		// The first contact of a new gesture: a contact whose release never came (it happens on
		// tablets, or the release landed in another pane) is forgotten, or the next finger would pinch.
		if (evt.isPrimary && this.pointers.size) {
			this.pointers.clear();
			this.pinch = null;
			this.press = null;
		}
		// A drag by touch fires no click: only a click right after a drag is dropped.
		if (this.pointers.size === 0) this.swallowUntil = 0;
		this.pointers.set(evt.pointerId, { x: evt.clientX, y: evt.clientY });
		if (this.pointers.size === 2) {
			// A second finger: pinch to zoom.
			this.endCarry(false);
			const [a, b] = [...this.pointers.values()];
			this.pinch = { dist: Math.hypot(a!.x - b!.x, a!.y - b!.y) || 1, zoom: this.view.zoom };
			if (this.press) this.press.pinch = true;
			return;
		}
		if (this.pointers.size > 2) return;
		if (evt.pointerType === "mouse" && evt.button !== 0) return;
		// A press whose release never came: its cards stay where they were.
		this.endCarry(false);
		const carried = this.carries(evt.clientX, evt.clientY);
		// A finger on a tool's overlay (it moves the view, or taps a card: see onUp): no emulated
		// mouse press after it, which would take the focus from a card opened for editing by the tap.
		if (evt.pointerType === "touch" && (evt.target as HTMLElement).closest(TOOL_OVERLAYS)) evt.preventDefault();
		const inColumn = this.columnAt(evt.target);
		this.clearLongPress();
		if (evt.pointerType !== "mouse" && this.host.editable() && !this.tool && !this.moving && !this.study) {
			const at = { x: evt.clientX, y: evt.clientY };
			this.longPress = this.el.win.setTimeout(() => {
				this.longPress = 0;
				const press = this.press;
				if (!press || press.moved || press.pinch) return;
				const id = this.cardIdAt(at.x, at.y);
				if (!id) return;
				// The release that follows is not a tap. Dragged on from here, the menu goes and the card comes along.
				this.swallowUntil = performance.now() + 600;
				press.held = { id, menu: this.cardMenu(id, at.x, at.y) };
			}, LONG_PRESS_MS);
		}
		this.press = { id: evt.pointerId, x: evt.clientX, y: evt.clientY, column: inColumn >= 0 ? inColumn : this.columnAtPoint(evt.clientX, evt.clientY), moved: false, pinch: false, carried };
	};

	private onMove = (evt: PointerEvent) => {
		const prev = this.pointers.get(evt.pointerId);
		if (!prev) return;
		const now = { x: evt.clientX, y: evt.clientY };
		this.pointers.set(evt.pointerId, now);
		if (this.pinch && this.pointers.size >= 2) {
			evt.preventDefault();
			const [a, b] = [...this.pointers.values()];
			// Went on into the Infinite paper: it zooms with these fingers. Given back: afresh here.
			if (this.zoomInto.over()) return this.zoomInto.follow(a!, b!);
			if (this.zoomInto.backFromOver()) {
				this.pinch = { dist: Math.hypot(a!.x - b!.x, a!.y - b!.y) || 1, zoom: this.view.zoom };
				return;
			}
			const dist = Math.hypot(a!.x - b!.x, a!.y - b!.y);
			// Not capped here: zoomBy caps it, and a pinch pushed past the limit goes on in the Infinite paper.
			const target = Math.max(MIN_ZOOM, (this.pinch.zoom * dist) / this.pinch.dist);
			this.zoomBy(target / this.view.zoom, { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 }, true);
			return;
		}
		const press = this.press;
		if (!press || press.id !== evt.pointerId || press.pinch) return;
		if (!press.moved && Math.hypot(now.x - press.x, now.y - press.y) < (press.held ? HELD_MOVE : TAP_MOVE)) return;
		if (!press.moved) {
			press.moved = true;
			if (press.held) {
				press.held.menu?.hide();
				press.carried = press.held.id;
			}
			if (!this.picking && !press.carried) this.fit = false;
			this.clearLongPress();
			if (press.carried) this.startCarry(press.carried, now.x, now.y);
			else if (this.picking) this.startLasso(press.x, press.y);
			this.el.addClass("is-dragging");
			this.el.removeClass("is-settling");
			try {
				this.el.setPointerCapture(evt.pointerId);
			} catch {
				// Synthetic or ended pointers can't be captured; the drag still works over the view.
			}
		}
		evt.preventDefault();
		if (press.carried) return this.moveCarry(now.x, now.y);
		if (this.lasso) {
			this.moveLasso(now.x, now.y);
			return;
		}
		// Along a level (up and down a column, sideways along a row): that level only (to reach what
		// a big card hides), or the whole view between levels; across the levels: all of them.
		const along = this.vertical ? now.x - prev.x : now.y - prev.y;
		const across = this.vertical ? now.y - prev.y : now.x - prev.x;
		if (press.column >= 0) this.shifts[press.column] = (this.shifts[press.column] ?? 0) + along / this.view.zoom;
		this.el.addClass("is-moved");
		const free = press.column >= 0 ? 0 : along;
		this.view = this.vertical ? { ...this.view, x: this.view.x + free, y: this.view.y + across } : { ...this.view, x: this.view.x + across, y: this.view.y + free };
		this.layout(false);
	};

	private onUp = (evt: PointerEvent) => {
		this.pointers.delete(evt.pointerId);
		if (this.pointers.size < 2) {
			this.pinch = null;
			this.zoomInto.end();
		}
		this.clearLongPress();
		const press = this.press;
		if (press?.id !== evt.pointerId) return;
		this.press = null;
		this.el.removeClass("is-dragging");
		if (this.carry) {
			this.swallowUntil = performance.now() + 300;
			this.endCarry(true);
			return;
		}
		if (this.lasso) {
			this.endLasso();
			this.swallowUntil = performance.now() + 300;
			return;
		}
		if (press.moved || press.pinch || press.held) {
			this.swallowUntil = performance.now() + 300;
			return;
		}
		if (press.title && !this.owned()) {
			// The title of the last grid: back to the level of the card it belongs to, that is the grid now (1 Jan).
			// Else (and for the card at the top): to that card, at the same zoom; its grid stays open.
			const { ways } = this.host.options();
			const back = (ways === "last" || ways === "next" || ways === "names") && !!this.closes(press.title);
			this.closed = back ? press.title : "";
			this.aimCard = !back;
			if (press.title !== this.last?.current) this.host.open(press.title);
			else this.redraw();
			return;
		}
		// A finger tap while a tool is on: the tool's overlay lies over the cards and the finger
		// didn't draw (fingers move the view then), so the tap goes to the card under it, as without
		// the tool: finger drag = move, finger tap = go to the card, pen = draw.
		const overlay = (evt.target as HTMLElement | null)?.closest?.(TOOL_OVERLAYS);
		if (overlay && evt.pointerType === "touch") {
			const hit = this.underOverlays(evt.clientX, evt.clientY);
			// The click that follows lands on the overlay: it is this tap, already handled.
			this.swallowUntil = performance.now() + 400;
			if (hit) this.tap(hit, evt);
		}
	};

	/** The element of the view under a screen point, below the tools' overlays. */
	private underOverlays(x: number, y: number): HTMLElement | null {
		for (const el of this.el.doc.elementsFromPoint(x, y)) {
			if (!el.instanceOf(HTMLElement) || !this.el.contains(el)) continue;
			if (el.closest(TOOL_OVERLAYS) || el.closest(".opc-ink-preview")) continue;
			return el.closest(".opc-columns-zoom") || this.grids.holds(el) ? el : null;
		}
		return null;
	}

	private onCancel = (evt: PointerEvent) => {
		this.pointers.delete(evt.pointerId);
		if (this.pointers.size < 2) {
			this.pinch = null;
			this.zoomInto.end();
		}
		if (this.press?.id === evt.pointerId) this.press = null;
		this.el.removeClass("is-dragging");
		this.clearLongPress();
		this.dropLasso();
		this.endCarry(false);
	};

	private onWheel = (evt: WheelEvent) => {
		evt.preventDefault();
		evt.stopPropagation();
		if (evt.ctrlKey || evt.metaKey) {
			this.zoomBy(Math.exp(-evt.deltaY / 300), { x: evt.clientX, y: evt.clientY });
			return;
		}
		this.wheel += evt.deltaY;
		const now = performance.now();
		if (Math.abs(this.wheel) < WHEEL_STEP || now - this.lastStep < WHEEL_PAUSE) return;
		this.host.sibling(this.wheel);
		this.wheel = 0;
		this.lastStep = now;
	};

	/** Links open, a tap on a card goes there, a second tap on it edits it. */
	private onClick = (evt: MouseEvent) => {
		const target = evt.target as HTMLElement;
		// The bars of the tools and the buttons on the card take their own clicks.
		if (target.closest(".opc-columns-editor, .opc-columns-add, .opc-columns-resize")) return;
		const inGrid = this.grids.holds(target);
		if (!inGrid && !target.closest(".opc-columns-zoom")) return;
		// A grid takes its own taps; links and names are the same everywhere.
		if (inGrid && !this.owned() && !target.closest("a, .opc-columns-name")) return;
		evt.preventDefault();
		evt.stopPropagation();
		if (performance.now() < this.swallowUntil) {
			this.swallowUntil = 0;
			return;
		}
		this.tap(target, evt);
	};

	/** A tap on `target`: links open, a card goes there, a second tap on the current card edits it. */
	private tap(target: HTMLElement, evt: MouseEvent): void {
		if (target.closest(".opc-columns-editor, .opc-columns-add, .opc-columns-resize")) return;
		const link = target.closest<HTMLAnchorElement>("a");
		if (link && this.openLink(link, evt)) return;
		const kid = target.closest<HTMLElement>(".opc-columns-name")?.dataset.kid;
		if (kid && !this.picking) return this.host.open(kid);
		const mother = target.closest<HTMLElement>(".opc-columns-small")?.dataset.mother;
		if (mother && !this.picking) return this.turnGrid(mother);
		const card = target.closest<HTMLElement>(".opc-columns-card");
		const id = card?.dataset.id;
		if (this.picking) {
			// With the lasso on, a tap picks the card or drops it again; beside the cards, drops all.
			if (!id) this.picked.clear();
			else if (this.picked.has(id)) this.picked.delete(id);
			else this.picked.add(id);
			this.markPicked();
			this.renderTools();
			return;
		}
		if (!card || !id) return;
		if (this.study && !this.study.isOpen(id)) {
			// A covered word shows by itself; the rest of the card in hand shows all of it.
			const piece = target.closest<HTMLElement>(".opc-fc-hide:not(.is-shown)");
			if (piece) return piece.addClass("is-shown");
			if (card.hasClass("is-current")) return this.study.reveal(id);
		}
		const now = Date.now();
		const twice = this.lastTap.id === id && now - this.lastTap.at < DOUBLE_TAP_MS;
		this.lastTap = { id, at: now };
		if (twice && card.hasClass("is-current") && !this.study) {
			this.lastTap = { id: "", at: 0 };
			this.edit(id);
		} else if (card.hasClass("is-current")) this.closed ? this.reopen() : this.recenter();
		else this.host.open(id);
	}

	private openLink(link: HTMLAnchorElement, evt: MouseEvent): boolean {
		if (link.hasClass("internal-link")) {
			const href = link.dataset.href ?? link.getAttribute("href") ?? "";
			const card = this.cardLinkTarget(href);
			if (card) this.host.open(card);
			else void this.app.workspace.openLinkText(href, this.canvas.view.file?.path ?? "", Keymap.isModEvent(evt));
			return true;
		}
		const href = link.getAttribute("href") ?? "";
		if (link.hasClass("external-link") || /^[a-z][a-z0-9+.-]*:/i.test(href)) {
			window.open(href, "_blank");
			return true;
		}
		return false;
	}

	/** The card of this canvas a link points to (as page links do), if any. */
	private cardLinkTarget(href: string): string | null {
		const hash = href.indexOf("#");
		if (hash < 0) return null;
		const path = href.slice(0, hash);
		const file = this.canvas.view.file;
		const dest = path ? this.app.metadataCache.getFirstLinkpathDest(path, file?.path ?? "") : file;
		const id = href.slice(hash + 1).replace(/^\^/, "");
		return dest && dest === file && this.canvas.nodes.has(id) ? id : null;
	}

	// ---------- editing ----------

	/** Edits a text card in place; `fresh`: a card just added, taken away again if left empty. */
	edit(id: string, fresh = false): void {
		const node = this.canvas.nodes.get(id);
		const card = this.cardEl(id);
		if (!node || !card || nodeType(node) !== "text" || this.editing || !this.host.editable()) return;
		const before = node.text ?? "";
		const body = card.querySelector<HTMLElement>(".opc-columns-body");
		body?.hide();
		card.addClass("is-editing");
		const input = card.createEl("textarea", { cls: "opc-columns-editor", attr: { dir: "auto", rows: "1" } });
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
			card.removeClass("is-editing");
			if (fresh && (cancelled || !input.value.trim())) {
				this.host.discard(id);
				return;
			}
			if (cancelled || input.value === before) {
				input.remove();
				body?.show();
				return;
			}
			if (!this.host.save(id, input.value)) new Notice(this.ctx.t("presentation.columns.saveFailed"));
			// In a grid the view stays where it was.
			this.redraw(this.grids.holds(card));
		});
		this.editing = { id, input };
		input.focus();
		fit();
	}

	// ---------- lasso and the card menu ----------

	private togglePicking(): void {
		if (this.picking) {
			this.endPicking();
			return;
		}
		// Tools take turns: the lasso ends a drawing tool.
		if (this.tool) this.host.useTool(this.tool);
		this.setMoving(false);
		this.picking = true;
		this.el.addClass("is-picking");
		this.renderTools();
	}

	private endPicking(): void {
		this.picking = false;
		this.picked.clear();
		this.dropLasso();
		this.el.removeClass("is-picking");
		this.markPicked();
		this.renderTools();
	}

	private markPicked(): void {
		for (const card of Array.from(this.el.querySelectorAll<HTMLElement>(".opc-columns-card[data-id]"))) card.toggleClass("is-picked", this.picked.has(card.dataset.id!));
	}

	private cardIdAt(x: number, y: number): string | null {
		const hit = this.underOverlays(x, y);
		return hit?.closest<HTMLElement>(".opc-columns-card")?.dataset.id ?? null;
	}

	private clearLongPress(): void {
		if (!this.longPress) return;
		this.el.win.clearTimeout(this.longPress);
		this.longPress = 0;
	}

	private startLasso(x: number, y: number): void {
		this.dropLasso();
		const ns = "http://www.w3.org/2000/svg";
		const svg = this.el.doc.createElementNS(ns, "svg");
		svg.addClass("opc-toc-lasso");
		const line = this.el.doc.createElementNS(ns, "polyline");
		svg.appendChild(line);
		this.el.appendChild(svg);
		this.lasso = { points: [{ x, y }], svg, line };
	}

	private moveLasso(x: number, y: number): void {
		const l = this.lasso;
		if (!l) return;
		l.points.push({ x, y });
		const r = this.el.getBoundingClientRect();
		l.line.setAttribute("points", l.points.map((p) => `${Math.round(p.x - r.left)},${Math.round(p.y - r.top)}`).join(" "));
	}

	/** The cards whose middle is inside the loop join the picks. */
	private endLasso(): void {
		const l = this.lasso;
		this.dropLasso();
		if (!l || l.points.length < 3) return;
		for (const card of Array.from(this.el.querySelectorAll<HTMLElement>(".opc-columns-card[data-id]"))) {
			const r = card.getBoundingClientRect();
			if (inPolygon({ x: r.left + r.width / 2, y: r.top + r.height / 2 }, l.points)) this.picked.add(card.dataset.id!);
		}
		this.markPicked();
		this.renderTools();
	}

	private dropLasso(): void {
		this.lasso?.svg.remove();
		this.lasso = null;
	}

	/** Right click on a card: its menu (as a long press with a finger or the pen). */
	private onContext = (evt: MouseEvent) => {
		const id = (evt.target as HTMLElement).closest<HTMLElement>(".opc-columns-card")?.dataset.id;
		if (!id || this.editing) return;
		evt.preventDefault();
		evt.stopPropagation();
		if (performance.now() - this.menuAt < 800) return;
		this.cardMenu(id, evt.clientX, evt.clientY);
	};

	/**
	 * The menu of a card and the cards picked with it (the same as in the grid): cut, copy, paste
	 * next to it (as its sibling) or inside it (as its child), background, border, text size,
	 * font, delete. A cut card takes its branch along.
	 */
	private cardMenu(id: string, x: number, y: number): Menu | null {
		const target = this.canvas.nodes.get(id);
		if (!target || !this.host.editable()) return null;
		this.menuAt = performance.now();
		const ids = (this.picked.has(id) ? [...this.picked] : [id]).filter((i) => this.canvas.nodes.has(i));
		return showCardMenu(
			{
				ctx: this.ctx,
				canvas: this.canvas,
				el: this.el,
				palette: () => this.host.palette(),
				keepColor: (hex) => this.host.keepColor(hex),
				levelParent: (card) => {
					const parent = this.host.parentOf(card.id);
					return parent ? (this.canvas.nodes.get(parent) ?? null) : null;
				},
				done: () => {
					this.picked.clear();
					this.markPicked();
					this.renderTools();
				},
			},
			ids,
			target,
			x,
			y,
		);
	}

	/** True while a card is being edited here (keys go to the editor). */
	isEditing(): boolean {
		return !!this.editing;
	}

	/** In panes: where the view sits, as fractions of the board (null: the whole board). */
	place(rect: { x: number; y: number; w: number; h: number } | null, active = false): void {
		const pct = (v: number) => `${(v * 100).toFixed(3)}%`;
		this.el.toggleClass("is-pane", !!rect);
		this.el.toggleClass("is-active-pane", !!rect && active);
		if (rect) this.el.setCssStyles({ inset: "auto", left: pct(rect.x), top: pct(rect.y), width: pct(rect.w), height: pct(rect.h) });
		else this.el.setCssStyles({ inset: "", left: "", top: "", width: "", height: "" });
		this.renderTools();
	}

	private offBar: (() => void) | undefined;

	destroy(): void {
		this.offBar?.();
		this.clearLongPress();
		if (this.carry) {
			this.el.win.clearTimeout(this.carry.timer);
			this.el.win.cancelAnimationFrame(this.carry.frame);
			this.carry = null;
		}
		this.resizer.disconnect();
		if (this.layoutFrame) this.el.win.cancelAnimationFrame(this.layoutFrame);
		this.editing?.input.blur();
		this.grids.destroy();
		this.small.destroy();
		this.component.unload();
		this.el.remove();
	}
}

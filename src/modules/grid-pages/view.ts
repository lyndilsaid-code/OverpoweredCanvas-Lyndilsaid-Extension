/**
 * Grid pages: a map laid out as grids on sheets (or one endless page). Each card with children is a
 * grid of its own, and each grid is the Grid mode itself (a TocView placed on the sheet): cards at
 * their size and in their colors, groups, sub-groups, names, moves between grids, one level up or
 * down. This view keeps what is around the grids: the sheets, where each grid is and how big, the
 * connectors and page links, the buttons that show or add a card's children, the lasso over
 * several grids. It starts with the first grid; a cell whose children have no grid yet has a
 * button: drag it where the child grid should go (or tap it for a place beside its mother). A cell
 * with no children has a +: rows and columns of new cards become its grid. Grids move by their
 * title; past a sheet's edge they go to the next sheet and page links take the connector's place.
 * A child grid dropped on its own cell shows inside it. What is seen is a camera's part of the page
 * (`cam`, `zoom`: no limit but the smallest grid's), so grids of any size can be zoomed into. The
 * sheets are those of handwriting: size, ruling, desk, one at a time, and the pen writes on them.
 */
import { Menu, setIcon, type App } from "obsidian";
import { numberIn, textIn } from "../../core/canvas-modes";
import type { ModuleContext } from "../../core/module";
import type { I18nKey } from "../../i18n";
import { logTrace } from "../../core/log";
import { inPolygon } from "../../geometry/ink";
import { SCHEMA_KEY, type GridFlow, type GridPagesData, type GridPlace, type PaperSpec, type SavedGridView, type SheetSide, type TocArrangement } from "../../data/schema";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { canvasDirection, mutate, randomId } from "../shared";
import { nodeText } from "../canvas-markdown/structure";
import { plainTitle } from "../../ui/title-text";
import { MAP_INK_PAGE, pagesHost, SHEET_INK_PAGE } from "../pages/api";
import { paperHost } from "../paper/api";
import { sheetSize } from "../paper/layout";
import { inkHost, type InkSurface } from "../drawing/api";
import { inkBucket } from "../infinite-paper/render";
import { mapModel } from "../presentation/map-model";
import { orderedChildren } from "../presentation/walk";
import { createCard } from "../presentation/walker";
import { TocView, type TocOptions } from "../presentation/toc";
import { gridOptionsHost } from "../presentation/api";
import { colorChoices, pickColor, readPresets } from "../presentation/card-menu";
import { barButtonsHost } from "../bar-buttons/api";
import { optionsPanel, type PanelChoice } from "../../ui/options-panel";
import { TextPromptModal } from "../../ui/text-prompt";
import { arrange, GRID_FLOWS } from "./arrange";
import { GRID_PAGES_LIMITS } from "./look";
import { SheetInk } from "./ink";
import { SplitMode } from "./split-mode";
import type { Item, Put } from "./split";
import { renderLookPanel, type GridPagesOptions } from "./look";
import { A4, OPPOSITE, borderOf, edgeRoute, fitGrid, flatten, mapPath, placeFree, placeNear, pushClear, scaledConnector, sheetAt, sheetBox, sheetCount, sheetTop, snap, type Box, type GridMode, type Sheet } from "./layout";
import { edgeFar, lengthOf, portsEdge, portsIn, portsOut, Ways, type Port } from "./route";

export type { GridPagesOptions };

type Places = Record<string, GridPlace>;
type Point = { x: number; y: number };
/** A grid on the page: its box, its scale, how deep it is, and whether it is inside its mother's cell. */
interface Placed extends Box {
	s: number;
	depth: number;
	inside: boolean;
	/** The sheet it is on (with the grid it is inside of). */
	sheet: number;
}

/** A connector as worked out (px of the page): `w` thick, on one sheet. */
interface PlannedLine {
	d: string;
	w: number;
	sheet: number;
	to?: string;
	/** It leaves a cell here (and does not come in from a link). */
	start?: boolean;
	edge?: boolean;
	loose?: boolean;
}

/** A connector to work out: from the cell `c` of the grid `outer` to the grid `p`. */
interface LinkJob {
	id: string;
	up: string;
	p: Placed;
	c: Box;
	outer: Placed;
	s: number;
	w: number;
	floating: boolean;
	here: number;
	there: number;
	via: SheetSide | undefined;
}

/** A page link on the edge of sheet `on`. */
interface PlannedLink {
	out: boolean;
	on: number;
	page: number;
	at: Point;
	target: string;
	room: number;
}

/** What is kept of the page: its sheets or not, their look, where each grid is. */
type Stored = GridPagesData & { mode: GridMode };

const FLOW_ICONS: Record<GridFlow, string> = { right: "arrow-right", around: "orbit", star: "sun", both: "move-diagonal-2", down: "arrow-down", sides: "arrow-left-right", left: "arrow-left", up: "arrow-up" };

const ZOOM_MIN = 0.02;
/** Always possible; with smaller grids, until the smallest is as big as this on screen. */
const ZOOM_MAX = 8;
const ZOOM_DEEP = 5e4;
const GLIDE_MS = 320;
/** Texts of the grids are waited for this long before they are placed without the last ones (ms). */
const DRAWN_MS = 500;
/** The page stood still this long after a move: everything is put where it is (ms). */
const SETTLE_MS = 130;
/** Grids drawn smaller than this show their cells without their contents (letters of 1 to 2 px). */
const FAR = 0.1;
const DRAG_PX = 6;
/** Room around the sheets (screen px). */
const EDGE = 16;
/** Columns (and rows) a card's new grid starts with, and the most that can be picked. */
const START = 3;
/** A connector's thickness next to the lines of the grid it leaves. */
const LINE = 1.5;
/** A page link's size, for a grid at its cards' own size (px of the page). */
const LINK = 28;
/** However small the grids are, connectors and links can still be seen (screen px). */
/** A grid gone to on the whole map is drawn no bigger than this (1: its cards' own size). */
const FRAMED = 1.4;
const LINE_SEEN = 1.75;
const LINK_SEEN = 16;
const MOST = 6;
const STEP = 1.15;
const SVG = "http://www.w3.org/2000/svg";

/** The grid's options where the grid's own are not at hand. */
const PLAIN: TocOptions = {
	mode: "free",
	perRow: START,
	cellWidth: 240,
	actualSize: true,
	fontSize: 0,
	group: { width: 2, line: "solid", radius: 0 },
	palette: [],
	levels: [],
	frame: { background: "", border: "", borderWidth: 2, radius: 0, padding: 0, minWidth: 0 },
	rememberView: false,
	openSize: 28,
	cascade: false,
	cascadeDir: "right",
};

export class GridPagesView {
	readonly el: HTMLElement;
	private readonly bar: HTMLElement;
	private readonly pickBar: HTMLElement;
	/** The part of the page looked at. */
	private readonly stage: HTMLElement;
	private readonly sheets: HTMLElement;
	/** The page bar of the sheets: back, which one, on. */
	private readonly nav: HTMLElement;
	private readonly lines: SVGSVGElement;
	/** The grids: each scaled by itself, so its drags and menus work in screen px. */
	private readonly layer: HTMLElement;
	/** Page links and the corners that make grids bigger. */
	private readonly marks: HTMLElement;
	private readonly ink: SheetInk;
	private readonly watcher: ResizeObserver;
	private readonly stageWatcher: ResizeObserver;
	private readonly page: string;
	private readonly views = new Map<string, TocView>();
	private placed = new Map<string, Placed>();
	/** Shown but not placed yet: where it was dropped, or null for a place beside its mother. */
	private readonly pending = new Map<string, Point | null>();
	/** A drag going on: where the grids it moves are now, and the sizes a corner gives them. */
	private readonly floating = new Map<string, Point>();
	private readonly sizing = new Map<string, number>();
	private readonly pickedGrids = new Set<string>();
	private selecting = false;
	private dividing = false;
	private active = "";
	/** The whole map: the grid in hand (the way to it is shown, the rest faded), and the one kept framed until the page is moved. */
	private hand = "";
	private framed = "";
	/** The last layout worked out for the whole map. */
	private spread: { key: string; at: Map<string, Point> } | null = null;
	private zoom = 1;
	/** The page point at the stage's top left. */
	private cam: Point = { x: 0, y: 0 };
	private seen = { w: 0, h: 0 };
	/** The sheets' size now, how many there are, the one shown when one shows at a time, and all there is to look at. */
	private paper: Sheet = A4;
	private count = 1;
	private turned = 0;
	private area: Box = { x: 0, y: 0, w: A4.w, h: A4.h };
	/** Each card's cell that leads to a grid, from its own grid's top left (px of the page). */
	private readonly cells = new Map<string, Box>();
	private planned: { key: string; lines: PlannedLine[]; links: PlannedLink[] } | null = null;
	/** What follows the camera: connectors, links, corners. */
	private followers: (() => void)[] = [];
	private readonly sheetEls = new Map<number, HTMLElement>();
	private gliding = 0;
	private inking = false;
	private panel: HTMLElement | null = null;
	private splitting: SplitMode | null = null;
	/** The whole map on one endless page (else: the sheets). */
	private whole = false;
	/** All of the whole map stays in view while the cards take their size, until it is moved. */
	private keepFit = false;
	private flowPanel: HTMLElement | null = null;
	/** The saved view shown (null: the pages one works on), and the list of them. */
	private saved: string | null = null;
	private viewsPanel: HTMLElement | null = null;
	private deleting = "";
	/** What is shown while the map is split into sheets, not kept yet. */
	private draft: Stored | null = null;
	/** The zoom the pen's width was fixed at (null: as wide on screen at every zoom). */
	private penAt: number | null = null;
	private inkTimer = 0;
	private inkWaiters: (() => void)[] = [];
	private destroyed = false;
	private layoutTimer = 0;
	private renderTimer = 0;
	private kids: (id: string) => string[] = () => [];
	private readonly mother = new Map<string, string>();
	private tops: string[] = [];
	private readonly touches = new Map<number, Point>();
	private pinch: { d: number; z: number; mid: Point } | null = null;
	/** Ends the gesture going on without a change (a second finger came down). */
	private abort: (() => void) | null = null;
	private picker: HTMLElement | null = null;

	constructor(
		private readonly app: App,
		private readonly ctx: ModuleContext<object>,
		readonly canvas: CanvasLike,
		private readonly options: () => GridPagesOptions,
		private readonly onClose: () => void,
		private readonly start: string | null,
		private readonly setOptions: (patch: Partial<GridPagesOptions>) => void = () => undefined,
		whole = false,
	) {
		this.whole = this.keepFit = whole;
		this.page = pagesHost.api?.current(canvas) ?? "";
		this.el = canvas.wrapperEl.createDiv({ cls: "opc-gp", attr: { dir: "ltr", tabindex: "-1" } });
		this.bar = this.el.createDiv({ cls: "opc-gp-bar" });
		this.offBar = barButtonsHost.viewBar?.(this.bar, "grid-pages", { edge: "right" });
		this.stage = this.el.createDiv({ cls: "opc-gp-stage" });
		this.sheets = this.stage.createDiv({ cls: "opc-gp-sheets" });
		this.lines = this.el.ownerDocument.createElementNS(SVG, "svg");
		this.lines.classList.add("opc-gp-lines");
		this.stage.appendChild(this.lines);
		this.layer = this.stage.createDiv({ cls: "opc-gp-layer" });
		this.ink = new SheetInk(this.stage, ctx, canvas, () => this.inkPage());
		this.marks = this.stage.createDiv({ cls: "opc-gp-marks" });
		this.nav = this.el.createDiv({ cls: "opc-gp-nav" });
		this.pickBar = this.el.createDiv({ cls: "opc-gp-pickbar" });
		this.pickBar.hide();
		this.watcher = new ResizeObserver(() => this.queueLayout());
		this.stageWatcher = new ResizeObserver(() => this.resized());
		this.el.addEventListener("keydown", this.onKey);
		this.el.addEventListener("pointerdown", (e) => !this.inking && this.onFingerDown(e), true);
		this.el.addEventListener("pointermove", (e) => !this.inking && this.onFingerMove(e), true);
		this.el.addEventListener("pointerup", (e) => !this.inking && this.onFingerUp(e), true);
		this.el.addEventListener("pointercancel", (e) => !this.inking && this.onFingerUp(e), true);
		// While the pen writes, fingers come through its overlay (once they are known not to be the hand).
		for (const [type, run] of [["pointerdown", this.onInkFinger], ["pointermove", this.onInkFingerMove], ["pointerup", this.onFingerUp], ["pointercancel", this.onFingerUp]] as const)
			this.el.addEventListener(type, (e: PointerEvent) => this.inking && run(e));
		this.el.addEventListener("pointerdown", (e) => e.stopPropagation());
		this.el.addEventListener("wheel", this.onWheel, { passive: false });
		this.stage.addEventListener("pointerdown", this.onPaper);
		this.seen = { w: this.stage.clientWidth, h: this.stage.clientHeight };
		this.paper = this.sheetOf(this.stored());
		// The first sheet, in the middle.
		if (this.seen.w > 2 * EDGE) {
			this.zoom = Math.min(1, (this.seen.w - 2 * EDGE) / this.paper.w);
			this.cam = { x: (this.paper.w - this.seen.w / this.zoom) / 2, y: -EDGE / this.zoom };
		}
		this.render();
		this.stageWatcher.observe(this.stage);
		this.el.focus({ preventScroll: true });
	}

	private offBar: (() => void) | undefined;

	destroy(): void {
		if (this.destroyed) return;
		if (this.inking) inkHost.api?.stop(this.canvas);
		this.splitting?.destroy();
		this.offBar?.();
		this.destroyed = true;
		const win = this.el.win;
		win.cancelAnimationFrame(this.gliding);
		win.cancelAnimationFrame(this.inkTimer);
		this.stageWatcher.disconnect();
		win.clearTimeout(this.layoutTimer);
		win.clearTimeout(this.drawnTimer);
		win.clearTimeout(this.slideTimer);
		win.clearTimeout(this.renderTimer);
		this.abort?.();
		this.watcher.disconnect();
		for (const v of this.views.values()) v.destroy();
		this.views.clear();
		this.el.remove();
	}

	/** The first card, the grid in use, the zoom and the part looked at. */
	place(): Record<string, unknown> {
		return { start: this.start ?? "", grid: this.active, zoom: this.zoom, x: this.cam.x, y: this.cam.y, sheet: this.turned, whole: this.whole, hand: this.whole ? this.hand : "", view: this.saved ?? "" };
	}

	showPlace(p: Record<string, unknown>): void {
		const view = textIn(p.view);
		if (view && this.savedViews().some((v) => v.id === view)) {
			this.saved = view;
			this.render();
		}
		const grid = textIn(p.grid);
		const hand = textIn(p.hand);
		if (hand && this.whole && this.everyGrid().includes(hand)) {
			this.hand = hand;
			this.sync();
		}
		if (grid && this.views.has(grid)) this.activate(grid);
		const zoom = numberIn(p.zoom, ZOOM_MIN, ZOOM_DEEP);
		const x = numberIn(p.x);
		const y = numberIn(p.y);
		if (zoom === null || x === null || y === null) return;
		this.keepFit = false;
		// The way to a grid is laid out round that grid: the place looked at was another one.
		if (hand && this.onWay()) {
			this.layout();
			return this.frame(this.hand, true);
		}
		this.zoom = zoom;
		this.cam = { x, y };
		this.turned = numberIn(p.sheet, 0, 1e6) ?? 0;
		for (const v of this.views.values()) v.refresh();
		this.layout();
	}

	close(): void {
		this.destroy();
		this.onClose();
	}

	private t(key: I18nKey, vars?: Record<string, string>): string {
		return this.ctx.t(key, vars);
	}

	// ---------- data ----------

	private savedViews(): SavedGridView[] {
		return this.ctx.data.root(this.canvas).get().gridPages?.saved ?? [];
	}

	/** The pages shown: those one works on, or a saved view's own. */
	private data(): GridPagesData {
		const own = this.saved && this.savedViews().find((v) => v.id === this.saved);
		if (own) return own;
		this.saved = null;
		return this.ctx.data.root(this.canvas).get().gridPages ?? { grids: {} };
	}

	/** Writes them back where they are from. */
	private write(next: GridPagesData): void {
		const root = this.ctx.data.root(this.canvas);
		const all = root.get().gridPages ?? { grids: {} };
		const { saved: _none, ...own } = next;
		if (this.saved) root.set({ gridPages: { ...all, saved: (all.saved ?? []).map((v) => (v.id === this.saved ? { ...v, ...own } : v)) } });
		else root.set({ gridPages: { ...own, ...(all.saved ? { saved: all.saved } : {}) } });
	}

	/** Every grid of the map is shown, also one that came later. */
	private full(): boolean {
		if (this.whole) return true;
		const g = this.draft ?? this.data();
		return g.all ?? !!g.split;
	}

	/** What is shown: the sheets, or the whole map on its endless page. */
	private stored(): Stored {
		if (this.draft) return { ...this.draft, grids: { ...this.draft.grids } };
		const g = this.data();
		if (this.whole) return { ...(g.paper ? { paper: g.paper } : {}), mode: "endless", grids: { ...(g.map?.grids ?? {}) } };
		return { ...g, mode: g.mode ?? "sheets", grids: { ...g.grids } };
	}

	/** Kept with the map; while the map is split into sheets, only tried. */
	private keep(next: Stored): void {
		if (this.draft) this.draft = next;
		else if (this.whole) {
			const g = this.data();
			const { grids: _was, ...map } = g.map ?? {};
			this.keepRoot({ ...g, map: { ...map, ...(Object.keys(next.grids).length ? { grids: next.grids } : {}) } });
		} else this.keepRoot(next);
	}

	private keepRoot(next: GridPagesData): void {
		mutate(this.ctx, this.canvas, () => this.write(next));
	}

	/** The whole map placed by itself: nothing in it was moved by hand yet. */
	private byItself(grids: Places): boolean {
		return this.whole && !this.draft && !Object.keys(grids).length;
	}

	private flow(): GridFlow {
		return this.data().map?.flow ?? "right";
	}

	/** Handwriting on the page of the whole map is not that of the sheets, and each saved view has its own. */
	private inkPage(): string {
		return inkPageOf(this.whole, this.saved);
	}

	// ---------- saved views ----------

	/** What is shown, saved under a name: from then on it is that view that is worked on. */
	saveView(name: string): void {
		if (this.canvas.readonly || this.splitting) return;
		if (this.inking) inkHost.api?.stop(this.canvas);
		const id = randomId();
		const { saved: _none, ...own } = this.data();
		const view: SavedGridView = { ...own, id, name, whole: this.whole };
		const from = this.saved;
		mutate(this.ctx, this.canvas, () => {
			const root = this.ctx.data.root(this.canvas);
			const all = root.get().gridPages ?? { grids: {} };
			root.set({ gridPages: { ...all, saved: [...(all.saved ?? []), view] } });
			// Its handwriting is a copy of its own.
			for (const whole of [false, true]) this.copyInk(inkPageOf(whole, from), inkPageOf(whole, id));
		});
		this.saved = id;
		logTrace("grid pages: view saved", id);
		this.render();
		this.fillViews();
	}

	private copyInk(from: string, to: string): void {
		const nodes = [...this.canvas.nodes.values()].flatMap((n) => {
			const extra = this.ctx.data.node(n).get();
			return extra.kind === "ink" && extra.page === from ? [{ id: randomId(), type: "text" as const, text: nodeText(n.getData()), x: n.x, y: n.y, width: n.width, height: n.height, [SCHEMA_KEY]: { ...extra, page: to } }] : [];
		});
		if (nodes.length) this.canvas.importData({ nodes, edges: [] }, false);
	}

	/** Shows a saved view, or (null) the pages one works on. */
	openView(id: string | null): void {
		if (this.splitting || id === this.saved) return;
		if (this.inking) inkHost.api?.stop(this.canvas);
		if (this.selecting) this.setSelecting(false);
		if (this.flowPanel) this.toggleFlows();
		this.closePicker();
		this.pending.clear();
		this.saved = id;
		const own = id ? this.savedViews().find((v) => v.id === id) : undefined;
		this.whole = own ? !!own.whole : !Object.keys(this.data().grids).length || this.whole;
		this.keepFit = this.whole;
		this.turned = 0;
		this.render();
		this.fit(true, 0);
		this.fillViews();
	}

	renameView(id: string, name: string): void {
		this.changeViews((all) => all.map((v) => (v.id === id ? { ...v, name } : v)));
	}

	deleteView(id: string): void {
		if (this.saved === id) this.openView(null);
		this.changeViews((all) => all.filter((v) => v.id !== id));
		mutate(this.ctx, this.canvas, () => {
			const pages = [false, true].map((whole) => inkPageOf(whole, id));
			for (const n of [...this.canvas.nodes.values()]) if (pages.includes(this.ctx.data.node(n).get().page ?? "")) this.canvas.removeNode(n);
		});
	}

	private changeViews(change: (all: SavedGridView[]) => SavedGridView[]): void {
		if (this.canvas.readonly) return;
		mutate(this.ctx, this.canvas, () => {
			const root = this.ctx.data.root(this.canvas);
			const { saved, ...g } = root.get().gridPages ?? { grids: {} };
			const next = change(saved ?? []);
			root.set({ gridPages: { ...g, ...(next.length ? { saved: next } : {}) } });
		});
		this.deleting = "";
		this.renderBar();
		this.fillViews();
	}

	private toggleViews(): void {
		if (this.viewsPanel) {
			this.viewsPanel.remove();
			this.viewsPanel = null;
			this.deleting = "";
		} else {
			if (this.panel) this.togglePanel();
			if (this.flowPanel) this.toggleFlows();
			this.viewsPanel = this.el.createDiv({ cls: "opc-zg-panel opc-gp-panel opc-gp-views-panel" });
			for (const type of ["pointerdown", "wheel", "contextmenu"]) this.viewsPanel.addEventListener(type, (e) => e.stopPropagation());
			this.fillViews();
		}
		this.renderBar();
	}

	/** The list: a tap opens one; its name and the bin beside it (tapped twice). */
	private fillViews(): void {
		if (!this.viewsPanel) return;
		const all = this.savedViews();
		const p = optionsPanel(this.viewsPanel, { title: this.t("gridPages.views"), closeLabel: this.t("gridPages.views.close"), close: () => this.toggleViews() });
		p.title(this.t(all.length ? "gridPages.views.title" : "gridPages.views.none"), this.t("gridPages.views.info"));
		const ask = (value: string, run: (name: string) => void) => new TextPromptModal(this.app, this.ctx.t, { title: this.t("gridPages.views.name"), value }, run).open();
		p.choices([{ id: "view-work", icon: "pencil-ruler", label: this.t("gridPages.views.work"), on: !this.saved, run: () => this.openView(null) }]);
		for (const v of all) {
			const row = this.viewsPanel.createDiv({ cls: "opc-gp-view-row", attr: { "data-view": v.id } });
			const open = row.createEl("button", { cls: "opc-zg-choice opc-gp-view-open", attr: { "aria-pressed": String(v.id === this.saved) } });
			open.toggleClass("is-active", v.id === this.saved);
			setIcon(open.createSpan({ cls: "opc-zg-choice-icon" }), v.whole ? "network" : "files");
			open.createSpan({ text: v.name });
			p.press(open, () => this.openView(v.id));
			if (this.canvas.readonly) continue;
			const small = (cls: string, icon: string, label: string, run: () => void) => {
				const b = row.createEl("button", { cls: `clickable-icon ${cls}`, attr: { "aria-label": label } });
				setIcon(b, icon);
				p.press(b, run);
				return b;
			};
			small("opc-gp-view-name", "pencil", this.t("gridPages.views.rename"), () => ask(v.name, (name) => this.renameView(v.id, name)));
			const sure = this.deleting === v.id;
			const bin = small("opc-gp-view-delete", sure ? "check" : "trash-2", this.t(sure ? "gridPages.views.sure" : "gridPages.views.delete"), () => {
				if (sure) return this.deleteView(v.id);
				this.deleting = v.id;
				this.fillViews();
			});
			if (sure) {
				bin.addClass("is-sure");
				bin.createSpan({ text: this.t("gridPages.views.sure") });
			}
		}
		if (!this.canvas.readonly) {
			const b = this.viewsPanel.createEl("button", { cls: "mod-cta opc-gp-view-save", text: this.t("gridPages.views.save") });
			p.press(b, () => ask(this.t("gridPages.views.new", { n: String(all.length + 1) }), (name) => this.saveView(name)));
		}
		p.done();
	}

	/** From the whole map to the sheets and back. */
	showWhole(on: boolean): void {
		if (this.splitting || on === this.whole) return;
		if (this.inking) inkHost.api?.stop(this.canvas);
		if (this.selecting) this.setSelecting(false);
		if (this.flowPanel) this.toggleFlows();
		this.closePicker();
		this.pending.clear();
		this.whole = on;
		this.keepFit = on;
		this.turned = 0;
		this.render();
		this.fit(true, 0, true);
	}

	/** The whole map laid out another way, by itself again. */
	setFlow(flow: GridFlow): void {
		const g = this.data();
		this.pending.clear();
		this.keepRoot({ ...g, map: { flow } });
		this.keepFit = true;
		this.render(false);
		this.fit(true, 0, true);
		if (this.flowPanel) this.fillFlows();
	}

	private flows(now: GridFlow, pick: (f: GridFlow) => void): PanelChoice[] {
		return GRID_FLOWS.map((f) => ({ id: `flow-${f}`, icon: FLOW_ICONS[f], label: this.t(`gridPages.flow.${f}`), on: f === now, run: () => pick(f) }));
	}

	private toggleFlows(): void {
		if (this.flowPanel) {
			this.flowPanel.remove();
			this.flowPanel = null;
		} else {
			if (this.panel) this.togglePanel();
			if (this.viewsPanel) this.toggleViews();
			this.flowPanel = this.el.createDiv({ cls: "opc-zg-panel opc-gp-panel opc-gp-flow-panel" });
			for (const type of ["pointerdown", "wheel", "contextmenu"]) this.flowPanel.addEventListener(type, (e) => e.stopPropagation());
			this.fillFlows();
		}
		this.renderBar();
	}

	private fillFlows(): void {
		if (!this.flowPanel) return;
		const p = optionsPanel(this.flowPanel, { title: this.t("gridPages.flow"), closeLabel: this.t("gridPages.flow.close"), close: () => this.toggleFlows() });
		const moved = !!Object.keys(this.data().map?.grids ?? {}).length;
		p.title(this.t(moved ? "gridPages.flow.moved" : "gridPages.flow.title"), this.t("gridPages.flow.info"));
		p.choices(this.flows(this.flow(), (f) => this.setFlow(f)));
		const o = this.options();
		p.title(this.t("gridPages.shrink"), this.t("gridPages.shrink.info"));
		const [min, max] = GRID_PAGES_LIMITS.shrink;
		p.slider({ id: "shrink", label: this.t("gridPages.shrink.label"), min, max, step: 5, value: o.shrink, show: (v) => `${v}%`, change: (shrink) => this.changeMap({ shrink }) });
		p.title(this.t("gridPages.trail"), this.t("gridPages.trail.info"));
		p.choices((["all", "way"] as const).map((k) => ({ id: `trail-${k}`, icon: k === "all" ? "network" : "route", label: this.t(`gridPages.trail.${k}`), on: o.trail === k, run: () => this.changeMap({ trail: k }) })));
		p.title(this.t("gridPages.fade"), this.t("gridPages.fade.info"));
		p.choices([false, true].map((on) => ({ id: `fade-${on ? "on" : "off"}`, icon: on ? "contrast" : "circle", label: this.t(on ? "gridPages.fade.on" : "gridPages.fade.off"), on: o.fade === on, run: () => this.changeMap({ fade: on }) })));
		p.title(this.t("gridPages.links"), this.t("gridPages.links.info"));
		p.choices([true, false].map((on) => ({ id: `links-${on ? "on" : "off"}`, icon: on ? "spline" : "eye-off", label: this.t(on ? "gridPages.links.on" : "gridPages.links.off"), on: o.links === on, run: () => this.changeMap({ links: on }) })));
		p.done();
	}

	/** How the whole map is shown: kept in the settings, seen at once. */
	private changeMap(patch: Partial<GridPagesOptions>): void {
		this.setOptions(patch);
		if (!this.hand || !this.everyGrid().includes(this.hand)) this.hand = this.tops[0] ?? "";
		this.keepFit = !patch.fade;
		this.framed = "";
		this.render(false);
		if (patch.fade) this.frame(this.hand);
		else this.fit(true, 0, true);
		this.fillFlows();
	}

	/** Every grid where it is now, before one of them is moved by hand. */
	private fixed(s: Stored): Stored {
		if (this.full() && !this.draft)
			for (const [id, p] of this.placed) {
				if (s.grids[id]) continue;
				const small = this.whole && !p.inside && !this.tops.includes(id) && this.options().shrink !== 100;
				s.grids[id] = { x: fine(p.x), y: fine(p.y), ...(small ? { scale: round(p.s) } : {}) };
			}
		return s;
	}

	// ---------- the whole map: the grid in hand ----------

	/** Only the way to the grid in hand is shown. */
	private onWay(): boolean {
		return this.whole && !this.draft && this.options().trail === "way";
	}

	/** The grid in hand and those it comes from. */
	private way(): Set<string> {
		const out = new Set<string>();
		for (let at: string | undefined = this.hand; at && !out.has(at); at = this.tops.includes(at) ? undefined : this.mother.get(at)) out.add(at);
		return out;
	}

	/** Not faded: the grid in hand, its mother and its child grids. */
	private lit(): Set<string> | null {
		if (!this.whole || this.draft || !this.options().fade) return null;
		const out = new Set([this.hand]);
		const up = this.tops.includes(this.hand) ? undefined : this.mother.get(this.hand);
		if (up) out.add(up);
		for (const k of this.kids(this.hand)) out.add(k);
		return out;
	}

	/** Another grid in hand; `go`: it is framed too. */
	private take(id: string, go: boolean): void {
		if (!this.views.has(id)) return;
		const other = this.hand !== id;
		if (go) this.keepFit = false;
		this.hand = id;
		this.activate(id);
		if (other && this.onWay()) {
			this.stopGlide();
			this.sync();
			this.layout();
		} else if (other) this.apply();
		if (go) this.frame(id);
	}

	/** On the whole map a grid gone to is framed; on the sheets the zoom stays when it can be read. */
	private goTo(id: string): void {
		if (this.whole) this.take(id, true);
		else this.scrollToGrid(id);
	}

	/** A tap on a card or beside the cards of grid `id` ("" beside them). */
	private tapped(id: string, card: string): void {
		if (!this.whole || this.selecting || this.dividing) return;
		// Only the way is shown: a card with children goes on to their grid.
		if ((this.onWay() || (this.options().fade && this.hand === id)) && card && this.views.has(card)) return this.take(card, true);
		if (this.hand !== id) this.take(id, this.onWay() || this.options().fade);
	}

	/** The grid as big as the view lets, with its child grids where there is room for them. */
	private frame(id: string, quick = false): void {
		const p = this.placed.get(id);
		const { seen } = this;
		if (!p || !seen.w || !seen.h) return;
		this.keepFit = false;
		this.framed = id;
		const all: Box[] = [p, ...this.kids(id).flatMap((k) => this.placed.get(k) ?? [])];
		const [x, y] = [Math.min(...all.map((b) => b.x)), Math.min(...all.map((b) => b.y))];
		const both: Box = { x, y, w: Math.max(...all.map((b) => b.x + b.w)) - x, h: Math.max(...all.map((b) => b.y + b.h)) - y };
		const fits = (b: Box) => Math.min((seen.w - 4 * EDGE) / b.w, (seen.h - 4 * EDGE) / b.h);
		const own = Math.min(fits(p), FRAMED / p.s);
		const wide = fits(both);
		const z = this.clampZoom(Math.min(own, Math.max(own * 0.6, wide)));
		// Not all of it fits: the grid itself does, moved towards its children.
		const middle = (from: number, size: number, all0: number, all1: number, view: number) => {
			const room = view / z;
			if (all1 - all0 <= room) return (all0 + all1 - room) / 2;
			const at = Math.min(Math.max((all0 + all1 - room) / 2, from + size + (2 * EDGE) / z - room), from - (2 * EDGE) / z);
			return size + (4 * EDGE) / z > room ? from + (size - room) / 2 : at;
		};
		this.glide({ z, x: middle(p.x, p.w, both.x, both.x + both.w, seen.w), y: middle(p.y, p.h, both.y, both.y + both.h, seen.h) }, quick);
	}

	private save(next: Stored): void {
		this.keep(next);
		this.render();
	}

	/** The sheets' look, with the default one (Settings) where they have none of their own. */
	private look(s: Stored): PaperSpec {
		const spec = s.paper ?? { format: "A4" };
		return paperHost.api?.look(spec) ?? spec;
	}

	private sheetOf(s: Stored): Sheet {
		if (!s.paper) return A4;
		const { width, height } = sheetSize(s.paper);
		return { ...A4, w: width, h: height };
	}

	private single(): boolean {
		const s = this.stored();
		return s.mode === "sheets" && !!s.paper?.single;
	}

	/** Another size or look of the sheets; everything stays on its sheet. */
	setPaper(spec: PaperSpec | null): void {
		const s = this.stored();
		const here = this.currentSheet();
		if (!spec) return this.splitting ? undefined : this.save({ ...s, mode: "endless" });
		const { stacks: _none, ...paper } = spec;
		const from = this.sheetOf(s);
		const next: Stored = { ...s, mode: "sheets", paper };
		const to = this.sheetOf(next);
		if (this.splitting) {
			this.draft = { ...next };
			this.paper = to;
			this.renderBar();
			return this.splitting.work(true);
		}
		const by = to.h - from.h;
		const moved = (y: number) => y + sheetAt(y, s.mode, from) * by;
		mutate(this.ctx, this.canvas, () => {
			if (by) {
				for (const [id, g] of Object.entries(next.grids)) next.grids[id] = { ...g, y: moved(g.y) };
				for (const n of this.ink.carriers()) n.moveAndResize({ x: n.x, y: moved(n.y), width: n.width, height: n.height });
			}
			this.write(next);
		});
		this.turned = here;
		this.paper = to;
		this.render();
		this.fit(false, here);
	}

	private setPlaces(patches: ReadonlyMap<string, Partial<GridPlace>>): void {
		const s = this.fixed(this.stored());
		for (const [id, patch] of patches) {
			const at = this.placed.get(id);
			const next: GridPlace = { ...(s.grids[id] ?? { x: at?.x ?? this.paper.margin, y: at?.y ?? this.paper.margin }), ...patch };
			for (const k of ["inside", "border", "scale", "fit"] as const) if (next[k] === undefined || next[k] === false) delete next[k];
			s.grids[id] = next;
		}
		this.save(s);
	}

	private readTree(): void {
		const { nodes, edges, order } = mapModel(this.ctx, this.canvas, this.page);
		const rtl = canvasDirection(this.canvas) === "rtl";
		const cache = new Map<string, string[]>();
		this.kids = (id) => {
			let k = cache.get(id);
			if (!k) cache.set(id, (k = orderedChildren(nodes, edges, id, rtl, order).map((n) => n.id)));
			return k;
		};
		this.mother.clear();
		for (const e of edges) if (!this.mother.has(e.to)) this.mother.set(e.to, e.from);
		const roots = [...nodes.values()].filter((n) => !this.mother.has(n.id)).sort((a, b) => a.y - b.y || a.x - b.x).map((n) => n.id);
		const first = this.start && nodes.has(this.start) ? [this.start] : roots;
		this.tops = first.filter((id) => this.kids(id).length || id === this.start);
	}

	/** Grids on the page: the first ones, and every grid placed under one shown (mothers first). */
	private shown(places: Places): string[] {
		const full = this.full();
		const out: string[] = [];
		const seen = new Set<string>();
		const way = this.onWay() ? this.way() : null;
		let level = this.tops;
		while (level.length) {
			const next: string[] = [];
			for (const id of level) {
				if (seen.has(id)) continue;
				seen.add(id);
				out.push(id);
				if (way && !way.has(id)) continue;
				for (const k of this.kids(id)) if (this.kids(k).length && (full || places[k] || this.pending.has(k))) next.push(k);
			}
			level = next;
		}
		return out;
	}

	private depthOf(id: string): number {
		let d = 0;
		for (let at = id; !this.tops.includes(at) && d < 64; d++) {
			const up = this.mother.get(at);
			if (!up) break;
			at = up;
		}
		return d;
	}

	// ---------- grids ----------

	private gridOptions(id: string): TocOptions {
		const base = gridOptionsHost.get?.() ?? PLAIN;
		const o = this.options();
		return {
			...base,
			mode: "free",
			perRow: START,
			lassoMenu: false,
			rememberView: false,
			cascade: false,
			cascadeAll: false,
			frame: { ...base.frame, padding: 0, minWidth: 0 },
			// The table look: cards at their size, the grid's lines thicker than the groups inside.
			zoomGrid: { ...base.zoomGrid, actualSize: true, groupLook: o.groups === "fill" ? "colors" : "frames", groupFill: o.groups === "both", strength: o.strength, loose: o.loose, lineStyle: o.lineStyle, lineColor: o.lineColor, paint: "fill", table: true, clear: false, reveal: "zoom", subSize: "real", order: "rows", tap: false, tapIn: false, line: borderOf(id, (x) => this.mother.get(x), this.stored().grids, o.border) },
		};
	}

	/** Grids whose texts are not there yet: nothing is placed anew for each of them, but once for all. */
	private readonly undrawn = new Set<string>();
	private drawnTimer = 0;

	private drawn(id: string, whole: boolean): void {
		if (!whole) {
			this.undrawn.add(id);
			if (!this.drawnTimer)
				this.drawnTimer = this.el.win.setTimeout(() => {
					// One of them takes long (a picture, a note): the rest does not wait for it.
					this.drawnTimer = 0;
					this.undrawn.clear();
					this.queueLayout();
				}, DRAWN_MS);
			return;
		}
		if (!this.undrawn.delete(id) || this.undrawn.size) return;
		this.el.win.clearTimeout(this.drawnTimer);
		this.drawnTimer = 0;
		this.queueLayout();
	}

	private makeGrid(id: string): void {
		const view = new TocView(
			this.app,
			this.ctx,
			this.canvas,
			() => this.gridOptions(id),
			(patch) => {
				// The look on the page is the page's own; the colors kept are the grid's.
				if (patch.palette) gridOptionsHost.set?.({ palette: patch.palette });
			},
			() => this.close(),
			{ page: this.page, parent: id },
			"zoom",
			{
				parent: this.layer,
				scale: () => this.zoom * (this.placed.get(id)?.s ?? 1),
				depth: () => this.depthOf(id),
				drawn: (whole) => this.drawn(id, whole === true),
				pan: (dx, dy) => this.panBy(dx, dy),
				pressed: () => this.activate(id),
				grab: (e) => this.dragGrid(e, id),
				lasso: (e) => this.lasso(e),
				head: (el) => this.headTools(el, id),
				cell: (el, card, children) => this.cellTools(el, card, children),
				select: () => this.setSelecting(!this.selecting),
				divide: () => this.setDividing(!this.dividing),
				cells: () => this.options().cells,
				order: () => this.colorNumber(id),
				tap: (card, twice) => (twice ? view.edit(card) : this.tapped(id, card)),
			},
		);
		view.element().dataset.grid = id;
		view.paneAt = (x, y, from) => this.gridAt(x, y, from);
		if (this.selecting) view.setSelecting(true);
		if (this.dividing) view.setDividing(true);
		this.views.set(id, view);
		this.watcher.observe(view.sheetElement());
	}

	/** Sister grids next to each other, and a mother and her child, never have the same color. */
	private colorNumber(id: string): number {
		const up = this.mother.get(id);
		return this.depthOf(id) * 3 + Math.max(0, up ? this.kids(up).indexOf(id) : this.tops.indexOf(id));
	}

	/** The choices of how the grids look: tried at once, kept in the settings. */
	private change(patch: Partial<GridPagesOptions>): void {
		this.setOptions(patch);
		for (const v of this.views.values()) if (!v.isEditing()) v.refresh();
		this.renderBar();
		this.layout();
		this.fillPanel();
	}

	private togglePanel(): void {
		if (this.panel) {
			this.panel.remove();
			this.panel = null;
		} else {
			if (this.flowPanel) this.toggleFlows();
			if (this.viewsPanel) this.toggleViews();
			this.panel = this.el.createDiv({ cls: "opc-zg-panel opc-gp-panel" });
			for (const type of ["pointerdown", "wheel", "contextmenu"]) this.panel.addEventListener(type, (e) => e.stopPropagation());
			this.fillPanel();
		}
		this.renderBar();
	}

	private fillPanel(): void {
		if (!this.panel) return;
		const presets = readPresets(this.el.doc);
		renderLookPanel(this.panel, {
			t: this.ctx.t,
			options: this.options,
			set: (patch) => this.change(patch),
			colors: colorChoices(this.ctx.t, presets, gridOptionsHost.get?.()?.palette ?? []),
			pick: (now, done) => pickColor(this.el, now || undefined, () => undefined, done, this.t("common.colorPop")),
			close: () => this.togglePanel(),
		});
	}

	/** Another grid under a point, for cards dragged out of `from` (the innermost one). */
	private gridAt(x: number, y: number, from: TocView): TocView | null {
		let best: { v: TocView; depth: number } | null = null;
		for (const [id, v] of this.views) {
			const r = v.element().getBoundingClientRect();
			if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
			const depth = this.placed.get(id)?.depth ?? 0;
			if (!best || depth > best.depth) best = { v, depth };
		}
		return best && best.v !== from ? best.v : null;
	}

	private activate(id: string): void {
		this.closePicker();
		if (this.active === id) return;
		this.active = id;
		for (const [k, v] of this.views) v.element().toggleClass("is-active-grid", k === id);
		this.renderBar();
	}

	/** Everything drawn again now; `cards` false: only placed again (nothing in the grids changed). */
	render(cards = true): void {
		if (this.destroyed) return;
		const had = new Set(this.views.keys());
		this.sync();
		this.ink.draw();
		// (Those just made are drawn already.)
		if (cards) for (const [id, v] of this.views) if (had.has(id) && !v.isEditing()) v.refresh();
		this.renderBar();
		this.layout();
	}

	/** The board changed: drawn again soon. `card`: only how that card is. */
	changed(card?: string): void {
		if (card === undefined) for (const v of this.views.values()) v.schedule();
		else for (const id of [card, this.mother.get(card) ?? ""]) this.views.get(id)?.schedule();
		if (this.renderTimer) return;
		this.renderTimer = this.el.win.setTimeout(() => {
			this.renderTimer = 0;
			if (this.destroyed) return;
			this.sync();
			this.ink.draw();
			this.renderBar();
			this.layout();
		}, 120);
	}

	/** A view for each grid on the page, none for those gone. */
	private sync(): void {
		this.readTree();
		if (this.whole && !this.everyGrid().includes(this.hand)) this.hand = this.tops[0] ?? "";
		const ids = this.shown(this.stored().grids);
		const on = new Set(ids);
		for (const [id, v] of this.views)
			if (!on.has(id)) {
				this.watcher.unobserve(v.sheetElement());
				v.destroy();
				this.views.delete(id);
				this.undrawn.delete(id);
				this.pickedGrids.delete(id);
			}
		for (const id of ids) if (!this.views.has(id)) this.makeGrid(id);
		if (!this.views.has(this.active)) this.active = ids[0] ?? "";
		for (const [k, v] of this.views) v.element().toggleClass("is-active-grid", k === this.active);
		this.stage.querySelector(".opc-gp-empty")?.remove();
		if (!ids.length) this.stage.createDiv({ cls: "opc-gp-empty", text: this.t("gridPages.empty") });
	}

	// ---------- where everything is ----------

	private queueLayout(ms = 0): void {
		if (this.layoutTimer || this.destroyed) return;
		this.layoutTimer = this.el.win.setTimeout(() => {
			this.layoutTimer = 0;
			// While a card is dragged nothing moves: the places offered for a new frame make its grid
			// bigger, and the grid it goes to would slide away under the finger.
			if (this.layer.querySelector(":scope > .is-dragging-cell")) this.queueLayout(100);
			else this.layout();
		}, ms);
	}

	/** Measures the grids and puts each in its place. */
	private layout(): void {
		if (this.destroyed) return;
		const all = this.stored();
		const { mode, grids } = all;
		const paper = (this.paper = this.sheetOf(all));
		const ids = this.shown(grids).filter((id) => this.views.has(id));
		const isInside = (id: string) => !!grids[id]?.inside && !this.floating.has(id) && !this.tops.includes(id) && this.views.has(this.mother.get(id) ?? "");
		const spots = new Map<string, Map<string, Point>>();
		const sizes = new Map<string, { w: number; h: number }>();
		const fitOf = (id: string) => (isInside(id) ? (this.sizing.get(id) ?? grids[id]?.fit ?? 1) : 1);
		// From the innermost out: a grid inside a cell makes that cell, and so its grid, bigger.
		for (const id of [...ids].reverse()) {
			const view = this.views.get(id)!;
			const holes = new Map(this.kids(id).filter((k) => sizes.has(k) && isInside(k)).map((k) => [k, sizes.get(k)!] as const));
			spots.set(id, view.hold(holes));
			const own = view.size();
			const k = fitOf(id);
			sizes.set(id, { w: own.w * k, h: own.h * k });
		}
		const placed = new Map<string, Placed>();
		const taken: Box[] = [];
		const put = (id: string, at: Point, s: number, inside: boolean) => {
			const n = sizes.get(id)!;
			const p: Placed = { ...at, w: n.w * s, h: n.h * s, s: s * fitOf(id), depth: this.depthOf(id), inside, sheet: 0 };
			placed.set(id, p);
			if (!inside) taken.push(p);
		};
		const settled = new Map<string, Point>();
		const auto = this.byItself(grids);
		const full = this.full();
		if (auto) this.pending.clear();
		const held = this.floating.size > 0 || this.sizing.size > 0;
		// On the whole map a grid with no size of its own is smaller than its mother.
		const shrink = this.whole && !this.draft ? this.options().shrink / 100 : 1;
		const spread = auto && !held ? this.spreadOut(ids, sizes, shrink) : null;
		let below = paper.margin;
		// Grids with a place first, then those that look for one beside their mother.
		const outer = ids.filter((id) => !isInside(id));
		const own0 = (id: string) => !!grids[id] || this.tops.includes(id);
		for (const id of outer) {
			const n = sizes.get(id)!;
			const up = this.mother.get(id);
			const wish = this.sizing.get(id) ?? grids[id]?.scale ?? fitGrid(n.w, n.h, (up && !this.tops.includes(id) ? this.outerOf(up, placed, isInside)?.s : undefined) ?? 1, mode, paper) * (own0(id) ? 1 : shrink);
			// On sheets that keep up with the map, a grid that grew still fits its sheet.
			const s = full && mode === "sheets" && !this.sizing.has(id) ? fitGrid(n.w, n.h, wish, mode, paper) : wish;
			const box = { w: n.w * s, h: n.h * s };
			const float = this.floating.get(id);
			const own = grids[id];
			let at: Point;
			if (float) at = float;
			else if (auto) at = spread?.get(id) ?? this.placed.get(id) ?? { x: 0, y: 0 };
			else if (this.pending.has(id) || (full && !own && up && !this.tops.includes(id))) {
				const drop = this.pending.get(id);
				const near = up ? this.outerOf(up, placed, isInside) : undefined;
				// The grids placed further on in the list are in the way too.
				const others = outer.flatMap((k) => (k !== id && !placed.has(k) && grids[k] && !this.pending.has(k) ? [{ x: grids[k].x, y: grids[k].y, w: sizes.get(k)!.w * (grids[k].scale ?? 1), h: sizes.get(k)!.h * (grids[k].scale ?? 1) }] : []));
				at = !drop && full && mode === "sheets" && near ? placeFree(near, box, [...taken, ...others], paper, s) : drop ? pushClear({ ...drop, ...box }, [...taken, ...others], mode, paper, s) : placeNear(near ?? { x: paper.margin, y: paper.margin, w: 0, h: 0 }, box, [...taken, ...others], mode, paper, s);
				if (this.pending.has(id)) settled.set(id, at);
			} else if (own) at = this.sizing.has(id) || this.floating.size ? own : pushClear({ x: own.x, y: own.y, ...box }, taken, mode, paper, s);
			else {
				at = snap({ x: paper.margin, y: below, ...box }, mode, paper);
				below = at.y + box.h + 40;
			}
			put(id, at, s, false);
		}
		for (const id of ids) {
			if (!isInside(id)) continue;
			const up = this.mother.get(id)!;
			const m = placed.get(up);
			const spot = spots.get(up)?.get(id);
			if (m && spot) put(id, { x: m.x + spot.x * m.s, y: m.y + spot.y * m.s }, m.s, true);
		}
		for (const p of placed.values()) p.sheet = sheetAt(p.y, mode, paper);
		for (const [id, p] of placed) if (p.inside) p.sheet = this.outerOf(id, placed, isInside)?.sheet ?? p.sheet;
		this.placed = placed;
		if (settled.size) {
			for (const id of settled.keys()) this.pending.delete(id);
			const s = this.fixed(this.stored());
			for (const [id, at] of settled) s.grids[id] = { ...(s.grids[id] ?? {}), x: fine(at.x), y: fine(at.y) };
			this.keep(s);
			logTrace("grid pages: placed", [...settled.keys()].join(" "));
			// Their cards' buttons lead there now.
			for (const up of new Set([...settled.keys()].map((id) => this.mother.get(id) ?? ""))) {
				const v = this.views.get(up);
				if (v && !v.isEditing()) v.schedule();
			}
		}
		this.measure(mode);
		this.apply();
		// (The connectors once, when every grid has its size.)
		if (!this.undrawn.size) {
			this.readCells();
			this.drawLinks();
		}
		this.moved();
		this.renderNav();
		if (this.whole && this.keepFit && !held && !this.draft) this.fit(true, 0, true);
		else if (this.whole && this.framed && !held && !this.draft && !this.gliding) this.frame(this.framed, true);
	}

	/** The whole map placed by itself, each child grid smaller; the grid in hand stays where it is when others come and go. */
	private spreadOut(ids: readonly string[], sizes: ReadonlyMap<string, { w: number; h: number }>, shrink: number): Map<string, Point> {
		const by = new Map<string, number>();
		const items = ids.map((id) => {
			const mother = this.tops.includes(id) ? undefined : this.mother.get(id);
			const s = mother === undefined ? 1 : (by.get(mother) ?? 1) * shrink;
			by.set(id, s);
			const n = sizes.get(id)!;
			return { id, w: n.w * s, h: n.h * s, s, ...(mother === undefined ? {} : { mother }) };
		});
		const flow = this.flow();
		const key = `${flow}|${this.onWay() ? this.hand : ""}|${items.map((i) => `${i.id}:${i.mother ?? ""}:${i.w.toPrecision(7)}:${i.h.toPrecision(7)}`).join("|")}`;
		if (this.spread?.key === key) return this.spread.at;
		const at = arrange(items, flow);
		const [was, now] = [this.placed.get(this.hand), at.get(this.hand)];
		if (this.onWay() && was && now) {
			const [dx, dy] = [was.x - now.x, was.y - now.y];
			for (const [id, p] of at) at.set(id, { x: p.x + dx, y: p.y + dy });
		}
		this.spread = { key, at };
		return at;
	}

	/** The grid on the page a grid is in: itself, or the one it is inside of. */
	private outerOf(id: string, placed: ReadonlyMap<string, Placed>, isInside: (id: string) => boolean): Placed | undefined {
		let at = id;
		for (let i = 0; isInside(at) && i < 64; i++) at = this.mother.get(at)!;
		return placed.get(at);
	}

	/** The same, from what is on the page now. */
	private outerId(id: string): string {
		let at = id;
		for (let i = 0; this.placed.get(at)?.inside && i < 64; i++) at = this.mother.get(at)!;
		return at;
	}

	/** How many sheets, and all there is to look at. */
	private measure(mode: GridMode): void {
		const ink = this.ink.boxes();
		const boxes = [...[...this.placed.values()].filter((p) => !p.inside), ...ink];
		this.count = sheetCount(boxes, mode, this.paper);
		if (mode === "sheets") {
			this.turned = Math.min(this.turned, this.count - 1);
			this.area = this.single() ? sheetBox(this.turned, this.paper) : { x: 0, y: 0, w: this.paper.w, h: sheetTop(this.count, this.paper) - this.paper.gap };
			return;
		}
		const x = Math.min(0, ...boxes.map((b) => b.x));
		const y = Math.min(0, ...boxes.map((b) => b.y));
		this.area = { x, y, w: Math.max(A4.w, ...boxes.map((b) => b.x + b.w)) - x, h: Math.max(A4.h, ...boxes.map((b) => b.y + b.h)) - y };
	}

	// ---------- the camera ----------

	private toPage(clientX: number, clientY: number): Point {
		const r = this.stage.getBoundingClientRect();
		return { x: (clientX - r.left) / this.zoom + this.cam.x, y: (clientY - r.top) / this.zoom + this.cam.y };
	}

	/** Everything at the zoom it is now (nothing is measured). */
	private apply(): void {
		this.hold();
		const lit = this.lit();
		for (const l of Array.from(this.lines.children) as SVGElement[]) if (l.dataset.to) l.classList.toggle("is-faded", !!lit && !lit.has(l.dataset.to));
		for (const [id, p] of this.placed) {
			const v = this.views.get(id);
			if (!v) continue;
			const el = v.element();
			// Letters smaller than a dot: only the cells are drawn (many grids far away are slow on a tablet).
			el.toggleClass("is-far", p.s * this.zoom < FAR);
			el.setCssStyles({ width: `${p.w * this.zoom}px`, height: `${p.h * this.zoom}px`, zIndex: String(this.floating.has(id) ? 90 : 1 + p.depth) });
			el.toggleClass("is-inside", p.inside);
			el.toggleClass("is-picked-grid", this.pickedGrids.has(id));
			el.toggleClass("is-floating", this.floating.has(id));
			el.toggleClass("is-faded", !!lit && !lit.has(id));
			el.toggleClass("is-in-hand", this.whole && !this.draft && id === this.hand && (!!lit || this.onWay()));
			v.rescale();
		}
		this.moved();
	}

	/** Something of the page stays in view; a sheet alone that fits stays in the middle. */
	private hold(): void {
		const { area, seen, zoom: z } = this;
		if (!seen.w || !seen.h) return;
		const lone = this.single() && !this.look(this.stored()).free;
		const axis = (at: number, from: number, size: number, view: number) => {
			const room = view / z;
			if (lone) return size + (2 * EDGE) / z <= room ? from + (size - room) / 2 : Math.min(from + size + EDGE / z - room, Math.max(from - EDGE / z, at));
			return Math.min(from + size - room * 0.2, Math.max(from - room * 0.8, at));
		};
		this.cam = { x: axis(this.cam.x, area.x, area.w, seen.w), y: axis(this.cam.y, area.y, area.h, seen.h) };
	}

	/** The camera moved: everything where it is on screen now; what is out of view is not painted. */
	private moved(): void {
		this.el.win.clearTimeout(this.slideTimer);
		this.slideTimer = 0;
		const { cam, zoom: z, seen } = this;
		this.put = { ...cam, z };
		for (const el of this.sliding()) {
			el.style.transform = "";
			el.style.willChange = "";
		}
		const alone = this.single() ? this.turned : -1;
		for (const [id, p] of this.placed) {
			const el = this.views.get(id)?.element();
			if (!el) continue;
			const x = (p.x - cam.x) * z;
			const y = (p.y - cam.y) * z;
			const w = p.w * z;
			const h = p.h * z;
			const held = this.floating.has(id);
			const off = !held && (w < 2 || x > seen.w || y > seen.h || x + w < 0 || y + h < 0 || (alone >= 0 && p.sheet !== alone));
			// Parked: far outside, a place could be past what the browser can count.
			el.setCssStyles({ left: `${off ? -1e5 : x}px`, top: `${off ? -1e5 : y}px`, visibility: off ? "hidden" : "" });
		}
		for (const f of this.followers) f();
		this.splitting?.place();
		this.livePen?.();
		const shown = this.drawSheets();
		const s = this.stored();
		this.ink.place(cam, z, seen, s.mode === "endless" || this.look(s).free ? null : shown);
	}

	/** Where everything was last put (`moved`). */
	private put: Point & { z: number } = { x: 0, y: 0, z: 1 };
	private slideTimer = 0;

	private sliding(): (HTMLElement | SVGElement)[] {
		return [this.lines, this.layer, this.ink.element(), this.marks];
	}

	/**
	 * While the page moves under fingers or glides, all of it is carried along from where it was last
	 * put, as one picture: putting hundreds of cards at each step froze a tablet. Put again when it
	 * stops, or once it has gone far from there.
	 */
	private slide(): void {
		const { cam, put, seen } = this;
		const k = this.zoom / put.z;
		const [x, y] = [(put.x - cam.x) * this.zoom, (put.y - cam.y) * this.zoom];
		const far = k > 2.2 || k < 0.45 || Math.abs(x + ((k - 1) * seen.w) / 2) > seen.w * 0.6 || Math.abs(y + ((k - 1) * seen.h) / 2) > seen.h * 0.6;
		// Very close to a grid, one picture of it would be huge.
		if (far || this.inking || this.splitting || this.floating.size || this.zoom * Math.max(...[...this.placed.values()].map((p) => p.s)) > 6) return this.apply();
		for (const el of this.sliding()) {
			el.style.willChange = "transform";
			el.style.transformOrigin = "0 0";
			el.style.transform = `translate(${x}px, ${y}px) scale(${k})`;
		}
		this.drawSheets();
		this.el.win.clearTimeout(this.slideTimer);
		this.slideTimer = this.el.win.setTimeout(() => !this.destroyed && this.apply(), SETTLE_MS);
	}

	/** The sheets (or the ruling) in view, where they are on screen. */
	private drawSheets(): Box[] {
		const { cam, zoom: z, seen } = this;
		const alone = this.single() ? this.turned : -1;
		const s = this.stored();
		const spec = this.look(s);
		this.stage.toggleClass("is-endless", s.mode === "endless");
		this.stage.style.backgroundColor = s.mode === "sheets" ? (spec.desk ?? "") : "";
		const shown: Box[] = [];
		const on = new Set<number>();
		if (s.mode === "sheets") {
			const from = alone >= 0 ? alone : sheetAt(cam.y, "sheets", this.paper);
			const to = alone >= 0 ? alone : Math.min(this.count - 1, sheetAt(cam.y + seen.h / z, "sheets", this.paper));
			for (let k = from; k <= to; k++) {
				const b = sheetBox(k, this.paper);
				const at = { x: (b.x - cam.x) * z, y: (b.y - cam.y) * z, w: b.w * z, h: b.h * z };
				shown.push(at);
				on.add(k);
				this.drawSheet(k, at, spec);
			}
		} else if (spec.pattern) {
			// The endless page has the sheets' ruling too.
			on.add(-1);
			this.drawSheet(-1, { x: -cam.x * z, y: -cam.y * z, w: 0, h: 0 }, spec);
		}
		for (const [k, el] of this.sheetEls)
			if (!on.has(k)) {
				el.remove();
				this.sheetEls.delete(k);
			}
		const n = this.nav.querySelector(".opc-gp-nav-n");
		const text = this.pageText();
		if (n && n.textContent !== text) this.renderNav();
		return shown;
	}

	/** A sheet as in handwriting (its part in view); -1 is the endless page's ruling. */
	private drawSheet(k: number, at: Box, spec: PaperSpec): void {
		let el = this.sheetEls.get(k);
		if (!el) {
			el = this.sheets.createDiv({ cls: k < 0 ? "opc-gp-ground" : "opc-gp-sheet" });
			if (k >= 0) el.createDiv({ cls: "opc-gp-sheet-n", text: String(k + 1) });
			this.sheetEls.set(k, el);
		}
		const pad = 40;
		const x1 = k < 0 ? 0 : Math.max(at.x, -pad);
		const y1 = k < 0 ? 0 : Math.max(at.y, -pad);
		const x2 = k < 0 ? this.seen.w : Math.min(at.x + at.w, this.seen.w + pad);
		const y2 = k < 0 ? this.seen.h : Math.min(at.y + at.h, this.seen.h + pad);
		const z = this.zoom;
		const gap = ((spec.ruleGap ?? 5) * 96) / 25.4;
		// Lines closer than a few px would be a gray sheet.
		const pattern = spec.pattern && gap * z >= 4 ? spec.pattern : "";
		el.className = `opc-paper-sheet ${k < 0 ? "opc-gp-ground" : "opc-gp-sheet"}${pattern ? ` opc-paper-${pattern}` : ""}`;
		el.setCssStyles({ left: `${x1}px`, top: `${y1}px`, width: `${Math.max(0, x2 - x1)}px`, height: `${Math.max(0, y2 - y1)}px`, backgroundPosition: `${at.x - x1}px ${at.y - y1}px` });
		el.setCssProps({ "--opc-rule-gap": `${gap * z}px`, "--opc-rule-w": `${spec.ruleWidth ?? 1}px`, "--opc-rule-color": spec.ruleColor ?? "var(--background-modifier-border)" });
		const n = el.querySelector<HTMLElement>(".opc-gp-sheet-n");
		n?.setCssStyles({ right: `${8 - (at.x + at.w - x2)}px`, bottom: `${6 - (at.y + at.h - y2)}px` });
	}

	private resized(): void {
		const was = this.seen;
		this.seen = { w: this.stage.clientWidth, h: this.stage.clientHeight };
		if (!this.seen.w || (was.w === this.seen.w && was.h === this.seen.h)) return;
		// What was in the middle stays there.
		this.cam = { x: this.cam.x + (was.w - this.seen.w) / 2 / this.zoom, y: this.cam.y };
		this.hold();
		this.moved();
	}

	/** Moves the camera there in a moment. */
	private glide(to: { x: number; y: number; z: number }, quick = false): void {
		const win = this.el.win;
		win.cancelAnimationFrame(this.gliding);
		this.gliding = 0;
		const from = { z: this.zoom, x: this.cam.x + this.seen.w / 2 / this.zoom, y: this.cam.y + this.seen.h / 2 / this.zoom };
		const end = { x: to.x + this.seen.w / 2 / to.z, y: to.y + this.seen.h / 2 / to.z };
		const go = (t: number) => {
			const e = 1 - (1 - t) ** 3;
			this.zoom = t >= 1 ? to.z : from.z * (to.z / from.z) ** e;
			// The way goes with the size of what is seen: near the end of a zoom in, slowly.
			const k = t >= 1 ? 1 : Math.abs(to.z / from.z - 1) < 0.01 ? e : (1 / from.z - 1 / this.zoom) / (1 / from.z - 1 / to.z);
			this.cam = { x: from.x + (end.x - from.x) * k - this.seen.w / 2 / this.zoom, y: from.y + (end.y - from.y) * k - this.seen.h / 2 / this.zoom };
			if (t >= 1) this.apply();
			else {
				this.hold();
				this.slide();
			}
		};
		if (quick) return go(1);
		const start = win.performance.now();
		const step = () => {
			const t = Math.min(1, (win.performance.now() - start) / GLIDE_MS);
			go(t);
			this.gliding = t < 1 && !this.destroyed ? win.requestAnimationFrame(step) : 0;
		};
		this.gliding = win.requestAnimationFrame(step);
	}

	// ---------- sheets: which one, all of it ----------

	private currentSheet(): number {
		if (this.stored().mode === "endless") return 0;
		return this.single() ? this.turned : Math.min(this.count - 1, sheetAt(this.cam.y + this.seen.h / 2 / this.zoom, "sheets", this.paper));
	}

	/** The whole sheet in the middle; when it is there already, as wide as the view. On the endless page: every grid. */
	fit(quick = false, sheet = this.currentSheet(), again = false): void {
		this.framed = "";
		const { seen } = this;
		if (!seen.w || !seen.h) return;
		// Beside the panel that splits the map, where there is room for both.
		const w = (this.draft || this.flowPanel) && seen.w > 800 ? seen.w - 350 : seen.w;
		let b = this.area;
		if (this.stored().mode === "sheets") b = sheetBox(sheet, this.paper);
		else {
			const all = [...this.placed.values()];
			if (all.length) {
				const [x, y] = [Math.min(...all.map((p) => p.x)), Math.min(...all.map((p) => p.y))];
				b = { x, y, w: Math.max(...all.map((p) => p.x + p.w)) - x, h: Math.max(...all.map((p) => p.y + p.h)) - y };
			}
		}
		const wide = (w - 2 * EDGE) / b.w;
		const whole = Math.max(ZOOM_MIN, Math.min(wide, (seen.h - 2 * EDGE) / b.h));
		const there = Math.abs(this.zoom / whole - 1) < 0.01 && Math.abs(this.cam.x + w / 2 / whole - b.x - b.w / 2) * whole < 4 && Math.abs(this.cam.y + seen.h / 2 / whole - b.y - b.h / 2) * whole < 4;
		if (again && there) return;
		const z = there ? wide : whole;
		this.glide({ z, x: b.x + b.w / 2 - w / 2 / z, y: there ? b.y - EDGE / z : b.y + b.h / 2 - seen.h / 2 / z }, quick);
	}

	/** Another sheet, at the same zoom and the same part of it when it is shown alone. */
	turnTo(k: number): void {
		const to = Math.min(this.count - 1, Math.max(0, k));
		const from = this.currentSheet();
		if (to === from) return;
		const by = sheetTop(to, this.paper) - sheetTop(from, this.paper);
		if (this.single()) {
			this.turned = to;
			this.cam = { x: this.cam.x, y: this.cam.y + by };
			return this.layout();
		}
		this.glide({ z: this.zoom, x: this.cam.x, y: this.cam.y + by });
	}

	private pageText(): string {
		return `${this.currentSheet() + 1} / ${this.count}`;
	}

	private renderNav(): void {
		this.nav.empty();
		const on = this.stored().mode === "sheets";
		this.nav.toggle(on);
		if (!on) return;
		const k = this.currentSheet();
		const back = this.button(this.nav, "prev", "chevron-left", this.t("gridPages.prevPage"), () => this.turnTo(this.currentSheet() - 1));
		this.nav.createSpan({ cls: "opc-gp-nav-n", text: this.pageText() });
		const next = this.button(this.nav, "next", "chevron-right", this.t("gridPages.nextPage"), () => this.turnTo(this.currentSheet() + 1));
		(back as HTMLButtonElement).disabled = k <= 0;
		(next as HTMLButtonElement).disabled = k >= this.count - 1;
	}

	private toggleSingle(): void {
		const s = this.stored();
		const here = this.currentSheet();
		const on = !this.single();
		const { single: _was, ...paper } = s.paper ?? { format: "A4" as const };
		this.turned = here;
		this.save({ ...s, mode: "sheets", paper: on ? { ...paper, single: true } : paper });
		if (on) this.fit(false, here);
	}

	// ---------- connectors ----------

	/** Where each cell with a grid of its own is in its grid. */
	private readCells(): void {
		this.cells.clear();
		for (const [id, p] of this.placed) {
			const up = this.mother.get(id);
			if (p.inside || !up || this.tops.includes(id)) continue;
			const el = this.views.get(up)?.element();
			const cell = el?.querySelector<HTMLElement>(`.opc-toc-frames .opc-toc-cell[data-id="${CSS.escape(id)}"]`);
			if (!el || !cell) continue;
			const o = el.getBoundingClientRect();
			const r = cell.getBoundingClientRect();
			const z = this.zoom;
			this.cells.set(id, { x: (r.left - o.left) / z, y: (r.top - o.top) / z, w: r.width / z, h: r.height / z });
		}
	}

	/**
	 * A connector from a cell to its child's grid on the same sheet. On another sheet it goes on as in
	 * handwriting: out to the edge of the mother's sheet, with a page link on the edge, and on the
	 * other sheet from the link back, on its edge, to the grid. None crosses another or runs over a
	 * grid (route.ts). Lines and links are as big as the mother grid's lines are drawn, and still
	 * seen when it is tiny. A corner on each grid.
	 */
	private drawLinks(): void {
		this.lines.empty();
		this.marks.empty();
		this.followers = [];
		const alone = this.single() ? this.turned : -1;
		/** Keeps an element where it is on the page, seen with its sheet. */
		const follow = (el: HTMLElement | SVGElement, sheet: number, at: () => void) => {
			if (alone >= 0 && sheet >= 0 && sheet !== alone) return el.remove();
			this.followers.push(at);
		};
		const map = this.whole && !this.draft;
		const lit = this.lit();
		const path = (d: string, w: number, sheet: number, cls: string, seen = LINE_SEEN, wide = 0): SVGPathElement => {
			const el = this.el.ownerDocument.createElementNS(SVG, "path");
			el.setAttribute("class", cls);
			this.lines.appendChild(el);
			follow(el, sheet, () => {
				el.setAttribute("d", mapPath(d, this.zoom, this.cam));
				el.style.strokeWidth = String(wide || Math.max(seen, w * this.zoom) * (cls.startsWith("opc-gp-start") ? 2.6 : 1));
			});
			return el;
		};
		for (const [id, p] of this.placed) this.corner(id, p, follow);
		if (map && !this.options().links) return;
		const { lines, links } = this.planLinks();
		this.lines.style.setProperty("--opc-gp-line-color", this.options().lineColor || "var(--text-normal)");
		for (const l of lines) {
			// Next to a tiny grid a line as thick as elsewhere would hide it.
			const seen = map && l.to ? Math.min(LINE_SEEN, Math.max(0.5, 60 * (this.placed.get(l.to)?.s ?? 1))) : LINE_SEEN;
			const el = path(l.d, l.w, l.sheet, `opc-gp-line${l.edge ? " is-edge" : ""}${l.loose ? " is-loose" : ""}`, seen);
			if (l.to) el.dataset.to = l.to;
			if (map && l.to) this.linkLook(l.to, l.d, l.sheet, el, path, lit);
			// A dot where it leaves the cell.
			const { x, y } = flatten(l.d)[0]!;
			if (l.start) {
				const dot = path(`M${x} ${y} L${x} ${y}`, l.w, l.sheet, "opc-gp-start", seen);
				if (map && l.to) {
					dot.dataset.to = l.to;
					dot.classList.toggle("is-faded", !!lit && !lit.has(l.to));
					dot.style.stroke = el.style.stroke;
				}
			}
		}
		for (const k of links) {
			const near = Math.min(...links.filter((o) => o !== k && o.on === k.on).map((o) => Math.hypot(o.at.x - k.at.x, o.at.y - k.at.y)));
			const b = this.marks.createEl("button", { cls: `opc-gp-link ${k.out ? "is-out" : "is-back"}`, text: String(k.page + 1), attr: { "data-to": k.target, "aria-label": this.t(k.out ? "gridPages.linkOut" : "gridPages.linkBack", { n: String(k.page + 1) }) } });
			follow(b, k.on, () => {
				b.setCssStyles({ left: `${(k.at.x - this.cam.x) * this.zoom}px`, top: `${(k.at.y - this.cam.y) * this.zoom}px` });
				b.setCssProps({ "--opc-gp-link": `${Math.min(near * this.zoom * 0.9, Math.max(k.room * this.zoom, LINK_SEEN))}px` });
			});
			b.addEventListener("pointerdown", (e) => e.stopPropagation());
			b.addEventListener("click", () => this.goTo(k.target));
		}
	}

	/** On the whole map a connector has its mother grid's color, and a tap goes to the child grid, or back from it. */
	private linkLook(to: string, d: string, sheet: number, el: SVGPathElement, path: (d: string, w: number, sheet: number, cls: string, seen?: number, wide?: number) => SVGPathElement, lit: ReadonlySet<string> | null): void {
		const up = this.mother.get(to) ?? "";
		el.style.stroke = this.views.get(up)?.element().querySelector<HTMLElement>(".opc-toc-sheet")?.style.getPropertyValue("--opc-zg-line-color") ?? "";
		el.classList.toggle("is-faded", !!lit && !lit.has(to));
		const touch = path(d, 0, sheet, "opc-gp-line-touch", 0, 22);
		touch.dataset.link = to;
		let from: Point | null = null;
		touch.addEventListener("pointerdown", (e) => (from = { x: e.clientX, y: e.clientY }));
		touch.addEventListener("click", (e) => {
			if (this.selecting || (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > DRAG_PX)) return;
			this.goTo(this.hand === to ? up : to);
		});
	}

	/** The connectors and page links for where everything is; worked out again only when that changes. */
	private planLinks(): { lines: PlannedLine[]; links: PlannedLink[] } {
		const { mode, grids } = this.stored();
		const paper = this.paper;
		const border = this.options().border;
		const map = this.whole && !this.draft;
		const jobs = [...this.placed].flatMap(([id, p]): LinkJob[] => {
			const up = this.mother.get(id);
			const rel = this.cells.get(id);
			const home = up ? this.placed.get(up) : undefined;
			if (p.inside || !up || !rel || !home) return [];
			const c: Box = { x: home.x + rel.x, y: home.y + rel.y, w: rel.w, h: rel.h };
			const outer: Placed = this.placed.get(this.outerId(up)) ?? { ...p, ...c };
			// Dragged: the sheet it would be on if let go now.
			const held = this.floating.has(id);
			return [{
				id, up, p, c, outer,
				// On the whole map they are as thin as the child grid is small.
				s: map ? Math.min(outer.s, p.s) : outer.s,
				w: LINE * borderOf(up, (x) => this.mother.get(x), grids, border) * (map ? Math.min(outer.s, p.s) : outer.s),
				floating: held || this.floating.has(this.outerId(up)),
				here: sheetAt(outer.y, mode, paper),
				there: sheetAt(held ? snap(p, mode, paper).y : p.y, mode, paper),
				via: held ? undefined : grids[id]?.via,
			}];
		});
		const others = [...this.placed.values()].filter((p) => !p.inside);
		const b4 = (b: Box) => [b.x, b.y, b.w, b.h].map((v) => v.toPrecision(7)).join(",");
		const key = [mode, paper.w, paper.h, ...others.map(b4), ...jobs.map((j) => `${j.id}:${b4(j.c)}:${j.w}:${j.via ?? ""}:${j.floating ? 1 : 0}:${j.here}>${j.there}`)].join("|");
		if (this.planned?.key === key) return this.planned;
		// While something is dragged only the quick ways are looked for.
		const until = performance.now() + (this.floating.size ? 10 : 900);
		// Connectors far from each other first; where one finds no way, all of them again, closer together.
		let made: ReturnType<typeof solve> | null = null;
		const solve = (close: number) => this.solveLinks({ jobs, others, mode, paper, close, until });
		for (let close = 0; close < 4 && !(made && (!made.lost || performance.now() > until)); close++) {
			const next = solve(close);
			if (!made || next.lost < made.lost) made = next;
		}
		if (made!.lost) logTrace("grid pages: connectors with no free way", made!.lost);
		this.planned = { key, lines: made!.lines, links: made!.links };
		return this.planned;
	}

	/** One try at planLinks: `close` 0 to 3, how near each other they may go from the start. `lost`: how many cross something. */
	private solveLinks({ jobs, others, mode, paper, close, until }: { jobs: readonly LinkJob[]; others: readonly Placed[]; mode: GridMode; paper: Sheet; close: number; until: number }): { lines: PlannedLine[]; links: PlannedLink[]; lost: number } {
		let lost = 0;
		const ways = new Map<number, Ways>();
		const on = (sheet: number): Ways => {
			let w = ways.get(sheet);
			if (!w) ways.set(sheet, (w = new Ways(others.filter((o) => sheetAt(o.y, mode, paper) === sheet))));
			return w;
		};
		const round = (sheet: number, from: (g: number) => Port[], to: (g: number) => Port[], s: number, w: number, most: number): string | null => {
			for (const g of [Math.max(14 * s, w * 3), 7 * s, 3.5 * s, 1.7 * s, 0.8 * s].slice(close)) {
				if (performance.now() > until) return null;
				const d = on(sheet).round(from(g), to(g), g, mode === "sheets" ? sheetBox(sheet, paper) : undefined);
				// A very long way round says less than a link at both ends.
				if (d) return lengthOf(d) <= most ? d : null;
			}
			return null;
		};
		/** A link with no line, on the cell itself: its top right corner. */
		const onCell = ({ c, s }: LinkJob): Point => ({ x: c.x + c.w - Math.min(c.w / 2, LINK * Math.min(1, s) * 0.7), y: c.y + LINK * Math.min(1, s) * 0.6 });
		const lines: PlannedLine[] = [];
		const links: PlannedLink[] = [];
		const add = (l: PlannedLine) => {
			lines.push(l);
			on(l.sheet).add(l.d);
		};
		const reach = (j: LinkJob) => Math.hypot(j.p.x - j.c.x - j.c.w, j.p.y - j.c.y);
		const same = jobs.filter((j) => j.here === j.there).sort((a, b) => reach(a) - reach(b));
		const simple = (j: LinkJob): string | null => {
			const { c, outer, p, s, w } = j;
			let first: string | null = null;
			for (const k of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8, 0.1, 0.9]) {
				const spot = { x: c.x + c.w * k, y: c.y + c.h * k, w: 0, h: 0 };
				const { d } = scaledConnector(Math.min(1, s), spot, outer, p, others.filter((o) => o !== p && o !== outer));
				first ??= d;
				if (on(j.here).free(d, w * 3)) return d;
			}
			// Held in the hand: any will do for the moment.
			return j.floating ? first : null;
		};
		const line = (j: LinkJob, d: string) => add({ d, w: j.w, sheet: j.here, to: j.id, start: true });
		const left = same.filter((j) => {
			const d = simple(j);
			if (d) line(j, d);
			return !d;
		});
		for (const j of left) {
			const straight = Math.abs(j.p.x - j.c.x) + Math.abs(j.p.y - j.c.y);
			const d = round(j.here, (g) => portsOut(j.c, j.outer, g), (g) => portsIn(j.p, 18 * j.p.s, g), j.s, j.w, straight * 2.5 + 500 * j.s);
			if (d) {
				line(j, d);
				continue;
			}
			// No free way: a link at each end instead of a line across the others.
			lost++;
			const room = LINK * Math.min(1, j.s);
			links.push({ out: true, on: j.here, page: j.here, at: onCell(j), target: j.id, room }, { out: false, on: j.here, page: j.here, at: { x: j.p.x, y: j.p.y + 18 * j.p.s }, target: j.up, room });
		}
		// Connectors to other sheets, after those of the same sheet; the cells nearest to their side first.
		const used: Point[][] = [];
		const toEdge = (sheet: number, from: Box, box: Box, want: SheetSide, j: LinkJob, ports: (g: number) => Port[], bare: Point) => {
			const list = (used[sheet] ??= []);
			const own = sheetBox(sheet, paper);
			const room = LINK * Math.min(1, j.s);
			const rest = others.filter((o) => o !== box && sheetAt(o.y, mode, paper) === sheet);
			let found: { side: SheetSide; at: Point; d: string; free?: boolean } = edgeRoute(from, box, own, rest, want, list, room, on(sheet).points());
			if (!found.free || !on(sheet).free(found.d, j.w * 3)) {
				const d = round(sheet, ports, (g) => portsEdge(own, want, list, Math.min(room, g * 2), g), j.s, j.w, own.w * 0.9);
				if (d) {
					const at = flatten(d).pop()!;
					const side = (["right", "bottom", "left", "top"] as const).reduce((a, b) => (edgeFar(at, own, b) < edgeFar(at, own, a) ? b : a));
					found = { side, at, d };
				} else {
					// No free way to the edge: the link on the grid itself.
					lost++;
					found = { side: want, at: bare, d: "" };
				}
			}
			list.push(found.at);
			return { ...found, room };
		};
		const away = jobs.filter((j) => j.here !== j.there).map((j) => {
			const side = (this.floating.has(j.id) ? this.sideOf(j.p, j.here) : j.via) ?? "right";
			const { c, outer } = j;
			return { j, side, far: { right: outer.x + outer.w - c.x, left: c.x - outer.x, bottom: outer.y + outer.h - c.y, top: c.y - outer.y }[side] };
		});
		for (const { j, side } of away.sort((x, y) => x.far - y.far)) {
			const { c, outer, p, s, w, here, there, id, up } = j;
			const out = toEdge(here, c, outer, side, j, (g) => portsOut(c, outer, g), onCell(j));
			if (out.d) add({ d: out.d, w, sheet: here, edge: true, start: true });
			links.push({ out: true, on: here, page: there, at: out.at, target: id, room: out.room });
			if (j.floating) {
				// Still in the hand: on from the edge to the grid.
				lines.push({ d: `M${out.at.x} ${out.at.y} L${p.x} ${p.y + 20 * p.s}`, w, sheet: here, edge: true, loose: true });
				continue;
			}
			const back = toEdge(there, { x: p.x, y: p.y, w: p.w, h: Math.min(p.h, 48 * p.s) }, p, OPPOSITE[out.side], { ...j, s, w }, (g) => portsIn(p, 18 * p.s, g), { x: p.x, y: p.y + 18 * p.s });
			if (back.d) add({ d: back.d, w, sheet: there, edge: true });
			links.push({ out: false, on: there, page: here, at: back.at, target: up, room: back.room });
		}
		return { lines, links, lost };
	}

	/** The side of its mother's sheet a grid is over (or past). */
	private sideOf(p: Box, sheet: number): SheetSide {
		const own = sheetBox(sheet, this.paper);
		if (p.x + p.w > own.w && p.x > own.w - p.w) return "right";
		if (p.x < 0) return "left";
		return p.y < own.y ? "top" : "bottom";
	}

	/** On another sheet (a new one after the last, too), with the links at both ends. */
	private sendMenu(b: HTMLElement, id: string): void {
		const m = new Menu();
		const now = this.placed.get(this.outerId(id));
		const last = Math.max(0, ...[...this.placed.values()].filter((p) => !p.inside).map((p) => sheetAt(p.y, "sheets", this.paper)));
		for (let k = 0; k <= last + 1; k++) {
			if (now && sheetAt(now.y, "sheets", this.paper) === k) continue;
			m.addItem((i) => i.setTitle(k > last ? this.t("gridPages.newPage") : this.t("gridPages.page", { n: String(k + 1) })).setIcon(k > last ? "file-plus" : "file").onClick(() => this.sendTo(id, k)));
		}
		const r = b.getBoundingClientRect();
		m.showAtPosition({ x: r.left, y: r.bottom });
	}

	sendTo(id: string, sheet: number): void {
		const p = this.placed.get(id);
		if (!p || this.canvas.readonly) return;
		const s = this.fixed(this.stored());
		const rest = [...this.placed].filter(([k, o]) => k !== id && !o.inside).map(([, o]) => o as Box);
		const to = pushClear({ x: this.paper.margin, y: sheetTop(sheet, this.paper) + this.paper.margin, w: p.w, h: p.h }, rest, s.mode, this.paper, p.s);
		const { inside: _in, ...own } = s.grids[id] ?? { x: 0, y: 0 };
		s.grids[id] = { ...own, x: fine(to.x), y: fine(to.y), via: "right" };
		this.save(s);
		logTrace("grid pages: sent to a page", id, sheetAt(to.y, s.mode, this.paper) + 1);
	}

	/** The corner of a grid: drag it to make the grid (and the others picked) bigger or smaller. */
	private corner(id: string, p: Placed, follow: (el: HTMLElement, sheet: number, at: () => void) => void): void {
		if (this.canvas.readonly || !(id === this.active || this.pickedGrids.has(id))) return;
		const b = this.marks.createDiv({ cls: "opc-gp-corner", attr: { "aria-label": this.t("gridPages.resize"), "data-id": id } });
		setIcon(b, "move-diagonal-2");
		follow(b, this.floating.has(id) ? -1 : p.sheet, () => b.setCssStyles({ left: `${(p.x + p.w - this.cam.x) * this.zoom}px`, top: `${(p.y + p.h - this.cam.y) * this.zoom}px` }));
		b.addEventListener("pointerdown", (e) => {
			e.preventDefault();
			e.stopPropagation();
			const from = this.placed.get(id)!;
			const ids = this.pickedGrids.has(id) ? this.outerPicked() : [id];
			// Inside its mother's cell its size is next to hers, and the cell follows it.
			const was = new Map(ids.map((k) => [k, this.sizeOf(k)]));
			const base = Math.hypot(from.w, from.h);
			this.follow(e, {
				move: (d) => {
					const k = Math.max(0.05, Math.hypot(Math.max(0, from.w + d.x), Math.max(0, from.h + d.y)) / base);
					for (const [g, s] of was) this.sizing.set(g, clampScale(s * k));
					this.layout();
				},
				end: (moved) => {
					const patches = new Map([...this.sizing].map(([g, s]) => [g, this.sizePatch(g, s)]));
					this.sizing.clear();
					if (moved && patches.size) this.setPlaces(patches);
					else this.layout();
				},
			});
		});
	}

	/** A grid's size: on the page, or inside its mother's cell next to hers. */
	private sizeOf(id: string): number {
		const p = this.placed.get(id);
		return p?.inside ? (this.stored().grids[id]?.fit ?? 1) : (p?.s ?? 1);
	}

	private sizePatch(id: string, s: number): Partial<GridPlace> {
		return this.placed.get(id)?.inside ? { fit: round(clampScale(s)) } : { scale: round(clampScale(s)) };
	}

	/** Shows a grid: its sheet, and as big as can be read when it is too small or too big on screen. */
	private scrollToGrid(id: string): void {
		const p = this.placed.get(id);
		const v = this.views.get(id);
		if (!p || !v) return;
		this.keepFit = false;
		if (this.single() && p.sheet !== this.turned) {
			this.turned = p.sheet;
			this.layout();
		}
		const now = this.zoom * p.s;
		const { seen } = this;
		const z = now >= 0.3 && now <= 3 ? this.zoom : this.clampZoom(Math.min(1 / p.s, (seen.w - 80) / p.w));
		const x = p.w * z > seen.w - 80 ? p.x - 40 / z : p.x + p.w / 2 - seen.w / 2 / z;
		this.glide({ z, x: this.stored().mode === "sheets" && this.paper.w * z <= seen.w ? (this.paper.w - seen.w / z) / 2 : x, y: p.y - 40 / z });
		v.element().addClass("is-flash");
		this.el.win.setTimeout(() => v.element().removeClass("is-flash"), 900);
	}

	// ---------- buttons ----------

	private button(parent: HTMLElement, cls: string, icon: string, label: string, run: (b: HTMLElement) => void, active = false): HTMLElement {
		const b = parent.createEl("button", { cls: `clickable-icon opc-gp-${cls}`, attr: { "aria-label": label } });
		setIcon(b, icon);
		b.toggleClass("is-active", active);
		b.addEventListener("pointerdown", (e) => e.stopPropagation());
		b.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			run(b);
		});
		return b;
	}

	private renderBar(): void {
		const { mode } = this.stored();
		this.bar.empty();
		const named = this.savedViews().find((v) => v.id === this.saved);
		this.bar.createSpan({ cls: "opc-gp-title", text: named ? named.name : this.t("gridPages.title") });
		if (this.splitting) {
			// Only what helps while splitting: the sheets' size, and looking around.
			const few = this.bar.createDiv({ cls: "opc-gp-tools" });
			if (paperHost.api) this.button(few, "paper", "file-cog", this.t("gridPages.paper"), () => paperHost.api?.pick(this.stored().paper, (spec) => this.setPaper(spec)));
			this.button(few, "fit", "maximize", this.t("gridPages.fit"), () => this.fit());
			this.button(few, "zoom-out", "zoom-out", this.t("gridPages.zoomOut"), () => this.zoomBy(1 / 1.25));
			this.button(few, "zoom-in", "zoom-in", this.t("gridPages.zoomIn"), () => this.zoomBy(1.25));
			this.pickBar.hide();
			return;
		}
		// The grid touched last: its own buttons (undo, add a card, bars, lasso, menu, lock).
		const own = this.bar.createDiv({ cls: "opc-gp-tools is-grid" });
		this.views.get(this.active)?.toolsInto(own);
		const tools = this.bar.createDiv({ cls: "opc-gp-tools" });
		if (this.whole) {
			this.button(tools, "focus", "focus", this.t("gridPages.focus"), () => this.changeMap({ fade: !this.options().fade }), this.options().fade);
			this.button(tools, "flows", "layout-template", this.t("gridPages.flow"), () => this.toggleFlows(), !!this.flowPanel);
			this.splitButtons(tools);
			if (Object.keys(this.data().grids).length) this.button(tools, "to-sheets", "files", this.t("gridPages.mySheets"), () => this.showWhole(false));
		} else this.button(tools, "to-map", "network", this.t("gridPages.wholeMap"), () => this.showWhole(true));
		this.button(tools, "views", "bookmark", this.t("gridPages.views"), () => this.toggleViews(), !!this.viewsPanel);
		if (!this.whole) this.button(tools, "mode", mode === "sheets" ? "file-text" : "infinity", this.t(mode === "sheets" ? "gridPages.toEndless" : "gridPages.toSheets"), () => this.save({ ...this.stored(), mode: mode === "sheets" ? "endless" : "sheets" }));
		if (paperHost.api && !this.canvas.readonly && !this.whole) this.button(tools, "paper", "file-cog", this.t("gridPages.paper"), () => paperHost.api?.pick(this.stored().paper, (spec) => this.setPaper(spec)));
		if (!this.whole) this.button(tools, "single", "book-open", this.t("gridPages.single"), () => this.toggleSingle(), this.single());
		this.button(tools, "fit", "maximize", this.t("gridPages.fit"), () => this.fit());
		if (!this.canvas.readonly) {
			this.button(tools, "style", "palette", this.t("gridPages.style"), () => this.togglePanel(), !!this.panel);
			this.button(tools, "loose", "square-stack", this.t("gridPages.loose"), () => this.change({ loose: !this.options().loose }), this.options().loose);
			if (!this.whole) {
				this.button(tools, "place-all", "layout-dashboard", this.t("gridPages.placeAll"), () => this.placeAll());
				this.splitButtons(tools);
				this.button(tools, "restart", "eraser", this.t("gridPages.restart"), () => this.save({ ...this.stored(), grids: {}, all: false }));
			}
			if (inkHost.api) this.button(tools, "pen", "pen-line", this.t("gridPages.pen"), () => this.toggleInk(), this.inking);
		}
		this.button(tools, "zoom-out", "zoom-out", this.t("gridPages.zoomOut"), () => this.zoomBy(1 / 1.25));
		this.button(tools, "zoom-in", "zoom-in", this.t("gridPages.zoomIn"), () => this.zoomBy(1.25));
		this.button(tools, "close", "x", this.t("gridPages.close"), () => this.close());
		this.renderPickBar();
	}

	/** The two ways to make sheets of the whole map, each with its own icon. */
	private splitButtons(tools: HTMLElement): void {
		if (this.canvas.readonly) return;
		this.button(tools, "split", "scissors", this.t("gridPages.splitHand"), () => this.split("hand"));
		this.button(tools, "split-auto", "wand-2", this.t("gridPages.splitAuto"), () => this.split("auto"));
	}

	/** What to do with what the lasso picked: sizes and lines of grids, sizes and menu of cards. */
	private renderPickBar(): void {
		this.pickBar.empty();
		const cells = [...this.views.values()].reduce((n, v) => n + v.pickedCells().length, 0);
		const grids = this.pickedGrids.size;
		this.pickBar.toggle(this.selecting && cells + grids > 0);
		if (!this.selecting || !(cells + grids)) return;
		this.pickBar.createSpan({ cls: "opc-gp-count", text: grids ? this.t("gridPages.pickedGrids", { n: String(grids) }) : this.t("gridPages.pickedCards", { n: String(cells) }) });
		const size = (k: number) => {
			if (grids) this.scaleGrids(this.outerPicked(), k);
			else for (const v of this.views.values()) v.resizePicked(k);
		};
		this.button(this.pickBar, "smaller", "minimize-2", this.t("gridPages.smaller"), () => size(1 / STEP));
		this.button(this.pickBar, "bigger", "maximize-2", this.t("gridPages.bigger"), () => size(STEP));
		if (grids) {
			this.button(this.pickBar, "thinner", "minus", this.t("gridPages.thinner"), () => this.thicken([...this.pickedGrids], -1));
			this.button(this.pickBar, "thicker", "equal", this.t("gridPages.thicker"), () => this.thicken([...this.pickedGrids], 1));
		} else
			this.button(this.pickBar, "picked-menu", "more-horizontal", this.t("gridPages.pickedMenu"), (b) => {
				const r = b.getBoundingClientRect();
				[...this.views.values()].find((v) => v.pickedCells().length)?.pickedMenu(r.left, r.top);
			});
		this.button(this.pickBar, "unpick", "x", this.t("gridPages.unpick"), () => this.unpick());
	}

	private scaleGrids(ids: readonly string[], k: number): void {
		this.setPlaces(new Map(ids.map((id) => [id, this.sizePatch(id, this.sizeOf(id) * k)])));
	}

	private thicken(ids: readonly string[], by: number): void {
		const { grids } = this.stored();
		this.setPlaces(new Map(ids.map((id) => [id, { border: Math.min(12, Math.max(1, borderOf(id, (x) => this.mother.get(x), grids, this.options().border) + by)) }])));
	}

	/** On a grid's title: into its mother's cell (or out), its size and lines, off the page. */
	private headTools(head: HTMLElement, id: string): void {
		if (this.canvas.readonly) return;
		const tools = head.createDiv({ cls: "opc-gp-head-tools" });
		const place = this.stored().grids[id];
		const child = !this.tops.includes(id);
		if (child && place?.inside) this.button(tools, "out", "log-out", this.t("gridPages.out"), () => this.takeOut(id));
		else if (child) this.button(tools, "into", "log-in", this.t("gridPages.into"), () => this.setPlaces(new Map([[id, { inside: true }]])));
		if (child && this.stored().mode === "sheets") this.button(tools, "send", "file-output", this.t("gridPages.send"), (b) => this.sendMenu(b, id));
		this.button(tools, "look", "sliders-horizontal", this.t("gridPages.look"), (b) => this.lookMenu(b, id));
		if (child && !this.whole)
			this.button(tools, "remove", "x", this.t("gridPages.remove"), () => {
				const s = this.fixed(this.stored());
				delete s.grids[id];
				this.save({ ...s, all: false });
			});
	}

	private lookMenu(b: HTMLElement, id: string): void {
		const m = new Menu();
		const own = this.stored().grids[id];
		const item = (key: I18nKey, icon: string, run: () => void) => m.addItem((i) => i.setTitle(this.t(key)).setIcon(icon).onClick(run));
		item("gridPages.bigger", "maximize-2", () => this.scaleGrids([id], STEP));
		item("gridPages.smaller", "minimize-2", () => this.scaleGrids([id], 1 / STEP));
		item("gridPages.thicker", "equal", () => this.thicken([id], 1));
		item("gridPages.thinner", "minus", () => this.thicken([id], -1));
		if ((own?.inside ? own.fit : own?.scale) !== undefined || own?.border !== undefined) item("gridPages.lookInherit", "rotate-ccw", () => this.setPlaces(new Map([[id, { ...(own?.inside ? { fit: undefined } : { scale: undefined }), border: undefined }]])));
		const r = b.getBoundingClientRect();
		m.showAtPosition({ x: r.left, y: r.bottom });
	}

	/** Out of its mother's cell: beside her. */
	private takeOut(id: string): void {
		const s = this.fixed(this.stored());
		const { inside: _in, ...rest } = s.grids[id] ?? { x: 0, y: 0 };
		s.grids[id] = rest;
		this.pending.set(id, null);
		this.save(s);
	}

	/** On a cell: go to its children's grid, or place it, or (no children yet) add some. */
	private cellTools(cell: HTMLElement, id: string, children: number): void {
		// On the whole map every grid is there.
		const place = this.stored().grids[id] ?? (this.full() ? { x: 0, y: 0 } : undefined);
		if (children) {
			cell.addClass("has-children");
			if (place?.inside) return;
			const dot = cell.createEl("button", { cls: `opc-gp-dot${place ? " is-placed" : ""}`, attr: { "data-id": id, "aria-label": this.t(place ? "gridPages.goTo" : "gridPages.dot") } });
			setIcon(dot.createSpan(), "arrow-right");
			if (!place) dot.createSpan({ cls: "opc-gp-dot-n", text: String(children) });
			dot.addEventListener("pointerdown", (e) => {
				e.stopPropagation();
				if (place || this.canvas.readonly) return;
				e.preventDefault();
				this.dragDot(e, id);
			});
			if (place) dot.addEventListener("click", () => this.goTo(id));
			return;
		}
		// A card that leads to a page of its own has its children there.
		if (this.canvas.readonly || (this.ctx.data.root(this.canvas).get().pages ?? []).some((p) => p.anchor === id)) return;
		const plus = cell.createEl("button", { cls: "opc-gp-plus", attr: { "data-id": id, "aria-label": this.t("gridPages.addChildren") } });
		setIcon(plus, "plus");
		plus.addEventListener("pointerdown", (e) => e.stopPropagation());
		plus.addEventListener("click", (e) => {
			e.stopPropagation();
			this.pickSize(plus, id);
		});
	}

	// ---------- children: a grid of new cards ----------

	private closePicker(): void {
		this.picker?.remove();
		this.picker = null;
	}

	/** Rows and columns of the new grid, as in a table's picker: 3 x 3 to start with. */
	private pickSize(from: HTMLElement, id: string): void {
		this.closePicker();
		const box = this.el.createDiv({ cls: "opc-gp-picker", attr: { "data-id": id } });
		this.picker = box;
		box.addEventListener("pointerdown", (e) => e.stopPropagation());
		const label = box.createDiv({ cls: "opc-gp-picker-size" });
		const table = box.createDiv({ cls: "opc-gp-picker-table" });
		const cells: HTMLElement[] = [];
		const show = (cols: number, rows: number) => {
			label.setText(this.t("gridPages.size", { cols: String(cols), rows: String(rows) }));
			for (const c of cells) c.toggleClass("is-on", Number(c.dataset.col) <= cols && Number(c.dataset.row) <= rows);
		};
		for (let r = 1; r <= MOST; r++)
			for (let c = 1; c <= MOST; c++) {
				const b = table.createEl("button", { cls: "opc-gp-picker-cell", attr: { "data-col": String(c), "data-row": String(r), "aria-label": this.t("gridPages.size", { cols: String(c), rows: String(r) }) } });
				b.addEventListener("pointerenter", () => show(c, r));
				b.addEventListener("click", () => this.addGrid(id, c, r));
				cells.push(b);
			}
		show(START, START);
		const add = box.createEl("button", { cls: "mod-cta opc-gp-picker-add", text: this.t("gridPages.addStart", { cols: String(START), rows: String(START) }) });
		add.addEventListener("click", () => this.addGrid(id, START, START));
		const r = from.getBoundingClientRect();
		const own = this.el.getBoundingClientRect();
		box.setCssStyles({ left: `${Math.max(8, Math.min(own.width - box.offsetWidth - 8, r.left - own.left))}px`, top: `${Math.max(8, Math.min(own.height - box.offsetHeight - 8, r.bottom - own.top + 6))}px` });
	}

	/** New cards under `id`, arranged in `cols` columns and `rows` rows, as a grid beside its mother. */
	addGrid(id: string, cols: number, rows: number): void {
		this.closePicker();
		const mother = this.canvas.nodes.get(id);
		if (!mother || this.canvas.readonly) return;
		const ok = mutate(this.ctx, this.canvas, () => {
			const made: string[] = [];
			let last: CanvasNodeLike | null = null;
			for (let i = 0; i < cols * rows; i++) {
				last = createCard(this.ctx, this.canvas, mother, [], last);
				if (!last) return;
				made.push(last.id);
			}
			const arrangement: TocArrangement = { rows: [] };
			for (let r = 0; r < rows; r++) arrangement.rows.push(made.slice(r * cols, (r + 1) * cols).map((k) => ({ id: `b-${k}`, tree: k })));
			const root = this.ctx.data.root(this.canvas);
			root.set({ tocLayouts: { ...(root.get().tocLayouts ?? {}), [id]: arrangement } });
		});
		if (!ok) return;
		logTrace("grid pages: new grid", id, `${cols}x${rows}`);
		this.pending.set(id, null);
		this.active = id;
		this.render();
	}

	/** Every grid of the map, mothers first, each branch together (those inside a cell: with it). */
	private everyGrid(): string[] {
		const out: string[] = [];
		const seen = new Set<string>();
		const visit = (id: string) => {
			if (seen.has(id)) return;
			seen.add(id);
			out.push(id);
			for (const k of this.kids(id)) if (this.kids(k).length) visit(k);
		};
		for (const t of this.tops) visit(t);
		return out;
	}

	/** The whole map shared out among sheets, by itself or along lines drawn by hand (split-mode.ts). */
	split(kind?: "auto" | "hand"): void {
		if (this.splitting || this.canvas.readonly || !this.tops.length) return;
		if (this.inking) inkHost.api?.stop(this.canvas);
		if (this.selecting) this.setSelecting(false);
		if (this.dividing) this.setDividing(false);
		if (this.panel) this.togglePanel();
		if (this.flowPanel) this.toggleFlows();
		if (this.viewsPanel) this.toggleViews();
		this.closePicker();
		const data = this.data();
		const last = data.split;
		// Sheets made by hand before there was a page of the whole map keep the sizes given there.
		const own = !this.whole && !last;
		const sheets: Stored = { ...data, mode: data.mode ?? "sheets", grids: { ...data.grids } };
		const was: Stored = own ? sheets : { ...sheets, grids: { ...(data.map?.grids ?? {}) } };
		const ids = this.everyGrid();
		const placed = own ? was.mode === "endless" && ids.every((id) => was.grids[id]) : Object.keys(was.grids).length > 0;
		const look = { zoom: this.zoom, cam: this.cam, turned: this.turned };
		// All of them on the page at once, to know how big they are.
		const grids = { ...was.grids };
		for (const id of ids) grids[id] ??= { x: 0, y: 0 };
		this.draft = { ...was, mode: "endless", grids };
		this.pending.clear();
		this.el.addClass("is-splitting");
		this.render();
		const outer = ids.filter((id) => !grids[id]?.inside || this.tops.includes(id));
		const motherOf = (id: string) => {
			let up = this.mother.get(id);
			for (let i = 0; up && !outer.includes(up) && i < 64; i++) up = this.mother.get(up);
			return up && !this.tops.includes(id) ? up : undefined;
		};
		const items = (): Item[] =>
			outer.flatMap((id) => {
				const n = this.views.get(id)?.size();
				if (!n) return [];
				const s = was.grids[id]?.scale ?? 1;
				const mother = motherOf(id);
				return [{ id, w: Math.max(1, n.w * s), h: Math.max(1, n.h * s), s, ...(mother ? { mother } : {}) }];
			});
		const put = (s: Stored, puts: readonly Omit<Put, "sheet">[]): Stored => {
			const next = { ...s, grids: { ...s.grids } };
			for (const p of puts) {
				const { via: _via, ...own } = next.grids[p.id] ?? { x: 0, y: 0 };
				next.grids[p.id] = { ...own, x: fine(p.x), y: fine(p.y), scale: round(p.s) };
			}
			return next;
		};
		// Where the sheets' grids are, for the handwriting beside them.
		const before = new Map(
			ids.flatMap((id): [string, Box][] => {
				const at = sheets.grids[id];
				const n = this.views.get(id)?.size();
				return at && !at.inside && n ? [[id, { x: at.x, y: at.y, w: n.w * (at.scale ?? 1), h: n.h * (at.scale ?? 1) }]] : [];
			}),
		);
		const flow = this.whole ? this.flow() : (last?.flow ?? this.flow());
		this.splitting = new SplitMode({
			el: this.el,
			stage: this.stage,
			t: this.ctx.t,
			paper: () => this.sheetOf(this.stored()),
			items,
			byHand: placed,
			places: (all, way) => {
				const at = new Map<string, Point>(placed ? [] : arrange(all, way));
				if (!placed) return at;
				const taken: Box[] = [];
				// A grid that came later goes beside its mother.
				for (const i of all) {
					const p = was.grids[i.id];
					const up = i.mother ? taken[all.findIndex((o) => o.id === i.mother)] : undefined;
					const to = p ?? placeNear(up ?? { x: 0, y: 0, w: 0, h: 0 }, i, [...taken, ...all.flatMap((o) => (was.grids[o.id] ? [{ ...o, ...was.grids[o.id]! }] : []))], "endless");
					taken.push({ x: to.x, y: to.y, w: i.w, h: i.h });
					at.set(i.id, { x: to.x, y: to.y });
				}
				return at;
			},
			flows: (now, pick) => this.flows(now, pick),
			// The lines drawn the last time, when they were drawn over the map as it lies now.
			from: { ...(last ?? {}), kind: kind ?? last?.kind ?? "auto", flow, cuts: last && last.flow === flow ? (last.cuts ?? []) : [] },
			show: (puts, mode) => {
				this.draft = { ...put(this.draft!, puts), mode };
				this.layout();
			},
			fit: () => this.fit(true, 0),
			zoom: () => this.zoom,
			cam: () => this.cam,
			toPage: (x, y) => this.toPage(x, y),
			follow: (e, on) => this.follow(e, on),
			finish: (puts, how) => this.endSplit(puts && put({ ...this.draft!, mode: "sheets", all: true, ...(how ? { split: how } : {}) }, puts), before, look),
		});
		this.renderBar();
	}

	private endSplit(next: Stored | null, before: ReadonlyMap<string, Box>, look: { zoom: number; cam: Point; turned: number }): void {
		this.splitting?.destroy();
		this.splitting = null;
		this.draft = null;
		this.el.removeClass("is-splitting");
		if (!next) {
			({ zoom: this.zoom, cam: this.cam, turned: this.turned } = look);
			return this.render();
		}
		this.whole = false;
		if (this.saved) (next as Partial<SavedGridView>).whole = false;
		mutate(this.ctx, this.canvas, () => {
			// Handwriting on the page goes with the grid it was next to.
			const outer = [...before];
			for (const n of this.ink.carriers()) {
				const far = (p: Box) => Math.hypot(Math.max(p.x - n.x - n.width, 0, n.x - p.x - p.w), Math.max(p.y - n.y - n.height, 0, n.y - p.y - p.h));
				const near = outer.reduce<[string, Box] | null>((a, b) => (!a || far(b[1]) < far(a[1]) ? b : a), null);
				const to = near && next.grids[near[0]];
				if (near && to) n.moveAndResize({ x: n.x + to.x - near[1].x, y: n.y + to.y - near[1].y, width: n.width, height: n.height });
			}
			this.write(next);
		});
		this.turned = 0;
		this.render();
		this.fit(true, 0);
		logTrace("grid pages: split into sheets", this.count - 1);
	}

	/** Every child grid that has no place yet, each beside its mother. */
	placeAll(): void {
		const { grids } = this.stored();
		const seen = new Set<string>();
		const visit = (id: string) => {
			if (seen.has(id)) return;
			seen.add(id);
			for (const k of this.kids(id)) {
				if (!this.kids(k).length) continue;
				if (!grids[k]) this.pending.set(k, null);
				visit(k);
			}
		};
		for (const t of this.tops) visit(t);
		this.render();
	}

	// ---------- gestures ----------

	/** Follows a press to its release: how far it went (px of the page), and where it is (screen px). */
	private follow(e: PointerEvent, on: { move: (d: Point, at: PointerEvent) => void; end: (moved: boolean, at: PointerEvent | null) => void }): void {
		const win = this.el.win;
		const from = this.toPage(e.clientX, e.clientY);
		let moved = false;
		const stop = () => {
			win.removeEventListener("pointermove", move, true);
			win.removeEventListener("pointerup", up, true);
			win.removeEventListener("pointercancel", up, true);
			if (this.abort === abort) this.abort = null;
		};
		const move = (ev: PointerEvent) => {
			if (ev.pointerId !== e.pointerId) return;
			if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < DRAG_PX) return;
			moved = true;
			const at = this.toPage(ev.clientX, ev.clientY);
			on.move({ x: at.x - from.x, y: at.y - from.y }, ev);
		};
		const up = (ev: PointerEvent) => {
			if (ev.pointerId !== e.pointerId) return;
			stop();
			on.end(moved && ev.type !== "pointercancel", ev);
		};
		const abort = () => {
			stop();
			on.end(false, null);
		};
		// A press whose release never came gives way to this one.
		this.abort?.();
		this.abort = abort;
		win.addEventListener("pointermove", move, true);
		win.addEventListener("pointerup", up, true);
		win.addEventListener("pointercancel", up, true);
	}

	private outerPicked(): string[] {
		return [...this.pickedGrids].filter((id) => this.placed.has(id) && !this.placed.get(id)!.inside);
	}

	/** The cell of a grid's own card under a point. */
	private ownCellAt(id: string, x: number, y: number): boolean {
		const cell = this.views.get(this.mother.get(id) ?? "")?.element().querySelector<HTMLElement>(`.opc-toc-frames .opc-toc-cell[data-id="${CSS.escape(id)}"]`);
		const r = cell?.getBoundingClientRect();
		return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
	}

	/** A grid (with the others picked) dragged by its title; on its own card's cell it goes inside. */
	private dragGrid(e: PointerEvent, id: string): void {
		if (e.button > 0) return;
		e.preventDefault();
		const many = this.pickedGrids.has(id) && this.outerPicked().length > 1;
		const ids = many ? this.outerPicked() : [id];
		const from = new Map(ids.map((k) => [k, { x: this.placed.get(k)?.x ?? 0, y: this.placed.get(k)?.y ?? 0 }]));
		let first = true;
		this.follow(e, {
			move: (d, at) => {
				if (this.canvas.readonly) return this.panBy(at.movementX, at.movementY);
				for (const [k, p] of from) this.floating.set(k, { x: p.x + d.x, y: p.y + d.y });
				if (first) {
					// Taken out of a cell: that cell closes up.
					first = false;
					this.layout();
				} else {
					for (const [k, p] of this.floating) Object.assign(this.placed.get(k) ?? {}, p);
					for (const [k, p] of this.placed) if (p.inside && !this.floating.has(k)) return this.layout();
					this.apply();
					this.drawLinks();
					this.moved();
				}
			},
			end: (moved, at) => {
				const floats = new Map(this.floating);
				this.floating.clear();
				if (!at || !moved || !floats.size) {
					this.layout();
					if (at && !moved && this.selecting) this.pickGrid(id);
					// A title leads back to the mother grid.
					else if (at && !moved && this.whole && !this.draft) this.goTo(this.tops.includes(id) ? id : this.outerId(this.mother.get(id) ?? id));
					return;
				}
				const s = this.fixed(this.stored());
				if (!many && !this.tops.includes(id) && this.ownCellAt(id, at.clientX, at.clientY)) {
					s.grids[id] = { ...(s.grids[id] ?? { x: 0, y: 0 }), inside: true };
					return this.save(s);
				}
				const rest = [...this.placed].filter(([k, p]) => !floats.has(k) && !p.inside).map(([, p]) => p as Box);
				for (const [k, p] of floats) {
					const box = this.placed.get(k);
					if (!box) continue;
					const to = pushClear({ x: p.x, y: p.y, w: box.w, h: box.h }, rest, s.mode, this.paper, box.s);
					rest.push({ ...to, w: box.w, h: box.h });
					const { inside: _in, ...own } = s.grids[k] ?? { x: 0, y: 0 };
					s.grids[k] = { ...own, x: fine(to.x), y: fine(to.y) };
					const up = this.mother.get(k);
					const outer = up ? this.placed.get(this.outerId(up)) : undefined;
					if (outer && s.mode === "sheets") s.grids[k].via = this.sideOf({ ...p, w: box.w, h: box.h }, sheetAt(outer.y, s.mode, this.paper));
				}
				// Where the others are now stays where they are.
				for (const [k, p] of this.placed) if (!p.inside && !floats.has(k) && s.grids[k]) s.grids[k] = { ...s.grids[k], x: fine(p.x), y: fine(p.y) };
				this.save(s);
			},
		});
	}

	/** The button of a child grid with no place: dragged, the grid goes where it is let go; tapped, beside its mother. */
	private dragDot(e: PointerEvent, id: string): void {
		let ghost: HTMLElement | null = null;
		const place = (at: PointerEvent) => this.toPage(at.clientX, at.clientY);
		this.follow(e, {
			move: (_d, at) => {
				ghost ??= this.marks.createDiv({ cls: "opc-gp-ghost", text: this.title(id) });
				const p = place(at);
				ghost.setCssStyles({ left: `${(p.x - this.cam.x) * this.zoom}px`, top: `${(p.y - this.cam.y) * this.zoom}px` });
			},
			end: (moved, at) => {
				ghost?.remove();
				if (!at || (!moved && at.type === "pointercancel")) return;
				if (moved && this.ownCellAt(id, at.clientX, at.clientY)) return this.setPlaces(new Map([[id, { inside: true }]]));
				this.pending.set(id, moved ? place(at) : null);
				this.active = id;
				this.render();
			},
		});
	}

	private title(id: string): string {
		const n = this.canvas.nodes.get(id);
		const text = n ? plainTitle(nodeText(n.getData())) : "";
		return text.length > 40 ? `${text.slice(0, 39)}…` : text || "…";
	}

	/** A press beside the grids: moves the page, or draws the lasso. */
	private readonly onPaper = (e: PointerEvent): void => {
		if (e.button > 0 || (e.target as HTMLElement).closest(".opc-toc, .opc-gp-marks > *")) return;
		this.closePicker();
		e.preventDefault();
		if (this.selecting) return this.lasso(e);
		let last = { x: e.clientX, y: e.clientY };
		this.follow(e, {
			move: (_d, at) => {
				this.panBy(at.clientX - last.x, at.clientY - last.y);
				last = { x: at.clientX, y: at.clientY };
			},
			end: () => undefined,
		});
	};

	private panBy(dx: number, dy: number): void {
		this.keepFit = false;
		this.framed = "";
		this.stopGlide();
		this.cam = { x: this.cam.x - dx / this.zoom, y: this.cam.y - dy / this.zoom };
		this.hold();
		this.slide();
	}

	// ---------- lasso: cards of any grid, or whole grids ----------

	private setSelecting(on: boolean): void {
		if (on && this.inking) inkHost.api?.stop(this.canvas);
		if (on && this.dividing) this.setDividing(false);
		this.selecting = on;
		this.pickedGrids.clear();
		for (const v of this.views.values()) v.setSelecting(on);
		this.el.toggleClass("is-selecting", on);
		this.apply();
		this.renderBar();
	}

	/** Double lines: a stroke over any grid draws one. The lasso and the pen rest meanwhile. */
	private setDividing(on: boolean): void {
		if (on && this.inking) inkHost.api?.stop(this.canvas);
		if (on && this.selecting) this.setSelecting(false);
		this.dividing = on;
		for (const v of this.views.values()) v.setDividing(on);
		this.renderBar();
	}

	private unpick(): void {
		this.pickedGrids.clear();
		for (const v of this.views.values()) v.clearPicks();
		this.apply();
		this.renderBar();
	}

	private pickGrid(id: string): void {
		if (!this.pickedGrids.delete(id)) this.pickedGrids.add(id);
		for (const v of this.views.values()) v.clearPicks();
		this.apply();
		this.renderBar();
	}

	/** A tap picks a card; a lasso picks the grids wholly inside it, or else the cards. */
	private lasso(e: PointerEvent): void {
		const own = this.el.getBoundingClientRect();
		const points: Point[] = [{ x: e.clientX, y: e.clientY }];
		let svg: SVGSVGElement | null = null;
		let line: SVGPolylineElement | null = null;
		this.follow(e, {
			move: (_d, at) => {
				if (!svg) {
					svg = this.el.ownerDocument.createElementNS(SVG, "svg");
					svg.classList.add("opc-gp-lasso");
					line = this.el.ownerDocument.createElementNS(SVG, "polyline");
					svg.appendChild(line);
					this.el.appendChild(svg);
				}
				points.push({ x: at.clientX, y: at.clientY });
				line?.setAttribute("points", points.map((p) => `${Math.round(p.x - own.left)},${Math.round(p.y - own.top)}`).join(" "));
			},
			end: (moved, at) => {
				svg?.remove();
				if (!at) return;
				if (!moved) {
					const hit = (this.el.ownerDocument.elementFromPoint(at.clientX, at.clientY) as HTMLElement | null)?.closest<HTMLElement>(".opc-toc[data-grid]");
					const v = hit ? this.views.get(hit.dataset.grid ?? "") : undefined;
					if (!v) return this.unpick();
					this.pickedGrids.clear();
					v.pickAt(at.clientX, at.clientY);
				} else if (points.length > 2) {
					const whole = [...this.views].filter(([, v]) => {
						const r = v.element().getBoundingClientRect();
						return [r.left, r.right].every((x) => [r.top, r.bottom].every((y) => inPolygon({ x, y }, points)));
					});
					if (whole.length) {
						for (const [id] of whole) this.pickedGrids.add(id);
						for (const v of this.views.values()) v.clearPicks();
					} else {
						this.pickedGrids.clear();
						for (const v of this.views.values()) v.pickInside(points);
					}
				}
				this.apply();
				this.renderBar();
			},
		});
	}

	// ---------- zoom ----------

	/** As far in as the smallest grid is big on screen. */
	private clampZoom(z: number): number {
		const small = Math.min(1, ...[...this.placed.values()].map((p) => p.s));
		return Math.min(ZOOM_DEEP, ZOOM_MAX / small, Math.max(ZOOM_MIN, z));
	}

	private stopGlide(): void {
		if (this.gliding) this.el.win.cancelAnimationFrame(this.gliding);
		this.gliding = 0;
	}

	private zoomBy(f: number, at?: Point): void {
		this.keepFit = false;
		this.framed = "";
		this.stopGlide();
		const r = this.stage.getBoundingClientRect();
		const p = at ? { x: at.x - r.left, y: at.y - r.top } : { x: r.width / 2, y: r.height / 2 };
		const next = this.clampZoom(this.zoom * f);
		if (next === this.zoom) return;
		// The point under the fingers stays there.
		this.cam = { x: this.cam.x + p.x / this.zoom - p.x / next, y: this.cam.y + p.y / this.zoom - p.y / next };
		this.zoom = next;
		this.closePicker();
		this.hold();
		this.slide();
	}

	private readonly onWheel = (e: WheelEvent): void => {
		e.stopPropagation();
		if ((e.target as HTMLElement).closest(".opc-gp-bar, .opc-gp-panel, .opc-gp-picker, .opc-ink-toolbar, textarea")) return;
		e.preventDefault();
		if (!(e.ctrlKey || e.metaKey)) return this.panBy(e.shiftKey && !e.deltaX ? -e.deltaY : -e.deltaX, e.shiftKey && !e.deltaX ? 0 : -e.deltaY);
		this.zoomBy(Math.exp(-e.deltaY / 300), { x: e.clientX, y: e.clientY });
	};

	/** Two fingers zoom and move the page, wherever they land (before any grid takes the second one). */
	private readonly onFingerDown = (e: PointerEvent): void => {
		if (e.pointerType !== "touch") return;
		if (e.isPrimary) {
			this.touches.clear();
			this.pinch = null;
		}
		this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (this.touches.size < 2) return;
		e.stopPropagation();
		e.preventDefault();
		if (this.touches.size > 2) return;
		this.abort?.();
		for (const v of this.views.values()) v.letGo();
		const [a, b] = [...this.touches.values()] as [Point, Point];
		this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z: this.zoom, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
	};

	private readonly onFingerMove = (e: PointerEvent): void => {
		if (!this.touches.has(e.pointerId)) return;
		this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (!this.pinch) return;
		e.stopPropagation();
		e.preventDefault();
		const [a, b] = [...this.touches.values()] as [Point, Point | undefined];
		if (!b) return;
		const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
		this.panBy(mid.x - this.pinch.mid.x, mid.y - this.pinch.mid.y);
		this.pinch.mid = mid;
		this.zoomBy((this.pinch.z * Math.hypot(a.x - b.x, a.y - b.y)) / this.pinch.d / this.zoom, mid);
	};

	private readonly onFingerUp = (e: PointerEvent): void => {
		if (!this.touches.delete(e.pointerId) || !this.pinch) return;
		e.stopPropagation();
		if (this.touches.size < 2) this.pinch = null;
	};

	// ---------- the pen ----------

	toggleInk(): void {
		const api = inkHost.api;
		if (!api || this.canvas.readonly) return;
		if (this.inking) return api.stop(this.canvas);
		if (api.active(this.canvas)) api.stop(this.canvas);
		if (this.selecting) this.setSelecting(false);
		if (this.dividing) this.setDividing(false);
		this.closePicker();
		this.abort?.();
		this.inking = true;
		this.touches.clear();
		this.pinch = null;
		this.el.addClass("is-inking");
		// The drawing toolbar goes below this view's own bar.
		this.el.setCssProps({ "--opc-lane-offset": `${this.stage.offsetTop}px` });
		api.start(this.canvas, this.inkSurface(), () => {
			this.inking = false;
			this.touches.clear();
			this.pinch = null;
			this.el.removeClass("is-inking");
			if (!this.destroyed) this.renderBar();
		});
		if (!api.active(this.canvas)) {
			this.inking = false;
			this.el.removeClass("is-inking");
		}
		this.renderBar();
	}

	/** Ink was added, changed or removed: only it is drawn again. */
	inkChanged(anchor: string | undefined, sheet: boolean): void {
		if (!sheet) {
			for (const [id, v] of this.views) if (!anchor || this.kids(id).includes(anchor)) v.scheduleInk();
			return;
		}
		if (this.inkTimer || this.destroyed) return;
		this.inkTimer = this.el.win.requestAnimationFrame(() => {
			this.inkTimer = 0;
			this.drawInk();
		});
	}

	private drawInk(): void {
		this.ink.draw();
		const n = this.count;
		this.measure(this.stored().mode);
		this.moved();
		if (n !== this.count) this.renderNav();
		const waiting = this.inkWaiters;
		this.inkWaiters = [];
		if (waiting.length) this.el.win.requestAnimationFrame(() => waiting.forEach((f) => f()));
	}

	/** On a cell the pen writes on its card, as in the grid; anywhere else on the page, in px of the page. */
	private inkSurface(): InkSurface {
		const surfaces = new Map<TocView, InkSurface>();
		let cell: InkSurface | null = null;
		let scaled = 1;
		let pressed = false;
		let frame = { x: 0, y: 0, s: 1 };
		const space = this.ink.space();
		const release = () => (pressed = false);
		this.el.addEventListener("pointerup", release, true);
		this.el.addEventListener("pointercancel", release, true);
		const pick = (x: number, y: number): boolean => {
			cell = null;
			for (const el of this.el.ownerDocument.elementsFromPoint(x, y)) {
				const hit = el.closest<HTMLElement>(".opc-toc-cell:not(.is-sep), .opc-toc[data-grid]");
				if (!hit || !this.layer.contains(hit)) continue;
				const id = hit.closest<HTMLElement>(".opc-toc[data-grid]")?.dataset.grid ?? "";
				const v = this.views.get(id);
				if (!v || !hit.hasClass("opc-toc-cell")) break;
				let s = surfaces.get(v);
				if (!s) surfaces.set(v, (s = v.inkSurface()));
				scaled = this.placed.get(id)?.s ?? 1;
				cell = s;
				return true;
			}
			return false;
		};
		const scale = () => cell?.scale() ?? this.zoom;
		const surface: InkSurface = {
			host: this.el,
			inkOnly: true,
			fingersNavigate: true,
			toCanvas: (x, y, press) => {
				if (press) {
					pick(x, y);
					// Between the cards of a cell there is nothing of a card's: the page.
					if (cell && !cell.toCanvas(x, y, true)) cell = null;
					pressed = true;
				}
				if (cell) return cell.toCanvas(x, y, false);
				const p = this.toPage(x, y);
				const s = this.stored();
				// The desk round the sheets is not paper, unless it was made so.
				if (press && s.mode === "sheets" && !this.look(s).free) {
					const b = sheetBox(this.single() ? this.turned : Math.min(this.count - 1, sheetAt(p.y, "sheets", this.paper)), this.paper);
					if (p.x < b.x || p.y < b.y || p.x > b.x + b.w || p.y > b.y + b.h) {
						pressed = false;
						return null;
					}
				}
				return p;
			},
			scale,
			penScale: () => 1 / (this.penAt === null ? scale() : this.penAt * (cell ? scaled : 1)),
			widthOnPaper: { get: () => this.penAt !== null, set: (on) => (this.penAt = on ? this.zoom : null) },
			inkScale: () => inkBucket(scale()),
			layerFrame: () => (cell ? { x: 0, y: 0, s: 1 } : frame),
			placePreview: (svg, layer, x, y) => {
				if (Number.isFinite(x) && !pressed) pick(x, y);
				if (cell) return cell.placePreview(svg, layer, x, y);
				if (svg.parentElement !== this.stage) this.stage.appendChild(svg);
				const at = Number.isFinite(x) ? this.toPage(x, y) : this.cam;
				frame = { x: at.x, y: at.y, s: inkBucket(this.zoom) };
				this.livePen = () => {
					const m = this.zoom * frame.s;
					layer.setAttribute("transform", `matrix(${m} 0 0 ${m} ${(frame.x - this.cam.x) * this.zoom} ${(frame.y - this.cam.y) * this.zoom})`);
				};
				this.livePen();
			},
			page: () => (cell ? "" : this.inkPage()),
			card: () => cell?.card?.() ?? null,
			settled: () => (cell?.settled ? cell.settled() : new Promise<void>((resolve) => this.inkWaiters.push(resolve))),
			view: {
				get: () => ({ ...this.cam, z: this.zoom }),
				set: (v) => {
					const { x, y, z } = v as { x: number; y: number; z: number };
					this.cam = { x, y };
					this.zoom = z;
					this.apply();
				},
			},
			pan: (dx, dy) => this.panBy(dx, dy),
			zoom: (f, x, y) => this.zoomBy(f, { x, y }),
		};
		// The units are the page's only while the pen is on it.
		Object.defineProperty(surface, "space", { get: () => (cell ? undefined : space) });
		return surface;
	}

	private livePen: (() => void) | null = null;

	/** While the pen is on: one finger moves the page, two zoom it. */
	private readonly onInkFinger = (e: PointerEvent): void => {
		if (e.pointerType !== "touch" || !(e.target as HTMLElement).hasClass("opc-ink-overlay")) return;
		this.onFingerDown(e);
	};

	private readonly onInkFingerMove = (e: PointerEvent): void => {
		const was = this.touches.get(e.pointerId);
		if (!was) return;
		if (this.pinch) return this.onFingerMove(e);
		this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
		this.panBy(e.clientX - was.x, e.clientY - was.y);
	};

	private readonly onKey = (e: KeyboardEvent): void => {
		if ((e.target as HTMLElement).closest("textarea, input, [contenteditable=true]")) return;
		const mod = e.ctrlKey || e.metaKey;
		if (e.key === "Escape") {
			if (this.splitting) this.splitting.cancel();
			else if (this.picker) this.closePicker();
			else if (this.selecting) this.setSelecting(false);
			else if (this.dividing) this.setDividing(false);
			else this.close();
		} else if (mod && e.key.toLowerCase() === "z") !this.splitting && this.views.get(this.active)?.undo(e.shiftKey);
		else if (e.key === "PageDown" || e.key === "PageUp") this.turnTo(this.currentSheet() + (e.key === "PageDown" ? 1 : -1));
		else if (mod && e.key.toLowerCase() === "y") this.views.get(this.active)?.undo(true);
		else return;
		e.preventDefault();
		e.stopPropagation();
	};
}

const inkPageOf = (whole: boolean, view: string | null): string => `${whole ? MAP_INK_PAGE : SHEET_INK_PAGE}${view ? `:${view}` : ""}`;
const clampScale = (s: number): number => Math.min(100, Math.max(1e-4, s));
const round = (s: number): number => Number(s.toPrecision(6));
/** Places are kept finely enough for grids a thousand times smaller than the sheet. */
const fine = (v: number): number => Math.round(v * 1e5) / 1e5;

/** For the tutorial: whether a card's grid has a place on the grid pages of this canvas. */
export function gridPlaced(raw: Record<string, unknown>, id: string): boolean {
	const root = raw[SCHEMA_KEY] as { gridPages?: { grids?: Record<string, unknown> } } | undefined;
	return !!root?.gridPages?.grids?.[id];
}

/**
 * The infinite mind map (Lyndilsaid Extension): the map of a canvas drawn by its own engine, over
 * the board, with a zoom that has no limit in either direction.
 *
 * - Layout: automatic, from the map's hierarchy (the board's arrows), each branch at the size the
 *   user gave it relative to the level above, growing in its own direction (layout.ts).
 * - Camera: held in the units of the card near the middle of the screen (camera.ts), so the
 *   numbers stay small however deep the view goes.
 * - Drawing: only what is on screen. A branch off screen or smaller than a pixel is skipped
 *   whole; a card too small to read is a colored mark on one canvas; readable cards are DOM
 *   cards, drawn by the same code as the grid and the columns (CardFaces), scaled by CSS, and kept
 *   (hidden) while they are off screen so coming back is instant.
 * - Editing goes to the board: branch size and direction are x-opc fields of the cards, moving a
 *   branch re-links it (the same paste as the grid), text and ink are the board's own.
 */
import { cardCarryHost } from "../../core/card-carry";
import { areaOf, firstTag, levelRatio, mapLooks, type Area, type Looks, type MapLook } from "./look";
import { nextCard, walkLayout, walkWire, type WalkMap, type WalkOptions } from "./walk";
import { renderWalkPanel } from "./walk-panel";
import { spaceHost } from "../space-3d/host";
import { renderLookPanel } from "./look-panel";
import { SIZE_STRENGTHS, autoSizes, type SizeStrength } from "./auto-size";
import { navSpeed, navSpeedHost } from "../nav-speed/layer";
import { fasterFactor } from "../nav-speed/gain";
import { Component, MarkdownRenderer, Menu, Notice, setIcon, type App } from "obsidian";
import type { ModuleContext } from "../../core/module";
import type { CardSpot } from "../../core/arrow-ends";
import { logError } from "../../core/log";
import { inPolygon } from "../../geometry/ink";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { inkHost, type InkSurface } from "../drawing/api";
import { marksHost, type MarkMode, type MarkSurface } from "../text-highlight/api";
import { fillHost } from "../node-borders";
import { CardFaces } from "../presentation/card-face";
import { colorChoices, pickColor, readPresets, showCardMenu, swatchItem, type ColorChoice } from "../presentation/card-menu";
import { pasteClip } from "../presentation/grid-actions";
import { mapModel } from "../presentation/map-model";
import { namedGroups } from "../presentation/toc-layout";
import { orderedChildren } from "../presentation/walk";
import { createCard } from "../presentation/walker";
import { autoResizeHost } from "../auto-resize/api";
import { drawerHost, noteBlocksHost, type DropItem, type ViewSpot } from "../note-blocks/api";
import { recordChild } from "../mindmap/order-store";
import { copyCardStyle } from "../mindmap/new-card";
import { canvasDirection, capturePointer, mutate, nodeType } from "../shared";
import { addSubmenu } from "../../ui/submenu";
import { NumberPromptModal } from "../../ui/number-prompt";
import { between, cameraOn, ease, onScreen, panBy, rebase, toAnchor, zoomAt, type Camera, type Screen, type ScreenRel } from "./camera";
import { afterForDir, clampScale, crossGap, layoutTree, MENU_SHAPES, RUN, OPPOSITE, pathOf, relative, shapeBase, shapeDirs, WORLD, type Ext, type MapShape, type Hang, type MapDir, type MapItem, type Placed, type Rel } from "./layout";
import { routingState } from "../edge-routing";
import { INFINITE_MAP_DEFAULTS, type InfiniteMapSettings } from "./settings";
import { layoutTable, type TableCell, type TableFrame, type TableOptions, withBorders } from "./indent-table";
import { cellColors, drawTable } from "./table-draw";
import { keepBeside } from "../presentation/grid-places";
import { groupItems, groupSisters, tableDrop, tableMove, tableSplit, type TableSpot } from "./table-edit";
import { isBeside, placeOn, PlaceSigns } from "../../ui/place-signs";
import { renderTablePanel } from "./table-panel";
import { newViewId, outlineOrder, viewIndex, viewOf, type MapTree } from "./views";
import { ViewsModal } from "./views-modal";
import { wireMap, wireProblems, type Problem } from "./wires";
import { branchMarkdown, textEdits } from "./as-text";
import { superMdHost, type TextSheets } from "../super-markdown/api";
import { IMAP_SECTORS, type ImapView, type ImapViewLook } from "../../data/schema";
import { barButtonsHost } from "../bar-buttons/api";
import type { Sectors } from "./organic";

/** A group is shown as its name: a box of this size (card units). */
const GROUP_BOX = { w: 260, h: 64 };
/** How far outside a card (screen px) a stroke may start and still be that card's. */
const INK_REACH = 28;
/** Most DOM cards on screen at once (the smallest ones beyond it are marks). */
const MAX_DOM = 220;
/** Most DOM cards kept while off screen. */
const KEEP_DOM = 420;
/** A press that moves farther than this (px) is a drag. */
const TAP_MOVE = 6;
/** Hold this long (ms) on a card with a finger or the pen to pick up its branch (or open its menu). */
const HOLD_MS = 420;
const DOUBLE_TAP_MS = 380;
const FLY_MS = 520;
/** Closest zoom: the card in view at this many times its size. */
const MAX_CLOSE = 8;
/** Farthest zoom: the whole map this big on screen (px). */
const MIN_MAP_PX = 60;
const DIRS: MapDir[] = ["right", "left", "up", "down"];
const OPPOSITE_DIR: Record<MapDir, MapDir> = { right: "left", left: "right", up: "down", down: "up" };
/** Clockwise from above, as the outline goes round a card. */
const CLOCKWISE_DIRS: MapDir[] = ["up", "right", "down", "left"];
const DIR_ARROWS: Record<MapDir, string> = { right: "→", left: "←", up: "↑", down: "↓" };
/** A card's children shown inside it: sizes (card units). */
const KIDS_PAD = 8;
/** Room kept for the card's border round a table of its children. */
const KIDS_BORDER = 12;
/** A table's entries wrap past this width at the board's text size (as cards do, the auto-resize default), in proportion to their text. */
const KIDS_MAX_WIDTH = 400;

/** The font of a card's text as the map shows it. */
interface CellFont {
	family: string;
	size: number;
	weight: string;
	style: string;
	/** Letter spacing in px. */
	spacing: number;
	lh: number;
}

interface KidsView {
	show: "table" | "grid";
	/** Every 3 children in order: one column, one branch (its way). */
	cols: { dir: MapDir; ids: string[]; w: number }[];
	/** Rows of at most 3 columns (a line between two), with each row's cell heights. */
	bands: { cols: number[]; rows: number[] }[];
	/** Text size and line height of the entries (the card's units): the first child's, as its card shows it. */
	fs: number;
	lh: number;
	/** Each entry's font, the same as its card's (family, size, weight, spacing). */
	fonts: Map<string, CellFont>;
	/** The table's own size (inside the card's border, below its text). */
	tw: number;
	th: number;
	w: number;
	h: number;
}

const DIR_ICONS: Record<MapDir, string> = { right: "arrow-right", left: "arrow-left", up: "arrow-up", down: "arrow-down" };

interface DomCard {
	el: HTMLElement;
	comp: Component;
	dirty: boolean;
	shownAt: number;
}

interface Shown {
	id: string;
	/** This is the card's second place in the table: its own element (`againId`). */
	key?: string;
	rel: Rel;
	sr: ScreenRel;
	/** Screen box of the card. */
	x: number;
	y: number;
	w: number;
	h: number;
	dom: boolean;
}

const AGAIN = "again:";
/** The key of a card's second place in the table (the list of cards with children in a cell). */
const againId = (id: string): string => AGAIN + id;
const cardOfKey = (key: string): string => (key.startsWith(AGAIN) ? key.slice(AGAIN.length) : key);

type Press =
	| { kind: "pan" | "card"; id: number; x: number; y: number; lastX: number; lastY: number; card: string | null; moved: boolean; type: string; timer: number; held: boolean; now?: boolean; cell?: string }
	| { kind: "cell"; id: number; mother: string; kid: string; after: string | null | undefined }
	| { kind: "lasso"; id: number; points: { x: number; y: number }[] }
	| { kind: "branch"; id: number; card: string; moving: string[]; x: number; y: number; target: DropTarget | null; other?: InfiniteMap | null; cross?: DropTarget | null; /** Over another map. */ gone?: boolean; /** Here nothing moves: only out to another map. */ out?: boolean }
	| { kind: "place"; id: number; card: string; dx: number; dy: number; at: [number, number]; moved: boolean }
	| { kind: "plus"; id: number; card: string; add: "child" | "sibling"; dir?: MapDir }
	| { kind: "scale"; id: number; ids: string[]; cx: number; cy: number; d0: number; box: { x: number; y: number; w: number; h: number }; factor: number };

/**
 * Where a dragged branch goes: under `card`, growing toward `dir`. `after` places it among the
 * card's children (undefined: after those that come first in that direction). `slot` is the
 * sibling it was dropped beside (drawn as a bar), when it was dropped between siblings.
 */
interface DropTarget {
	card: string;
	dir: MapDir;
	after?: string | null;
	slot?: { ref: string; before: boolean };
	/** On an entry of a cell's list: only into that card. */
	listed?: boolean;
	/**
	 * Dropped on the connector to `ref`: the piece hit (screen), the point on it, whether the piece
	 * lies flat, and the side taken (above or left: `before`).
	 */
	wire?: { ref: string; x1: number; y1: number; x2: number; y2: number; x: number; y: number; before: boolean; flat: boolean };
	/** The branch hangs there, across the piece (else it goes beside `ref` as its sibling). */
	hang?: Hang;
	/** In the table: beside which cell, or inside it. */
	spot?: TableSpot;
}

/** A connector on screen: where it leaves the parent, its bend, where it reaches the child. */
interface Wire {
	id: string;
	ax: number;
	ay: number;
	bx: number;
	by: number;
	mx: number;
	my: number;
	across: boolean;
	k: number;
	/** A special layout's connector: its points on screen. */
	pts?: [number, number][];
	/** `pts` follow a curve. */
	smooth?: boolean;
}

/** A place between two siblings (or before the first, after the last), on screen. */
interface Slot {
	ref: string;
	before: boolean;
	parent: string;
	dir: MapDir;
	across: boolean;
	x: number;
	y: number;
	len: number;
	band: number;
}

/** A "+" button beside the card last tapped: a new child or a new sibling. */
interface PlusDot {
	add: "child" | "sibling";
	x: number;
	y: number;
	/** For a child: the way it grows, when not the way the card's children already grow. */
	dir?: MapDir;
}

/** The map, the indented table, or one card at a time. */
export type MapView = "map" | "table" | "cards";

/** What a sign about a card's children does (`rows`: a family of the table back from its grid). */
type KidsDot = "table" | "grid" | "plain" | "back" | "rows";

export interface InfiniteMapHost {
	settings(): Readonly<InfiniteMapSettings>;
	updateSettings(patch: Partial<InfiniteMapSettings>): void;
	close(): void;
	/** Panes (set while the map can show several): the layout menu, and the pane under a screen point. */
	panesMenu?(from: InfiniteMap, at: { x: number; y: number }): void;
	paneAt?(x: number, y: number, from: InfiniteMap): InfiniteMap | null;
	/** Shown as an indented table: cells inside cells instead of branches. */
	table?: boolean;
	/** Opened as "one card at a time", a view of its own (its card comes with `show`). */
	cards?: boolean;
	/** Closes this view and opens another of the same canvas, on card `at`. */
	show?(view: MapView, at: string | null): void;
}

/** Lines (closed or not) as one path to draw. */
function pathOfLines(lines: Area["lines"], closed: boolean): Path2D {
	const path = new Path2D();
	for (const l of lines) {
		l.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
		if (closed) path.closePath();
	}
	return path;
}

export class InfiniteMap {
	readonly el: HTMLElement;
	private readonly stage: HTMLElement;
	private readonly marks: HTMLCanvasElement;
	private readonly overlay: SVGSVGElement;
	private readonly bar: HTMLElement;
	private readonly faces: CardFaces;
	private readonly component = new Component();
	private items = new Map<string, MapItem>();
	/** Collapsed branches: how many cards each hides, and the side its children grow to. */
	private folded = new Map<string, { count: number; dir: MapDir }>();
	/** Cards showing their children inside (table or grid), as last laid out. */
	private kidsViews = new Map<string, KidsView>();
	/** The table cards (a card's children shown as a table or a grid, as its own child): table → its card. */
	private kidsCards = new Map<string, string>();
	private kidsSigs = new Map<string, string>();
	/** Compact layout: branches already arranged (a change only redoes the branches it is in). */
	private shapeCache = new Map<string, { ext: Ext; rel: [string, MapDir][] }>();
	/** Mix: the small layouts chosen before. */
	private mixCache = new Map<string, MapShape | null>();
	/** Cards with children (shown or folded away): they get a collapse button. */
	private parents = new Set<string>();
	private placed = new Map<string, Placed>();
	private roots: string[] = [];
	private cam: Camera = { anchor: "", cx: 0, cy: 0, z: 1 };
	private cards = new Map<string, DomCard>();
	private shown: Shown[] = [];
	/** The table: cards shown a second time, in the list of their cell. */
	private again: Shown[] = [];
	private rels = new Map<string, Rel>();
	private frame = 0;
	private modelDirty = true;
	private pointers = new Map<number, { x: number; y: number }>();
	private press: Press | null = null;
	private pinch: { d: number; mx: number; my: number } | null = null;
	private fly: number | null = null;
	private lastTap = { id: "", at: 0 };
	/** The card last tapped: its "+" buttons show beside it. */
	private focus: string | null = null;
	/** Zoom tool on: a pen (or mouse) tap on a card shows only its branch; fingers still move. */
	soloTool = false;
	/** The card where a deeper view started, just come back to with the arrows (the next arrow toward its parent goes to the start). */
	private cameBackTo: string | null = null;
	/** The card whose branch alone is shown (none: the whole map). */
	solo: string | null = null;
	/** A layout for the zoomed branch only, while it is shown alone (the map is not changed). */
	soloShape: MapShape | null = null;
	/** Shown alone or only the rest hidden, for this zoom (a saved view's way), else as the settings say. */
	soloModeOver: "alone" | "hide" | null = null;
	/** Going from view to view: the map stops where a deeper saved view starts. Off, it is one whole map. */
	viewsMode = false;
	/** Cards that start a deeper saved view, where the view shown now stops. */
	private viewStops = new Set<string>();
	/** A branch shown as text (the enhanced Markdown view) over the map, until "Back to the map". */
	private textView: { el: HTMLElement; sheets: TextSheets | null; ids: string[] } | null = null;
	/** The on-screen arrows (move between cards along the branches). */
	private arrows: HTMLElement | null = null;
	/** The whole map as a tree (for the saved views' index), as last built. */
	private tree: MapTree = { roots: [], kids: () => [] };
	/** Where the view was before each jump (a tap, Fit, a new card): the Back button returns there. */
	private history: (Camera & { walk?: string })[] = [];
	private backButton: HTMLElement | null = null;
	private swallowClick = 0;
	private picking = false;
	private readonly picked = new Set<string>();
	private inking = false;
	/** The text highlighter or text color tool, on the cards here (the board's own tool). */
	private marking: MarkMode | null = null;
	private inkCard: string | null = null;
	private settleWaiters: (() => void)[] = [];
	private editing: { id: string; input: HTMLTextAreaElement } | null = null;
	private canvasFont = 16;
	/** The indented table: each card's cell (its units) and the frame round its children. */
	private readonly table: boolean;
	private cells: ReadonlyMap<string, TableCell> = new Map();
	private frames: ReadonlyMap<string, TableFrame> = new Map();
	private tablePanel: HTMLElement | null = null;
	/** What the panel shows, while the map is not a table. */
	private panelOf: "look" | "walk" = "look";
	/** One card at a time: the card in hand (null: the whole map). */
	private walk: string | null = null;
	/** Cards round the card in hand can be dragged to another place. */
	private walkMoving = false;
	private walkMap: WalkMap | null = null;
	/** The whole organic map (drawn faded round the few cards shown) and its cards in the units of the card in hand. */
	private full: ReadonlyMap<string, Placed> = new Map();
	private fullRels: { of: string; rels: ReadonlyMap<string, Rel> } | null = null;
	/** From one card to the next: where each card was on screen. */
	private glide: { t0: number; from: Map<string, ScreenRel> } | null = null;
	/** Zooming changed the card in hand: the rest of this pinch (or wheel turn) does nothing. */
	private zoomDone = 0;
	private pathEl: HTMLElement | null = null;
	/** Each card's generation (0: a root), as last laid out. */
	private readonly depths = new Map<string, number>();
	/** How families are told apart, and the areas round them (worked out when first drawn). */
	private looks: Looks | null = null;
	private readonly areas = new Map<string, { fill: Path2D; line: Path2D } | null>();
	private marked: "highlight" | "color" = "highlight";
	private resizer: ResizeObserver;
	private destroyed = false;
	private offBar: (() => void) | null = null;
	/** A branch dragged in from another pane: where it is over here and where it would go. */
	/** Where something held over a cell would land. */
	private readonly signs = new PlaceSigns((k) => this.ctx.t(k));
	private crossing: { x: number; y: number; skip: Set<string>; target: DropTarget | null } | null = null;

	constructor(
		private readonly app: App,
		private readonly ctx: ModuleContext<object>,
		private readonly canvas: CanvasLike,
		private readonly host: InfiniteMapHost,
	) {
		this.faces = new CardFaces(app, ctx, canvas);
		this.table = !!host.table;
		this.el = canvas.wrapperEl.createDiv({ cls: "opc-imap" });
		this.marks = this.el.createEl("canvas", { cls: "opc-imap-marks" });
		this.stage = this.el.createDiv({ cls: "opc-imap-stage" });
		this.overlay = this.el.createSvg("svg", { cls: "opc-imap-overlay" });
		this.bar = this.el.createDiv({ cls: "opc-imap-bar", attr: { role: "toolbar" } });
		this.el.addEventListener("pointerdown", this.onDown);
		this.el.addEventListener("pointermove", this.onMove);
		this.el.addEventListener("pointerup", this.onUp);
		this.el.addEventListener("pointercancel", this.onCancel);
		this.el.addEventListener("wheel", this.onWheel, { passive: false });
		this.el.addEventListener("contextmenu", this.onContext);
		this.el.addEventListener("click", this.onClick, true);
		this.el.addEventListener("keydown", this.onKey);
		this.el.win.addEventListener("pointerdown", this.onWinDown, true);
		this.el.win.addEventListener("pointerup", this.onWinUp, true);
		this.el.win.addEventListener("pointercancel", this.onWinUp, true);
		this.el.tabIndex = -1;
		this.component.load();
		this.canvasFont = this.faces.canvasFontSize();
		this.resizer = new ResizeObserver(() => this.request());
		this.resizer.observe(this.el);
		this.el.toggleClass("is-table", this.table);
		this.dressTable();
		this.renderBar();
		this.offBar = barButtonsHost.viewBar?.(this.bar, this.table ? "table" : host.cards ? "cards" : "map") ?? null;
		this.build();
		this.start();
		this.el.focus({ preventScroll: true });
	}

	// ---------- the model ----------

	/** The board changed: the map is laid out again on the next frame. */
	boardChanged(id?: string): void {
		this.modelDirty = true;
		this.edited = true;
		if (id) {
			const c = this.cards.get(id);
			if (c) c.dirty = true;
			const again = this.cards.get(againId(id));
			if (again) again.dirty = true;
		}
		this.request();
	}

	/** Something on the board was changed from this map since it opened. */
	private edited = false;

	/** The roots of the maps shown, when something was changed from here (the board lays them out again on close). */
	editedRoots(): string[] {
		if (!this.edited) return [];
		return [...this.placed].filter(([, p]) => p.parent === WORLD).map(([id]) => id);
	}

	/** A stroke was drawn, changed or erased in this board box: the cards under it are drawn again. */
	inkChanged(box: { x: number; y: number; width: number; height: number }): void {
		for (const [key, c] of this.cards) {
			const n = this.canvas.nodes.get(cardOfKey(key));
			if (!n) continue;
			if (n.x < box.x + box.width && n.x + n.width > box.x && n.y < box.y + box.height && n.y + n.height > box.y) c.dirty = true;
		}
		this.request();
	}

	/** Every card drawn again (settings, theme). */
	refreshAll(): void {
		for (const c of this.cards.values()) c.dirty = true;
		this.modelDirty = true;
		this.renderBar();
		this.drawPanel();
		this.dressTable();
		this.request();
	}

	/** How strongly the organic layout shrinks whole branches round their card. */
	private sectors(): Sectors {
		return this.gridMode() ? "off" : (this.ctx.data.root(this.canvas).get().imapSectors ?? "medium");
	}

	/** Whether some branch is laid out as organic, where sectors count. */
	private organic(): boolean {
		return [...this.items.values()].some((it) => it.style === "organic");
	}

	/** This map's layout (its own, else the settings'). */
	shape(): MapShape {
		if (this.walk) return "organic";
		return this.ctx.data.root(this.canvas).get().imapShape ?? this.host.settings().shape;
	}

	/**
	 * How much smaller each level of branches is than the one above: for the whole map (cards
	 * without a size of their own; "every card" also drops the sizes given by hand), or for the
	 * children of the card in hand. One undo step each.
	 */
	private ratioMenu(x: number, y: number): void {
		const t = this.ctx.t;
		const menu = new Menu();
		const now = this.ctx.data.root(this.canvas).get().imapRatio ?? 1;
		const PCTS = [100, 90, 80, 75, 66, 50, 33, 25];
		menu.addItem((i) => i.setTitle(t("infiniteMap.ratio.map")).setIsLabel?.(true));
		const setMap = (pct: number, all: boolean) => {
			mutate(this.ctx, this.canvas, () => {
				this.ctx.data.root(this.canvas).set({ imapRatio: pct >= 100 ? undefined : pct / 100, imapLevels: undefined });
				if (all)
					for (const id of this.placed.keys()) {
						const n = this.canvas.nodes.get(id);
						if (n && this.ctx.data.node(n).get().mapScale !== undefined) this.ctx.data.node(n).set({ mapScale: undefined });
					}
			});
			this.boardChanged();
		};
		for (const pct of PCTS) menu.addItem((i) => i.setTitle(`${pct}%`).setChecked(Math.abs(now * 100 - pct) < 0.5).onClick(() => setMap(pct, false)));
		addSubmenu(menu, t("infiniteMap.ratio.all"), "eraser", (m) => {
			for (const pct of PCTS) m.addItem((i) => i.setTitle(`${pct}%`).onClick(() => setMap(pct, true)));
		});
		const card = [this.focus, this.solo].find((c): c is string => !!c && this.parents.has(c));
		if (card) {
			menu.addSeparator();
			menu.addItem((i) => i.setTitle(t("infiniteMap.ratio.kids")).setIsLabel?.(true));
			const kids = (this.placed.get(card)?.kids ?? []).flatMap((k) => (this.kidsCards.has(k) ? (this.placed.get(k)?.kids ?? []) : [k]));
			for (const pct of PCTS) menu.addItem((i) => i.setTitle(`${pct}%`).onClick(() => this.setScale(kids, pct / 100)));
		}
		// Sizes found by themselves: whole branches, the largest ones first, then those inside them.
		menu.addSeparator();
		const auto = (title: string, under: string | null) =>
			addSubmenu(menu, title, "wand-sparkles", (m) => {
				for (const s of SIZE_STRENGTHS) m.addItem((i) => i.setTitle(t(`infiniteMap.auto.${s}`)).onClick(() => this.autoSize(s, under)));
			});
		auto(t("infiniteMap.auto.map"), null);
		if (card) auto(t("infiniteMap.auto.branch"), card);
		menu.showAtPosition({ x, y });
	}

	/** Makes the branches that take too much room smaller, over the sizes there are (one undo step). */
	autoSize(strength: SizeStrength, under: string | null = null): void {
		const ratio = (id: string) => this.levelScale(id);
		const sizes = autoSizes(this.items, this.roots, ratio, strength, under, (id) => this.kidsCards.has(id));
		if (![...sizes].some(([id, f]) => Math.abs(f - ratio(id)) > 1e-4)) new Notice(this.ctx.t("infiniteMap.auto.none"));
		mutate(this.ctx, this.canvas, () => {
			for (const [id, f] of sizes) {
				const n = this.canvas.nodes.get(id);
				if (!n) continue;
				if (Math.abs(f - ratio(id)) > 1e-4) this.writeScale(id, f);
				else if (this.ctx.data.node(n).get().mapScale !== undefined) this.ctx.data.node(n).set({ mapScale: undefined });
			}
		});
		this.boardChanged();
		const show = under ?? (this.placed.has(this.cam.anchor) ? this.rootOf(this.cam.anchor) : this.roots[0]);
		if (show && this.placed.has(show)) this.flyToCamera(this.fitCamera(show));
	}

	/** A layout for the branch shown alone (this time only): laid out again, and the view fits it. */
	setSoloShape(s: MapShape | null): void {
		this.soloShape = s;
		this.refreshAll();
		this.build();
		if (this.solo && this.placed.has(this.solo)) this.flyToCamera(this.fitCamera(this.solo));
	}

	/** The layouts, to pick this map's (one undo step). */
	private shapeMenu(x: number, y: number): void {
		const t = this.ctx.t;
		const menu = new Menu();
		// A branch shown alone: a layout for it alone, this time only (the map stays as it is).
		if (this.solo && this.soloMode() === "alone") {
			const node = this.canvas.nodes.get(this.solo);
			const own = this.soloShape ?? (node ? this.ctx.data.node(node).get().mapKidsShape : undefined) ?? this.shape();
			menu.addItem((i) => i.setTitle(t("infiniteMap.solo.layout")).setIsLabel?.(true));
			for (const s of MENU_SHAPES)
				menu.addItem((i) =>
					i
						.setTitle(t(`infiniteMap.shape.${s}` as never))
						.setChecked(s === own)
						.onClick(() => this.setSoloShape(s)),
				);
			menu.showAtPosition({ x, y });
			return;
		}
		const now = this.shape();
		for (const s of MENU_SHAPES)
			menu.addItem((i) =>
				i
					.setTitle(t(`infiniteMap.shape.${s}` as never))
					.setChecked(s === now)
					.onClick(() => {
						mutate(this.ctx, this.canvas, () => this.ctx.data.root(this.canvas).set({ imapShape: s === this.host.settings().shape ? undefined : s }));
						this.refreshAll();
					}),
			);
		menu.addSeparator();
		const st = this.host.settings();
		const spreads = st.split && st.splitFrom > 0;
		menu.addItem((i) => i.setTitle(t("infiniteMap.split.button")).setIcon("split").setChecked(spreads).onClick(() => this.host.updateSettings(spreads ? { split: false } : { split: true, splitFrom: st.splitFrom || INFINITE_MAP_DEFAULTS.splitFrom })));
		menu.addItem((i) => i.setTitle(t("infiniteMap.gridSizes")).setIcon("layout-grid").setChecked(this.gridMode()).onClick(() => this.host.updateSettings({ gridSizes: !this.gridMode() })));
		if (this.organic() && !this.gridMode()) {
			addSubmenu(menu, t("infiniteMap.sectors"), "scaling", (m) => {
				for (const s of IMAP_SECTORS)
					m.addItem((i) =>
						i
							.setTitle(t(s === "off" ? "infiniteMap.sectors.off" : `infiniteMap.auto.${s}`))
							.setChecked(s === this.sectors())
							.onClick(() => {
								mutate(this.ctx, this.canvas, () => this.ctx.data.root(this.canvas).set({ imapSectors: s === "medium" ? undefined : s }));
								this.refreshAll();
							}),
					);
			});
		}
		menu.showAtPosition({ x, y });
	}

	/** The same map seen another way: the map, the indented table, as text, in 3D. */
	private viewAsMenu(x: number, y: number): void {
		const t = this.ctx.t;
		const menu = new Menu();
		const add = (key: string, icon: string, on: boolean, run: () => void) => menu.addItem((i) => i.setTitle(t(key as never)).setIcon(icon).setChecked(on).onClick(run));
		const show = this.host.show;
		if (show) {
			const now: MapView = this.table ? "table" : this.walk ? "cards" : "map";
			for (const [view, icon, key] of [["map", "network", "infiniteMap.name"], ["table", "table-properties", "infiniteMap.table.name"], ["cards", "waypoints", "infiniteMap.walk.name"]] as const)
				add(key, icon, view === now, () => view !== now && show(view, this.cardInHand()));
		} else if (!this.table) add("infiniteMap.walk.name", "waypoints", !!this.walk, () => this.setWalk(this.walk ? null : undefined));
		if (superMdHost.mount) add("infiniteMap.text.button", "file-text", !!this.textView, () => void this.showAsText());
		const open3d = spaceHost.open;
		if (open3d) {
			menu.addSeparator();
			const at = this.solo ?? (this.focus && this.placed.has(this.focus) ? this.focus : null);
			const m = this.table ? "steps" : "map";
			add(`space.mode.${m}`, this.table ? "building" : "orbit", false, () => open3d(this.canvas, at, m));
		}
		menu.showAtPosition({ x, y });
	}

	private markMenu(x: number, y: number): void {
		const t = this.ctx.t;
		const menu = new Menu();
		for (const [mode, icon, key] of [["highlight", "highlighter", "textHighlight.button"], ["color", "baseline", "textHighlight.color.button"]] as const)
			menu.addItem((i) =>
				i.setTitle(t(key)).setIcon(icon).onClick(() => {
					this.marked = mode;
					this.toggleMark(mode);
				}),
			);
		menu.showAtPosition({ x, y });
	}

	private gridMode(): boolean {
		if (this.table) return false;
		return this.host.settings().gridSizes;
	}

	/** Shows only a card's branch (null: the whole map again), the branch in view. */
	setSolo(id: string | null): void {
		// A table card stands for its card.
		if (id) id = this.kidsCards.get(id) ?? id;
		const back = this.solo;
		if (id === this.solo) return;
		this.solo = id && this.canvas.nodes.has(id) ? id : null;
		this.soloShape = null;
		this.soloModeOver = null;
		this.modelDirty = true;
		this.build();
		this.stopFly();
		// The branch in view, or (back to the whole map) the whole map the branch is in.
		const target = this.solo ?? (back && this.placed.has(back) ? this.rootOf(back) : this.roots[0]);
		if (target && this.placed.has(target)) this.cam = this.fitCamera(target);
		this.renderBar();
		this.request();
	}

	/** The whole map again, in one piece (from view to view is over). */
	showAll(): void {
		this.viewsMode = false;
		this.modelDirty = true;
		if (this.solo) return this.setSolo(null);
		this.build();
		this.renderBar();
		this.request();
	}

	/** From view to view on or off, where the map is now. */
	setViewsMode(on: boolean): void {
		this.viewsMode = on;
		this.modelDirty = true;
		this.build();
		this.stopFly();
		this.renderBar();
		this.request();
	}

	/** As if alone or hide only, for the zoom now. */
	soloMode(): "alone" | "hide" {
		return this.soloModeOver ?? this.host.settings().soloMode;
	}

	/** This map's saved views. */
	views(): ImapView[] {
		return this.ctx.data.root(this.canvas).get().imapViews ?? [];
	}

	private writeViews(views: ImapView[]): void {
		mutate(this.ctx, this.canvas, () => this.ctx.data.root(this.canvas).set({ imapViews: views.length ? views : undefined }));
		this.renderBar();
	}

	/** A view's name: its own, else its card's first line. */
	viewName(v: ImapView): string {
		const node = this.canvas.nodes.get(v.card);
		return v.name?.trim() || (node ? shownText(node.text ?? "") : "") || this.ctx.t("infiniteMap.views.untitled");
	}

	/** The way the zoom is shown now (to keep in a view). */
	private lookNow(): ImapViewLook {
		const look: ImapViewLook = {};
		if (this.soloShape) look.shape = this.soloShape;
		if (this.soloModeOver) look.mode = this.soloModeOver;
		return look;
	}

	/** Saves the branch shown now as a view; one that exists gets its way now (`asNew`: one more way). */
	saveView(asNew = false): ImapView | null {
		if (!this.solo) return null;
		const views: ImapView[] = this.views().map((v) => ({ ...v, ...(v.looks ? { looks: v.looks.map((l) => ({ ...l })) } : {}) }));
		let v = viewOf(views, this.solo);
		if (!v) {
			v = { id: newViewId(views), card: this.solo, looks: [this.lookNow()], look: 0 };
			views.push(v);
		} else if (asNew) {
			v.looks = [...(v.looks ?? [{}]), this.lookNow()];
			v.look = v.looks.length - 1;
		} else {
			const looks = v.looks?.length ? v.looks : [{}];
			const at = Math.min(v.look ?? 0, looks.length - 1);
			looks[at] = { ...looks[at], ...this.lookNow(), ...(looks[at]?.name ? { name: looks[at].name } : {}) };
			if (!this.soloShape) delete looks[at]!.shape;
			v.looks = looks;
			v.look = at;
		}
		this.writeViews(views);
		new Notice(this.ctx.t("infiniteMap.views.saved", { name: this.viewName(v) }));
		return v;
	}

	/** Shows a saved view, in one of its ways (else the one used last). */
	openView(id: string, look?: number): void {
		const v = this.views().find((x) => x.id === id);
		if (!v || !this.canvas.nodes.has(v.card)) return;
		const looks = v.looks?.length ? v.looks : [{}];
		const at = Math.max(0, Math.min(look ?? v.look ?? 0, looks.length - 1));
		if (!this.viewsMode) {
			this.viewsMode = true;
			this.modelDirty = true;
		}
		if (look !== undefined && look !== v.look) this.writeViews(this.views().map((x) => (x.id === id ? { ...x, look: at } : x)));
		if (this.solo !== v.card) this.setSolo(v.card);
		const l = looks[at]!;
		this.soloShape = l.shape ?? null;
		this.soloModeOver = l.mode ?? null;
		this.refreshAll();
		// Laid out in this way now, so the view fits the branch as it will be drawn (not as it was).
		this.build();
		this.stopFly();
		// Its first card in the middle, as a tap on it shows it.
		if (this.placed.has(v.card)) this.cam = this.cardCamera(v.card);
		this.focus = v.card;
		this.cameBackTo = null;
		this.renderBar();
		this.request();
	}

	/** A camera on one card, as a tap on it shows it (100%, or fitted when it is bigger than the screen). */
	private cardCamera(id: string): Camera {
		const p = this.placed.get(id);
		if (!p) return this.cam;
		const W = Math.max(100, this.el.clientWidth);
		const H = Math.max(100, this.el.clientHeight);
		return cameraOn(id, p.w, p.h, Math.min(1, (0.92 * W) / p.w, (0.85 * H) / p.h));
	}

	/** Changes saved views (the window that manages them). */
	updateViews(change: (views: ImapView[]) => ImapView[]): void {
		this.writeViews(change(this.views().map((v) => ({ ...v, ...(v.looks ? { looks: v.looks.map((l) => ({ ...l })) } : {}) }))));
	}

	/** The saved views as an index (the map's outline order, views inside others one level in). */
	viewsIndex(): ReturnType<typeof viewIndex> {
		const { order, parent } = outlineOrder(this.tree);
		return viewIndex(this.views(), order, parent);
	}

	/** The saved views' menu: the index, then manage. */
	private viewsMenu(x: number, y: number): void {
		const t = this.ctx.t;
		const menu = new Menu();
		const idx = this.viewsIndex();
		if (this.viewsMode || (this.host.settings().viewLinks && idx.length)) {
			menu.addItem((i) => i.setTitle(t("infiniteMap.views.mode")).setIcon("waypoints").setChecked(this.viewsMode).onClick(() => this.setViewsMode(!this.viewsMode)));
			menu.addSeparator();
		}
		if (!idx.length) menu.addItem((i) => i.setTitle(t("infiniteMap.views.none")).setDisabled(true));
		for (const e of idx)
			menu.addItem((i) =>
				i
					.setTitle(`${"\u2003".repeat(e.depth)}${e.depth ? "└ " : ""}${this.viewName(e.view)}${e.missing ? ` (${t("infiniteMap.views.missing")})` : ""}`)
					.setChecked(this.solo === e.view.card)
					.setDisabled(e.missing)
					.onClick(() => this.openView(e.view.id)),
			);
		menu.addSeparator();
		const saved = this.solo ? viewOf(this.views(), this.solo) : undefined;
		if (saved && (saved.looks?.length ?? 0) > 1) menu.addItem((i) => i.setTitle(t("infiniteMap.views.looks")).setIcon("layers").onClick(() => this.looksMenu(x, y)));
		menu.addItem((i) => i.setTitle(t("infiniteMap.views.manage")).setIcon("settings-2").onClick(() => this.manageViews()));
		menu.showAtPosition({ x, y });
	}

	/** The save button: a new view at once; for a saved one, keep this way in it or add it as another way. */
	private saveMenu(x: number, y: number): void {
		if (!this.solo) return;
		if (!viewOf(this.views(), this.solo)) {
			this.saveView();
			return;
		}
		const t = this.ctx.t;
		const menu = new Menu();
		menu.addItem((i) => i.setTitle(t("infiniteMap.views.update")).setIcon("save").onClick(() => this.saveView()));
		menu.addItem((i) => i.setTitle(t("infiniteMap.views.addLook")).setIcon("copy-plus").onClick(() => this.saveView(true)));
		menu.showAtPosition({ x, y });
	}

	/** The ways a saved view can be shown (when it has more than one). */
	private looksMenu(x: number, y: number): void {
		const v = this.solo ? viewOf(this.views(), this.solo) : undefined;
		if (!v) return;
		const t = this.ctx.t;
		const menu = new Menu();
		(v.looks ?? [{}]).forEach((l, n) =>
			menu.addItem((i) =>
				i
					.setTitle(this.lookName(l, n))
					.setChecked((v.look ?? 0) === n)
					.onClick(() => this.openView(v.id, n)),
			),
		);
		menu.addSeparator();
		menu.addItem((i) => i.setTitle(t("infiniteMap.views.addLook")).setIcon("copy-plus").onClick(() => this.saveView(true)));
		menu.showAtPosition({ x, y });
	}

	/** A way's name: its own, else its layout and mode. */
	lookName(l: ImapViewLook, n: number): string {
		const t = this.ctx.t;
		if (l.name?.trim()) return l.name.trim();
		const parts = [t(`infiniteMap.shape.${l.shape ?? this.shape()}` as never)];
		if (l.mode === "hide") parts.push(t("superMd.zoom.hide"));
		return `${n + 1}. ${parts.join(", ")}`;
	}

	/** The text of a key (the window that manages the views). */
	readonly ctxT = (key: string, vars?: Record<string, string | number>): string => this.ctx.t(key as never, vars as never);

	/** The window that renames saved views, sets their ways of being shown, opens and deletes them. */
	manageViews(): void {
		new ViewsModal(this.app, this).open();
	}

	/** The signs on the cards where the view stops (a deeper saved view starts there). */
	private stopDots(): { id: string; x: number; y: number }[] {
		const out: { id: string; x: number; y: number }[] = [];
		for (const s of this.shown) if (this.viewStops.has(s.id) && s.w >= 12) out.push({ id: s.id, x: s.x + s.w + 4, y: s.y + s.h + 4 });
		return out;
	}

	/** Opens the saved view that starts at a card (from the sign where the view stops). */
	enterView(card: string): void {
		const v = viewOf(this.views(), card);
		if (v) this.openView(v.id);
	}

	/**
	 * One step along the branches from the card in hand (the tapped one, else the zoomed one, else
	 * the one in the middle): the parent, a child or a sibling, whichever lies that way on screen.
	 * Past the end of a view: into the deeper view that starts there, or out to the view (or the
	 * whole map) that holds it.
	 */
	step(dir: MapDir): void {
		const from = this.walk ?? [this.focus, this.solo, this.cam.anchor].find((x): x is string => !!x && this.placed.has(x));
		if (!from) return;
		const p = this.placed.get(from)!;
		const near = new Set<string>();
		if (p.parent && p.parent !== WORLD) {
			near.add(p.parent);
			for (const k of this.placed.get(p.parent)?.kids ?? []) if (k !== from) near.add(k);
		}
		for (const k of p.kids) near.add(k);
		const rels = relative(this.placed, from, () => true);
		const [vx, vy] = dir === "right" ? [1, 0] : dir === "left" ? [-1, 0] : dir === "down" ? [0, 1] : [0, -1];
		const cx = p.w / 2;
		const cy = p.h / 2;
		let best: { id: string; score: number } | null = null;
		for (const id of near) {
			const r = rels.get(id);
			const q = this.placed.get(id);
			if (!r || !q) continue;
			const dx = r.tx + (r.s * q.w) / 2 - cx;
			const dy = r.ty + (r.s * q.h) / 2 - cy;
			const d = Math.hypot(dx, dy);
			if (d < 1) continue;
			const cos = (dx * vx + dy * vy) / d;
			if (cos < 0.5) continue;
			const score = d * (2 - cos);
			if (!best || score < best.score) best = { id, score };
		}
		// Just back from a deeper view, on the card where it started: the arrow toward its parent goes
		// to the first card of the view (or of the map) it is in.
		const back = this.cameBackTo === from;
		this.cameBackTo = null;
		const towardParent = dir === OPPOSITE[this.items.get(from)?.dir ?? "right"];
		if (back && (!best || best.id === p.parent || towardParent)) {
			const start = this.solo && this.placed.has(this.solo) ? this.solo : this.rootOf(from);
			if (start && start !== from) {
				this.focus = start;
				this.flyTo(start);
				return;
			}
		}
		if (best && this.walk) return this.goWalk(best.id);
		if (best) {
			this.focus = best.id;
			this.flyTo(best.id, undefined, true);
			return;
		}
		// The end of a view: in, toward a deeper view, or out, toward the view that holds this one.
		if (this.viewStops.has(from)) {
			this.enterView(from);
			this.focus = from;
			return;
		}
		if (this.solo && from === this.solo) {
			const outer = this.viewsIndex().find((e) => e.view.card === this.solo)?.under;
			const holder = outer ? this.views().find((v) => v.id === outer) : undefined;
			const back = this.solo;
			if (holder) this.openView(holder.id);
			else this.setSolo(null);
			// First the card where the view started (the end of the one that holds it), zoomed.
			if (this.placed.has(back)) this.cam = this.cardCamera(back);
			this.focus = back;
			this.cameBackTo = back;
			this.request();
		}
	}

	/** The branch in hand: the zoomed one, else the tapped card's, else the whole map in view. */
	private branchInHand(): string | null {
		if (this.solo && this.placed.has(this.solo)) return this.solo;
		if (this.focus && this.placed.has(this.focus)) return this.focus;
		if (this.placed.has(this.cam.anchor)) return this.rootOf(this.cam.anchor);
		return this.roots[0] ?? null;
	}

	/** Shows the branch in hand as text on enhanced Markdown sheets; a change of words goes back to its card. */
	async showAsText(): Promise<void> {
		const mount = superMdHost.mount;
		const root = this.branchInHand();
		if (!mount || !root || this.textView) return;
		const t = this.ctx.t;
		const textOf = (id: string) => {
			const node = this.canvas.nodes.get(id);
			if (!node) return "";
			const type = nodeType(node);
			if (type === "text") return node.text ?? "";
			const file = (node as { file?: { basename?: string } }).file;
			return file?.basename ?? (node as { label?: string }).label ?? "";
		};
		const b = branchMarkdown(root, (id) => this.placed.get(id)?.kids ?? [], textOf);
		const wrap = this.el.createDiv({ cls: "opc-imap-text" });
		const head = wrap.createDiv({ cls: "opc-imap-text-bar" });
		const back = head.createEl("button", { cls: "opc-imap-text-back", text: t("infiniteMap.text.back") });
		setIcon(back.createSpan({ cls: "opc-imap-text-back-icon" }), "arrow-left");
		back.prepend(back.lastChild!);
		back.addEventListener("click", (e) => {
			e.preventDefault();
			this.closeText();
		});
		head.createSpan({ cls: "opc-imap-text-hint", text: t("infiniteMap.text.hint") });
		const body = wrap.createDiv({ cls: "opc-imap-text-body" });
		const view: { el: HTMLElement; sheets: TextSheets | null; ids: string[] } = { el: wrap, sheets: null, ids: b.ids };
		this.textView = view;
		this.renderBar();
		const write = (before: string, after: string) => {
			const edits = textEdits(view.ids, before, after);
			if (!edits) {
				new Notice(t("infiniteMap.text.onlyWords"));
				this.el.win.setTimeout(() => void view.sheets?.setText(before), 0);
				return;
			}
			if (!edits.size) return;
			mutate(this.ctx, this.canvas, () => {
				for (const [id, text] of edits) {
					const node = this.canvas.nodes.get(id);
					if (node && nodeType(node) === "text") node.setData({ ...node.getData(), text });
				}
			});
			this.boardChanged();
		};
		const path = this.canvas.view?.file?.path ?? "";
		try {
			view.sheets = await mount(body, b.text, path, write);
		} catch (error) {
			logError("[overpowered-canvas] infinite map: show as text", error);
			this.closeText();
		}
		if (this.textView !== view) view.sheets?.destroy();
	}

	/** Back to the map from the branch's text. */
	closeText(): void {
		const v = this.textView;
		if (!v) return;
		this.textView = null;
		v.sheets?.destroy();
		v.el.remove();
		this.refreshAll();
		this.el.focus({ preventScroll: true });
	}

	/** The on-screen arrows: shown while the zoom tool is on or a branch is zoomed. */
	private renderArrows(): void {
		this.renderPath();
		const want = this.soloTool || !!this.solo || !!this.walk;
		if (!want || (this.arrows && this.arrows.dataset.walk !== String(!!this.walk))) {
			this.arrows?.remove();
			this.arrows = null;
			if (!want) return;
		}
		if (this.arrows) return;
		const pad = this.el.createDiv({ cls: "opc-imap-arrows" });
		this.arrows = pad;
		pad.dataset.walk = String(!!this.walk);
		const t = this.ctx.t;
		for (const [dir, icon] of [["up", "arrow-up"], ["left", "arrow-left"], ["right", "arrow-right"], ["down", "arrow-down"]] as [MapDir, string][]) {
			const b = pad.createEl("button", { cls: `clickable-icon opc-imap-arrow is-${dir}`, attr: { "aria-label": t(`infiniteMap.step.${dir}` as never) } });
			setIcon(b, icon);
			b.addEventListener("pointerdown", (e) => e.stopPropagation());
			b.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				this.step(dir);
			});
		}
		// Between saved views (17 Dec 21:50): back out (start of this view, then the card where it
		// starts in the view above, then that view's start…) and in (the next deeper view's start).
		for (const [cls, icon, key, act] of (this.walk ? [
			// One card at a time: through the whole map in reading order, and back up.
			["is-view-out", "corner-left-up", "infiniteMap.walk.up", () => {
				const up = this.walk ? this.walkMap?.mother(this.walk) : null;
				if (up) this.goWalk(up);
			}],
			["is-prev", "skip-back", "infiniteMap.walk.prev", () => this.walkBy(-1)],
			["is-view-in", "skip-forward", "infiniteMap.walk.next", () => this.walkBy(1)],
		] : [
			["is-view-out", "arrow-up-to-line", "infiniteMap.step.viewOut", () => this.viewOut()],
			["is-view-in", "arrow-down-to-line", "infiniteMap.step.viewIn", () => this.viewIn()],
		]) as [string, string, string, () => void][]) {
			const b = pad.createEl("button", { cls: `clickable-icon opc-imap-arrow ${cls}`, attr: { "aria-label": t(key as never) } });
			setIcon(b, icon);
			b.addEventListener("pointerdown", (e) => e.stopPropagation());
			b.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				act();
			});
		}
	}

	/**
	 * Back between saved views: to this view's first card; from there to the card where this view
	 * starts, in the view that holds it (its last card there), zoomed; again to that view's first
	 * card, and so on up to the whole map.
	 */
	viewOut(): void {
		this.cameBackTo = null;
		const start = this.solo && this.placed.has(this.solo) ? this.solo : null;
		const at = this.focus && this.placed.has(this.focus) ? this.focus : null;
		if (start && at !== start) {
			this.focus = start;
			this.flyTo(start);
			return;
		}
		if (!start) {
			// The whole map: to the first card of its tree.
			const root = at ? this.rootOf(at) : this.roots[0];
			if (root && root !== at) {
				this.focus = root;
				this.flyTo(root);
			}
			return;
		}
		const outer = this.viewsIndex().find((e) => e.view.card === start)?.under;
		const holder = outer ? this.views().find((v) => v.id === outer) : undefined;
		if (holder) this.openView(holder.id);
		else this.setSolo(null);
		this.build();
		this.stopFly();
		if (this.placed.has(start)) this.cam = this.cardCamera(start);
		this.focus = start;
		this.renderBar();
		this.request();
	}

	/**
	 * In between saved views: straight to the first card of the next deeper view after the card in
	 * hand (in the outline's order; the first one when none comes after).
	 */
	viewIn(): void {
		this.cameBackTo = null;
		const { order } = outlineOrder(this.tree);
		const at = this.focus && order.has(this.focus) ? order.get(this.focus)! : -1;
		const idx = this.viewsIndex().filter((e) => !e.missing);
		const here = this.solo ? idx.find((e) => e.view.card === this.solo) : undefined;
		// The views one level in from this one (from the whole map: the top ones).
		const deeper = idx.filter((e) => (here ? e.under === here.view.id : e.depth === 0) && e.view.card !== this.solo);
		if (!deeper.length) return;
		const next = deeper.find((e) => (order.get(e.view.card) ?? -1) >= at && e.view.card !== this.focus) ?? deeper.find((e) => e.view.card === this.focus) ?? deeper[0]!;
		this.openView(next.view.id);
	}

	/** The zoom tool on or off (off also shows the whole map again). */
	setSoloTool(on: boolean): void {
		this.soloTool = on;
		this.el.toggleClass("is-zooming", on);
		if (!on) this.showAll();
		this.renderBar();
	}

	/** How the map tells families apart. */
	mapLook(): MapLook {
		return this.host.settings().look;
	}

	setLook(patch: Partial<MapLook>): void {
		this.host.updateSettings({ look: { ...this.mapLook(), ...patch } });
	}

	/** Each generation's size (index 0: the first under the start), one undo step. */
	setLevels(levels: number[] | undefined): void {
		const plain = !levels || levels.every((v) => v >= 0.999);
		mutate(this.ctx, this.canvas, () => this.ctx.data.root(this.canvas).set({ imapLevels: plain ? undefined : levels.map((v) => Math.min(1, clampScale(v))), imapRatio: undefined }));
		this.refreshAll();
	}

	/** Colors and dashes by family: none in the table, which has its own. */
	private familyLooks(): Looks | null {
		if (this.table) return null;
		return (this.looks ??= mapLooks(this.mapLook(), {
			roots: this.tree.roots,
			kids: (id) => this.tree.kids(id),
			tag: (id) => firstTag(this.canvas.nodes.get(id)?.text ?? ""),
		}));
	}

	/** The color a card shows here: the one of its family (or branch…), else its own. */
	private shownColor(id: string): string | null {
		const own = this.cardColor(id);
		const o = this.mapLook();
		if (this.table || o.paint === "none" || (o.keep && own)) return own;
		return this.familyLooks()?.card(id).color ?? own;
	}

	/** The indented table's options. */
	tableOptions(): TableOptions {
		return this.host.settings().table;
	}

	/** The options as this table is drawn: its lines thicker than the thickest border of its cards. */
	private drawnTable(ids: Iterable<string> = this.items.keys()): TableOptions {
		let border = 0;
		for (const id of ids) border = Math.max(border, this.borderOf(id));
		return withBorders(this.tableOptions(), border);
	}

	/** How thick a card's border is (px at its 100%). */
	private borderOf(id: string): number {
		const n = this.canvas.nodes.get(id);
		return (n && this.ctx.data.node(n).get().borderWidth) ?? 2;
	}

	/** A table of rows: the mothers whose children are shown as a grid for now (not kept: the next opening starts in rows). */
	private asGrids = new Set<string>();

	/** Whether the children of `mother` stand in a grid (all of them do, or only hers for now). */
	private familyGrid(mother: string): boolean {
		return this.tableOptions().kids !== "rows" || this.asGrids.has(mother);
	}

	/** Only this mother's children as a grid, or back in rows. She stays where she is on screen. */
	toggleFamily(mother: string): void {
		const rel = this.rels.get(mother);
		this.stopFly();
		if (rel) this.cam = rebase(this.cam, mother, rel);
		if (!this.asGrids.delete(mother)) this.asGrids.add(mother);
		this.build();
		this.request();
	}

	setTable(patch: Partial<TableOptions>): void {
		if (patch.kids) this.asGrids.clear();
		this.host.updateSettings({ table: { ...this.tableOptions(), ...patch } });
		if (patch.flow || patch.kids || patch.size || patch.align !== undefined || patch.compact !== undefined) {
			// Another table altogether: the card in hand (or the whole tree) comes back in view.
			this.build();
			const at = this.focus && this.placed.has(this.focus) ? this.focus : null;
			const root = this.placed.has(this.cam.anchor) ? this.rootOf(this.cam.anchor) : this.roots[0];
			this.stopFly();
			if (at) this.flyTo(at);
			else if (root) this.flyToCamera(this.fitCamera(root), false);
		}
	}

	private build(): void {
		this.modelDirty = false;
		const { nodes, edges, order } = mapModel(this.ctx, this.canvas);
		const rtl = canvasDirection(this.canvas) === "rtl";
		const parentOf = new Map<string, string>();
		for (const e of edges) if (e.from !== e.to && !parentOf.has(e.to) && nodes.has(e.from)) parentOf.set(e.to, e.from);
		const settings = this.host.settings();
		const grid = settings.gridSizes;
		const mapRoot = this.ctx.data.root(this.canvas).get();
		this.depths.clear();
		const depthOf = (id: string): number => {
			const known = this.depths.get(id);
			if (known !== undefined) return known;
			this.depths.set(id, 0);
			const p = parentOf.get(id);
			const d = p === undefined ? 0 : depthOf(p) + 1;
			this.depths.set(id, d);
			return d;
		};
		// The grid's named groups: their cards and contents are one level (the same size).
		const named = new Set<string>();
		if (grid) for (const arr of Object.values(this.ctx.data.root(this.canvas).get().tocLayouts ?? {})) for (const card of namedGroups(arr).keys()) named.add(card);
		// Collapsed branches (the board's own "collapsed", shared with it): their cards stay out.
		const kidsOf = new Map<string, string[]>();
		for (const id of nodes.keys()) kidsOf.set(id, orderedChildren(nodes, edges, id, rtl, order).map((k) => k.id));
		const hidden = new Set<string>();
		const folded = new Map<string, { count: number; dir: MapDir }>();
		const parents = new Set<string>();
		for (const [id, kids] of kidsOf) {
			if (!kids.length) continue;
			parents.add(id);
			const node = this.canvas.nodes.get(id);
			if (this.walk || !node || nodeType(node) === "group" || !this.ctx.data.node(node).get().collapsed) continue;
			const under = new Set<string>();
			const stack = [...kids];
			while (stack.length) {
				const k = stack.pop()!;
				if (k === id || under.has(k)) continue;
				under.add(k);
				stack.push(...(kidsOf.get(k) ?? []));
			}
			for (const k of under) hidden.add(k);
			const first = this.canvas.nodes.get(kids[0]!);
			folded.set(id, { count: under.size, dir: (first ? this.ctx.data.node(first).get().mapDir : undefined) ?? "right" });
		}
		const items = new Map<string, MapItem>();
		for (const [id, n] of nodes) {
			if (hidden.has(id)) continue;
			const node = this.canvas.nodes.get(id);
			const extra = node ? this.ctx.data.node(node).get() : {};
			const group = node ? nodeType(node) === "group" : false;
			const parent = parentOf.get(id);
			let f = clampScale(extra.mapScale ?? levelRatio(mapRoot.imapLevels, mapRoot.imapRatio, depthOf(id)));
			if (grid) f = parent === undefined ? 1 : named.has(parent) ? 1 : settings.gridRatio / 100;
			items.set(id, {
				id,
				w: group ? GROUP_BOX.w : Math.max(20, n.width),
				h: group ? GROUP_BOX.h : Math.max(20, n.height),
				f,
				dir: extra.mapDir ?? "right",
				kids: folded.has(id) || hidden.has(id) ? [] : (kidsOf.get(id) ?? []),
				...(extra.mapScale !== undefined || grid ? { sized: true } : {}),
				...(extra.mapHang ? { hang: extra.mapHang } : {}),
			});
		}
		// A branch without a direction of its own grows as its parent's.
		const roots = [...items.keys()].filter((id) => !parentOf.has(id));
		roots.sort((a, b) => (nodes.get(a)!.y - nodes.get(b)!.y) || (nodes.get(a)!.x - nodes.get(b)!.x));
		// Each branch's direction: its own (moved by hand), else as the map's layout says (one way,
		// both sides, above and below, compact), spreading cards with many children in groups.
		const shape = this.shape();
		const ownDir = (id: string) => {
			const node = this.canvas.nodes.get(id);
			return node ? this.ctx.data.node(node).get().mapDir : undefined;
		};
		const placedRoots = new Set<string>();
		const reach = (id: string) => {
			if (placedRoots.has(id)) return;
			placedRoots.add(id);
			for (const k of items.get(id)?.kids ?? []) reach(k);
		};
		for (const r of roots) reach(r);
		// Cards in a cycle with no root: one of them starts a tree.
		for (const id of items.keys())
			if (!placedRoots.has(id)) {
				roots.push(id);
				reach(id);
			}
		const kidsShape = (id: string) => {
			if (id === this.solo && this.soloShape && this.soloMode() === "alone") return this.soloShape;
			const node = this.canvas.nodes.get(id);
			return node ? this.ctx.data.node(node).get().mapKidsShape : undefined;
		};
		const allRoots = [...roots];
		this.tree = { roots: allRoots, kids: (id) => kidsOf.get(id) ?? [] };
		// Zoom on a branch: only that card and what grows from it. As if alone, the card is the
		// map's root and its branch is laid out by the map's rules again; hide only keeps the
		// directions it has in the whole map.
		const solo = this.solo && items.has(this.solo) ? this.solo : null;
		if (this.solo && !solo) this.solo = null;
		// Stop at the next saved view: a card that starts a deeper view ends this one (shown, with a sign that opens its view).
		const viewCards = new Set(this.views().map((v) => v.card));
		const stops = new Set<string>();
		// A deeper view is not part of the one above it (17 Dec 22:25): its first card is the last one
		// there, as it always looks, with a link sign beside it. Only while going from view to view
		// (28 Dec): else the map is whole. `root` null: the whole map, cut at its top views.
		const cut = this.viewsMode && settings.viewLinks;
		const keepOnly = (root: string | null) => {
			const keep = new Set<string>();
			const tops = new Set(root ? [root] : roots);
			const stack = [...tops];
			while (stack.length) {
				const k = stack.pop()!;
				if (keep.has(k)) continue;
				keep.add(k);
				const it = items.get(k);
				if (!tops.has(k) && cut && viewCards.has(k) && it) {
					if (it.kids.length) stops.add(k);
					it.kids = [];
					continue;
				}
				stack.push(...(it?.kids ?? []));
			}
			for (const id of [...items.keys()]) if (!keep.has(id)) items.delete(id);
			if (root) roots.splice(0, roots.length, root);
		};
		const alone = this.soloMode() === "alone";
		if (solo && alone) {
			keepOnly(solo);
			items.get(solo)!.f = 1;
		} else if (!solo && viewCards.size && cut) keepOnly(null);
		// Cards that show their children inside them (a table, a grid): every 3 children one branch.
		const kidsShow = (id: string) => {
			const node = this.canvas.nodes.get(id);
			return node ? this.ctx.data.node(node).get().mapKidsShow : undefined;
		};
		// Such a card gets a child of its own that is the table (or grid), not a card of the board:
		// the real children branch out of it, every 3 one branch (one column). Only shown so: the
		// children stay the card's children in the file and the outline.
		const kidsViews = new Map<string, KidsView>();
		const kidsCards = new Map<string, string>();
		this.cellFonts.clear();
		this.cardBorders.clear();
		for (const [id, it] of [...items]) {
			const show = this.table || this.walk ? undefined : kidsShow(id);
			const real = it.kids.filter((k) => items.has(k));
			if (!show || !real.length) continue;
			const vid = kidsCardId(id);
			// The table is as big as the biggest of them; a smaller one keeps its own size under it.
			const f = Math.max(...real.map((k) => clampScale(items.get(k)!.f)));
			const kv = this.kidsGeometry(show, real, items);
			kv.w = kv.tw + 2 * KIDS_BORDER;
			kv.h = kv.th + 2 * KIDS_BORDER;
			kidsViews.set(vid, kv);
			kidsCards.set(vid, id);
			for (const k of real) items.get(k)!.f = clampScale(items.get(k)!.f) / f;
			items.set(vid, { id: vid, w: kv.w, h: kv.h, f, dir: it.dir, kids: real });
			it.kids = [vid];
		}
		this.kidsCards = kidsCards;
		if (this.table) for (const it of items.values()) it.dir = this.tableOptions().flow;
		else shapeDirs(items, roots, ownDir, { shape: solo && alone ? (kidsShape(solo) ?? shape) : shape, splitFrom: settings.split ? settings.splitFrom : 0, splitPer: settings.splitPer, cache: this.shapeCache, mixCache: this.mixCache, kidsShape, kidsRuns: (id) => kidsCards.has(id) });
		// The arrow on each column: the way its branch goes.
		for (const kv of kidsViews.values()) for (const col of kv.cols) col.dir = items.get(col.ids[0]!)?.dir ?? col.dir;
		if (solo && !alone) keepOnly(solo);
		this.viewStops = stops;
		// A folded branch opens toward where its children grew (their own direction, else the card's).
		for (const [id, f] of folded) {
			const first = kidsOf.get(id)?.[0];
			const own = first ? this.canvas.nodes.get(first) : undefined;
			f.dir = (own ? this.ctx.data.node(own).get().mapDir : undefined) ?? (first ? items.get(first)?.dir : undefined) ?? (parentOf.has(id) ? (items.get(id)?.dir ?? shapeBase(shape)) : shapeBase(shape));
		}
		this.items = items;
		this.roots = roots;
		this.looks = null;
		this.areas.clear();
		this.folded = folded;
		this.parents = parents;
		const before = this.placed;
		// Cards that also show their children inside (a table or a grid, one column per branch):
		// as big as the card and that, the children still branching out of it.
		// A card whose inner table or grid changed is drawn again.
		const sigOf = (kv: KidsView | undefined, id: string) => (kv ? `${kv.show}|${kv.w}|${kv.h}|${kv.fs}|${kv.cols.map((c) => `${c.dir}:${c.w}:${c.ids.map((k) => `${k}=${this.canvas.nodes.get(k)?.text ?? ""}`).join(",")}`).join(";")}` : `-${id}`);
		for (const id of new Set([...kidsViews.keys(), ...this.kidsViews.keys()])) {
			const sig = sigOf(kidsViews.get(id), id);
			if (this.kidsSigs.get(id) === sig) continue;
			this.kidsSigs.set(id, sig);
			const c = this.cards.get(id);
			if (c) c.dirty = true;
		}
		this.kidsViews = kidsViews;
		if (this.table) {
			const o = this.drawnTable(items.keys());
			const laid = layoutTable(items, roots, o, tableSplit(this.ctx, this.canvas, (id) => kidsOf.get(id) ?? [], (id) => this.familyGrid(id)), this.asGrids);
			this.placed = laid.placed;
			this.cells = laid.cells;
			this.frames = laid.frames;
		} else {
			this.placed = layoutTree(items, roots, this.sectors());
			// The organic layout picks the ways itself.
			for (const [id, p] of this.placed) if (p.smooth) items.get(id)!.dir = p.dir;
			if (this.walk) {
				// The card in hand is gone: its mother, if she is still there.
				const last = this.walkMap;
				let at: string | null = this.walk;
				while (at && !items.has(at)) at = last?.mother(at) ?? null;
				this.walk = at ?? roots[0] ?? null;
				this.full = this.placed;
				this.fullRels = null;
				this.walkMap = {
					size: (id) => items.get(id),
					mother: (id) => parentOf.get(id) ?? null,
					kids: (id) => kidsOf.get(id) ?? [],
					place: (id, of) => this.wholeRels(of).get(id) ?? null,
					byHand: (id) => {
						const n = this.canvas.nodes.get(id);
						const at = n && this.ctx.data.node(n).get().mapNear;
						const p = at && at.of === parentOf.get(id) ? at[this.walkOptions().places] : undefined;
						return p ?? null;
					},
				};
				this.layoutWalk();
			}
		}
		// The card the view is held on left the map (an empty new card dropped, an undo, a card
		// moved away in another pane): the view stays where it is, held on a card still there.
		// Before 0.50.1 it jumped back to the start of the map.
		if (this.cam.anchor && !this.placed.has(this.cam.anchor) && before.has(this.cam.anchor)) {
			const kept = this.keepView(before);
			if (kept) {
				this.stopFly();
				this.cam = kept;
			}
		}
		// Cards no longer on the map leave it.
		for (const [id, c] of this.cards) if (!this.placed.has(cardOfKey(id))) this.dropCard(id, c);
		if (!this.placed.has(this.cam.anchor)) this.cam = this.startCamera();
	}

	// ---------- one card at a time ----------

	walkOptions(): WalkOptions {
		return this.host.settings().walk;
	}

	setWalkOptions(patch: Partial<WalkOptions>): void {
		if (this.walk) this.startGlide();
		this.host.updateSettings({ walk: { ...this.walkOptions(), ...patch } });
		if (!this.walk) return;
		this.build();
		this.cam = this.walkCamera();
		this.request();
	}

	/** The cards of the whole map in the units of one of them. */
	private wholeRels(of: string): ReadonlyMap<string, Rel> {
		if (this.fullRels?.of !== of) this.fullRels = { of, rels: this.full.has(of) ? relative(this.full, of, () => true) : new Map() };
		return this.fullRels.rels;
	}

	/** Only the card in hand, its mother and its children are on the map. */
	private layoutWalk(): void {
		if (!this.walk || !this.walkMap) return;
		this.placed = walkLayout(this.walkMap, this.walk, this.walkOptions());
		this.areas.clear();
	}

	/** Every card shown, in view. */
	private walkCamera(): Camera {
		const root = this.walk && this.placed.has(this.walk) ? this.rootOf(this.walk) : this.roots[0]!;
		const cam = this.fitCamera(root);
		// The card in hand no bigger than its own 100%.
		const k = cam.z * (this.walk && this.walk !== root ? (this.placed.get(this.walk)?.f ?? 1) : 1);
		return k > 1 ? { ...cam, z: cam.z / k } : cam;
	}

	private startGlide(): void {
		this.stopFly();
		this.glide = { t0: performance.now(), from: new Map(this.shown.map((s) => [s.id, s.sr])) };
	}

	/** One card at a time on (undefined: from the card in hand) or off (null: the whole map again). */
	setWalk(id: string | null | undefined): void {
		if (this.table || (id === null && !this.walk)) return;
		if (id === null) {
			const last = this.walk!;
			this.walk = null;
			this.walkMap = null;
			this.walkMoving = false;
			this.glide = null;
			this.full = new Map();
			this.fullRels = null;
			if (this.panelOf === "walk" && this.tablePanel) this.togglePanel("walk");
			this.stopFly();
			this.build();
			if (this.placed.has(last)) this.cam = this.cardCamera(last);
			this.focus = last;
		} else {
			if (this.soloTool) this.setSoloTool(false);
			else if (this.solo || this.viewsMode) this.showAll();
			if (this.picking) this.togglePicking();
			const start = [id, this.focus, this.cam.anchor, this.roots[0]].map((x) => (x ? (this.kidsCards.get(x) ?? x) : x)).find((x) => !!x && this.canvas.nodes.has(x));
			if (!start) return;
			this.remember();
			this.startGlide();
			this.walk = start;
			this.build();
			this.cam = this.walkCamera();
			this.focus = this.walk;
		}
		this.renderBar();
		this.drawOverlay();
		this.request();
	}

	/** Back to the whole map, on the card in hand. */
	leaveWalk(): void {
		if (this.host.cards && this.host.show) this.host.show("map", this.walk);
		else this.setWalk(null);
	}

	/** The card this view is about: another view of the canvas opens on it. */
	cardInHand(): string | null {
		return this.walk ?? [this.focus, this.solo, this.cam.anchor].find((x) => !!x && this.placed.has(x)) ?? null;
	}

	/** Opens on this card (coming from another view of the canvas). */
	startAt(id: string | null): void {
		if (this.host.cards) return this.setWalk(id ?? undefined);
		if (!id || !this.placed.has(id)) return;
		this.focus = id;
		this.cam = this.cardCamera(id);
		this.renderBar();
		this.request();
	}

	/** The card in hand now (tests, tutorial). */
	walkCard(): string | null {
		return this.walk;
	}

	/** To another card: it takes the middle, its mother and children come near. */
	goWalk(id: string, keep = true): void {
		if (!this.walk || !this.walkMap?.size(id)) return;
		if (this.modelDirty) this.build();
		if (keep) this.remember();
		this.startGlide();
		this.walk = id;
		this.focus = id;
		this.layoutWalk();
		this.cam = this.walkCamera();
		if (this.table === false) this.renderBar();
		this.drawPanel();
		this.request();
	}

	/** The next or the previous card, in reading order (a presentation of the map). */
	walkBy(by: 1 | -1): void {
		if (!this.walk || !this.walkMap) return;
		const to = nextCard(this.walkMap, this.tree.roots, this.walk, by);
		if (to) this.goWalk(to);
	}

	/** Zooming into a card goes to it, zooming out of what is shown goes back to the mother. */
	private walkZoom(factor: number): boolean {
		if (!this.walk || !this.walkOptions().zoom || Math.abs(factor - 1) < 1e-4) return false;
		const now = performance.now();
		if (now < this.zoomDone) {
			// Still the same turn of the wheel.
			if (this.pointers.size < 2) this.zoomDone = now + 250;
			return true;
		}
		const fit = this.walkCamera();
		const rel = this.rels.get(this.walk);
		if (!rel) return false;
		const z = this.cam.z * rel.s;
		const fitZ = fit.z * (this.placed.get(this.walk)!.parent === WORLD ? 1 : this.placed.get(this.walk)!.f);
		let to: string | null = null;
		if (factor < 1 && z < fitZ * 0.6) to = this.walkMap?.mother(this.walk) ?? null;
		else if (factor > 1 && z > fitZ * 1.4) {
			const scr = this.screen();
			const on = this.shown.find((s) => s.id !== this.walk && s.x < scr.mx + scr.W * 0.2 && s.x + s.w > scr.mx - scr.W * 0.2 && s.y < scr.my + scr.H * 0.2 && s.y + s.h > scr.my - scr.H * 0.2 && Math.max(s.w / scr.W, s.h / scr.H) > 0.5);
			to = on?.id ?? null;
		}
		if (!to) return false;
		// Fingers: until they leave the screen.
		this.zoomDone = this.pointers.size >= 2 ? Infinity : now + 250;
		this.goWalk(to);
		return true;
	}

	/** The faded card of the whole map under a point. */
	private restAt(x: number, y: number): string | null {
		const o = this.walkOptions();
		const at = this.walk ? this.rels.get(this.walk) : undefined;
		if (!at || o.places !== "map" || !o.rest) return null;
		const q = onScreen(this.cam, this.screen(), at);
		let best: { id: string; size: number } | null = null;
		for (const [id, rel] of this.wholeRels(this.walk!)) {
			if (this.placed.has(id)) continue;
			const p = this.full.get(id)!;
			const k = q.k * rel.s;
			const left = q.ox + q.k * rel.tx;
			const top = q.oy + q.k * rel.ty;
			if (x >= left - 4 && y >= top - 4 && x <= left + p.w * k + 4 && y <= top + p.h * k + 4 && (!best || k * p.w < best.size)) best = { id, size: k * p.w };
		}
		return best?.id ?? null;
	}

	/** The rest of the map, faded, where it is round the card in hand. */
	private drawRest(g: CanvasRenderingContext2D, scr: Screen & { W: number; H: number }, line: string, mark: string): void {
		const o = this.walkOptions();
		const at = this.walk ? this.rels.get(this.walk) : undefined;
		if (!at || o.places !== "map" || !o.rest) return;
		const q = onScreen(this.cam, scr, at);
		const style = getComputedStyle(this.el);
		const font = style.getPropertyValue("--font-interface").trim() || "sans-serif";
		const ink = style.getPropertyValue("--text-normal").trim() || "#222";
		const rels = this.wholeRels(this.walk!);
		const near = (x: number, y: number, w: number, h: number) => x + w > 0 && y + h > 0 && x < scr.W && y < scr.H;
		g.save();
		g.globalAlpha = (o.rest / 100) * (this.glide ? Math.min(1, (performance.now() - this.glide.t0) / FLY_MS) : 1);
		for (const [id, rel] of rels) {
			const p = this.full.get(id)!;
			const mother = p.parent === WORLD ? undefined : rels.get(p.parent);
			if (mother && p.path && !this.placed.has(id)) {
				const k = q.k * mother.s;
				const pts = p.path.map(([x, y]) => [q.ox + q.k * mother.tx + k * x, q.oy + q.k * mother.ty + k * y] as const);
				const xs = pts.map((c) => c[0]);
				const ys = pts.map((c) => c[1]);
				const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
				if (near(x0, y0, Math.max(...xs) - x0, Math.max(...ys) - y0)) {
					g.strokeStyle = this.shownColor(id) ?? line;
					g.lineWidth = Math.max(0.5, Math.min(4, 3 * k * p.f));
					g.beginPath();
					pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
					g.stroke();
				}
			}
			if (this.placed.has(id)) continue;
			const k = q.k * rel.s;
			const [x, y, w, h] = [q.ox + q.k * rel.tx, q.oy + q.k * rel.ty, k * p.w, k * p.h];
			if (Math.max(w, h) < 1.5 || !near(x, y, w, h)) continue;
			g.fillStyle = this.shownColor(id) ?? mark;
			roundRect(g, x, y, Math.max(1, w), Math.max(1, h), Math.min(8, w / 6, h / 6));
			g.fill();
			// Its first line, where it can be read.
			const fs = Math.min(16 * k, 40);
			if (fs < 7) continue;
			g.save();
			g.beginPath();
			g.rect(x, y, w, h);
			g.clip();
			g.fillStyle = ink;
			g.font = `${fs}px ${font}`;
			g.textBaseline = "middle";
			g.textAlign = "center";
			g.fillText(this.cardTitle(id).slice(0, 80), x + w / 2, y + h / 2);
			g.restore();
		}
		g.restore();
	}

	/** On the way from one card to another: each card from where it was (a new one from its mother) to its place. */
	private glideCards(shown: Shown[], scr: Screen): boolean {
		const go = this.glide;
		if (!go) return false;
		const t = (performance.now() - go.t0) / FLY_MS;
		if (t >= 1 || !this.walk) {
			this.glide = null;
			return false;
		}
		const e = ease(Math.max(0, t));
		for (const s of shown) {
			const p = this.placed.get(s.id)!;
			let a = go.from.get(s.id);
			if (!a) {
				let up = p.parent;
				while (up !== WORLD && !go.from.has(up)) up = this.placed.get(up)?.parent ?? WORLD;
				const m = go.from.get(up) ?? go.from.get(this.walk);
				const mp = this.placed.get(up) ?? this.placed.get(this.walk);
				const k = s.sr.k * 0.3;
				a = m && mp ? { k, ox: m.ox + (m.k * mp.w) / 2 - (k * p.w) / 2, oy: m.oy + (m.k * mp.h) / 2 - (k * p.h) / 2 } : { k, ox: scr.mx - (k * p.w) / 2, oy: scr.my - (k * p.h) / 2 };
			}
			s.sr = { k: a.k + (s.sr.k - a.k) * e, ox: a.ox + (s.sr.ox - a.ox) * e, oy: a.oy + (s.sr.oy - a.oy) * e };
			s.x = s.sr.ox;
			s.y = s.sr.oy;
			s.w = s.sr.k * p.w;
			s.h = s.sr.k * p.h;
		}
		return true;
	}

	/** A card dragged to its own place round the card in hand (its middle from the mother's, her units). */
	private placeCard(id: string, at: readonly [number, number] | null): void {
		const node = this.canvas.nodes.get(id);
		const mother = this.walkMap?.mother(id);
		if (!node || !mother) return;
		const places = this.walkOptions().places;
		const old = this.ctx.data.node(node).get().mapNear;
		const next = { ...(old?.of === mother ? old : {}), of: mother };
		if (at) next[places] = [Math.round(at[0] * 10) / 10, Math.round(at[1] * 10) / 10];
		else delete next[places];
		this.ctx.data.node(node).set({ mapNear: next.map || next.near ? next : undefined });
	}

	/** The children of the card in hand put by hand go back to the places the map gives them. */
	private walkPutBack(): void {
		const put = this.walkByHand();
		this.startGlide();
		mutate(this.ctx, this.canvas, () => put.forEach((k) => this.placeCard(k, null)));
		this.boardChanged();
		this.build();
		this.drawPanel();
	}

	private walkByHand(): string[] {
		return this.walk && this.walkMap ? this.walkMap.kids(this.walk).filter((k) => this.walkMap!.byHand(k)) : [];
	}

	/** Every ancestor of the card in hand, by name: a tap goes there. */
	private renderPath(): void {
		this.pathEl?.remove();
		this.pathEl = null;
		if (!this.walk || !this.walkMap) return;
		const ids: string[] = [];
		for (let id: string | null = this.walk; id && !ids.includes(id); id = this.walkMap.mother(id)) ids.unshift(id);
		const el = (this.pathEl = this.el.createDiv({ cls: "opc-imap-path" }));
		ids.forEach((id, i) => {
			if (i) el.createSpan({ cls: "opc-imap-path-sep", text: "›" });
			const b = el.createEl("button", { cls: "opc-imap-path-step", text: this.cardTitle(id) || "…", attr: { "data-card": id } });
			b.toggleClass("is-active", id === this.walk);
			b.addEventListener("pointerdown", (e) => e.stopPropagation());
			b.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				if (id !== this.walk) this.goWalk(id);
			});
		});
		el.scrollLeft = el.scrollWidth;
	}

	/**
	 * The view now, held on a card of the new layout: the nearest card above the one it was held
	 * on, else the card still on the map nearest the middle of the screen. `before` is the layout
	 * the camera was set in.
	 */
	private keepView(before: ReadonlyMap<string, Placed>): Camera | null {
		const rels = relative(before, this.cam.anchor, () => true);
		for (let id = before.get(this.cam.anchor)?.parent; id && id !== WORLD; id = before.get(id)?.parent) {
			const rel = rels.get(id);
			if (rel && this.placed.has(id)) return rebase(this.cam, id, rel);
		}
		let best: { id: string; rel: Rel; d: number } | null = null;
		for (const [id, rel] of rels) {
			if (!this.placed.has(id)) continue;
			const p = before.get(id);
			if (!p) continue;
			const d = Math.hypot(rel.tx + (rel.s * p.w) / 2 - this.cam.cx, rel.ty + (rel.s * p.h) / 2 - this.cam.cy) / Math.max(1e-9, rel.s);
			if (!best || d < best.d) best = { id, rel, d };
		}
		return best ? rebase(this.cam, best.id, best.rel) : null;
	}

	/** Where the view starts: the card selected on the board, else the first root, at 100%. */
	private startCamera(): Camera {
		const picked = [...this.canvas.selection].find((n) => this.placed.has(n.id));
		const id = picked?.id ?? this.roots[0] ?? "";
		const p = this.placed.get(id);
		if (!p) return { anchor: "", cx: 0, cy: 0, z: 1 };
		return cameraOn(id, p.w, p.h, 1);
	}

	private start(): void {
		const picked = [...this.canvas.selection].find((n) => this.placed.has(n.id));
		if (picked) {
			// The selected card at its size, in the middle.
			const p = this.placed.get(picked.id)!;
			this.cam = cameraOn(picked.id, p.w, p.h, 1);
		} else if (this.roots[0]) {
			// The whole first map in view.
			this.cam = this.fitCamera(this.roots[0]);
		}
		this.request();
	}

	/** A camera showing card `id`'s whole branch. */
	private fitCamera(id: string): Camera {
		const p = this.placed.get(id);
		if (!p) return this.cam;
		const W = Math.max(100, this.el.clientWidth);
		// A table that goes down is tall: it ends over the bar, not behind it.
		const under = this.table && this.tableOptions().flow === "down" ? this.underBar() : 0;
		const H = Math.max(100, this.el.clientHeight - under);
		const bw = p.sub.maxX - p.sub.minX;
		const bh = p.sub.maxY - p.sub.minY;
		const z = Math.min(2, 0.9 * Math.min(W / Math.max(1, bw), H / Math.max(1, bh)));
		return { anchor: id, cx: (p.sub.minX + p.sub.maxX) / 2, cy: (p.sub.minY + p.sub.maxY) / 2 + under / 2 / z, z };
	}

	/** How much of the bottom of the view its bar takes (0: it is elsewhere, or folded to a corner). */
	private underBar(): number {
		const at = this.el.getBoundingClientRect();
		const bar = this.bar.getBoundingClientRect();
		if (!bar.height || bar.top < at.top + at.height / 2 || bar.width < at.width / 4) return 0;
		return Math.min(at.height / 3, Math.max(0, at.bottom - bar.top));
	}

	// ---------- drawing ----------

	private request(): void {
		if (this.frame || this.destroyed) return;
		this.frame = this.el.win.requestAnimationFrame(() => {
			this.frame = 0;
			try {
				this.render();
			} catch (e) {
				logError("[overpowered-canvas] infinite map: render", e);
			}
		});
	}

	private screen(): Screen & { W: number; H: number } {
		const W = this.el.clientWidth;
		const H = this.el.clientHeight;
		return { W, H, mx: W / 2, my: H / 2 };
	}

	private render(): void {
		if (this.modelDirty) this.build();
		if (!this.placed.has(this.cam.anchor)) return;
		const scr = this.screen();
		if (!scr.W || !scr.H) return;
		const margin = 80;
		const minCard = this.host.settings().minCard;
		const visible = (x: number, y: number, w: number, h: number) => x + w > -margin && y + h > -margin && x < scr.W + margin && y < scr.H + margin;
		const shown: Shown[] = [];
		this.rels = relative(
			this.placed,
			this.cam.anchor,
			(id, rel) => {
				const p = this.placed.get(id)!;
				const sr = onScreen(this.cam, scr, rel);
				const x = sr.ox + sr.k * p.sub.minX;
				const y = sr.oy + sr.k * p.sub.minY;
				const w = sr.k * (p.sub.maxX - p.sub.minX);
				const h = sr.k * (p.sub.maxY - p.sub.minY);
				// A branch off screen, or less than a pixel: none of it is drawn.
				return visible(x, y, w, h) && Math.max(w, h) >= 1;
			},
			(id, rel) => {
				const p = this.placed.get(id)!;
				const sr = onScreen(this.cam, scr, rel);
				const w = sr.k * p.w;
				const h = sr.k * p.h;
				if (Math.max(w, h) < 0.8 || !visible(sr.ox, sr.oy, w, h)) return;
				shown.push({ id, rel, sr, x: sr.ox, y: sr.oy, w, h, dom: w >= minCard });
			},
		);
		// The biggest cards are DOM cards; past the cap the smallest become marks.
		const doms = shown.filter((s) => s.dom).sort((a, b) => b.w - a.w);
		for (const s of doms.slice(MAX_DOM)) s.dom = false;
		const gliding = this.glideCards(shown, scr);
		if (gliding) this.request();
		this.shown = shown;
		this.again = this.table ? this.shownAgain(scr, visible, minCard, MAX_DOM - Math.min(MAX_DOM, doms.length)) : [];
		this.drawMarks(scr, shown);
		this.placeCards(this.again.length ? [...shown, ...this.again] : shown);
		this.drawOverlay();
		if (!gliding) this.rebaseCamera(scr);
		for (const w of this.settleWaiters.splice(0)) w();
	}

	/** The table's cards shown a second time, in the list at the end of their mother's children's cell. */
	private shownAgain(scr: Screen, visible: (x: number, y: number, w: number, h: number) => boolean, minCard: number, room: number): Shown[] {
		const out: Shown[] = [];
		for (const [mother, rel] of this.rels) {
			const strip = this.frames.get(mother)?.strip;
			if (!strip) continue;
			const m = onScreen(this.cam, scr, rel);
			for (const { id, at } of strip.slots) {
				const p = this.placed.get(id)!;
				const sr = { k: m.k * at.f, ox: m.ox + m.k * at.x, oy: m.oy + m.k * at.y };
				const w = sr.k * p.w;
				const h = sr.k * p.h;
				if (Math.max(w, h) < 0.8 || !visible(sr.ox, sr.oy, w, h)) continue;
				out.push({ id, key: againId(id), rel, sr, x: sr.ox, y: sr.oy, w, h, dom: w >= minCard });
			}
		}
		for (const s of out.filter((v) => v.dom).sort((a, b) => b.w - a.w).slice(room)) s.dom = false;
		return out;
	}

	/** Edges, and the cards too small to read (colored marks), on one canvas. */
	private drawMarks(scr: Screen & { W: number; H: number }, shown: Shown[]): void {
		const dpr = Math.min(2, this.el.win.devicePixelRatio || 1);
		const cv = this.marks;
		if (cv.width !== Math.round(scr.W * dpr) || cv.height !== Math.round(scr.H * dpr)) {
			cv.width = Math.round(scr.W * dpr);
			cv.height = Math.round(scr.H * dpr);
			cv.style.width = `${scr.W}px`;
			cv.style.height = `${scr.H}px`;
		}
		const g = cv.getContext("2d");
		if (!g) return;
		g.setTransform(dpr, 0, 0, dpr, 0, 0);
		g.clearRect(0, 0, scr.W, scr.H);
		const style = getComputedStyle(this.el);
		const line = style.getPropertyValue("--opc-imap-edge").trim() || "#999";
		const mark = style.getPropertyValue("--opc-imap-mark").trim() || "#bbb";
		if (this.walk) this.drawRest(g, scr, line, mark);
		if (this.table) this.drawCells(g, scr);
		else if (!this.glide && this.mapLook().area !== "none") this.drawAreas(g, scr);
		const wires = this.mapLook().wires;
		const byId = new Map(shown.map((s) => [s.id, s]));
		// Edges: from every card drawn (or its parent) to its children drawn.
		g.lineCap = "round";
		g.lineJoin = "round";
		const edges = this.edgeStyle();
		if (!this.table) for (const id of this.rels.keys()) {
			const p = this.placed.get(id);
			if (!p || p.parent === WORLD) continue;
			if (this.glide) {
				// Cards on their way: from middle to middle, under them.
				const a = byId.get(p.parent);
				const b = byId.get(id);
				if (!a || !b) continue;
				g.strokeStyle = (wires ? this.shownColor(id) : this.cardColor(id)) ?? line;
				g.lineWidth = this.wireWidth(id, b.sr.k);
				g.beginPath();
				g.moveTo(a.x + a.w / 2, a.y + a.h / 2);
				g.lineTo(b.x + b.w / 2, b.y + b.h / 2);
				g.stroke();
				continue;
			}
			const w = this.wireOf(id, scr);
			if (!w) continue;
			const { ax, ay, bx, by, mx, my, across } = w;
			if (!byId.has(id) && !byId.has(p.parent) && !this.wirePieces(w).some(([x1, y1, x2, y2]) => segmentNear(x1, y1, x2, y2, scr.W, scr.H))) continue;
			g.strokeStyle = (wires ? this.shownColor(id) : this.cardColor(id)) ?? line;
			g.lineWidth = this.wireWidth(id, w.k);
			g.beginPath();
			g.moveTo(ax, ay);
			if (w.pts && w.smooth && w.pts.length > 2) {
				// Round through the middle of each piece: a true curve at any zoom.
				const q = w.pts;
				for (let i = 1; i < q.length - 2; i++) g.quadraticCurveTo(q[i]![0], q[i]![1], (q[i]![0] + q[i + 1]![0]) / 2, (q[i]![1] + q[i + 1]![1]) / 2);
				const [c, e] = [q[q.length - 2]!, q[q.length - 1]!];
				g.quadraticCurveTo(c[0], c[1], e[0], e[1]);
			} else if (w.pts) for (const [x, y] of w.pts.slice(1)) g.lineTo(x, y);
			else if (edges === "straight") g.lineTo(bx, by);
			else if (edges === "elbow") {
				// Right angles, the corners rounded a little (as the board's own connectors).
				const r = Math.max(0, Math.min(10 * w.k, Math.abs(across ? by - ay : bx - ax) / 2, Math.abs(across ? mx - ax : my - ay)));
				if (across) {
					g.arcTo(mx, ay, mx, by, r);
					g.arcTo(mx, by, bx, by, r);
				} else {
					g.arcTo(ax, my, bx, my, r);
					g.arcTo(bx, my, bx, by, r);
				}
				g.lineTo(bx, by);
			} else if (across) g.bezierCurveTo(mx, ay, mx, by, bx, by);
			else g.bezierCurveTo(ax, my, bx, my, bx, by);
			g.stroke();
		}
		for (const s of this.again.length ? [...shown, ...this.again] : shown) {
			if (s.dom) continue;
			g.fillStyle = this.shownColor(s.id) ?? mark;
			// In the table the cells already show where the cards are: only a hint, so their colors stay clear.
			g.globalAlpha = this.picked.has(s.id) ? 1 : this.table ? 0.16 : 0.55;
			const r = Math.min(6, s.w / 6, s.h / 6);
			roundRect(g, s.x, s.y, Math.max(1, s.w), Math.max(1, s.h), r);
			g.fill();
			g.globalAlpha = 1;
		}
	}

	/** Round the children of one mother: a dashed limit, a background, or both, under connectors and cards. */
	private drawAreas(g: CanvasRenderingContext2D, scr: Screen & { W: number; H: number }): void {
		const o = this.mapLook();
		const looks = this.familyLooks();
		if (!looks) return;
		g.save();
		for (const id of this.rels.keys()) {
			const p = this.placed.get(id);
			if (!p || p.kids.length < 2 || this.kidsViews.has(id)) continue;
			const q = onScreen(this.cam, scr, this.rels.get(id)!);
			// Too small to tell: nothing.
			if (q.k * Math.max(p.w, p.h) * (this.placed.get(p.kids[0]!)?.f ?? 1) < 4) continue;
			const path = this.areaPath(id, p);
			if (!path) continue;
			const color = looks.family(this.kidsCards.get(id) ?? id);
			g.save();
			g.translate(q.ox, q.oy);
			g.scale(q.k, q.k);
			if (o.area !== "line") {
				g.globalAlpha = o.areaStrength / 100;
				g.fillStyle = color;
				g.fill(path.fill);
			}
			if (o.area !== "back") {
				const w = Math.max(1, Math.min(4, 2.5 * Math.sqrt(q.k))) / q.k;
				g.globalAlpha = 0.95;
				g.strokeStyle = color;
				g.lineWidth = w;
				g.lineCap = "butt";
				g.setLineDash([w * 4, w * 2.5]);
				g.stroke(path.line);
			}
			g.restore();
		}
		g.restore();
	}

	/** The area round a card's children, in that card's units: worked out once after each layout. */
	private areaPath(id: string, p: Placed): { fill: Path2D; line: Path2D } | null {
		const known = this.areas.get(id);
		if (known !== undefined) return known;
		const o = this.mapLook();
		// The connectors as they are drawn, measured with the mother card at 100% in a corner.
		const flat = { W: 0, H: 0, mx: 0, my: 0 };
		const cards = p.kids.flatMap((k) => {
			const c = this.placed.get(k);
			if (!c) return [];
			const w = this.wireOf(k, flat, { ox: 0, oy: 0, k: 1 });
			const pieces = w ? this.wirePieces(w) : [];
			const pad = o.areaPad * c.f;
			return [{ x: c.x, y: c.y, w: c.w * c.f, h: c.h * c.f, pad, wire: pieces.length ? [[pieces[0]![0], pieces[0]![1]] as const, ...pieces.map((q) => [q[2], q[3]] as const)] : [], half: Math.max(pad * 0.7, this.wireWidth(k, c.f) * 0.5 + pad * 0.4) }];
		});
		const area = cards.length ? areaOf(cards) : null;
		const made = area && { fill: pathOfLines(area.fill, true), line: pathOfLines(area.lines, false) };
		this.areas.set(id, made);
		return made;
	}

	/** The table's cells, the frames round each mother's children, their titles and groups. */
	private drawCells(g: CanvasRenderingContext2D, scr: Screen & { W: number; H: number }): void {
		const o = this.drawnTable();
		const style = getComputedStyle(this.el);
		const css = (v: string) => style.getPropertyValue(v).trim();
		const colors = cellColors(o, {
			own: (id) => {
				const n = this.canvas.nodes.get(id);
				const x = n ? this.ctx.data.node(n).get() : {};
				return { cell: this.colorCss(x.cellColor), kids: this.colorCss(x.cellKidsColor), card: this.colorCss(x.background) ?? this.cardColor(id), solid: !!x.background };
			},
		});
		drawTable(g, scr, {
			ids: this.rels.keys(),
			at: (id) => onScreen(this.cam, scr, this.rels.get(id)!),
			cell: (id) => this.cells.get(id),
			frame: (id) => this.frames.get(id),
			parent: (id) => this.placed.get(id)?.parent ?? WORLD,
			kids: (id) => this.placed.get(id)?.kids ?? [],
			title: (id) => this.cardTitle(id),
			color: colors,
			options: o,
			theme: { paper: css("--background-primary") || "#fff", line: css("--text-faint") || "#999", text: css("--text-normal") || "#222", font: css("--font-interface") || "sans-serif" },
		});
	}

	/** A card in one line: its first line of text, its file's or its group's name. */
	private cardTitle(id: string): string {
		const n = this.canvas.nodes.get(id);
		const data = n?.getData() as { file?: string; label?: string; url?: string } | undefined;
		return shownText(rawFirstLine(n?.text ?? "")) || data?.label || data?.url || (data?.file ?? "").replace(/^.*\//, "").replace(/\.[^.]+$/, "");
	}

	/** A canvas color's number or "#rrggbb" as CSS. */
	private colorCss(color: string | undefined): string | null {
		return color ? this.slotCss(color) : null;
	}

	/** The connector to card `id` on screen (null for a root, or one too small to draw); with `mother`, as if the mother card were there. */
	private wireOf(id: string, scr: Screen & { W: number; H: number }, mother?: ScreenRel): Wire | null {
		const p = this.placed.get(id);
		const rel = this.rels.get(id);
		if (!p || (!rel && !mother) || p.parent === WORLD) return null;
		const prel = this.rels.get(p.parent);
		const pp = this.placed.get(p.parent);
		if (!pp || (!prel && !mother)) return null;
		const q = mother ?? onScreen(this.cam, scr, prel!);
		const c = mother ? { ox: q.ox + q.k * p.x, oy: q.oy + q.k * p.y, k: q.k * p.f } : onScreen(this.cam, scr, rel!);
		if (!mother && c.k * Math.max(p.w, p.h) < 0.8) return null;
		const across = p.dir === "right" || p.dir === "left";
		if (p.path && p.path.length >= 2) {
			const pts = p.path.map(([x, y]) => [q.ox + q.k * x, q.oy + q.k * y] as [number, number]);
			const [ax0, ay0] = pts[0]!;
			const [bx0, by0] = pts[pts.length - 1]!;
			const mid = pts[Math.floor((pts.length - 1) / 2)]!;
			return { id, ax: ax0, ay: ay0, bx: bx0, by: by0, mx: mid[0], my: mid[1], across, k: c.k, pts, smooth: p.smooth };
		}
		let [ax, ay, bx, by] = this.edgeEnds(p, pp, c, q);
		if (p.from) {
			// Hanging on a sibling's connector: a straight connector from its point there.
			ax = q.ox + q.k * p.from.x;
			ay = q.oy + q.k * p.from.y;
			[, , bx, by] = this.edgeEnds(p, pp, c, q);
			return { id, ax, ay, bx, by, mx: (ax + bx) / 2, my: (ay + by) / 2, across, k: c.k };
		}
		// The bend (the stem shared with the siblings) sits where the layout put it: in the gap
		// before the child's whole branch, past the branches hanging before it.
		const sign = p.dir === "left" || p.dir === "up" ? -1 : 1;
		const near = p.dir === "right" ? Math.min(bx, c.ox + c.k * p.sub.minX) : p.dir === "left" ? Math.max(bx, c.ox + c.k * p.sub.maxX) : p.dir === "down" ? Math.min(by, c.oy + c.k * p.sub.minY) : Math.max(by, c.oy + c.k * p.sub.maxY);
		const mx = across ? (p.stem !== undefined ? ax + sign * q.k * p.stem : (ax + near) / 2) : (ax + bx) / 2;
		const my = across ? (ay + by) / 2 : p.stem !== undefined ? ay + sign * q.k * p.stem : (ay + near) / 2;
		return { id, ax, ay, bx, by, mx, my, across, k: c.k };
	}

	/** The pieces of a connector as drawn (straight lines; a curve as short pieces along it). */
	private wirePieces(w: Wire): [number, number, number, number][] {
		const { ax, ay, bx, by, mx, my, across } = w;
		if (w.pts) return w.pts.slice(1).map(([x, y], i) => [w.pts![i]![0], w.pts![i]![1], x, y]);
		const style = this.edgeStyle();
		if (style === "straight") return [[ax, ay, bx, by]];
		if (style === "elbow")
			return across
				? [
						[ax, ay, mx, ay],
						[mx, ay, mx, by],
						[mx, by, bx, by],
					]
				: [
						[ax, ay, ax, my],
						[ax, my, bx, my],
						[bx, my, bx, by],
					];
		const pts: [number, number][] = [];
		for (let i = 0; i <= 12; i++) {
			const t = i / 12;
			const u = 1 - t;
			const [c1x, c1y, c2x, c2y] = across ? [mx, ay, mx, by] : [ax, my, bx, my];
			pts.push([u * u * u * ax + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * bx, u * u * u * ay + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * by]);
		}
		return pts.slice(1).map((q, i) => [pts[i]![0], pts[i]![1], q[0], q[1]]);
	}

	/**
	 * A branch held over a connector. On a right-angled connector it hangs on the piece under the
	 * pointer, across it, on the side the pointer is on: above or below a piece that runs along
	 * the growth (out of the parent, or into the card), and back toward the parent beside the stem.
	 * Its own connector leaves that point of the piece. On the stem's other side (and on curved or
	 * straight connectors) it goes beside the card the connector leads to, as its sibling.
	 */
	private wireTarget(x: number, y: number, skip: ReadonlySet<string>): DropTarget | null {
		const scr = this.screen();
		const REACH = 14;
		const elbow = this.edgeStyle() === "elbow";
		let best = null as { d: number; target: DropTarget } | null;
		for (const s of this.shown) {
			const p = this.placed.get(s.id);
			if (!p || p.parent === WORLD || p.from || p.path || skip.has(s.id) || skip.has(p.parent)) continue;
			const w = this.wireOf(s.id, scr);
			if (!w) continue;
			this.wirePieces(w).forEach(([x1, y1, x2, y2], i, all) => {
				const len = Math.hypot(x2 - x1, y2 - y1);
				if (len < 4) return;
				const t = Math.max(0, Math.min(1, ((x - x1) * (x2 - x1) + (y - y1) * (y2 - y1)) / (len * len)));
				const qx = x1 + t * (x2 - x1);
				const qy = y1 + t * (y2 - y1);
				const d = Math.hypot(x - qx, y - qy);
				if (d > REACH || (best !== null && d >= best.d)) return;
				const flat = Math.abs(x2 - x1) >= Math.abs(y2 - y1);
				const before = flat ? y < qy : x < qx;
				const wire = { ref: s.id, x1, y1, x2, y2, x: qx, y: qy, before, flat };
				// Along the growth or across it (the stem).
				const alongGrowth = flat === w.across;
				const kids = (this.placed.get(p.parent)?.kids ?? []).filter((k) => !skip.has(k));
				const k = kids.indexOf(s.id);
				/** Among the siblings (the order the board and the outline read): before the card or after it. */
				const afterFor = (first0: boolean) => (first0 !== (p.dir === "down" || p.dir === "left") ? (kids[k - 1] ?? null) : s.id);
				if (elbow && all.length === 3) {
					if (alongGrowth) {
						const dir: MapDir = flat ? (before ? "up" : "down") : before ? "left" : "right";
						// A branch hung on the side read first comes before the card, as the map shows it.
						best = { d, target: { card: p.parent, dir, after: afterFor(before), wire, hang: { on: s.id, piece: i === 0 ? 0 : 2, t } } };
						return;
					}
					// The stem: its side toward the parent.
					const back = OPPOSITE[p.dir];
					const inner = back === "left" ? x < qx : back === "right" ? x > qx : back === "up" ? y < qy : y > qy;
					if (inner) {
						const ahead = w.across ? qy < w.by : qx < w.bx;
						best = { d, target: { card: p.parent, dir: back, after: afterFor(ahead), wire, hang: { on: s.id, piece: 1, t } } };
						return;
					}
					// The stem's outer side: among the siblings on that stem, where the point is (the
					// siblings' connectors before it come before the card, the others after), whichever
					// sibling's stem was found under the pointer.
					const along = w.across ? qy : qx;
					const onStem = kids
						.filter((id) => (this.placed.get(id)?.dir ?? p.dir) === p.dir && !this.placed.get(id)?.from)
						.map((id) => {
							const sw = this.wireOf(id, scr);
							return sw ? { id, at: w.across ? sw.by : sw.bx } : null;
						})
						.filter((v): v is { id: string; at: number } => !!v)
						.sort((a, b) => a.at - b.at);
					if (onStem.length) {
						const next = onStem.find((v) => v.at > along);
						const ref = next ?? onStem[onStem.length - 1]!;
						const i = kids.indexOf(ref.id);
						const placeFirst = !!next;
						const after = placeFirst !== (p.dir === "down" || p.dir === "left") ? (kids[i - 1] ?? null) : ref.id;
						best = { d, target: { card: p.parent, dir: p.dir, after, wire } };
						return;
					}
				}
				// Beside the card, as its sibling: before or after it.
				const first0 = w.across ? (alongGrowth ? y < qy : y < w.by) : alongGrowth ? x < qx : x < w.bx;
				best = { d, target: { card: p.parent, dir: p.dir, after: afterFor(first0), wire } };
			});
		}
		return best?.target ?? null;
	}

	/**
	 * How thick the connector to `id` is on screen: in proportion to the card it leaves (its size here
	 * and its border), never so thick that it hides the card it reaches (`k`: that card's size).
	 */
	private wireWidth(id: string, k: number): number {
		const p = this.placed.get(id)!;
		const from = k / p.f;
		return Math.max(0.8, Math.min(Math.max(5, this.borderOf(p.parent) * 0.9) * from, Math.min(p.w, p.h) * k * 0.22));
	}

	/** How connectors are drawn: the setting, or as the board draws its own by default. */
	private edgeStyle(): "curve" | "elbow" | "straight" {
		const own = this.host.settings().edges;
		if (own !== "board") return own;
		const route = routingState.defaultRoute;
		return route === "orthogonal" || route === "astar" ? "elbow" : route === "straight" ? "straight" : "curve";
	}

	/** Where an edge leaves its parent and reaches its child (screen). */
	private edgeEnds(p: Placed, pp: Placed, c: ScreenRel, q: ScreenRel): [number, number, number, number] {
		switch (p.dir) {
			case "left":
				return [q.ox, q.oy + (q.k * pp.h) / 2, c.ox + c.k * p.w, c.oy + (c.k * p.h) / 2];
			case "up":
				return [q.ox + (q.k * pp.w) / 2, q.oy, c.ox + (c.k * p.w) / 2, c.oy + c.k * p.h];
			case "down":
				return [q.ox + (q.k * pp.w) / 2, q.oy + q.k * pp.h, c.ox + (c.k * p.w) / 2, c.oy];
			default:
				return [q.ox + q.k * pp.w, q.oy + (q.k * pp.h) / 2, c.ox, c.oy + (c.k * p.h) / 2];
		}
	}

	private colorCache = new Map<string, string | null>();
	/** A card's color as CSS, if it has one. */
	private cardColor(id: string): string | null {
		const node = this.canvas.nodes.get(id);
		return node?.color ? this.slotCss(node.color) : null;
	}

	private slotCss(color: string): string | null {
		const known = this.colorCache.get(color);
		if (known !== undefined) return known;
		let css: string | null = color.startsWith("#") ? color : getComputedStyle(this.el.doc.body).getPropertyValue(`--canvas-color-${color}`).trim() || null;
		if (css && /^\d+\s*,\s*\d+\s*,\s*\d+$/.test(css)) css = `rgb(${css})`;
		this.colorCache.set(color, css);
		return css;
	}

	private placeCards(shown: Shown[]): void {
		const now = performance.now();
		const live = new Set<string>();
		for (const s of shown) {
			if (!s.dom) continue;
			const key = s.key ?? s.id;
			const c = this.cardFor(key);
			if (!c) continue;
			live.add(key);
			c.shownAt = now;
			if (c.dirty) this.fillCard(s.id, c);
			c.el.style.display = "";
			c.el.style.transform = `translate(${s.x}px, ${s.y}px) scale(${s.sr.k})`;
			c.el.toggleClass("is-picked", this.picked.has(s.id));
		}
		for (const [id, c] of this.cards) if (!live.has(id) && c.el.style.display !== "none") c.el.style.display = "none";
		if (this.cards.size > KEEP_DOM) {
			const old = [...this.cards.entries()].filter(([id]) => !live.has(id)).sort((a, b) => a[1].shownAt - b[1].shownAt);
			for (const [id, c] of old.slice(0, this.cards.size - KEEP_DOM)) this.dropCard(id, c);
		}
	}

	private cardFor(key: string): DomCard | null {
		const known = this.cards.get(key);
		if (known) return known;
		const id = cardOfKey(key);
		const node = this.canvas.nodes.get(id);
		if (!node && !this.kidsCards.has(id)) return null;
		const el = this.stage.createDiv({ cls: "opc-columns-card opc-imap-card", attr: key === id ? { "data-id": id } : { "data-again": id } });
		const c: DomCard = { el, comp: new Component(), dirty: true, shownAt: 0 };
		this.component.addChild(c.comp);
		this.cards.set(key, c);
		return c;
	}

	private fillCard(id: string, c: DomCard): void {
		const mother = this.kidsCards.get(id);
		if (mother) return this.fillKidsCard(id, mother, c);
		const node = this.canvas.nodes.get(id);
		const it = this.items.get(id);
		if (!node || !it) return;
		c.dirty = false;
		c.comp.unload();
		this.component.removeChild(c.comp);
		c.comp = new Component();
		this.component.addChild(c.comp);
		c.el.empty();
		c.el.className = "opc-columns-card opc-imap-card";
		const group = nodeType(node) === "group";
		c.el.toggleClass("is-group", group);
		c.el.setCssStyles({ width: `${it.w}px`, height: `${it.h}px` });
		try {
			const pending = this.faces.fill(c.el, node, { actual: !group, font: this.canvasFont, canvasFont: this.canvasFont }, c.comp);
			this.faces.tintBackground(c.el);
			if (group) c.el.setCssStyles({ fontSize: `${Math.round(this.canvasFont * 1.4)}px` });
			this.dressCard(id, c.el);
			void pending?.then(() => this.faces.tintBackground(c.el));
		} catch (e) {
			logError("[overpowered-canvas] infinite map: card", e);
		}
	}

	/** The table's look as classes: the card is the cell, or its cell's color is seen through it. */
	private dressTable(): void {
		const o = this.tableOptions();
		this.el.toggleClass("is-table-cells", this.table && o.look === "cell");
		this.el.toggleClass("is-table-tint", this.table && o.look === "inside" && o.tint && o.paint !== "none");
	}

	/** Its family's color, background and border style, over its own (only here: the card is not changed). */
	private dressCard(id: string, el: HTMLElement): void {
		if (this.table) {
			const n = this.canvas.nodes.get(id);
			return void el.toggleClass("has-own-back", !!n && !!this.ctx.data.node(n).get().background);
		}
		const o = this.mapLook();
		el.style.removeProperty("--opc-cell-paint");
		const look = this.familyLooks()!.card(id);
		const color = look.color && !(o.keep && this.cardColor(id)) ? look.color : null;
		if (color && o.on !== "back") {
			el.addClass("has-look-line");
			el.setCssProps({ "--opc-look-line": color });
		}
		if (color && o.on !== "border") {
			el.addClass("has-look-back");
			// Light enough for the theme's text: a card with a dark background of its own had light text.
			el.removeClass("is-fill-dark", "is-fill-light");
			for (const shell of Array.from(el.querySelectorAll(".opc-columns-replica"))) shell.classList.remove("opc-fill-dark", "opc-fill-light");
			el.setCssProps({ "--opc-cell-paint": `color-mix(in srgb, ${color} ${o.strength}%, var(--background-primary))` });
		}
		if (look.style) {
			el.addClass("has-look-dash");
			el.setCssProps({ "--opc-look-style": look.style });
		}
		if (o.width) {
			el.addClass("has-look-width");
			el.setCssProps({ "--opc-look-width": `${o.width}px` });
		}
	}

	/** A table card: a frame in its card's color holding the table (or grid) of that card's children. */
	private fillKidsCard(id: string, mother: string, c: DomCard): void {
		const kv = this.kidsViews.get(id);
		const it = this.items.get(id);
		if (!kv || !it) return;
		c.dirty = false;
		c.comp.unload();
		this.component.removeChild(c.comp);
		c.comp = new Component();
		this.component.addChild(c.comp);
		c.el.empty();
		c.el.className = "opc-columns-card opc-imap-card opc-imap-kids-card";
		c.el.setCssStyles({ width: `${it.w}px`, height: `${it.h}px` });
		const color = this.shownColor(mother);
		if (color) c.el.setCssProps({ "--opc-imap-kids-frame": color });
		this.cellFont(mother);
		// As thick on screen as its card's: the table card is drawn a level smaller (its size f).
		c.el.setCssProps({ "--opc-imap-kids-border": `${(this.cardBorders.get(mother) ?? 3) / Math.max(0.05, it.f)}px` });
		this.drawKids(c.el, kv, c.comp);
	}

	/** The text an entry of a table of children shows: its card's first line (a group's name). */
	private kidText(kid: string): string {
		const node = this.canvas.nodes.get(kid);
		return node ? (nodeType(node) === "group" ? (node.label ?? "") : rawFirstLine(node.text ?? node.file?.basename ?? "")) : "";
	}

	private measureCtx: CanvasRenderingContext2D | null = null;

	/** How wide a text is on one line, and in how many lines it wraps at `width` (the card's units). */
	private textLines(text: string, font: string, width: number, spacing = 0): { one: number; lines: number } {
		this.measureCtx ??= this.el.doc.createElement("canvas").getContext("2d");
		const m = this.measureCtx;
		if (!m) return { one: text.length * 8, lines: 1 };
		m.font = font;
		const wide = (x: string) => m.measureText(x).width + spacing * x.length;
		const space = wide(" ");
		let lines = 1;
		let line = 0;
		for (const word of text.split(/\s+/).filter(Boolean)) {
			const w = wide(word);
			if (line && line + space + w > width) {
				lines++;
				line = 0;
			}
			if (w > width) {
				lines += Math.ceil(w / width) - 1;
				line = w % width;
			} else line += (line ? space : 0) + w;
		}
		return { one: wide(text), lines };
	}

	/** Fonts of cards read this build (a table's entries take their cards' fonts). */
	private cellFonts = new Map<string, CellFont>();
	/** Border thickness of cards read this build (with their fonts). */
	private cardBorders = new Map<string, number>();

	/**
	 * The font of a card's text as its card in the map shows it: read from a hidden copy of the
	 * card built like the map builds it (the board's, the theme's and the card's own styles).
	 */
	private cellFont(id: string): CellFont {
		const known = this.cellFonts.get(id);
		if (known) return known;
		const node = this.canvas.nodes.get(id);
		const probe = this.stage.createDiv({ cls: "opc-columns-card opc-imap-card is-actual opc-imap-probe" });
		let font: CellFont = { family: this.el.win.getComputedStyle(this.el).fontFamily || "sans-serif", size: this.canvasFont, weight: "400", style: "normal", spacing: 0, lh: this.canvasFont * 1.5 };
		try {
			if (node?.nodeEl && nodeType(node) === "text") {
				const container = this.faces.replica(probe, node);
				const sizer = this.faces.textReplica(container, node);
				const p = sizer.createEl("p", { text: "Ag" });
				// Its border too: a table card's frame is as thick as its card's (17 Dec 22:25).
				const bs = this.el.win.getComputedStyle(container);
				const own = Number.parseFloat(bs.borderTopWidth);
				const bw = this.ctx.data.node(node).get().borderWidth;
				this.cardBorders.set(id, bw !== undefined ? bw : own > 0 ? own : 2);
				const cs = this.el.win.getComputedStyle(p);
				const size = Number.parseFloat(cs.fontSize);
				if (size > 0) {
					const lh = Number.parseFloat(cs.lineHeight);
					const spacing = Number.parseFloat(cs.letterSpacing);
					font = { family: cs.fontFamily || font.family, size, weight: cs.fontWeight || "400", style: cs.fontStyle || "normal", spacing: Number.isFinite(spacing) ? spacing : 0, lh: lh > 0 ? lh : Math.max(size * 1.2, p.getBoundingClientRect().height || size * 1.5) };
				}
			}
		} finally {
			probe.remove();
		}
		this.cellFonts.set(id, font);
		return font;
	}

	/**
	 * A table (or grid) of a card's children: every 3 in order one column (their branch), at most 3
	 * columns a row and a line before the next row. Entries at the board's text size times the
	 * children's size; a column as wide as its longest entry, up to the width a card wraps at.
	 */
	private kidsGeometry(show: "table" | "grid", kids: string[], items: ReadonlyMap<string, MapItem>): KidsView {
		void items;
		// The table card is at the children's size: each entry in its own card's font, at its size.
		const fonts = new Map(kids.map((k) => [k, this.cellFont(k)]));
		const first = fonts.get(kids[0]!)!;
		const fs = first.size;
		const lh = first.lh;
		const padX = fs * 0.45;
		const padY = fs * 0.3;
		const gap = show === "grid" ? fs * 0.4 : 0;
		const css = (f: CellFont) => `${f.style} ${f.weight} ${f.size}px ${f.family}`;
		const measure = (k: string, width: number) => {
			const f = fonts.get(k)!;
			return this.textLines(plain.get(k)!, css(f), width, f.spacing);
		};
		const maxW = KIDS_MAX_WIDTH * (fs / Math.max(1, this.canvasFont));
		const minW = fs * 5;
		const plain = new Map(kids.map((k) => [k, shownText(this.kidText(k))]));
		const cols: KidsView["cols"] = [];
		for (let i = 0; i < kids.length; i += RUN) {
			const ids = kids.slice(i, i + RUN);
			const widest = Math.max(0, ...ids.map((k) => measure(k, Infinity).one));
			cols.push({ dir: items.get(ids[0]!)?.dir ?? "right", ids, w: Math.round(Math.min(maxW, Math.max(minW, widest + 2 * padX + 4))) });
		}
		const bands: KidsView["bands"] = [];
		let tw = 0;
		let th = 2 * KIDS_PAD;
		for (let b = 0; b * 3 < cols.length; b++) {
			const ci = [b * 3, b * 3 + 1, b * 3 + 2].filter((i) => i < cols.length);
			const rows: number[] = [];
			for (let r = 0; r < RUN; r++) {
				let h = 0;
				for (const i of ci) {
					const k = cols[i]!.ids[r];
					if (k) h = Math.max(h, measure(k, cols[i]!.w - 2 * padX - 4).lines * fonts.get(k)!.lh + 2 * padY + gap);
				}
				if (h) rows.push(Math.ceil(h));
			}
			bands.push({ cols: ci, rows });
			tw = Math.max(tw, ci.reduce((a, i) => a + cols[i]!.w, 0));
			th += lh + rows.reduce((a, x) => a + x, 0) + (b ? fs * 0.6 : 0);
		}
		return { show, cols, bands, fs, lh, fonts, tw: Math.ceil(tw + 2 * KIDS_PAD), th: Math.ceil(th), w: 0, h: 0 };
	}

	/** The card's children inside it, at its bottom: a table or a grid of boxes, links and marks shown as in the cards. A tap on one goes to it. */
	private drawKids(host: HTMLElement, kv: KidsView, comp: Component): void {
		const t = this.ctx.t;
		const source = this.canvas.view?.file?.path ?? "";
		const wrap = host.createDiv({ cls: `opc-imap-kids is-${kv.show}` });
		wrap.setCssStyles({ padding: `${KIDS_PAD}px`, fontSize: `${kv.fs}px`, lineHeight: `${kv.lh}px` });
		wrap.setCssProps({ "--opc-imap-kids-pad-x": `${kv.fs * 0.45}px`, "--opc-imap-kids-pad-y": `${kv.fs * 0.3}px`, "--opc-imap-kids-gap": `${kv.show === "grid" ? kv.fs * 0.4 : 0}px`, "--opc-imap-kids-sep": `${kv.fs * 0.6}px` });
		for (const band of kv.bands) {
			const row = wrap.createDiv({ cls: "opc-imap-kids-band" });
			for (const ci of band.cols) {
				const col = kv.cols[ci]!;
				const c = row.createDiv({ cls: "opc-imap-kids-col", attr: { "data-col": String(ci) } });
				c.setCssStyles({ width: `${col.w}px` });
				c.createDiv({ cls: "opc-imap-kids-head", text: DIR_ARROWS[col.dir], attr: { "aria-label": t(`infiniteMap.dir.${col.dir}`) } }).setCssStyles({ height: `${kv.lh}px` });
				col.ids.forEach((kid, r) => {
					const cell = c.createDiv({ cls: "opc-imap-kids-cell", attr: { "data-kid": kid } });
					cell.setCssStyles({ height: `${(band.rows[r] ?? kv.lh) - (kv.show === "grid" ? kv.fs * 0.4 : 0)}px` });
					const color = this.cardColor(kid);
					if (color) cell.setCssProps({ "--opc-imap-kids-color": color });
					const text = cell.createDiv({ cls: "opc-imap-kids-text markdown-rendered" });
					const f = kv.fonts.get(kid);
					if (f) text.setCssStyles({ fontFamily: f.family, fontSize: `${f.size}px`, fontWeight: f.weight, fontStyle: f.style, letterSpacing: `${f.spacing}px`, lineHeight: `${f.lh}px` });
					void MarkdownRenderer.render(this.app, this.kidText(kid), text, source, comp).catch(() => text.setText(this.kidText(kid)));
				});
			}
		}
	}

	/** Where an entry dragged in a table of children would go: the sibling it would follow (null: first), and the line that shows it. */
	private cellDrop(mother: string, kid: string, cx: number, cy: number): string | null | undefined {
		const el = this.cards.get(mother)?.el;
		const kv = this.kidsViews.get(mother);
		if (!el || !kv) return undefined;
		el.querySelector(".opc-imap-kids-drop")?.remove();
		// The column under the pointer, else the nearest.
		let best: { col: HTMLElement; d: number } | null = null;
		for (const col of el.querySelectorAll<HTMLElement>(".opc-imap-kids-col")) {
			const r = col.getBoundingClientRect();
			const dx = cx < r.left ? r.left - cx : cx > r.right ? cx - r.right : 0;
			const dy = cy < r.top ? r.top - cy : cy > r.bottom ? cy - r.bottom : 0;
			const d = Math.hypot(dx, dy);
			if (!best || d < best.d) best = { col, d };
		}
		if (!best) return undefined;
		const ci = Number(best.col.dataset.col);
		const cells = [...best.col.querySelectorAll<HTMLElement>(".opc-imap-kids-cell")].filter((c) => c.dataset.kid !== kid);
		const above = cells.filter((c) => {
			const r = c.getBoundingClientRect();
			return r.top + r.height / 2 < cy;
		});
		const before = kv.cols.slice(0, ci).flatMap((c) => c.ids).filter((k) => k !== kid);
		const after = above.length ? above[above.length - 1]!.dataset.kid! : (before[before.length - 1] ?? null);
		// The line: under the last entry above, else over the first one.
		const wrap = el.querySelector<HTMLElement>(".opc-imap-kids");
		if (wrap) {
			const wr = wrap.getBoundingClientRect();
			const cr = best.col.getBoundingClientRect();
			const ref = above.length ? above[above.length - 1]!.getBoundingClientRect() : cells[0]?.getBoundingClientRect();
			const y = ref ? (above.length ? ref.bottom : ref.top) : cr.top + cr.height / 2;
			const k = wr.width / Math.max(1, wrap.offsetWidth);
			const line = wrap.createDiv({ cls: "opc-imap-kids-drop" });
			line.setCssStyles({ left: `${(cr.left - wr.left) / k}px`, top: `${(y - wr.top) / k - 1.5}px`, width: `${cr.width / k}px` });
		}
		return after;
	}

	private endCellDrag(mother: string): void {
		const el = this.cards.get(mother)?.el;
		el?.querySelector(".opc-imap-kids-drop")?.remove();
		el?.querySelectorAll(".opc-imap-kids-cell.is-moving").forEach((n) => n.removeClass("is-moving"));
	}

	/**
	 * Moves a child among its siblings (an entry dragged in the table inside its mother): its place
	 * in the outline changes, and with it its column and branch.
	 */
	reorderKid(mother: string, kid: string, after: string | null): void {
		const parent = this.canvas.nodes.get(mother);
		const node = this.canvas.nodes.get(kid);
		if (!parent || !node || after === kid) return;
		mutate(this.ctx, this.canvas, () => recordChild(this.ctx, this.canvas, parent, node, after));
		this.boardChanged();
	}

	private dropCard(id: string, c: DomCard): void {
		c.comp.unload();
		this.component.removeChild(c.comp);
		c.el.remove();
		this.cards.delete(id);
	}

	/** The camera passes to the card in the middle of the screen whose size there is nearest its own. */
	private rebaseCamera(scr: Screen & { W: number; H: number }): void {
		if (this.fly !== null) return;
		const anchor = this.shown.find((s) => s.id === this.cam.anchor);
		const k = this.cam.z;
		const near = anchor && anchor.x < scr.W * 2 && anchor.x + anchor.w > -scr.W && anchor.y < scr.H * 2 && anchor.y + anchor.h > -scr.H;
		if (near && k > 0.3 && k < 3.5) return;
		let best: Shown | null = null;
		let score = Infinity;
		for (const s of this.shown) {
			const cx = s.x + s.w / 2;
			const cy = s.y + s.h / 2;
			const dist = Math.hypot(cx - scr.mx, cy - scr.my) / Math.max(scr.W, scr.H);
			const sc = Math.abs(Math.log(s.sr.k)) + dist * 3;
			if (sc < score) {
				score = sc;
				best = s;
			}
		}
		if (!best || best.id === this.cam.anchor) return;
		const to = best.rel;
		this.cam = rebase(this.cam, best.id, to);
		// What was measured from the old card follows: a tap before the next frame must find the cells where they are.
		const moved = (r: Rel): Rel => ({ s: r.s / to.s, tx: (r.tx - to.tx) / to.s, ty: (r.ty - to.ty) / to.s });
		for (const [id, r] of this.rels) this.rels.set(id, moved(r));
		for (const s of [...this.shown, ...this.again]) s.rel = moved(s.rel);
	}

	// ---------- moving the view ----------

	private setCamera(cam: Camera): void {
		this.cam = cam;
		this.request();
	}

	/** Glides to card `id` at its 100% (a card of the roots' size at the board's 100%). */
	flyTo(id: string, then?: () => void, keepZoom = false): void {
		const p = this.placed.get(id);
		const rel = this.rels.get(id) ?? relative(this.placed, this.cam.anchor, () => true).get(id);
		if (!p || !rel) return;
		const from = rebase(this.cam, id, rel);
		const W = this.el.clientWidth;
		const H = this.el.clientHeight;
		// 100%, unless the card is bigger than the screen: then it fits (stepping with the arrows: the zoom of now).
		const z = keepZoom ? from.z : Math.min(1, (0.92 * W) / p.w, (0.85 * H) / p.h);
		const to = cameraOn(id, p.w, p.h, z);
		this.remember();
		this.stopFly();
		const t0 = performance.now();
		const step = () => {
			const t = Math.min(1, (performance.now() - t0) / FLY_MS);
			this.cam = between(from, to, ease(t));
			this.request();
			if (t < 1) this.fly = this.el.win.requestAnimationFrame(step);
			else {
				this.fly = null;
				then?.();
			}
		};
		this.fly = this.el.win.requestAnimationFrame(step);
	}

	private stopFly(): void {
		if (this.fly !== null) this.el.win.cancelAnimationFrame(this.fly);
		this.fly = null;
	}

	private zoomBy(factor: number, x?: number, y?: number): void {
		this.stopFly();
		if (this.walkZoom(factor)) return;
		const s = this.screen();
		this.setCamera(zoomAt(this.cam, s, x ?? s.mx, y ?? s.my, this.zoomRoom(this.cam, factor)));
	}

	/**
	 * A zoom factor kept within reach of the map: no closer than MAX_CLOSE times the card in view
	 * (past the deepest card there is nothing more to see, and the numbers would grow without
	 * end), no farther than the whole map at a few pixels.
	 */
	private zoomRoom(cam: Camera, factor: number): number {
		const z = cam.z * factor;
		if (factor > 1 && z > MAX_CLOSE) return Math.max(1, MAX_CLOSE / cam.z);
		if (factor < 1) {
			// The root of the card in view, in its units (its ancestors are always measured).
			const root = pathOf(this.placed, cam.anchor)[0];
			const p = root ? this.placed.get(root) : undefined;
			const rel = root ? this.rels.get(root) : undefined;
			if (p && rel) {
				const min = MIN_MAP_PX / (rel.s * Math.max(1, p.sub.maxX - p.sub.minX, p.sub.maxY - p.sub.minY));
				if (z < min) return Math.min(1, min / cam.z);
			}
		}
		return factor;
	}

	// ---------- the bar ----------

	private renderBar(): void {
		const bar = this.bar;
		bar.empty();
		const t = this.ctx.t;
		// The bar in groups (17 Dec 22:25: one long row had become a mess): moving round, how the
		// map is laid out, editing, the window, and last, at the right, the saved views.
		let seg = bar;
		const group = (name: string) => {
			seg = bar.createDiv({ cls: `opc-imap-seg is-${name}` });
		};
		const button = (icon: string, label: string, run: () => void, active = false) => {
			const b = seg.createEl("button", { cls: "clickable-icon opc-imap-button", attr: { "aria-label": label } });
			setIcon(b, icon);
			b.toggleClass("is-active", active);
			b.addEventListener("pointerdown", (e) => e.stopPropagation());
			b.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				run();
			});
			return b;
		};
		const grid = this.gridMode();
		const table = this.table;
		const o = this.tableOptions();
		group("move");
		this.backButton = button("arrow-left", t("infiniteMap.back"), () => this.goBack());
		this.backButton.toggleClass("is-disabled", !this.history.length);
		button("zoom-out", t("infiniteMap.zoomOut"), () => this.zoomBy(fasterFactor(1 / 1.6, navSpeed.z)));
		button("zoom-in", t("infiniteMap.zoomIn"), () => this.zoomBy(fasterFactor(1.6, navSpeed.z)));
		navSpeedHost.mountChip?.(seg, "clickable-icon opc-imap-button");
		button("maximize", t("infiniteMap.fit"), () => {
			if (this.walk) return this.flyToCamera(this.walkCamera());
			const root = this.placed.has(this.cam.anchor) ? this.rootOf(this.cam.anchor) : this.roots[0];
			if (root) this.flyToCamera(this.fitCamera(root));
		});
		group("layout");
		const below = (menu: (x: number, y: number) => void) => () => {
			const r = this.bar.getBoundingClientRect();
			menu(r.left, r.bottom);
		};
		if (this.host.show || superMdHost.mount || !table) button("eye", t("infiniteMap.viewAs"), below((x, y) => this.viewAsMenu(x, y)), !!this.textView || !!this.walk).addClass("opc-imap-swap");
		if (table) {
			const pick = (id: string, icon: string, key: string, on: boolean, patch: Partial<TableOptions>) => (button(icon, t(key as never), () => this.setTable(patch), on).dataset.table = id);
			pick("down", "arrow-down-to-line", "infiniteMap.table.flow.down", o.flow === "down", { flow: o.flow === "down" ? "right" : "down" });
			if (o.kids === "rows") pick("names", "heading", "infiniteMap.table.names", o.names, { names: !o.names });
			if (o.kids === "rows") pick("signs", "grid-2x2", "infiniteMap.table.signs", o.signs, { signs: !o.signs });
			pick("grid", "layout-grid", "infiniteMap.table.kids.grid", o.kids === "grid", { kids: o.kids === "grid" ? "rows" : "grid" });
			pick("both", "layout-panel-left", "infiniteMap.table.kids.both", o.kids === "both", { kids: o.kids === "both" ? "rows" : "both" });
			pick("real", "scan", "infiniteMap.table.size.real", o.size === "real", { size: o.size === "real" ? "fit" : "real" });
			pick("cell", "square", "infiniteMap.table.look.cell", o.look === "cell", { look: o.look === "cell" ? "inside" : "cell" });
			pick("compact", "fold-vertical", "infiniteMap.table.compact.true", o.compact, { compact: !o.compact });
			if (o.look === "inside" && o.paint !== "none") pick("tint", "paint-bucket", "infiniteMap.table.tint.true", o.tint, { tint: !o.tint });
			button("sliders-horizontal", t("infiniteMap.table.options"), () => this.togglePanel(), !!this.tablePanel).dataset.table = "options";
		} else {
			if (!this.walk) button("network", t("infiniteMap.shape.button"), below((x, y) => this.shapeMenu(x, y)));
			button("palette", t("infiniteMap.look.name"), () => this.togglePanel("look"), !!this.tablePanel && this.panelOf === "look").dataset.look = "options";
		}
		if (this.walk) {
			const w = this.walkOptions();
			group("walk");
			const act = (name: string, icon: string, key: string, run: () => void, on = false) => (button(icon, t(key as never), run, on).dataset.walk = name);
			act("places", w.places === "map" ? "map" : "sun", `infiniteMap.walk.places.${w.places}`, () => this.setWalkOptions({ places: w.places === "map" ? "near" : "map" }));
			act("grand", "git-fork", "infiniteMap.walk.grand", () => this.setWalkOptions({ grand: !w.grand }), w.grand);
			if (!this.canvas.readonly) {
				const at = this.walk;
				act("child", "corner-down-right", "infiniteMap.addChild", () => this.addCard(at, "child"));
				if (this.walkMap?.mother(at)) act("sister", "list-plus", "infiniteMap.addSibling", () => this.addCard(at, "sibling"));
			}
			if (!this.canvas.readonly) act("move", "move", "infiniteMap.walk.move", () => {
				this.walkMoving = !this.walkMoving;
				this.el.toggleClass("is-placing", this.walkMoving);
				this.renderBar();
			}, this.walkMoving);
			act("options", "sliders-horizontal", "infiniteMap.walk.options", () => this.togglePanel("walk"), !!this.tablePanel && this.panelOf === "walk");
			act("leave", "maximize-2", "infiniteMap.walk.leave", () => this.leaveWalk());
		}
		if (!grid && !this.canvas.readonly) {
			group("edit");
			button("undo-2", t("infiniteMap.undo"), () => this.canvas.undo());
			button("redo-2", t("infiniteMap.redo"), () => this.canvas.redo());
			if (!this.walk) button("lasso", t("infiniteMap.lasso"), () => this.togglePicking(), this.picking);
			if (inkHost.api) button("pen-tool", t("drawing.command"), () => this.toggleInk(), this.inking);
			if (marksHost.api) {
				// One button for both ways to mark words; while one is on, it ends it.
				const marking = this.marking;
				button(this.marked === "color" ? "baseline" : "highlighter", t("infiniteMap.mark"), marking ? () => this.toggleMark(marking) : below((x, y) => this.markMenu(x, y)), !!marking).dataset.bar = "mark";
			}
		}
		const at = table && !this.canvas.readonly && !this.picking && this.focus ? this.placed.get(this.focus) : undefined;
		if (at) {
			// The card in hand: every edit of a cell without a keyboard or a menu.
			const id = this.focus!;
			const sister = at.parent !== WORLD;
			group("card");
			const act = (name: string, icon: string, key: string, run: () => void, on = true) => {
				const b = button(icon, t(key as never), run);
				b.dataset.act = name;
				b.toggleClass("is-disabled", !on);
			};
			const kids = sister ? this.placed.get(at.parent)!.kids : [];
			const i = kids.indexOf(id);
			act("edit", "pencil", "infiniteMap.edit", () => this.edit(id));
			act("child", "corner-down-right", "infiniteMap.addChild", () => this.addCard(id, "child"));
			act("sister", "list-plus", "infiniteMap.addSibling", () => this.addCard(id, "sibling"), sister);
			const down = table && o.flow === "down";
			act("up", down ? "arrow-left" : "arrow-up", down ? "infiniteMap.table.left" : "infiniteMap.table.up", () => this.nudge(id, -1), i > 0);
			act("down", down ? "arrow-right" : "arrow-down", down ? "infiniteMap.table.right" : "infiniteMap.table.down", () => this.nudge(id, 1), sister && i < kids.length - 1);
			act("out", "indent-decrease", "infiniteMap.table.out", () => this.shift(id, true), sister && this.placed.get(at.parent)!.parent !== WORLD);
			act("in", "indent-increase", down ? "infiniteMap.table.inLeft" : "infiniteMap.table.in", () => this.shift(id, false), i > 0);
			act("menu", "more-horizontal", "infiniteMap.menu", () => {
				const r = this.bar.getBoundingClientRect();
				this.cardMenu(id, r.left, r.top);
			});
		}
		group("window");
		if (this.host.panesMenu)
			button("layout-panel-left", t("infiniteMap.panes"), () => {
				const r = this.bar.getBoundingClientRect();
				this.host.panesMenu?.(this, { x: r.left, y: r.bottom });
			});
		if (drawerHost.available) button("archive", t("drawer.toggle"), () => drawerHost.toggle());
		button("x", t("infiniteMap.close"), () => this.host.close());
		if (!this.walk) group("views");
		if (!this.walk) button("scan-search", t("infiniteMap.solo.tool"), () => this.setSoloTool(!this.soloTool), this.soloTool);
		if (this.solo) button("map", t("infiniteMap.solo.all"), () => this.showAll());
		if (this.solo && !this.canvas.readonly)
			button("bookmark-plus", t("infiniteMap.views.save"), () => {
				const r = this.bar.getBoundingClientRect();
				this.saveMenu(r.left, r.bottom);
			});
		if (!table && !this.walk) button("list-tree", t("infiniteMap.views.button"), below((x, y) => this.viewsMenu(x, y)), this.viewsMode);
		this.renderArrows();
		if (this.picking) {
			group("picking");
			seg.createSpan({ cls: "opc-imap-hint", text: this.picked.size ? t("infiniteMap.picked", { n: this.picked.size }) : t("infiniteMap.lassoHelp") });
			const sisters = table && this.picked.size > 1 && new Set([...this.picked].map((id) => this.placed.get(id)?.parent)).size === 1 ? this.placed.get([...this.picked][0]!)?.parent : undefined;
			if (sisters && !this.canvas.readonly)
				button("group", t("infiniteMap.table.group.make", { n: this.picked.size }), () => this.groupCards([...this.picked])).dataset.table = "group";
			if (this.picked.size) button("more-horizontal", t("infiniteMap.menu"), () => {
				const first = [...this.picked][0]!;
				const r = this.bar.getBoundingClientRect();
				this.cardMenu(first, r.left, r.bottom);
			});
		}
	}

	/** How many groups are outlined among the children of `id` in the table (tests, tutorial). */
	groupsOf(id: string): number {
		return this.frames.get(id)?.groups.length ?? 0;
	}

	/** Sisters in the table become a group (a sub-group inside one). */
	groupCards(ids: string[]): void {
		const mother = ids[0] ? this.placed.get(ids[0])?.parent : undefined;
		if (!mother || mother === WORLD || !groupSisters(this.ctx, this.canvas, mother, ids)) return;
		this.picked.clear();
		this.renderBar();
		this.boardChanged();
	}

	/** The table's options, beside it, open until closed. */
	private togglePanel(of: "look" | "walk" = this.panelOf): void {
		const other = this.panelOf !== of;
		this.panelOf = of;
		if (this.tablePanel && other) this.drawPanel();
		else if (this.tablePanel) {
			this.tablePanel.remove();
			this.tablePanel = null;
		} else {
			this.tablePanel = this.el.createDiv({ cls: `opc-zg-panel opc-imap-table-panel${this.table ? "" : " opc-imap-look-panel"}` });
			for (const ev of ["pointerdown", "wheel", "click"]) this.tablePanel.addEventListener(ev, (e) => e.stopPropagation());
			this.drawPanel();
		}
		this.renderBar();
	}

	private drawPanel(): void {
		if (!this.tablePanel) return;
		if (!this.table && this.panelOf === "walk") {
			renderWalkPanel(this.tablePanel, {
				t: this.ctx.t,
				options: () => this.walkOptions(),
				set: (patch) => this.setWalkOptions(patch),
				putBack: !this.canvas.readonly && this.walkByHand().length ? () => this.walkPutBack() : null,
				close: () => this.togglePanel(),
			});
			return;
		}
		if (!this.table) {
			const root = this.ctx.data.root(this.canvas).get();
			renderLookPanel(this.tablePanel, {
				t: this.ctx.t,
				look: () => this.mapLook(),
				set: (patch) => this.setLook(patch),
				levels: () => [1, 2, 3, 4, 5].map((d) => levelRatio(root.imapLevels, root.imapRatio, d)),
				setLevels: this.canvas.readonly || this.gridMode() ? null : (v) => this.setLevels(v),
				more: () => {
					const r = this.bar.getBoundingClientRect();
					this.ratioMenu(r.left, r.bottom);
				},
				close: () => this.togglePanel(),
			});
			return;
		}
		renderTablePanel(this.tablePanel, {
			t: this.ctx.t,
			options: () => this.tableOptions(),
			set: (patch) => this.setTable(patch),
			colors: () => this.colorChoices(),
			pick: (now, done) => this.pickHex(now || undefined, done),
			close: () => this.togglePanel(),
		});
	}

	private rootOf(id: string): string {
		let cur = id;
		const seen = new Set<string>();
		while (!seen.has(cur)) {
			seen.add(cur);
			const p = this.placed.get(cur);
			if (!p || p.parent === WORLD) return cur;
			cur = p.parent;
		}
		return cur;
	}

	/** The view now, kept for the Back button (before a jump). */
	private remember(): void {
		if (!this.placed.has(this.cam.anchor)) return;
		const last = this.history[this.history.length - 1];
		if (last && last.anchor === this.cam.anchor && Math.abs(last.cx - this.cam.cx) < 1 && Math.abs(last.cy - this.cam.cy) < 1 && Math.abs(last.z / this.cam.z - 1) < 0.01) return;
		this.history.push({ ...this.cam, ...(this.walk ? { walk: this.walk } : {}) });
		if (this.history.length > 60) this.history.shift();
		this.backButton?.toggleClass("is-disabled", false);
	}

	/** Back to where the view was before the last jump. */
	goBack(): void {
		let cam: (Camera & { walk?: string }) | undefined;
		while ((cam = this.history.pop()) && !(cam.walk ? this.canvas.nodes.has(cam.walk) : this.walk ? this.canvas.nodes.has(cam.anchor) : this.placed.has(cam.anchor)));
		if (cam && this.walk && cam.walk && cam.walk !== this.walk) {
			this.goWalk(cam.walk, false);
			this.backButton?.toggleClass("is-disabled", !this.history.length);
			return;
		}
		if (cam && this.walk && !cam.walk) {
			this.setWalk(null);
			if (!this.placed.has(cam.anchor)) return;
		} else if (cam?.walk && !this.walk) return this.goBack();
		if (cam && !this.placed.has(cam.anchor)) return;
		this.backButton?.toggleClass("is-disabled", !this.history.length);
		if (cam) this.flyToCamera(cam, false);
	}

	/** Glides to a camera given in any card's units. */
	private flyToCamera(target: Camera, keep = true): void {
		if (keep) this.remember();
		const rel = this.rels.get(target.anchor) ?? relative(this.placed, this.cam.anchor, () => true).get(target.anchor);
		if (!rel) return void this.setCamera(target);
		const from = rebase(this.cam, target.anchor, rel);
		this.stopFly();
		const t0 = performance.now();
		const step = () => {
			const t = Math.min(1, (performance.now() - t0) / FLY_MS);
			this.cam = between(from, target, ease(t));
			this.request();
			this.fly = t < 1 ? this.el.win.requestAnimationFrame(step) : null;
		};
		this.fly = this.el.win.requestAnimationFrame(step);
	}

	// ---------- pointer ----------

	private cardAt(x: number, y: number, skip?: ReadonlySet<string>): string | null {
		return this.shownAt(x, y, skip)?.id ?? null;
	}

	/** Also a card's second place in the table (`key`). */
	private shownAt(x: number, y: number, skip?: ReadonlySet<string>): Shown | null {
		// Topmost: the smallest card under the point (children lie over nothing else).
		let best: Shown | null = null;
		for (const s of this.again.length ? [...this.shown, ...this.again] : this.shown) {
			if (skip?.has(s.id)) continue;
			if (x >= s.x && x <= s.x + s.w && y >= s.y && y <= s.y + s.h && (!best || s.w * s.h < best.w * best.h)) best = s;
		}
		return best;
	}

	/** The place in a cell's list under a point: its card, and that place on screen. */
	private againAt(x: number, y: number, skip?: ReadonlySet<string>): { id: string; box: { x: number; y: number; w: number; h: number } } | null {
		if (!this.table) return null;
		const scr = this.screen();
		for (const [id, rel] of this.rels) {
			const strip = this.frames.get(id)?.strip;
			if (!strip) continue;
			const s = onScreen(this.cam, scr, rel);
			for (const slot of strip.slots) {
				const box = { x: s.ox + s.k * slot.x, y: s.oy + s.k * slot.y, w: s.k * slot.w, h: s.k * slot.h };
				if (x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h && !skip?.has(slot.id)) return { id: slot.id, box };
			}
		}
		return null;
	}

	/** The card whose cell is under a point (the table), whatever part of the cell. */
	private cellAt(x: number, y: number, skip?: ReadonlySet<string>): string | null {
		if (!this.table) return null;
		const again = this.againAt(x, y, skip);
		if (again) return again.id;
		const scr = this.screen();
		for (const [id, rel] of this.rels) {
			const c = this.cells.get(id);
			if (!c || skip?.has(id)) continue;
			const s = onScreen(this.cam, scr, rel);
			const x0 = s.ox + s.k * c.x;
			const y0 = s.oy + s.k * c.y;
			if (x >= x0 && x < x0 + s.k * c.w && y >= y0 && y < y0 + s.k * c.h) return id;
		}
		return null;
	}

	private onDown = (e: PointerEvent) => {
		if ((e.target as HTMLElement).closest(".opc-imap-bar, .opc-zg-panel, .opc-color-pop, .opc-imap-editor, .opc-ink-toolbar, .opc-drawing-toolbar, .opc-imap-text")) return;
		if (this.editing) this.editing.input.blur();
		if (e.pointerType === "mouse" && e.button !== 0) return;
		// No emulated mouse after a finger or the pen: it would take the focus from an editor that
		// this tap opens (and select text under the finger).
		if (e.pointerType !== "mouse") e.preventDefault();
		this.stopFly();
		// A release can be lost (the card under the finger redrawn, a menu, a swipe at the screen's
		// edge): a finger kept from then made the next pinch use it, so two fingers moved the map
		// to one side instead of zooming (17 Dec, after a tap on a table entry). The first finger of
		// a new touch drops every other finger, and any press drops pointers no longer down.
		this.dropStalePointers(e);
		this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		this.pointerKinds.set(e.pointerId, e.pointerType);
		const box = this.el.getBoundingClientRect();
		const x = e.clientX - box.left;
		const y = e.clientY - box.top;
		if (this.pointers.size === 2) {
			// Two fingers: pinch and pan; whatever the first one started ends.
			this.endPress();
			const [a, b] = [...this.pointers.values()];
			this.zoomDone = 0;
			this.pinch = { d: Math.max(1, Math.hypot(a!.x - b!.x, a!.y - b!.y)), mx: (a!.x + b!.x) / 2, my: (a!.y + b!.y) / 2 };
			return;
		}
		if (this.pointers.size > 2) return;
		capturePointer(this.el, e.pointerId);
		const reach = e.pointerType === "mouse" ? 13 : 22;
		const fold = this.foldButtons().find((b) => Math.abs(b.x - x) <= Math.max(reach, 14) && Math.abs(b.y - y) <= reach);
		if (fold) {
			this.swallowClick = performance.now() + 300;
			this.toggleFold([fold.id]);
			return;
		}
		const stop = this.stopDots().find((d) => Math.hypot(d.x - x, d.y - y) <= reach);
		if (stop) {
			this.swallowClick = performance.now() + 300;
			this.pointers.delete(e.pointerId);
			this.enterView(stop.id);
			return;
		}
		const kidsDot = this.kidsDots().find((d) => Math.hypot(d.x - x, d.y - y) <= reach);
		if (kidsDot) {
			this.swallowClick = performance.now() + 300;
			this.pointers.delete(e.pointerId);
			this.useKidsDot(kidsDot);
			return;
		}
		const plus = this.plusDots().find((d) => Math.hypot(d.x - x, d.y - y) <= reach);
		if (plus && this.focus) {
			this.press = { kind: "plus", id: e.pointerId, card: this.focus, add: plus.add, dir: plus.dir };
			return;
		}
		const handle = this.picking ? this.scaleHandle() : null;
		if (handle && Math.hypot(handle.box.x + handle.box.w - x, handle.box.y + handle.box.h - y) <= reach) {
			const cx = handle.box.x + handle.box.w / 2;
			const cy = handle.box.y + handle.box.h / 2;
			this.press = { kind: "scale", id: e.pointerId, ids: handle.ids, cx, cy, d0: Math.max(8, Math.hypot(x - cx, y - cy)), box: handle.box, factor: 1 };
			return;
		}
		if (this.picking) {
			const card = this.cardAt(x, y);
			if (card && this.picked.has(card)) {
				// A picked card dragged carries all the picked ones at once (no hold first); held
				// still, its menu opens for all of them.
				const press: Press = { kind: "card", id: e.pointerId, x, y, lastX: x, lastY: y, card, moved: false, type: e.pointerType, timer: 0, held: e.pointerType === "mouse", now: true };
				this.press = press;
				if (e.pointerType !== "mouse") press.timer = this.el.win.setTimeout(() => this.press === press && !press.moved && (press.held = true), HOLD_MS);
				return;
			}
			this.press = { kind: "lasso", id: e.pointerId, points: [{ x, y }] };
			return;
		}
		// Zoom tool: a pen or mouse tap on a card shows only its branch, a tap beside the cards the whole map.
		if (this.soloTool && e.pointerType !== "touch") {
			this.pointers.delete(e.pointerId);
			this.swallowClick = performance.now() + 400;
			const on = this.cardAt(x, y);
			if (on) this.setSolo(on);
			else if (this.solo) this.showAll();
			return;
		}
		if (this.walk && this.walkMoving && !this.canvas.readonly) {
			const s = this.shown.find((v) => v.id === this.cardAt(x, y));
			if (s && this.placed.get(s.id)?.parent === this.walk) {
				this.press = { kind: "place", id: e.pointerId, card: s.id, dx: s.x + s.w / 2 - x, dy: s.y + s.h / 2 - y, at: [0, 0], moved: false };
				return;
			}
		}
		const card = this.cardAt(x, y) ?? (this.table && this.tableOptions().look === "cell" ? this.cellAt(x, y) : null);
		// The pen moves a card's branch at once (fingers pan the view, or hold a card to move it).
		// An entry of a table of children inside the card: held (or with the pen) and moved, it moves in the table.
		const cell = card ? ((e.target as HTMLElement | null)?.closest?.<HTMLElement>(".opc-imap-kids-cell")?.dataset.kid ?? undefined) : undefined;
		const press: Press = { kind: card ? "card" : "pan", id: e.pointerId, x, y, lastX: x, lastY: y, card, moved: false, type: e.pointerType, timer: 0, held: false, now: !!card && e.pointerType === "pen", cell };
		this.press = press;
		if (card && e.pointerType !== "mouse")
			press.timer = this.el.win.setTimeout(() => {
				if (this.press !== press || press.moved) return;
				press.held = true;
				this.el.querySelector(`.opc-imap-card[data-id="${CSS.escape(card)}"]`)?.addClass("is-held");
			}, HOLD_MS);
	};

	private onMove = (e: PointerEvent) => {
		if (!this.pointers.has(e.pointerId)) return;
		this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		const box = this.el.getBoundingClientRect();
		const x = e.clientX - box.left;
		const y = e.clientY - box.top;
		if (this.pinch && this.pointers.size >= 2) {
			const [a, b] = [...this.pointers.values()];
			const d = Math.max(1, Math.hypot(a!.x - b!.x, a!.y - b!.y));
			const mx = (a!.x + b!.x) / 2;
			const my = (a!.y + b!.y) / 2;
			let cam = panBy(this.cam, mx - this.pinch.mx, my - this.pinch.my);
			if (this.walkZoom(d / this.pinch.d)) {
				this.pinch = { d, mx, my };
				return;
			}
			cam = zoomAt(cam, this.screen(), mx - box.left, my - box.top, this.zoomRoom(cam, d / this.pinch.d));
			this.pinch = { d, mx, my };
			this.setCamera(cam);
			return;
		}
		const p = this.press;
		if (!p || p.id !== e.pointerId) return;
		if (p.kind === "lasso") {
			p.points.push({ x, y });
			this.drawOverlay();
			return;
		}
		if (p.kind === "plus") return;
		if (p.kind === "place") {
			const m = this.walk ? this.shown.find((v) => v.id === this.walk) : undefined;
			const q = this.placed.get(p.card);
			const mother = this.walk ? this.placed.get(this.walk) : undefined;
			const me = this.walk ? this.rels.get(this.walk) : undefined;
			if (!q || !mother || !me || (!p.moved && !m)) return;
			const sr = onScreen(this.cam, this.screen(), me);
			const at: [number, number] = [(x + p.dx - sr.ox) / sr.k - mother.w / 2, (y + p.dy - sr.oy) / sr.k - mother.h / 2];
			if (!p.moved && Math.hypot(at[0] - (q.x + (q.w * q.f) / 2 - mother.w / 2), at[1] - (q.y + (q.h * q.f) / 2 - mother.h / 2)) * sr.k < TAP_MOVE) return;
			if (!p.moved) this.carry([p.card]);
			p.moved = true;
			p.at = at;
			this.glide = null;
			q.x = mother.w / 2 + at[0] - (q.w * q.f) / 2;
			q.y = mother.h / 2 + at[1] - (q.h * q.f) / 2;
			q.path = walkWire(mother.w, mother.h, at[0], at[1], q.w * q.f, q.h * q.f);
			this.areas.clear();
			this.request();
			return;
		}
		if (p.kind === "scale") {
			p.factor = Math.min(20, Math.max(0.05, Math.hypot(x - p.cx, y - p.cy) / p.d0));
			this.drawOverlay();
			return;
		}
		if (p.kind === "cell") {
			p.after = this.cellDrop(p.mother, p.kid, e.clientX, e.clientY);
			return;
		}
		if (p.kind === "branch") {
			p.x = x;
			p.y = y;
			p.gone = false;
			if (p.out) return this.drawOverlay();
			const skip = new Set(p.moving.flatMap((id) => [id, ...this.branchOf(id)]));
			// Over another pane: that pane shows where the branch would go there.
			const other = this.host.paneAt?.(e.clientX, e.clientY, this) ?? null;
			if (p.other && p.other !== other) p.other.endCross();
			p.other = other;
			p.cross = other ? other.crossAt(e.clientX, e.clientY, skip) : null;
			p.target = other ? null : this.dropTarget(x, y, skip);
			this.drawOverlay();
			return;
		}
		const far = Math.hypot(x - p.x, y - p.y) > TAP_MOVE;
		if (!p.moved && !far) return;
		if (!p.moved) {
			p.moved = true;
			this.el.win.clearTimeout(p.timer);
			// A held card (finger, pen) or a card dragged with the mouse: its branch moves.
			const canMove = p.kind === "card" && p.card && !this.walk && !this.gridMode() && !this.canvas.readonly && (p.held || p.now || p.type === "mouse") && (!this.kidsCards.has(p.card) || !!p.cell);
			if (canMove && p.cell && this.kidsViews.has(p.card!)) {
				this.el.querySelectorAll(".is-held").forEach((n) => n.removeClass("is-held"));
				this.press = { kind: "cell", id: p.id, mother: p.card!, kid: p.cell, after: undefined };
				this.cards.get(p.card!)?.el.querySelector(`.opc-imap-kids-cell[data-kid="${CSS.escape(p.cell)}"]`)?.addClass("is-moving");
				this.press.after = this.cellDrop(p.card!, p.cell, e.clientX, e.clientY);
				return;
			}
			// Where cards cannot be moved (each at the size of a grid, one card at a time), a card held still goes out to another map.
			const out = !canMove && p.kind === "card" && !!p.card && !this.kidsCards.has(p.card) && !!cardCarryHost.begin && (p.held || (!!p.now && this.picking));
			if (canMove || out) {
				const moving = this.picked.has(p.card!) && this.picked.size > 1 ? this.topPicked() : [p.card!];
				this.el.querySelectorAll(".is-held").forEach((n) => n.removeClass("is-held"));
				this.press = { kind: "branch", id: p.id, card: p.card!, moving, x, y, target: null, ...(out ? { out } : {}) };
				this.el.addClass("is-moving");
				for (const id of moving) for (const b of [id, ...this.branchOf(id)]) this.cards.get(b)?.el.addClass("is-moving");
				this.drawOverlay();
				this.carry(moving);
				return;
			}
		}
		this.setCamera(panBy(this.cam, (x - p.lastX) * navSpeed.k, (y - p.lastY) * navSpeed.k));
		p.lastX = x;
		p.lastY = y;
	};

	private onUp = (e: PointerEvent) => {
		this.pointers.delete(e.pointerId);
		if (this.pointers.size < 2) {
			this.pinch = null;
			if (this.zoomDone === Infinity) this.zoomDone = 0;
		}
		const p = this.press;
		if (!p || p.id !== e.pointerId) return;
		this.press = null;
		const box = this.el.getBoundingClientRect();
		const x = e.clientX - box.left;
		const y = e.clientY - box.top;
		if (p.kind === "lasso") {
			this.finishLasso(p.points, x, y);
			return;
		}
		if (p.kind === "cell") {
			this.endCellDrag(p.mother);
			if (p.after !== undefined) this.reorderKid(this.kidsCards.get(p.mother) ?? p.mother, p.kid, p.after);
			this.swallowClick = performance.now() + 300;
			return;
		}
		if (p.kind === "branch") {
			this.endBranchDrag();
			p.other?.endCross();
			const target = p.other ? p.cross : p.target;
			if (target) this.moveBranches(p.moving, target.card, target.dir, target.after, target.hang, target.spot);
			this.swallowClick = performance.now() + 300;
			return;
		}
		if (p.kind === "place") {
			this.swallowClick = performance.now() + 300;
			if (!p.moved) return this.goWalk(p.card);
			this.startGlide();
			mutate(this.ctx, this.canvas, () => this.placeCard(p.card, p.at));
			this.boardChanged();
			this.drawPanel();
			return;
		}
		if (p.kind === "plus") {
			this.swallowClick = performance.now() + 300;
			this.addCard(p.card, p.add, p.dir);
			return;
		}
		if (p.kind === "scale") {
			this.swallowClick = performance.now() + 300;
			if (Math.abs(p.factor - 1) > 0.01) this.scaleBy(p.ids, p.factor);
			this.drawOverlay();
			return;
		}
		this.el.win.clearTimeout(p.timer);
		this.el.querySelectorAll(".is-held").forEach((n) => n.removeClass("is-held"));
		if (p.moved) {
			this.swallowClick = performance.now() + 300;
			return;
		}
		// A tap beside a card in its cell is a tap on the card.
		if (p.kind === "pan" && this.table) p.card = this.cellAt(x, y);
		// A faded card of the rest of the map: to it.
		const rest = this.walk && !p.card ? this.restAt(x, y) : null;
		if (rest) return this.goWalk(rest);
		if ((p.kind !== "card" && !this.table) || !p.card) {
			// A tap on the background: the "+" buttons go.
			if (this.focus) {
				this.focus = null;
				this.drawOverlay();
				if (this.table) this.renderBar();
			}
			return;
		}
		// A hold without moving: the card's menu.
		if (p.held) return this.cardMenu(p.card, e.clientX, e.clientY);
		// Zoom tool, a finger tap: as the pen's (only its branch), never the camera flying to the card or editing it.
		if (this.soloTool) {
			this.swallowClick = performance.now() + 400;
			this.lastTap = { id: "", at: 0 };
			this.setSolo(p.card);
			return;
		}
		const now = performance.now();
		if (this.lastTap.id === p.card && now - this.lastTap.at < DOUBLE_TAP_MS) {
			this.lastTap = { id: "", at: 0 };
			this.edit(p.card);
			return;
		}
		// A tap on a child shown inside the card (table or grid): to that child.
		const cell = (e.target as HTMLElement | null)?.closest?.<HTMLElement>(".opc-imap-kids-cell");
		const kid = cell?.dataset.kid;
		if (kid && this.placed.has(kid)) {
			this.lastTap = { id: "", at: 0 };
			this.focus = kid;
			this.flyTo(kid);
			return;
		}
		this.lastTap = { id: p.card, at: now };
		if (this.walk && p.card !== this.walk) return this.goWalk(p.card);
		this.focus = p.card;
		if (this.table) this.renderBar();
		this.flyTo(p.card);
	};

	/** Down pointers as the window saw them: a release outside the map still counts. */
	private downIds = new Set<number>();
	private pointerKinds = new Map<number, string>();
	private onWinDown = (e: PointerEvent) => {
		this.downIds.add(e.pointerId);
	};
	private onWinUp = (e: PointerEvent) => {
		this.downIds.delete(e.pointerId);
		const id = e.pointerId;
		// After the map's own handlers: a release they never got still ends the pointer.
		this.el.win.setTimeout(() => {
			if (!this.pointers.has(id) || this.downIds.has(id)) return;
			this.forgetPointer(id);
		}, 0);
	};

	private dropStalePointers(e: PointerEvent): void {
		for (const id of [...this.pointers.keys()]) {
			if (id === e.pointerId) continue;
			const kind = this.pointerKinds.get(id);
			const newTouch = e.pointerType === "touch" && e.isPrimary && kind === "touch";
			if (newTouch || e.pointerType === "pen" || kind === "pen" || !this.downIds.has(id)) this.forgetPointer(id);
		}
	}

	private forgetPointer(id: number): void {
		if (this.press?.id === id) this.endPress();
		this.pointers.delete(id);
		this.pointerKinds.delete(id);
		if (this.pointers.size < 2) this.pinch = null;
	}

	private onCancel = (e: PointerEvent) => {
		this.pointerKinds.delete(e.pointerId);
		this.pointers.delete(e.pointerId);
		if (this.pointers.size < 2) this.pinch = null;
		if (this.press?.id === e.pointerId) this.endPress();
	};

	private endPress(): void {
		const p = this.press;
		if (!p) return;
		if (p.kind === "card" || p.kind === "pan") this.el.win.clearTimeout(p.timer);
		if (p.kind === "branch") this.endBranchDrag();
		if (p.kind === "cell") this.endCellDrag(p.mother);
		this.press = null;
		this.el.querySelectorAll(".is-held").forEach((n) => n.removeClass("is-held"));
		this.drawOverlay();
	}

	private onClick = (e: MouseEvent) => {
		// Links in cards: followed on a real click, never after a drag.
		if (performance.now() < this.swallowClick) {
			e.preventDefault();
			e.stopPropagation();
		}
	};

	private onWheel = (e: WheelEvent) => {
		if ((e.target as HTMLElement).closest(".opc-imap-bar, .opc-zg-panel, .opc-imap-editor, .opc-imap-text")) return;
		e.preventDefault();
		this.stopFly();
		const box = this.el.getBoundingClientRect();
		if (e.ctrlKey || e.metaKey) {
			this.zoomBy(Math.exp(-e.deltaY / 220), e.clientX - box.left, e.clientY - box.top);
			return;
		}
		const k = e.deltaMode === 1 ? 20 : 1;
		this.setCamera(panBy(this.cam, -e.deltaX * k, -e.deltaY * k));
	};

	private onContext = (e: MouseEvent) => {
		e.preventDefault();
		const box = this.el.getBoundingClientRect();
		const card = this.cardAt(e.clientX - box.left, e.clientY - box.top) ?? this.cellAt(e.clientX - box.left, e.clientY - box.top);
		if (card && !(this.press && this.press.kind === "card" && this.press.held)) this.cardMenu(card, e.clientX, e.clientY);
	};

	private onKey = (e: KeyboardEvent) => {
		if (this.editing) return;
		if (this.textView) {
			if (e.key === "Escape" && !(e.target as HTMLElement).closest?.("textarea")) {
				e.preventDefault();
				this.closeText();
			}
			return;
		}
		if (e.key === "Escape") {
			e.preventDefault();
			if (this.picking) this.togglePicking();
			else if (this.walk) this.setWalk(null);
			else this.host.close();
		} else if (e.key === "Backspace") {
			e.preventDefault();
			this.goBack();
		}
		else if (e.key === "PageUp") {
			e.preventDefault();
			if (this.walk) return this.walkBy(-1);
			this.viewOut();
		} else if (e.key === "PageDown") {
			e.preventDefault();
			if (this.walk) return this.walkBy(1);
			this.viewIn();
		}
		else if (e.key.startsWith("Arrow") && !e.altKey && !e.metaKey && !e.ctrlKey) {
			e.preventDefault();
			this.step(e.key.slice(5).toLowerCase() as MapDir);
		}
		else if (e.key === "+" || e.key === "=") this.zoomBy(1.4);
		else if (e.key === "-") this.zoomBy(1 / 1.4);
	};

	// ---------- moving branches ----------

	private branchOf(id: string): string[] {
		const out: string[] = [];
		const stack = [...(this.placed.get(id)?.kids ?? [])];
		while (stack.length) {
			const k = stack.pop()!;
			out.push(k);
			stack.push(...(this.placed.get(k)?.kids ?? []));
		}
		return out;
	}

	/** Picked cards without those inside another picked card's branch (they move with it). */
	private topPicked(): string[] {
		const all = [...this.picked];
		return all.filter((id) => !all.some((o) => o !== id && this.branchOf(o).includes(id)));
	}

	/**
	 * Where a branch dragged to (x, y) would go. Over a card: under it, growing toward the side
	 * nearest the pointer. In the gap before or after a card: beside it, among its siblings (so a
	 * branch can also go up a level, next to its old parent). Near a card: under it.
	 */
	private dropTarget(x: number, y: number, skip: ReadonlySet<string>): DropTarget | null {
		if (this.table) return this.tableTarget(x, y, skip);
		const over = this.cardAt(x, y, skip);
		if (over) return this.childTarget(over, x, y);
		const wire = this.wireTarget(x, y, skip);
		if (wire) return wire;
		const slots = this.slots(skip);
		let best: { slot: Slot; d: number } | null = null;
		for (const slot of slots) {
			const along = slot.across ? y - slot.y : x - slot.x;
			const cross = slot.across ? x - slot.x : y - slot.y;
			if (Math.abs(along) > slot.band || Math.abs(cross) > slot.len / 2 + 10) continue;
			const d = Math.hypot(along, cross / 4);
			if (!best || d < best.d) best = { slot, d };
		}
		const gap = best ? null : this.gapSlot(x, y, skip, slots);
		if (best || gap) {
			const slot = best?.slot ?? gap!;
			const kids = (this.placed.get(slot.parent)?.kids ?? []).filter((k) => !skip.has(k));
			const i = kids.indexOf(slot.ref);
			// Below and on the left the outline runs the other way (clockwise): the place on screen
			// before a card is after it in the outline.
			const first = slot.before !== (slot.dir === "down" || slot.dir === "left");
			return { card: slot.parent, dir: slot.dir, after: first ? (kids[i - 1] ?? null) : slot.ref, slot: { ref: slot.ref, before: slot.before } };
		}
		// Near a card (within its own height) counts too.
		let near: Shown | null = null;
		let dist = Infinity;
		for (const s of this.shown) {
			if (skip.has(s.id)) continue;
			const dx = Math.max(s.x - x, 0, x - (s.x + s.w));
			const dy = Math.max(s.y - y, 0, y - (s.y + s.h));
			const d = Math.hypot(dx, dy);
			if (d < Math.max(30, s.h) && d < dist) {
				dist = d;
				near = s;
			}
		}
		return near ? this.childTarget(near.id, x, y) : null;
	}

	/** The table: over a cell's edge, beside that card among its sisters; over the rest of it, a child of it. */
	private tableTarget(x: number, y: number, skip: ReadonlySet<string>): DropTarget | null {
		// On a card in the list of a cell: into that card.
		const again = this.againAt(x, y, skip);
		if (again) return { card: again.id, dir: "right", spot: { ref: again.id, side: "in", box: again.box }, listed: true };
		const id = this.cellAt(x, y, skip);
		const p = id ? this.placed.get(id) : undefined;
		if (!id || !p) return null;
		const s = onScreen(this.cam, this.screen(), this.rels.get(id)!);
		const c = this.cells.get(id)!;
		const box = { x: s.ox + s.k * c.x, y: s.oy + s.k * c.y, w: s.k * c.w, h: s.k * c.h };
		const { flow } = this.tableOptions();
		const spot = tableDrop(id, box, x, y, p.parent === WORLD ? [] : this.familyGrid(p.parent) ? ["top", "bottom", "left", "right"] : flow === "down" ? ["left", "right"] : ["top", "bottom"]);
		if (spot.side === "in") return { card: id, dir: "right", spot };
		if (spot.side === "group") return { card: p.parent, dir: "right", after: id, spot };
		const kids = (this.placed.get(p.parent)?.kids ?? []).filter((k) => !skip.has(k));
		const first = spot.side === "top" || spot.side === "left";
		return { card: p.parent, dir: "right", after: first ? (kids[kids.indexOf(id) - 1] ?? null) : id, spot };
	}

	/**
	 * Two siblings far apart (a big branch between them): the whole space between their cards is
	 * the place between them, not only the thin band at the end of the first one's branch. Close
	 * to a card (as far as its own height) stays that card's own (a child below or beside it).
	 */
	private gapSlot(x: number, y: number, skip: ReadonlySet<string>, slots: Slot[]): Slot | null {
		const groups = new Map<string, Shown[]>();
		for (const s of this.shown) {
			const p = this.placed.get(s.id);
			if (!p || p.parent === WORLD || skip.has(s.id) || skip.has(p.parent)) continue;
			const key = `${p.parent}|${p.dir}`;
			const list = groups.get(key) ?? [];
			list.push(s);
			groups.set(key, list);
		}
		for (const [key, list] of groups) {
			if (list.length < 2) continue;
			const dir = key.slice(key.lastIndexOf("|") + 1);
			const across = dir === "right" || dir === "left";
			const start = (s: Shown) => (across ? s.y : s.x);
			const size = (s: Shown) => (across ? s.h : s.w);
			list.sort((a, b) => start(a) - start(b));
			const at = across ? y : x;
			const side = across ? x : y;
			for (let i = 0; i + 1 < list.length; i++) {
				const a = list[i]!;
				const b = list[i + 1]!;
				const lo = start(a) + size(a) + Math.max(30, a.h);
				const hi = start(b) - Math.max(30, b.h);
				if (at <= lo || at >= hi) continue;
				const from = Math.min(across ? a.x : a.y, across ? b.x : b.y) - 10;
				const to = Math.max(across ? a.x + a.w : a.y + a.h, across ? b.x + b.w : b.y + b.h) + 10;
				if (side < from || side > to) continue;
				return slots.find((sl) => sl.ref === a.id && !sl.before) ?? null;
			}
		}
		return null;
	}

	private childTarget(id: string, x: number, y: number): DropTarget {
		const s = this.shown.find((v) => v.id === id)!;
		const nx = (x - (s.x + s.w / 2)) / Math.max(1, s.w / 2);
		const ny = (y - (s.y + s.h / 2)) / Math.max(1, s.h / 2);
		let dir: MapDir = Math.abs(nx) >= Math.abs(ny) ? (nx >= 0 ? "right" : "left") : ny >= 0 ? "down" : "up";
		// The side the card's own connector comes in from is not a place: a branch there would sit
		// over that connector. Up or down (left or right) beside it instead, by the pointer.
		if (dir === this.backSide(id)) dir = dir === "left" || dir === "right" ? (ny >= 0 ? "down" : "up") : nx >= 0 ? "right" : "left";
		return { card: id, dir };
	}

	/** The side of a card its connector from the parent comes in on (null for a root). */
	private backSide(id: string): MapDir | null {
		const p = this.placed.get(id);
		if (!p || p.parent === WORLD) return null;
		return OPPOSITE_DIR[p.dir];
	}

	/**
	 * The places between siblings on screen: before and after every card that has a parent, in the
	 * gap beside its branch. `across`: siblings stacked top to bottom (the slot is a horizontal bar).
	 */
	private slots(skip: ReadonlySet<string>): Slot[] {
		const out: Slot[] = [];
		for (const s of this.shown) {
			const p = this.placed.get(s.id);
			if (!p || p.parent === WORLD || skip.has(s.id) || skip.has(p.parent) || Math.max(s.w, s.h) < 12) continue;
			const k = s.sr.k;
			const gap = (crossGap(p.f) * k) / Math.max(1e-9, p.f);
			const band = Math.max(9, gap / 2 + 2);
			const across = p.dir === "right" || p.dir === "left";
			if (across) {
				const x = s.x + s.w / 2;
				out.push({ ref: s.id, before: true, parent: p.parent, dir: p.dir, across, x, y: s.y + p.sub.minY * k - gap / 2, len: s.w, band });
				out.push({ ref: s.id, before: false, parent: p.parent, dir: p.dir, across, x, y: s.y + p.sub.maxY * k + gap / 2, len: s.w, band });
			} else {
				const y = s.y + s.h / 2;
				out.push({ ref: s.id, before: true, parent: p.parent, dir: p.dir, across, x: s.x + p.sub.minX * k - gap / 2, y, len: s.h, band });
				out.push({ ref: s.id, before: false, parent: p.parent, dir: p.dir, across, x: s.x + p.sub.maxX * k + gap / 2, y, len: s.h, band });
			}
		}
		return out;
	}

	/** Cards dragged here may go to another map: over it, no place shows in this one. */
	private carry(ids: readonly string[]): void {
		const press = this.press;
		if (!press) return;
		cardCarryHost.begin?.(
			{ canvas: this.canvas, ids },
			{
				el: this.el,
				pointerId: press.id,
				away: () => {
					if (press.kind !== "branch") return;
					press.other?.endCross();
					press.other = null;
					press.target = null;
					press.cross = null;
					press.gone = true;
					this.drawOverlay();
				},
			},
		);
	}

	private endBranchDrag(): void {
		this.el.removeClass("is-moving");
		this.el.querySelectorAll(".opc-imap-card.is-moving").forEach((n) => n.removeClass("is-moving"));
		this.drawOverlay();
	}

	/**
	 * Moves branches under `target`, growing toward `dir`: re-linked on the board (one undo step,
	 * the grid's own paste), placed among the target's children after `after` (by default after
	 * those growing up or left first: the outline reads them first). Branches that stay under the
	 * same card only change places. With the setting on, a branch that changes level takes the size
	 * of the cards already there.
	 */
	private moveBranches(ids: string[], target: string, dir: MapDir, after?: string | null, hang?: Hang, spot?: TableSpot): void {
		// Onto a table card: a child of its card; a table card itself never moves.
		target = this.kidsCards.get(target) ?? target;
		ids = ids.filter((id) => !this.kidsCards.has(id));
		if (after && this.kidsCards.has(after)) after = null;
		const parent = this.canvas.nodes.get(target);
		if (!parent || !ids.length) return;
		const cards = ids.filter((id) => id !== target && !this.branchOf(id).includes(target));
		if (!cards.length) return void new Notice(this.ctx.t("infiniteMap.cannotMove"));
		const moving = new Set(cards);
		const siblings = (this.placed.get(target)?.kids ?? []).filter((k) => !moving.has(k)).map((k) => ({ id: k, dir: this.items.get(k)?.dir ?? "right" }));
		const first = after !== undefined ? after : afterForDir(siblings, dir);
		const inherited = this.items.get(target)?.dir ?? shapeBase(this.shape());
		// Children spread toward several ways (a layout, many children): moving one from a branch to
		// another keeps every other where it is (a branch of 3 up becomes 4, the one beside it 2).
		const spread = new Set([...siblings.map((x) => x.dir), dir]).size > 1;
		const mapDir = !spread && dir === inherited && this.placed.get(target)?.parent !== WORLD ? undefined : dir;
		const keepSiblings = () => {
			if (!spread) return;
			for (const sib of siblings) {
				const n = this.canvas.nodes.get(sib.id);
				if (n && !this.ctx.data.node(n).get().mapDir) this.ctx.data.node(n).set({ mapDir: sib.dir });
			}
		};
		const size = this.adoptScale(target, moving, first);
		// A branch that turns (hung across a connector, or moved to another side) turns whole: the
		// cards in it that grow their own way turn by as much.
		const turns = new Map(cards.map((id) => [id, turnOf(this.items.get(id)?.dir ?? dir, dir)]));
		const turnBranch = (id: string) => {
			const turn = turns.get(id) ?? 0;
			if (!turn) return;
			for (const k of this.branchOf(id)) {
				const node = this.canvas.nodes.get(k);
				const own = node ? this.ctx.data.node(node).get().mapDir : undefined;
				if (node && own) this.ctx.data.node(node).set({ mapDir: turned(own, turn) });
			}
		};
		const place = (moved: CanvasNodeLike[], resize: boolean) => {
			if (this.table) {
				// The table has no directions or branch sizes: the map's own stay as they are; a
				// card under another mother starts there as any new one.
				let prev = first;
				for (const n of moved) {
					if (resize) this.ctx.data.node(n).set({ mapDir: undefined, mapHang: undefined, mapScale: undefined });
					recordChild(this.ctx, this.canvas, parent, n, prev);
					prev = n.id;
				}
				tableMove(this.ctx, this.canvas, target, moved.map((n) => n.id), spot, this.familyGrid(target));
				return;
			}
			keepSiblings();
			let prev = first;
			for (const [i, n] of moved.entries()) {
				turnBranch(n.id);
				// Only the first card hangs there; the others follow it as siblings.
				this.ctx.data.node(n).set({ mapDir: hang && i > 0 ? dir : mapDir, mapHang: i === 0 ? hang : undefined });
				if (resize && size !== null) this.ctx.data.node(n).set({ mapScale: Math.abs(size - 1) < 1e-6 ? undefined : size });
				recordChild(this.ctx, this.canvas, parent, n, prev);
				prev = n.id;
			}
			// From elsewhere: in the grids too, in the group of the card it comes after.
			if (spot) tableMove(this.ctx, this.canvas, target, moved.map((n) => n.id), spot, false);
			else if (resize && first) keepBeside(this.ctx, this.canvas, moved.map((n) => n.id), first);
		};
		if (cards.every((id) => this.placed.get(id)?.parent === target)) {
			// Same parent: only the order and the direction change.
			const nodes = cards.map((id) => this.canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n);
			mutate(this.ctx, this.canvas, () => place(nodes, false));
		} else {
			const placed = pasteClip(this.ctx, this.canvas, { canvas: this.canvas, ids: cards, cut: true }, parent, true, null, (moved) => place(moved, true));
			if (!placed.length) return void new Notice(this.ctx.t("infiniteMap.cannotMove"));
		}
		this.picked.clear();
		this.renderBar();
		this.boardChanged();
	}

	/**
	 * The size a card takes under `parent` (setting on): that of the sibling beside it, else of the
	 * parent's other children, else the parent's own (a level the size of the one above it). Null:
	 * it keeps its own.
	 */
	private adoptScale(parent: string, exclude: ReadonlySet<string>, beside?: string | null): number | null {
		if (!this.host.settings().adoptSize || this.gridMode()) return null;
		const pp = this.placed.get(parent);
		if (!pp) return null;
		const kid = beside && !exclude.has(beside) && pp.kids.includes(beside) ? beside : pp.kids.find((k) => !exclude.has(k));
		if (kid) return this.items.get(kid)?.f ?? null;
		return pp.parent === WORLD ? null : (this.items.get(parent)?.f ?? null);
	}

	/** The "+" buttons beside the card last tapped: a child where its children grow, a sibling after it. */
	/**
	 * Collapse buttons: on the edge of a card with children, on the side they grow to (always on a
	 * collapsed card, with the number of cards it hides; on the tapped card otherwise). They sit on
	 * the edge, the "+" dots past it, so the two never cover each other.
	 */
	private foldButtons(): { id: string; x: number; y: number; count: number | null }[] {
		if (this.walk || this.picking || this.inking || this.editing || this.canvas.readonly || this.press?.kind === "branch") return [];
		const out: { id: string; x: number; y: number; count: number | null }[] = [];
		for (const s of this.shown) {
			if (!s.dom || !this.parents.has(s.id)) continue;
			const f = this.folded.get(s.id);
			if (!f && this.focus !== s.id) continue;
			const p = this.placed.get(s.id);
			const kid = p?.kids[0] ? this.placed.get(p.kids[0]) : undefined;
			const dir: MapDir = f?.dir ?? kid?.dir ?? "right";
			const [x, y] = dir === "right" ? [s.x + s.w, s.y + s.h / 2] : dir === "left" ? [s.x, s.y + s.h / 2] : dir === "up" ? [s.x + s.w / 2, s.y] : [s.x + s.w / 2, s.y + s.h];
			out.push({ id: s.id, x, y, count: f ? f.count : null });
		}
		return out;
	}

	/** Collapses or expands the branches of `ids` (all collapse unless all are collapsed already). */
	toggleFold(ids: string[]): void {
		const nodes = ids.map((id) => this.canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n && this.parents.has(n.id));
		if (!nodes.length) return;
		const value = !nodes.every((n) => this.ctx.data.node(n).get().collapsed);
		mutate(this.ctx, this.canvas, () => {
			for (const n of nodes) this.ctx.data.node(n).set({ collapsed: value });
		});
		for (const n of nodes) this.ctx.events.emit(value ? "branch-collapsed" : "branch-expanded", n);
		this.boardChanged();
	}

	/** The text highlighter or text color tool is on here. */
	isMarking(): boolean {
		return this.marking !== null;
	}

	/** Whether the branch of `id` is collapsed here (tests, tutorial). */
	isFolded(id: string): boolean {
		return this.folded.has(id);
	}

	private plusDots(): PlusDot[] {
		const id = this.focus;
		// One card at a time: cards all round, so the "+" are in the bar.
		if (!id || this.walk || this.picking || this.inking || this.editing || this.gridMode() || this.canvas.readonly || this.press?.kind === "branch") return [];
		const s = this.shown.find((v) => v.id === id && v.dom);
		const p = this.placed.get(id);
		const node = this.canvas.nodes.get(id);
		if (!s || !p || !node || nodeType(node) === "group") return [];
		const kid = p.kids[0] ? this.placed.get(p.kids[0]) : undefined;
		const sibDir: MapDir | null = p.parent === WORLD ? null : p.dir === "right" || p.dir === "left" ? "down" : "right";
		let childDir: MapDir = this.table ? this.tableOptions().flow : kid?.dir ?? (p.parent === WORLD ? shapeBase(this.shape()) : p.dir);
		// Children moved to the siblings' side (a child hung below a card of a branch growing right):
		// the new child goes on with the branch's own way, so the two "+" never share a side (5 Dec).
		let turned: MapDir | undefined;
		if (sibDir && childDir === sibDir) {
			turned = p.dir !== sibDir ? p.dir : shapeBase(this.shape()) !== sibDir ? shapeBase(this.shape()) : childDir;
			if (turned === childDir) turned = undefined;
			else childDir = turned;
		}
		const clash = sibDir === childDir;
		const at = (dir: MapDir, along: number): [number, number] => {
			// Past the collapse button, which sits on the card's edge.
			const o = this.parents.has(id) ? 26 : 20;
			if (dir === "right") return [s.x + s.w + o, s.y + s.h * along];
			if (dir === "left") return [s.x - o, s.y + s.h * along];
			if (dir === "up") return [s.x + s.w * along, s.y - o];
			return [s.x + s.w * along, s.y + s.h + o];
		};
		const [cx, cy] = at(childDir, clash ? 0.3 : 0.5);
		const out: PlusDot[] = [{ add: "child", x: cx, y: cy, ...(turned ? { dir: turned } : {}) }];
		if (sibDir) {
			const [sx, sy] = at(sibDir, clash ? 0.7 : 0.5);
			out.push({ add: "sibling", x: sx, y: sy });
		}
		return out;
	}

	/**
	 * The indicators above a tapped card about its children (17 Dec 21:40): over its top-right
	 * corner the table sign turns the children into a table at once, and once there is one the
	 * same place undoes it; just left of it the grid sign (or the table sign, when a grid shows).
	 * A child of a table has a sign over its top-left corner that goes back to its table.
	 */
	private kidsDots(): { kind: KidsDot; mother: string; x: number; y: number }[] {
		return this.table ? this.familySigns() : this.cardKidsDots();
	}

	/** A table of rows: on each family of children big enough on screen, the sign that shows it as a grid and back, at the end of its title (or its corner), always in view. */
	private familySigns(): { kind: KidsDot; mother: string; x: number; y: number }[] {
		const o = this.tableOptions();
		if (o.kids !== "rows" || !o.signs || this.picking || this.inking || this.editing || this.press?.kind === "branch") return [];
		const scr = this.screen();
		const out: { kind: KidsDot; mother: string; x: number; y: number }[] = [];
		for (const [mother, rel] of this.rels) {
			const f = this.frames.get(mother);
			// One child alone is the same either way.
			if (!f || (this.placed.get(mother)?.kids.length ?? 0) < 2) continue;
			const s = onScreen(this.cam, scr, rel);
			const x0 = Math.max(0, s.ox + s.k * f.x);
			const y0 = Math.max(0, s.oy + s.k * f.y);
			const x1 = Math.min(scr.W, s.ox + s.k * (f.x + f.w));
			const y1 = Math.min(scr.H, s.oy + s.k * (f.y + f.h));
			// On a small family the sign would lie on a card and take its taps.
			if (Math.min(x1 - x0, y1 - y0) < 34 || (x1 - x0) * (y1 - y0) < 12000) continue;
			const title = s.oy + s.k * f.y >= 0 ? s.k * f.title : 0;
			out.push({ kind: f.grid ? "rows" : "grid", mother, x: x1 - 18, y: y0 + Math.max(18, title / 2) });
		}
		return out;
	}

	private cardKidsDots(): { kind: KidsDot; mother: string; x: number; y: number }[] {
		const id = this.focus;
		if (!id || this.table || this.walk || this.picking || this.inking || this.editing || this.gridMode() || this.press?.kind === "branch") return [];
		const s = this.shown.find((v) => v.id === id && v.dom);
		if (!s) return [];
		const out: { kind: KidsDot; mother: string; x: number; y: number }[] = [];
		const parent = this.placed.get(id)?.parent;
		if (parent && this.kidsCards.has(parent)) out.push({ kind: "back", mother: parent, x: s.x - 4, y: s.y - 18 });
		if (this.canvas.readonly) return out;
		const mother = this.kidsCards.get(id) ?? id;
		if (!this.parents.has(mother) || this.folded.has(mother)) return out;
		const node = this.canvas.nodes.get(mother);
		const show = node ? this.ctx.data.node(node).get().mapKidsShow : undefined;
		const x = s.x + s.w + 4;
		const y = s.y - 18;
		out.push({ kind: show ? "plain" : "table", mother, x, y });
		out.push({ kind: show === "grid" ? "table" : "grid", mother, x: x - 28, y });
		return out;
	}

	/** What a children's indicator does: a table, a grid, back to branches, or back to the table. */
	private useKidsDot(d: { kind: KidsDot; mother: string }): void {
		if (this.table) return this.toggleFamily(d.mother);
		if (d.kind === "back") {
			this.focus = d.mother;
			this.flyTo(d.mother);
			return;
		}
		const show = d.kind === "table" || d.kind === "grid" ? d.kind : undefined;
		this.setKids([d.mother], { mapKidsShow: show });
		// The tapped card stays the one in focus (the table card goes when the table does).
		if (!show && this.focus && this.kidsCards.has(this.focus)) this.focus = d.mother;
	}

	private kidsItems(m: Menu, mothers: string[]): void {
		const t = this.ctx.t;
		const one = mothers.length === 1 ? this.canvas.nodes.get(mothers[0]!) : undefined;
		const x = one ? this.ctx.data.node(one).get() : undefined;
		m.addItem((i) => i.setTitle(t("infiniteMap.kids.asMap")).setChecked(!!one && !x?.mapKidsShape).onClick(() => this.setKids(mothers, { mapKidsShape: undefined })));
		for (const s of MENU_SHAPES) m.addItem((i) => i.setTitle(t(`infiniteMap.shape.${s}` as never)).setChecked(x?.mapKidsShape === s).onClick(() => this.setKids(mothers, { mapKidsShape: s })));
		m.addSeparator();
		m.addItem((i) => i.setTitle(t("infiniteMap.kids.inside.none")).setChecked(!!one && !x?.mapKidsShow).onClick(() => this.setKids(mothers, { mapKidsShow: undefined })));
		m.addItem((i) => i.setTitle(t("infiniteMap.kids.inside.table")).setIcon("table").setChecked(x?.mapKidsShow === "table").onClick(() => this.setKids(mothers, { mapKidsShow: "table" })));
		m.addItem((i) => i.setTitle(t("infiniteMap.kids.inside.grid")).setIcon("layout-grid").setChecked(x?.mapKidsShow === "grid").onClick(() => this.setKids(mothers, { mapKidsShow: "grid" })));
	}

	/** Free resizing: the picked cards (not roots) on screen, their frame and its corner handle. */
	private scaleHandle(): { ids: string[]; box: { x: number; y: number; w: number; h: number } } | null {
		if (this.table || !this.picking || !this.picked.size || this.gridMode() || this.canvas.readonly) return null;
		const ids = this.sizable([...this.picked]);
		let minX = Infinity;
		let minY = Infinity;
		let maxX = -Infinity;
		let maxY = -Infinity;
		for (const id of ids) {
			const s = this.shown.find((v) => v.id === id);
			if (!s) continue;
			minX = Math.min(minX, s.x);
			minY = Math.min(minY, s.y);
			maxX = Math.max(maxX, s.x + s.w);
			maxY = Math.max(maxY, s.y + s.h);
		}
		if (!ids.length || !Number.isFinite(minX)) return null;
		return { ids, box: { x: minX - 6, y: minY - 6, w: maxX - minX + 12, h: maxY - minY + 12 } };
	}

	/** The cards of a selection that have a size of their own to change: not first cards; a table stands for its entries. */
	private sizable(ids: string[]): string[] {
		const all = ids.flatMap((id) => (this.kidsCards.has(id) ? (this.placed.get(id)?.kids ?? []) : [id]));
		return [...new Set(all)].filter((id) => {
			const p = this.placed.get(id);
			return p && p.parent !== WORLD;
		});
	}

	/** A card's own size against its mother's (what `mapScale` keeps), also under a table card. */
	private ownScale(id: string): number {
		const n = this.canvas.nodes.get(id);
		const p = this.placed.get(id);
		// In a sector the layout itself chose it.
		if (p?.smooth) return p.f;
		return clampScale((n ? this.ctx.data.node(n).get().mapScale : undefined) ?? this.levelScale(id));
	}

	/** A card's size against its mother's when it has none of its own: its generation's, else the map's. */
	private levelScale(id: string): number {
		const r = this.ctx.data.root(this.canvas).get();
		return levelRatio(r.imapLevels, r.imapRatio, this.depths.get(id) ?? 1);
	}

	private writeScale(id: string, f: number): void {
		const n = this.canvas.nodes.get(id);
		const v = clampScale(f);
		// Without a size of its own a card takes the map's, which is not always 100%.
		const plain = this.levelScale(id) === 1 && Math.abs(v - 1) < 1e-4 && !(this.organic() && this.sectors() !== "off");
		if (n) this.ctx.data.node(n).set({ mapScale: plain ? undefined : v });
	}

	/**
	 * Selected cards made `factor` times as big, and only they: a card's size is against its
	 * mother's, so a card under a selected one, not selected itself, is written the other way
	 * round and stays as big as it was (28 Dec: whole branches shrank with a few selected cards).
	 */
	private scaleBy(ids: string[], factor: number): void {
		const picked = new Set(this.sizable(ids));
		const next = new Map<string, number>();
		for (const id of picked) next.set(id, this.ownScale(id) * (picked.has(this.motherOf(id)) ? 1 : factor));
		for (const id of picked) for (const k of this.tree.kids(id)) if (!picked.has(k)) next.set(k, this.ownScale(k) / factor);
		mutate(this.ctx, this.canvas, () => {
			for (const [id, f] of next) this.writeScale(id, f);
		});
		this.boardChanged();
	}

	/** The card a card is a child of (past the table card it may be shown under). */
	private motherOf(id: string): string {
		const p = this.placed.get(id)?.parent ?? WORLD;
		return this.kidsCards.get(p) ?? p;
	}

	/** Chosen with the lasso: a size then goes to those cards alone, not to their branches. */
	private bySelection(ids: string[]): boolean {
		return this.picking && ids.length > 1 && ids.every((id) => this.picked.has(id));
	}

	// ---------- the overlay: lasso, drop indicators ----------

	private drawOverlay(): void {
		const svg = this.overlay;
		svg.empty();
		const p = this.press;
		if (p?.kind === "lasso" && p.points.length > 1) {
			const line = svg.createSvg("polyline", { cls: "opc-imap-lasso" });
			line.setAttribute("points", p.points.map((q) => `${q.x},${q.y}`).join(" "));
		}
		// Picked cards: a frame round each, drawn over the map (17 Dec 22:52: a card's own border is
		// drawn as an outline, which hid the picked outline, so 16 picked cards looked like one).
		for (const sh of [...this.shown, ...this.again]) {
			if (!this.picked.has(sh.id)) continue;
			const r = svg.createSvg("rect", { cls: "opc-imap-picked" });
			r.setAttribute("x", String(sh.x - 5));
			r.setAttribute("y", String(sh.y - 5));
			r.setAttribute("width", String(sh.w + 10));
			r.setAttribute("height", String(sh.h + 10));
			r.setAttribute("rx", "6");
		}
		const drag = p?.kind === "branch" && !p.other && !p.gone ? { x: p.x, y: p.y, target: p.target, skip: new Set(p.moving.flatMap((id) => [id, ...this.branchOf(id)])) } : this.crossing;
		if (drag) {
			const p = drag;
			const ghost = svg.createSvg("circle", { cls: "opc-imap-ghost" });
			ghost.setAttribute("cx", String(p.x));
			ghost.setAttribute("cy", String(p.y));
			ghost.setAttribute("r", "10");
			// The places between siblings near the pointer; the one taken is a bar.
			const skip = p.skip;
			const cut = p.target?.spot;
			if (cut) {
				const on = this.el.getBoundingClientRect();
				this.signs.show(this.el.doc, { ...cut.box, x: cut.box.x + on.left, y: cut.box.y + on.top }, cut.side, !this.topCard(cut.ref) && !this.kidsCards.has(cut.ref) && !p.target!.listed);
			} else this.signs.clear();
			if (cut) {
				const b = cut.box;
				const bar = svg.createSvg("rect", { cls: isBeside(cut.side) ? "opc-imap-table-bar" : "opc-imap-drop-card", attr: { "data-side": cut.side } });
				const flat = cut.side === "top" || cut.side === "bottom";
				const at = !isBeside(cut.side) ? [b.x + 3, b.y + 3, b.w - 6, b.h - 6] : flat ? [b.x, (cut.side === "top" ? b.y : b.y + b.h) - 3, b.w, 6] : [(cut.side === "left" ? b.x : b.x + b.w) - 3, b.y, 6, b.h];
				["x", "y", "width", "height"].forEach((k, i) => bar.setAttribute(k, String(i > 1 ? Math.max(1, at[i]!) : at[i]!)));
			}
			if (!this.table) for (const slot of this.slots(skip)) {
				const on = p.target?.slot && p.target.slot.ref === slot.ref && p.target.slot.before === slot.before;
				if (on) {
					const bar = svg.createSvg("line", { cls: "opc-imap-slot-bar" });
					const half = Math.max(14, slot.len / 2);
					bar.setAttribute("x1", String(slot.across ? slot.x - half : slot.x));
					bar.setAttribute("x2", String(slot.across ? slot.x + half : slot.x));
					bar.setAttribute("y1", String(slot.across ? slot.y : slot.y - half));
					bar.setAttribute("y2", String(slot.across ? slot.y : slot.y + half));
				} else if (Math.hypot(slot.x - p.x, slot.y - p.y) < 260) {
					const dot = svg.createSvg("circle", { cls: "opc-imap-slot" });
					dot.setAttribute("cx", String(slot.x));
					dot.setAttribute("cy", String(slot.y));
					dot.setAttribute("r", "4");
				}
			}
			const wire = p.target?.wire;
			if (wire) {
				// The piece of connector taken, and the two sides: the lit one is where the branch goes.
				const seg = svg.createSvg("line", { cls: "opc-imap-wire-on" });
				seg.setAttribute("x1", String(wire.x1));
				seg.setAttribute("y1", String(wire.y1));
				seg.setAttribute("x2", String(wire.x2));
				seg.setAttribute("y2", String(wire.y2));
				for (const side of [true, false]) {
					const off = side ? -18 : 18;
					const cx = wire.flat ? wire.x : wire.x + off;
					const cy = wire.flat ? wire.y + off : wire.y;
					const on = side === wire.before;
					if (on) {
						const stub = svg.createSvg("line", { cls: "opc-imap-wire-stub" });
						stub.setAttribute("x1", String(wire.x));
						stub.setAttribute("y1", String(wire.y));
						stub.setAttribute("x2", String(cx));
						stub.setAttribute("y2", String(cy));
					}
					const dot = svg.createSvg("circle", { cls: on ? ["opc-imap-drop-dot", "is-on"] : "opc-imap-drop-dot" });
					dot.setAttribute("cx", String(cx));
					dot.setAttribute("cy", String(cy));
					dot.setAttribute("r", on ? "9" : "6");
				}
			}
			const t = p.target && !cut && !p.target.slot && !wire ? this.shown.find((s) => s.id === p.target!.card) : null;
			if (t && p.target) {
				const frame = svg.createSvg("rect", { cls: "opc-imap-drop-card" });
				frame.setAttribute("x", String(t.x - 3));
				frame.setAttribute("y", String(t.y - 3));
				frame.setAttribute("width", String(t.w + 6));
				frame.setAttribute("height", String(t.h + 6));
				frame.setAttribute("rx", "6");
				// The four places around it; the one taken is lit.
				const back = this.backSide(t.id);
				for (const dir of DIRS) {
					if (dir === back) continue;
					const [cx, cy] = dir === "right" ? [t.x + t.w + 22, t.y + t.h / 2] : dir === "left" ? [t.x - 22, t.y + t.h / 2] : dir === "up" ? [t.x + t.w / 2, t.y - 22] : [t.x + t.w / 2, t.y + t.h + 22];
					const dot = svg.createSvg("circle", { cls: dir === p.target.dir ? ["opc-imap-drop-dot", "is-on"] : "opc-imap-drop-dot" });
					dot.setAttribute("cx", String(cx));
					dot.setAttribute("cy", String(cy));
					dot.setAttribute("r", dir === p.target.dir ? "11" : "7");
				}
			}
		}
		else this.signs.clear();
		for (const b of this.foldButtons()) {
			const g = svg.createSvg("g", { cls: b.count !== null ? ["opc-imap-fold", "is-folded"] : "opc-imap-fold" });
			const w = b.count !== null ? Math.max(20, 10 + String(b.count).length * 7) : 20;
			const r = g.createSvg("rect");
			r.setAttribute("x", String(b.x - w / 2));
			r.setAttribute("y", String(b.y - 10));
			r.setAttribute("width", String(w));
			r.setAttribute("height", "20");
			r.setAttribute("rx", "10");
			if (b.count !== null) {
				const tx = g.createSvg("text");
				tx.setAttribute("x", String(b.x));
				tx.setAttribute("y", String(b.y + 4));
				tx.setAttribute("text-anchor", "middle");
				tx.textContent = String(b.count);
			} else {
				const minus = g.createSvg("path");
				minus.setAttribute("d", `M${b.x - 5} ${b.y}H${b.x + 5}`);
			}
		}
		for (const d of this.stopDots()) {
			const g = svg.createSvg("g", { cls: "opc-imap-stop-dot" });
			const to = viewOf(this.views(), d.id);
			if (to) g.createSvg("title").textContent = this.ctx.t("infiniteMap.views.link", { name: this.viewName(to) });
			const c = g.createSvg("circle");
			c.setAttribute("cx", String(d.x));
			c.setAttribute("cy", String(d.y));
			c.setAttribute("r", "9");
			// Two links of a chain: another saved view starts here.
			const path = g.createSvg("path");
			path.setAttribute("d", `M${d.x - 1} ${d.y - 2.5}H${d.x - 3}a2.5 2.5 0 0 0 0 5H${d.x - 1}M${d.x + 1} ${d.y - 2.5}H${d.x + 3}a2.5 2.5 0 0 1 0 5H${d.x + 1}M${d.x - 2} ${d.y}H${d.x + 2}`);
		}
		for (const kd of this.kidsDots()) {
			const g = svg.createSvg("g", { cls: ["opc-imap-kids-dot", `is-${kd.kind}`], attr: { "data-kind": kd.kind } });
			g.createSvg("title").textContent = this.ctx.t(`infiniteMap.kids.dot.${kd.kind}` as never);
			const c = g.createSvg("circle");
			c.setAttribute("cx", String(kd.x));
			c.setAttribute("cy", String(kd.y));
			c.setAttribute("r", "11");
			const { x, y } = kd;
			const path = g.createSvg("path");
			// table: a frame with a header line and a column line; grid: four boxes; plain: a cross
			// (back to branches); back: an arrow up into a small table.
			const d =
				kd.kind === "table"
					? `M${x - 6} ${y - 5}H${x + 6}V${y + 5}H${x - 6}ZM${x - 6} ${y - 1.5}H${x + 6}M${x} ${y - 5}V${y + 5}`
					: kd.kind === "grid"
						? `M${x - 6} ${y - 6}h5v5h-5ZM${x + 1} ${y - 6}h5v5h-5ZM${x - 6} ${y + 1}h5v5h-5ZM${x + 1} ${y + 1}h5v5h-5Z`
						: kd.kind === "rows"
							? `M${x - 6} ${y - 5}H${x + 6}M${x - 6} ${y}H${x + 6}M${x - 6} ${y + 5}H${x + 6}`
						: kd.kind === "plain"
							? `M${x - 4.5} ${y - 4.5}L${x + 4.5} ${y + 4.5}M${x + 4.5} ${y - 4.5}L${x - 4.5} ${y + 4.5}`
							: `M${x} ${y + 6}V${y - 5}M${x - 4} ${y - 1}L${x} ${y - 5}L${x + 4} ${y - 1}`;
			path.setAttribute("d", d);
		}
		for (const d of this.plusDots()) {
			const g = svg.createSvg("g", { cls: d.add === "sibling" ? ["opc-imap-plus", "is-sibling"] : "opc-imap-plus" });
			const c = g.createSvg("circle");
			c.setAttribute("cx", String(d.x));
			c.setAttribute("cy", String(d.y));
			c.setAttribute("r", "11");
			const plus = g.createSvg("path");
			plus.setAttribute("d", `M${d.x - 5} ${d.y}H${d.x + 5}M${d.x} ${d.y - 5}V${d.y + 5}`);
		}
		const handle = this.scaleHandle();
		if (handle) {
			const sc = p?.kind === "scale" ? p : null;
			const f = sc?.factor ?? 1;
			const b = handle.box;
			const w = b.w * f;
			const h = b.h * f;
			const x = sc ? b.x + b.w / 2 - w / 2 : b.x;
			const y = sc ? b.y + b.h / 2 - h / 2 : b.y;
			const frame = svg.createSvg("rect", { cls: "opc-imap-scale-box" });
			frame.setAttribute("x", String(x));
			frame.setAttribute("y", String(y));
			frame.setAttribute("width", String(w));
			frame.setAttribute("height", String(h));
			const knob = svg.createSvg("rect", { cls: "opc-imap-scale-handle" });
			knob.setAttribute("x", String(x + w - 9));
			knob.setAttribute("y", String(y + h - 9));
			knob.setAttribute("width", "18");
			knob.setAttribute("height", "18");
			knob.setAttribute("rx", "4");
			if (sc) {
				const label = svg.createSvg("text", { cls: "opc-imap-scale-label" });
				label.setAttribute("x", String(x + w + 14));
				label.setAttribute("y", String(y + h + 4));
				label.textContent = `${Math.round(f * 100)}%`;
			}
		}
	}

	// ---------- lasso ----------

	private togglePicking(): void {
		if (this.inking) this.toggleInk();
		if (this.marking) marksHost.api?.stop(this.canvas);
		this.picking = !this.picking;
		if (!this.picking) this.picked.clear();
		this.el.toggleClass("is-picking", this.picking);
		this.renderBar();
		this.request();
	}

	private finishLasso(points: { x: number; y: number }[], x: number, y: number): void {
		const moved = points.some((q) => Math.hypot(q.x - points[0]!.x, q.y - points[0]!.y) > TAP_MOVE);
		if (!moved) {
			const card = this.cardAt(x, y);
			if (card) {
				if (this.picked.has(card)) this.picked.delete(card);
				else this.picked.add(card);
			}
		} else for (const s of this.shown) if (!this.kidsCards.has(s.id) && inPolygon({ x: s.x + s.w / 2, y: s.y + s.h / 2 }, points)) this.picked.add(s.id);
		for (const id of [...this.picked]) if (this.kidsCards.has(id)) this.picked.delete(id);
		this.drawOverlay();
		this.renderBar();
		this.request();
	}

	// ---------- the card menu ----------

	private cardMenu(id: string, x: number, y: number): void {
		id = this.kidsCards.get(id) ?? id;
		const target = this.canvas.nodes.get(id);
		if (!target) return;
		if (this.gridMode() || this.canvas.readonly) {
			const menu = new Menu();
			menu.addItem((i) => i.setTitle(this.ctx.t("infiniteMap.showOnBoard")).setIcon("locate").onClick(() => this.showOnBoard(id)));
			menu.addItem((i) =>
				i
					.setTitle(this.ctx.t(this.solo === id ? "infiniteMap.solo.all" : "infiniteMap.solo.this"))
					.setIcon(this.solo === id ? "maximize-2" : "scan-search")
					.onClick(() => (this.solo === id ? this.showAll() : this.setSolo(id))),
			);
			menu.showAtPosition({ x, y }, this.el.doc);
			return;
		}
		const ids = (this.picked.has(id) ? [...this.picked] : [id]).filter((i) => this.canvas.nodes.has(i));
		showCardMenu(
			{
				ctx: this.ctx,
				canvas: this.canvas,
				el: this.el,
				palette: () => fillHost.palette(),
				keepColor: () => undefined,
				levelParent: (card) => {
					const parent = this.placed.get(card.id)?.parent;
					return parent && parent !== WORLD ? (this.canvas.nodes.get(parent) ?? null) : null;
				},
				done: () => {
					this.picked.clear();
					this.renderBar();
					this.boardChanged();
				},
				extra: (menu) => this.mapItems(menu, ids, id),
			},
			ids,
			target,
			x,
			y,
		);
	}

	/** The infinite map's own items: branch size, levels, direction, new cards, edit, show on the board. */
	private mapItems(menu: Menu, ids: string[], id: string): void {
		const t = this.ctx.t;
		const doc = this.el.doc;
		const node = this.canvas.nodes.get(id);
		if (ids.length === 1 && node && nodeType(node) === "text") menu.addItem((i) => i.setTitle(t("infiniteMap.edit")).setIcon("pencil").onClick(() => this.edit(id)));
		if (ids.length === 1)
			menu.addItem((i) =>
				i
					.setTitle(t(this.solo === id ? "infiniteMap.solo.all" : "infiniteMap.solo.this"))
					.setIcon(this.solo === id ? "maximize-2" : "scan-search")
					.onClick(() => (this.solo === id ? this.showAll() : this.setSolo(id))),
			);
		if (ids.length === 1) {
			menu.addItem((i) => i.setTitle(t("infiniteMap.addChild")).setIcon("corner-down-right").onClick(() => this.addCard(id, "child")));
			if (this.placed.get(id)?.parent !== WORLD) menu.addItem((i) => i.setTitle(t("infiniteMap.addSibling")).setIcon("list-plus").onClick(() => this.addCard(id, "sibling")));
		}
		const withKids = ids.filter((i) => this.parents.has(i));
		if (withKids.length) {
			const all = withKids.every((i) => this.folded.has(i));
			menu.addItem((i) => i.setTitle(t(all ? "branchCollapse.expand" : "branchCollapse.collapse")).setIcon(all ? "list-tree" : "list-collapse").onClick(() => this.toggleFold(withKids)));
		}
		if (this.table) {
			this.tableItems(menu, ids, id);
			menu.addItem((i) => i.setTitle(t("infiniteMap.showOnBoard")).setIcon("locate").onClick(() => this.showOnBoard(id)));
			return;
		}
		const current = ids.length === 1 ? this.ownScale(id) : null;
		addSubmenu(
			menu,
			t("infiniteMap.branchSize"),
			"scaling",
			(m) => {
				for (const pct of [100, ...this.host.settings().steps]) m.addItem((i) => i.setTitle(`${pct}%`).setChecked(current !== null && Math.abs(current * 100 - pct) < 0.5).onClick(() => this.setScale(ids, pct / 100)));
				m.addItem((i) =>
					i.setTitle(t("infiniteMap.customSize")).setIcon("percent").onClick(() =>
						new NumberPromptModal(this.app, t, { title: t("infiniteMap.branchSize"), help: t("infiniteMap.customHelp"), value: current !== null ? Math.round(current * 100) : 50, min: 1, max: 400, step: 1 }, (v) => {
							if (v) this.setScale(ids, v / 100);
						}).open(),
					),
				);
			},
			doc,
		);
		menu.addItem((i) => i.setTitle(t("infiniteMap.biggerLevel")).setIcon("zoom-in").onClick(() => this.levelUp(ids)));
		menu.addItem((i) => i.setTitle(t("infiniteMap.smallerLevel")).setIcon("zoom-out").onClick(() => this.levelDown(ids)));
		if (ids.every((i) => this.placed.get(i)?.parent !== WORLD))
			addSubmenu(
				menu,
				t("infiniteMap.growToward"),
				"move",
				(m) => {
					for (const dir of DIRS) m.addItem((i) => i.setTitle(t(`infiniteMap.dir.${dir}`)).setIcon(DIR_ICONS[dir]).setChecked(ids.length === 1 && this.items.get(id)?.dir === dir).onClick(() => this.setDir(ids, dir)));
				},
				doc,
			);
		// How this card's children are laid out, and whether the card also shows them inside itself.
		const mothers = ids.filter((i) => this.parents.has(i));
		if (mothers.length) addSubmenu(menu, t("infiniteMap.kids.menu"), "network", (m) => this.kidsItems(m, mothers), doc);
		menu.addItem((i) => i.setTitle(t("infiniteMap.showOnBoard")).setIcon("locate").onClick(() => this.showOnBoard(id)));
	}

	/** The table's own items: cell colors, and the groups of the cells. */
	private tableItems(menu: Menu, ids: string[], id: string): void {
		const t = this.ctx.t;
		const write = (key: "cellColor" | "cellKidsColor", cards: string[], color: string | undefined) => {
			mutate(this.ctx, this.canvas, () => {
				for (const c of cards) {
					const n = this.canvas.nodes.get(c);
					if (n) this.ctx.data.node(n).set({ [key]: color });
				}
			});
			this.boardChanged();
		};
		const colors = (title: string, key: "cellColor" | "cellKidsColor", cards: string[]) =>
			addSubmenu(
				menu,
				title,
				"paint-bucket",
				(m) => {
					const first = this.canvas.nodes.get(cards[0]!);
					const now = first ? this.ctx.data.node(first).get()[key] : undefined;
					m.addItem((i) => i.setTitle(t("infiniteMap.table.color.auto")).setIcon("circle-dashed").setChecked(!now).onClick(() => write(key, cards, undefined)));
					for (const c of this.colorChoices()) if (c.css) swatchItem(m, c.title, c.css, now === c.value, () => write(key, cards, c.value));
					m.addItem((i) => i.setTitle(t("presentation.toc.style.pick")).setIcon("pipette").onClick(() => this.pickHex(now, (hex) => write(key, cards, hex))));
				},
				this.el.doc,
			);
		colors(t("infiniteMap.table.cellColor"), "cellColor", ids);
		const mothers = ids.filter((i) => this.parents.has(i));
		if (mothers.length) colors(t("infiniteMap.table.kidsColor"), "cellKidsColor", mothers);
		const mother = this.placed.get(id)?.parent;
		if (!mother || mother === WORLD) return;
		groupItems(menu, {
			ctx: this.ctx,
			canvas: this.canvas,
			doc: this.el.doc,
			mother,
			card: id,
			cards: ids.filter((i) => this.placed.get(i)?.parent === mother),
			colors: () => this.colorChoices(),
			pick: (now, done) => this.pickHex(now, done),
			select: (cards) => {
				if (!this.picking) this.togglePicking();
				this.picked.clear();
				for (const c of cards) if (this.placed.has(c)) this.picked.add(c);
				this.renderBar();
				this.request();
			},
			done: () => {
				this.picked.clear();
				this.renderBar();
				this.boardChanged();
			},
		});
	}

	private colorChoices(): ColorChoice[] {
		return colorChoices(this.ctx.t, readPresets(this.el.doc), fillHost.palette());
	}

	private pickHex(now: string | undefined, done: (hex: string) => void): void {
		pickColor(this.el, now, () => undefined, done, this.ctx.t("common.colorPop"));
	}

	/** One place up or down among its sisters (the bar's arrows). */
	private nudge(id: string, by: -1 | 1): void {
		const p = this.placed.get(id);
		if (!p || p.parent === WORLD) return;
		const kids = this.placed.get(p.parent)!.kids;
		const other = kids[kids.indexOf(id) + by];
		if (!other) return;
		const rest = kids.filter((k) => k !== id);
		const at = rest.indexOf(other);
		this.moveBranches([id], p.parent, "right", by > 0 ? other : (rest[at - 1] ?? null), undefined, { ref: other, side: by > 0 ? "bottom" : "top", box: { x: 0, y: 0, w: 0, h: 0 } });
	}

	/** Beside its mother (out), or under the sister before it (in). */
	private shift(id: string, out: boolean): void {
		const p = this.placed.get(id);
		if (!p || p.parent === WORLD) return;
		const up = this.placed.get(p.parent)!;
		if (out) {
			if (up.parent !== WORLD) this.moveBranches([id], up.parent, "right", p.parent, undefined, { ref: p.parent, side: "bottom", box: { x: 0, y: 0, w: 0, h: 0 } });
			return;
		}
		const before = up.kids[up.kids.indexOf(id) - 1];
		if (before) this.moveBranches([id], before, "right", this.placed.get(before)!.kids.at(-1) ?? null);
	}

	/** A layout of their own for these cards' children, or a table or grid of them inside (one undo step). */
	setKids(ids: string[], patch: { mapKidsShape?: MapShape; mapKidsShow?: "table" | "grid" }): void {
		mutate(this.ctx, this.canvas, () => {
			for (const id of ids) {
				const n = this.canvas.nodes.get(id);
				if (!n) continue;
				// A new layout lays the children out again: those placed by its old one are free again.
				if ("mapKidsShape" in patch) for (const k of this.placed.get(id)?.kids ?? []) {
					const kid = this.canvas.nodes.get(k);
					if (kid && this.ctx.data.node(kid).get().mapDir && !this.ctx.data.node(kid).get().mapHang) this.ctx.data.node(kid).set({ mapDir: undefined });
				}
				this.ctx.data.node(n).set(patch);
			}
		});
		this.boardChanged();
	}

	setScale(ids: string[], f: number): void {
		const v = clampScale(f);
		const only = this.bySelection(ids) ? new Set(this.sizable(ids)) : null;
		const kept = new Map<string, number>();
		if (only) for (const id of only) for (const k of this.tree.kids(id)) if (!only.has(k)) kept.set(k, (this.ownScale(k) * this.ownScale(id)) / v);
		mutate(this.ctx, this.canvas, () => {
			for (const id of only ?? ids) this.writeScale(id, v);
			for (const [id, k] of kept) this.writeScale(id, k);
		});
		this.boardChanged();
	}

	/** Size relative to the roots' level. */
	private absScale(id: string): number {
		let s = 1;
		let cur = id;
		const seen = new Set<string>();
		while (!seen.has(cur)) {
			seen.add(cur);
			const p = this.placed.get(cur);
			if (!p || p.parent === WORLD) break;
			s *= p.f;
			cur = p.parent;
		}
		return s;
	}

	/** One size level bigger: the size of the nearest bigger card on the way up (else the parent's). */
	private levelUp(ids: string[]): void {
		if (this.bySelection(ids)) return this.scaleBy(ids, 100 / this.host.settings().levelStep);
		mutate(this.ctx, this.canvas, () => {
			for (const id of ids) {
				const p = this.placed.get(id);
				const n = this.canvas.nodes.get(id);
				if (!p || !n || p.parent === WORLD) continue;
				const own = this.absScale(id);
				const parentAbs = this.absScale(p.parent);
				let goal = parentAbs;
				let cur = p.parent;
				const seen = new Set<string>();
				while (!seen.has(cur)) {
					seen.add(cur);
					const a = this.absScale(cur);
					if (a > own * 1.001) {
						goal = a;
						break;
					}
					const q = this.placed.get(cur);
					if (!q || q.parent === WORLD) break;
					cur = q.parent;
				}
				this.writeScale(id, (goal / parentAbs) * (this.kidsCards.has(p.parent) ? (this.items.get(p.parent)?.f ?? 1) : 1));
			}
		});
		this.boardChanged();
	}

	/** One size level smaller: the branch size step (setting) applied once more. */
	private levelDown(ids: string[]): void {
		const step = this.host.settings().levelStep / 100;
		if (this.bySelection(ids)) return this.scaleBy(ids, step);
		mutate(this.ctx, this.canvas, () => {
			for (const id of ids) this.writeScale(id, this.ownScale(id) * step);
		});
		this.boardChanged();
	}

	setDir(ids: string[], dir: MapDir): void {
		mutate(this.ctx, this.canvas, () => {
			for (const id of ids) {
				const n = this.canvas.nodes.get(id);
				const p = this.placed.get(id);
				const parent = p && p.parent !== WORLD ? this.canvas.nodes.get(p.parent) : undefined;
				if (!n || !parent) continue;
				const inherited = this.items.get(p!.parent)?.dir ?? shapeBase(this.shape());
				this.ctx.data.node(n).set({ mapDir: dir === inherited && this.placed.get(p!.parent)?.parent !== WORLD ? undefined : dir });
				const siblings = (this.placed.get(p!.parent)?.kids ?? []).filter((k) => k !== id).map((k) => ({ id: k, dir: this.items.get(k)?.dir ?? "right" }));
				recordChild(this.ctx, this.canvas, parent, n, afterForDir(siblings, dir));
			}
		});
		this.boardChanged();
	}

	private addCard(id: string, kind: "child" | "sibling", grow?: MapDir): void {
		const node = this.canvas.nodes.get(id);
		if (!node) return;
		const p = this.placed.get(id);
		const up = p?.parent ? (this.kidsCards.get(p.parent) ?? p.parent) : p?.parent;
		const parentId = kind === "child" ? id : up;
		const parent = parentId && parentId !== WORLD ? this.canvas.nodes.get(parentId) : undefined;
		if (!parent) return;
		// Its size (setting): a sibling's is the card's own, a child's that of the level it starts.
		const size = kind === "sibling" ? (this.host.settings().adoptSize && !this.gridMode() ? (this.items.get(id)?.f ?? null) : null) : this.adoptScale(id, new Set());
		const card = createCard(this.ctx, this.canvas, parent, [], kind === "sibling" ? node : null);
		if (!card) return;
		const plain = this.table;
		// The look of the cards around it, always in the map (5 Dec: a sibling came out plain, gray
		// and not fitting its text): a sibling's from the card it was added from, a child's from the
		// last child already there, else from its parent.
		const kids = kind === "child" ? (this.placed.get(id)?.kids ?? []).filter((k) => k !== card.id) : [];
		const lastKid = kids.length ? this.canvas.nodes.get(kids[kids.length - 1]!) : undefined;
		const look = kind === "sibling" ? node : (lastKid ?? node);
		// A sibling keeps the direction of the card it was added from.
		const dir = kind === "sibling" ? this.ctx.data.node(node).get().mapDir : grow;
		mutate(this.ctx, this.canvas, () => {
			if (nodeType(look) === "text") copyCardStyle(this.ctx, look, card, true, true);
			if (dir && !plain) this.ctx.data.node(card).set({ mapDir: dir });
			if (!plain && size !== null && Math.abs(size - 1) > 1e-6) this.ctx.data.node(card).set({ mapScale: size });
		});
		this.boardChanged();
		this.build();
		// A sister of the card in hand, or a child of another card: from their mother, to see it.
		if (this.walk && !this.placed.has(card.id)) this.goWalk(parent.id);
		this.focus = card.id;
		this.flyTo(card.id, () => this.edit(card.id, true));
	}

	private showOnBoard(id: string): void {
		const node = this.canvas.nodes.get(id);
		this.host.close();
		if (!node) return;
		this.canvas.selectOnly(node);
		const b = node.getBBox();
		const pad = 160;
		this.canvas.zoomToBbox({ minX: b.minX - pad, minY: b.minY - pad, maxX: b.maxX + pad, maxY: b.maxY + pad });
	}

	// ---------- editing text ----------

	edit(id: string, fresh = false): void {
		const node = this.canvas.nodes.get(id);
		if (!node || nodeType(node) !== "text" || this.canvas.readonly || this.gridMode() || this.editing) return;
		// Readable first: the card at its 100%.
		const s = this.shown.find((v) => v.id === id);
		if (!s || s.sr.k < 0.6 || s.sr.k > 1.6) return this.flyTo(id, () => this.edit(id, fresh));
		const c = this.cards.get(id);
		if (!c) return;
		const before = node.text ?? "";
		c.el.addClass("is-editing");
		const input = c.el.createEl("textarea", { cls: "opc-columns-editor opc-imap-editor", attr: { dir: "auto" } });
		input.value = before;
		let cancelled = false;
		input.addEventListener("pointerdown", (e) => e.stopPropagation());
		input.addEventListener("wheel", (e) => e.stopPropagation());
		input.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (this.ctx.isShortcut("edit.cancel", e)) {
				cancelled = true;
				input.blur();
			} else if (this.ctx.isShortcut("edit.save", e)) input.blur();
		});
		input.addEventListener("blur", () => {
			this.editing = null;
			c.el.removeClass("is-editing");
			input.remove();
			if (fresh && (cancelled || !input.value.trim())) {
				mutate(this.ctx, this.canvas, () => this.canvas.removeNode(node));
				this.boardChanged();
				return;
			}
			if (cancelled || input.value === before) return;
			if (!mutate(this.ctx, this.canvas, () => node.setData({ ...node.getData(), text: input.value }))) new Notice(this.ctx.t("presentation.columns.saveFailed"));
			this.boardChanged(id);
			// The board under the map is hidden, so a card that fits its text gets its size now.
			void autoResizeHost.api?.settle(this.canvas, [node]).then(
				() => this.boardChanged(id),
				(e) => logError("[overpowered-canvas] map: size edited card", e),
			);
		});
		this.editing = { id, input };
		input.focus();
	}

	isEditing(): boolean {
		return !!this.editing;
	}

	// ---------- ink ----------

	private toggleInk(): void {
		const api = inkHost.api;
		if (!api) return;
		if (this.inking) {
			api.stop(this.canvas);
			return;
		}
		if (this.picking) this.togglePicking();
		if (this.marking) marksHost.api?.stop(this.canvas);
		this.inking = true;
		this.el.addClass("is-inking");
		this.renderBar();
		api.start(this.canvas, this.inkSurface(), () => {
			this.inking = false;
			this.inkCard = null;
			this.el.removeClass("is-inking");
			this.renderBar();
		});
	}

	/**
	 * The text highlighter (or text color) on the cards of the map: the board's own tool, bar and
	 * colors; the marks go into the cards' text. Tools are exclusive.
	 */
	private toggleMark(mode: MarkMode): void {
		const api = marksHost.api;
		if (!api) return;
		if (this.marking === mode) return api.stop(this.canvas);
		if (this.picking) this.togglePicking();
		if (this.inking) inkHost.api?.stop(this.canvas);
		if (this.marking) api.stop(this.canvas);
		this.marking = mode;
		this.el.addClass("is-marking");
		this.renderBar();
		api.start(this.canvas, mode, this.markSurface(), () => {
			if (this.marking !== mode) return;
			this.marking = null;
			this.el.removeClass("is-marking");
			this.renderBar();
		});
		if (!api.active(this.canvas)) {
			this.marking = null;
			this.el.removeClass("is-marking");
			this.renderBar();
		}
	}

	/** Where the text tools mark: the readable cards of the map. */
	private markSurface(): MarkSurface {
		return {
			host: this.el,
			cardAt: (x, y) => {
				const hit = this.el.doc.elementFromPoint(x, y);
				const card = hit && this.stage.contains(hit) ? hit.closest<HTMLElement>(".opc-imap-card") : null;
				const node = card ? this.canvas.nodes.get(card.dataset.id ?? card.dataset.again ?? "") : undefined;
				if (!card || !node || card.hasClass("is-editing")) return null;
				const root = card.querySelector<HTMLElement>(".markdown-preview-sizer") ?? card.querySelector<HTMLElement>(".opc-columns-body");
				return root ? { node, root } : null;
			},
		};
	}

	/** The board point of a screen point on card `id` (board units of that card). */
	private toBoard(id: string, x: number, y: number): { x: number; y: number } | null {
		const node = this.canvas.nodes.get(id);
		const s = this.inkShown(id);
		if (!node || !s) return null;
		const box = this.el.getBoundingClientRect();
		return { x: node.x + (x - box.left - s.x) / s.sr.k, y: node.y + (y - box.top - s.y) / s.sr.k };
	}

	private cardAtClient(x: number, y: number): string | null {
		const box = this.el.getBoundingClientRect();
		const s = this.shownAt(x - box.left, y - box.top);
		const node = s ? this.canvas.nodes.get(s.id) : undefined;
		if (!s?.dom || !node || nodeType(node) !== "text") return null;
		this.inkKey = s.key ?? s.id;
		return s.id;
	}

	/** Of the two places a card can have in the table, the one the pen is on. */
	private inkKey: string | null = null;
	private inkShown(id: string): Shown | undefined {
		return (this.inkKey === againId(id) ? this.again.find((v) => v.id === id) : undefined) ?? this.shown.find((v) => v.id === id);
	}

	/** The card whose edge a stroke starts just outside of (a circle round its first word). */
	private cardNear(x: number, y: number): string | null {
		const box = this.el.getBoundingClientRect();
		let best: { id: string; d: number } | null = null;
		for (const s of this.shown) {
			const node = s.dom ? this.canvas.nodes.get(s.id) : undefined;
			if (!node || nodeType(node) !== "text") continue;
			const d = Math.hypot(Math.max(s.x - (x - box.left), 0, x - box.left - s.x - s.w), Math.max(s.y - (y - box.top), 0, y - box.top - s.y - s.h));
			if (d <= Math.min(INK_REACH, s.h / 2) && (!best || d < best.d)) best = { id: s.id, d };
		}
		if (best) this.inkKey = best.id;
		return best?.id ?? null;
	}

	/**
	 * Where the pen draws: on the cards at their own size, in board units, so a stroke lands on the
	 * board exactly where it shows here. Its width: as the pen's size on the card's own scale (a
	 * card at its 100% gets the width the pen has on the board), or the same on screen (setting).
	 */
	private inkSurface(): InkSurface {
		return {
			host: this.el,
			inkOnly: true,
			toCanvas: (x, y, press) => {
				if (press) this.inkCard = this.cardAtClient(x, y) ?? this.cardNear(x, y);
				const id = this.inkCard;
				return id ? this.toBoard(id, x, y) : null;
			},
			// The ink is that card's, however much of it runs past its edge (29 Dec: circles and
			// underlines at a card's edge stuck to nothing and were gone from the map).
			card: () => this.inkCard,
			scale: () => {
				const s = this.inkCard ? this.inkShown(this.inkCard) : null;
				return s?.sr.k ?? this.cam.z;
			},
			penScale: () => {
				if (this.host.settings().penSize !== "screen") return 1;
				const s = this.inkCard ? this.inkShown(this.inkCard) : null;
				return s ? 1 / Math.max(1e-6, s.sr.k) : 1;
			},
			placePreview: (svg, layer, x, y) => {
				const id = this.inkCard ?? (Number.isFinite(x) ? this.cardAtClient(x, y) : null);
				const card = id ? this.cards.get(this.inkShown(id)?.key ?? id)?.el : null;
				const node = id ? this.canvas.nodes.get(id) : undefined;
				if (!card || !node) return;
				if (svg.parentElement !== card) card.appendChild(svg);
				layer.setAttribute("transform", `translate(${-node.x} ${-node.y})`);
			},
			settled: () => new Promise<void>((resolve) => this.settleWaiters.push(resolve)),
			pan: (dx, dy) => this.setCamera(panBy(this.cam, dx, dy)),
			zoom: (factor, x, y) => {
				const box = this.el.getBoundingClientRect();
				this.setCamera(zoomAt(this.cam, this.screen(), x - box.left, y - box.top, this.zoomRoom(this.cam, factor)));
			},
		};
	}

	// ---------- panes ----------

	/** A branch from another pane is over (x, y) on screen: shows where it would go here. */
	crossAt(clientX: number, clientY: number, skip: Set<string>): DropTarget | null {
		if (this.canvas.readonly || this.gridMode()) return this.endCross(), null;
		const box = this.el.getBoundingClientRect();
		const x = clientX - box.left;
		const y = clientY - box.top;
		const target = this.dropTarget(x, y, skip);
		this.crossing = { x, y, skip, target };
		this.drawOverlay();
		return target;
	}

	/**
	 * Blocks dragged from a note or the drawer over this map: they land where a branch moved there
	 * would (under a card, beside one, on a connector), with the same guides.
	 */
	spotAt(clientX: number, clientY: number): ViewSpot | null {
		if (!this.el.isShown()) return null;
		const hit = this.el.doc.elementFromPoint(clientX, clientY);
		if (!hit || !this.el.contains(hit) || hit.closest(".opc-imap-bar")) return null;
		// Over the map, never on the board hidden under it.
		const none: ViewSpot = { show: () => this.endCross(), hide: () => this.endCross(), drop: () => false };
		if (this.canvas.readonly || !noteBlocksHost.place) return none;
		const box = this.el.getBoundingClientRect();
		const x = clientX - box.left;
		const y = clientY - box.top;
		// (At the sizes of a grid the places between cards say nothing: only the cards take something.)
		const target: DropTarget | null = this.gridMode() ? this.gridTarget(x, y) : this.dropTarget(x, y, new Set());
		if (!target || !this.canvas.nodes.has(target.card)) return none;
		return {
			show: () => {
				this.crossing = { x, y, skip: new Set(), target };
				this.drawOverlay();
			},
			hide: () => this.endCross(),
			drop: (items) => this.dropBlocks(items, target),
			take: (ids) => this.moveBranches([...ids], target.card, target.dir, target.after, target.hang, target.spot),
			at: target.after ? { id: target.after, kind: "sibling" } : { id: target.card, kind: "child" },
		};
	}

	shows(canvas: CanvasLike): boolean {
		return this.canvas === canvas;
	}

	/** The card at a point of the screen, for an arrow (null: none there). */
	cardSpot(hit: Element, clientX: number, clientY: number): CardSpot | null {
		if (hit.closest(".opc-imap-bar")) return null;
		const box = this.el.getBoundingClientRect();
		const s = this.shownAt(clientX - box.left, clientY - box.top);
		if (!s) return null;
		const kids = this.placed.get(s.id)?.kids ?? [];
		const dir = this.items.get(kids[kids.length - 1] ?? "")?.dir ?? this.items.get(s.id)?.dir ?? "right";
		return { id: s.id, box: { x: box.left + s.x, y: box.top + s.y, w: s.w, h: s.h }, adopt: (items) => this.dropBlocks(items, { card: s.id, dir }) };
	}

	/** A card no other one has among its children here. */
	private topCard(id: string): boolean {
		const up = this.placed.get(id)?.parent;
		return up === undefined || up === WORLD;
	}

	/** At the sizes of a grid: the middle of a card takes children or makes a group, its top and bottom edge a card before or after it. */
	private gridTarget(x: number, y: number): DropTarget | null {
		const on = this.shownAt(x, y);
		if (!on) return null;
		const dir = this.items.get(on.id)?.dir ?? "right";
		const mother = this.placed.get(on.id)?.parent;
		const box = { x: on.x, y: on.y, w: on.w, h: on.h };
		const alone = mother === undefined || mother === WORLD || this.kidsCards.has(on.id);
		const spot: TableSpot = { ref: on.id, side: placeOn(box, x, y, alone ? [] : ["top", "bottom"]), box };
		if (spot.side === "in" || mother === undefined) return { card: on.id, dir, spot };
		const kids = this.placed.get(mother)?.kids ?? [];
		return { card: mother, dir, after: spot.side !== "top" ? on.id : (kids[kids.indexOf(on.id) - 1] ?? null), spot };
	}

	/** Cards for dropped blocks, placed as a branch dropped on `target` would be. */
	private dropBlocks(items: readonly DropItem[], target: DropTarget): boolean {
		const place = noteBlocksHost.place;
		const parent = this.canvas.nodes.get(target.card);
		if (!place || !parent || !items.length) return false;
		const tops: string[] = [];
		const all: CanvasNodeLike[] = [];
		// Like the cards around them: the look and size mode of the card beside them (or of the
		// parent's last child, or of the parent), and the size their siblings have on the map.
		const kids = this.placed.get(target.card)?.kids ?? [];
		const besideId = target.hang?.on ?? target.after ?? kids[kids.length - 1] ?? null;
		const beside = (besideId ? this.canvas.nodes.get(besideId) : undefined) ?? parent;
		const scale = this.adoptScale(target.card, new Set(), besideId);
		const ok = mutate(this.ctx, this.canvas, () => {
			for (const item of items) {
				const made = place(this.canvas, item, { kind: "child", node: parent }, { x: parent.x + parent.width + 200, y: parent.y + parent.height / 2 });
				if (!made.length) continue;
				tops.push(made[0]!.id);
				all.push(...made);
				if (beside && nodeType(beside) === "text") copyCardStyle(this.ctx, beside, made[0]!, true, true);
				if (scale !== null && Math.abs(scale - 1) > 1e-6) this.ctx.data.node(made[0]!).set({ mapScale: scale });
			}
		});
		if (!ok || !tops.length) return false;
		// Cards that fit their text get their size now (the board under the map is hidden).
		void autoResizeHost.api?.settle(this.canvas, all).then(
			() => this.boardChanged(),
			(e) => logError("[overpowered-canvas] map: size new cards", e),
		);
		// Their place among the card's children, their side, a hang on a connector.
		this.moveBranches(tops, target.card, target.dir, target.after, target.hang, target.spot);
		this.ctx.events.emit("view-blocks-dropped", this.canvas, "map", tops.length);
		return true;
	}

	endCross(): void {
		if (!this.crossing) return;
		this.crossing = null;
		this.drawOverlay();
	}

	/** Where this pane sits (fractions of the board; null: the whole board) and whether it is the one in use. */
	place(rect: { x: number; y: number; w: number; h: number } | null, active = false): void {
		const pct = (v: number) => `${(v * 100).toFixed(3)}%`;
		this.el.toggleClass("is-pane", !!rect);
		this.el.toggleClass("is-active-pane", !!rect && active);
		if (rect) this.el.setCssStyles({ inset: "auto", left: pct(rect.x), top: pct(rect.y), width: pct(rect.w), height: pct(rect.h) });
		else this.el.setCssStyles({ inset: "", left: "", top: "", width: "", height: "" });
		this.renderBar();
		this.request();
	}

	/** The view, to keep and restore (panes remember theirs). */
	camera(): Camera {
		return { ...this.cam };
	}

	showCamera(cam: Camera): void {
		if (!this.placed.has(cam.anchor) || ![cam.cx, cam.cy, cam.z].every(Number.isFinite) || cam.z <= 0) return;
		this.cam = { ...cam };
		this.request();
	}

	// ---------- the end ----------

	destroy(): void {
		this.offBar?.();
		this.textView?.sheets?.destroy();
		this.textView = null;
		this.destroyed = true;
		this.signs.clear();
		this.stopFly();
		if (this.frame) this.el.win.cancelAnimationFrame(this.frame);
		if (this.inking) inkHost.api?.stop(this.canvas);
		if (this.marking) marksHost.api?.stop(this.canvas);
		this.editing?.input.blur();
		this.resizer.disconnect();
		this.el.win.removeEventListener("pointerdown", this.onWinDown, true);
		this.el.win.removeEventListener("pointerup", this.onWinUp, true);
		this.el.win.removeEventListener("pointercancel", this.onWinUp, true);
		this.component.unload();
		this.el.remove();
	}

	/** For tests and the tutorial: the camera, and the cards on screen with their screen size. */
	debugState(): { anchor: string; z: number; shown: { id: string; k: number; dom: boolean; x: number; y: number; w: number; h: number }[]; again: { id: string; k: number; dom: boolean; x: number; y: number; w: number; h: number }[]; wires: Record<string, [number, number, number, number][]> } {
		const scr = this.screen();
		const plain = (s: Shown) => ({ id: s.id, k: s.sr.k, dom: s.dom, x: s.x, y: s.y, w: s.w, h: s.h });
		const wires: Record<string, [number, number, number, number][]> = {};
		for (const s of this.shown) {
			const w = this.wireOf(s.id, scr);
			if (w) wires[s.id] = this.wirePieces(w);
		}
		return { anchor: this.cam.anchor, z: this.cam.z, shown: this.shown.map(plain), again: this.again.map(plain), wires };
	}

	/** For tests: connectors of the whole map that cross another one or run under a card. */
	debugWires(): Problem[] {
		if (this.modelDirty || !this.placed.size) this.build();
		return wireProblems(wireMap(this.placed));
	}

	/** The anchor-unit point under a screen point (tests). */
	pointAt(x: number, y: number): { x: number; y: number } {
		return toAnchor(this.cam, this.screen(), x, y);
	}
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
	g.beginPath();
	if (r < 0.5) return void g.rect(x, y, w, h);
	g.moveTo(x + r, y);
	g.arcTo(x + w, y, x + w, y + h, r);
	g.arcTo(x + w, y + h, x, y + h, r);
	g.arcTo(x, y + h, x, y, r);
	g.arcTo(x, y, x + w, y, r);
	g.closePath();
}

/** Whether a segment comes near the screen. */
function segmentNear(ax: number, ay: number, bx: number, by: number, W: number, H: number): boolean {
	return Math.max(ax, bx) > -50 && Math.min(ax, bx) < W + 50 && Math.max(ay, by) > -50 && Math.min(ay, by) < H + 50;
}

export { DIRS };

const DIR_TURN: MapDir[] = ["up", "right", "down", "left"];
/** Quarter turns (clockwise) from one direction to another. */
function turnOf(from: MapDir, to: MapDir): number {
	return (DIR_TURN.indexOf(to) - DIR_TURN.indexOf(from) + 4) % 4;
}
/** A direction turned by quarter turns (clockwise). */
function turned(dir: MapDir, turn: number): MapDir {
	return DIR_TURN[(DIR_TURN.indexOf(dir) + turn) % 4]!;
}

/** The id of the table card shown as the child of a card whose children are a table or a grid (never a board id). */
function kidsCardId(mother: string): string {
	return `${mother}::kids`;
}

/** A card's first line as written (links, marks), without a heading or list mark: an entry of a table of children. */
function rawFirstLine(text: string): string {
	const line = text.split("\n").find((l) => l.trim()) ?? "";
	return line.replace(/^\s*(#+|[-*+]|\d+[.)])\s+/, "").trim();
}

/** What an entry shows, to measure it: no Markdown marks, HTML tags or link targets. */
function shownText(md: string): string {
	return firstLineOf(md.replace(/<[^>]*>/g, "").replace(/\[\[([^\]|#]+)#[^\]|]*/g, "[[$1"));
}

/** A card's first line, without Markdown marks, for a cell. */
function firstLineOf(text: string): string {
	const line = text.split("\n").find((l) => l.trim()) ?? "";
	return line
		.replace(/^\s*(#+|[-*+]|\d+[.)])\s+/, "")
		.replace(/!?\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
		.replace(/!?\[\[([^\]]+)\]\]/g, "$1")
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/(\*\*|__|==|~~|\*|_|`)/g, "")
		.trim();
}

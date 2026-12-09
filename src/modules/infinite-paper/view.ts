/**
 * The Infinite paper (Lyndilsaid Extension, Part 3, phase 1): a view of the canvas made for drawing,
 * over the board like the infinite map, with a zoom that goes far beyond the board's.
 *
 * - The camera is a point and a zoom in one of the nested frames of geometry/frames.ts (each
 *   65536 times finer than the one above), so the zoom has no end: going in, the camera moves to
 *   the frame under it; coming out, to the one above. Everything drawn is converted to the
 *   camera's frame, exactly near it, and ink drawn deep is stored in its frame (`inkFrame`).
 * - Ink drawn here is the board's own ink (carrier cards), drawn through the drawing module. Each
 *   new stroke keeps its points at the size it was drawn on screen (`inkScale`, a power of two), so
 *   a line drawn a million times deep is stored as precisely as one drawn on the board.
 * - The pen and the mouse draw; fingers move (one) and zoom (two) at any time, even with the pen
 *   tool on; a palm resting while the pen writes is ignored (the drawing module's palm guard).
 * - Everything is drawn by render.ts on one 2D canvas, only what is on screen.
 */
import { navSpeed, navSpeedHost } from "../nav-speed/layer";
import { fasterFactor } from "../nav-speed/gain";
import { Menu, Notice, setIcon, type App } from "obsidian";
import { CardTextModal, MarksPanel, NameModal } from "./marks";
import type { ModuleContext } from "../../core/module";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { inkHost, type InkSpace, type InkSurface } from "../drawing/api";
import { carrierFrame, carrierFrameIn, type Frame } from "../drawing/carriers";
import { anchor, boardZoomLog10, convert, depthOf, isFrameId, scaleBetween } from "../../geometry/frames";
import { unpack } from "../../geometry/ink";
import { colorAt } from "../node-borders";
import { capturePointer, isOffBoard, mutate, nodeType, randomId } from "../shared";
import { pagesHost } from "../pages/api";
import { lassoHost } from "../lasso/api";
import { paperHost } from "../paper/api";
import type { OpcNode, Stroke } from "../../data/schema";
import { logError, logTrace } from "../../core/log";
import { routeEdge, routingState } from "../edge-routing";
import { autoResizeHost } from "../auto-resize/api";
import { CardLayer } from "./cards";
import { drawPaper, inkBucket, MIN_ZOOM, strokeGeom, type DrawStats, type Ruling, type PaperCamera, type PaperCard, type PaperCarrier, type PaperEdge, type PaperSheet, type PaperTheme } from "./render";

export interface PaperHost {
	close(): void;
	/** The view moved: remember it (debounced by the host). */
	moved(state: PaperState): void;
}

/** What a note's paper remembers on this device: the view, the page shown, each page's last view, the pen's size mode. */
export interface PaperState {
	cam: PaperCamera;
	page?: string;
	pages?: Record<string, PaperCamera>;
	/** The pen keeps its size on the paper (as at zoom `fixedZ`, in frame `fixedF`) instead of on the screen. */
	fixedZ?: number;
	fixedF?: string;
}

const okCam = (c: Partial<PaperCamera> | null | undefined): c is PaperCamera => !!c && [c.cx, c.cy, c.z].every((v) => typeof v === "number" && Number.isFinite(v)) && (c.z ?? 0) > 0 && (c.f === undefined || isFrameId(c.f));
const camOf = (c: PaperCamera): PaperCamera => ({ ...(c.f ? { f: c.f } : {}), cx: c.cx, cy: c.cy, z: c.z });

/** A saved state, also from the first versions that kept only the camera. */
export function readState(raw: unknown): PaperState | null {
	if (!raw || typeof raw !== "object") return null;
	const r = raw as Partial<PaperState> & Partial<PaperCamera>;
	if (okCam(r)) return { cam: camOf(r) };
	if (!okCam(r.cam)) return null;
	const pages: Record<string, PaperCamera> = {};
	if (r.pages && typeof r.pages === "object") for (const [k, v] of Object.entries(r.pages)) if (okCam(v)) pages[k] = camOf(v);
	return {
		cam: camOf(r.cam),
		...(typeof r.page === "string" && r.page ? { page: r.page } : {}),
		...(Object.keys(pages).length ? { pages } : {}),
		...(typeof r.fixedZ === "number" && Number.isFinite(r.fixedZ) && r.fixedZ > 0 ? { fixedZ: r.fixedZ } : {}),
		...(typeof r.fixedF === "string" && r.fixedF && isFrameId(r.fixedF) ? { fixedF: r.fixedF } : {}),
	};
}

/** Zoom steps of the bar's buttons and of the wheel. */
const FLY_MS = 420;
/** A finger held this long without moving opens the paper's menu. */
const LONG_PRESS_MS = 550;
/** A press that moves less than this (px) is a tap. */
const TAP_SLOP = 8;
/**
 * The board's own zoom range (scale): its gestures keep it within 2^-4 … 2^1 (6.25% … 200%).
 * Set directly, the board shows more: up to BOARD_MAX (3200%) the board itself is shown and the
 * paper is only its bar (every board feature works as on the board); deeper, the paper draws.
 */
const CORE_MIN = 2 ** -4;
/** The board is shown down to this zoom too (set directly, below its own 6.25%). */
const BOARD_MIN = 2 ** -6;
const CORE_MAX = 2;
const BOARD_MAX = 32;
/** Show the board itself within its zoom (0.68): off, the paper is one engine at every zoom. */
const BOARD_SHOWN = false;

/** The core board's own background (or the pen's overlay, where fingers move the view), where one finger moves the view. */
const onBoard = (t: EventTarget | null) => t instanceof Element && (t.closest(".canvas-background, .opc-ink-overlay") !== null || t.classList.contains("canvas-wrapper") || t.classList.contains("canvas"));

/** Bars and panels over the board: what fingers do there is theirs. */
const OWN_UI = ".opc-paper-bar, .opc-paper-ask, .opc-paper-marks, .canvas-card-menu, .canvas-menu-container, .canvas-controls, .opc-ink-toolbar, .opc-drawing-toolbar, .menu, .modal, .opc-picker";

interface BoardViewport {
	x: number;
	y: number;
	zoom: number;
	tx: number;
	ty: number;
	tZoom: number;
	scale: number;
}

/** A card's first line of text, as a label. */
function firstLine(text: string): string {
	for (const raw of text.split("\n")) {
		const line = raw.replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, "$1").replace(/\[\[([^\]#|]*)[^\]]*\]\]/g, "$1").replace(/^[#>\-*+\s]+|[*_`~=]+/g, "").trim();
		if (line) return line.length > 80 ? `${line.slice(0, 80)}…` : line;
	}
	return "";
}

/** A carrier's box from its strokes, in its frame's units. */
function inkBox(strokes: Stroke[], frame: Frame): { x: number; y: number; width: number; height: number } {
	const k = frame.s ?? 1;
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const s of strokes) {
		const g = strokeGeom(s);
		minX = Math.min(minX, g.minX);
		minY = Math.min(minY, g.minY);
		maxX = Math.max(maxX, g.maxX);
		maxY = Math.max(maxY, g.maxY);
	}
	if (!Number.isFinite(minX)) return { x: frame.x, y: frame.y, width: 0, height: 0 };
	return { x: frame.x + minX * k, y: frame.y + minY * k, width: (maxX - minX) * k, height: (maxY - minY) * k };
}

/** A box of frame `from` in frame `to` (its corners converted one by one: exact near `to`). */
function boxIn(from: string, b: { x: number; y: number; width: number; height: number }, to: string): { x: number; y: number; width: number; height: number } {
	if (from === to) return b;
	const a = convert(from, b.x, b.y, to);
	const c = convert(from, b.x + b.width, b.y + b.height, to);
	return { x: a.x, y: a.y, width: c.x - a.x, height: c.y - a.y };
}

/** A text card's text as read (marks, link targets and comments taken out), line by line. */
function plainText(text: string): string {
	return text
		.replace(/%%[\s\S]*?%%/g, "")
		.split("\n")
		.map((raw) => raw.replace(/!?\[\[[^\]|]*\|([^\]]*)\]\]/g, "$1").replace(/!?\[\[([^\]#|]*)[^\]]*\]\]/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)/, (m) => (/^\s*[-*+]\s+$/.test(m) ? "• " : "")).replace(/[*_`~=]{1,3}/g, "").trimEnd())
		.join("\n")
		.trim();
}

export class InfinitePaper {
	readonly el: HTMLElement;
	private readonly board: HTMLCanvasElement;
	private readonly g: CanvasRenderingContext2D | null;
	/** Real cards (cards.ts) over the canvas, the ink on a canvas of its own over them, the selection over both. */
	private readonly cardLayer: CardLayer;
	private readonly inkBoard: HTMLCanvasElement;
	private readonly gi: CanvasRenderingContext2D | null;
	private readonly selEl: HTMLElement;
	/** Cards selected here (a tap selects, a drag moves them, corners resize). */
	private sel = new Set<string>();
	private selSig = "";
	/** The text being typed into a card. */
	private editor: { id: string; area: HTMLTextAreaElement; fresh: boolean } | null = null;
	/** Each card's own size in its px (its content's layout size), by id. */
	private ownSize = new Map<string, { w: number; h: number }>();
	private modelVersion = 0;
	private readonly bar: HTMLElement;
	private zoomLabel: HTMLElement | null = null;
	private cam: PaperCamera;
	/** What is drawn, in the camera's frame (see localize). */
	private cards: PaperCard[] = [];
	private carriers: (PaperCarrier & { f: string })[] = [];
	/** The same in its own units: cards and sheets on the board, each carrier in its frame. */
	private native: { cards: PaperCard[]; carriers: (PaperCarrier & { f: string })[]; sheets: PaperSheet[] } = { cards: [], carriers: [], sheets: [] };
	private edges: PaperEdge[] = [];
	private nativeEdges: PaperEdge[] = [];
	/** The frame the lists above were converted to (null: to do). */
	private localFor: string | null = null;
	private modelDirty = true;
	private theme: PaperTheme | null = null;
	private frame = 0;
	private fly = 0;
	private pointers = new Map<number, { x: number; y: number }>();
	private pan: { id: number; x: number; y: number } | null = null;
	private pinch: { d: number; mx: number; my: number } | null = null;
	private inking = false;
	/** "Write at this size": the next tap on a stroke takes the zoom it was written at. */
	private picking = false;
	/** "Link to a new page": the next tap places the link. */
	private linking = false;
	/** Sheets of paper of the page shown (page format), and one at a time or all. */
	private sheets: PaperSheet[] = [];
	private single = false;
	private pattern: "grid" | "lines" | "dots" | undefined;
	private ruling: Ruling = {};
	/** One page at a time: how far a finger pushed past the sheet's top or bottom (px); far enough turns the page. */
	private overscroll = 0;
	private sheetIdx = 0;
	/** The page (Pages) shown and the view last used on each page. */
	private page = "";
	private pageCams = new Map<string, PaperCamera>();
	/** The pen's size is kept on the paper (as drawn at this zoom); null: the same on screen at every zoom. */
	private fixedZ: number | null = null;
	private fixedF = "";
	/** Strokes there before the stroke being drawn, and the sheet it started on (edge question). */
	private seen = new WeakSet<Stroke>();
	private strokeSheet = -1;
	private ask: HTMLElement | null = null;
	private sheetLabel: HTMLElement | null = null;
	private barSig: string | null = null;
	/** A finger press that may turn into a tap or a long press. */
	private press: {
		id: number;
		x: number;
		y: number;
		t: number;
		moved: boolean;
		long: boolean;
		timer: number;
		link?: string | null;
		lx?: number;
		ly?: number;
		dx?: number;
		dy?: number;
		/** What was pressed (a link inside a card is followed on a tap). */
		target?: EventTarget | null;
		/** The card pressed, and the cards a drag moves (their own places on the board, moved live). */
		card?: string | null;
		drag?: PaperCard[];
		/** A corner of the selected card being dragged, and the card's box when it started (board units). */
		resize?: { id: string; corner: string; x: number; y: number; w: number; h: number };
	} | null = null;
	private settleWaiters: (() => void)[] = [];
	/** The live stroke's layer (the drawing module's) and the frame of its units. */
	private preview: { layer: SVGGElement; frame: { x: number; y: number; s: number } } | null = null;
	private resizer: ResizeObserver;
	private size = { w: 0, h: 0, dpr: 1 };
	private destroyed = false;
	/**
	 * "board": the camera is within the board's range and the board itself is shown, the paper
	 * only adds its bar (cards, the lasso, images, PDFs, connectors: all the board's own).
	 * "paper": deeper (or farther out), the paper draws everything itself.
	 */
	private mode: "board" | "paper" = "paper";
	/** How far in the board is shown (scale); lowered if the board turns out to hold less. */
	private boardMax = BOARD_MAX;
	/** The board's view as last set from here (what the board does on its own is followed). */
	private boardWrite: { x: number; y: number; zoom: number; t: number } | null = null;
	private syncFrame = 0;
	/** Pens and fingers down anywhere: the drawing surface changes only once they lift. */
	private touches = new Set<number>();
	/** Pens down now: a finger meanwhile is a palm (left to the palm guard). */
	private pens = new Set<number>();
	private inkSwap = false;
	/** Identifies the drawing session started from here (one replaced by another surface ends quietly). */
	private inkToken: object | null = null;
	/** Fingers on the board (board mode): two fingers (and one on the empty board past 200%) move the view from here. */
	private bg: { fingers: Map<number, { x: number; y: number; x0: number; y0: number; target: EventTarget | null; primary: boolean; board: boolean }>; taken: boolean; pinch: { d: number; mx: number; my: number } | null; pan: { id: number; x: number; y: number } | null } = { fingers: new Map(), taken: false, pinch: null, pan: null };
	private lassoWas = false;
	/** The pen tool to go back to when the pen bar's lasso is tapped off. */
	private lastPen = "pen";
	/** What the last frame drew (tests). */
	lastStats: DrawStats | null = null;
	lastDrawMs = 0;

	constructor(
		readonly app: App,
		private readonly ctx: ModuleContext<object>,
		private readonly canvas: CanvasLike,
		private readonly host: PaperHost,
		start: PaperState | null,
	) {
		this.el = canvas.wrapperEl.createDiv({ cls: "opc-paper" });
		this.board = this.el.createEl("canvas", { cls: "opc-paper-canvas" });
		this.g = this.board.getContext("2d");
		this.cardLayer = new CardLayer(app, ctx, canvas, this.el, null);
		this.inkBoard = this.el.createEl("canvas", { cls: "opc-paper-canvas opc-paper-ink" });
		this.gi = this.inkBoard.getContext("2d");
		this.selEl = this.el.createDiv({ cls: "opc-paper-sel" });
		this.bar = this.el.createDiv({ cls: "opc-paper-bar", attr: { role: "toolbar" } });
		// Back where the note was left on this device: its page, its view, each page's view.
		const pages = pagesHost.api;
		if (start?.page && pages && pages.current(canvas) !== start.page && pages.pages(canvas).some((p) => p.id === start.page)) pages.show(canvas, start.page);
		this.page = pages?.current(canvas) ?? "";
		for (const [k, v] of Object.entries(start?.pages ?? {})) this.pageCams.set(k, v);
		this.fixedZ = start?.fixedZ ?? null;
		this.fixedF = start?.fixedF ?? "";
		this.cam = { cx: canvas.x, cy: canvas.y, z: canvas.scale || 1 };
		this.build();
		for (const c of this.native.carriers) for (const st of c.strokes) this.seen.add(st);
		const saved = start && (start.page ?? "") === this.page ? start.cam : this.pageCams.get(this.page);
		if (saved) this.cam = { ...saved };
		this.jump(this.cam, false);
		this.updateMode();
		const win = this.el.win;
		win.addEventListener("pointerdown", this.onWinDown, true);
		win.addEventListener("pointermove", this.onWinMove, true);
		win.addEventListener("pointerup", this.onWinUp, true);
		win.addEventListener("pointercancel", this.onWinUp, true);
		win.addEventListener("wheel", this.onWinWheel, { capture: true, passive: false });
		// "Write at this size": the tap goes to the picker before the pen can draw.
		this.el.addEventListener("pointerdown", this.onPick, true);
		this.el.addEventListener("pointerdown", this.onDown);
		this.el.addEventListener("pointermove", this.onMove);
		this.el.addEventListener("pointerup", this.onUp);
		this.el.addEventListener("pointercancel", this.onCancel);
		this.el.addEventListener("wheel", this.onWheel, { passive: false });
		this.el.addEventListener("keydown", this.onKey);
		this.el.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			// A right click (or the system's long press) opens the paper's menu, once.
			if (this.press?.long || (e.target as HTMLElement).closest(".opc-paper-bar, .opc-paper-ask")) return;
			this.cancelPress();
			this.longPress(e.clientX, e.clientY);
		});
		this.el.tabIndex = -1;
		this.resizer = new ResizeObserver(() => this.request());
		this.resizer.observe(this.el);
		this.renderBar();
		this.request();
		this.el.focus({ preventScroll: true });
		// It opens with the pen off: cards can be touched and moved at once (the pen button draws).
	}

	// ---------- the model ----------

	/** The board changed: drawn again on the next frame. */
	boardChanged(): void {
		this.modelDirty = true;
		this.request();
		// The page shown changed without a word (an undo took the page away): follow it.
		const page = pagesHost.api?.current(this.canvas) ?? "";
		if (page !== this.page) queueMicrotask(() => !this.destroyed && this.pageShown());
	}

	/** Theme or settings changed. */
	refresh(): void {
		this.theme = null;
		this.boardChanged();
	}

	private build(): void {
		this.modelDirty = false;
		this.modelVersion++;
		this.ownSize.clear();
		const cards: PaperCard[] = [];
		const carriers: (PaperCarrier & { f: string })[] = [];
		const pages = pagesHost.api;
		for (const n of this.canvas.nodes.values()) {
			// Another page, a hidden layer, a folded branch: not drawn, as on the board.
			if (isOffBoard(n)) continue;
			const extra = this.ctx.data.node(n).get();
			const type = nodeType(n);
			if (extra.kind === "ink" && type === "text") {
				carriers.push(InfinitePaper.carrierOf(n, extra));
				continue;
			}
			const label = type === "group" ? (n.label ?? "") : type === "text" ? firstLine(n.text ?? "") : type === "file" ? (n.file?.basename ?? n.filePath ?? "") : String((n.getData() as { url?: string }).url ?? "");
			const fill = n.color ? colorAt(n.nodeEl, n.color) : "";
			const usable = fill && !fill.includes("var(");
			const isLink = !!pages?.isLink(this.canvas, n.id);
			const text = type === "text" && !isLink ? plainText(n.text ?? "") : "";
			const k = extra.cardScale ?? 1;
			this.ownSize.set(n.id, { w: n.width / k, h: n.height / k });
			cards.push({ id: n.id, x: n.x, y: n.y, w: n.width, h: n.height, fill: usable ? fill : "", border: usable ? fill : "", label, group: type === "group", zIndex: n.zIndex, ...(isLink ? { link: true } : {}), ...(text ? { text } : {}), ...(extra.fontSize ? { fontSize: extra.fontSize } : {}), ...(extra.cardScale ? { scale: extra.cardScale } : {}) });
		}
		// Groups under everything, then the board's own order.
		cards.sort((a, b) => Number(b.group) - Number(a.group) || a.zIndex - b.zIndex);
		carriers.sort((a, b) => a.zIndex - b.zIndex);
		// Connectors between cards shown (drawn from the cards' places, in any frame).
		const shown = new Set(cards.map((c) => c.id));
		const edges: PaperEdge[] = [];
		for (const e of this.canvas.edges.values()) {
			if (!shown.has(e.from.node.id) || !shown.has(e.to.node.id)) continue;
			const color = e.color ? colorAt(e.lineGroupEl as unknown as HTMLElement, e.color) : "";
			// Its route as on the board (right angles, straight, bends dragged by hand), else the curve.
			let points: { x: number; y: number }[] | undefined;
			try {
				points = routeEdge(e, this.ctx.data.edge(e).get(), routingState.defaultRoute, 0)?.points;
			} catch {
				points = undefined;
			}
			edges.push({ from: e.from.node.id, to: e.to.node.id, fromSide: e.from.side, toSide: e.to.side, color: color && !color.includes("var(") ? color : "", fromEnd: e.from.end === "arrow", toEnd: (e.to.end ?? "arrow") === "arrow", label: e.label ?? "", ...(points && points.length >= 2 ? { points } : {}) });
		}
		this.nativeEdges = edges;
		this.native = { cards, carriers, sheets: paperHost.api?.sheets(this.canvas) ?? [] };
		this.localFor = null;
		this.localize();
		this.readSpec();
	}

	/** The page format's options (one page at a time, ruling, desk) and the sheets the bar shows. */
	private readSpec(): void {
		const spec = this.ctx.data.root(this.canvas).get().paper;
		this.single = !!spec?.single && this.native.sheets.length > 0;
		this.pattern = spec?.pattern;
		this.ruling = { ...(spec?.ruleColor ? { color: spec.ruleColor } : {}), ...(spec?.ruleWidth ? { width: spec.ruleWidth } : {}), ...(spec?.ruleGap ? { gap: spec.ruleGap } : {}) };
		// The desk's color is the note's own (read on every build: the theme is read once).
		if (this.theme) this.theme.desk = spec?.desk;
		if (this.sheetIdx >= this.sheets.length) this.sheetIdx = Math.max(0, this.sheets.length - 1);
		// Sheets turned on or off: the bar's sheet buttons follow.
		const sig = `${this.sheets.length > 0}|${this.single}`;
		if (this.barSig !== null && sig !== this.barSig) queueMicrotask(() => !this.destroyed && this.renderBar());
		this.barSig = sig;
	}

	/** A drawing as drawn here. Ink drawn deep: in its own frame, its box from its strokes (the card's is only approximate). */
	private static carrierOf(n: CanvasNodeLike, extra: OpcNode): PaperCarrier & { f: string } {
		const strokes = extra.strokes ?? [];
		if (extra.inkFrame) {
			const frame = carrierFrameIn(n, extra, extra.inkFrame);
			return { id: n.id, f: extra.inkFrame, frame, strokes, box: inkBox(strokes, frame), zIndex: n.zIndex };
		}
		return { id: n.id, f: "", frame: carrierFrame(n, extra), strokes, box: { x: n.x, y: n.y, width: n.width, height: n.height }, zIndex: n.zIndex };
	}

	/**
	 * One card changed. A drawing being moved or resized (the pen bar's lasso, many times a
	 * second) is updated alone, without reading the whole board again: moving strokes stays smooth.
	 */
	nodeChanged(node: CanvasNodeLike): void {
		if (this.mode === "board" || this.modelDirty) return this.boardChanged();
		const i = this.native.carriers.findIndex((c) => c.id === node.id);
		const extra = this.ctx.data.node(node).get();
		if (i < 0 || extra.kind !== "ink" || isOffBoard(node)) return this.boardChanged();
		this.native.carriers[i] = InfinitePaper.carrierOf(node, extra);
		this.localFor = null;
		this.request();
	}

	/** Converts what is drawn to the camera's frame (once per frame change or model change). */
	private localize(): void {
		const f = this.cam.f ?? "";
		if (this.localFor === f) return;
		this.localFor = f;
		const n = this.native;
		this.edges = f ? this.nativeEdges.map((e) => (e.points ? { ...e, points: e.points.map((q) => convert("", q.x, q.y, f)) } : e)) : this.nativeEdges;
		if (!f) {
			this.cards = n.cards;
			this.sheets = n.sheets;
		} else {
			this.cards = n.cards.map((c) => {
				const b = boxIn("", { x: c.x, y: c.y, width: c.w, height: c.h }, f);
				return { ...c, x: b.x, y: b.y, w: b.width, h: b.height };
			});
			this.sheets = n.sheets.map((sh) => boxIn("", sh, f));
		}
		this.carriers = n.carriers.map((c) => {
			if (c.f === f) return c;
			const o = convert(c.f, c.frame.x, c.frame.y, f);
			const frame = { x: o.x, y: o.y, s: (c.frame.s ?? 1) * scaleBetween(c.f, f) };
			// From a frame above the camera's: placed point by point from there when large on screen.
			const above = depthOf(c.f) < depthOf(f);
			return { ...c, frame, box: boxIn(c.f, c.box, f), ...(above ? { src: { f: c.f, x: c.frame.x, y: c.frame.y, s: c.frame.s ?? 1, to: f } } : {}) };
		});
	}

	private readTheme(): PaperTheme {
		const s = getComputedStyle(this.el);
		const v = (name: string, fallback: string) => s.getPropertyValue(name).trim() || fallback;
		const spec = this.ctx.data.root(this.canvas).get().paper;
		const link = Number((this.ctx.settings as { linkSize?: number }).linkSize);
		return {
			...(spec?.desk ? { desk: spec.desk } : {}),
			...(Number.isFinite(link) && link > 0 ? { linkSize: link } : {}),
			linkNames: !!(this.ctx.settings as { linkNames?: boolean }).linkNames,
			dark: this.el.doc.body.hasClass("theme-dark"),
			card: v("--background-primary-alt", "#f5f5f5"),
			border: v("--background-modifier-border", "#ccc"),
			text: v("--text-normal", "#222"),
			font: v("--font-text", "sans-serif"),
			page: v("--background-primary", "#fff"),
			accent: v("--interactive-accent", "#7b6cd9"),
		};
	}

	// ---------- drawing ----------

	private request(): void {
		if (this.frame || this.destroyed) return;
		this.frame = this.el.win.requestAnimationFrame(() => {
			this.frame = 0;
			this.draw();
		});
	}

	/** Draws now (the next frame does it anyway; tests call it). */
	draw(): void {
		if (this.destroyed) return;
		const t0 = performance.now();
		if (this.mode === "board") {
			// The board draws itself: only the sheets (for the bar and the camera) are kept up to date.
			if (this.modelDirty) {
				this.native.sheets = paperHost.api?.sheets(this.canvas) ?? [];
				this.localFor = null;
				this.localize();
				this.readSpec();
			}
			this.updateZoomLabel();
			this.updateSheetLabel();
			const waiters = this.settleWaiters;
			this.settleWaiters = [];
			for (const done of waiters) done();
			return;
		}
		if (this.modelDirty) this.build();
		this.localize();
		const box = this.el.getBoundingClientRect();
		const dpr = this.el.win.devicePixelRatio || 1;
		const w = Math.max(1, Math.round(box.width));
		const h = Math.max(1, Math.round(box.height));
		if (w !== this.size.w || h !== this.size.h || dpr !== this.size.dpr) {
			this.size = { w, h, dpr };
			this.board.width = Math.round(w * dpr);
			this.board.height = Math.round(h * dpr);
			this.board.style.width = `${w}px`;
			this.board.style.height = `${h}px`;
			this.inkBoard.width = this.board.width;
			this.inkBoard.height = this.board.height;
			this.inkBoard.style.width = `${w}px`;
			this.inkBoard.style.height = `${h}px`;
		}
		this.theme ??= this.readTheme();
		const sheets = this.single ? this.sheets.slice(this.sheetIdx, this.sheetIdx + 1) : this.sheets;
		// Real cards where they can be shown; the canvas under them draws the rest, the ink goes over them.
		const real = this.cardLayer.sync(this.cards, this.cam, w, h, (id) => this.ownSize.get(id) ?? null, this.modelVersion);
		if (this.g && this.gi) {
			const under = drawPaper(this.g, w, h, dpr, this.cam, this.cards, this.carriers, this.theme, sheets, this.pattern, this.ruling, this.edges, { part: "under", skip: real });
			const ink = drawPaper(this.gi, w, h, dpr, this.cam, this.cards, this.carriers, this.theme, sheets, this.pattern, this.ruling, this.edges, { part: "ink" });
			this.lastStats = { ...under, carriers: ink.carriers, strokes: ink.strokes, dots: ink.dots, precise: ink.precise, real: real.size };
		}
		this.drawSelection(w, h);
		this.placeLayer();
		this.updateZoomLabel();
		this.updateSheetLabel();
		this.lastDrawMs = performance.now() - t0;
		const waiters = this.settleWaiters;
		this.settleWaiters = [];
		for (const done of waiters) done();
	}

	// ---------- the camera ----------

	/** Keeps the camera on the sheet shown (one page at a time) and not farther out than MIN_ZOOM; `cam` is in the lists' frame. */
	private clamp(cam: PaperCamera): PaperCamera {
		let z = cam.f ? cam.z : Math.max(MIN_ZOOM, cam.z);
		const sheet = this.single ? this.sheets[this.sheetIdx] : undefined;
		if (!sheet) return z === cam.z ? cam : { ...cam, z };
		// One page at a time: the view stays on the sheet (it can't zoom out past the whole sheet).
		const r = this.el.getBoundingClientRect();
		const w = Math.max(1, r.width);
		const h = Math.max(1, r.height);
		z = Math.max(z, Math.min(w / sheet.width, h / sheet.height) * 0.96);
		// It moves freely over the sheet, up to an edge in the middle of the view (more turns the page).
		const keep = (c: number, start: number, size: number) => Math.min(start + size, Math.max(start, c));
		return { ...cam, z, cx: keep(cam.cx, sheet.x, sheet.width), cy: keep(cam.cy, sheet.y, sheet.height) };
	}

	/** The camera in its frame: the deepest one its zoom fits, kept in bounds; the lists follow. */
	private normalize(cam: PaperCamera): PaperCamera {
		let c: PaperCamera = anchor({ f: cam.f ?? "", cx: cam.cx, cy: cam.cy, z: cam.z });
		for (let i = 0; i < 3; i++) {
			this.cam = c;
			this.localize();
			const kept = this.clamp(c);
			const next = anchor({ f: kept.f ?? "", cx: kept.cx, cy: kept.cy, z: kept.z });
			if (next.f === c.f && next.cx === c.cx && next.cy === c.cy && next.z === c.z) break;
			c = next;
		}
		this.cam = c.f ? c : { cx: c.cx, cy: c.cy, z: c.z };
		this.localize();
		return this.cam;
	}

	/** Goes straight to `cam` (any frame); one page at a time, the sheet under it is shown. */
	private jump(cam: PaperCamera, remember = true): void {
		this.cam = anchor({ f: cam.f ?? "", cx: cam.cx, cy: cam.cy, z: cam.z });
		this.localize();
		if (this.single) this.sheetIdx = this.nearestSheet(this.cam.cy);
		if (remember) this.setCamera(this.cam);
		else this.normalize(this.cam);
	}

	private mid(): { x: number; y: number } {
		const r = this.el.getBoundingClientRect();
		return { x: r.width / 2, y: r.height / 2 };
	}

	/** The point under a point on screen (client px), in the camera's frame. */
	toLocal(clientX: number, clientY: number): { x: number; y: number } {
		const r = this.el.getBoundingClientRect();
		return { x: this.cam.cx + (clientX - r.left - r.width / 2) / this.cam.z, y: this.cam.cy + (clientY - r.top - r.height / 2) / this.cam.z };
	}

	/** The board point under a point on screen (as closely as board numbers can, deep in the zoom). */
	toBoard(clientX: number, clientY: number): { x: number; y: number } {
		const p = this.toLocal(clientX, clientY);
		return this.cam.f ? convert(this.cam.f, p.x, p.y, "") : p;
	}

	camera(): PaperCamera {
		return { ...this.cam };
	}

	/** The camera's frame, to spread into a camera of the same frame. */
	private frameOnly(): { f?: string } {
		return this.cam.f ? { f: this.cam.f } : {};
	}

	/** log10 of the zoom as on the board (100% = 0): it goes far past what one number can hold. */
	zoomLog10(): number {
		return boardZoomLog10(this.cam.f, this.cam.z);
	}

	/** Pixels per unit of frame `f` at camera `cam`. */
	private static zoomIn(cam: PaperCamera, f: string): number {
		return cam.z * scaleBetween(f, cam.f ?? "");
	}

	/** What the note remembers on this device. */
	state(): PaperState {
		const pages: Record<string, PaperCamera> = {};
		for (const [k, v] of this.pageCams) if (k !== this.page) pages[k] = v;
		return { cam: this.camera(), ...(this.page ? { page: this.page } : {}), ...(Object.keys(pages).length ? { pages } : {}), ...(this.fixedZ ? { fixedZ: this.fixedZ, ...(this.fixedF ? { fixedF: this.fixedF } : {}) } : {}) };
	}

	/** The pen's size: kept on the paper (true) or the same on screen at every zoom. */
	penFixed(): boolean {
		return this.fixedZ !== null;
	}

	setPenFixed(on: boolean): void {
		this.fixedZ = on ? this.cam.z : null;
		this.fixedF = on ? (this.cam.f ?? "") : "";
		this.host.moved(this.state());
		this.renderBar();
	}

	/** The pen's width factor: 1 / pixels per unit of the camera's frame (at the kept zoom, when the size is kept on the paper). */
	private penScale(): number {
		if (this.fixedZ === null) return 1 / this.cam.z;
		// The kept zoom, in the camera's frame: pixels per unit there.
		return 1 / (this.fixedZ * scaleBetween(this.cam.f ?? "", this.fixedF));
	}

	setCamera(cam: PaperCamera): void {
		if (![cam.cx, cam.cy, cam.z].every(Number.isFinite) || cam.z <= 0) return;
		if (cam.f !== undefined && !isFrameId(cam.f)) return;
		this.normalize(cam);
		this.afterCamera();
		this.host.moved(this.state());
		this.request();
	}

	/** Zooms by `factor` keeping the point under (clientX, clientY) still. */
	zoomAt(factor: number, clientX: number, clientY: number): void {
		if (!Number.isFinite(factor) || factor <= 0) return;
		const p = this.toLocal(clientX, clientY);
		const r = this.el.getBoundingClientRect();
		const z = this.clamp({ ...this.cam, z: this.cam.z * factor }).z;
		this.setCamera({ ...this.cam, z, cx: p.x - (clientX - r.left - r.width / 2) / z, cy: p.y - (clientY - r.top - r.height / 2) / z });
	}

	/** Moves the view by a screen distance; `gesture`: a finger is moving it (one page at a time, pushing on turns the page). */
	panBy(dx: number, dy: number, gesture = !!this.pan): void {
		const want = this.cam.cy - dy / this.cam.z;
		const f = this.cam.f;
		this.setCamera({ ...this.cam, cx: this.cam.cx - dx / this.cam.z, cy: want });
		if (!this.single || !gesture) return;
		// One page at a time: pushing on past the sheet's bottom (top) turns to the next (previous) page.
		const stuck = f === this.cam.f ? (want - this.cam.cy) * this.cam.z : 0;
		this.overscroll = Math.abs(stuck) > 0.5 ? this.overscroll + stuck : 0;
		if (Math.abs(this.overscroll) > 120) {
			const dir = this.overscroll > 0 ? 1 : -1;
			this.overscroll = 0;
			this.pan = null;
			this.goSheet(this.sheetIdx + dir);
		}
	}

	private zoomBy(factor: number): void {
		const r = this.el.getBoundingClientRect();
		this.flyTo({ ...this.cam, z: this.cam.z * factor }, r.left + r.width / 2, r.top + r.height / 2);
	}

	/** Glides to `to` (zoom evenly in scale), from any frame to any frame. */
	flyTo(to: PaperCamera, _x?: number, _y?: number): void {
		this.stopFly();
		// The trip is worked out in the deeper of the two frames (the numbers stay exact where it ends or starts close in).
		const fa = this.cam.f ?? "";
		const fb = to.f ?? "";
		const T = depthOf(fb) >= depthOf(fa) ? fb : fa;
		const inT = (c: PaperCamera) => {
			const p = convert(c.f ?? "", c.cx, c.cy, T);
			return { cx: p.x, cy: p.y, z: InfinitePaper.zoomIn(c, T) };
		};
		const from = inT(this.cam);
		const target = inT(to);
		const t0 = performance.now();
		const la = Math.log(from.z);
		const lb = Math.log(target.z);
		const step = () => {
			const t = Math.min(1, (performance.now() - t0) / FLY_MS);
			if (t >= 1) {
				this.fly = 0;
				this.setCamera(to);
				return;
			}
			const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
			const z = Math.exp(la + (lb - la) * e);
			// The middle keeps pace with the zoom (a long trip far out does not rush past close in),
			// measured from the end so that the last steps, close in, stay exact.
			let rest = 1 - e;
			if (Math.abs(lb - la) > 1e-6) rest = (1 / z - 1 / target.z) / (1 / from.z - 1 / target.z);
			this.setCamera({ ...(T ? { f: T } : {}), z, cx: target.cx + (from.cx - target.cx) * rest, cy: target.cy + (from.cy - target.cy) * rest });
			this.fly = this.el.win.requestAnimationFrame(step);
		};
		this.fly = this.el.win.requestAnimationFrame(step);
	}

	private stopFly(): void {
		if (this.fly) this.el.win.cancelAnimationFrame(this.fly);
		this.fly = 0;
	}

	// ---------- the board under the paper ----------

	/** The board shows the camera's view itself: no frame below the board's, within its zoom range. */
	private boardFits(): boolean {
		// One engine at every zoom: the paper draws the real cards itself (cards.ts), the board stays under it.
		if (BOARD_SHOWN) return !this.cam.f && this.cam.z >= BOARD_MIN * 0.9999 && this.cam.z <= this.boardMax * 1.0001;
		return false;
	}

	isBoardMode(): boolean {
		return this.mode === "board";
	}

	/** After the camera moved: the board or the paper shows it, and the board follows. */
	private afterCamera(): void {
		this.updateMode();
		if (this.mode === "board") this.writeBoard();
	}

	/** Board or paper, by the zoom. Back to the board only once the paper's own gesture is over (it goes on where it is). */
	private updateMode(): void {
		const want = this.boardFits() ? "board" : "paper";
		if (want === this.mode) return;
		// (A gesture of the paper's own goes on: its fingers stay with it, the board follows its moves.)
		logTrace("infinite-paper: mode", want, `zoom ${this.zoomText(this.cam.z)}`, this.cam.f ? `frame depth ${depthOf(this.cam.f)}` : "board frame", `board up to ${Math.round(this.boardMax * 100)}%`);
		this.setMode(want);
	}

	private setMode(mode: "board" | "paper"): void {
		this.mode = mode;
		const board = mode === "board";
		this.el.toggleClass("is-board", board);
		this.canvas.wrapperEl.toggleClass("opc-paper-board", board);
		if (board) {
			this.writeBoard();
			this.startSync();
		} else {
			this.stopSync();
			this.modelDirty = true;
			// The board's selection, its menus and its lasso are under the paper now: let go of them.
			if (lassoHost.api?.active(this.canvas)) lassoHost.api.toggle(this.canvas);
			if (this.canvas.selection.size) this.canvas.deselectAll();
		}
		// The pen goes on on the other surface (once the fingers moving the view lift).
		if (this.inking) {
			if (this.touches.size) this.inkSwap = true;
			else this.startInk();
		}
		this.renderBar();
		this.request();
	}

	/** Puts the board's view where the camera is, at once (no glide). */
	private writeBoard(): void {
		const v = this.canvas as unknown as BoardViewport;
		const zoom = Math.log2(this.cam.z);
		const w = this.boardWrite;
		if (w && w.x === this.cam.cx && w.y === this.cam.cy && w.zoom === zoom && v.tx === w.x && v.ty === w.y && v.tZoom === zoom) return;
		v.tx = v.x = this.cam.cx;
		v.ty = v.y = this.cam.cy;
		v.tZoom = v.zoom = zoom;
		try {
			v.scale = 2 ** zoom;
		} catch {
			// Worked out by the board itself.
		}
		this.canvas.zoomCenter = null;
		this.canvas.markViewportChanged();
		this.boardWrite = { x: this.cam.cx, y: this.cam.cy, zoom, t: performance.now() };
	}

	private startSync(): void {
		if (this.syncFrame) return;
		const tick = () => {
			this.syncFrame = 0;
			if (this.destroyed || this.mode !== "board") return;
			try {
				this.syncBoard();
			} catch (e) {
				logError("infinite-paper: board view", e);
			}
			this.syncFrame = this.el.win.requestAnimationFrame(tick);
		};
		this.syncFrame = this.el.win.requestAnimationFrame(tick);
	}

	private stopSync(): void {
		if (this.syncFrame) this.el.win.cancelAnimationFrame(this.syncFrame);
		this.syncFrame = 0;
	}

	/** The board moved its view on its own (its buttons, "zoom to selection", a page shown): the camera follows. */
	private syncBoard(): void {
		const lasso = !!lassoHost.api?.active(this.canvas);
		if (lasso !== this.lassoWas) {
			this.lassoWas = lasso;
			this.renderBar();
		}
		const v = this.canvas as unknown as BoardViewport;
		if (![v.tx, v.ty, v.tZoom].every(Number.isFinite)) return;
		const w = this.boardWrite;
		const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));
		if (w && near(v.tx, w.x) && near(v.ty, w.y) && near(v.tZoom, w.zoom)) return;
		if (w && performance.now() - w.t < 1000 && w.zoom > Math.log2(CORE_MAX) + 0.01 && Math.abs(v.tZoom - Math.log2(CORE_MAX)) < 1e-6 && near(v.tx, w.x) && near(v.ty, w.y)) {
			// The board put its zoom back to its own limit right after it was set past it: it would not
			// go that far in. From its limit on, the paper draws.
			logTrace("infinite-paper: the board refused", `zoom ${Math.round(2 ** w.zoom * 100)}%`, "-> paper from 200%");
			this.boardMax = Math.max(CORE_MAX, 2 ** v.tZoom);
			this.boardWrite = null;
			this.updateMode();
			return;
		}
		this.boardWrite = { x: v.tx, y: v.ty, zoom: v.tZoom, t: 0 };
		this.cam = { cx: v.tx, cy: v.ty, z: 2 ** v.tZoom };
		this.localFor = null;
		this.localize();
		// One page at a time: the board's own moves stay on the sheet too.
		const kept = this.clamp(this.cam);
		if (kept.cx !== this.cam.cx || kept.cy !== this.cam.cy || kept.z !== this.cam.z) this.setCamera(kept);
		else {
			this.updateMode();
			this.host.moved(this.state());
			this.request();
		}
	}

	/** Pens and fingers anywhere (the drawing surface changes once they lift), and fingers on the board in board mode. */
	private onWinDown = (e: PointerEvent) => {
		if (!e.isTrusted) return;
		// A new gesture: presses whose release was lost are dropped.
		if (e.isPrimary) this.touches.clear();
		if (e.isPrimary && e.pointerType === "pen") this.pens.clear();
		if (e.pointerType !== "mouse") this.touches.add(e.pointerId);
		if (e.pointerType === "pen") this.pens.add(e.pointerId);
		const bg = this.bg;
		if (e.isPrimary) {
			bg.fingers.clear();
			bg.taken = false;
			bg.pinch = null;
			bg.pan = null;
		}
		if (this.mode !== "board" || e.pointerType !== "touch") return;
		const target = e.target as HTMLElement | null;
		if (!target || !this.canvas.wrapperEl.contains(target) || target.closest?.(OWN_UI) || this.pens.size) return;
		bg.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, target, primary: e.isPrimary, board: onBoard(target) });
		if (bg.taken) {
			this.hold(e);
			this.bgRestart();
			return;
		}
		// Two fingers: the view zooms from here (the board's own pinch stops at 200%), also while drawing.
		if (bg.fingers.size >= 2) this.take(e);
	};

	private onWinMove = (e: PointerEvent) => {
		if (!e.isTrusted) return;
		const bg = this.bg;
		const f = bg.fingers.get(e.pointerId);
		if (!f) return;
		f.x = e.clientX;
		f.y = e.clientY;
		if (!bg.taken) {
			// One finger on the empty board past the board's own zoom (or one page at a time: it turns
			// pages): moved from here too.
			const far = this.cam.z > CORE_MAX * 1.001 || this.single;
			if (bg.fingers.size === 1 && f.board && far && !this.pens.size && Math.hypot(f.x - f.x0, f.y - f.y0) > TAP_SLOP) this.take(e);
			return;
		}
		this.hold(e);
		if (bg.pinch && bg.fingers.size >= 2) {
			const [a, b] = [...bg.fingers.values()];
			const d = Math.max(1, Math.hypot(a!.x - b!.x, a!.y - b!.y));
			const mx = (a!.x + b!.x) / 2;
			const my = (a!.y + b!.y) / 2;
			this.panBy(mx - bg.pinch.mx, my - bg.pinch.my, true);
			this.zoomAt(fasterFactor(d / bg.pinch.d, navSpeed.z), mx, my);
			bg.pinch = { d, mx, my };
			return;
		}
		const p = bg.pan;
		if (!p || p.id !== e.pointerId) return;
		this.panBy((e.clientX - p.x) * navSpeed.k, (e.clientY - p.y) * navSpeed.k, true);
		p.x = e.clientX;
		p.y = e.clientY;
	};

	private onWinUp = (e: PointerEvent) => {
		if (!e.isTrusted) return;
		this.touches.delete(e.pointerId);
		this.pens.delete(e.pointerId);
		const bg = this.bg;
		if (bg.fingers.has(e.pointerId)) {
			bg.fingers.delete(e.pointerId);
			if (bg.taken) {
				this.hold(e);
				if (bg.fingers.size) this.bgRestart();
				else {
					bg.taken = false;
					bg.pinch = null;
					bg.pan = null;
				}
			}
		}
		if (!this.touches.size) this.gestureOver();
	};

	/** Everything lifted: back to the board if the view is within its range, and the pen on the surface shown. */
	private gestureOver(): void {
		if (this.destroyed) return;
		this.updateMode();
		if (this.inkSwap) {
			this.inkSwap = false;
			if (this.inking) this.startInk();
		}
	}

	/** This gesture is the paper's: the board lets go of the fingers it heard (its pan or long press ends there). */
	private take(e: PointerEvent): void {
		const bg = this.bg;
		for (const [id, f] of bg.fingers) {
			if (id === e.pointerId && e.type === "pointerdown") continue;
			f.target?.dispatchEvent(new PointerEvent("pointercancel", { pointerId: id, pointerType: "touch", isPrimary: f.primary, clientX: f.x, clientY: f.y, bubbles: true, cancelable: true }));
		}
		bg.taken = true;
		this.hold(e);
		this.stopFly();
		this.bgRestart();
	}

	private hold(e: Event): void {
		e.preventDefault();
		e.stopImmediatePropagation();
	}

	/** Fingers changed: a pinch with two, a pan with one. */
	private bgRestart(): void {
		const bg = this.bg;
		const list = [...bg.fingers.entries()];
		if (list.length >= 2) {
			const a = list[0]![1];
			const b = list[1]![1];
			bg.pinch = { d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
			bg.pan = null;
		} else if (list.length === 1) {
			const [id, f] = list[0]!;
			bg.pinch = null;
			bg.pan = { id, x: f.x, y: f.y };
		}
	}

	/** The wheel over the board: zooming goes past the board's 200% from here (and so does scrolling, once past it). */
	private onWinWheel = (e: WheelEvent) => {
		if (!e.isTrusted || this.mode !== "board") return;
		const target = e.target as HTMLElement | null;
		if (!target || !this.canvas.wrapperEl.contains(target) || target.closest?.(OWN_UI)) return;
		const zoom = e.ctrlKey || e.metaKey;
		if (!zoom && (this.cam.z <= CORE_MAX * 1.001 || target.closest(".canvas-node.is-focused, .is-editing"))) return;
		this.hold(e);
		this.stopFly();
		const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
		if (zoom) this.zoomAt(fasterFactor(Math.exp((-e.deltaY * unit) / 200), navSpeed.z), e.clientX, e.clientY);
		else this.panBy(-e.deltaX * unit * navSpeed.k, -e.deltaY * unit * navSpeed.k);
	};

	/** Back to the board's own size (100%) where the view is. */
	actualSize(): void {
		const p = this.cam.f ? convert(this.cam.f, this.cam.cx, this.cam.cy, "") : { x: this.cam.cx, y: this.cam.cy };
		this.flyTo({ cx: p.x, cy: p.y, z: 1 });
	}

	/** The whole drawing (ink and cards) in view. */
	fitAll(): void {
		let minX = Infinity;
		let minY = Infinity;
		let maxX = -Infinity;
		let maxY = -Infinity;
		if (this.modelDirty) this.build();
		this.localize();
		const add = (x: number, y: number, w: number, h: number) => {
			minX = Math.min(minX, x);
			minY = Math.min(minY, y);
			maxX = Math.max(maxX, x + w);
			maxY = Math.max(maxY, y + h);
		};
		for (const c of this.cards) add(c.x, c.y, c.w, c.h);
		for (const c of this.carriers) add(c.box.x, c.box.y, c.box.width, c.box.height);
		if (!Number.isFinite(minX)) return;
		const r = this.el.getBoundingClientRect();
		const z = Math.min((r.width * 0.9) / Math.max(1, maxX - minX), (r.height * 0.9) / Math.max(1, maxY - minY));
		this.flyTo({ ...(this.cam.f ? { f: this.cam.f } : {}), cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, z });
	}

	// ---------- the bar ----------

	private renderBar(): void {
		const bar = this.bar;
		bar.empty();
		// Board mode: the paper lets taps through to the board, but for "write at this size" and "link here".
		this.el.toggleClass("is-catching", this.picking || this.linking);
		const t = this.ctx.t;
		const button = (icon: string, label: string, run: () => void, active = false) => {
			const b = bar.createEl("button", { cls: "clickable-icon opc-paper-button", attr: { "aria-label": label } });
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
		const step = this.step();
		button("zoom-out", t("infinitePaper.zoomOut"), () => this.zoomBy(fasterFactor(1 / step, navSpeed.z)));
		this.zoomLabel = bar.createEl("button", { cls: "opc-paper-zoom", attr: { "aria-label": t("infinitePaper.actualSize") } });
		this.zoomLabel.addEventListener("pointerdown", (e) => e.stopPropagation());
		this.zoomLabel.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			this.actualSize();
		});
		button("zoom-in", t("infinitePaper.zoomIn"), () => this.zoomBy(fasterFactor(step, navSpeed.z)));
		navSpeedHost.mountChip?.(bar, "clickable-icon opc-paper-button");
		button("maximize", t("infinitePaper.fit"), () => this.fitAll());
		// Bookmarks: named places and zooms of this canvas, in a panel.
		button("bookmark", t("infinitePaper.marks"), () => this.toggleMarks(), !!this.marks);
		button("pipette", t("infinitePaper.pickSize"), () => {
			this.picking = !this.picking;
			this.linking = false;
			this.renderBar();
		}, this.picking);
		// The pen's size: the same on screen at every zoom, or kept on the paper (zooming in, it looks bigger).
		const fixed = this.penFixed();
		button(fixed ? "lock" : "lock-open", t(fixed ? "infinitePaper.penFixed.on" : "infinitePaper.penFixed"), () => {
			this.setPenFixed(!fixed);
			new Notice(t(fixed ? "infinitePaper.penFixed.offDone" : "infinitePaper.penFixed.onDone"));
		}, fixed);
		// Sheets of paper: turn them (the last "next" adds one), and the page format.
		this.sheetLabel = null;
		if (this.sheets.length) {
			button("chevron-up", t("infinitePaper.sheetPrev"), () => this.goSheet(this.sheetAt() - 1));
			this.sheetLabel = bar.createSpan({ cls: "opc-paper-sheet-label" });
			button("chevron-down", t("infinitePaper.sheetNext"), () => this.goSheet(this.sheetAt() + 1));
		}
		if (paperHost.api && !this.canvas.readonly) button("file-text", t("infinitePaper.format"), () => paperHost.api?.setUp(this.canvas));
		// Pages: a link to a new page, the index of pages and subpages, back to the page above.
		const pages = pagesHost.api;
		if (pages) {
			if (!this.canvas.readonly)
				button("file-plus-2", t("infinitePaper.link"), () => {
					this.linking = !this.linking;
					this.picking = false;
					if (this.linking) new Notice(t("infinitePaper.link.hint"));
					this.renderBar();
				}, this.linking);
			button("list-tree", t("infinitePaper.index"), () => void pages.openIndex());
			const info = this.page ? pages.pages(this.canvas).find((p) => p.id === this.page) : undefined;
			if (info) button("arrow-up-left", t("infinitePaper.parent"), () => this.follow(info.root));
		}
		if (!this.canvas.readonly) {
			const pinned = !!this.ctx.data.root(this.canvas).get().paperView;
			button(pinned ? "pin-off" : "pin", t(pinned ? "infinitePaper.openHere.on" : "infinitePaper.openHere"), () => {
				mutate(this.ctx, this.canvas, () => this.ctx.data.root(this.canvas).set({ paperView: pinned ? undefined : true }));
				this.renderBar();
			}, pinned);
		}
		if (!this.canvas.readonly) {
			button("undo-2", t("infinitePaper.undo"), () => this.canvas.undo());
			button("redo-2", t("infinitePaper.redo"), () => this.canvas.redo());
			if (inkHost.api) button("pen-tool", t("drawing.command"), () => this.toggleInk(), this.inking);
			// The lasso. Within the board's zoom: the board's own (cards, connectors and strokes, with
			// all its actions). Deeper: the pen bar's lasso (strokes: move, resize, delete, to a page).
			const api = inkHost.api;
			const lasso = lassoHost.api;
			if (this.mode === "board" && lasso) {
				this.lassoWas = lasso.active(this.canvas);
				button("lasso-select", t("infinitePaper.lasso.board"), () => {
					const on = lasso.active(this.canvas);
					lasso.toggle(this.canvas);
					if (!on) new Notice(t("infinitePaper.lasso.boardHint"));
					this.renderBar();
				}, this.lassoWas);
			} else if (api?.setTool) {
				const on = this.inking && api.tool?.() === "select";
				button("lasso", t("infinitePaper.lasso"), () => {
					// Tapped again: back to the pen.
					if (on) api.setTool?.(this.canvas, this.lastPen);
					else {
						if (!this.inking) this.toggleInk();
						const tool = api.tool?.();
						if (tool && tool !== "select" && tool !== "eraser") this.lastPen = tool;
						api.setTool?.(this.canvas, "select");
						new Notice(t("infinitePaper.lasso.hint"));
					}
					this.renderBar();
				}, on);
			}
		}
		button("x", t("infinitePaper.close"), () => this.host.close());
		this.updateZoomLabel();
	}

	private step(): number {
		const v = Number((this.ctx.settings as { zoomStep?: number }).zoomStep);
		return Number.isFinite(v) && v > 1 ? v : 1.6;
	}

	// ---------- bookmarks ----------

	private marks: MarksPanel | null = null;

	toggleMarks(): void {
		if (this.marks) {
			this.marks.destroy();
			this.marks = null;
		} else {
			const root = () => this.ctx.data.root(this.canvas);
			this.marks = new MarksPanel(this.el, {
				app: this.app,
				t: this.ctx.t as (key: string, vars?: Record<string, string>) => string,
				readonly: this.canvas.readonly,
				list: () => root().get().paperMarks ?? [],
				save: (list) => void mutate(this.ctx, this.canvas, () => root().set({ paperMarks: list.length ? list : undefined })),
				here: () => ({ ...(this.cam.f ? { f: this.cam.f } : {}), cx: this.cam.cx, cy: this.cam.cy, z: this.cam.z, ...(this.page ? { page: this.page } : {}) }),
				go: (m) => this.goMark(m),
				newId: () => randomId(8),
			}, () => this.toggleMarks());
		}
		this.renderBar();
	}

	/** Flies to a bookmark (showing its page first). */
	goMark(m: { cx: number; cy: number; z: number; f?: string; page?: string }): void {
		const pages = pagesHost.api;
		const page = m.page ?? "";
		if (pages && page !== this.page && (page === "" || pages.pages(this.canvas).some((p) => p.id === page))) {
			pages.show(this.canvas, page);
			this.pageShown();
		}
		this.stopFly();
		this.flyTo({ ...(m.f ? { f: m.f } : {}), cx: m.cx, cy: m.cy, z: m.z });
	}

	/** The zoom as on the board, readable however deep: 250%, 1:400, or 3.2·10¹⁵ %. */
	private zoomText(z: number, f = this.cam.f): string {
		const log = boardZoomLog10(f, z);
		if (log < 10) {
			const b = 10 ** log;
			return b >= 0.01 ? `${Math.round(b * 100).toLocaleString()}%` : `1:${Math.round(1 / b).toLocaleString()}`;
		}
		// Past ten billion: a power of ten (of the percentage).
		const p = log + 2;
		let e = Math.floor(p);
		let m = Math.round(10 ** (p - e) * 10) / 10;
		if (m >= 10) {
			m = 1;
			e++;
		}
		const sup = String(e).replace(/[0-9]/g, (d) => "⁰¹²³⁴⁵⁶⁷⁸⁹"[Number(d)]!);
		return `${m.toLocaleString()}·10${sup} %`;
	}

	/**
	 * "Write at this size": the stroke under (clientX, clientY), and the zoom at which the pen
	 * draws it again at the same size (its width over the pen's width). Null: no stroke there.
	 */
	private strokeAt(clientX: number, clientY: number): { width: number; tool: string } | null {
		if (this.modelDirty) this.build();
		this.localize();
		const p = this.toLocal(clientX, clientY);
		const reach = 14 / this.cam.z;
		let best: { d: number; width: number; tool: string } | null = null;
		for (const c of this.carriers) {
			const b = c.box;
			if (p.x < b.x - reach || p.y < b.y - reach || p.x > b.x + b.width + reach || p.y > b.y + b.height + reach) continue;
			const k = c.frame.s ?? 1;
			for (const s of c.strokes) {
				const width = s.size * k;
				for (const q of unpack(s.pts)) {
					const d = Math.hypot(q.x * k + c.frame.x - p.x, q.y * k + c.frame.y - p.y);
					if (d > reach + width / 2 || (best && d >= best.d)) continue;
					if (width > 0) best = { d, width, tool: s.tool };
				}
			}
		}
		return best ? { width: best.width, tool: best.tool } : null;
	}

	private updateZoomLabel(): void {
		const el = this.zoomLabel;
		if (!el) return;
		const z = this.cam.z;
		const text = this.zoomText(z);
		if (el.textContent !== text) el.setText(text);
	}

	// ---------- sheets ----------

	/** The sheet the view is on: the one shown (one at a time), else the one under the middle. */
	sheetAt(): number {
		if (!this.sheets.length) return -1;
		if (this.single) return this.sheetIdx;
		return this.nearestSheet(this.cam.cy);
	}

	private nearestSheet(cy: number): number {
		let best = 0;
		let bestD = Infinity;
		this.sheets.forEach((s, i) => {
			const d = cy < s.y ? s.y - cy : cy > s.y + s.height ? cy - s.y - s.height : 0;
			if (d < bestD) {
				bestD = d;
				best = i;
			}
		});
		return best;
	}

	/** Goes to sheet `i` (past the last: a new sheet), at its top. */
	goSheet(i: number): void {
		if (!this.sheets.length || i < 0) return;
		if (i >= this.sheets.length) {
			if (this.canvas.readonly || !paperHost.api?.addSheet(this.canvas, true)) return;
			this.build();
			if (i >= this.sheets.length) return;
		}
		const sheet = this.sheets[i]!;
		this.sheetIdx = i;
		this.stopFly();
		const r = this.el.getBoundingClientRect();
		const fit = Math.min(r.width / sheet.width, r.height / sheet.height) * 0.96;
		if (this.single) this.setCamera({ ...this.frameOnly(), cx: sheet.x + sheet.width / 2, cy: sheet.y + sheet.height / 2, z: Math.max(this.cam.z, fit) });
		else {
			// The same zoom, the top of the sheet at the top of the view.
			const z = this.cam.z;
			const cx = sheet.width * z <= r.width ? sheet.x + sheet.width / 2 : Math.min(sheet.x + sheet.width - r.width / 2 / z, Math.max(sheet.x + r.width / 2 / z, this.cam.cx));
			this.flyTo({ ...this.frameOnly(), z, cx, cy: sheet.y + (r.height / 2 - 24) / z });
		}
		this.request();
	}

	private updateSheetLabel(): void {
		const el = this.sheetLabel;
		if (!el) return;
		const text = `${this.sheetAt() + 1} / ${this.sheets.length}`;
		if (el.textContent !== text) el.setText(text);
	}

	// ---------- pages ----------

	/** The page shown changed (the index, a link, the bar): its own view, else its first sheet or its cards. */
	pageShown(): void {
		const page = pagesHost.api?.current(this.canvas) ?? "";
		if (page === this.page) return this.boardChanged();
		this.pageCams.set(this.page, this.camera());
		this.page = page;
		this.sheetIdx = 0;
		this.build();
		this.renderBar();
		const saved = this.pageCams.get(page);
		if (saved) this.jump(saved);
		else if (this.sheets.length) this.goSheet(0);
		else this.fitAll();
		this.request();
	}

	/** Follows a page link to the card at the other end, at the zoom last used on that page (else this one). */
	follow(id: string): boolean {
		// Zooms as on the board (pixels per board unit), whatever frame each view was in.
		const z0 = InfinitePaper.zoomIn(this.cam, "");
		const target = pagesHost.api?.follow(this.canvas, id);
		if (!target) return false;
		this.pageShown();
		const last = this.pageCams.get(this.page);
		const z = last ? InfinitePaper.zoomIn(last, "") : z0;
		this.stopFly();
		this.jump({ cx: target.x + target.width / 2, cy: target.y + target.height / 2, z });
		return true;
	}

	/** The page link card under a point on screen. */
	private linkAt(clientX: number, clientY: number): string | null {
		// Where the icons were drawn last (a little room around them for a finger).
		const r = this.el.getBoundingClientRect();
		const x = clientX - r.left;
		const y = clientY - r.top;
		const links = this.lastStats?.links ?? [];
		for (let i = links.length - 1; i >= 0; i--) {
			const l = links[i]!;
			if (x >= l.x0 - 8 && y >= l.y0 - 8 && x <= l.x1 + 8 && y <= l.y1 + 8) return l.id;
		}
		return null;
	}

	/** Asks a name, then makes the new page linked from (clientX, clientY) and goes there. */
	newLinkedPage(clientX: number, clientY: number, name?: string): void {
		this.newLinkedPageAt(this.toBoard(clientX, clientY), name);
	}

	/** The same from a board point. */
	private newLinkedPageAt(at: { x: number; y: number }, name?: string): void {
		const pages = pagesHost.api;
		if (!pages || this.canvas.readonly) return void new Notice(this.ctx.t("infinitePaper.noPages"));
		const make = (title: string) => {
			// The sign is as big on the paper as it looks now (28 px at this zoom).
			const made = pages.newLinkedPage(this.canvas, at, title, 1 / InfinitePaper.zoomIn(this.cam, ""));
			if (!made) return;
			// Where it was asked from, the link card sits at the size of the writing there.
			pages.show(this.canvas, made.page);
			this.pageShown();
			const r = this.el.getBoundingClientRect();
			const root = made.root;
			const sheet = this.sheets[0];
			if (sheet) this.goSheet(0);
			else this.flyTo({ cx: root.x + root.width / 2, cy: root.y + root.height / 2, z: Math.min(2, (r.width * 0.4) / Math.max(1, root.width)) });
		};
		const initial = this.ctx.t("infinitePaper.newPage.default", { n: String(pages.pages(this.canvas).length + 1) });
		if (name !== undefined) make(name || initial);
		else new NameModal(this.app, this.ctx.t("infinitePaper.newPage.title"), this.ctx.t("infinitePaper.newPage.name"), initial, this.ctx.t("infinitePaper.newPage.create"), (v) => make(v || initial)).open();
	}

	/** Puts a card listing every page and subpage (kept up to date) where the finger is. */
	private indexCardAt(clientX: number, clientY: number): void {
		const card = pagesHost.api?.insertIndexCard(this.canvas, this.toBoard(clientX, clientY));
		if (card) this.boardChanged();
	}

	/** A finger held still: the paper's menu at that point. */
	private longPress(clientX: number, clientY: number): void {
		const t = this.ctx.t;
		const menu = new Menu();
		const link = this.linkAt(clientX, clientY);
		if (link) menu.addItem((i) => i.setTitle(t("infinitePaper.longPress.follow")).setIcon("arrow-right-from-line").onClick(() => this.follow(link)));
		if (!this.canvas.readonly) {
			const card = this.cardAt(clientX, clientY);
			if (card) menu.addItem((i) => i.setTitle(t("infinitePaper.card.edit")).setIcon("pencil").onClick(() => this.editCard(card)));
			menu.addItem((i) => i.setTitle(t("infinitePaper.card.new")).setIcon("square-plus").onClick(() => this.newCardAt(clientX, clientY)));
		}
		if (pagesHost.api && !this.canvas.readonly) {
			menu.addItem((i) => i.setTitle(t("infinitePaper.longPress.link")).setIcon("file-plus-2").onClick(() => this.newLinkedPage(clientX, clientY)));
			menu.addItem((i) => i.setTitle(t("infinitePaper.longPress.index")).setIcon("list-tree").onClick(() => this.indexCardAt(clientX, clientY)));
		}
		if (this.sheets.length) {
			menu.addItem((i) => i.setTitle(t("infinitePaper.sheetNext")).setIcon("chevron-down").onClick(() => this.goSheet(this.sheetAt() + 1)));
		}
		menu.showAtPosition({ x: clientX, y: clientY });
	}

	// ---------- the question at a sheet's edge ----------

	private sheetIndexAt(p: { x: number; y: number }): number {
		return this.sheets.findIndex((s) => p.x >= s.x && p.y >= s.y && p.x <= s.x + s.width && p.y <= s.y + s.height);
	}

	/** After a stroke: one that started on a sheet and went past its edge asks to go on on a new page. */
	private checkEdge(): void {
		const from = this.strokeSheet;
		this.strokeSheet = -1;
		if (from < 0 || !(this.ctx.settings as { edgeAsk?: boolean }).edgeAsk) return;
		if (this.modelDirty) this.build();
		let out: { x: number; y: number } | null = null;
		for (const c of this.carriers) {
			const k = c.frame.s ?? 1;
			for (const st of c.strokes) {
				if (this.seen.has(st)) continue;
				this.seen.add(st);
				const sheet = this.sheets[from];
				if (!sheet || !(this.ctx.settings as { edgeAsk?: boolean }).edgeAsk) continue;
				const g = strokeGeom(st);
				const pad = 1 / this.cam.z;
				const x0 = c.frame.x + g.minX * k;
				const y0 = c.frame.y + g.minY * k;
				const x1 = c.frame.x + g.maxX * k;
				const y1 = c.frame.y + g.maxY * k;
				if (x0 < sheet.x - pad || y0 < sheet.y - pad || x1 > sheet.x + sheet.width + pad || y1 > sheet.y + sheet.height + pad) {
					const n = st.pts.length;
					const end = n >= 2 ? { x: c.frame.x + (st.pts[n - 3] ?? st.pts[0]!) * k, y: c.frame.y + (st.pts[n - 2] ?? st.pts[1]!) * k } : { x: x1, y: y1 };
					// The link goes on the sheet, by the edge the stroke crossed (not out on the desk).
					const m = Math.min(24 / this.cam.z, sheet.width / 2, sheet.height / 2);
					out = { x: Math.min(sheet.x + sheet.width - m, Math.max(sheet.x + m, end.x)), y: Math.min(sheet.y + sheet.height - m, Math.max(sheet.y + m, end.y)) };
				}
			}
		}
		// On the board (the camera may change frame before the answer).
		if (out) this.askEdge(this.cam.f ? convert(this.cam.f, out.x, out.y, "") : out, from);
	}

	private askEdge(at: { x: number; y: number }, from: number): void {
		this.ask?.remove();
		const t = this.ctx.t;
		const box = this.el.createDiv({ cls: "opc-paper-ask" });
		this.ask = box;
		box.addEventListener("pointerdown", (e) => e.stopPropagation());
		box.createSpan({ text: t("infinitePaper.edge.ask") });
		const close = () => {
			box.remove();
			if (this.ask === box) this.ask = null;
		};
		const add = (label: string, run: () => void, cta = false) => {
			const b = box.createEl("button", { text: label, cls: cta ? "mod-cta" : "" });
			b.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				close();
				run();
			});
		};
		add(t("infinitePaper.edge.next"), () => this.goSheet(from + 1), true);
		if (pagesHost.api) {
			// The link card goes where the stroke left the sheet.
			add(t("infinitePaper.edge.linked"), () => this.newLinkedPageAt(at));
		}
		add(t("infinitePaper.edge.no"), () => undefined);
		this.el.win.setTimeout(() => {
			if (this.ask === box) close();
		}, 9000);
	}

	// ---------- input ----------

	private onPick = (e: PointerEvent) => {
		if (this.linking && !(e.target as HTMLElement).closest(".opc-paper-bar, .opc-paper-ask, .opc-ink-toolbar, .opc-drawing-toolbar")) {
			e.preventDefault();
			e.stopImmediatePropagation();
			this.linking = false;
			this.renderBar();
			this.newLinkedPage(e.clientX, e.clientY);
			return;
		}
		if (!this.picking || (e.target as HTMLElement).closest(".opc-paper-bar, .opc-ink-toolbar, .opc-drawing-toolbar")) return;
		e.preventDefault();
		e.stopImmediatePropagation();
		this.picking = false;
		this.renderBar();
		const hit = this.strokeAt(e.clientX, e.clientY);
		if (!hit) return void new Notice(this.ctx.t("infinitePaper.pickSize.none"));
		// The zoom stays: the pen takes the stroke's tool and its width as seen now. Only past the
		// pen's size range does the view zoom, as little as it takes.
		const api = inkHost.api;
		const want = hit.width * this.cam.z;
		const set = api?.setPenSize?.(this.canvas, hit.tool, want);
		if (set === undefined) return;
		// Size kept on the paper: from now on the pen draws the stroke's own width at any zoom.
		if (this.fixedZ !== null) {
			this.fixedZ = set / hit.width;
			this.fixedF = this.cam.f ?? "";
		}
		if (Math.abs(set - want) > 0.05 * want + 0.05) {
			this.stopFly();
			this.zoomAt(set / hit.width / this.cam.z, e.clientX, e.clientY);
			new Notice(this.ctx.t("infinitePaper.pickSize.zoomed", { size: String(set), zoom: this.zoomText(this.cam.z) }));
		} else new Notice(this.ctx.t("infinitePaper.pickSize.done", { size: String(set) }));
	};

	private onDown = (e: PointerEvent) => {
		if ((e.target as HTMLElement).closest(".opc-paper-bar, .opc-ink-toolbar, .opc-drawing-toolbar, .opc-paper-sel-bar, .opc-paper-edit")) return;
		// Typing in a card: a press elsewhere ends it (the text is kept).
		if (this.editor) this.finishEdit();
		if (e.pointerType === "mouse" && e.button !== 0 && e.button !== 1) return;
		e.preventDefault();
		this.stopFly();
		this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		capturePointer(this.el, e.pointerId);
		if (this.pointers.size === 2) {
			const [a, b] = [...this.pointers.values()];
			this.pan = null;
			// A second finger during a card's drag: the drag is undone, the fingers zoom.
			if (this.press && (this.press.drag || this.press.resize) && this.press.moved) this.boardChanged();
			this.cancelPress();
			this.pinch = { d: Math.max(1, Math.hypot(a!.x - b!.x, a!.y - b!.y)), mx: (a!.x + b!.x) / 2, my: (a!.y + b!.y) / 2 };
			return;
		}
		if (this.pointers.size > 2) return;
		this.pan = { id: e.pointerId, x: e.clientX, y: e.clientY };
		this.overscroll = 0;
		// A tap follows a page link; a finger held still opens the paper's menu.
		this.cancelPress();
		{
			const x = e.clientX;
			const y = e.clientY;
			// On a page link the finger can drag it (a tap still follows it).
			const link = this.canvas.readonly ? null : this.linkAt(x, y);
			const press: NonNullable<InfinitePaper["press"]> = { id: e.pointerId, x, y, t: performance.now(), moved: false, long: false, timer: 0, link, lx: x, ly: y, dx: 0, dy: 0, target: e.target };
			if (!link && !this.canvas.readonly) {
				// A corner of the selected card resizes it; a card moves when selected or small on screen (a card filling the view is panned over).
				const handle = (e.target as HTMLElement).closest<HTMLElement>(".opc-paper-handle");
				const id = handle ? (handle.dataset.id ?? null) : this.anyCardAt(x, y);
				const own = id ? this.native.cards.find((c) => c.id === id) : undefined;
				if (handle && own) {
					press.resize = { id: own.id, corner: handle.dataset.corner ?? "se", x: own.x, y: own.y, w: own.w, h: own.h };
					this.pan = null;
				} else if (id) {
					press.card = id;
					if (this.canDrag(id)) {
						const ids = this.sel.has(id) ? [...this.sel] : [id];
						press.drag = this.native.cards.filter((c) => ids.includes(c.id));
						this.pan = null;
					}
				}
			}
			if (e.pointerType !== "pen" || !this.inking)
				press.timer = this.el.win.setTimeout(() => {
					if (this.press !== press || press.moved || this.pointers.size !== 1) return;
					press.long = true;
					// A card held: moved as soon as the finger goes (selected), or the paper's menu.
					this.longPress(x, y);
				}, LONG_PRESS_MS);
			this.press = press;
		}
	};

	private lastTap: { t: number; x: number; y: number } | null = null;

	/** The text card under a point on screen (the topmost), if any. */
	private cardAt(clientX: number, clientY: number): string | null {
		if (this.modelDirty) this.build();
		this.localize();
		const p = this.toLocal(clientX, clientY);
		for (let i = this.cards.length - 1; i >= 0; i--) {
			const c = this.cards[i]!;
			if (c.group || c.link || p.x < c.x || p.y < c.y || p.x > c.x + c.w || p.y > c.y + c.h) continue;
			const n = this.canvas.nodes.get(c.id);
			if (n && nodeType(n) === "text" && this.ctx.data.node(n).get().kind !== "ink") return c.id;
		}
		return null;
	}

	// ---------- real cards: select, move, resize, type ----------

	/** The card under a point on screen (the topmost): any card but groups, page links and drawings. */
	private anyCardAt(clientX: number, clientY: number): string | null {
		if (this.modelDirty) this.build();
		this.localize();
		const p = this.toLocal(clientX, clientY);
		for (let i = this.cards.length - 1; i >= 0; i--) {
			const c = this.cards[i]!;
			if (c.group || c.link || p.x < c.x || p.y < c.y || p.x > c.x + c.w || p.y > c.y + c.h) continue;
			return c.id;
		}
		return null;
	}

	/** A card's box on screen (view px). */
	private screenBox(c: PaperCard): { x: number; y: number; w: number; h: number } {
		const r = this.mid();
		const z = this.cam.z;
		return { x: (c.x - this.cam.cx) * z + r.x, y: (c.y - this.cam.cy) * z + r.y, w: c.w * z, h: c.h * z };
	}

	/** A drag on this card moves it: it is selected, or it is small enough on screen to leave room to pan around it. */
	private canDrag(id: string): boolean {
		if (this.sel.has(id)) return true;
		const c = this.cards.find((x) => x.id === id);
		if (!c) return false;
		const b = this.screenBox(c);
		return b.w < this.size.w * 0.7 && b.h < this.size.h * 0.7;
	}

	/** A tap: a second one on a card types in it (on the paper: a new card); one selects the card under it, or nothing. */
	private tap(x: number, y: number, card: string | null): void {
		const now = performance.now();
		const last = this.lastTap;
		this.lastTap = { t: now, x, y };
		if (last && now - last.t < 400 && Math.hypot(x - last.x, y - last.y) < 24) {
			this.lastTap = null;
			if (this.canvas.readonly) return;
			if (card) {
				const n = this.canvas.nodes.get(card);
				if (n && nodeType(n) === "text") this.startEdit(card);
			} else this.newCardInline(x, y);
			return;
		}
		this.select(card ? [card] : []);
	}

	/** Selects a card and moves it by (dx, dy) board units (one undo step). */
	moveCard(id: string, dx: number, dy: number): void {
		const n = this.canvas.nodes.get(id);
		if (!n || this.canvas.readonly) return;
		this.sel = new Set([id]);
		mutate(this.ctx, this.canvas, () => n.moveAndResize({ x: n.x + dx, y: n.y + dy, width: n.width, height: n.height }));
		this.boardChanged();
	}

	select(ids: string[]): void {
		this.sel = new Set(ids);
		this.request();
	}

	selected(): string[] {
		return [...this.sel];
	}

	/** A link inside a real card (a note, a web page): opened in a new tab. True when it was one. */
	private openLinkIn(target: EventTarget | null | undefined): boolean {
		const a = target instanceof Element ? target.closest<HTMLAnchorElement>(".opc-paper-card a") : null;
		if (!a) return false;
		const href = a.dataset.href ?? a.getAttribute("href") ?? "";
		if (!href) return false;
		if (a.hasClass("internal-link")) void this.app.workspace.openLinkText(href, this.canvas.view?.file?.path ?? "", "tab");
		else if (/^https?:/i.test(href)) this.el.win.open(href, "_blank", "noopener");
		else return false;
		return true;
	}

	/** Moves the dragged cards with the finger (their own places, shown at once; saved when it lifts). */
	private dragCards(press: NonNullable<InfinitePaper["press"]>, x: number, y: number): void {
		const per = scaleBetween(this.cam.f ?? "", "");
		const ddx = ((x - (press.lx ?? x)) / this.cam.z) * per;
		const ddy = ((y - (press.ly ?? y)) / this.cam.z) * per;
		press.lx = x;
		press.ly = y;
		for (const c of press.drag ?? []) {
			c.x += ddx;
			c.y += ddy;
		}
		press.dx = (press.dx ?? 0) + ddx;
		press.dy = (press.dy ?? 0) + ddy;
		// A card dragged is the one selected (with the others when it was among them).
		if (press.card && !this.sel.has(press.card)) this.sel = new Set([press.card]);
		this.localFor = null;
		this.request();
	}

	private dropCards(press: NonNullable<InfinitePaper["press"]>): void {
		const dx = press.dx ?? 0;
		const dy = press.dy ?? 0;
		const nodes = (press.drag ?? []).map((c) => this.canvas.nodes.get(c.id)).filter((n): n is CanvasNodeLike => !!n);
		if (!nodes.length || (!dx && !dy)) return;
		mutate(this.ctx, this.canvas, () => {
			for (const n of nodes) n.moveAndResize({ x: n.x + dx, y: n.y + dy, width: n.width, height: n.height });
		});
		this.boardChanged();
	}

	/** Resizes the selected card by the corner under the finger (shown at once, saved when it lifts). */
	private resizeCard(press: NonNullable<InfinitePaper["press"]>, x: number, y: number): void {
		const r = press.resize;
		const c = r && this.native.cards.find((v) => v.id === r.id);
		if (!r || !c) return;
		const per = scaleBetween(this.cam.f ?? "", "") / this.cam.z;
		const dx = (x - press.x) * per;
		const dy = (y - press.y) * per;
		const k = c.scale ?? 1;
		const min = 40 * k;
		const west = r.corner.includes("w");
		const north = r.corner.includes("n");
		const w = Math.max(min, west ? r.w - dx : r.w + dx);
		const h = Math.max(min / 2, north ? r.h - dy : r.h + dy);
		c.x = west ? r.x + r.w - w : r.x;
		c.y = north ? r.y + r.h - h : r.y;
		c.w = w;
		c.h = h;
		this.ownSize.set(c.id, { w: w / k, h: h / k });
		this.localFor = null;
		this.request();
	}

	private dropResize(press: NonNullable<InfinitePaper["press"]>): void {
		const r = press.resize;
		const c = r && this.native.cards.find((v) => v.id === r.id);
		const n = r && this.canvas.nodes.get(r.id);
		if (!c || !n) return;
		mutate(this.ctx, this.canvas, () => n.moveAndResize({ x: c.x, y: c.y, width: c.w, height: c.h }));
		this.boardChanged();
	}

	private deleteSelected(): void {
		const nodes = [...this.sel].map((id) => this.canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n);
		this.sel.clear();
		if (!nodes.length) return;
		mutate(this.ctx, this.canvas, () => {
			for (const n of nodes) this.canvas.removeNode(n);
		});
		this.boardChanged();
	}

	/**
	 * The selection: a frame around each selected card, corners to resize one card, and its
	 * buttons above (built once per selection, placed every frame).
	 */
	private drawSelection(w: number, h: number): void {
		const ids = [...this.sel].filter((id) => this.canvas.nodes.has(id));
		if (ids.length !== this.sel.size) this.sel = new Set(ids);
		this.placeEditor();
		const sig = this.inking || this.editor ? "" : ids.join("|");
		if (sig !== this.selSig) {
			this.selSig = sig;
			this.selEl.empty();
			if (sig) this.buildSelection(ids);
		}
		if (!sig) return;
		const M = 40;
		const cut = (v: number, max: number) => Math.max(-M, Math.min(max + M, v));
		let top = Infinity;
		let left = Infinity;
		let right = -Infinity;
		for (const id of ids) {
			const c = this.cards.find((x) => x.id === id);
			const box = this.selEl.querySelector<HTMLElement>(`.opc-paper-sel-box[data-id="${CSS.escape(id)}"]`);
			if (!c || !box) continue;
			const b = this.screenBox(c);
			const x0 = cut(b.x, w);
			const y0 = cut(b.y, h);
			const x1 = cut(b.x + b.w, w);
			const y1 = cut(b.y + b.h, h);
			box.setCssStyles({ left: `${x0}px`, top: `${y0}px`, width: `${Math.max(0, x1 - x0)}px`, height: `${Math.max(0, y1 - y0)}px` });
			for (const handle of Array.from(box.querySelectorAll<HTMLElement>(".opc-paper-handle"))) {
				const corner = handle.dataset.corner ?? "";
				// A corner off screen cannot be held.
				const hx = corner.includes("w") ? b.x : b.x + b.w;
				const hy = corner.includes("n") ? b.y : b.y + b.h;
				handle.toggleClass("is-hidden", hx < -4 || hy < -4 || hx > w + 4 || hy > h + 4);
			}
			top = Math.min(top, y0);
			left = Math.min(left, x0);
			right = Math.max(right, x1);
		}
		const bar = this.selEl.querySelector<HTMLElement>(".opc-paper-sel-bar");
		if (bar && Number.isFinite(top)) {
			const bw = bar.offsetWidth;
			const x = Math.max(8, Math.min(w - bw - 8, (Math.max(left, 0) + Math.min(right, w)) / 2 - bw / 2));
			const y = Math.max(8, top - bar.offsetHeight - 10);
			bar.setCssStyles({ left: `${x}px`, top: `${y}px` });
		}
	}

	private buildSelection(ids: string[]): void {
		const t = this.ctx.t;
		for (const id of ids) {
			const box = this.selEl.createDiv({ cls: "opc-paper-sel-box", attr: { "data-id": id } });
			if (ids.length === 1 && !this.canvas.readonly) for (const corner of ["nw", "ne", "sw", "se"]) box.createDiv({ cls: `opc-paper-handle is-${corner}`, attr: { "data-corner": corner, "data-id": id } });
		}
		if (this.canvas.readonly) return;
		const bar = this.selEl.createDiv({ cls: "opc-paper-sel-bar", attr: { role: "toolbar" } });
		const button = (icon: string, label: string, run: () => void) => {
			const b = bar.createEl("button", { cls: "clickable-icon opc-paper-button", attr: { "aria-label": label, "data-tooltip-position": "top" } });
			setIcon(b, icon);
			b.addEventListener("click", (e) => {
				e.stopPropagation();
				run();
			});
		};
		const one = ids.length === 1 ? this.canvas.nodes.get(ids[0]!) : undefined;
		if (one && nodeType(one) === "text") button("pencil", t("infinitePaper.card.edit"), () => this.startEdit(one.id));
		button("trash-2", t("infinitePaper.card.delete"), () => this.deleteSelected());
	}

	/** Types in a card where it is (its text as written, in a box over the card); shown too small or too big to type in, a box opens. */
	startEdit(id: string, fresh = false): void {
		this.finishEdit();
		const node = this.canvas.nodes.get(id);
		if (!node || nodeType(node) !== "text" || this.canvas.readonly) return;
		if (!this.cardLayer.places.has(id)) {
			if (!fresh) this.editCard(id);
			return;
		}
		const area = this.el.createEl("textarea", { cls: "opc-paper-edit", attr: { spellcheck: "true", "aria-label": this.ctx.t("infinitePaper.card.edit") } });
		this.el.insertBefore(area, this.bar);
		area.value = node.text ?? "";
		const fs = this.ctx.data.node(node).get().fontSize;
		if (fs) area.style.fontSize = `${fs}px`;
		this.editor = { id, area, fresh };
		this.cardLayer.frozen = id;
		this.cardLayer.elementOf(id)?.addClass("is-editing");
		this.selSig = "\u0000";
		this.placeEditor();
		area.addEventListener("blur", () => this.finishEdit());
		area.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.key === "Escape") {
				e.preventDefault();
				this.finishEdit();
			}
		});
		area.focus({ preventScroll: true });
		area.setSelectionRange(area.value.length, area.value.length);
		this.request();
	}

	private placeEditor(): void {
		const ed = this.editor;
		if (!ed) return;
		const place = this.cardLayer.places.get(ed.id);
		if (!place) return this.finishEdit();
		ed.area.setCssStyles({ transform: `translate(${place.x}px, ${place.y}px) scale(${place.k})`, width: `${place.w}px`, height: `${place.h}px` });
	}

	/** The text typed is kept (one undo step); a new card left empty is taken away. */
	finishEdit(): void {
		const ed = this.editor;
		if (!ed) return;
		this.editor = null;
		const text = ed.area.value;
		ed.area.remove();
		this.cardLayer.frozen = null;
		this.cardLayer.elementOf(ed.id)?.removeClass("is-editing");
		this.cardLayer.invalidate(ed.id);
		this.selSig = "\u0000";
		const node = this.canvas.nodes.get(ed.id);
		if (!node) return;
		if (ed.fresh && !text.trim()) {
			this.sel.delete(ed.id);
			mutate(this.ctx, this.canvas, () => this.canvas.removeNode(node));
		} else if (text !== (node.text ?? "")) {
			mutate(this.ctx, this.canvas, () => node.setData({ ...node.getData(), text } as never));
			autoResizeHost.api?.settle(this.canvas, [node]).then(() => this.boardChanged(), () => undefined);
		}
		this.boardChanged();
		this.el.focus({ preventScroll: true });
	}

	/** A new text card where the finger tapped twice, typed in at once (left empty, it goes away). */
	private newCardInline(clientX: number, clientY: number): void {
		const at = this.toBoard(clientX, clientY);
		const k = inkBucket(InfinitePaper.zoomIn(this.cam, ""));
		const width = 260 * k;
		const height = 60 * k;
		const id = randomId();
		const round = (v: number) => (k >= 1 ? Math.round(v) : v);
		mutate(this.ctx, this.canvas, () => {
			this.canvas.importData({ nodes: [{ id, type: "text", text: "", x: round(at.x - width / 2), y: round(at.y - height / 2), width, height, ...(k < 1 ? { "x-opc": { v: 1, cardScale: k } } : {}) } as never], edges: [] }, false);
		});
		this.sel = new Set([id]);
		this.boardChanged();
		this.draw();
		this.startEdit(id, true);
	}

	/** Edits a card's text in a box (one undo step). */
	editCard(id: string): void {
		const node = this.canvas.nodes.get(id);
		if (!node) return;
		const t = this.ctx.t;
		new CardTextModal(this.app, t("infinitePaper.card.edit"), node.text ?? "", t("infinitePaper.card.save"), (text) => {
			if (text === null || text === node.text) return;
			mutate(this.ctx, this.canvas, () => node.setData({ ...node.getData(), text } as never));
			this.boardChanged();
		}).open();
	}

	/**
	 * A new text card where the finger is, as big on the paper as a card looks at 100% (made deep,
	 * its content is drawn smaller: `cardScale`). Typed in a box; left empty, no card is made.
	 */
	newCardAt(clientX: number, clientY: number): void {
		const t = this.ctx.t;
		const at = this.toBoard(clientX, clientY);
		const k = inkBucket(InfinitePaper.zoomIn(this.cam, ""));
		new CardTextModal(this.app, t("infinitePaper.card.new"), "", t("infinitePaper.card.save"), (text) => {
			if (!text?.trim()) return;
			const width = 260 * k;
			const height = Math.max(60, 26 + 24 * Math.min(12, text.split("\n").length + Math.floor(text.length / 28))) * k;
			const id = randomId();
			const round = (v: number) => (k >= 1 ? Math.round(v) : v);
			mutate(this.ctx, this.canvas, () => {
				this.canvas.importData({ nodes: [{ id, type: "text", text, x: round(at.x - width / 2), y: round(at.y - height / 2), width, height, ...(k < 1 ? { "x-opc": { v: 1, cardScale: k } } : {}) } as never], edges: [] }, false);
			});
			this.boardChanged();
		}).open();
	}

	/** Moves the dragged link with the finger (on screen only until it is dropped). */
	private dragLink(press: NonNullable<InfinitePaper["press"]>, x: number, y: number): void {
		const card = this.cards.find((c) => c.id === press.link);
		const ddx = (x - (press.lx ?? x)) / this.cam.z;
		const ddy = (y - (press.ly ?? y)) / this.cam.z;
		press.lx = x;
		press.ly = y;
		if (!card) return;
		card.x += ddx;
		card.y += ddy;
		// In board units, for the drop (the frame may change while dragging: kept per step).
		const per = scaleBetween(this.cam.f ?? "", "");
		press.dx = (press.dx ?? 0) + ddx * per;
		press.dy = (press.dy ?? 0) + ddy * per;
		this.request();
	}

	/** The dragged link takes its new place on the board (one undo step). */
	private dropLink(press: NonNullable<InfinitePaper["press"]>): void {
		const node = press.link ? this.canvas.nodes.get(press.link) : undefined;
		const dx = press.dx ?? 0;
		const dy = press.dy ?? 0;
		if (!node || (!dx && !dy)) return;
		mutate(this.ctx, this.canvas, () => node.moveAndResize({ x: node.x + dx, y: node.y + dy, width: node.width, height: node.height }));
		this.boardChanged();
	}

	private cancelPress(): void {
		if (this.press) this.el.win.clearTimeout(this.press.timer);
		this.press = null;
	}

	private onMove = (e: PointerEvent) => {
		if (!this.pointers.has(e.pointerId)) return;
		const press = this.press;
		if (press && press.id === e.pointerId && !press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) > TAP_SLOP) {
			press.moved = true;
			this.el.win.clearTimeout(press.timer);
		}
		this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (press && (press.drag || press.resize) && press.id === e.pointerId && this.pointers.size === 1) {
			if (press.moved) {
				if (press.resize) this.resizeCard(press, e.clientX, e.clientY);
				else this.dragCards(press, e.clientX, e.clientY);
			}
			return;
		}
		if (press?.link && press.id === e.pointerId && this.pointers.size === 1) {
			// Dragging a page link: it follows the finger (saved when the finger lifts).
			if (press.moved) this.dragLink(press, e.clientX, e.clientY);
			return;
		}
		if (this.pinch && this.pointers.size >= 2) {
			const [a, b] = [...this.pointers.values()];
			const d = Math.max(1, Math.hypot(a!.x - b!.x, a!.y - b!.y));
			const mx = (a!.x + b!.x) / 2;
			const my = (a!.y + b!.y) / 2;
			// The navigation speed is already in the fingers' positions (the speed layer moves them).
			this.panBy(mx - this.pinch.mx, my - this.pinch.my);
			this.zoomAt(d / this.pinch.d, mx, my);
			this.pinch = { d, mx, my };
			return;
		}
		const p = this.pan;
		if (!p || p.id !== e.pointerId) return;
		this.panBy((e.clientX - p.x) * navSpeed.k, (e.clientY - p.y) * navSpeed.k);
		p.x = e.clientX;
		p.y = e.clientY;
	};

	private onUp = (e: PointerEvent) => {
		const press = this.press;
		if (press && press.id === e.pointerId) {
			this.cancelPress();
			if (press.link && press.moved) this.dropLink(press);
			else if (press.resize && press.moved) this.dropResize(press);
			else if (press.drag && press.moved) this.dropCards(press);
			else if (!press.moved && !press.long && performance.now() - press.t < 450) {
				const link = this.linkAt(e.clientX, e.clientY);
				if (link) this.follow(link);
				else if (!this.openLinkIn(press.target)) this.tap(e.clientX, e.clientY, press.card ?? null);
			}
		}
		this.pointers.delete(e.pointerId);
		if (this.pointers.size < 2) this.pinch = null;
		if (this.pan?.id === e.pointerId) this.pan = null;
		// One finger left after a pinch: it goes on moving the view.
		if (this.pointers.size === 1 && !this.pan) {
			const [id, p] = [...this.pointers][0]!;
			this.pan = { id, x: p.x, y: p.y };
		}
		if (!this.pointers.size) this.gestureOver();
	};

	private onCancel = (e: PointerEvent) => {
		if (this.press?.id === e.pointerId) {
			// A link or card dragged then cancelled goes back where it was.
			if ((this.press.link || this.press.drag || this.press.resize) && this.press.moved) this.boardChanged();
			this.cancelPress();
		}
		this.pointers.delete(e.pointerId);
		if (this.pointers.size < 2) this.pinch = null;
		if (this.pan?.id === e.pointerId) this.pan = null;
		if (!this.pointers.size) this.gestureOver();
	};

	private onWheel = (e: WheelEvent) => {
		if ((e.target as HTMLElement).closest(".opc-paper-bar, .opc-ink-toolbar, .opc-drawing-toolbar")) return;
		e.preventDefault();
		this.stopFly();
		const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
		if (e.ctrlKey || e.metaKey) this.zoomAt(fasterFactor(Math.exp((-e.deltaY * unit) / 200), navSpeed.z), e.clientX, e.clientY);
		else this.panBy(-e.deltaX * unit * navSpeed.k, -e.deltaY * unit * navSpeed.k);
	};

	private onKey = (e: KeyboardEvent) => {
		if ((e.target as HTMLElement).closest?.(".opc-paper-edit")) return;
		if ((e.key === "Delete" || e.key === "Backspace") && this.sel.size && !this.canvas.readonly) {
			e.preventDefault();
			this.deleteSelected();
			return;
		}
		if (e.key === "Escape" && this.sel.size) {
			e.preventDefault();
			this.select([]);
			return;
		}
		if (e.key === "Escape" && !this.inking) {
			e.preventDefault();
			this.host.close();
		}
	};

	// ---------- ink ----------

	toggleInk(): void {
		const api = inkHost.api;
		if (!api) return;
		if (this.inking) {
			api.stop(this.canvas);
			return;
		}
		// The board's own drawing mode (or another view's) gives way.
		if (api.active(this.canvas)) api.stop(this.canvas);
		this.startInk();
	}

	/** Drawing on the surface shown: the board's (board mode) or the paper's; one started before on the other surface gives way quietly. */
	private startInk(): void {
		const api = inkHost.api;
		if (!api) return;
		const token = {};
		this.inkToken = token;
		this.inking = true;
		this.preview = null;
		this.el.addClass("is-inking");
		const surface = this.mode === "board" ? this.boardInkSurface() : this.inkSurface();
		if (!surface) {
			this.inking = false;
			this.el.removeClass("is-inking");
			return;
		}
		api.start(this.canvas, surface, () => {
			if (this.inkToken !== token) return;
			this.inkToken = null;
			this.inking = false;
			this.preview = null;
			this.el.removeClass("is-inking");
			if (!this.destroyed) this.renderBar();
		});
		if (!this.destroyed) this.renderBar();
	}

	/** The board's drawing mode was turned on from the board (its own button): in board mode it takes the paper's pen. */
	inkChanged(): void {
		const api = inkHost.api;
		if (!api || this.destroyed || this.mode !== "board" || this.inking || !api.active(this.canvas)) return;
		this.startInk();
	}

	isInking(): boolean {
		return this.inking;
	}

	/** Puts the live stroke's layer where its units are on screen now. */
	private placeLayer(): void {
		const p = this.preview;
		if (!p) return;
		const r = this.mid();
		const m = this.cam.z * p.frame.s;
		const tx = (p.frame.x - this.cam.cx) * this.cam.z + r.x;
		const ty = (p.frame.y - this.cam.cy) * this.cam.z + r.y;
		p.layer.setAttribute("transform", `matrix(${m} 0 0 ${m} ${tx} ${ty})`);
	}

	/**
	 * Where the pen draws: anywhere on the paper, in board units. The pen keeps its width on screen
	 * at every zoom, and new ink is stored at the size it is drawn (inkScale).
	 */
	private inkSurface(): InkSurface {
		return {
			host: this.el,
			inkOnly: true,
			fingersNavigate: true,
			toCanvas: (x, y, press) => {
				const p = this.toLocal(x, y);
				// The strokes there before this one, and the sheet it starts on (the edge question).
				if (press) this.strokeStarts(p);
				return p;
			},
			scale: () => this.cam.z,
			penScale: () => this.penScale(),
			inkScale: () => inkBucket(this.cam.z),
			layerFrame: () => this.preview?.frame ?? { x: this.cam.cx, y: this.cam.cy, s: inkBucket(this.cam.z) },
			placePreview: (svg, layer, x, y) => {
				if (svg.parentElement !== this.el) this.el.insertBefore(svg, this.bar);
				// The layer's units start where the pen is, at the zoom's size: small numbers at any depth.
				const at = Number.isFinite(x) ? this.toLocal(x, y) : { x: this.cam.cx, y: this.cam.cy };
				this.preview = { layer, frame: { x: at.x, y: at.y, s: inkBucket(this.cam.z) } };
				this.placeLayer();
			},
			space: this.inkSpace(),
			view: {
				get: () => this.camera(),
				set: (state) => this.setCamera(state as PaperCamera),
			},
			settled: () =>
				new Promise<void>((resolve) => {
					this.settleWaiters.push(() => {
						resolve();
						try {
							this.checkEdge();
						} catch (e) {
							logError("infinite-paper: edge", e);
						}
					});
					this.boardChanged();
				}),
			pan: (dx, dy) => this.panBy(dx, dy),
			zoom: (factor, x, y) => this.zoomAt(factor, x, y),
		};
	}

	/**
	 * Board mode: the pen draws on the board itself (every board pen tool, lines and shapes too),
	 * with the paper's pen size (the same on screen, or kept on the paper) and its edge question;
	 * fingers move the view through the paper (past the board's 200%).
	 */
	private boardInkSurface(): InkSurface | null {
		const base = inkHost.api?.boardSurface?.(this.canvas);
		if (!base) return null;
		return {
			...base,
			fingersNavigate: true,
			toCanvas: (x, y, press) => {
				const p = base.toCanvas(x, y, press);
				if (press && p) this.strokeStarts(p);
				return p;
			},
			penScale: () => this.penScale(),
			inkScale: () => inkBucket(this.cam.z),
			space: this.inkSpace(),
			pan: (dx, dy) => this.panBy(dx, dy),
			zoom: (factor, x, y) => this.zoomAt(factor, x, y),
			view: {
				get: () => this.camera(),
				set: (state) => this.setCamera(state as PaperCamera),
			},
			settled: async () => {
				await base.settled?.();
				this.modelDirty = true;
				try {
					this.checkEdge();
				} catch (e) {
					logError("infinite-paper: edge", e);
				}
			},
		};
	}

	/** A stroke starts at `p` (camera units): the sheet it starts on and the strokes already there (the edge question). */
	private strokeStarts(p: { x: number; y: number }): void {
		this.strokeSheet = this.sheetIndexAt(p);
		if (this.strokeSheet < 0 || !(this.ctx.settings as { edgeAsk?: boolean }).edgeAsk) return;
		if (this.modelDirty) this.build();
		for (const c of this.carriers) for (const st of c.strokes) this.seen.add(st);
	}

	/**
	 * The pen's units are the camera frame's: ink is found among what is drawn (converted to that
	 * frame), and ink stored while deep keeps its frame (`inkFrame`, its origin exact there).
	 */
	private inkSpace(): InkSpace {
		return {
			deep: () => !!this.cam.f,
			frameOf: (node, extra) => carrierFrameIn(node, extra, this.cam.f ?? ""),
			// Ink two frames or more deeper than the view is far under a pixel: the pen, the eraser and
			// the lasso leave it alone (redone in these units, its detail would be lost).
			near: (box, margin) => {
				const depth = depthOf(this.cam.f);
				const reachable = (f: string | undefined) => depthOf(f) - depth < 2;
				if (!this.cam.f) return this.canvas.getIntersectingNodes({ minX: box.minX - margin, minY: box.minY - margin, maxX: box.maxX + margin, maxY: box.maxY + margin }).filter((n) => reachable(this.ctx.data.node(n).get().inkFrame));
				if (this.modelDirty) this.build();
				this.localize();
				const out: CanvasNodeLike[] = [];
				for (const c of this.carriers) {
					if (!reachable(c.f)) continue;
					const b = c.box;
					if (b.x > box.maxX + margin || b.y > box.maxY + margin || b.x + b.width < box.minX - margin || b.y + b.height < box.minY - margin) continue;
					const n = this.canvas.nodes.get(c.id);
					if (n) out.push(n);
				}
				return out;
			},
			place: (fit) => {
				const f = this.cam.f;
				if (!f) return { box: fit.box, extra: { inkScale: fit.extra.inkScale, inkOffset: fit.extra.inkOffset, inkFrame: undefined, inkAt: undefined } };
				// On the board the card only marks about where the ink is (whole units, at least 1).
				const a = convert(f, fit.box.x, fit.box.y, "");
				const b = convert(f, fit.box.x + fit.box.width, fit.box.y + fit.box.height, "");
				const x = Math.floor(a.x);
				const y = Math.floor(a.y);
				return {
					box: { x, y, width: Math.max(1, Math.ceil(b.x) - x), height: Math.max(1, Math.ceil(b.y) - y) },
					extra: { inkScale: fit.frame.s ?? 1, inkOffset: [fit.frame.x, fit.frame.y], inkFrame: f, inkAt: [x, y] },
				};
			},
			toBoard: (p) => (this.cam.f ? convert(this.cam.f, p.x, p.y, "") : p),
		};
	}

	/** Draws a wave in the middle of the view with the pen tool, as a pen would (tutorial demo). */
	demoStroke(): void {
		if (!this.inking) this.toggleInk();
		const overlay = this.canvas.wrapperEl.querySelector<HTMLElement>(".opc-ink-overlay");
		if (!overlay) return;
		const r = this.el.getBoundingClientRect();
		const id = 7001;
		const fire = (type: string, x: number, y: number) =>
			overlay.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: "pen", isPrimary: true, clientX: x, clientY: y, pressure: 0.5, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
		const x0 = r.left + r.width * 0.3;
		const y0 = r.top + r.height * 0.45;
		const n = 30;
		fire("pointerdown", x0, y0);
		for (let i = 1; i < n; i++) fire("pointermove", x0 + (r.width * 0.4 * i) / (n - 1), y0 + Math.sin(i / 3) * 30);
		fire("pointerup", x0 + r.width * 0.4, y0 + Math.sin((n - 1) / 3) * 30);
	}

	// ---------- the end ----------

	destroy(): void {
		this.destroyed = true;
		this.stopSync();
		const win = this.el.win;
		win.removeEventListener("pointerdown", this.onWinDown, true);
		win.removeEventListener("pointermove", this.onWinMove, true);
		win.removeEventListener("pointerup", this.onWinUp, true);
		win.removeEventListener("pointercancel", this.onWinUp, true);
		win.removeEventListener("wheel", this.onWinWheel, true);
		this.canvas.wrapperEl.removeClass("opc-paper-board");
		// The board stays where the paper was, within its own zoom (it glides there).
		const p = this.cam.f ? convert(this.cam.f, this.cam.cx, this.cam.cy, "") : { x: this.cam.cx, y: this.cam.cy };
		const z = Math.min(Math.log2(CORE_MAX), Math.max(Math.log2(CORE_MIN), this.zoomLog10() * Math.log2(10)));
		const v = this.canvas as unknown as BoardViewport;
		if ([p.x, p.y, z].every(Number.isFinite)) {
			v.tx = p.x;
			v.ty = p.y;
			v.tZoom = z;
			this.canvas.zoomCenter = null;
			this.canvas.markViewportChanged();
		}
		this.cancelPress();
		this.ask?.remove();
		this.marks?.destroy();
		this.stopFly();
		if (this.frame) this.el.win.cancelAnimationFrame(this.frame);
		if (this.inking) inkHost.api?.stop(this.canvas);
		this.resizer.disconnect();
		this.finishEdit();
		this.cardLayer.destroy();
		this.el.remove();
		for (const done of this.settleWaiters) done();
		this.settleWaiters = [];
	}
}

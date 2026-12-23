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
import { openColorPop } from "../../ui/color-pop";
import type { ShownText } from "../auto-resize/api";
import { betterDefaultsHost } from "../better-defaults/api";
import { navSpeed, navSpeedHost } from "../nav-speed/layer";
import { fasterFactor } from "../nav-speed/gain";
import { Menu, Notice, setIcon, type App } from "obsidian";
import { CardTextModal, MarksPanel, NameModal } from "./marks";
import { BarsModal, barLayout, DEFAULT_BAR_ORDER } from "./bars";
import { infinitePaperHost } from "./api";
import type { ModuleContext } from "../../core/module";
import type { PaperPattern } from "../../data/schema";
import type { CanvasEdgeLike, CanvasLike, CanvasNodeLike } from "../../internals/types";
import { inkHost, type InkSpace, type InkSurface } from "../drawing/api";
import { carrierFrame, carrierFrameIn, type Frame } from "../drawing/carriers";
import { anchor, boardZoomLog10, cellsOf, convert, depthOf, idOf, isFrameId, scaleBetween, SPAN } from "../../geometry/frames";
import { unpack } from "../../geometry/ink";
import { colorAt } from "../node-borders";
import { canvasDirection, capturePointer, isOffBoard, OFF_BOARD_CLASSES, mutate, nodeType, randomId } from "../shared";
import { pagesHost } from "../pages/api";
import { paperHost } from "../paper/api";
import type { OpcNode, PageInfo, Stroke } from "../../data/schema";
import { logError, logTrace, noteSpan, timed } from "../../core/log";
import type { CardLook } from "./render";
import { lassoHost } from "../lasso/api";
import { barButtonsHost } from "../bar-buttons/api";
import { routeEdge, routingState } from "../edge-routing";
import { anchor as sideAnchor, orthogonalRoute, type Box } from "../../geometry/routing";
import { autoResizeHost } from "../auto-resize/api";
import { selectionButtons } from "../../core/canvas-ui";
import type { CanvasFileData } from "../../data/json-canvas";
import { arrange, REP_KINDS, repTree, sidesBetween, tableEdits, tableOf, TABLE_KINDS, withChildren, type RepKind } from "./represent";
import { CardLayer } from "./cards";
import { SchemaTool, type SchemaAuto, type SchemaPen } from "./schema-tool";
import { hoverAt, besideAt, middleOfCard, dropOptions, placementProblems, type DropOption, type DropStyle, type DropResult, type SchemaPreset, type SymbolKind } from "../schema/auto";
import { SchemaOutlineModal } from "./schema-outline";
import type { DeepHeadings } from "../schema/markdown";
import { createNameBox, nameBox, nameOf, namedGroupsHost, setName } from "../presentation/named-groups";
import { besideOf, boxesOf, placeByBox, FRAME_HEAD, FRAME_PAD, GROUP_PAD, frameOf, groupWith, intoFrame, levelOf, placeAt, without, type Level, type PaperBox } from "./structure";
import type { Side } from "../presentation/toc-layout";
import { gridLookHost, type GridLook } from "../presentation/api";
import { cardsOf, isGroup, namedGroups, rowFrame, setGroupName, ungroup, type TocBlock, type TocTree } from "../presentation/toc-layout";
import { gridRects, type GridTree } from "../presentation/named-board";
import { copyCardStyle, layoutNewCard } from "../mindmap/new-card";
import { autoLayoutHost } from "../auto-layout/api";
import { growthOf, makeSiblingRoom } from "../mindmap/room";
import { childPosition, directionBetween, siblingSlot } from "../mindmap/tree";

type TBox = { id: string; x: number; y: number; width: number; height: number };
import { openSelectionMenu } from "../lasso";
import { recordChild, recordHandMove } from "../mindmap/order-store";
import { noteBlocksHost, viewTargets, type DropItem, type ViewSpot } from "../note-blocks/api";
import { canvasFont, drawBadges, drawPaper, edgeSamples, inkBucket, MIN_ZOOM, strokeGeom, type DrawStats, type Ruling, type PaperCamera, type PaperBadge, type PaperBoxLook, type PaperCard, type PaperCarrier, type PaperEdge, type PaperSheet, type PaperTheme } from "./render";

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
	/** Schema mode was on (16 Dec 17:08: after reopening, cards dropped on cards no longer made boxes). */
	schema?: boolean;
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
		...(r.schema === true ? { schema: true } : {}),
	};
}

/** Zoom steps of the bar's buttons and of the wheel. */
const FLY_MS = 420;
/** A finger held this long without moving opens the paper's menu. */
const LONG_PRESS_MS = 550;
/** A press that moves less than this (px) is a tap. */
const TAP_SLOP = 8;

/**
 * What a card dropped on another becomes: its child, its sibling, grouped with it, or placed
 * right beside it on one side inside its group or sub-group (as in the grid).
 */
type DropPick = "child" | "sibling" | "group" | `place-${Side}` | `box-${Side}`;
const PLACE_SIDES: readonly Side[] = ["left", "right", "top", "bottom"];
/** How long the finger must stay on "Group with this" before letting go groups the cards. */
const GROUP_HOLD_MS = 400;
/**
 * Once the pen has been used, a finger only moves and zooms the paper: it never selects, moves,
 * resizes or edits cards, boxes or symbols (16 Dec: fingers took boxes and cards by accident).
 */
let penUsed = false;
const placeSide = (pick: DropPick): Side | null => (pick.startsWith("place-") ? (pick.slice(6) as Side) : null);
/** A bar just outside a group or sub-group: the card goes there, outside it (as the grid's drop line). */
const boxSide = (pick: DropPick): Side | null => (pick.startsWith("box-") ? (pick.slice(4) as Side) : null);

/**
 * A branch dropped on a right-angled piece of a connector hangs from that point (as in the map):
 * the connector `edge`, its route before the piece (`before`, board units, start left out), the
 * point on the piece and which way the piece runs. `piece`/`t` as the map stores them (mapHang).
 */
interface PaperHang {
	edge: string;
	on: string;
	before: { x: number; y: number }[];
	at: { x: number; y: number };
	across: boolean;
	piece?: 0 | 1 | 2;
	t: number;
}
const DROP_PICKS: readonly { pick: "child" | "sibling" | "group"; icon: string; key: "infinitePaper.drop.child" | "infinitePaper.drop.sibling" | "infinitePaper.drop.group" }[] = [
	{ pick: "child", icon: "corner-down-right", key: "infinitePaper.drop.child" },
	{ pick: "sibling", icon: "list-plus", key: "infinitePaper.drop.sibling" },
	{ pick: "group", icon: "group", key: "infinitePaper.drop.group" },
];
/** A choice's button over the card dropped on (px). */
const PICK_W = 150;
const PICK_H = 40;
/** The board's own zoom range (scale): its gestures keep it within 2^-4 … 2^1 (6.25% … 200%). */
const CORE_MIN = 2 ** -4;
const CORE_MAX = 2;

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
	// The size by the scale between the frames (exact, unlike the difference of two far corners).
	const k = scaleBetween(from, to);
	return { x: a.x, y: a.y, width: b.width * k, height: b.height * k };
}

/** Hidden only because it is on another page (not a hidden layer or a folded branch). */
function onlyOtherPage(el: Element): boolean {
	return el.classList.contains("opc-page-hidden") && !OFF_BOARD_CLASSES.some((c) => c !== "opc-page-hidden" && el.classList.contains(c));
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

/** Whether (x, y) is inside the polygon (even-odd rule). */
function pointIn(x: number, y: number, poly: { x: number; y: number }[]): boolean {
	let inside = false;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const a = poly[i]!;
		const b = poly[j]!;
		if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
	}
	return inside;
}

/** Distance from (x, y) to the segment a–b. */
function segDist(x: number, y: number, a: { x: number; y: number }, b: { x: number; y: number }): number {
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	const l = dx * dx + dy * dy;
	const t = l > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / l)) : 0;
	return Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy));
}

/**
 * One move of a pinch as a zoom factor. Fingers (sped up by the navigation speed, so far apart or
 * nearly on each other) closer than a few pixels say nothing about the zoom any more, and one move
 * never zooms by more than half again: a pinch fell from 3,579 % to 1 % at once (10 Dec).
 */
export function pinchStep(d: number, prev: number): number {
	if (d < 12 || prev < 12) return 1;
	return Math.min(1.5, Math.max(1 / 1.5, d / prev));
}

const OPPOSITE = { top: "bottom", bottom: "top", left: "right", right: "left" } as const;
type SheetBox = { x: number; y: number; width: number; height: number };

/** The sheet's edge a point past it went over (the farthest out). */
function crossedEdge(sh: SheetBox, q: { x: number; y: number }): Side {
	const out = { left: sh.x - q.x, right: q.x - (sh.x + sh.width), top: sh.y - q.y, bottom: q.y - (sh.y + sh.height) };
	return (Object.entries(out) as [Side, number][]).reduce((a, b) => (b[1] > a[1] ? b : a))[0];
}

/** Where a point past a sheet's `side` meets that edge (kept off the corners), and how far along the edge it is (0 to 1). */
function onEdge(sh: SheetBox, side: Side, q: { x: number; y: number }): { at: { x: number; y: number }; along: number } {
	const across = side === "left" || side === "right";
	const len = across ? sh.height : sh.width;
	const start = across ? sh.y : sh.x;
	const pad = Math.min(len * 0.08, len / 2);
	const v = Math.min(start + len - pad, Math.max(start + pad, across ? q.y : q.x));
	const along = len ? (v - start) / len : 0.5;
	return { at: edgePoint(sh, side, along), along };
}

/** The point `along` (0 to 1) a sheet's edge. */
function edgePoint(sh: SheetBox, side: Side, along: number): { x: number; y: number } {
	if (side === "left") return { x: sh.x, y: sh.y + along * sh.height };
	if (side === "right") return { x: sh.x + sh.width, y: sh.y + along * sh.height };
	if (side === "top") return { x: sh.x + along * sh.width, y: sh.y };
	return { x: sh.x + along * sh.width, y: sh.y + sh.height };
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
	/** Drawings selected with the lasso (their carrier cards, split so each holds only selected strokes). */
	private selInk = new Set<string>();
	/** The paper's lasso is on: a drag draws around cards and strokes (at any depth) to select them. */
	private lassoOn = false;
	/** The lasso's line being drawn (view px). */
	private lassoPts: { x: number; y: number }[] | null = null;
	/** A connector selected (a tap on it). */
	private selEdge: string | null = null;
	private selSig = "";
	/** A connector being pulled out of a card's side: where the finger is (view px). */
	private pull: { from: string; side: PaperEdge["fromSide"]; x: number; y: number } | null = null;
	/** The text being typed into a card. */
	private editor: { id: string; area: HTMLTextAreaElement; fresh: boolean } | null = null;
	/** Each card's own size in its px (its content's layout size), by id. */
	private ownSize = new Map<string, { w: number; h: number }>();
	/** Each card's look as the board shows it, read again only when its classes or style change. */
	private looks = new Map<string, { sig: string; look: CardLook | undefined }>();
	/** A card gone into (Go into this card), and the view to go back to. */
	private inside: { id: string; back: PaperCamera } | null = null;
	/** Drawings that belong to a card's own paper: carrier id → card id. */
	private readonly innerInk = new Map<string, string>();
	private insideEl: HTMLElement | null = null;
	private modelVersion = 0;
	private readonly bar: HTMLElement;
	/** The side bar (as on Obsidian's canvas), and where the bars' buttons are made before being placed. */
	private readonly side: HTMLElement;
	private readonly stage: HTMLElement;
	private lastBarItems: { id: string; side: boolean; label: string }[] = [];
	private zoomLabel: HTMLElement | null = null;
	private cam: PaperCamera;
	/** What is drawn, in the camera's frame (see localize). */
	private cards: PaperCard[] = [];
	private carriers: (PaperCarrier & { f: string })[] = [];
	/** The same in its own units: cards and sheets on the board, each carrier in its frame. */
	private native: { cards: PaperCard[]; carriers: (PaperCarrier & { f: string })[]; sheets: PaperSheet[] } = { cards: [], carriers: [], sheets: [] };
	private edges: PaperEdge[] = [];
	private nativeEdges: PaperEdge[] = [];
	/** Cards whose children are in frames or groups (the grid's data), read with the board. */
	private levels: { parent: string; level: Level }[] = [];
	/** Their frames and groups around where their cards are now (camera's frame). */
	private boxes: PaperBox[] = [];
	/** The frame or group last tapped: its handles make it wider or taller. */
	private sizingBox: string | null = null;
	/** While a box's handle is dragged: its added room (units of its cards), shown before it is saved. */
	private liveGrow: { id: string; w: number; h: number } | null = null;
	private boxSizeEl!: HTMLElement;
	/** Connectors to cards in a frame: one connector to the frame is drawn instead. */
	private hiddenEdges = new Set<string>();
	/** All pages shown at once as one map (each page link drawn as a connector to its page). */
	private allPages = false;
	/** Where each page is drawn in the map of all pages: moved beside the card that leads to it (board units). */
	private pageShift = new Map<string, { x: number; y: number }>();
	/** Every card, the folded-away ones too (camera's frame); `cards` holds the ones shown. */
	private allCards: PaperCard[] = [];
	/** Each card's children (where its connectors lead, cards only). */
	private kidsMap = new Map<string, string[]>();
	/** Copies of a mother card beside her children (copy → mother): her connectors to them start at the copy. */
	private copies = new Map<string, string>();
	/** Collapsed cards, frames and groups: how many cards each hides. */
	private foldCount = new Map<string, number>();
	/** The collapse / expand buttons drawn last (view px). */
	private badges: PaperBadge[] = [];
	/** Where the cards being dragged would go: the card under the finger, and the choice under it. */
	private dropZone: { target: string; pick: DropPick | null; edge: boolean; hang?: PaperHang; box?: string } | null = null;
	/** Since when the finger has been on "Group with this" (it groups only after a short hold). */
	private groupSince: { target: string; t: number } | null = null;
	private readonly zoneEl: HTMLElement;
	private zoneHide = 0;
	private readonly spotOf = (x: number, y: number): ViewSpot | null => this.spotAt(x, y);
	/** The frame the lists above were converted to (null: to do). */
	private localFor: string | null = null;
	private modelDirty = true;
	private theme: PaperTheme | null = null;
	private frame = 0;
	private fly = 0;
	private pointers = new Map<number, { x: number; y: number }>();
	/** Pointer kinds by id: a pen never pairs with a finger into a pinch. */
	private pointerKinds = new Map<number, string>();
	private pan: { id: number; x: number; y: number } | null = null;
	private pinch: { d: number; mx: number; my: number } | null = null;
	private inking = false;
	/** "Write at this size": the next tap on a stroke takes the zoom it was written at. */
	private picking = false;
	/** The divider tool: lines drawn across a frame or group divide it (11 Dec). */
	private dividing = false;
	/** The divider being drawn: its box and the line as it would be kept (fractions of the box). */
	private divLive: { box: string; line: { x1: number; y1: number; x2: number; y2: number } | null } | null = null;
	/** "Link to a new page": the next tap places the link. */
	private linking = false;
	/** Schema mode (15 Dec): its pens, symbols and outline. */
	private readonly schema: SchemaTool;
	/** Schema mode's buttons shown in the bar. */
	private schemaOn = false;
	/** Automatic schema mode: the drop choice under the finger, what it is over, the palette's symbol waiting for a tap. */
	private schemaPick: DropOption | null = null;
	private schemaHover: string | null = null;
	/** Where (local) the indicators shown were read: a card let go "into" a section goes next to the card nearest to it. */
	private schemaHoverAt: { x: number; y: number } | null = null;
	private schemaArmed: { kind: SymbolKind; preset: string | null } | null = null;
	private schemaBarEl: HTMLElement | null = null;
	private schemaSelEl: HTMLElement | null = null;
	private schemaCursor: HTMLElement | null = null;
	/** Sheets of paper of the page shown (page format), and one at a time or all. */
	private sheets: PaperSheet[] = [];
	private single = false;
	/** Around the sheets is paper too (ink and cards anywhere). */
	private free = false;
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
		/** A finger after the pen was used: it only moves the view (a tap follows a link, nothing else). */
		finger?: boolean;
		/** Schema symbols carried along with the moved cards: watched card and where it started (local). */
		carry?: { sym: Set<string>; id: string; x: number; y: number };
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
		/** Where the last move of a drag was (for the drawings' share of it). */
		lx0?: number;
		ly0?: number;
		/** What was pressed (a link inside a card is followed on a tap). */
		target?: EventTarget | null;
		/** The card pressed, and the cards a drag moves (their own places on the board, moved live). */
		card?: string | null;
		drag?: PaperCard[];
		/** Cards dragged in the view's frame (deep): moved exactly there. */
		framed?: boolean;
		/** A corner of the selected card being dragged, and the card's box when it started (board units). */
		resize?: { id: string; corner: string; x: number; y: number; w: number; h: number };
		/** Drawings a drag moves, and how far each moved in its own frame's units. */
		ink?: { c: PaperCarrier & { f: string }; dx: number; dy: number }[];
		/** The lasso's line. */
		lasso?: boolean;
		/** The selection's scale corner: its top-left corner (camera units) and size, and each item as it was. */
		scale?: { ax: number; ay: number; w: number; h: number; f: number; cards: { c: PaperCard; x: number; y: number; w: number; h: number; ax: number; ay: number }[]; ink: { c: PaperCarrier & { f: string }; frame: Frame; box: { x: number; y: number; width: number; height: number }; ax: number; ay: number }[] };
		/** A side's dot of the selected card: a new connector is pulled out of it. */
		connect?: { from: string; side: PaperEdge["fromSide"]; edge?: string };
		/** A frame's band or a group's outline: a drag moves its cards, a tap opens its menu. */
		box?: PaperBox;
		/** On a collapse / expand button: the card. */
		badge?: string;
	} | null = null;
	private settleWaiters: (() => void)[] = [];
	/** The live stroke's layer (the drawing module's) and the frame of its units. */
	private preview: { layer: SVGGElement; frame: { x: number; y: number; s: number } } | null = null;
	private resizer: ResizeObserver;
	private size = { w: 0, h: 0, dpr: 1 };
	private destroyed = false;
	/** Table cards are being written (their own changes do not start another round). */
	private repSyncing = false;
	/** Identifies the drawing session started from here (one replaced by another surface ends quietly). */
	private inkToken: object | null = null;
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
		this.schema = new SchemaTool(this.schemaHost());
		this.inkBoard = this.el.createEl("canvas", { cls: "opc-paper-canvas opc-paper-ink" });
		this.gi = this.inkBoard.getContext("2d");
		this.selEl = this.el.createDiv({ cls: "opc-paper-sel" });
		this.zoneEl = this.el.createDiv({ cls: "opc-paper-zones" });
		this.boxSizeEl = this.el.createDiv({ cls: "opc-paper-box-size" });
		this.boxSizeEl.addEventListener("pointerdown", (e) => {
			const side = (e.target as HTMLElement).closest<HTMLElement>("[data-grow]")?.dataset.grow;
			if (side) this.startBoxGrow(e, side);
		});
		// Blocks dragged from a note or the drawer land on the paper with its own choices.
		viewTargets.add(this.spotOf);
		this.bar = this.el.createDiv({ cls: "opc-paper-bar", attr: { role: "toolbar" } });
		this.side = this.el.createDiv({ cls: "opc-paper-bar opc-paper-side", attr: { role: "toolbar", "aria-orientation": "vertical" } });
		this.stage = createDiv();
		// Back where the note was left on this device: its page, its view, each page's view.
		const pages = pagesHost.api;
		if (start?.page && pages && pages.current(canvas) !== start.page && pages.pages(canvas).some((p) => p.id === start.page)) pages.show(canvas, start.page);
		this.page = pages?.current(canvas) ?? "";
		for (const [k, v] of Object.entries(start?.pages ?? {})) this.pageCams.set(k, v);
		this.fixedZ = start?.fixedZ ?? null;
		this.fixedF = start?.fixedF ?? "";
		// Schema mode stays on when the paper is opened again (16 Dec 17:08).
		this.schemaOn = !!start?.schema;
		this.cam = { cx: canvas.x, cy: canvas.y, z: canvas.scale || 1 };
		this.build();
		for (const c of this.native.carriers) for (const st of c.strokes) this.seen.add(st);
		const saved = start && (start.page ?? "") === this.page ? start.cam : this.pageCams.get(this.page);
		if (saved) this.cam = { ...saved };
		this.jump(this.cam, false);
		// "Write at this size": the tap goes to the picker before the pen can draw.
		this.el.addEventListener("pointerdown", this.onPick, true);
		// A press on the paper itself: whatever a bar button was going to add is over (what is made
		// from now on is made here, at its own size).
		this.el.addEventListener("pointerdown", this.onPaperPress, true);
		// The board's own bars over the paper: their view buttons act on the paper.
		canvas.wrapperEl.addEventListener("pointerdown", this.onBarPress, true);
		canvas.wrapperEl.addEventListener("click", this.onBarPress, true);
		this.el.win.addEventListener("pointerup", this.onBarUp, true);
		this.el.addEventListener("pointerdown", this.onDown);
		this.el.addEventListener("pointermove", this.onMove);
		this.el.addEventListener("pointerup", this.onUp);
		this.el.addEventListener("pointercancel", this.onCancel);
		this.el.win.addEventListener("pointerdown", this.onWinDown, true);
		this.el.win.addEventListener("pointerup", this.onWinUp, true);
		this.el.win.addEventListener("pointercancel", this.onWinUp, true);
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
		this.renderBar();
		this.boardChanged();
	}

	private build(): void {
		timed("paper: read the board", () => this.buildNow(), () => `${this.canvas.nodes.size} cards, ${this.canvas.edges.size} connectors`);
	}

	/**
	 * A connector's route as on the board, worked out again only when its cards, sides or settings
	 * changed (23 Dec: routes around cards were found again for every connector on every change).
	 */
	private routes = new WeakMap<CanvasEdgeLike, { key: string; points: { x: number; y: number }[] | undefined }>();
	private routeOf(e: CanvasEdgeLike): { x: number; y: number }[] | undefined {
		const extra = this.ctx.data.edge(e).get();
		const a = e.from.node;
		const b = e.to.node;
		const route = extra.route ?? routingState.defaultRoute;
		if (route === "bezier" && !extra.waypoints?.length) return undefined;
		// Around cards: what lies in the way counts too (cheap to read, the search is what costs).
		const near = route === "astar" ? this.canvas.getIntersectingNodes({ minX: Math.min(a.x, b.x) - 400, minY: Math.min(a.y, b.y) - 400, maxX: Math.max(a.x + a.width, b.x + b.width) + 400, maxY: Math.max(a.y + a.height, b.y + b.height) + 400 }).reduce((sum, n) => sum + n.x * 3 + n.y * 7 + n.width * 11 + n.height * 13, 0) : 0;
		const key = `${route}|${a.x},${a.y},${a.width},${a.height}|${b.x},${b.y},${b.width},${b.height}|${e.from.side},${e.to.side}|${JSON.stringify(extra.waypoints ?? null)}|${near}|${e.fromLineEnd ? 1 : 0}${e.toLineEnd ? 1 : 0}`;
		const known = this.routes.get(e);
		if (known?.key === key) return known.points;
		const points = routeEdge(e, extra, routingState.defaultRoute, 0)?.points;
		this.routes.set(e, { key, points });
		return points;
	}

	private buildNow(): void {
		this.modelDirty = false;
		this.modelVersion++;
		this.ownSize.clear();
		const cards: PaperCard[] = [];
		const carriers: (PaperCarrier & { f: string })[] = [];
		this.innerInk.clear();
		const pages = pagesHost.api;
		this.pageShift = this.allPages && pages ? this.layoutPages() : new Map();
		const ghosts = new Map<string, string>();
		const copies = new Map<string, string>();
		const orphans = new Set<string>();
		const copyTexts: [CanvasNodeLike, string][] = [];
		const lines: PaperEdge[] = [];
		for (const n of this.canvas.nodes.values()) {
			// Another page, a hidden layer, a folded branch: not drawn, as on the board (other pages are, in the map of all pages).
			const extra = this.ctx.data.node(n).get();
			// The card zoomed into from the grid or the column view (and its drawings) is drawn even when the board hides it.
			const into = this.over && (n.id === this.over.id || extra.anchor === this.over.id || extra.innerOf === this.over.id);
			if (isOffBoard(n) && !(this.allPages && onlyOtherPage(n.nodeEl)) && !into) continue;
			const type = nodeType(n);
			// In the map of all pages a copy of another page's card is not drawn: its connectors start at the card itself.
			if (this.allPages && extra.ghostOf && this.canvas.nodes.has(extra.ghostOf)) {
				ghosts.set(n.id, extra.ghostOf);
				continue;
			}
			if (extra.motherCopy) {
				const m = extra.ghostOf ? this.canvas.nodes.get(extra.ghostOf) : undefined;
				if (m) {
					copies.set(n.id, m.id);
					// It reads as its mother: the same text (kept up to date after she is edited).
					if (type === "text" && nodeType(m) === "text" && (n.text ?? "") !== (m.text ?? "")) copyTexts.push([n, m.text ?? ""]);
				} else orphans.add(n.id);
			}
			const shift = this.pageShift.get(extra.page ?? "");
			if (extra.kind === "ink" && type === "text") {
				const c = InfinitePaper.carrierOf(n, extra);
				if (extra.innerOf) this.innerInk.set(c.id, extra.innerOf);
				if (shift) {
					const k = c.f ? scaleBetween("", c.f) : 1;
					c.frame = { ...c.frame, x: c.frame.x + shift.x * k, y: c.frame.y + shift.y * k };
					if (c.box) c.box = { ...c.box, x: c.box.x + shift.x * k, y: c.box.y + shift.y * k };
				}
				carriers.push(c);
				continue;
			}
			const label = type === "group" ? (n.label ?? "") : type === "text" ? firstLine(n.text ?? "") : type === "file" ? (n.file?.basename ?? n.filePath ?? "") : String((n.getData() as { url?: string }).url ?? "");
			const fill = n.color ? colorAt(n.nodeEl, n.color) : "";
			const usable = fill && !fill.includes("var(");
			const isLink = !extra.paperCard && !!pages?.isLink(this.canvas, n.id);
			const text = type === "text" && !isLink ? plainText(n.text ?? "") : "";
			const k = extra.cardScale ?? 1;
			this.ownSize.set(n.id, { w: n.width / k, h: n.height / k });
			const place = InfinitePaper.cardPlace(n, extra);
			if (shift) {
				const k = place.f ? scaleBetween("", place.f) : 1;
				place.x += shift.x * k;
				place.y += shift.y * k;
			}
			// Free lines and infinite lines: drawn as lines (as on the board), not as boxes.
			if (extra.kind === "line" || extra.kind === "guide") {
				const line = this.lineOf(n, extra, place, usable ? fill : "");
				if (line) lines.push(line);
			}
			const look = type === "group" || extra.kind === "line" || extra.kind === "guide" ? undefined : this.lookOf(n);
			cards.push({ id: n.id, ...place, fill: usable ? fill : "", border: usable ? fill : "", label, ...(look ? { look } : {}), group: type === "group", zIndex: n.zIndex, ...(extra.kind === "line" || extra.kind === "guide" ? { bare: true } : {}), ...(isLink ? { link: true } : {}), ...(text ? { text } : {}), ...(extra.fontSize ? { fontSize: extra.fontSize } : {}), ...(extra.cardScale ? { scale: extra.cardScale } : {}) });
		}
		// Groups under everything, then the board's own order.
		cards.sort((a, b) => Number(b.group) - Number(a.group) || a.zIndex - b.zIndex);
		carriers.sort((a, b) => a.zIndex - b.zIndex);
		// Connectors between cards shown (drawn from the cards' places, in any frame).
		const shown = new Set(cards.map((c) => c.id));
		const edges: PaperEdge[] = [];
		for (const e of this.canvas.edges.values()) {
			const ghost = ghosts.get(e.from.node.id);
			if (ghost) {
				// From a copy (map of all pages): drawn from the card it copies.
				if (shown.has(ghost) && shown.has(e.to.node.id)) edges.push({ id: e.id, from: ghost, to: e.to.node.id, fromSide: e.from.side, toSide: e.to.side, color: "", fromEnd: e.from.end === "arrow", toEnd: (e.to.end ?? "arrow") === "arrow", label: e.label ?? "" });
				continue;
			}
			if (!shown.has(e.from.node.id) || !shown.has(e.to.node.id)) continue;
			// No color of its own: the color of the card it leads to (11 Dec: a connector reads as part of the card it goes to).
			// The border it shows, which may be set apart from the card's color (11 Dec: arrows came out
			// yellow, the card's color, beside a purple border).
			const toColor = e.to.node.color;
			const shownEdge = e.color ? "" : this.lookOf(e.to.node)?.edge ?? "";
			const color = e.color ? colorAt(e.lineGroupEl as unknown as HTMLElement, e.color) : shownEdge || (toColor ? colorAt(e.to.node.nodeEl, toColor) : "");
			// Its route as on the board (right angles, straight, bends dragged by hand), else the curve.
			let points: { x: number; y: number }[] | undefined;
			// To or from a page link: into its icon (the board's route ends at the sign's whole box).
			const toLink = !!this.ctx.data.node(e.from.node).get().linkSign || !!this.ctx.data.node(e.to.node).get().linkSign;
			try {
				points = toLink ? undefined : this.routeOf(e);
			} catch {
				points = undefined;
			}
			const ew = this.ctx.data.edge(e).get().width;
			// As thick as the card it leads to is scaled: a smaller child, a thinner connector to it.
			const es = this.ctx.data.node(e.to.node).get().cardScale ?? 1;
			edges.push({ ...(ew ? { width: ew } : {}), ...(es !== 1 ? { scale: es } : {}), id: e.id, from: e.from.node.id, to: e.to.node.id, fromSide: e.from.side, toSide: e.to.side, color: color && !color.includes("var(") ? color : "", fromEnd: e.from.end === "arrow", toEnd: (e.to.end ?? "arrow") === "arrow", label: e.label ?? "", ...(points && points.length >= 2 ? { points } : {}) });
		}
		edges.push(...lines);
		// Folded away: collapsed branches, and what collapsed frames and groups hold (with their branches).
		const hidden = this.readFolds(cards);
		if (hidden.size) {
			for (const c of cards) if (hidden.has(c.id)) c.hidden = true;
			for (const id of hidden) this.sel.delete(id);
		}
		// A copy of a mother is shown while some of her children are (not once they are folded away or gone).
		this.copies = copies;
		if (copies.size || orphans.size) {
			const shownKids = new Set<string>();
			for (const e of this.canvas.edges.values()) if (shown.has(e.to.node.id) && !hidden.has(e.to.node.id)) shownKids.add(e.from.node.id);
			for (const c of cards) {
				if (c.hidden || !(orphans.has(c.id) || (copies.has(c.id) && !shownKids.has(copies.get(c.id)!)))) continue;
				c.hidden = true;
				hidden.add(c.id);
				this.sel.delete(c.id);
			}
		}
		// Table cards follow their cards (and take what was typed in them), once this build is over.
		if (!this.repSyncing)
			this.el.win.setTimeout(() => {
				if (!this.destroyed) this.syncReps();
			}, 0);
		if (copyTexts.length)
			this.el.win.setTimeout(() => {
				if (this.destroyed) return;
				for (const [n, text] of copyTexts) if (this.canvas.nodes.get(n.id) === n && n.text !== text) n.setData({ ...n.getData(), text } as never);
				this.canvas.requestSave();
			}, 0);
		// The map of all pages: each page hangs from the card that leads to it.
		if (this.allPages && pages) {
			const shownIds = new Set(cards.map((c) => c.id));
			for (const l of pages.links(this.canvas)) if (shownIds.has(l.anchor) && shownIds.has(l.root)) edges.push({ from: l.anchor, to: l.root, fromSide: "right", toSide: "left", color: "", fromEnd: false, toEnd: true, label: "" });
		}
		this.nativeEdges = hidden.size ? edges.filter((e) => !hidden.has(e.from) && !hidden.has(e.to)) : edges;
		this.native = { cards, carriers, sheets: paperHost.api?.sheets(this.canvas) ?? [] };
		this.localFor = null;
		this.localize();
		this.readSpec();
	}

	/** A free line (its points) or an infinite line (far across the view, through its middle), as a line of its own. */
	private lineOf(n: CanvasNodeLike, extra: OpcNode, place: { x: number; y: number; w: number; h: number; f?: string }, color: string): PaperEdge | null {
		const per = place.w / Math.max(1e-300, n.width);
		const base = { id: undefined, from: n.id, to: n.id, fromSide: "right" as const, toSide: "left" as const, color, label: "" };
		if (extra.kind === "line" && extra.line && extra.line.points.length >= 2) {
			const pts = extra.line.points.map(([x, y]) => ({ x: place.x + x * per, y: place.y + y * per }));
			const w = (extra as { strokeWidth?: number }).strokeWidth;
			return { ...base, points: pts, fromEnd: !!extra.line.startArrow && extra.line.startArrow !== "none", toEnd: !!extra.line.endArrow && extra.line.endArrow !== "none", ...(w ? { width: w } : {}), ...(per !== 1 ? { scale: per } : {}) };
		}
		if (extra.kind === "guide" && extra.guide) {
			const deg = extra.guide.angle ?? (extra.guide.axis === "v" ? 90 : 0);
			const a = (deg * Math.PI) / 180;
			const cx = place.x + place.w / 2;
			const cy = place.y + place.h / 2;
			const far = 1e7 * Math.max(place.w, place.h, 1e-300);
			return { ...base, points: [{ x: cx - Math.cos(a) * far, y: cy - Math.sin(a) * far }, { x: cx + Math.cos(a) * far, y: cy + Math.sin(a) * far }], fromEnd: false, toEnd: false, width: extra.guide.width, ...(per !== 1 ? { scale: per } : {}) };
		}
		return null;
	}

	/** The page format's options (one page at a time, ruling, desk) and the sheets the bar shows. */
	private readSpec(): void {
		const spec = paperHost.api?.spec?.(this.canvas) ?? this.ctx.data.root(this.canvas).get().paper;
		this.single = !!spec?.single && this.native.sheets.length > 0;
		this.free = !!spec?.free && !this.single;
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
	/** Where a card is: on the board, or exactly in the nested frame it was placed in deep in the paper. */
	static cardPlace(n: { x: number; y: number; width: number; height: number }, extra: Pick<OpcNode, "cardFrame" | "cardPos" | "cardAt">): { x: number; y: number; w: number; h: number; f?: string } {
		const f = extra.cardFrame;
		const pos = extra.cardPos;
		if (!f || !pos) return { x: n.x, y: n.y, w: n.width, h: n.height };
		const per = scaleBetween("", f);
		const at = extra.cardAt;
		return { x: pos[0] + (at ? (n.x - at[0]) * per : 0), y: pos[1] + (at ? (n.y - at[1]) * per : 0), w: n.width * per, h: n.height * per, f };
	}

	/**
	 * Stores a card's box given in frame `f` ("" = the board): deep in the paper (a frame other than
	 * the board) it is kept exactly in that frame, the board box as close as board numbers can.
	 * Run inside the caller's undo step.
	 */
	private storeCard(n: CanvasNodeLike, f: string, box: { x: number; y: number; w: number; h: number }): void {
		const s = scaleBetween(f, "");
		const r = f ? convert(f, box.x, box.y, "") : { x: box.x, y: box.y };
		const width = box.w * s;
		const height = box.h * s;
		if (n.x !== r.x || n.y !== r.y || n.width !== width || n.height !== height) n.moveAndResize({ x: r.x, y: r.y, width, height });
		const data = this.ctx.data.node(n);
		if (f) data.set({ cardFrame: f, cardPos: [box.x, box.y], cardAt: [n.x, n.y] });
		else if (data.get().cardFrame) data.set({ cardFrame: undefined, cardPos: undefined, cardAt: undefined });
	}

	/** A card's box in frame `f` ("" = the board), exact when the card was placed deep. */
	private placeIn(n: CanvasNodeLike, f: string): { x: number; y: number; w: number; h: number } {
		const p = InfinitePaper.cardPlace(n, this.ctx.data.node(n).get());
		if ((p.f ?? "") === f) return { x: p.x, y: p.y, w: p.w, h: p.h };
		const b = boxIn(p.f ?? "", { x: p.x, y: p.y, width: p.w, height: p.h }, f);
		return { x: b.x, y: b.y, w: b.width, h: b.height };
	}

	/** A card just made at a point of the view (camera frame): placed exactly there when the view is deep. */
	private pinNew(n: CanvasNodeLike, local: { x: number; y: number }, center = true): void {
		const f = this.cam.f ?? "";
		if (!f) return;
		const k = scaleBetween("", f);
		const w = n.width * k;
		const h = n.height * k;
		this.storeCard(n, f, { x: center ? local.x - w / 2 : local.x, y: center ? local.y - h / 2 : local.y, w, h });
	}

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
		if (this.modelDirty) return this.boardChanged();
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
		const framed = n.cards.some((c) => c.f);
		if (!f && !framed) {
			this.allCards = n.cards;
			this.sheets = n.sheets;
		} else {
			// Each card from its own frame (cards placed deep keep their place exactly there).
			this.allCards = n.cards.map((c) => {
				if ((c.f ?? "") === f) return c;
				const b = boxIn(c.f ?? "", { x: c.x, y: c.y, width: c.w, height: c.h }, f);
				return { ...c, x: b.x, y: b.y, w: b.width, h: b.height };
			});
			this.sheets = f ? n.sheets.map((sh) => boxIn("", sh, f)) : n.sheets;
		}
		this.cards = this.allCards.some((c) => c.hidden) ? this.allCards.filter((c) => !c.hidden) : this.allCards;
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
		const spec = paperHost.api?.spec?.(this.canvas) ?? this.ctx.data.root(this.canvas).get().paper;
		const link = Number((this.ctx.settings as { linkSize?: number }).linkSize);
		return {
			...(spec?.desk ? { desk: spec.desk } : {}),
			...(Number.isFinite(link) && link > 0 ? { linkSize: link } : {}),
			linkNames: !!(this.ctx.settings as { linkNames?: boolean }).linkNames,
			dark: this.el.doc.body.hasClass("theme-dark"),
			card: v("--background-primary-alt", "#f5f5f5"),
			border: v("--background-modifier-border", "#ccc"),
			text: v("--text-normal", "#222"),
			font: canvasFont(v("--font-text", "sans-serif"), this.el),
			page: v("--background-primary", "#fff"),
			accent: v("--interactive-accent", "#7b6cd9"),
		};
	}

	// ---------- drawing ----------

	private request(): void {
		if (this.frame || this.destroyed) return;
		this.frame = this.el.win.requestAnimationFrame(() => {
			this.frame = 0;
			const t0 = performance.now();
			this.draw();
			const ms = performance.now() - t0;
			// What the paper costs to draw (15 Dec: zooming into cards felt slow): per pinch, and any slow frame.
			const st = this.drawStats;
			st.frames++;
			st.total += ms;
			st.max = Math.max(st.max, ms);
			if (ms > 100) logTrace("paper: slow frame", `${Math.round(ms)} ms`, this.drawCounts());
			if (ms >= 4) noteSpan("paper: draw", ms, ms >= 50 ? `${this.canvas.nodes.size} cards` : "");
		});
	}

	/** Frames drawn since the last pinch began (see request). */
	private drawStats = { frames: 0, total: 0, max: 0 };

	/** For the debug log: how the cards in view are drawn now. */
	private drawCounts(): string {
		const canvasText = this.cards.filter((c) => !c.group && !c.bare && !c.link && c.text !== undefined && !this.cardLayer.places.has(c.id)).length;
		return `real cards ${this.cardLayer.places.size}, drawn by the canvas ${canvasText}, zoom ${this.zoomText(this.cam.z)}`;
	}

	/**
	 * A card's fill, border and text as the board shows them (from its element's computed style),
	 * for when the canvas draws it. Undefined: no element to read.
	 */
	private lookOf(n: CanvasNodeLike): CardLook | undefined {
		const kept = this.looks.get(n.id);
		const own = n.nodeEl?.querySelector<HTMLElement>(":scope > .canvas-node-container") ?? null;
		// The board has not drawn this card (far out of its view, or under the grid): our own copy of
		// it, built when it showed as a real card, has the same look (10 Dec: cards drawn plain).
		const box = own?.isConnected ? own : this.cardLayer.boxOf(n.id);
		const el = box?.parentElement;
		if (!el || !box || !box.isConnected) return kept?.look;
		const sig = `${el.className}|${box.className}|${box.getAttribute("style") ?? ""}|${el.style.getPropertyValue("--canvas-color")}|${n.color ?? ""}|${el.getAttribute("data-opc-pattern") ?? ""}`;
		if (kept && kept.sig === sig) return kept.look;
		const win = el.win;
		const cs = win.getComputedStyle(box);
		const content = box.querySelector<HTMLElement>(".markdown-rendered, .canvas-node-content") ?? box;
		const ct = win.getComputedStyle(content);
		const solid = (c: string) => (c && c !== "transparent" && !/rgba\([^)]*,\s*0\)$/.test(c) ? c : "");
		const look: CardLook = {
			bg: solid(cs.backgroundColor) || solid(ct.backgroundColor),
			edge: solid(cs.borderTopColor),
			edgeW: cs.borderTopStyle === "none" ? 0 : parseFloat(cs.borderTopWidth) || 0,
			ink: solid(ct.color),
			font: canvasFont(ct.fontFamily, content),
		};
		this.looks.set(n.id, { sig, look });
		return look;
	}

	/** Draws now (the next frame does it anyway; tests call it). */
	draw(): void {
		if (this.destroyed) return;
		const t0 = performance.now();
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
		// Inside a card: its own paper, only it and its drawings (all of them, past its edges too).
		const inside = this.inside && this.cards.some((c) => c.id === this.inside!.id) ? this.inside.id : null;
		const allCards = this.cards;
		const allCarriers = this.carriers;
		const viewCards = inside ? allCards.filter((c) => c.id === inside) : allCards;
		const viewCarriers = inside ? allCarriers.filter((c) => this.innerInk.get(c.id) === inside || this.anchorOfInk(c.id) === inside) : allCarriers;
		// Outside: a card's own drawings show only within it.
		if (!inside && this.innerInk.size) {
			const byId = new Map(allCards.map((c) => [c.id, c]));
			for (const c of allCarriers) {
				const of = this.innerInk.get(c.id);
				const card = of ? byId.get(of) : undefined;
				c.clip = card ? { x: card.x, y: card.y, w: card.w, h: card.h } : undefined;
			}
		} else for (const c of allCarriers) c.clip = undefined;
		const sheets = inside ? [] : this.single ? this.sheets.slice(this.sheetIdx, this.sheetIdx + 1) : this.sheets;
		// Real cards where they can be shown; the canvas under them draws the rest, the ink goes over them.
		const real = this.cardLayer.sync(viewCards, this.cam, w, h, (id) => this.ownSize.get(id) ?? null, this.modelVersion);
		// Cards drawn by the canvas whose look the board could not give: read from our own copy now.
		for (const c of this.cards) {
			if (c.group || c.bare || c.link || real.has(c.id)) continue;
			// Its text in the real card's own lines (zooming in never wraps it differently).
			if (c.text !== undefined) c.lines = this.cardLayer.linesOf(c.id);
			if (c.look) continue;
			const n = this.canvas.nodes.get(c.id);
			const look = n ? this.lookOf(n) : undefined;
			if (look) c.look = look;
		}
		if (this.g && this.gi) {
			// Frames and groups under the cards, one connector to each frame instead of one to each of its cards.
			const shown = inside ? { cards: viewCards, edges: [] as PaperEdge[] } : this.structured();
			const under = drawPaper(this.g, w, h, dpr, this.cam, shown.cards, viewCarriers, this.theme, sheets, this.pattern, this.ruling, shown.edges, { part: "under", skip: real });
			if (!inside && this.schemaOn) this.schema.drawUnder(this.g, w, h, dpr);
			const ink = drawPaper(this.gi, w, h, dpr, this.cam, viewCards, viewCarriers, this.theme, sheets, this.pattern, this.ruling, inside ? [] : this.edges, { part: "ink", free: this.free || !!inside });
			drawBadges(this.gi, this.badges, dpr, this.theme);
			const carry = this.press?.carry;
			if (carry) {
				const c = this.cards.find((v) => v.id === carry.id);
				const dx = c ? c.x - carry.x : 0;
				const dy = c ? c.y - carry.y : 0;
				this.schema.carrying = { ids: carry.sym, map: (p) => ({ x: p.x + dx, y: p.y + dy }) };
			} else if (!this.press?.scale) this.schema.carrying = null;
			if (!inside) this.schema.draw(this.gi, w, h, dpr);
			if (!inside && this.schemaOn) this.schema.drawAuto(this.gi, w, h, dpr);
			this.lastStats = { ...under, carriers: ink.carriers, strokes: ink.strokes, dots: ink.dots, precise: ink.precise, real: real.size };
		}
		this.drawSelection(w, h);
		this.placeSchemaSel();
		this.drawInside();
		this.drawBoxHandles();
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
		// One page at a time: the view stays on the sheet. It can zoom out well past the whole
		// sheet (a quarter of it on screen), so a page with a big map still fits.
		const r = this.el.getBoundingClientRect();
		const w = Math.max(1, r.width);
		const h = Math.max(1, r.height);
		z = Math.max(z, Math.min(w / sheet.width, h / sheet.height) * 0.25);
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
		return { cam: this.camera(), ...(this.page ? { page: this.page } : {}), ...(Object.keys(pages).length ? { pages } : {}), ...(this.fixedZ ? { fixedZ: this.fixedZ, ...(this.fixedF ? { fixedF: this.fixedF } : {}) } : {}), ...(this.schemaOn ? { schema: true } : {}) };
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
		this.host.moved(this.state());
		this.request();
		this.checkOver();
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
		this.renderSchemaBar();
		const bar = this.stage;
		bar.empty();
		/** The bars' buttons, by id: each one goes to the bar chosen for it (settings), in its order. */
		const items: { id: string; side: boolean; els: HTMLElement[] }[] = [];
		const item = (id: string, side: boolean, fill: () => void) => {
			const at = bar.childElementCount;
			fill();
			const els = Array.from(bar.children).slice(at) as HTMLElement[];
			if (els.length) items.push({ id, side, els });
		};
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
		// Inside a card's own paper: back to the paper that holds it.
		const outer = this.outerCard();
		item("back", false, () => {
		if (this.inside) button("log-out", t("infinitePaper.card.leave"), () => this.leaveInside()).addClass("opc-paper-leave");
		if (this.over) button("arrow-left", t("infinitePaper.over.back"), () => this.leaveOver());
		if (outer) button("arrow-up-left", t("infinitePaper.inner.back", { name: pagesHost.api?.title(this.canvas, pagesHost.api.pageOf(this.canvas.nodes.get(outer)!)) || (this.canvas.view?.file?.basename ?? "") }), () => this.goBack());
		});
		// On the board's own bars: zoom, fit, undo and speed are its buttons (they act on the paper).
		const real = this.realBars();
		item("zoom", true, () => {
		if (!real) button("zoom-out", t("infinitePaper.zoomOut"), () => this.zoomBy(fasterFactor(1 / step, navSpeed.z)));
		this.zoomLabel = bar.createEl("button", { cls: "opc-paper-zoom", attr: { "aria-label": t("infinitePaper.actualSize") } });
		this.zoomLabel.addEventListener("pointerdown", (e) => e.stopPropagation());
		this.zoomLabel.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			this.actualSize();
		});
		if (!real) button("zoom-in", t("infinitePaper.zoomIn"), () => this.zoomBy(fasterFactor(step, navSpeed.z)));
		});
		if (!real) {
			item("speed", true, () => {
			navSpeedHost.mountChip?.(bar, "clickable-icon opc-paper-button");
			});
			item("fit", true, () => {
			button("maximize", t("infinitePaper.fit"), () => this.fitAll());
			});
		}
		// Bookmarks: named places and zooms of this canvas, in a panel.
		item("marks", true, () => {
		button("bookmark", t("infinitePaper.marks"), () => this.toggleMarks(), !!this.marks);
		});
		item("pick", false, () => {
		button("pipette", t("infinitePaper.pickSize"), () => {
			this.picking = !this.picking;
			this.linking = false;
			this.renderBar();
		}, this.picking);
		});
		// Cards dragged in a group: the group grows with them (fluid), or keeps its borders (rigid).
		if (!this.locked)
			item("groupMode", false, () => {
				const rigid = this.rigid();
				button(rigid ? "square-dashed" : "waves", t(rigid ? "infinitePaper.groups.rigid" : "infinitePaper.groups.fluid"), () => {
					void this.ctx.updateSettings({ groupRigid: !rigid } as never).then(() => this.renderBar());
					new Notice(t(rigid ? "infinitePaper.groups.fluidDone" : "infinitePaper.groups.rigidDone"));
				}, rigid);
			});
		// Lines dividing a frame or group, in its border's look: drawn from one border to another (or to another divider).
		if (!this.locked)
			item("divider", false, () => {
				button("square-split-horizontal", t("infinitePaper.divider"), () => this.toggleDividing(), this.dividing);
			});
		// Schema mode: pens whose boxes, bars and signs give the cards a hierarchy, and the outline they give.
		item("schema", false, () => {
			button("network", t("schema.mode"), () => {
				this.schemaOn = !this.schemaOn;
				if (!this.schemaOn) {
					this.schema.setPen(null);
					this.schema.select(null);
					this.schemaArmed = null;
				}
				else new Notice(t("schema.mode.hint"));
				this.host.moved(this.state());
				this.renderBar();
				this.selSig = "\u0000";
				this.draw();
			}, this.schemaOn);
			// Its tools are on the schema bar at the top (15 Dec 21:00: not in the bottom bar).
		});
		// The pen's size: the same on screen at every zoom, or kept on the paper (zooming in, it looks bigger).
		item("penLock", false, () => {
		const fixed = this.penFixed();
		button(fixed ? "lock" : "lock-open", t(fixed ? "infinitePaper.penFixed.on" : "infinitePaper.penFixed"), () => {
			this.setPenFixed(!fixed);
			new Notice(t(fixed ? "infinitePaper.penFixed.offDone" : "infinitePaper.penFixed.onDone"));
		}, fixed);
		});
		// Sheets of paper: turn them (the last "next" adds one), and the page format.
		item("sheets", false, () => {
		this.sheetLabel = null;
		if (this.sheets.length) {
			button("chevron-up", t("infinitePaper.sheetPrev"), () => this.goSheet(this.sheetAt() - 1));
			this.sheetLabel = bar.createSpan({ cls: "opc-paper-sheet-label" });
			button("chevron-down", t("infinitePaper.sheetNext"), () => this.goSheet(this.sheetAt() + 1));
		}
		});
		item("format", false, () => {
		if (paperHost.api && !this.locked) button("file-text", t("infinitePaper.format"), () => paperHost.api?.setUp(this.canvas));
		});
		// Pages: a link to a new page, the index of pages and subpages, back to the page above.
		const pages = pagesHost.api;
		if (pages) {
			if (!this.locked)
				item("link", false, () =>
					button("file-plus-2", t("infinitePaper.link"), () => {
						this.linking = !this.linking;
						this.picking = false;
						if (this.linking) new Notice(t("infinitePaper.link.hint"));
						this.renderBar();
					}, this.linking),
				);
			item("index", false, () => button("list-tree", t("infinitePaper.index"), () => void pages.openIndex()));
			if (pages.pages(this.canvas).length > 1) item("allPages", false, () => button("network", t(this.allPages ? "infinitePaper.allPages.on" : "infinitePaper.allPages"), () => this.toggleAllPages(), this.allPages));
			const info = this.page ? pages.pages(this.canvas).find((p) => p.id === this.page) : undefined;
			if (info) item("parent", false, () => button("arrow-up-left", t("infinitePaper.parent"), () => this.follow(info.root)));
		}
		if (!this.locked) {
			const pinned = !!this.ctx.data.root(this.canvas).get().paperView;
			if (!this.over) item("pin", false, () =>
				button(pinned ? "pin-off" : "pin", t(pinned ? "infinitePaper.openHere.on" : "infinitePaper.openHere"), () => {
					mutate(this.ctx, this.canvas, () => this.ctx.data.root(this.canvas).set({ paperView: pinned ? undefined : true }));
					this.renderBar();
				}, pinned),
			);
			if (!real)
				item("undo", true, () => {
					button("undo-2", t("infinitePaper.undo"), () => this.canvas.undo());
					button("redo-2", t("infinitePaper.redo"), () => this.canvas.redo());
				});
			// The pen and the lasso: the board's own buttons when its bar has them (they act on the paper).
			if (inkHost.api && !real?.bottom.querySelector(":scope > .opc-card-drawing")) item("pen", false, () => button("pen-tool", t("drawing.command"), () => this.toggleInk(), this.inking));
			if (!real?.bottom.querySelector(":scope > .opc-card-lasso")) item("lasso", false, () => button("lasso-select", t("infinitePaper.lasso.board"), () => this.toggleLasso(), this.lassoOn));
		}
		if (!this.over) item("close", false, () => button("x", t("infinitePaper.close"), () => this.host.close()));
		// Each to its bar (the bottom one or the side one, as chosen), in the chosen order; the gear always ends the side bar.
		const layout = barLayout(this.ctx.settings);
		const rank = (id: string) => {
			const i = layout.order.indexOf(id);
			return i < 0 ? DEFAULT_BAR_ORDER.indexOf(id) + 1000 : i;
		};
		this.bar.empty();
		this.side.empty();
		this.clearRealItems();
		// The board's own bars when there are: the paper's buttons join them (as the board's buttons look).
		const bottomHost = real?.bottom ?? this.bar;
		const sideHost = real ? this.realSideGroup(real.side) : this.side;
		const put = (el: HTMLElement, side: boolean) => {
			if (real) {
				el.removeClass("clickable-icon");
				el.addClass(side ? "canvas-control-item" : "canvas-card-menu-button", "opc-paper-item");
				if (!side) el.dataset.opcOrder = "99999";
			}
			(side ? sideHost : bottomHost).appendChild(el);
		};
		for (const it of [...items].sort((x, y) => rank(x.id) - rank(y.id))) {
			const place = layout.place[it.id] ?? (it.side ? "side" : "bottom");
			if (place === "off") continue;
			for (const el of it.els) put(el, place === "side");
		}
		this.lastBarItems = items.map((it) => ({ id: it.id, side: it.side, label: it.els[0]?.getAttribute("aria-label") ?? it.id }));
		// The board's pen and lasso buttons show the paper's tools.
		if (real) {
			real.bottom.querySelector(":scope > .opc-card-drawing")?.toggleClass("is-active", this.inking);
			real.bottom.querySelector(":scope > .opc-card-lasso")?.toggleClass("is-active", this.lassoOn);
		}
		const gear = createEl("button", { cls: "clickable-icon opc-paper-button", attr: { "aria-label": t("infinitePaper.bars.customize") } });
		put(gear, true);
		setIcon(gear, "sliders-horizontal");
		gear.addEventListener("pointerdown", (e) => e.stopPropagation());
		gear.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			new BarsModal(this.app, this.ctx, this.lastBarItems, () => infinitePaperHost.refreshAll?.()).open();
		});
		this.bar.toggleClass("is-empty", !this.bar.childElementCount);
		this.updateZoomLabel();
	}

	// ---------- the board's own bars ----------

	/** The board's bars (its bottom bar and its side bar), shown over the paper with all their buttons. */
	private realBars(): { bottom: HTMLElement; side: HTMLElement } | null {
		// Over the grid or the column view: the board's bars are under it, the paper shows its own.
		if (this.over) return null;
		const bottom = this.canvas.cardMenuEl;
		const side = this.canvas.canvasControlsEl;
		return bottom?.isConnected && side?.isConnected ? { bottom, side } : null;
	}

	private sideGroup: HTMLElement | null = null;

	/** The paper's own group of buttons on the board's side bar. */
	private realSideGroup(side: HTMLElement): HTMLElement {
		if (!this.sideGroup || this.sideGroup.parentElement !== side) {
			this.sideGroup?.remove();
			this.sideGroup = side.createDiv({ cls: "canvas-control-group mod-raised opc-paper-group" });
		}
		return this.sideGroup;
	}

	private clearRealItems(): void {
		this.canvas.cardMenuEl?.querySelectorAll(":scope > .opc-paper-item").forEach((el) => el.remove());
		this.sideGroup?.empty();
	}

	/**
	 * A button of the board's bars pressed while the paper shows: the view's buttons (zoom, fit)
	 * act on the paper, the pen and the lasso are the paper's; the others act as on the board,
	 * and what they add lands where the paper's view is (see nodeAdded).
	 */
	private onBarPress = (e: PointerEvent | MouseEvent) => {
		if (this.destroyed || this.otherView()) return;
		const target = e.target as HTMLElement | null;
		const real = this.realBars();
		if (!target || !real || target.closest(".opc-paper-item, .opc-paper-group")) return;
		const control = target.closest<HTMLElement>(".canvas-control-item");
		if (control && real.side.contains(control)) {
			// The board's own zoom buttons: zoom in, actual size, fit, zoom out. Told by their icons:
			// taken by place (the first group), the settings button zoomed in instead (10 Dec).
			const icons = Array.from(control.querySelector("svg")?.classList ?? []);
			const ZOOM_ICONS = ["lucide-plus", "lucide-rotate-ccw", "lucide-maximize", "lucide-minus"];
			const group = control.parentElement;
			if (group && !group.className.includes("opc-") && !control.className.includes("opc-")) {
				const i = ZOOM_ICONS.findIndex((c) => icons.includes(c));
				if (i < 0) return;
				e.preventDefault();
				e.stopImmediatePropagation();
				if (e.type !== "click") return;
				const step = this.step();
				if (i === 0) this.zoomBy(fasterFactor(step, navSpeed.z));
				else if (i === 1) this.actualSize();
				else if (i === 2) this.fitAll();
				else this.zoomBy(fasterFactor(1 / step, navSpeed.z));
			}
			return;
		}
		const button = target.closest<HTMLElement>(".canvas-card-menu-button");
		if (!button || !real.bottom.contains(button)) return;
		if (button.hasClass("opc-card-drawing") || button.hasClass("opc-card-lasso")) {
			e.preventDefault();
			e.stopImmediatePropagation();
			if (e.type !== "click") return;
			if (button.hasClass("opc-card-drawing")) this.toggleInk();
			else this.toggleLasso();
			this.renderBar();
			return;
		}
		// What it selected on the board (Select all, Select connected…) is the paper's selection too.
		if (e.type === "click") {
			const before = new Set(this.canvas.selection);
			this.el.win.setTimeout(() => this.adoptBoardSelection(before), 0);
		}
		// Any other: the board's view is put where the paper's is first, so what it adds lands there.
		if (e.type === "pointerdown") {
			this.syncBoardView();
			// What it acts on (group the selection, templates, copy…): the paper's selection.
			this.syncBoardSelection([...this.sel, ...this.selInk].map((id) => this.canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n));
			this.barArm = { t: performance.now(), up: null, x: (e as PointerEvent).clientX, y: (e as PointerEvent).clientY };
		}
	};

	private onPaperPress = (e: PointerEvent) => {
		if (!this.barArm || (e.target as HTMLElement).closest(".opc-paper-bar, .opc-ink-toolbar, .opc-drawing-toolbar")) return;
		this.barArm = null;
	};

	/** What a press on a bar button added: when it was dragged onto the paper, where it was let go. */
	private barArm: { t: number; up: { x: number; y: number } | null; x: number; y: number } | null = null;

	private onBarUp = (e: PointerEvent) => {
		const arm = this.barArm;
		if (!arm || arm.up) return;
		if (Math.hypot(e.clientX - arm.x, e.clientY - arm.y) > 12 && this.el.contains(this.el.doc.elementFromPoint(e.clientX, e.clientY))) arm.up = { x: e.clientX, y: e.clientY };
	};

	/**
	 * Opened from the grid or the column view, zoomed into one of its cards (enterFrom): the paper
	 * sits over that view with its own bars, and gives it back with its back button or once zoomed
	 * out past where it came in.
	 */
	private over: { id: string; width: number; prev: PaperCamera; done: () => void } | null = null;
	private overLeaving = false;

	/** Over the grid or the column view, on card `node` where it shows there (`rect`, on screen). */
	enterFrom(node: CanvasNodeLike, rect: { left: number; top: number; width: number; height: number }, done: () => void): void {
		if (this.over) this.leaveOver(false);
		// The grid or the column view may show a page other than the board's: the paper turns to the card's own page
		// (12 Dec: zooming into a card from the grid showed an empty grey sheet, the card being on another page).
		const pages = pagesHost.api;
		const page = pages?.pageOf(node) ?? "";
		if (pages && page !== pages.current(this.canvas)) {
			pages.show(this.canvas, page);
			this.pageShown();
		}
		const prev = this.camera();
		this.over = { id: node.id, width: rect.width, prev, done };
		this.overLeaving = false;
		this.canvas.wrapperEl.addClass("opc-paper-over");
		const r = this.el.getBoundingClientRect();
		const z = rect.width / Math.max(1, node.width);
		const sx = rect.left + rect.width / 2 - (r.left + r.width / 2);
		const sy = rect.top + rect.height / 2 - (r.top + r.height / 2);
		// No glide (turning the page starts one to its first sheet) takes the view away from the card.
		this.stopFly();
		this.setCamera({ cx: node.x + node.width / 2 - sx / z, cy: node.y + node.height / 2 - sy / z, z });
		// Drawn even when the board hides it (a branch folded on the board, a hidden layer): the view showed it.
		this.boardChanged();
		this.renderBar();
		this.request();
	}

	/** Over the grid or the column view now (see enterFrom). */
	isOver(): boolean {
		return !!this.over;
	}

	/** The pinch that opened the paper over the view, followed here (see ZoomInto.follow). */
	private handoff: { d: number; mx: number; my: number } | null = null;

	followPinch(a: { x: number; y: number } | null, b: { x: number; y: number } | null): void {
		if (!a || !b || !this.over) {
			if (this.handoff) logTrace("paper: pinch from the view ended", `zoom ${this.zoomText(this.cam.z)}`);
			this.handoff = null;
			return;
		}
		const d = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
		const mx = (a.x + b.x) / 2;
		const my = (a.y + b.y) / 2;
		const h = this.handoff;
		this.handoff = { d, mx, my };
		if (!h) {
			logTrace("paper: pinch goes on from the view", `zoom ${this.zoomText(this.cam.z)}`);
			return;
		}
		this.stopFly();
		this.panBy(mx - h.mx, my - h.my);
		this.zoomAt(pinchStep(d, h.d), mx, my);
	}

	/** Back to the view the paper was opened from (at the paper's own place from before). */
	leaveOver(notify = true): void {
		const o = this.over;
		if (!o) return;
		this.over = null;
		this.handoff = null;
		this.canvas.wrapperEl.removeClass("opc-paper-over");
		if (this.inking) inkHost.api?.stop(this.canvas);
		this.boardChanged();
		this.setCamera(o.prev);
		this.renderBar();
		if (notify) o.done();
	}

	/** Zoomed out past where it came in from the grid or the column view: back to it. */
	private checkOver(): void {
		const o = this.over;
		if (!o || this.overLeaving) return;
		const node = this.canvas.nodes.get(o.id);
		const width = node ? node.width * this.cam.z * scaleBetween("", this.cam.f ?? "") : 0;
		if (width >= o.width * 0.8) return;
		this.overLeaving = true;
		window.setTimeout(() => {
			this.overLeaving = false;
			if (this.over === o) this.leaveOver();
		}, 0);
	}

	/** Another view (grid, columns, the map, a presentation) open over the paper: its bars are its own. */
	private otherView(): boolean {
		if (this.over) return false;
		const w = this.canvas.wrapperEl;
		return ["opc-in-toc", "opc-imap-open", "opc-walking", "opc-presenting", "opc-frames-presenting"].some((c) => w.hasClass(c));
	}

	/** The board's own view where the paper's is (its middle; its zoom within the board's range). */
	private syncBoardView(): void {
		const v = this.canvas as unknown as { x: number; y: number; zoom: number; tx: number; ty: number; tZoom: number };
		const p = this.cam.f ? convert(this.cam.f, this.cam.cx, this.cam.cy, "") : { x: this.cam.cx, y: this.cam.cy };
		if (![p.x, p.y].every(Number.isFinite)) return;
		const zoom = Math.min(Math.log2(CORE_MAX), Math.max(Math.log2(CORE_MIN), this.zoomLog10() * Math.log2(10)));
		v.tx = v.x = p.x;
		v.ty = v.y = p.y;
		v.tZoom = v.zoom = zoom;
		this.canvas.zoomCenter = null;
		this.canvas.markViewportChanged();
	}

	/**
	 * A card the board added from one of its bar's buttons: sized for the paper's zoom (as a card
	 * made here), where it was dropped (or in the middle of the view) and, deep, exactly there.
	 * A new empty text card is typed in on the paper (the board's own editor is under the paper).
	 */
	nodeAdded(n: CanvasNodeLike): void {
		const arm = this.barArm;
		if (!arm || performance.now() - arm.t > 120000 || this.destroyed) return;
		// Everything one button adds in one go (a template, a paste) is placed together.
		this.addedBatch.push(n);
		if (this.addedBatch.length > 1) return;
		queueMicrotask(() => {
			// Drawings and cards placed deep are made by the paper itself, where they belong.
			const batch = this.addedBatch.filter((x) => this.canvas.nodes.get(x.id) === x && !this.ctx.data.node(x).get().cardFrame && this.ctx.data.node(x).get().kind !== "ink");
			this.addedBatch = [];
			if (this.barArm === arm) this.barArm = null;
			if (!batch.length || this.destroyed) return;
			// A group made around the selection stays around it.
			if (batch.length === 1 && nodeType(batch[0]!) === "group" && this.sel.size) return;
			this.placeAdded(batch, arm);
		});
	}

	private addedBatch: CanvasNodeLike[] = [];

	/** Cards a board button just added: at the size of the writing in the paper's view, where the finger let go or in its middle. */
	private placeAdded(batch: CanvasNodeLike[], arm: { up: { x: number; y: number } | null }): void {
		// A card a button hung on another card (a child, a sibling): that card's size and look, beside
		// it where the board put it, not the size of the view's zoom (it came out 10 times bigger, 10 Dec).
		const mother = batch.length === 1 && nodeType(batch[0]!) === "text" ? this.linkedCard(batch[0]!) : null;
		if (mother) return this.placeBeside(batch[0]!, mother);
		const k = inkBucket(InfinitePaper.zoomIn(this.cam, ""));
		const minX = Math.min(...batch.map((n) => n.x));
		const minY = Math.min(...batch.map((n) => n.y));
		const cx = (minX + Math.max(...batch.map((n) => n.x + n.width))) / 2;
		const cy = (minY + Math.max(...batch.map((n) => n.y + n.height))) / 2;
		const r = this.el.getBoundingClientRect();
		const at = arm.up ?? { x: r.left + r.width / 2, y: r.top + r.height / 2 };
		const b = this.toBoard(at.x, at.y);
		const local = this.toLocal(at.x, at.y);
		const f = this.cam.f ?? "";
		const per = f ? scaleBetween("", f) : 1;
		mutate(this.ctx, this.canvas, () => {
			for (const node of batch) {
				const w = node.width * k;
				const h = node.height * k;
				const dx = (node.x - cx) * k;
				const dy = (node.y - cy) * k;
				if (k !== 1 && nodeType(node) !== "group") this.ctx.data.node(node).set({ cardScale: (this.ctx.data.node(node).get().cardScale ?? 1) * k });
				node.moveAndResize({ x: b.x + dx, y: b.y + dy, width: w, height: h });
				// Deep in the paper: exactly there, in the view's frame.
				if (f) this.storeCard(node, f, { x: local.x + dx * per, y: local.y + dy * per, w: w * per, h: h * per });
			}
		});
		this.sel = new Set(batch.filter((x) => nodeType(x) !== "group" || batch.length === 1).map((x) => x.id));
		this.boardChanged();
		const one = batch.length === 1 ? batch[0]! : null;
		if (one && nodeType(one) === "text" && !(one.text ?? "").trim() && this.ctx.data.node(one).get().kind !== "ink")
			this.el.win.setTimeout(() => {
				if (this.destroyed || !this.canvas.nodes.has(one.id)) return;
				this.canvas.deselectAll();
				this.draw();
				this.startEdit(one.id, true);
			}, 60);
	}

	/** Groups keep their borders while their cards are dragged (rigid), or grow with them (fluid). */
	private rigid(): boolean {
		return !!(this.ctx.settings as { groupRigid?: boolean }).groupRigid;
	}

	/** Rigid groups: the dragged cards' places before the drag (the boxes are drawn around those). */
	private held: Map<string, { x: number; y: number; w: number; h: number; s: number }> | null = null;

	/** Rigid groups: the outlines are drawn around where `ids` stood when the drag began. */
	private holdGroups(ids: string[]): void {
		if (this.modelDirty) this.build();
		this.localize();
		const held = new Map<string, { x: number; y: number; w: number; h: number; s: number }>();
		for (const c of this.allCards) {
			if (!ids.includes(c.id)) continue;
			const own = this.ownSize.get(c.id);
			held.set(c.id, { x: c.x, y: c.y, w: c.w, h: c.h, s: own && own.w > 0 ? c.w / own.w : 1 });
		}
		this.held = held;
		this.modelDirty = true;
	}

	/** Rigid groups, at the drop: each dragged card whose middle is now outside the group (or sub-group) it was in, with that group. */
	private leavingGroups(dragged: PaperCard[]): { id: string; parent: string }[] {
		const out: { id: string; parent: string }[] = [];
		const f = this.cam.f ?? "";
		for (const d of dragged) {
			const id = d.id;
			if (!this.held?.has(id)) continue;
			// Where it was let go, in the view's frame (as the boxes are).
			const b = (d.f ?? "") === f ? { x: d.x, y: d.y, width: d.w, height: d.h } : boxIn(d.f ?? "", { x: d.x, y: d.y, width: d.w, height: d.h }, f);
			const c = { x: b.x, y: b.y, w: b.width, h: b.height };
			// The innermost group it is drawn in (boxes as held: the group's borders before the drag).
			const own = this.boxes.filter((b) => b.kind !== "frame" && b.cards.includes(id)).sort((a, b) => a.w * a.h - b.w * b.h)[0];
			if (!own) continue;
			const mx = c.x + c.w / 2;
			const my = c.y + c.h / 2;
			if (mx < own.x || my < own.y || mx > own.x + own.w || my > own.y + own.h) out.push({ id, parent: own.parent });
		}
		return out;
	}

	/** Rigid groups: cards let go outside their group leave it (they stay in its frame, where they were let go). */
	private leaveGroups(cards: { id: string; parent: string }[], arrange = true): void {
		mutate(this.ctx, this.canvas, () => {
			for (const { id, parent } of cards) {
				const level = this.storedLevel(parent);
				const frame = frameOf(level, id);
				this.saveLevel(parent, intoFrame(without(level, [id]), [id], frame, `o-${id}`));
			}
		});
		this.boardChanged();
		if (arrange) this.arrangeAgain(cards.map((c) => c.id));
	}

	/**
	 * After cards of a map changed (a child added, cards dropped, taken out of a group, deleted):
	 * a map that was arranged with Auto layout arranges itself again, the same way (11 Dec: always,
	 * whatever changed, groups and frames too). Maps never arranged keep their places.
	 */
	private arrangeAgain(ids: readonly string[]): void {
		const api = autoLayoutHost.api;
		if (!api || this.locked) return;
		const done = new Set<string>();
		for (const id of ids) {
			if (!this.canvas.nodes.has(id) || done.has(id)) continue;
			done.add(id);
			api.relayout(this.canvas, id);
		}
	}

	/** The card a new card is connected to (its mother, or the card it was made beside). */
	private linkedCard(n: CanvasNodeLike): CanvasNodeLike | null {
		let from: CanvasNodeLike | null = null;
		for (const e of this.canvas.edges.values()) {
			if (e.to.node === n && e.from.node !== n) return e.from.node;
			if (e.from.node === n && e.to.node !== n) from ??= e.to.node;
		}
		return from;
	}

	/**
	 * A card added by the board beside `mother`: at the mother's scale (size, text, border) and with
	 * her look, its side toward her kept where the board put it; deep, in the mother's frame.
	 */
	private placeBeside(node: CanvasNodeLike, mother: CanvasNodeLike): void {
		const mk = this.ctx.data.node(mother).get().cardScale ?? 1;
		const nk = this.ctx.data.node(node).get().cardScale ?? 1;
		const k = mk / nk;
		const w = node.width * k;
		const h = node.height * k;
		// The side facing the mother stays put; the card shrinks (or grows) away from her.
		const ax = node.x >= mother.x + mother.width ? node.x : node.x + node.width <= mother.x ? node.x + node.width : node.x + node.width / 2;
		const ay = node.y >= mother.y + mother.height ? node.y : node.y + node.height <= mother.y ? node.y + node.height : node.y + node.height / 2;
		// Across: as far from the mother's middle as the board put it, at the new scale.
		const mcx = mother.x + mother.width / 2;
		const mcy = mother.y + mother.height / 2;
		// Along: the gap to the mother at the new scale too.
		const right = mother.x + mother.width;
		const bottom = mother.y + mother.height;
		const x = ax === node.x ? right + (node.x - right) * k : ax === node.x + node.width ? mother.x - (mother.x - ax) * k - w : mcx + (node.x + node.width / 2 - mcx) * k - w / 2;
		const y = ay === node.y ? bottom + (node.y - bottom) * k : ay === node.y + node.height ? mother.y - (mother.y - ay) * k - h : mcy + (node.y + node.height / 2 - mcy) * k - h / 2;
		const round = (v: number) => (mk >= 1 ? Math.round(v) : v);
		mutate(this.ctx, this.canvas, () => {
			if (Math.abs(k - 1) > 1e-9) node.moveAndResize({ x: round(x), y: round(y), width: w, height: h });
			this.ctx.data.node(node).set({ cardScale: Math.abs(mk - 1) < 1e-9 ? undefined : mk });
			copyCardStyle(this.ctx, mother, node, true, true);
			// The mother placed deep: the new card goes in her frame, beside her as on the board.
			const f = this.ctx.data.node(mother).get().cardFrame;
			if (f) {
				const src = this.placeIn(mother, f);
				const per = scaleBetween("", f);
				this.storeCard(node, f, { x: src.x + (node.x - mother.x) * per, y: src.y + (node.y - mother.y) * per, w: node.width * per, h: node.height * per });
			} else this.clearOfOthers(node, 24 * mk);
		});
		this.sel = new Set([node.id]);
		this.boardChanged();
		if (!(node.text ?? "").trim())
			this.el.win.setTimeout(() => {
				if (this.destroyed || !this.canvas.nodes.has(node.id)) return;
				this.canvas.deselectAll();
				this.draw();
				this.startEdit(node.id, true);
			}, 60);
	}

	// ---------- the board's full card menu ----------

	/** The board's own menu for these cards (every item of the board and of all modules), at a point. */
	private boardMenu(ids: readonly string[], clientX: number, clientY: number): void {
		const nodes = ids.map((id) => this.canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n);
		if (!nodes.length) return;
		this.syncBoardSelection(nodes);
		try {
			openSelectionMenu(this.canvas, clientX, clientY);
		} catch (e) {
			logError("infinite-paper: card menu", e);
		}
	}

	/** The paper's own items in the board's card menu (`ids` null: the selection's menu). */
	menuItems(menu: Menu, ids: string[] | null): void {
		if (this.destroyed || this.otherView()) return;
		const list = ids ?? [...this.sel];
		const t = this.ctx.t;
		const one = list.length === 1 ? list[0]! : null;
		if (one && this.innerPageOf(one) !== null) menu.addItem((i) => i.setSection("action").setTitle(t("infinitePaper.inner.enter")).setIcon("log-in").onClick(() => this.enterPaperCard(one)));
		else if (one && this.canvas.nodes.get(one) && nodeType(this.canvas.nodes.get(one)!) !== "group" && this.inside?.id !== one) menu.addItem((i) => i.setSection("action").setTitle(t("infinitePaper.card.goInto")).setIcon("log-in").onClick(() => this.goInto(one)));
		if (this.inside) menu.addItem((i) => i.setSection("action").setTitle(t("infinitePaper.card.leave")).setIcon("log-out").onClick(() => this.leaveInside()));
		if (one && this.levels.some((l) => l.parent === one)) menu.addItem((i) => i.setSection("action").setTitle(t("infinitePaper.frame.arrange")).setIcon("layout-grid").onClick(() => this.arrangeFrames(one)));
		const oneNode = one ? this.canvas.nodes.get(one) : undefined;
		if (oneNode && !this.locked && pagesHost.api && nodeType(oneNode) !== "group" && !pagesHost.api.isLink(this.canvas, one!))
			menu.addItem((i) => i.setSection("action").setTitle(t("infinitePaper.card.linkPage")).setIcon("file-plus-2").onClick(() => this.linkCardToPage(one!)));
		if (!this.locked && list.length)
			menu.addItem((i) => {
				i.setSection("action").setTitle(t("infinitePaper.lasso.scaleBy")).setIcon("scaling");
				const sub = (i as unknown as { setSubmenu?: () => Menu }).setSubmenu?.();
				if (sub) for (const pct of [25, 50, 75, 150, 200]) sub.addItem((s2) => s2.setTitle(`${pct} %`).onClick(() => this.scaleSelectionBy(pct / 100)));
				else i.onClick(() => this.scaleSelectionBy(0.5));
			});
	}

	/** The board would edit a card while the paper shows it: typed in on the paper instead. */
	editInstead(node: CanvasNodeLike): boolean {
		if (this.destroyed || this.otherView() || nodeType(node) !== "text") return false;
		const id = node.id;
		this.el.win.setTimeout(() => {
			if (this.destroyed || !this.canvas.nodes.has(id)) return;
			this.sel = new Set([id]);
			this.draw();
			this.startEdit(id, !(node.text ?? "").trim());
		}, 0);
		return true;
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
				readonly: this.locked,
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
		// Up to 9,999 % as a plain percentage: longer numbers widened the side bar (10 Dec).
		if (log < 2) {
			const b = 10 ** log;
			return b >= 0.01 ? `${Math.round(b * 100).toLocaleString()}%` : `1:${Math.round(1 / b).toLocaleString()}`;
		}
		// Past 9,999 %: a power of ten (of the percentage).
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
			if (this.locked || !paperHost.api?.addSheet(this.canvas, true)) return;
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
		// Another page: out of a card gone into on this one.
		this.inside = null;
		this.pageCams.set(this.page, this.camera());
		this.page = page;
		this.sheetIdx = 0;
		// Back from a card's own paper: the pictures of such cards show what was written there.
		for (const n of this.canvas.nodes.values()) if (this.ctx.data.node(n).get().paperCard) this.cardLayer.invalidate(n.id);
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
	private newLinkedPageAt(at: { x: number; y: number }, name?: string, made?: (sign: string) => void, after?: (root: CanvasNodeLike, page: string) => CanvasNodeLike | null): void {
		const pages = pagesHost.api;
		if (!pages || this.locked) return void new Notice(this.ctx.t("infinitePaper.noPages"));
		const then = made;
		const make = (title: string) => {
			// The sign is as big on the paper as it looks now (28 px at this zoom).
			const made = pages.newLinkedPage(this.canvas, at, title, 1 / InfinitePaper.zoomIn(this.cam, ""));
			if (!made) return;
			const sign = this.ctx.data.root(this.canvas).get().pages?.find((p) => p.id === made.page)?.anchor;
			if (sign && then) then(sign);
			// Where it was asked from, the link card sits at the size of the writing there.
			pages.show(this.canvas, made.page);
			this.pageShown();
			// What goes on the new page first (a connector going on): typed in at once.
			const next = after?.(made.root, made.page) ?? null;
			if (next) {
				this.boardChanged();
				if (this.sheets[0]) this.goSheet(0);
				this.sel = new Set([next.id]);
				if (!(next.text ?? "").trim()) this.el.win.setTimeout(() => !this.destroyed && this.canvas.nodes.get(next.id) === next && this.startEdit(next.id, true), 60);
				return;
			}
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

	/**
	 * A connector that went past a sheet's edge, on its new page: a copy of the card it came from
	 * (text and look) by the edge it comes in from, the link back to the first page just above it,
	 * and a new card the connector goes on to (returned, to be typed in). One undo step.
	 */
	private continueOnPage(sourceId: string, side: PaperEdge["fromSide"], root: CanvasNodeLike, page: string, kidToo = true, along?: number): CanvasNodeLike | null {
		if (kidToo && along !== undefined) return this.continueThroughEdge(sourceId, side, root, page, along);
		const src = this.canvas.nodes.get(sourceId);
		if (!src) return null;
		const opposite = { top: "bottom", bottom: "top", left: "right", right: "left" } as const;
		const enter = opposite[side];
		const k = this.ctx.data.node(src).get().cardScale ?? 1;
		const sheet = paperHost.api?.sheets(this.canvas)[0] ?? { x: root.x, y: root.y + root.height + 16 * k, width: Math.max(800 * k, src.width * 3), height: Math.max(1000 * k, src.height * 6) };
		const m = 40 * k;
		const w = src.width;
		const h = src.height;
		const top = sheet.y + m + root.height + 8 * k;
		const pos =
			enter === "left" ? { x: sheet.x + m, y: top } : enter === "right" ? { x: sheet.x + sheet.width - m - w, y: top } : enter === "top" ? { x: sheet.x + m, y: top } : { x: sheet.x + m, y: sheet.y + sheet.height - m - h };
		const cw = 260 * k;
		const ch = 60 * k;
		const gap = 80 * k;
		const kid = side === "right" ? { x: pos.x + w + gap, y: pos.y + (h - ch) / 2 } : side === "left" ? { x: pos.x - gap - cw, y: pos.y + (h - ch) / 2 } : side === "bottom" ? { x: pos.x, y: pos.y + h + gap } : { x: pos.x, y: pos.y - gap - ch };
		const ghostId = randomId();
		const kidId = randomId();
		const data = src.getData() as unknown as Record<string, unknown>;
		const look = { ...((data["x-opc"] as Record<string, unknown> | undefined) ?? {}) };
		for (const key of ["cardFrame", "cardPos", "cardAt", "collapsed", "anchor", "page", "linkSign", "paperCard", "ghostOf", "locked", "layer"]) delete look[key];
		const round = (v: number) => (k >= 1 ? Math.round(v) : v);
		let made: CanvasNodeLike | null = null;
		const pages = pagesHost.api;
		mutate(this.ctx, this.canvas, () => {
			const run = () =>
				this.canvas.importData(
					{
						nodes: [
							{ ...data, ...(src.color ? { color: src.color } : {}), id: ghostId, x: round(pos.x), y: round(pos.y), width: w, height: h, "x-opc": { ...look, v: 1, ghostOf: sourceId, page } },
							...(kidToo ? [{ id: kidId, type: "text", text: "", x: round(kid.x), y: round(kid.y), width: cw, height: ch, ...(src.color ? { color: src.color } : {}), "x-opc": { v: 1, page, ...(k !== 1 ? { cardScale: k } : {}) } }] : []),
						] as never,
						edges: kidToo ? [{ id: randomId(), fromNode: ghostId, fromSide: side, toNode: kidId, toSide: enter } as never] : [],
					},
					false,
				);
			if (pages) pages.keepingPages(run);
			else run();
			// The link back to the first page sits just above the copy.
			root.moveTo({ x: round(pos.x), y: round(pos.y - root.height - 8 * k) });
			const ghost = this.canvas.nodes.get(ghostId);
			made = (kidToo ? this.canvas.nodes.get(kidId) : ghost) ?? null;
			if (kidToo && ghost && made) copyCardStyle(this.ctx, ghost, made, true, true);
		});
		return made;
	}

	/**
	 * A connector that went out through a sheet's edge, on its new page: the link back ON the edge it
	 * comes in from (as far along it as it went out), the connector going on from it to a new card
	 * (returned, to be typed in), and a copy of the card it came from (text and look) beside the
	 * link, out of the connector's way. One undo step.
	 */
	private continueThroughEdge(sourceId: string, side: PaperEdge["fromSide"], root: CanvasNodeLike, page: string, along: number): CanvasNodeLike | null {
		const src = this.canvas.nodes.get(sourceId);
		if (!src) return null;
		// The new page starts in the corner chosen in the settings (top left), or facing the edge it came through.
		const entry = this.entryOf(OPPOSITE[side], along);
		const enter = entry.enter;
		along = entry.along;
		side = OPPOSITE[enter];
		const k = this.ctx.data.node(src).get().cardScale ?? 1;
		const sheet = paperHost.api?.sheets(this.canvas)[0] ?? { x: root.x, y: root.y, width: Math.max(800 * k, src.width * 3), height: Math.max(1000 * k, src.height * 6) };
		const c = edgePoint(sheet, enter, along);
		const round = (v: number) => (k >= 1 ? Math.round(v) : v);
		const m = 40 * k;
		const gap = Math.max(root.height * 3, 80 * k);
		const cw = 260 * k;
		const ch = 60 * k;
		const w = src.width;
		const h = src.height;
		const clampY = (y: number, size: number) => Math.min(sheet.y + sheet.height - m - size, Math.max(sheet.y + m, y));
		const clampX = (x: number, size: number) => Math.min(sheet.x + sheet.width - m - size, Math.max(sheet.x + m, x));
		// The new card on the connector's line, past the link.
		const kid =
			enter === "left" ? { x: sheet.x + gap, y: clampY(c.y - ch / 2, ch) } : enter === "right" ? { x: sheet.x + sheet.width - gap - cw, y: clampY(c.y - ch / 2, ch) } : enter === "top" ? { x: clampX(c.x - cw / 2, cw), y: sheet.y + gap } : { x: clampX(c.x - cw / 2, cw), y: sheet.y + sheet.height - gap - ch };
		// The copy of the card it came from: by the edge, beside the link (above it, or to its right).
		const across = enter === "left" || enter === "right";
		const ghost = across
			? { x: enter === "left" ? sheet.x + m : sheet.x + sheet.width - m - w, y: c.y - root.height / 2 - 12 * k - h < sheet.y + m ? c.y + root.height / 2 + 12 * k : c.y - root.height / 2 - 12 * k - h }
			: { x: c.x + root.width + 12 * k + w > sheet.x + sheet.width - m ? c.x - 12 * k - w - root.height * 0.32 : c.x + root.width + 12 * k, y: enter === "top" ? sheet.y + m : sheet.y + sheet.height - m - h };
		const ghostId = randomId();
		const kidId = randomId();
		const data = src.getData() as unknown as Record<string, unknown>;
		const look = { ...((data["x-opc"] as Record<string, unknown> | undefined) ?? {}) };
		for (const key of ["cardFrame", "cardPos", "cardAt", "collapsed", "anchor", "page", "linkSign", "paperCard", "ghostOf", "locked", "layer"]) delete look[key];
		let made: CanvasNodeLike | null = null;
		const pages = pagesHost.api;
		mutate(this.ctx, this.canvas, () => {
			const run = () =>
				this.canvas.importData(
					{
						nodes: [
							{ ...data, ...(src.color ? { color: src.color } : {}), id: ghostId, x: round(ghost.x), y: round(ghost.y), width: w, height: h, "x-opc": { ...look, v: 1, ghostOf: sourceId, page } },
							{ id: kidId, type: "text", text: "", x: round(kid.x), y: round(kid.y), width: cw, height: ch, ...(src.color ? { color: src.color } : {}), "x-opc": { v: 1, page, ...(k !== 1 ? { cardScale: k } : {}) } },
						] as never,
						edges: [{ id: randomId(), fromNode: root.id, fromSide: side, toNode: kidId, toSide: enter } as never],
					},
					false,
				);
			if (pages) pages.keepingPages(run);
			else run();
			root.moveTo({ x: round(c.x - root.height * 0.32), y: round(c.y - root.height / 2) });
			this.markOnEdge(root.id, enter, along, 0);
			const g = this.canvas.nodes.get(ghostId);
			made = this.canvas.nodes.get(kidId) ?? null;
			if (g && made) copyCardStyle(this.ctx, g, made, true, true);
		});
		return made;
	}

	/**
	 * A card linked to a new page: a link sign just beside it leads there, and the new page starts with
	 * a copy of the card (text and look, editable) with the link back above it.
	 */
	linkCardToPage(id: string): void {
		const n = this.canvas.nodes.get(id);
		if (!n || this.locked) return;
		const p = InfinitePaper.cardPlace(n, this.ctx.data.node(n).get());
		const k = this.ctx.data.node(n).get().cardScale ?? 1;
		const local = { x: p.x + p.w + 30 * k * (p.f ? scaleBetween("", p.f) : 1), y: p.y + p.h / 2 };
		const at = p.f ? convert(p.f, local.x, local.y, "") : local;
		const name = firstLine(n.text ?? "") || n.file?.basename || undefined;
		this.newLinkedPageAt(at, name, undefined, (root, page) => this.continueOnPage(id, "right", root, page, false));
	}

	/** A connector being moved to another end: taken away (inside the caller's undo step); its look (color, label, style) goes to the new one. */
	private takeEdge(id: string | undefined): Record<string, unknown> {
		const e = id ? this.canvas.edges.get(id) : undefined;
		if (!e) return {};
		const d = e.getData() as unknown as Record<string, unknown>;
		this.canvas.removeEdge(e);
		const look: Record<string, unknown> = {};
		for (const k of ["color", "label", "fromEnd", "toEnd", "x-opc"]) if (d[k] !== undefined) look[k] = d[k];
		const opc = look["x-opc"] as Record<string, unknown> | undefined;
		// Hand-placed bends belonged to the old route.
		if (opc && "waypoints" in opc) {
			const { waypoints: _w, ...rest } = opc;
			look["x-opc"] = rest;
		}
		this.selEdge = null;
		return look;
	}

	/** Puts a card listing every page and subpage (kept up to date) where the finger is. */
	private indexCardAt(clientX: number, clientY: number): void {
		const card = pagesHost.api?.insertIndexCard(this.canvas, this.toBoard(clientX, clientY));
		if (card) this.boardChanged();
	}

	/** A finger held still: the paper's menu at that point. */
	/** When the last long press opened its menu: the system's own long press (contextmenu) coming after ours opens no second one. */
	private longAt = 0;

	private longPress(clientX: number, clientY: number): void {
		const t = this.ctx.t;
		// One menu per press: iPadOS can send its long press after the finger is up (11 Dec: a menu over the menu).
		const now = Date.now();
		if (now - this.longAt < 1200) return;
		this.longAt = now;
		// On a card (or the selection): the board's own menu, every item, as on the board.
		const held = this.anyCardAt(clientX, clientY);
		if (held && !this.linkAt(clientX, clientY)) {
			if (!this.sel.has(held)) this.select([held]);
			const ids = [...this.sel, ...this.selInk];
			return this.boardMenu(ids.length ? ids : [held], clientX, clientY);
		}
		const menu = new Menu();
		const link = this.linkAt(clientX, clientY);
		if (link) menu.addItem((i) => i.setTitle(t("infinitePaper.longPress.follow")).setIcon("arrow-right-from-line").onClick(() => this.follow(link)));
		if (!this.locked) {
			const card = this.cardAt(clientX, clientY);
			if (card && this.innerPageOf(card) !== null) menu.addItem((i) => i.setTitle(t("infinitePaper.inner.enter")).setIcon("log-in").onClick(() => this.enterPaperCard(card)));
			else if (card) menu.addItem((i) => i.setTitle(t("infinitePaper.card.edit")).setIcon("pencil").onClick(() => this.editCard(card)));
			menu.addItem((i) => i.setTitle(t("infinitePaper.card.new")).setIcon("square-plus").onClick(() => this.newCardAt(clientX, clientY)));
		}
		if (pagesHost.api && !this.locked) {
			menu.addItem((i) => i.setTitle(t("infinitePaper.longPress.link")).setIcon("file-plus-2").onClick(() => this.newLinkedPage(clientX, clientY)));
			menu.addItem((i) => i.setTitle(t("infinitePaper.longPress.index")).setIcon("list-tree").onClick(() => this.indexCardAt(clientX, clientY)));
			menu.addItem((i) => i.setTitle(t("infinitePaper.inner.new")).setIcon("infinity").onClick(() => this.newPaperCardAt(clientX, clientY)));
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

	/**
	 * A connector let go past the edge of its card's sheet: "Continue on a new page?" A new linked
	 * page, its sign on the sheet by that edge and the connector going to it; or a new card where
	 * it was let go.
	 */
	private askConnectorEdge(from: { from: string; side: PaperEdge["fromSide"]; edge?: string }, clientX: number, clientY: number, onNo?: () => void): boolean {
		if (!(this.ctx.settings as { edgeAsk?: boolean }).edgeAsk || !pagesHost.api || !this.sheets.length) {
			logTrace("paper: connector edge: off", `ask ${!!(this.ctx.settings as { edgeAsk?: boolean }).edgeAsk}`, `pages ${!!pagesHost.api}`, `sheets ${this.sheets.length}`);
			return false;
		}
		const card = this.cards.find((c) => c.id === from.from);
		if (!card) return false;
		const mx = card.x + card.w / 2;
		const my = card.y + card.h / 2;
		// Its sheet: the one under its middle, else the one it overlaps most (a card standing over
		// the edge, or one in a group reaching past it).
		const overlap = (s: { x: number; y: number; width: number; height: number }) => Math.max(0, Math.min(card.x + card.w, s.x + s.width) - Math.max(card.x, s.x)) * Math.max(0, Math.min(card.y + card.h, s.y + s.height) - Math.max(card.y, s.y));
		const sheet = this.sheets.find((s) => mx >= s.x && my >= s.y && mx <= s.x + s.width && my <= s.y + s.height) ?? [...this.sheets].filter((s) => overlap(s) > 0).sort((a, b) => overlap(b) - overlap(a))[0];
		const p = this.toLocal(clientX, clientY);
		if (!sheet || (p.x >= sheet.x && p.y >= sheet.y && p.x <= sheet.x + sheet.width && p.y <= sheet.y + sheet.height)) {
			logTrace("paper: connector edge: not past", sheet ? "inside its sheet" : "card on no sheet", `card ${Math.round(card.x)},${Math.round(card.y)} ${Math.round(card.w)}x${Math.round(card.h)}`, `end ${Math.round(p.x)},${Math.round(p.y)}`, `sheets ${this.sheets.map((s) => `${Math.round(s.x)},${Math.round(s.y)} ${Math.round(s.width)}x${Math.round(s.height)}`).join(" ")}`);
			return false;
		}
		// The sign sits ON the edge the connector crossed: the connector goes out of the page through it.
		const side = crossedEdge(sheet, p);
		const cross = onEdge(sheet, side, p);
		const at = this.cam.f ? convert(this.cam.f, cross.at.x, cross.at.y, "") : cross.at;
		const t = this.ctx.t;
		this.edgeQuestion([
			{
				label: t("infinitePaper.edge.linked"),
				cta: true,
				run: () =>
					this.newLinkedPageAt(
						at,
						undefined,
						(sign) => {
							mutate(this.ctx, this.canvas, () => {
								this.canvas.importData({ nodes: [], edges: [{ ...this.takeEdge(from.edge), id: randomId(), fromNode: from.from, fromSide: from.side, toNode: sign, toSide: OPPOSITE[side] } as never] }, false);
								this.markOnEdge(sign, side, cross.along, this.sheets.indexOf(sheet));
							});
						},
						(root, page) => this.continueOnPage(from.from, side, root, page, true, cross.along),
					),
			},
			{ label: t("infinitePaper.edge.no"), run: () => (onNo ? onNo() : this.dropConnector(from, clientX, clientY, true)) },
		]);
		return true;
	}

	/** Remembers that a page link sits on a sheet's edge (auto layout puts it back there). */
	private markOnEdge(id: string, side: PaperEdge["fromSide"], along: number, sheet: number): void {
		const n = this.canvas.nodes.get(id);
		if (n) this.ctx.data.node(n).set({ edgeAt: `${side}:${along}:${Math.max(0, sheet)}` });
	}

	/** Where a new page's link back goes: the corner chosen in the settings (top left by default), or the edge it came through. */
	private entryOf(enter: PaperEdge["fromSide"], along: number): { enter: PaperEdge["fromSide"]; along: number } {
		const corner = (this.ctx.settings as { entryCorner?: string }).entryCorner ?? "top-left";
		if (corner === "edge") return { enter, along };
		return { enter: corner.startsWith("bottom") ? "bottom" : "top", along: corner.endsWith("right") ? 0.95 : 0.05 };
	}

	/** The sheets of a page (at least `count`): the page shown's as drawn, another's where its sheets were placed. */
	private sheetsOfPage(page: string, count: number): SheetBox[] {
		const pages = pagesHost.api;
		if (!pages || page === pages.current(this.canvas)) {
			if (this.sheets.length >= count || !paperHost.api?.sheetsOf) return this.sheets;
		}
		return paperHost.api?.sheetsOf?.(this.canvas, page, count) ?? [];
	}

	/** The nearest point on the edge of the nearest sheet to `q`, as an edge place ("side:along:sheet"). */
	private nearestEdge(sheets: readonly SheetBox[], q: { x: number; y: number }): string | null {
		let best: { d: number; at: string } | null = null;
		sheets.forEach((sh, i) => {
			const cx = Math.min(sh.x + sh.width, Math.max(sh.x, q.x));
			const cy = Math.min(sh.y + sh.height, Math.max(sh.y, q.y));
			for (const side of ["top", "right", "bottom", "left"] as const) {
				const across = side === "left" || side === "right";
				const p = side === "left" ? { x: sh.x, y: cy } : side === "right" ? { x: sh.x + sh.width, y: cy } : side === "top" ? { x: cx, y: sh.y } : { x: cx, y: sh.y + sh.height };
				const d = Math.hypot(p.x - q.x, p.y - q.y);
				const along = across ? (p.y - sh.y) / (sh.height || 1) : (p.x - sh.x) / (sh.width || 1);
				if (!best || d < best.d) best = { d, at: `${side}:${Math.min(1, Math.max(0, along))}:${i}` };
			}
		});
		return best ? (best as { at: string }).at : null;
	}

	/** Page links moved by hand (dragged, lassoed): they slide along the edge, to the point of it nearest where they were let go. */
	private reEdge(nodes: readonly CanvasNodeLike[]): void {
		const pages = pagesHost.api;
		for (const n of nodes) {
			const x = this.ctx.data.node(n).get();
			if (!x.linkSign || !x.edgeAt) continue;
			const at = this.nearestEdge(this.sheetsOfPage(pages?.pageOf(n) ?? "", Number(x.edgeAt.split(":")[2]) + 1 || 1), { x: n.x + n.height * 0.32, y: n.y + n.height / 2 });
			if (at) this.ctx.data.node(n).set({ edgeAt: at });
		}
	}

	/**
	 * Page links that belong on a sheet's edge stay on it, on every page: after auto layout, the
	 * lasso, a drag (they slide along the edge) and on opening. Those are the links a connector or
	 * cards went out through, and the links back at the start of those pages (links made from the
	 * paper's own button stay where they were put). Older ones without their place on the edge
	 * get it now: the nearest point of the edge, the start of a page the corner chosen in the settings.
	 */
	snapEdgeSigns(): void {
		const run = () => {
			if (this.destroyed || this.canvas.readonly) return;
			if (this.modelDirty) this.build();
			const pages = pagesHost.api;
			const links = pages?.links(this.canvas) ?? [];
			const wired = new Set<string>();
			for (const e of this.canvas.edges.values()) wired.add(e.from.node.id).add(e.to.node.id);
			const tied = (id: string) => {
				const n = this.canvas.nodes.get(id);
				return !!n && (!!this.ctx.data.node(n).get().edgeAt || wired.has(id));
			};
			const marks: { n: CanvasNodeLike; at: string }[] = [];
			const moves: { n: CanvasNodeLike; x: number; y: number }[] = [];
			for (const n of this.canvas.nodes.values()) {
				const x = this.ctx.data.node(n).get();
				if (!x.linkSign && !x.edgeAt) continue;
				const page = pages?.pageOf(n) ?? "";
				let at = x.edgeAt;
				if (!at) {
					const link = links.find((l) => l.root === n.id);
					if (link ? !tied(link.anchor) : !wired.has(n.id)) continue;
					const sheets = this.sheetsOfPage(page, 1);
					if (!sheets.length) continue;
					const corner = (this.ctx.settings as { entryCorner?: string }).entryCorner ?? "top-left";
					if (link && corner !== "edge") {
						const e = this.entryOf("left", 0);
						at = `${e.enter}:${e.along}:0`;
					} else at = this.nearestEdge(sheets, { x: n.x + n.height * 0.32, y: n.y + n.height / 2 }) ?? undefined;
					if (!at) continue;
					marks.push({ n, at });
				}
				const [side, along, idx] = at.split(":");
				const sheets = this.sheetsOfPage(page, (Number(idx) || 0) + 1);
				const sheet = sheets[Number(idx) || 0] ?? sheets[0];
				if (!sheet || !["top", "right", "bottom", "left"].includes(side!) || !Number.isFinite(Number(along))) continue;
				const c = edgePoint(sheet, side as PaperEdge["fromSide"], Number(along));
				const nx = c.x - n.height * 0.32;
				const ny = c.y - n.height / 2;
				if (Math.abs(n.x - nx) > 0.5 || Math.abs(n.y - ny) > 0.5) moves.push({ n, x: nx, y: ny });
			}
			if (!moves.length && !marks.length) return;
			mutate(this.ctx, this.canvas, () => {
				for (const m of marks) this.ctx.data.node(m.n).set({ edgeAt: m.at });
				for (const m of moves) m.n.moveTo({ x: Math.round(m.x), y: Math.round(m.y) });
			});
			this.boardChanged();
		};
		// After the layout's own moves have landed.
		this.el.win.setTimeout(run, 60);
		this.el.win.setTimeout(run, 500);
	}

	/** The question at a sheet's edge, with its answers (it goes away by itself after a while). */
	private edgeQuestion(answers: { label: string; run: () => void; cta?: boolean }[]): void {
		this.ask?.remove();
		const box = this.el.createDiv({ cls: "opc-paper-ask" });
		this.ask = box;
		box.addEventListener("pointerdown", (e) => e.stopPropagation());
		box.createSpan({ text: this.ctx.t("infinitePaper.edge.ask") });
		const close = () => {
			box.remove();
			if (this.ask === box) this.ask = null;
		};
		for (const a of answers) {
			const b = box.createEl("button", { text: a.label, cls: a.cta ? "mod-cta" : "" });
			b.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				close();
				a.run();
			});
		}
		this.el.win.setTimeout(() => {
			if (this.ask === box) close();
		}, 12000);
	}

	/**
	 * Cards let go past the edge of the sheet they were on (onto the desk, not onto another sheet):
	 * "Continue on a new page?" They then move to a new page; a connector between them and a card
	 * left behind goes out through the sheet's edge to the link there, and on the new page comes in
	 * from the edge, through the link back, to them.
	 */
	private askCardEdge(drag: PaperCard[], dx: number, dy: number): boolean {
		if (!(this.ctx.settings as { edgeAsk?: boolean }).edgeAsk || !pagesHost.api || !this.sheets.length || this.cam.f || this.locked) return false;
		const cards = drag.filter((c) => !c.group && !c.bare && this.canvas.nodes.has(c.id) && !pagesHost.api!.isLink(this.canvas, c.id));
		if (!cards.length || (!dx && !dy)) return false;
		// Where the cards stand now (moved already), and where they were.
		const nodes = cards.map((c) => this.canvas.nodes.get(c.id)!);
		const box = (mx: number, my: number) => {
			const x0 = Math.min(...nodes.map((n) => n.x)) + mx;
			const y0 = Math.min(...nodes.map((n) => n.y)) + my;
			const x1 = Math.max(...nodes.map((n) => n.x + n.width)) + mx;
			const y1 = Math.max(...nodes.map((n) => n.y + n.height)) + my;
			return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
		};
		const after = box(0, 0);
		const before = box(-dx, -dy);
		const on = (q: { x: number; y: number }) => this.sheets.find((s) => q.x >= s.x && q.y >= s.y && q.x <= s.x + s.width && q.y <= s.y + s.height);
		const sheet = on({ x: before.cx, y: before.cy });
		// Off its sheet onto the desk; another sheet of this page is only a move.
		if (!sheet || on({ x: after.cx, y: after.cy })) return false;
		const p = { x: after.cx, y: after.cy };
		const side = crossedEdge(sheet, p);
		const cross = onEdge(sheet, side, p);
		const ids = cards.map((c) => c.id);
		const t = this.ctx.t;
		logTrace("paper: cards past the edge", `${ids.length} card(s)`, `side ${side}`);
		this.edgeQuestion([
			{ label: t("infinitePaper.edge.linked"), cta: true, run: () => this.cardsToNewPage(ids, side, cross, this.sheets.indexOf(sheet)) },
			{ label: t("infinitePaper.edge.no"), run: () => undefined },
		]);
		return true;
	}

	/** Moves cards to a new page linked from the sheet's edge they went over (see askCardEdge). */
	private cardsToNewPage(ids: string[], side: PaperEdge["fromSide"], cross: { at: { x: number; y: number }; along: number }, sheetIdx: number): void {
		const nodes = ids.map((id) => this.canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n);
		if (!nodes.length) return;
		const moving = new Set(nodes.map((n) => n.id));
		// Drawings stuck to the cards go along.
		for (const n of this.canvas.nodes.values()) {
			const a = this.ctx.data.node(n).get().anchor;
			if (a && moving.has(a)) moving.add(n.id);
		}
		// Connectors between them and the cards left behind: they go through the links at the edges.
		const crossing = [...this.canvas.edges.values()]
			.filter((e) => moving.has(e.from.node.id) !== moving.has(e.to.node.id))
			.map((e) => ({ id: e.id, data: e.getData() as unknown as Record<string, unknown>, out: moving.has(e.from.node.id) }));
		const name = firstLine(nodes[0]!.text ?? "") || nodes[0]!.file?.basename || "";
		const look = (d: Record<string, unknown>) => {
			const out: Record<string, unknown> = {};
			for (const k of ["color", "label", "fromEnd", "toEnd"]) if (d[k] !== undefined) out[k] = d[k];
			const opc = d["x-opc"] as Record<string, unknown> | undefined;
			if (opc) {
				const { waypoints: _w, ...rest } = opc;
				if (Object.keys(rest).length) out["x-opc"] = rest;
			}
			return out;
		};
		const inward = OPPOSITE[side];
		this.newLinkedPageAt(
			cross.at,
			name,
			(sign) => {
				// On this page: from the card left behind to the link on the edge (or back from it).
				mutate(this.ctx, this.canvas, () => {
					const edges = crossing.map((c) =>
						c.out
							? { ...look(c.data), id: randomId(), fromNode: sign, fromSide: inward, toNode: c.data.toNode, toSide: c.data.toSide }
							: { ...look(c.data), id: randomId(), fromNode: c.data.fromNode, fromSide: c.data.fromSide, toNode: sign, toSide: inward },
					);
					if (edges.length) this.canvas.importData({ nodes: [], edges: edges as never }, false);
					this.markOnEdge(sign, side, cross.along, sheetIdx);
				});
			},
			(root, page) => {
				const k = this.ctx.data.node(nodes[0]!).get().cardScale ?? 1;
				const x0 = Math.min(...nodes.map((n) => n.x));
				const y0 = Math.min(...nodes.map((n) => n.y));
				const w = Math.max(...nodes.map((n) => n.x + n.width)) - x0;
				const h = Math.max(...nodes.map((n) => n.y + n.height)) - y0;
				const sheet = paperHost.api?.sheets(this.canvas)[0] ?? { x: root.x, y: root.y, width: Math.max(800 * k, w * 3), height: Math.max(1000 * k, h * 3) };
				// The link back: in the corner chosen in the settings (top left), or ON the edge they come in from, as far along it as they went out.
				const entry = this.entryOf(inward, cross.along);
				const enter = entry.enter;
				const c = edgePoint(sheet, enter, entry.along);
				const round = (v: number) => (k >= 1 ? Math.round(v) : v);
				const gap = Math.max(root.height * 3, 60 * k);
				const m = 40 * k;
				const clampY = (y: number) => Math.min(sheet.y + sheet.height - m - h, Math.max(sheet.y + m, y));
				const clampX = (x: number) => Math.min(sheet.x + sheet.width - m - w, Math.max(sheet.x + m, x));
				const to =
					enter === "left" ? { x: sheet.x + gap, y: clampY(c.y - h / 2) } : enter === "right" ? { x: sheet.x + sheet.width - gap - w, y: clampY(c.y - h / 2) } : enter === "top" ? { x: clampX(c.x - w / 2), y: sheet.y + gap } : { x: clampX(c.x - w / 2), y: sheet.y + sheet.height - gap - h };
				const ddx = to.x - x0;
				const ddy = to.y - y0;
				mutate(this.ctx, this.canvas, () => {
					root.moveTo({ x: round(c.x - root.height * 0.32), y: round(c.y - root.height / 2) });
					this.markOnEdge(root.id, enter, entry.along, 0);
					for (const id of moving) {
						const n = this.canvas.nodes.get(id);
						if (!n) continue;
						n.moveTo({ x: round(n.x + ddx), y: round(n.y + ddy) });
						this.ctx.data.node(n).set({ page: page || undefined });
					}
					// On the new page: from the edge, through the link back, to the card (or out to it).
					const edges = crossing.map((cr) =>
						cr.out
							? { ...look(cr.data), id: randomId(), fromNode: cr.data.fromNode, fromSide: cr.data.fromSide, toNode: root.id, toSide: enter }
							: { ...look(cr.data), id: randomId(), fromNode: root.id, fromSide: enter === "left" ? "right" : enter === "right" ? "left" : enter === "top" ? "bottom" : "top", toNode: cr.data.toNode, toSide: cr.data.toSide },
					);
					for (const cr of crossing) {
						const e = this.canvas.edges.get(cr.id);
						if (e) this.canvas.removeEdge(e);
					}
					if (edges.length) this.canvas.importData({ nodes: [], edges: edges as never }, false);
				});
				return nodes[0] ?? null;
			},
		);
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
		if (e.pointerType === "pen") penUsed = true;
		const finger = e.pointerType === "touch" && penUsed;
		if (this.linking && !(e.target as HTMLElement).closest(".opc-paper-bar, .opc-paper-ask, .opc-ink-toolbar, .opc-drawing-toolbar")) {
			e.preventDefault();
			e.stopImmediatePropagation();
			this.linking = false;
			this.renderBar();
			this.newLinkedPage(e.clientX, e.clientY);
			return;
		}
		if (this.dividing && !(e.target as HTMLElement).closest(".opc-paper-bar, .opc-paper-ask, .opc-ink-toolbar, .opc-drawing-toolbar, .opc-paper-sel-bar")) return this.divideFrom(e);
		if (this.schema.pen && !(e.target as HTMLElement).closest(".opc-paper-bar, .opc-paper-ask, .opc-ink-toolbar, .opc-drawing-toolbar, .opc-paper-sel-bar, .opc-paper-zones, .opc-schema-bar") && this.schema.press(e)) return;
		// Automatic schema mode: a palette symbol waiting for a tap goes there; a press on a symbol (or a handle of the selected one) edits it.
		if (this.schemaOn && !finger && !this.schema.pen && !this.locked && !(e.target as HTMLElement).closest(".opc-paper-bar, .opc-paper-ask, .opc-ink-toolbar, .opc-drawing-toolbar, .opc-paper-sel-bar, .opc-paper-zones, .opc-schema-bar, .opc-schema-sel")) {
			if (this.schemaArmed) {
				e.preventDefault();
				e.stopImmediatePropagation();
				const armed = this.schemaArmed;
				this.schemaArmed = null;
				this.schema.ghostAt(armed.kind, armed.preset, e.clientX, e.clientY);
				const made = this.schema.ghostDrop();
				logTrace("schema: symbol placed by tap", armed.kind, armed.preset ?? "", made ? "made" : "fits nowhere");
				if (!made) new Notice(this.ctx.t("schema.symbol.nowhere"));
				this.renderSchemaBar();
				return;
			}
			if (this.schema.editPress(e, !!this.anyCardAt(e.clientX, e.clientY))) return;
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
		if (e.pointerType === "pen") penUsed = true;
		e.preventDefault();
		this.stopFly();
		// A release can be lost (a menu opened under the finger, a swipe at the screen's edge): a
		// pointer kept from then made every later press the second finger of a pinch, so the pen
		// zoomed (15 Dec). A pen press drops every other pointer (one pen, and a pen never pinches
		// with a finger); any press drops pointers of its own kind that are no longer down.
		this.dropStalePointers(e);
		this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		this.pointerKinds.set(e.pointerId, e.pointerType);
		capturePointer(this.el, e.pointerId);
		if (this.pointers.size === 2) {
			const [a, b] = [...this.pointers.values()];
			this.pan = null;
			// A second finger during a card's drag: the drag is undone, the fingers zoom.
			if (this.press && (this.press.drag || this.press.resize || this.press.ink || this.press.scale) && this.press.moved) this.boardChanged();
			this.cancelPress();
			this.pinch = { d: Math.max(1, Math.hypot(a!.x - b!.x, a!.y - b!.y)), mx: (a!.x + b!.x) / 2, my: (a!.y + b!.y) / 2 };
			this.drawStats = { frames: 0, total: 0, max: 0 };
			logTrace("paper: PINCH", `zoom ${this.zoomText(this.cam.z)}`, `apart ${Math.round(this.pinch.d)}`);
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
			const link = this.locked ? null : this.linkAt(x, y);
			const finger = e.pointerType === "touch" && penUsed;
			const press: NonNullable<InfinitePaper["press"]> = { id: e.pointerId, x, y, t: performance.now(), moved: false, long: false, timer: 0, link, lx: x, ly: y, lx0: x, ly0: y, dx: 0, dy: 0, target: e.target, ...(finger ? { finger } : {}) };
			if (finger) logTrace("paper: finger moves the view only (pen in use)");
			if (!link && !this.locked && !finger) {
				// A corner of the selected card resizes it; a card moves when selected or small on screen (a card filling the view is panned over).
				const dot = (e.target as HTMLElement).closest<HTMLElement>(".opc-paper-dot");
				const handle = (e.target as HTMLElement).closest<HTMLElement>(".opc-paper-handle");
				const id = handle ? (handle.dataset.id ?? null) : this.anyCardAt(x, y);
				const own = id ? this.native.cards.find((c) => c.id === id) : undefined;
				const inSel = this.selectionHit(x, y);
				const badge = this.badgeAt(x, y);
				// The lasso on: fingers still move and zoom the paper, as on the board (its "Fingers"
				// setting: after the pen was used, or always); a pen on a card picks it and moves it at once.
				const lassoNow = this.lassoOn && !(e.pointerType === "touch" && lassoHost.api?.fingersMove());
				const lassoCard = lassoNow && own && !own.bare && this.canvas.nodes.get(own.id) && !["ink", "guide", "line"].includes(this.ctx.data.node(this.canvas.nodes.get(own.id)!).get().kind ?? "") ? own : null;
				if ((e.target as HTMLElement).closest(".opc-paper-scale")) {
					this.startScale(press);
					this.pan = null;
				} else if (badge && !handle && !dot) {
					press.badge = badge;
					this.pan = null;
				} else if (dot?.dataset.id) {
					press.connect = { from: dot.dataset.id, side: (dot.dataset.side ?? "right") as PaperEdge["fromSide"], ...(dot.dataset.edge ? { edge: dot.dataset.edge } : {}) };
					this.pan = null;
				} else if (handle && own) {
					press.resize = { id: own.id, corner: handle.dataset.corner ?? "se", x: own.x, y: own.y, w: own.w, h: own.h };
					this.pan = null;
				} else if (inSel) {
					// On the selection (a selected card, or the lassoed strokes): everything selected moves.
					press.card = inSel === true ? null : inSel;
					press.drag = this.native.cards.filter((c) => this.sel.has(c.id));
					press.ink = this.native.carriers.filter((c) => this.selInk.has(c.id)).map((c) => ({ c, dx: 0, dy: 0 }));
					this.pan = null;
				} else if (lassoCard) {
					press.card = lassoCard.id;
					press.drag = [lassoCard];
					this.pan = null;
				} else if (lassoNow) {
					press.lasso = true;
					const r = this.el.getBoundingClientRect();
					this.lassoPts = [{ x: x - r.left, y: y - r.top }];
					this.pan = null;
				} else if (!id && this.boxAt(x, y)) {
					const box = this.boxAt(x, y)!;
					press.box = box;
					press.drag = this.native.cards.filter((c) => box.cards.includes(c.id));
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
			if ((e.pointerType !== "pen" || !this.inking) && !finger)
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
			// Inside a card: only it is there.
			if (this.inside && c.id !== this.inside.id) continue;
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
			// Inside a card: only it is there.
			if (this.inside && c.id !== this.inside.id) continue;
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
		this.sizingBox = null;
		const now = performance.now();
		const last = this.lastTap;
		this.lastTap = { t: now, x, y };
		if (last && now - last.t < 400 && Math.hypot(x - last.x, y - last.y) < 24) {
			this.lastTap = null;
			if (this.locked) return;
			if (card) {
				const n = this.canvas.nodes.get(card);
				if (this.innerPageOf(card) !== null) this.enterPaperCard(card);
				else if (n && nodeType(n) === "text") this.startEdit(card);
			} else this.newCardInline(x, y);
			return;
		}
		// In the map of all pages, a card opens its page there (study it by pages).
		if (this.allPages && card) return this.openPageOf(card);
		const edge = card ? null : this.edgeAt(x, y);
		this.selEdge = edge;
		this.select(card ? [card] : []);
	}

	/** The connector under a point on screen (within a finger's width), if any. */
	private edgeAt(clientX: number, clientY: number): string | null {
		if (this.inside) return null;
		if (this.modelDirty) this.build();
		this.localize();
		const r = this.el.getBoundingClientRect();
		const px = clientX - r.left;
		const py = clientY - r.top;
		// As drawn: connectors leaving a frame start at its border.
		const shown = this.structured();
		const byId = new Map(shown.cards.map((c) => [c.id, c]));
		let best: string | null = null;
		let bestD = 12;
		for (const e of shown.edges) {
			const a = byId.get(e.from);
			const b = byId.get(e.to);
			if (!e.id || !a || !b || this.hiddenEdges.has(e.id)) continue;
			const pts = this.toScreen(edgeSamples(e, a, b));
			for (let i = 1; i < pts.length; i++) {
				const d = segDist(px, py, pts[i - 1]!, pts[i]!);
				if (d < bestD) {
					bestD = d;
					best = e.id;
				}
			}
		}
		return best;
	}

	/** Points in the camera's frame on screen (view px). */
	private toScreen(pts: { x: number; y: number }[]): { x: number; y: number }[] {
		const m = this.mid();
		const z = this.cam.z;
		return pts.map((p) => ({ x: (p.x - this.cam.cx) * z + m.x, y: (p.y - this.cam.cy) * z + m.y }));
	}

	/**
	 * A connector pulled out of a card's side and let go: onto another card (its nearest side),
	 * or onto the empty paper, where a new card is made and typed in (one undo step each).
	 */
	private dropConnector(from: { from: string; side: PaperEdge["fromSide"]; edge?: string }, clientX: number, clientY: number, asked = false): void {
		// A copy of a mother stands for her: connectors from or to it are hers.
		const stand = (id: string | null) => {
			const n = id ? this.canvas.nodes.get(id) : undefined;
			const x = n ? this.ctx.data.node(n).get() : undefined;
			return x?.motherCopy && x.ghostOf && this.canvas.nodes.has(x.ghostOf) ? x.ghostOf : id;
		};
		from = { ...from, from: stand(from.from)! };
		const target = stand(this.anyCardAt(clientX, clientY));
		if (target === from.from) return;
		if (from.edge && target && this.canvas.edges.get(from.edge)?.to.node.id === target) return;
		// Past the edge of its sheet: a new linked page, if wanted.
		if (!target && !asked && this.askConnectorEdge(from, clientX, clientY)) return;
		const id = randomId();
		if (target) {
			const c = this.cards.find((v) => v.id === target);
			if (!c) return;
			const p = this.toLocal(clientX, clientY);
			const sides: [PaperEdge["toSide"], number, number][] = [["top", c.x + c.w / 2, c.y], ["bottom", c.x + c.w / 2, c.y + c.h], ["left", c.x, c.y + c.h / 2], ["right", c.x + c.w, c.y + c.h / 2]];
			sides.sort((u, v) => Math.hypot(u[1] - p.x, u[2] - p.y) - Math.hypot(v[1] - p.x, v[2] - p.y));
			mutate(this.ctx, this.canvas, () => {
				this.canvas.importData({ nodes: [], edges: [{ ...this.takeEdge(from.edge), id, fromNode: from.from, fromSide: from.side, toNode: target, toSide: sides[0]![0] } as never] }, false);
			});
			this.selEdge = null;
			this.boardChanged();
			return;
		}
		// The new card's facing side lands where the finger let go.
		const opposite = { top: "bottom", bottom: "top", left: "right", right: "left" } as const;
		const toSide = opposite[from.side];
		const at = this.toBoard(clientX, clientY);
		// A child takes its card's scale (a branch made small with the lasso grows small) and its look.
		const source = this.canvas.nodes.get(from.from);
		const k = source ? (this.ctx.data.node(source).get().cardScale ?? 1) : inkBucket(InfinitePaper.zoomIn(this.cam, ""));
		const width = this.newSize().w * k;
		const height = this.newSize().h * k;
		const x = toSide === "left" ? at.x : toSide === "right" ? at.x - width : at.x - width / 2;
		const y = toSide === "top" ? at.y : toSide === "bottom" ? at.y - height : at.y - height / 2;
		const card = randomId();
		const round = (v: number) => (k >= 1 ? Math.round(v) : v);
		mutate(this.ctx, this.canvas, () => {
			this.canvas.importData({ nodes: [{ id: card, type: "text", text: "", x: round(x), y: round(y), width, height, ...(k !== 1 ? { "x-opc": { v: 1, cardScale: k } } : {}) } as never], edges: [{ ...this.takeEdge(from.edge), id, fromNode: from.from, fromSide: from.side, toNode: card, toSide } as never] }, false);
			// Its card's look wins over the look new cards start with (that fills only what is left).
			const made = this.canvas.nodes.get(card);
			if (made && source) copyCardStyle(this.ctx, source, made, true, true);
			// Deep in the paper: exactly where it was let go, in the view's frame.
			const f = this.cam.f ?? "";
			if (made && f) {
				const p = this.toLocal(clientX, clientY);
				const kf = scaleBetween("", f);
				const w = made.width * kf;
				const h = made.height * kf;
				this.storeCard(made, f, { x: toSide === "left" ? p.x : toSide === "right" ? p.x - w : p.x - w / 2, y: toSide === "top" ? p.y : toSide === "bottom" ? p.y - h : p.y - h / 2, w, h });
			}
		});
		this.sel = new Set([card]);
		this.boardChanged();
		this.draw();
		this.startEdit(card, true);
	}

	private editEdgeLabel(id: string): void {
		const edge = this.canvas.edges.get(id);
		if (!edge) return;
		const t = this.ctx.t;
		new NameModal(this.app, t("infinitePaper.edge.label"), t("infinitePaper.edge.label"), edge.label ?? "", t("infinitePaper.card.save"), (label) => {
			if (label === (edge.label ?? "")) return;
			mutate(this.ctx, this.canvas, () => edge.setData({ ...edge.getData(), label } as never));
			this.boardChanged();
		}).open();
	}

	private deleteEdge(id: string): void {
		const edge = this.canvas.edges.get(id);
		this.selEdge = null;
		if (!edge) return;
		mutate(this.ctx, this.canvas, () => this.canvas.removeEdge(edge));
		this.boardChanged();
	}

	/** Selects a card and moves it by (dx, dy) board units (one undo step). */
	moveCard(id: string, dx: number, dy: number): void {
		const n = this.canvas.nodes.get(id);
		if (!n || this.locked) return;
		this.sel = new Set([id]);
		mutate(this.ctx, this.canvas, () => n.moveAndResize({ x: n.x + dx, y: n.y + dy, width: n.width, height: n.height }));
		this.boardChanged();
	}

	/** Pulls a connector out of a card's right side onto the empty paper to its right (tutorial demo). */
	demoConnect(id: string): void {
		const c = this.cards.find((v) => v.id === id);
		if (!c) return;
		this.select([id]);
		const b = this.screenBox(c);
		const r = this.el.getBoundingClientRect();
		this.dropConnector({ from: id, side: "right" }, r.left + b.x + b.w + Math.max(120, b.w * 0.6), r.top + b.y + b.h / 2);
		// The new card keeps some text (an empty one would go away with its connector).
		if (this.editor?.fresh) {
			this.editor.area.value = "…";
			this.finishEdit();
		}
	}

	select(ids: string[]): void {
		this.sel = new Set(ids);
		this.selInk.clear();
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
		const vx = (x - (press.lx ?? x)) / this.cam.z;
		const vy = (y - (press.ly ?? y)) / this.cam.z;
		press.lx = x;
		press.ly = y;
		// Deep in the paper the cards move in the view's frame (exact), not in board units.
		const f = this.cam.f ?? "";
		if (f && !press.framed) {
			press.framed = true;
			for (const c of press.drag ?? []) {
				const b = boxIn(c.f ?? "", { x: c.x, y: c.y, width: c.w, height: c.h }, f);
				Object.assign(c, { x: b.x, y: b.y, w: b.width, h: b.height, f });
			}
		}
		for (const c of press.drag ?? []) {
			if (c.f) {
				const k = scaleBetween(f, c.f);
				c.x += vx * k;
				c.y += vy * k;
			} else {
				c.x += ddx;
				c.y += ddy;
			}
		}
		press.dx = (press.dx ?? 0) + ddx;
		press.dy = (press.dy ?? 0) + ddy;
		// Drawings move in their own frame's units: exact however deep they are.
		const lx = (x - (press.lx0 ?? x)) / this.cam.z;
		const ly = (y - (press.ly0 ?? y)) / this.cam.z;
		press.lx0 = x;
		press.ly0 = y;
		for (const it of press.ink ?? []) {
			const k = scaleBetween(this.cam.f ?? "", it.c.f);
			it.dx += lx * k;
			it.dy += ly * k;
			it.c.frame = { ...it.c.frame, x: it.c.frame.x + lx * k, y: it.c.frame.y + ly * k };
			it.c.box = { ...it.c.box, x: it.c.box.x + lx * k, y: it.c.box.y + ly * k };
		}
		// A card dragged is the one selected (with the others when it was among them).
		if (press.card && !this.sel.has(press.card)) {
			this.sel = new Set([press.card]);
			this.selInk.clear();
		}
		this.localFor = null;
		this.request();
	}

	private dropCards(press: NonNullable<InfinitePaper["press"]>): void {
		const dx = press.dx ?? 0;
		const dy = press.dy ?? 0;
		const nodes = (press.drag ?? []).map((c) => this.canvas.nodes.get(c.id)).filter((n): n is CanvasNodeLike => !!n);
		const moved = new Set(nodes.map((n) => n.id));
		const ink = (press.ink ?? []).filter((it) => it.dx || it.dy);
		if (!ink.length && (!nodes.length || (!dx && !dy && !press.framed))) return;
		const byId = new Map((press.drag ?? []).map((c) => [c.id, c]));
		mutate(this.ctx, this.canvas, () => {
			for (const n of nodes) {
				const c = byId.get(n.id);
				// Placed deep: kept exactly in its frame.
				if (c?.f) this.storeCard(n, c.f, c);
				else n.moveAndResize({ x: n.x + dx, y: n.y + dy, width: n.width, height: n.height });
			}
			for (const it of ink) {
				const n = this.canvas.nodes.get(it.c.id);
				if (!n) continue;
				const extra = this.ctx.data.node(n).get();
				// Stuck to a card that moved: its card takes it along.
				if (extra.anchor && moved.has(extra.anchor)) continue;
				this.placeCarrier(n, extra, { ...it.c.frame, x: it.c.frame.x, y: it.c.frame.y }, it.c.f, { dx: it.dx, dy: it.dy, f: 1 });
			}
			// A card moved among its siblings takes the place it now shows (the map's order, as on the board).
			for (const n of nodes) {
				const up = this.parentOfCard(n.id);
				const pn = up ? this.canvas.nodes.get(up) : undefined;
				if (pn) recordHandMove(this.ctx, this.canvas, pn, n);
			}
			// The grid reads the order from where the cards now stand on the paper.
			const root = this.ctx.data.root(this.canvas).get();
			const parents = new Set(nodes.map((n) => this.parentOfCard(n.id)).filter((p): p is string => !!p && !!root.tocLayouts?.[p]));
			for (const p of parents) this.orderFromPaper(p);
			this.fitNames();
		});
		// Page links dragged: they slide along their edge, to the point nearest where they were let go.
		const signs = nodes.filter((n) => this.ctx.data.node(n).get().edgeAt);
		if (signs.length) {
			mutate(this.ctx, this.canvas, () => this.reEdge(signs));
			this.snapEdgeSigns();
		}
		this.boardChanged();
	}

	/**
	 * A drawing's new place: `frame` in its frame `f`'s units. A drawing on the board moves its card
	 * (and scales its offset); one in a nested frame keeps its exact place in its data.
	 */
	private placeCarrier(n: CanvasNodeLike, extra: OpcNode, frame: Frame, f: string, by: { dx: number; dy: number; f: number; ax?: number; ay?: number }): void {
		if (f) {
			// Moved out of its frame's cell: kept in the neighbouring cell's units (whole cells, exact), so its numbers stay small.
			const cells = cellsOf(f);
			const last = cells[cells.length - 1]!;
			const di = Math.floor(frame.x / SPAN);
			const dj = Math.floor(frame.y / SPAN);
			const id = di || dj ? idOf([...cells.slice(0, -1), { i: last.i + di, j: last.j + dj }]) : f;
			this.ctx.data.node(n).set({ inkOffset: [frame.x - di * SPAN, frame.y - dj * SPAN], inkScale: frame.s ?? 1, inkFrame: id, inkAt: [n.x, n.y] });
			return;
		}
		const ax = by.ax ?? 0;
		const ay = by.ay ?? 0;
		const x = by.f === 1 ? n.x + by.dx : ax + (n.x - ax) * by.f;
		const y = by.f === 1 ? n.y + by.dy : ay + (n.y - ay) * by.f;
		n.moveAndResize({ x, y, width: n.width * by.f, height: n.height * by.f });
		if (by.f !== 1) {
			const off = extra.inkOffset ?? [0, 0];
			this.ctx.data.node(n).set({ inkOffset: [off[0] * by.f, off[1] * by.f], inkScale: (extra.inkScale ?? 1) * by.f });
		}
	}

	// ---------- frames and groups (the grid's), and where a dropped card goes ----------

	/** The cards whose children have frames or groups, as the grid stores them. */
	private readLevels(): void {
		this.levels = [];
		const root = this.ctx.data.root(this.canvas).get();
		const keys = new Set([...Object.keys(root.tocFrames ?? {}), ...Object.keys(root.tocLayouts ?? {})].filter((k) => !k.startsWith("page:") && this.canvas.nodes.has(k)));
		if (!keys.size) return;
		const per = this.look().perRow;
		for (const parent of keys) {
			const level = levelOf(root.tocLayouts?.[parent], root.tocFrames?.[parent], this.kidsOf(parent), per);
			if (Object.keys(level.frames).length || level.arr.rows.some((r) => r.some((b) => typeof b.tree !== "string" && !b.stack) || r.some((b) => typeof b.tree !== "string" && JSON.stringify(b.tree).includes('"group"')))) this.levels.push({ parent, level });
		}
	}

	/**
	 * Reads the frames and groups and what is folded away: a collapsed card's whole branch (the
	 * board's collapse, the same data), and the cards of a collapsed frame or group with their branches.
	 */
	private readFolds(cards: PaperCard[]): Set<string> {
		this.kidsMap.clear();
		this.foldCount.clear();
		for (const e of this.canvas.edges.values()) {
			const from = e.from.node.id;
			const to = e.to.node.id;
			if (from === to || this.ctx.data.node(e.to.node).get().kind === "ink") continue;
			const list = this.kidsMap.get(from) ?? [];
			if (!list.includes(to)) list.push(to);
			this.kidsMap.set(from, list);
		}
		this.readLevels();
		const hidden = new Set<string>();
		const branch = (ids: string[]): Set<string> => {
			const out = new Set<string>();
			const queue = [...ids];
			while (queue.length) {
				const id = queue.shift()!;
				for (const k of this.kidsMap.get(id) ?? []) if (!out.has(k)) {
					out.add(k);
					queue.push(k);
				}
			}
			return out;
		};
		for (const c of cards) {
			if (c.group || !this.kidsMap.has(c.id)) continue;
			const n = this.canvas.nodes.get(c.id);
			if (!n || !this.ctx.data.node(n).get().collapsed) continue;
			const under = branch([c.id]);
			this.foldCount.set(c.id, under.size);
			for (const id of under) hidden.add(id);
		}
		const folded = new Set(this.ctx.data.root(this.canvas).get().paperFolded ?? []);
		if (folded.size)
			for (const { parent, level } of this.levels)
				for (const b of boxesOf(parent, level, () => ({ x: 0, y: 0, w: 0, h: 0 }))) {
					if (!folded.has(b.id)) continue;
					const under = branch(b.cards);
					for (const id of b.cards) under.add(id);
					this.foldCount.set(b.id, under.size);
					for (const id of under) hidden.add(id);
				}
		return hidden;
	}

	/** Collapses or expands a card's branch (the board's collapse) or a frame or group. */
	private toggleFold(id: string, box = false): void {
		if (this.locked) return;
		mutate(this.ctx, this.canvas, () => {
			if (box) {
				const root = this.ctx.data.root(this.canvas);
				const list = new Set(root.get().paperFolded ?? []);
				if (list.has(id)) list.delete(id);
				else list.add(id);
				root.set({ paperFolded: list.size ? [...list] : undefined });
			} else {
				const n = this.canvas.nodes.get(id);
				if (!n) return;
				const node = this.ctx.data.node(n);
				node.set({ collapsed: !node.get().collapsed });
			}
		});
		this.boardChanged();
		this.draw();
	}

	/** A collapse / expand button under a point on screen. */
	private badgeAt(clientX: number, clientY: number): string | null {
		const r = this.el.getBoundingClientRect();
		const x = clientX - r.left;
		const y = clientY - r.top;
		for (const b of this.badges) if (Math.hypot(b.x - x, b.y - y) <= b.r + 6) return b.id;
		return null;
	}

	/** The grid's look (its settings), or its defaults while the Presentation module is off. */
	private look(): GridLook {
		return gridLookHost.look?.() ?? { perRow: 3, levels: [], group: { width: 2, line: "solid", radius: 12 }, frame: { bg: "", border: "", width: 2, radius: 12 } };
	}

	/** A card's children: where its connectors lead (cards, not drawings). */
	private kidsOf(parent: string): string[] {
		const out: string[] = [];
		for (const e of this.canvas.edges.values()) {
			if (e.from.node.id !== parent || e.to.node.id === parent) continue;
			const n = e.to.node;
			if (out.includes(n.id) || this.ctx.data.node(n).get().kind === "ink") continue;
			out.push(n.id);
		}
		return out;
	}

	/** The card a connector into `id` comes from (its parent in the map), if any. */
	private parentOfCard(id: string): string | null {
		for (const e of this.canvas.edges.values()) if (e.to.node.id === id && e.from.node.id !== id) return e.from.node.id;
		return null;
	}

	/** The cards to draw with the frames and groups under them, and the connectors with one per frame. */
	private structured(): { cards: PaperCard[]; edges: PaperEdge[] } {
		this.boxes = [];
		this.hiddenEdges.clear();
		this.badges = this.badgesFor();
		const byId = new Map(this.cards.map((c) => [c.id, c]));
		if (!this.levels.length) return { cards: this.cards, edges: this.throughCopies(this.edges, (id) => byId.get(id)) };
		const allById = new Map(this.allCards.map((c) => [c.id, c]));
		const rectOf = (c: PaperCard | undefined) => {
			if (!c) return null;
			const own = this.ownSize.get(c.id);
			return { x: c.x, y: c.y, w: c.w, h: c.h, s: own && own.w > 0 ? c.w / own.w : 1 };
		};
		// Collapsed frames and groups whose card is shown (outermost only): their place with every card in it.
		const folded = new Set(this.ctx.data.root(this.canvas).get().paperFolded ?? []);
		const shut = new Map<string, PaperBox>();
		const stand = new Map<string, { x: number; y: number; w: number; h: number; s: number }>();
		if (folded.size)
			for (const { parent, level } of this.levels) {
				if (!byId.has(parent) || this.foldCount.has(parent)) continue;
				const all = boxesOf(parent, level, (id) => rectOf(allById.get(id)));
				for (const b of all) {
					if (!folded.has(b.id) || [...shut.values()].some((o) => o.parent === parent && b.cards.every((id) => o.cards.includes(id)))) continue;
					shut.set(b.id, b);
					// Its cards all stand for one small block where it begins.
					const s = Math.min(...b.cards.map((id) => rectOf(allById.get(id))?.s ?? 1)) || 1;
					const inner = b.kind === "frame" ? { x: b.x + FRAME_PAD * s, y: b.y + (FRAME_PAD + FRAME_HEAD) * s, w: Math.min(b.w - 2 * FRAME_PAD * s, 240 * s), h: 34 * s, s } : { x: b.x + GROUP_PAD * s, y: b.y + GROUP_PAD * s, w: Math.min(b.w - 2 * GROUP_PAD * s, 200 * s), h: 34 * s, s };
					for (const id of b.cards) stand.set(id, inner);
				}
			}
		const rect = (id: string) => this.held?.get(id) ?? rectOf(byId.get(id)) ?? stand.get(id) ?? null;
		const look = this.look();
		const css = (color: string | undefined) => (color ? colorAt(this.el, color) || "" : "");
		const boxCards: PaperCard[] = [];
		const extra: PaperEdge[] = [];
		const framed = new Map<string, Set<string>>();
		/** The boxes naming groups (drawn as the group's name, not as cards). */
		const names = new Set<string>();
		const t = this.ctx.t;
		const dividers = this.ctx.data.root(this.canvas).get().paperDividers ?? {};
		for (const { parent, level } of this.levels) {
			for (const b of boxesOf(parent, level, rect, this.growOf)) {
				const closed = shut.has(b.id);
				// Inside a collapsed one: not drawn.
				if (!closed && b.cards.every((id) => stand.has(id))) continue;
				this.boxes.push(closed ? { ...b, folded: true } : b);
				const s = (b.kind === "frame" ? Math.min(...b.cards.map((id) => rect(id)?.s ?? 1)) : 1) || 1;
				const label = closed ? t("infinitePaper.fold.hidden", { n: String(this.foldCount.get(b.id) ?? b.cards.length) }) : undefined;
				let box: PaperBoxLook;
				if (b.kind === "frame") {
					// As thick as its cards' own border (10 Dec), else the grid's frame preset.
					const kid = b.cards.map((id) => this.looks.get(id)?.look).find((l) => !!l && l.edgeW > 0);
					box = { kind: "frame", color: look.frame.border, width: kid ? kid.edgeW : look.frame.width, line: "solid", radius: look.frame.radius, bg: look.frame.bg, head: FRAME_HEAD, ...(label ? { folded: label } : {}) };
					const set = framed.get(parent) ?? new Set<string>();
					for (const id of b.cards) set.add(id);
					framed.set(parent, set);
				} else {
					// The group's own outline first, then its depth's preset, then the grid's defaults.
					const preset = look.levels[b.depth] ?? {};
					const color = (b.style.colorSet ? b.style.color : undefined) ?? preset.color ?? b.style.color;
					const named = nameBox(this.canvas, b.style.card);
					if (named) names.add(named.id);
					box = { kind: "group", color: css(color), width: b.style.width ?? preset.width ?? look.group.width, line: b.style.line ?? preset.line ?? look.group.line, radius: b.style.radius ?? preset.radius ?? look.group.radius, ...(label ? { folded: label } : {}), ...(named ? { name: nameOf(named) } : {}) };
				}
				const scale = b.kind === "frame" ? s : Math.min(...b.cards.map((id) => rect(id)?.s ?? 1)) || 1;
				// Its dividers, and the one being drawn.
				const lines = [...(dividers[b.id] ?? []), ...(this.divLive?.box === b.id && this.divLive.line ? [this.divLive.line] : [])];
				if (lines.length && !closed) box.dividers = lines;
				boxCards.push({ id: `box:${b.id}`, x: b.x, y: b.y, w: b.w, h: b.h, fill: "", border: "", label: "", group: true, zIndex: -1, scale, box });
				if (b.kind === "frame") {
					const p = byId.get(parent);
					if (!p) continue;
					const dx = b.x + b.w / 2 - (p.x + p.w / 2);
					const dy = b.y + b.h / 2 - (p.y + p.h / 2);
					const across = Math.abs(dx) * p.h >= Math.abs(dy) * p.w;
					const fromSide: PaperEdge["fromSide"] = across ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "bottom" : "top";
					const opposite = { top: "bottom", bottom: "top", left: "right", right: "left" } as const;
					const one = this.nativeEdges.find((e) => e.from === parent && b.cards.includes(e.to)) ?? this.edges.find((e) => e.from === parent);
					// Drawn like the connectors it stands for (right angles, straight), as the map routes them.
					const real = one?.id ? this.canvas.edges.get(one.id) : undefined;
					const route = (real ? this.ctx.data.edge(real).get().route : undefined) ?? routingState.defaultRoute;
					const toSide = opposite[fromSide];
					const pb: Box = { minX: p.x, minY: p.y, maxX: p.x + p.w, maxY: p.y + p.h };
					const bb: Box = { minX: b.x, minY: b.y, maxX: b.x + b.w, maxY: b.y + b.h };
					const start = sideAnchor(pb, fromSide);
					const end = sideAnchor(bb, toSide);
					const points = route === "straight" ? [start, end] : route === "orthogonal" || route === "astar" ? orthogonalRoute(start, fromSide, end, toSide, [pb, bb]) : undefined;
					// The color of the frame it goes to (10 Dec: a white frame took the card's connector color).
					extra.push({ from: parent, to: `box:${b.id}`, fromSide, toSide, color: box.color && !box.color.includes("var(") ? box.color : (this.theme?.border ?? ""), fromEnd: false, toEnd: true, label: "", ...(one?.width ? { width: one.width } : {}), ...(one?.scale ? { scale: one.scale } : {}), ...(points && points.length >= 2 ? { points } : {}) });
				}
			}
		}
		for (const e of this.edges) if (e.id && framed.get(e.from)?.has(e.to)) this.hiddenEdges.add(e.id);
		const boxById = new Map(boxCards.map((c) => [c.id, c]));
		const through = this.throughCopies([...this.edges.filter((e) => !e.id || !this.hiddenEdges.has(e.id)), ...extra], (id) => byId.get(id) ?? boxById.get(id));
		const edges = this.fromFrames(through, boxCards, byId);
		return { cards: [...boxCards, ...(names.size ? this.cards.filter((c) => !names.has(c.id)) : this.cards)], edges };
	}

	/**
	 * A mother with a copy of her beside her children (11 Dec, instead of her name on the connector):
	 * her connectors to them (or to their frame) start at the copy, and one plain connector goes from
	 * her (her frame's border) to the copy, so the copy reads as "this card of the group".
	 */
	private throughCopies(edges: PaperEdge[], cardOf: (id: string) => PaperCard | undefined): PaperEdge[] {
		if (!this.copies.size) return edges;
		const copyOf = new Map<string, PaperCard>();
		for (const [copy, mother] of this.copies) {
			const c = cardOf(copy);
			if (c && !c.hidden && cardOf(mother)) copyOf.set(mother, c);
		}
		if (!copyOf.size) return edges;
		const opposite = { top: "bottom", bottom: "top", left: "right", right: "left" } as const;
		const link = (a: PaperCard, b: PaperCard, route: string) => {
			const dx = b.x + b.w / 2 - (a.x + a.w / 2);
			const dy = b.y + b.h / 2 - (a.y + a.h / 2);
			const across = Math.abs(dx) * a.h >= Math.abs(dy) * a.w;
			const fromSide: PaperEdge["fromSide"] = across ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "bottom" : "top";
			const toSide = opposite[fromSide];
			const ab: Box = { minX: a.x, minY: a.y, maxX: a.x + a.w, maxY: a.y + a.h };
			const bb: Box = { minX: b.x, minY: b.y, maxX: b.x + b.w, maxY: b.y + b.h };
			const start = sideAnchor(ab, fromSide);
			const end = sideAnchor(bb, toSide);
			const points = route === "straight" ? [start, end] : route === "orthogonal" || route === "astar" ? orthogonalRoute(start, fromSide, end, toSide, [ab, bb]) : undefined;
			return { fromSide, toSide, ...(points && points.length >= 2 ? { points } : {}) };
		};
		const out: PaperEdge[] = [];
		const joined = new Set<string>();
		for (const e of edges) {
			const copy = copyOf.get(e.from);
			const to = copy && e.to !== copy.id ? cardOf(e.to) : undefined;
			if (!copy || !to) {
				out.push(e);
				continue;
			}
			const real = e.id ? this.canvas.edges.get(e.id) : undefined;
			const route = (real ? this.ctx.data.edge(real).get().route : undefined) ?? routingState.defaultRoute;
			const { points: _old, ...rest } = e;
			out.push({ ...rest, from: copy.id, ...link(copy, to, route), label: "" });
			if (joined.has(e.from)) continue;
			joined.add(e.from);
			const mother = cardOf(e.from)!;
			out.push({ from: e.from, to: copy.id, color: e.color, fromEnd: false, toEnd: true, label: "", ...(e.width ? { width: e.width } : {}), ...(e.scale ? { scale: e.scale } : {}), ...link(mother, copy, route) });
		}
		return out;
	}

	/**
	 * Connectors that leave a frame (from a card in it to its own children or their frame): drawn from
	 * the frame's border, so the frame reads as one block, named after their card when they go to a
	 * frame. While that card is selected they leave from the card itself. Several cards of a frame
	 * with children: one connector each.
	 */
	private fromFrames(edges: PaperEdge[], boxCards: readonly PaperCard[], byId: ReadonlyMap<string, PaperCard>): PaperEdge[] {
		const frameOfCard = new Map<string, PaperCard>();
		for (const c of boxCards) {
			if (c.box?.kind !== "frame" || c.box.folded) continue;
			const b = this.boxes.find((x) => `box:${x.id}` === c.id);
			if (b) for (const id of b.cards) frameOfCard.set(id, c);
		}
		if (!frameOfCard.size) return edges;
		const boxById = new Map(boxCards.map((c) => [c.id, c]));
		const opposite = { top: "bottom", bottom: "top", left: "right", right: "left" } as const;
		return edges.map((e) => {
			const frame = frameOfCard.get(e.from);
			if (!frame || this.sel.has(e.from)) return e;
			const to = byId.get(e.to) ?? boxById.get(e.to);
			// Inside its own frame (a frame's card to another of its cards): left as it is.
			if (!to || to.id === frame.id || frameOfCard.get(e.to) === frame) return e;
			const dx = to.x + to.w / 2 - (frame.x + frame.w / 2);
			const dy = to.y + to.h / 2 - (frame.y + frame.h / 2);
			const across = Math.abs(dx) * frame.h >= Math.abs(dy) * frame.w;
			const fromSide: PaperEdge["fromSide"] = across ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "bottom" : "top";
			const toSide = opposite[fromSide];
			const real = e.id ? this.canvas.edges.get(e.id) : undefined;
			// Its route as drawn so far (a frame's connector was routed like the connectors it stands for).
			const route = (real ? this.ctx.data.edge(real).get().route : undefined) ?? (e.points ? (e.points.length > 2 ? "orthogonal" : "straight") : routingState.defaultRoute);
			const fb: Box = { minX: frame.x, minY: frame.y, maxX: frame.x + frame.w, maxY: frame.y + frame.h };
			const tb: Box = { minX: to.x, minY: to.y, maxX: to.x + to.w, maxY: to.y + to.h };
			const start = sideAnchor(fb, fromSide);
			const end = sideAnchor(tb, toSide);
			const points = route === "straight" ? [start, end] : route === "orthogonal" || route === "astar" ? orthogonalRoute(start, fromSide, end, toSide, [fb, tb]) : undefined;
			// Named after the card it comes from (the frame alone would not say whose it is), to a frame or a card.
			const mother = byId.get(e.from);
			const name = this.copies.has(e.to) ? "" : !e.label ? (mother?.text ?? mother?.label ?? "").split("\n").find((l) => l.trim())?.replace(/^[#>*\-\s]+/, "").slice(0, 40) ?? "" : e.label;
			const { points: _old, ...rest } = e;
			return { ...rest, from: frame.id, fromSide, toSide, label: name, ...(points && points.length >= 2 ? { points } : {}) };
		});
	}

	/** Collapse / expand buttons for the cards with children that are large enough on screen. */
	private badgesFor(): PaperBadge[] {
		if (!this.kidsMap.size) return [];
		const out: PaperBadge[] = [];
		const z = this.cam.z;
		const m = this.mid();
		const r = this.el.getBoundingClientRect();
		const all = new Map(this.allCards.map((c) => [c.id, c]));
		for (const c of this.cards) {
			if (c.group || c.link || c.box) continue;
			const kids = this.kidsMap.get(c.id);
			if (!kids?.length || c.w * z < 48 || c.h * z < 16) continue;
			const sx = (c.x - this.cam.cx) * z + m.x;
			const sy = (c.y - this.cam.cy) * z + m.y;
			const w = c.w * z;
			const h = c.h * z;
			if (sx > r.width + 40 || sy > r.height + 40 || sx + w < -40 || sy + h < -40) continue;
			// On the side its children are on.
			const k = all.get(kids[0]!);
			const dx = k ? k.x + k.w / 2 - (c.x + c.w / 2) : 1;
			const dy = k ? k.y + k.h / 2 - (c.y + c.h / 2) : 0;
			const rad = 10;
			const across = Math.abs(dx) * c.h >= Math.abs(dy) * c.w;
			const x = across ? (dx >= 0 ? sx + w + rad + 3 : sx - rad - 3) : sx + w / 2;
			const y = across ? sy + h / 2 : dy >= 0 ? sy + h + rad + 3 : sy - rad - 3;
			const n = this.foldCount.get(c.id);
			out.push({ id: c.id, x, y, r: rad, count: n ? String(n) : "" });
		}
		return out;
	}

	/** Room added by hand to a frame or group (its handles), the one being dragged as it is now. */
	private growOf = (id: string): { w: number; h: number } | undefined => {
		if (this.liveGrow?.id === id) return this.liveGrow;
		return this.ctx.data.root(this.canvas).get().paperBoxGrow?.[id];
	};

	/** The handles of the frame or group last tapped: right side wider, bottom taller, corner both. */
	private drawBoxHandles(): void {
		const el = this.boxSizeEl;
		const b = this.sizingBox && !this.locked && !this.inking ? this.boxes.find((x) => x.id === this.sizingBox && !x.folded) : undefined;
		if (!b) {
			if (el.childElementCount) el.empty();
			if (this.sizingBox && !this.liveGrow && !this.boxes.some((x) => x.id === this.sizingBox)) this.sizingBox = null;
			return;
		}
		if (!el.childElementCount) {
			el.createDiv({ cls: "opc-paper-box-outline" });
			for (const side of ["right", "bottom", "corner"]) el.createDiv({ cls: `opc-paper-box-handle is-${side}`, attr: { "data-grow": side, "aria-label": this.ctx.t("infinitePaper.box.resize") } });
		}
		const r = this.mid();
		const z = this.cam.z;
		const x = (b.x - this.cam.cx) * z + r.x;
		const y = (b.y - this.cam.cy) * z + r.y;
		const w = b.w * z;
		const h = b.h * z;
		el.querySelector<HTMLElement>(".opc-paper-box-outline")?.setCssStyles({ left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
		el.querySelector<HTMLElement>(".is-right")?.setCssStyles({ left: `${x + w}px`, top: `${y + h / 2}px` });
		el.querySelector<HTMLElement>(".is-bottom")?.setCssStyles({ left: `${x + w / 2}px`, top: `${y + h}px` });
		el.querySelector<HTMLElement>(".is-corner")?.setCssStyles({ left: `${x + w}px`, top: `${y + h}px` });
	}

	/** A box's handle pressed: the drag adds room right or below (never less than its cards need). */
	private startBoxGrow(e: PointerEvent, side: string): void {
		const id = this.sizingBox;
		const b = id ? this.boxes.find((x) => x.id === id) : undefined;
		if (!id || !b) return;
		e.preventDefault();
		e.stopPropagation();
		// Units of its cards: the smallest scale among them (the box's margins use it too).
		const s = Math.min(...b.cards.map((c) => { const v = this.cards.find((x) => x.id === c); const own = this.ownSize.get(c); return v && own && own.w > 0 ? v.w / own.w : 1; })) || 1;
		const start = this.growOf(id) ?? { w: 0, h: 0 };
		const x0 = e.clientX;
		const y0 = e.clientY;
		const win = this.el.win;
		const target = e.target as HTMLElement;
		try {
			target.setPointerCapture(e.pointerId);
		} catch {
			// A pen or finger already gone.
		}
		const move = (ev: PointerEvent) => {
			if (ev.pointerId !== e.pointerId) return;
			const per = 1 / (this.cam.z * s);
			const dw = side === "bottom" ? 0 : (ev.clientX - x0) * per;
			const dh = side === "right" ? 0 : (ev.clientY - y0) * per;
			this.liveGrow = { id, w: Math.max(0, start.w + dw), h: Math.max(0, start.h + dh) };
			this.modelDirty = true;
			this.request();
		};
		const up = (ev: PointerEvent) => {
			if (ev.pointerId !== e.pointerId) return;
			win.removeEventListener("pointermove", move, true);
			win.removeEventListener("pointerup", up, true);
			win.removeEventListener("pointercancel", up, true);
			const live = this.liveGrow;
			this.liveGrow = null;
			if (!live) return;
			mutate(this.ctx, this.canvas, () => {
				const root = this.ctx.data.root(this.canvas);
				const all = { ...(root.get().paperBoxGrow ?? {}) };
				if (live.w < 1e-9 && live.h < 1e-9) delete all[id];
				else all[id] = { w: live.w, h: live.h };
				root.set({ paperBoxGrow: Object.keys(all).length ? all : undefined });
				this.fitNames();
			});
			this.boardChanged();
		};
		win.addEventListener("pointermove", move, true);
		win.addEventListener("pointerup", up, true);
		win.addEventListener("pointercancel", up, true);
	}

	/** A frame's band on top or its border, or a group (outline or inside, off its cards), under a point on screen (innermost first). */
	private boxAt(clientX: number, clientY: number): PaperBox | null {
		if (!this.boxes.length || this.inside) return null;
		const p = this.toLocal(clientX, clientY);
		const z = this.cam.z;
		const near = 16 / z;
		for (let i = this.boxes.length - 1; i >= 0; i--) {
			const b = this.boxes[i]!;
			const inside = p.x >= b.x - near && p.y >= b.y - near && p.x <= b.x + b.w + near && p.y <= b.y + b.h + near;
			if (!inside) continue;
			if (b.folded) return b;
			if (b.kind === "frame") {
				const s = Math.min(...b.cards.map((id) => { const c = this.cards.find((v) => v.id === id); const own = this.ownSize.get(id); return c && own && own.w > 0 ? c.w / own.w : 1; })) || 1;
				if (p.y <= b.y + Math.max(FRAME_HEAD * s, 14 / z)) return b;
				if (p.x <= b.x + near || p.x >= b.x + b.w - near || p.y >= b.y + b.h - near) return b;
				continue;
			}
			// A group: its outline, or anywhere inside it off its cards (it is grabbed and moved whole).
			return b;
		}
		return null;
	}

	/** A frame's or group's menu: let its cards go (they stay where they are). */
	private boxMenu(box: PaperBox, clientX: number, clientY: number): void {
		if (this.locked) return;
		const t = this.ctx.t;
		const menu = new Menu();
		menu.addItem((i) =>
			i
				.setTitle(t(box.folded ? "infinitePaper.fold.expand" : "infinitePaper.fold.collapse"))
				.setIcon(box.folded ? "unfold-vertical" : "fold-vertical")
				.onClick(() => this.toggleFold(box.id, true)),
		);
		menu.addItem((i) => i.setTitle(t("infinitePaper.frame.arrange")).setIcon("layout-grid").onClick(() => this.arrangeFrames(box.parent)));
		if (box.kind === "group" && (namedGroupsHost.enabled || nameBox(this.canvas, box.style.card))) {
			const named = !!nameBox(this.canvas, box.style.card);
			menu.addItem((i) => i.setTitle(t(named ? "namedGroups.rename" : "namedGroups.nameGroup")).setIcon(named ? "pencil" : "heading").onClick(() => this.nameGroupBox(box)));
			if (named) menu.addItem((i) => i.setTitle(t("namedGroups.unname")).setIcon("x").onClick(() => this.unnameGroupBox(box)));
		}
		menu.addItem((i) =>
			i
				.setTitle(t(box.kind === "frame" ? "infinitePaper.frame.dissolve" : "infinitePaper.group.dissolve"))
				.setIcon("ungroup")
				.onClick(() => {
					const at = this.levels.find((l) => l.parent === box.parent);
					if (!at) return;
					let level: Level;
					if (box.kind === "frame") {
						const frames = { ...at.level.frames };
						for (const id of box.cards) delete frames[id];
						level = { arr: at.level.arr, frames };
					} else level = { arr: ungroup(at.level.arr, box.id), frames: at.level.frames };
					mutate(this.ctx, this.canvas, () => this.saveLevel(box.parent, level));
					this.boardChanged();
				}),
		);
		menu.addItem((i) =>
			i
				.setTitle(t("infinitePaper.frame.select"))
				.setIcon("box-select")
				.onClick(() => this.select(box.cards.filter((id) => this.canvas.nodes.has(id)))),
		);
		menu.showAtPosition({ x: clientX, y: clientY });
	}

	/** Groups two children of `id` (made when missing): they form a frame of `id` (tutorial demo). */
	demoGroup(id: string): void {
		const node = this.canvas.nodes.get(id);
		if (!node || this.locked) return;
		const k = this.ctx.data.node(node).get().cardScale ?? 1;
		let kids = this.kidsOf(id);
		for (let i = kids.length; i < 2; i++) {
			const child = randomId();
			const y = node.y + (i === 0 ? -1 : 1) * 70 * k;
			mutate(this.ctx, this.canvas, () => {
				this.canvas.importData({ nodes: [{ id: child, type: "text", text: "…", x: node.x + node.width + 160 * k, y, width: 200 * k, height: 60 * k, ...(k !== 1 ? { "x-opc": { v: 1, cardScale: k } } : {}) } as never], edges: [{ id: randomId(), fromNode: id, fromSide: "right", toNode: child, toSide: "left" } as never] }, false);
			});
			kids = this.kidsOf(id);
		}
		this.restructure("group", kids[0]!, [kids[1]!]);
	}

	/**
	 * A new card from `id`: its child (to its right, below its other children) or its sibling
	 * (below it, in its frame and group). It takes the card's look and scale, and is typed in at once.
	 */
	addCardFrom(id: string, kind: "child" | "sibling"): void {
		// A copy of a mother stands for her: a card added from it is one more child of hers.
		const mine = this.canvas.nodes.get(id);
		const of = mine ? this.ctx.data.node(mine).get() : undefined;
		if (of?.motherCopy && of.ghostOf && this.canvas.nodes.has(of.ghostOf)) return this.addCardFrom(of.ghostOf, "child");
		const node = this.canvas.nodes.get(id);
		if (!node || this.locked) return;
		const parentId = kind === "child" ? id : this.parentOfCard(id);
		const parent = parentId ? this.canvas.nodes.get(parentId) : undefined;
		if (!parent) {
			if (kind === "sibling") this.addLooseSibling(node);
			return;
		}
		const k = this.ctx.data.node(node).get().cardScale ?? 1;
		const width = kind === "sibling" ? node.width : this.newSize().w * k;
		const height = this.newSize().h * k;
		// Where the map grows (as on the board: toward its children, else away from its parent, right-to-left maps too).
		const dir = growthOf(this.canvas, kind === "child" ? node : parent);
		const kidsNow = (f: string | null) =>
			this.kidsOf(kind === "child" ? id : parent.id)
				.map((c) => this.canvas.nodes.get(c))
				.filter((n): n is CanvasNodeLike => !!n)
				.map((n) => (f === null ? { id: n.id, x: n.x, y: n.y, width: n.width, height: n.height } : { id: n.id, ...this.boxOf(this.placeIn(n, f)) }));
		const rtl = canvasDirection(this.canvas) === "rtl";
		const childAt = (from: TBox, kids: TBox[], size: { width: number; height: number }, per: number) => childPosition(from, kids, size, dir, { main: 80 * k * per, cross: 24 * k * per });
		const siblingAt = (p: TBox, from: TBox, kids: TBox[], size: { width: number; height: number }, per: number) => siblingSlot(p, from, kids, size, rtl, 24 * k * per);
		const size = { width, height };
		// Her copy beside her children stands for her there: the next child goes beside it, below the others.
		const copy = kind === "child" ? this.copyOfMother(id) : null;
		const from = copy ?? node;
		const self: TBox = { id, x: from.x, y: from.y, width: from.width, height: from.height };
		const pBox: TBox = { id: parent.id, x: parent.x, y: parent.y, width: parent.width, height: parent.height };
		// In a frame (as in the grid): a sibling of a framed card, or a child of a card whose children are
		// all framed, goes in that frame (not in a group), below its cards; the frame grows, nothing moves.
		const stored = this.levels.some((l) => l.parent === parent.id) ? this.storedLevel(parent.id) : null;
		let frame = 0;
		if (stored) {
			const kids = this.kidsOf(parent.id);
			if (kind === "sibling") frame = frameOf(stored, id);
			else if (kids.length && kids.every((c) => frameOf(stored, c) > 0)) frame = frameOf(stored, kids[kids.length - 1]!);
		}
		const frameCards = (f: string | null) => (frame ? kidsNow(f).filter((b) => frameOf(stored!, b.id) === frame) : []);
		const belowFrame = (f: string | null, per: number): { x: number; y: number } | null => {
			const cards = frameCards(f);
			if (!cards.length) return null;
			return { x: Math.min(...cards.map((b) => b.x)), y: Math.max(...cards.map((b) => b.y + b.height)) + 24 * k * per };
		};
		const { x, y } = belowFrame(null, 1) ?? (kind === "child" ? childAt(self, kidsNow(null), size, 1) : siblingAt(pBox, self, kidsNow(null), size, 1).pos);
		const card = randomId();
		const round = (v: number) => (k >= 1 ? Math.round(v) : v);
		mutate(this.ctx, this.canvas, () => {
			const dx = x + width / 2 - (parent.x + parent.width / 2);
			const dy = y + height / 2 - (parent.y + parent.height / 2);
			const across = Math.abs(dx) * parent.height >= Math.abs(dy) * parent.width;
			const fromSide = across ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "bottom" : "top";
			const opposite = { top: "bottom", bottom: "top", left: "right", right: "left" } as const;
			// The connector looks like the one into the card it was made from.
			const like = [...this.canvas.edges.values()].find((e) => e.to.node.id === id);
			const look = like ? (like.getData() as Record<string, unknown>) : {};
			const style = kind === "sibling" ? { ...(look.color ? { color: look.color } : {}), ...(look["x-opc"] ? { "x-opc": look["x-opc"] } : {}) } : {};
			this.canvas.importData({ nodes: [{ id: card, type: "text", text: "", x: round(x), y: round(y), width, height, ...(k !== 1 ? { "x-opc": { v: 1, cardScale: k } } : {}) } as never], edges: [{ id: randomId(), fromNode: parent.id, fromSide, toNode: card, toSide: opposite[fromSide], ...style } as never] }, false);
			const made = this.canvas.nodes.get(card);
			if (!made) return;
			copyCardStyle(this.ctx, node, made, true, true);
			// From a card placed deep (or with the view deep): the same place, exactly, in that frame.
			const f = this.ctx.data.node(node).get().cardFrame ?? this.cam.f ?? "";
			if (f) {
				const placeIn = (n: CanvasNodeLike) => this.placeIn(n, f);
				const src = placeIn(node);
				const per = scaleBetween("", f);
				const w = made.width * per;
				const h = made.height * per;
				const kids = kidsNow(f).filter((b) => b.id !== card);
				const lsize = { width: w, height: h };
				const at = belowFrame(f, per) ?? (kind === "child" ? childAt({ id, ...this.boxOf(src) }, kids, lsize, per) : siblingAt({ id: parent.id, ...this.boxOf(placeIn(parent)) }, { id, ...this.boxOf(src) }, kids, lsize, per).pos);
				this.storeCard(made, f, { x: at.x, y: at.y, w, h });
			} else if (frame) this.clearOfOthers(made, 24 * k);
			else if (kind === "sibling") {
				// The later siblings (and their branches) move along to make room, as on the board.
				const pos = makeSiblingRoom(this.canvas, parent, node, size, 24 * k);
				made.moveTo({ x: round(pos.x), y: round(pos.y) });
			} else this.clearOfOthers(made, 24 * k);
			recordChild(this.ctx, this.canvas, parent, made, kind === "sibling" ? id : null);
			if (kind === "child" && !f && !frame) this.copyBeside(node, [made]);
			if (frame) this.saveLevel(parent.id, intoFrame(this.storedLevel(parent.id), [card], frame, `n-${card}`));
			else if (kind === "sibling" && stored) this.saveLevel(parent.id, besideOf(this.storedLevel(parent.id), id, [card], this.kidsOf(parent.id), this.groupedSide(parent.id, id) ?? "bottom"));
		});
		this.sel = new Set([card]);
		this.boardChanged();
		this.draw();
		this.startEdit(card, true);
	}

	/** The copy of `mother` beside her children, if she has one. */
	private copyOfMother(mother: string): CanvasNodeLike | null {
		for (const n of this.canvas.nodes.values()) {
			const x = this.ctx.data.node(n).get();
			if (x.motherCopy && x.ghostOf === mother) return n;
		}
		return null;
	}

	/**
	 * The first child of a card inside a group or frame (setting, on by default, 11 Dec): a copy of
	 * the mother where the child would go, the child (children) moved right beside it, so it shows
	 * which card of the group they belong to. The copy is outside the hierarchy (no connector of its
	 * own; the paper draws hers through it). Called inside the change that made the children.
	 */
	private copyBeside(mother: CanvasNodeLike, kids: CanvasNodeLike[]): void {
		if (!(this.ctx.settings as { motherCopy?: boolean }).motherCopy || !kids.length) return;
		if (nodeType(mother) === "group" || this.ctx.data.node(mother).get().kind) return;
		if (!this.boxes.some((b) => b.cards.includes(mother.id)) || this.copyOfMother(mother.id)) return;
		// Placed deep (own frame): where its children are is kept in that frame; left as it is.
		if (this.ctx.data.node(mother).get().cardFrame || kids.some((n) => this.ctx.data.node(n).get().cardFrame)) return;
		const k = this.ctx.data.node(mother).get().cardScale ?? 1;
		const gap = 24 * k;
		const dir = growthOf(this.canvas, mother);
		const rtl = canvasDirection(this.canvas) === "rtl";
		const back = dir === "left" || ((dir === "up" || dir === "down") && rtl);
		const minX = Math.min(...kids.map((n) => n.x));
		const maxX = Math.max(...kids.map((n) => n.x + n.width));
		const top = Math.min(...kids.map((n) => n.y));
		const w = mother.width;
		const h = mother.height;
		// Where the children began, they move along by its width.
		const at = { x: back ? maxX - w : minX, y: top };
		// As far from it as a child from its mother (the map's spacing), so later children line up with it.
		const shift = (w + 80 * k) * (back ? -1 : 1);
		const data = mother.getData() as unknown as Record<string, unknown>;
		const look = { ...((data["x-opc"] as Record<string, unknown> | undefined) ?? {}) };
		for (const key of ["cardFrame", "cardPos", "cardAt", "collapsed", "anchor", "linkSign", "paperCard", "ghostOf", "locked", "header", "mapDir", "mapHang", "innerOf", "edgeAt"]) delete look[key];
		const id = randomId();
		const round = (v: number) => (k >= 1 ? Math.round(v) : v);
		for (const n of kids) n.moveAndResize({ x: round(n.x + shift), y: n.y, width: n.width, height: n.height });
		this.canvas.importData({ nodes: [{ ...data, id, x: round(at.x), y: round(at.y), width: w, height: h, "x-opc": { ...look, v: 1, ghostOf: mother.id, motherCopy: true } }] as never, edges: [] }, false);
		const copy = this.canvas.nodes.get(id);
		if (!copy) return;
		this.clearOfOthers(copy, gap);
		// Moved clear of other cards: its children stay right beside it.
		const dx = copy.x - round(at.x);
		const dy = copy.y - round(at.y);
		if (dx || dy) for (const n of kids) n.moveAndResize({ x: round(n.x + dx), y: round(n.y + dy), width: n.width, height: n.height });
	}

	/**
	 * After Auto layout: each copy of a mother goes back right before her children, and her children
	 * (with their branches) move along to make room for it, the way the map grows. Copies already in
	 * place stay. One undo step.
	 */
	/**
	 * After auto layout: a map that came out past the edges of its sheet is moved back onto it as a
	 * whole (12 Dec: the layout grew a map out of the page). Bigger than the sheet, it starts at the
	 * sheet's start corner. Copies of mothers go with it; link signs go back onto the edge after.
	 */
	keepInSheets(moved: readonly CanvasNodeLike[]): void {
		if (this.destroyed || this.canvas.readonly) return;
		const pages = pagesHost.api;
		const byPage = new Map<string, CanvasNodeLike[]>();
		const ids = new Set(moved.map((n) => n.id));
		for (const n of this.canvas.nodes.values()) {
			const x = this.ctx.data.node(n).get();
			// The cards laid out, and the copies of their mothers (placed beside them).
			if (!ids.has(n.id) && !(x.motherCopy && x.ghostOf && ids.has(x.ghostOf))) continue;
			if (x.edgeAt || x.linkSign || x.kind === "ink" || nodeType(n) === "group" || isOffBoard(n)) continue;
			const page = pages?.pageOf(n) ?? "";
			const list = byPage.get(page) ?? [];
			list.push(n);
			byPage.set(page, list);
		}
		const rtl = canvasDirection(this.canvas) === "rtl";
		const work: (() => void)[] = [];
		for (const [page, list] of byPage) {
			const sheets = this.sheetsOfPage(page, 1);
			if (!sheets.length || !list.length) continue;
			const x0 = Math.min(...list.map((n) => n.x));
			const y0 = Math.min(...list.map((n) => n.y));
			const x1 = Math.max(...list.map((n) => n.x + n.width));
			const y1 = Math.max(...list.map((n) => n.y + n.height));
			// The sheet the map is mostly on (else the nearest one).
			let sheet = sheets[0]!;
			let best = -Infinity;
			for (const sh of sheets) {
				const ox = Math.min(x1, sh.x + sh.width) - Math.max(x0, sh.x);
				const oy = Math.min(y1, sh.y + sh.height) - Math.max(y0, sh.y);
				const score = ox > 0 && oy > 0 ? ox * oy : -Math.hypot((x0 + x1) / 2 - (sh.x + sh.width / 2), (y0 + y1) / 2 - (sh.y + sh.height / 2));
				if (score > best) (best = score, (sheet = sh));
			}
			const k = Math.min(...list.map((n) => this.ctx.data.node(n).get().cardScale ?? 1));
			const m = Math.min(40 * k, sheet.width / 20, sheet.height / 20);
			const fit = (lo: number, hi: number, start: number, size: number, fromEnd: boolean): number => {
				if (hi - lo + 2 * m > size) return fromEnd ? start + size - m - hi : start + m - lo;
				if (lo < start + m) return start + m - lo;
				if (hi > start + size - m) return start + size - m - hi;
				return 0;
			};
			const dx = fit(x0, x1, sheet.x, sheet.width, rtl);
			const dy = fit(y0, y1, sheet.y, sheet.height, false);
			if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
			logTrace("paper: map kept on its sheet", `${list.length} cards`, `moved ${Math.round(dx)},${Math.round(dy)}`);
			work.push(() => {
				for (const n of list) n.moveTo({ x: k >= 1 ? Math.round(n.x + dx) : n.x + dx, y: k >= 1 ? Math.round(n.y + dy) : n.y + dy });
			});
		}
		if (!work.length) return;
		mutate(this.ctx, this.canvas, () => {
			for (const w of work) w();
		});
		this.boardChanged();
	}

	/** A card's text measured on the paper's real card (see CardLayer.measure), or null. */
	measureShown(node: CanvasNodeLike): ShownText | null {
		if (this.destroyed || nodeType(node) !== "text") return null;
		const k = this.ctx.data.node(node).get().cardScale ?? 1;
		return this.cardLayer.measure(node, node.width / k, node.height / k);
	}

	/** The cards of each group and frame (for auto layout, which moves each as one block). */
	rigidBlocks(): string[][] {
		if (this.destroyed) return [];
		if (this.modelDirty) this.build();
		return this.boxes.filter((b) => !b.folded).map((b) => [...b.cards]);
	}

	placeCopies(): void {
		if (this.destroyed || this.canvas.readonly) return;
		const work: (() => void)[] = [];
		for (const n of this.canvas.nodes.values()) {
			const x = this.ctx.data.node(n).get();
			const mother = x.motherCopy && x.ghostOf ? this.canvas.nodes.get(x.ghostOf) : undefined;
			if (!mother) continue;
			const kids = this.kidsOf(mother.id).map((id) => this.canvas.nodes.get(id)).filter((k): k is CanvasNodeLike => !!k && k !== n);
			if (!kids.length) continue;
			const k = this.ctx.data.node(mother).get().cardScale ?? 1;
			const gap = 80 * k;
			const dir = growthOf(this.canvas, mother);
			const minX = Math.min(...kids.map((c) => c.x));
			const maxX = Math.max(...kids.map((c) => c.x + c.width));
			const minY = Math.min(...kids.map((c) => c.y));
			const maxY = Math.max(...kids.map((c) => c.y + c.height));
			const at = dir === "left" ? { x: maxX - n.width, y: minY } : dir === "down" ? { x: minX, y: minY } : dir === "up" ? { x: minX, y: maxY - n.height } : { x: minX, y: minY };
			const want = dir === "left" ? { x: maxX + gap, y: minY } : dir === "down" ? { x: minX, y: minY - gap - n.height } : dir === "up" ? { x: minX, y: maxY + gap } : { x: minX - gap - n.width, y: minY };
			if (Math.abs(n.x - want.x) < 2 && Math.abs(n.y - want.y) < 2) continue;
			const shift = dir === "left" ? { x: -(n.width + gap), y: 0 } : dir === "down" ? { x: 0, y: n.height + gap } : dir === "up" ? { x: 0, y: -(n.height + gap) } : { x: n.width + gap, y: 0 };
			// Her children and everything below them.
			const branch = new Set<string>();
			const walk = (id: string) => {
				for (const c of this.kidsOf(id)) if (!branch.has(c) && c !== mother.id) (branch.add(c), walk(c));
			};
			walk(mother.id);
			branch.delete(n.id);
			work.push(() => {
				for (const id of branch) {
					const b = this.canvas.nodes.get(id);
					if (b) b.moveTo({ x: Math.round(b.x + shift.x), y: Math.round(b.y + shift.y) });
				}
				n.moveTo({ x: Math.round(at.x), y: Math.round(at.y) });
			});
		}
		if (!work.length) return;
		mutate(this.ctx, this.canvas, () => {
			for (const w of work) w();
		});
		this.boardChanged();
	}

	/** A sibling of a card with no mother: a new card of the same look beside it (no connector), then edited. */
	private addLooseSibling(node: CanvasNodeLike): void {
		const k = this.ctx.data.node(node).get().cardScale ?? 1;
		const rtl = canvasDirection(this.canvas) === "rtl";
		const gap = 24 * k;
		const card = randomId();
		const x = rtl ? node.x - node.width - gap : node.x + node.width + gap;
		mutate(this.ctx, this.canvas, () => {
			this.canvas.importData({ nodes: [{ id: card, type: "text", text: "", x, y: node.y, width: node.width, height: 60 * k, ...(k !== 1 ? { "x-opc": { v: 1, cardScale: k } } : {}) } as never], edges: [] }, false);
			const made = this.canvas.nodes.get(card);
			if (!made) return;
			copyCardStyle(this.ctx, node, made, true, true);
			const f = this.ctx.data.node(node).get().cardFrame ?? "";
			if (f) {
				const b = this.boxOf(this.placeIn(node, f));
				const per = scaleBetween("", f);
				this.storeCard(made, f, { x: rtl ? b.x - made.width * per - gap * per : b.x + b.width + gap * per, y: b.y, w: made.width * per, h: made.height * per });
			} else this.clearOfOthers(made, gap);
		});
		this.sel = new Set([card]);
		this.boardChanged();
		this.draw();
		this.startEdit(card, true);
	}

	/**
	 * Blocks dragged from a note or the drawer over the paper: the same choices as for a card
	 * (Child, Sibling, Group with this) around the card under the finger; elsewhere a card of its own there.
	 */
	spotAt(clientX: number, clientY: number): ViewSpot | null {
		if (this.destroyed || !this.el.isConnected || !this.el.getClientRects().length) return null;
		// Asked again right after "hide": the choices stay (they are kept while the finger heads to one).
		if (this.zoneHide) this.el.win.cancelAnimationFrame(this.zoneHide);
		this.zoneHide = 0;
		const hit = this.el.doc.elementFromPoint(clientX, clientY);
		if (!hit || !this.el.contains(hit) || hit.closest(".opc-paper-bar, .opc-ink-toolbar, .opc-drawing-toolbar, .opc-paper-sel-bar")) return null;
		const place = noteBlocksHost.place;
		const hide = () => {
			if (this.zoneHide) return;
			this.zoneHide = this.el.win.requestAnimationFrame(() => {
				this.zoneHide = 0;
				this.clearDropZone();
			});
		};
		if (this.locked || !place) return { show: () => {}, hide, drop: () => false };
		// Schema mode (16 Dec 15:49): blocks from the drawer or a note get the same indicators as a
		// card dragged on the paper, and land the same way.
		if (this.schemaOn) {
			this.schemaZone(new Set(), clientX, clientY);
			const pick = this.schemaPick;
			const at = this.toBoard(clientX, clientY);
			const local = this.toLocal(clientX, clientY);
			const hideSchema = () => {
				if (this.zoneHide) return;
				this.zoneHide = this.el.win.requestAnimationFrame(() => {
					this.zoneHide = 0;
					this.clearSchemaZone();
				});
			};
			return {
				show: () => {},
				hide: hideSchema,
				drop: (items) => {
					this.clearSchemaZone();
					if (!this.dropBlocks(items, null, at, local)) return false;
					const ids = [...this.sel];
					if (pick && ids.length) {
						this.localFor = null;
						if (this.modelDirty) this.build();
						this.localize();
						this.applySchemaDrop(pick, ids);
					} else logTrace("schema: blocks dropped freely", ids.join(","));
					return true;
				},
			};
		}
		this.trackZone(clientX, clientY, new Set());
		const zone = this.dropZone ? { ...this.dropZone } : null;
		const at = this.toBoard(clientX, clientY);
		const local = this.toLocal(clientX, clientY);
		return {
			show: () => {},
			hide,
			drop: (items) => {
				this.clearDropZone();
				return this.dropBlocks(items, zone?.pick ? zone : null, at, local);
			},
		};
	}

	/** Cards for dropped blocks: a child or sibling of the card (or grouped with it), else where they were dropped. */
	private dropBlocks(items: readonly DropItem[], zone: { target: string; pick: DropPick | null } | null, at: { x: number; y: number }, local: { x: number; y: number }): boolean {
		const place = noteBlocksHost.place;
		if (!place || !items.length) return false;
		const target = zone ? this.canvas.nodes.get(zone.target) : undefined;
		// Deep in the paper (the card it goes to, or the view): placed exactly in that frame.
		const deep = (target ? this.ctx.data.node(target).get().cardFrame : undefined) ?? this.cam.f ?? "";
		const per = deep ? scaleBetween("", deep) : 1;
		const camF = this.cam.f ?? "";
		const k = target ? (this.ctx.data.node(target).get().cardScale ?? 1) : inkBucket(InfinitePaper.zoomIn(this.cam, ""));
		const tops: CanvasNodeLike[] = [];
		const all: CanvasNodeLike[] = [];
		const ok = mutate(this.ctx, this.canvas, () => {
			let prev: CanvasNodeLike | null = null;
			for (const item of items) {
				const kind: "child" | "sibling" = zone?.pick === "child" ? "child" : "sibling";
				const anchor = prev ?? target ?? null;
				const before = new Set(this.canvas.nodes.keys());
				const made = place(this.canvas, item, anchor && (prev || target) ? { kind: prev ? "sibling" : kind, node: anchor } : null, at);
				const top = made[0];
				if (!top) continue;
				// Close to the card (a child where its map grows, a sibling after it), at its scale and in its look.
				const from = prev ?? target;
				const childOf = !prev && kind === "child";
				const besideIn = (f: string | null): { x: number; y: number } | null => {
					if (!from) return null;
					const per = f === null ? 1 : scaleBetween("", f);
					const box = (n: CanvasNodeLike): TBox => (f === null ? { id: n.id, x: n.x, y: n.y, width: n.width, height: n.height } : { id: n.id, ...this.boxOf(this.placeIn(n, f)) });
					const size = { width: top.width * k * per, height: top.height * k * per };
					const owner = childOf ? from : (this.canvas.nodes.get(this.parentOfCard(from.id) ?? "") ?? null);
					const kids = owner ? this.kidsOf(owner.id).filter((id) => before.has(id)).map((id) => this.canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n).map(box) : [];
					if (childOf) return childPosition(box(from), kids, size, growthOf(this.canvas, from), { main: 80 * k * per, cross: 24 * k * per });
					if (owner) return siblingSlot(box(owner), box(from), kids, size, canvasDirection(this.canvas) === "rtl", 24 * k * per).pos;
					const fb = box(from);
					return { x: fb.x, y: fb.y + fb.height + 24 * k * per };
				};
				const near = besideIn(null);
				const x = near?.x ?? at.x;
				const y = near?.y ?? at.y;
				const ox = top.x;
				const oy = top.y;
				if (deep) {
					const there = besideIn(deep);
					const p = there ?? (deep === camF ? local : convert(camF, local.x, local.y, deep));
					const lx = p.x;
					const ly = p.y;
				for (const n of made) {
						const box = { x: lx + (n.x - ox) * k * per, y: ly + (n.y - oy) * k * per, w: n.width * k * per, h: n.height * k * per };
						if (k !== 1 && nodeType(n) !== "group") this.ctx.data.node(n).set({ cardScale: (this.ctx.data.node(n).get().cardScale ?? 1) * k });
						if (target) copyCardStyle(this.ctx, target, n, true, true);
					else betterDefaultsHost.api?.styleNew(n);
						this.storeCard(n, deep, box);
					}
					this.textSized(made, target ?? null);
					all.push(...made);
					tops.push(top);
					prev = top;
					continue;
				}
				for (const n of made) {
					const nx = x + (n.x - ox) * k;
					const ny = y + (n.y - oy) * k;
					const w0 = n.width;
					const h0 = n.height;
					if (k !== 1 && nodeType(n) !== "group") this.ctx.data.node(n).set({ cardScale: (this.ctx.data.node(n).get().cardScale ?? 1) * k });
					n.moveAndResize({ x: k >= 1 ? Math.round(nx) : nx, y: k >= 1 ? Math.round(ny) : ny, width: w0 * k, height: h0 * k });
					if (target) copyCardStyle(this.ctx, target, n, true, true);
					else betterDefaultsHost.api?.styleNew(n);
				}
				this.textSized(made, target ?? null);
				all.push(...made);
				this.clearOfOthers(top, 24 * k);
				tops.push(top);
				prev = top;
			}
			// Grouped with the card, or beside it in its frame and group.
			const parent = target ? this.parentOfCard(target.id) : null;
			if (target && parent && tops.length) {
				const ids = tops.map((n) => n.id);
				if (zone?.pick === "group") this.saveLevel(parent, groupWith(this.storedLevel(parent), this.kidsOf(parent), target.id, ids, `g-${Date.now().toString(36)}`));
				else if (zone?.pick === "sibling" && this.levels.some((l) => l.parent === parent)) this.saveLevel(parent, besideOf(this.storedLevel(parent), target.id, ids, this.kidsOf(parent), this.groupedSide(parent, target.id) ?? "bottom"));
			}
		});
		if (!ok || !tops.length) return false;
		this.sel = new Set(tops.map((n) => n.id));
		this.boardChanged();
		this.settleText(all);
		return true;
	}

	/**
	 * Cards that joined a card (dropped on it, from the drawer): sized to their text as on the board,
	 * wrapping at the max width (in their own scale). Text cards without a size mode take the card's
	 * one, else the one new cards start in. Run inside the caller's undo step; `settleText` after it.
	 */
	private textSized(nodes: readonly CanvasNodeLike[], like: CanvasNodeLike | null): void {
		const keys = ["autoResize", "autoWidth", "autoFit", "autoWrap"] as const;
		const likeExtra = like && nodeType(like) === "text" ? this.ctx.data.node(like).get() : null;
		for (const n of nodes) {
			if (nodeType(n) !== "text") continue;
			const data = this.ctx.data.node(n);
			const extra = data.get();
			if (extra.kind === "ink" || extra.drawingCard || extra.sticky) continue;
			let patch: Partial<OpcNode> = {};
			if (!extra.autoResize && !extra.autoWidth && !extra.autoFit) {
				if (likeExtra && (likeExtra.autoResize || likeExtra.autoWidth || likeExtra.autoFit)) for (const k of keys) patch[k] = likeExtra[k] as never;
				else patch = { ...(autoResizeHost.api?.newCardPatch() ?? { autoWidth: true, autoWrap: true }) };
			}
			// Growing sideways stops at the max width, as on the board's new cards.
			if ((patch.autoWidth ?? extra.autoWidth) && !(patch.autoWrap ?? extra.autoWrap)) patch.autoWrap = true;
			if (extra.sizedByHand) patch.sizedByHand = undefined;
			if (Object.keys(patch).length) data.set(patch);
		}
	}

	/** Gives the cards their size to their text now (the board under the paper may not draw them), then redraws. */
	private settleText(nodes: readonly CanvasNodeLike[]): void {
		if (!nodes.length) return;
		void autoResizeHost.api?.settle(this.canvas, nodes).then(
			() => !this.destroyed && this.boardChanged(),
			() => undefined,
		);
	}

	private boxOf(b: { x: number; y: number; w: number; h: number }): { x: number; y: number; width: number; height: number } {
		return { x: b.x, y: b.y, width: b.w, height: b.h };
	}

	/** Moves a card down until it covers no other card (drawings and groups do not count). */
	private clearOfOthers(n: CanvasNodeLike, gap: number): void {
		let y = n.y;
		for (let step = 0; step < 60; step++) {
			let below: number | null = null;
			for (const o of this.canvas.nodes.values()) {
				if (o === n || nodeType(o) === "group" || isOffBoard(o) || this.ctx.data.node(o).get().kind === "ink") continue;
				if (n.x < o.x + o.width && n.x + n.width > o.x && y < o.y + o.height && y + n.height > o.y) below = Math.max(below ?? -Infinity, o.y + o.height + gap);
			}
			if (below === null) break;
			y = below;
		}
		if (y !== n.y) n.moveAndResize({ x: n.x, y, width: n.width, height: n.height });
	}

	/** Stores a card's frames and groups (inside an undo step). */
	private saveLevel(parent: string, level: Level): void {
		const root = this.ctx.data.root(this.canvas);
		const layouts = { ...(root.get().tocLayouts ?? {}) };
		layouts[parent] = level.arr;
		const frames = { ...(root.get().tocFrames ?? {}) };
		if (Object.keys(level.frames).length) frames[parent] = level.frames;
		else delete frames[parent];
		root.set({ tocLayouts: layouts, tocFrames: Object.keys(frames).length ? frames : undefined });
		this.fitNames();
	}

	/**
	 * Named groups keep their box on the board (the grid's name card: a group whose label is the
	 * name) around their cards where they stand on the paper. Run inside the caller's undo step.
	 */
	/** The frame a card's children are laid out in: its own when placed deep, else its first deep child's, else the board. */
	private frameOfLevel(parent: string): string {
		const mother = this.canvas.nodes.get(parent);
		const own = mother ? this.ctx.data.node(mother).get().cardFrame : undefined;
		if (own) return own;
		for (const id of this.kidsOf(parent)) {
			const n = this.canvas.nodes.get(id);
			const f = n ? this.ctx.data.node(n).get().cardFrame : undefined;
			if (f) return f;
		}
		return "";
	}

	private fitNames(): void {
		const root = this.ctx.data.root(this.canvas).get();
		for (const [parent, arr] of Object.entries(root.tocLayouts ?? {})) {
			if (!namedGroups(arr).size || !this.canvas.nodes.has(parent)) continue;
			const level = levelOf(arr, root.tocFrames?.[parent], this.kidsOf(parent), this.look().perRow);
			const ff = this.frameOfLevel(parent);
			const per = ff ? scaleBetween("", ff) : 1;
			const rect = (id: string) => {
				const n = this.canvas.nodes.get(id);
				if (!n || isOffBoard(n)) return null;
				const p = this.placeIn(n, ff);
				return { ...p, s: (this.ctx.data.node(n).get().cardScale ?? 1) * per };
			};
			for (const b of boxesOf(parent, level, rect, this.growOf)) {
				const box = b.kind === "group" ? nameBox(this.canvas, b.style.card) : null;
				if (!box) continue;
				if (ff) this.storeCard(box, ff, { x: b.x, y: b.y, w: b.w, h: b.h });
				else if (Math.abs(box.x - b.x) > 0.5 || Math.abs(box.y - b.y) > 0.5 || Math.abs(box.width - b.w) > 0.5 || Math.abs(box.height - b.h) > 0.5) box.moveAndResize({ x: b.x, y: b.y, width: b.w, height: b.h });
			}
		}
	}

	/**
	 * The grid's order of a card's children read from the paper: in each frame, blocks (a card or a
	 * group) whose middles are level form a row, rows from top to bottom, each from left to right.
	 * The frames and groups stay as they are. Run inside the caller's undo step.
	 */
	private orderFromPaper(parent: string): void {
		const level = this.storedLevel(parent);
		const ff = this.frameOfLevel(parent);
		const box = (b: TocBlock) => {
			let x0 = Infinity;
			let y0 = Infinity;
			let x1 = -Infinity;
			let y1 = -Infinity;
			for (const id of cardsOf(b.tree)) {
				const n = this.canvas.nodes.get(id);
				if (!n) continue;
				const p = this.placeIn(n, ff);
				x0 = Math.min(x0, p.x);
				y0 = Math.min(y0, p.y);
				x1 = Math.max(x1, p.x + p.w);
				y1 = Math.max(y1, p.y + p.h);
			}
			return Number.isFinite(x0) ? { x0, y0, x1, y1 } : null;
		};
		const frames = new Map<number, { b: TocBlock; r: { x0: number; y0: number; x1: number; y1: number } }[]>();
		const lost: TocBlock[] = [];
		for (const row of level.arr.rows) {
			const f = rowFrame(row, level.frames);
			for (const b of row) {
				const r = box(b);
				if (!r) lost.push(b);
				else frames.set(f, [...(frames.get(f) ?? []), { b, r }]);
			}
		}
		const rows: TocBlock[][] = [];
		for (const f of [...frames.keys()].sort((a, b) => a - b)) {
			const list = frames.get(f)!.sort((a, b) => a.r.y0 - b.r.y0);
			let cur: typeof list = [];
			let bottom = -Infinity;
			for (const it of list) {
				const mid = (it.r.y0 + it.r.y1) / 2;
				if (cur.length && mid > bottom) {
					rows.push(cur.sort((a, b) => a.r.x0 - b.r.x0).map((v) => v.b));
					cur = [];
				}
				cur.push(it);
				bottom = cur.length === 1 ? it.r.y1 : Math.max(bottom, it.r.y1);
			}
			if (cur.length) rows.push(cur.sort((a, b) => a.r.x0 - b.r.x0).map((v) => v.b));
		}
		if (lost.length) rows.push(lost);
		const next = { rows };
		if (JSON.stringify(next) === JSON.stringify(level.arr)) return;
		this.saveLevel(parent, { arr: next, frames: level.frames });
	}

	/**
	 * Arranges a card's children as the grid shows them: each frame's rows and groups in order,
	 * the frames one under another beside the card (frame 0, its plain children, first). One undo step.
	 */
	arrangeFrames(parent: string): void {
		const mother = this.canvas.nodes.get(parent);
		if (!mother || this.locked) return;
		const level = this.storedLevel(parent);
		const byFrame = new Map<number, TocBlock[][]>();
		for (const row of level.arr.rows) {
			const f = rowFrame(row, level.frames);
			byFrame.set(f, [...(byFrame.get(f) ?? []), row]);
		}
		if (!byFrame.size) return;
		const tree = (t: TocTree): string | GridTree => (typeof t === "string" ? t : { dir: t.dir, items: t.items.map(tree), ...(t.group ? { box: t.group.id } : {}) });
		const block = (b: TocBlock): string | GridTree => {
			const inner = tree(b.tree);
			if (!isGroup(b) || b.stack) return inner;
			return typeof inner === "string" ? { dir: "col", items: [inner], box: b.id } : { ...inner, box: b.id };
		};
		// Deep in the paper: laid out exactly in the mother's frame (or the frame its children are in).
		const ff = this.frameOfLevel(parent);
		const per = ff ? scaleBetween("", ff) : 1;
		const mb = this.placeIn(mother, ff);
		const ms = (this.ctx.data.node(mother).get().cardScale ?? 1) * per;
		let y = mb.y;
		const x = mb.x + mb.w + 120 * ms;
		const moves = new Map<string, { x: number; y: number }>();
		const boxes = new Map<string, { x: number; y: number; w: number; h: number }>();
		for (const f of [...byFrame.keys()].sort((a, b) => a - b)) {
			const rows = byFrame.get(f)!;
			const cells = rows.flatMap((r) => r.flatMap((b) => cardsOf(b.tree)));
			const nodes = cells.map((id) => this.canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n);
			if (!nodes.length) continue;
			// Laid out in the cards' own units (gaps and margins scale with them).
			for (const n of nodes) boxes.set(n.id, this.placeIn(n, ff));
			const s = Math.min(...nodes.map((n) => (this.ctx.data.node(n).get().cardScale ?? 1) * per)) || 1;
			const sizes = new Map(nodes.map((n) => [n.id, { width: boxes.get(n.id)!.w / s, height: boxes.get(n.id)!.h / s }]));
			const grid: GridTree = { dir: "col", items: rows.map((r) => ({ dir: "row" as const, items: r.map(block) })) };
			const padX = f ? FRAME_PAD : 0;
			const padY = f ? FRAME_PAD + FRAME_HEAD : 0;
			const rects = gridRects(grid, sizes, { x: 0, y: 0 });
			let bottom = 0;
			for (const id of cells) {
				const r = rects.get(id);
				if (!r) continue;
				moves.set(id, { x: x + (padX + r.x) * s, y: y + (padY + r.y) * s });
				bottom = Math.max(bottom, r.y + r.height);
			}
			y += (padY + bottom + (f ? FRAME_PAD : 0) + 48) * s;
		}
		mutate(this.ctx, this.canvas, () => {
			for (const [id, at] of moves) {
				const n = this.canvas.nodes.get(id);
				const b = boxes.get(id);
				if (!n || !b) continue;
				if (ff) {
					if (Math.abs(b.x - at.x) > 1e-9 * b.w || Math.abs(b.y - at.y) > 1e-9 * b.h) this.storeCard(n, ff, { x: at.x, y: at.y, w: b.w, h: b.h });
				} else if (Math.abs(n.x - at.x) > 0.01 || Math.abs(n.y - at.y) > 0.01) n.moveAndResize({ x: at.x, y: at.y, width: n.width, height: n.height });
			}
			this.fitNames();
		});
		this.boardChanged();
	}

	/** Gives a group a name (the grid's named group: a level of the hierarchy), or edits it. One undo step. */
	private nameGroupBox(box: PaperBox): void {
		const t = this.ctx.t;
		const named = nameBox(this.canvas, box.style.card);
		new NameModal(this.app, t(named ? "namedGroups.rename" : "namedGroups.nameGroup"), t("namedGroups.rename"), named ? nameOf(named) : "", t("infinitePaper.card.save"), (name) => {
			const label = name.trim() || namedGroupsHost.defaultName();
			mutate(this.ctx, this.canvas, () => {
				if (named) return setName(named, label);
				const cells = box.cards.map((id) => this.canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n);
				const made = createNameBox(this.canvas, cells, label);
				if (!made) return;
				const at = this.storedLevel(box.parent);
				this.saveLevel(box.parent, { arr: setGroupName(at.arr, box.id, made.id), frames: at.frames });
			});
			this.boardChanged();
		}).open();
	}

	/**
	 * The selection's menu (long press, More): the paper's groups and sub-groups whose cards are all
	 * picked can be made real groups at once (named groups: a canvas group around their cards).
	 */
	groupsMenu(menu: Menu): void {
		if (this.locked || this.destroyed || !namedGroupsHost.enabled) return;
		const picked = new Set([...this.sel, ...[...this.canvas.selection].map((i) => i.id)]);
		const boxes = this.boxes.filter((b) => b.kind === "group" && !nameBox(this.canvas, b.style.card) && b.cards.length > 0 && b.cards.every((id) => picked.has(id)));
		if (!boxes.length) return;
		menu.addItem((i) =>
			i
				.setSection("action")
				.setTitle(this.ctx.t("infinitePaper.groups.makeReal", { count: String(boxes.length) }))
				.setIcon("group")
				.onClick(() => this.nameBoxes(boxes)),
		);
	}

	/** Each of these groups gets its canvas group (a name of its own, the default one). One undo step. */
	private nameBoxes(boxes: readonly PaperBox[]): void {
		// Sub-groups first: the group around them is made after, so it holds their boxes too.
		const order = [...boxes].sort((a, b) => b.depth - a.depth || a.cards.length - b.cards.length);
		mutate(this.ctx, this.canvas, () => {
			for (const box of order) {
				const cells = box.cards.map((id) => this.canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n);
				const made = createNameBox(this.canvas, cells, namedGroupsHost.defaultName());
				if (!made) continue;
				const at = this.storedLevel(box.parent);
				this.saveLevel(box.parent, { arr: setGroupName(at.arr, box.id, made.id), frames: at.frames });
			}
		});
		new Notice(this.ctx.t("infinitePaper.groups.madeReal", { count: String(order.length) }));
		this.boardChanged();
	}

	/** Takes a group's name away (its box goes, the cards stay). One undo step. */
	private unnameGroupBox(box: PaperBox): void {
		const named = nameBox(this.canvas, box.style.card);
		mutate(this.ctx, this.canvas, () => {
			const at = this.storedLevel(box.parent);
			this.saveLevel(box.parent, { arr: setGroupName(at.arr, box.id, undefined), frames: at.frames });
			if (named) this.canvas.removeNode(named);
		});
		this.boardChanged();
	}

	/** The level of `parent` as stored now, fitted to its children. */
	/** The side a sibling of `target` goes on inside its group (null: `target` is in no group). */
	private groupedSide(parent: string, target: string): Side | null {
		const block = this.storedLevel(parent).arr.rows.flat().find((b) => cardsOf(b.tree).includes(target));
		if (!block || !(isGroup(block) || typeof block.tree !== "string")) return null;
		const tn = this.canvas.nodes.get(target);
		const pn = this.canvas.nodes.get(parent);
		const dir = tn && pn ? directionBetween(pn, tn) : "right";
		if (dir === "right" || dir === "left") return "bottom";
		return canvasDirection(this.canvas) === "rtl" ? "left" : "right";
	}

	private storedLevel(parent: string): Level {
		const root = this.ctx.data.root(this.canvas).get();
		return levelOf(root.tocLayouts?.[parent], root.tocFrames?.[parent], this.kidsOf(parent), this.look().perRow);
	}

	/** While cards are dragged: the card under the finger shows the choices (child, sibling, group). */
	private updateDropZone(press: NonNullable<InfinitePaper["press"]>, clientX: number, clientY: number): void {
		const moving = new Set((press.drag ?? []).map((c) => c.id));
		if (!moving.size || press.box || this.locked) return this.clearDropZone();
		if (this.schemaOn) return this.schemaZone(moving, clientX, clientY);
		this.trackZone(clientX, clientY, moving);
	}

	/** The choices for what is dragged over (clientX, clientY): around the card under it, or on a connector. */
	private trackZone(clientX: number, clientY: number, moving: ReadonlySet<string>): void {
		if (this.modelDirty) this.build();
		this.localize();
		const r = this.el.getBoundingClientRect();
		const x = clientX - r.left;
		const y = clientY - r.top;
		// Still near the card and its choices: the choice under the finger (the choices stay put).
		// A group's bars cover the whole group: a card in it under the finger shows its own choices.
		const inBox = this.dropZone?.box ? this.cardUnder(clientX, clientY, moving) : null;
		if (inBox) return this.showZone(inBox);
		if (this.dropZone && !this.dropZone.edge) {
			const hit = [...this.zoneEl.querySelectorAll<HTMLElement>(".opc-paper-zone")];
			const slack = 6;
			let pick: DropPick | null = null;
			let minX = Infinity;
			let minY = Infinity;
			let maxX = -Infinity;
			let maxY = -Infinity;
			for (const el of [...hit, this.zoneEl.querySelector<HTMLElement>(".opc-paper-zone-card")]) {
				if (!el) continue;
				const bx = el.getBoundingClientRect();
				minX = Math.min(minX, bx.left);
				minY = Math.min(minY, bx.top);
				maxX = Math.max(maxX, bx.right);
				maxY = Math.max(maxY, bx.bottom);
				if (el.dataset.pick && clientX >= bx.left - slack && clientX <= bx.right + slack && clientY >= bx.top - slack && clientY <= bx.bottom + slack) pick = el.dataset.pick as DropPick;
			}
			const near = 24;
			if (clientX >= minX - near && clientX <= maxX + near && clientY >= minY - near && clientY <= maxY + near) {
				if (pick === "group") {
					if (this.groupSince?.target !== this.dropZone.target) this.groupSince = { target: this.dropZone.target, t: performance.now() };
				} else this.groupSince = null;
				this.dropZone.pick = pick;
				for (const el of hit) el.toggleClass("is-active", el.dataset.pick === pick);
				return;
			}
		}
		const target = this.cardUnder(clientX, clientY, moving);
		if (target) return this.showZone(target);
		// Inside a group or sub-group, off its cards: bars just outside its sides (as the grid's drop
		// lines) put the card there, outside it: beside a sub-group in its group, beside a group in its frame.
		const gb = this.groupBoxAt(clientX, clientY, moving);
		if (gb) return this.showBoxZone(gb, moving);
		// Over a connector: a sibling of the card it leads to; on a right-angled piece, hanging from that point.
		const edge = this.edgeAt(clientX, clientY);
		const e = edge ? this.canvas.edges.get(edge) : undefined;
		if (e && !moving.has(e.to.node.id) && !moving.has(e.from.node.id)) {
			const hang = this.hangAt(e.id, clientX, clientY);
			this.dropZone = { target: e.to.node.id, pick: "sibling", edge: true, ...(hang ? { hang } : {}) };
			return this.edgePill(x, y, hang ? "infinitePaper.drop.hang" : "infinitePaper.drop.sibling", hang);
		}
		// In the empty gap between two siblings (one above the other, or side by side): a sibling there.
		const gap = this.gapAt(clientX, clientY, moving);
		if (gap) {
			this.dropZone = { target: gap, pick: "sibling", edge: true };
			return this.edgePill(x, y, "infinitePaper.drop.sibling", null);
		}
		this.clearDropZone();
	}

	/** The innermost group or sub-group around a point on screen (not one that only holds what is dragged). */
	private groupBoxAt(clientX: number, clientY: number, moving: ReadonlySet<string>): PaperBox | null {
		const p = this.toLocal(clientX, clientY);
		const near = 12 / this.cam.z;
		let best: PaperBox | null = null;
		for (const b of this.boxes) {
			if (b.kind !== "group" || b.folded) continue;
			if (b.cards.every((id) => moving.has(id))) continue;
			// Fluid groups follow the dragged card: only its own group while it is held (rigid) counts.
			if (!this.held && b.cards.some((id) => moving.has(id))) continue;
			if (p.x < b.x - near || p.y < b.y - near || p.x > b.x + b.w + near || p.y > b.y + b.h + near) continue;
			if (!best || b.depth > best.depth || b.w * b.h < best.w * best.h) best = b;
		}
		return best;
	}

	/** The bars round a group or sub-group: let go on one and the card goes just outside it on that side. */
	private showBoxZone(b: PaperBox, moving: ReadonlySet<string>): void {
		const anchor = b.cards.find((id) => !moving.has(id));
		if (!anchor) return this.clearDropZone();
		if (this.dropZone?.box === b.id) return;
		this.dropZone = { target: anchor, pick: null, edge: false, box: b.id };
		this.zoneEl.empty();
		const r = this.mid();
		const z = this.cam.z;
		const x = (b.x - this.cam.cx) * z + r.x;
		const y = (b.y - this.cam.cy) * z + r.y;
		const w = b.w * z;
		const h = b.h * z;
		const outline = this.zoneEl.createDiv({ cls: "opc-paper-zone-card" });
		outline.setCssStyles({ left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
		const thick = 14;
		const gap = 4;
		const t = this.ctx.t;
		for (const side of PLACE_SIDES) {
			const across = side === "left" || side === "right";
			const len = Math.max(36, (across ? h : w) * 0.6);
			const el = this.zoneEl.createDiv({ cls: `opc-paper-zone opc-paper-place is-${side}`, attr: { "data-pick": `box-${side}`, "aria-label": t(b.depth > 0 ? "infinitePaper.drop.besideSub" : "infinitePaper.drop.besideGroup") } });
			const bx = side === "left" ? x - gap - thick : side === "right" ? x + w + gap : x + w / 2 - len / 2;
			const by = side === "top" ? y - gap - thick : side === "bottom" ? y + h + gap : y + h / 2 - len / 2;
			el.setCssStyles({ left: `${bx}px`, top: `${by}px`, width: `${across ? thick : len}px`, height: `${across ? len : thick}px` });
		}
	}

	/** The choice shown beside the finger over a connector or a gap (and the point a branch would hang from). */
	private edgePill(x: number, y: number, key: "infinitePaper.drop.hang" | "infinitePaper.drop.sibling", hang: PaperHang | null): void {
		this.zoneEl.empty();
		const el = this.zoneEl.createDiv({ cls: "opc-paper-zone is-active is-edge", attr: { "data-pick": "sibling" } });
		setIcon(el.createSpan(), hang ? "git-branch-plus" : "list-plus");
		el.createSpan({ text: this.ctx.t(key) });
		el.setCssStyles({ left: `${x + 18}px`, top: `${y - PICK_H - 12}px` });
		if (hang) {
			const f = this.cam.f ?? "";
			const p = f ? convert("", hang.at.x, hang.at.y, f) : hang.at;
			const [q] = this.toScreen([p]);
			const dot = this.zoneEl.createDiv({ cls: "opc-paper-hang-dot" });
			dot.setCssStyles({ left: `${q!.x}px`, top: `${q!.y}px` });
		}
	}

	/** The point of a right-angled piece of connector `id` under the finger, where a branch would hang. */
	private hangAt(id: string, clientX: number, clientY: number): PaperHang | null {
		const ne = this.nativeEdges.find((v) => v.id === id);
		const pts = ne?.points;
		if (!ne || !pts || pts.length < 3) return null;
		const p = this.toBoard(clientX, clientY);
		let best = -1;
		let bestD = Infinity;
		for (let i = 0; i + 1 < pts.length; i++) {
			const a = pts[i]!;
			const b = pts[i + 1]!;
			const d = segDist(p.x, p.y, a, b);
			if (d < bestD) {
				bestD = d;
				best = i;
			}
		}
		const a = pts[best]!;
		const b = pts[best + 1]!;
		const len = Math.hypot(b.x - a.x, b.y - a.y);
		if (!len) return null;
		const flatY = Math.abs(b.y - a.y) <= len * 1e-3;
		const flatX = Math.abs(b.x - a.x) <= len * 1e-3;
		if (!flatX && !flatY) return null;
		const t = Math.max(0.02, Math.min(0.98, flatY ? (p.x - a.x) / (b.x - a.x) : (p.y - a.y) / (b.y - a.y)));
		const at = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
		const segs = pts.length - 1;
		return { edge: id, on: ne.to, before: pts.slice(1, best + 1), at, across: flatY, t, ...(segs === 3 ? { piece: best as 0 | 1 | 2 } : {}) };
	}

	/** The card a drop in the empty gap between two of a card's children goes beside (one of the two), if any. */
	private gapAt(clientX: number, clientY: number, skip: ReadonlySet<string>): string | null {
		const p = this.toLocal(clientX, clientY);
		const parents = new Map<string, string>();
		for (const e of this.canvas.edges.values()) if (e.to.node.id !== e.from.node.id) parents.set(e.to.node.id, e.from.node.id);
		const r = this.el.getBoundingClientRect();
		const z = this.cam.z;
		const m = this.mid();
		const shown = this.cards.filter((c) => {
			if (c.group || c.link || skip.has(c.id) || !parents.has(c.id)) return false;
			const sx = (c.x - this.cam.cx) * z + m.x;
			const sy = (c.y - this.cam.cy) * z + m.y;
			return sx < r.width && sy < r.height && sx + c.w * z > 0 && sy + c.h * z > 0;
		});
		const groups = new Map<string, PaperCard[]>();
		for (const c of shown) {
			const k = parents.get(c.id)!;
			groups.set(k, [...(groups.get(k) ?? []), c]);
		}
		// The closest pair around the finger: one above the other (their columns overlap) or side by side.
		let best: { id: string; gap: number } | null = null;
		for (const kids of groups.values()) {
			if (kids.length < 2) continue;
			for (const a of kids)
				for (const b of kids) {
					if (a === b) continue;
					if (a.x <= b.x + b.w && b.x <= a.x + a.w && p.y > a.y + a.h && p.y < b.y && p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x + a.w, b.x + b.w)) {
						const gap = b.y - (a.y + a.h);
						if (!best || gap < best.gap) best = { id: a.id, gap };
					}
					if (a.y <= b.y + b.h && b.y <= a.y + a.h && p.x > a.x + a.w && p.x < b.x && p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y + a.h, b.y + b.h)) {
						const gap = b.x - (a.x + a.w);
						if (!best || gap < best.gap) best = { id: a.id, gap };
					}
				}
		}
		return best?.id ?? null;
	}

	/** The card under a point on screen, leaving out `skip`. */
	private cardUnder(clientX: number, clientY: number, skip: ReadonlySet<string>): string | null {
		const p = this.toLocal(clientX, clientY);
		for (let i = this.cards.length - 1; i >= 0; i--) {
			const c = this.cards[i]!;
			if (c.group || c.link || skip.has(c.id) || p.x < c.x || p.y < c.y || p.x > c.x + c.w || p.y > c.y + c.h) continue;
			return c.id;
		}
		return null;
	}

	/** The three choices around the card `target`, close to it: Child below, Sibling beside, Group on it (screen-sized, kept in view). */
	private showZone(target: string): void {
		if (this.dropZone?.target === target && !this.dropZone.edge && !this.dropZone.box) return;
		const c = this.cards.find((v) => v.id === target);
		if (!c) return this.clearDropZone();
		this.dropZone = { target, pick: null, edge: false };
		this.zoneEl.empty();
		const b = this.screenBox(c);
		const { w, h } = this.size;
		const outline = this.zoneEl.createDiv({ cls: "opc-paper-zone-card" });
		outline.setCssStyles({ left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });
		const gap = 8;
		// Child the way the map grows, Sibling across it (11 Dec: in a map growing right, Child sat below and Sibling beside: inverted).
		const tn = this.canvas.nodes.get(target);
		const grow = tn ? growthOf(this.canvas, tn) : "right";
		const right = { x: b.x + b.w + gap, y: b.y + b.h / 2 - PICK_H / 2 };
		const left = { x: b.x - gap - PICK_W, y: b.y + b.h / 2 - PICK_H / 2 };
		const below = { x: b.x + b.w / 2 - PICK_W / 2, y: b.y + b.h + gap };
		const above = { x: b.x + b.w / 2 - PICK_W / 2, y: b.y - PICK_H - gap };
		const at: Record<"child" | "sibling" | "group", { x: number; y: number }> = {
			child: grow === "right" ? right : grow === "left" ? left : grow === "up" ? above : below,
			sibling: grow === "down" || grow === "up" ? (canvasDirection(this.canvas) === "rtl" ? left : right) : below,
			group: { x: b.x + b.w / 2 - PICK_W / 2, y: b.y + b.h / 2 - PICK_H / 2 },
		};
		// A card too small for the choice on it: Group goes above it.
		if (b.h < PICK_H + 8 || b.w < PICK_W) at.group = { x: b.x + b.w / 2 - PICK_W / 2, y: b.y - PICK_H - gap };
		// In a frame (and its groups): bars along the card's sides put the card right there, beside it
		// inside its group or sub-group, as the grid's drop line does.
		const up = this.parentOfCard(target);
		if (up && this.levels.some((l) => l.parent === up)) {
			const t = this.ctx.t;
			const thick = Math.max(10, Math.min(16, Math.min(b.w, b.h) / 4));
			for (const side of PLACE_SIDES) {
				const across = side === "left" || side === "right";
				const len = Math.max(28, (across ? b.h : b.w) * 0.6);
				const el = this.zoneEl.createDiv({ cls: `opc-paper-zone opc-paper-place is-${side}`, attr: { "data-pick": `place-${side}`, "aria-label": t("infinitePaper.drop.place") } });
				const x = side === "left" ? b.x : side === "right" ? b.x + b.w - thick : b.x + b.w / 2 - len / 2;
				const y = side === "top" ? b.y : side === "bottom" ? b.y + b.h - thick : b.y + b.h / 2 - len / 2;
				el.setCssStyles({ left: `${x}px`, top: `${y}px`, width: `${across ? thick : len}px`, height: `${across ? len : thick}px` });
			}
		}
		for (const d of DROP_PICKS) {
			const el = this.zoneEl.createDiv({ cls: `opc-paper-zone is-${d.pick}`, attr: { "data-pick": d.pick } });
			setIcon(el.createSpan(), d.icon);
			el.createSpan({ text: this.ctx.t(d.key) });
			const p = at[d.pick];
			// As wide as its words ("Group with this" was cut short); centered where it was placed.
			el.setCssStyles({ minWidth: `${PICK_W}px`, height: `${PICK_H}px` });
			const pw = Math.max(PICK_W, el.offsetWidth);
			const x = d.pick === "sibling" ? p.x : p.x + PICK_W / 2 - pw / 2;
			el.setCssStyles({ left: `${Math.max(4, Math.min(w - pw - 4, x))}px`, top: `${Math.max(4, Math.min(h - PICK_H - 4, p.y))}px` });
		}
	}

	private clearDropZone(): void {
		this.clearSchemaZone();
		if (!this.dropZone && !this.zoneEl?.childElementCount) return;
		this.dropZone = null;
		this.zoneEl?.empty();
	}

	/**
	 * `id` hangs from a point of a right-angled piece of its parent's connector: its own connector
	 * runs along that one up to the point, then straight across the piece to the card, as the map
	 * draws a hanging branch (the map keeps it as `mapHang`). Run inside the caller's undo step.
	 */
	private hangFrom(parent: CanvasNodeLike, id: string, hang: PaperHang): void {
		const n = this.canvas.nodes.get(id);
		const e = [...this.canvas.edges.values()].find((v) => v.from.node.id === parent.id && v.to.node.id === id);
		const along = this.canvas.edges.get(hang.edge);
		if (!n || !e || !along) return;
		const cx = n.x + n.width / 2;
		const cy = n.y + n.height / 2;
		const h = hang.at;
		const pts: { x: number; y: number }[] = [...hang.before, h];
		let toSide: "top" | "bottom" | "left" | "right";
		if (hang.across) {
			// A level piece: down (or up) from the point, then over to the card's middle.
			toSide = cy >= h.y ? "top" : "bottom";
			const end = toSide === "top" ? n.y : n.y + n.height;
			if (Math.abs(cx - h.x) > 1) {
				const m = (h.y + end) / 2;
				pts.push({ x: h.x, y: m }, { x: cx, y: m });
			}
		} else {
			toSide = cx >= h.x ? "left" : "right";
			const end = toSide === "left" ? n.x : n.x + n.width;
			if (Math.abs(cy - h.y) > 1) {
				const m = (h.x + end) / 2;
				pts.push({ x: m, y: h.y }, { x: m, y: cy });
			}
		}
		const data = e.getData() as Record<string, unknown>;
		if (data.fromSide !== along.from.side || data.toSide !== toSide) e.setData({ ...data, fromSide: along.from.side, toSide } as never);
		this.ctx.data.edge(e).set({ waypoints: pts.map((q) => [q.x, q.y] as [number, number]) });
		this.ctx.data.node(n).set({ mapHang: hang.piece !== undefined ? { on: hang.on, piece: hang.piece, t: hang.t } : undefined });
	}

	/** The size new cards start with (settings: default card size; "Use this look for new cards" sets it, 16 Dec 17:08). */
	private newSize(): { w: number; h: number } {
		const d = this.canvas.config?.defaultTextNodeDimensions;
		return { w: d?.width || 260, h: d?.height || 60 };
	}

	/** Free cards dropped on "Group with this" of a free card: under it, then a group round them all. One undo step. */
	private boxFreeCards(target: CanvasNodeLike, ids: string[]): void {
		const k = this.ctx.data.node(target).get().cardScale ?? 1;
		const gap = 24 * k;
		const pad = 30 * k;
		const nodes = ids.map((id) => this.canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n && nodeType(n) !== "group" && this.ctx.data.node(n).get().kind !== "ink");
		if (!nodes.length) return;
		mutate(this.ctx, this.canvas, () => {
			let y = target.y + target.height + gap;
			for (const n of nodes) {
				n.moveAndResize({ x: target.x, y, width: n.width, height: n.height });
				this.clearOfOthers(n, gap);
				y = n.y + n.height + gap;
			}
			const all = [target, ...nodes];
			const x0 = Math.min(...all.map((n) => n.x)) - pad;
			const y0 = Math.min(...all.map((n) => n.y)) - pad;
			const x1 = Math.max(...all.map((n) => n.x + n.width)) + pad;
			const y1 = Math.max(...all.map((n) => n.y + n.height)) + pad;
			const id = randomId();
			this.canvas.importData({ nodes: [{ id, type: "group", label: "", x: x0, y: y0, width: x1 - x0, height: y1 - y0 } as never], edges: [] }, false);
		});
		logTrace("paper: free cards boxed together", target.id, ids.join(","));
		this.boardChanged();
	}

	/**
	 * Cards dropped on a choice: a child of `target`, its sibling (in its frame and group), or
	 * grouped with it (out of any frame the two first make a frame). The cards stay where they
	 * were dropped, moved just clear of `target` when they cover it. One undo step.
	 */
	private restructure(pick: DropPick, target: string, ids: string[], byPlace = false, hang?: PaperHang, boxId?: string): void {
		const t = this.ctx.t;
		const targetNode = this.canvas.nodes.get(target);
		if (!targetNode) return;
		const outSide = boxSide(pick);
		const box = outSide && boxId ? this.boxes.find((b) => b.id === boxId) : undefined;
		if (outSide && !box) return;
		const parent = box ? box.parent : pick === "child" ? target : this.parentOfCard(target);
		const parentNode = parent ? this.canvas.nodes.get(parent) : undefined;
		// A sibling of a card in a group or sub-group joins that group, right after the card (below it
		// in a map growing sideways, beside it in one growing up or down), as a card dropped at its edge.
		const side = placeSide(pick) ?? (pick === "sibling" && parent ? this.groupedSide(parent, target) : null);
		// Never under itself or under one of its own branch.
		const below = (id: string): Set<string> => {
			const out = new Set<string>();
			const walk = (k: string) => {
				for (const c of this.kidsOf(k)) if (!out.has(c)) (out.add(c), walk(c));
			};
			walk(id);
			return out;
		};
		const cards = ids.filter((id) => id !== target && id !== parent && this.canvas.nodes.has(id) && !(parent && below(id).has(parent)));
		if (!cards.length) return void new Notice(t("infinitePaper.drop.cannot"));
		if (pick !== "child" && !parentNode && pick === "group") {
			// Two free cards (no card above): they go together in a box of their own, a group round
			// them (16 Dec 17:08: a message said only cards with a card above could be grouped).
			return this.boxFreeCards(targetNode, cards);
		}
		const sized: CanvasNodeLike[] = [];
		mutate(this.ctx, this.canvas, () => {
			// At the scale and text size of the card it joins, sized to its text (wrapping at the max width).
			const tk = this.ctx.data.node(targetNode).get().cardScale ?? 1;
			const tFont = this.ctx.data.node(targetNode).get().fontSize;
			const moved: CanvasNodeLike[] = [];
			// Its look (color, border, background, font) from the card it joins, as a new card made there
			// would have it: a child like the mother's last child (or the mother), the others like the card.
			const lookKids = pick === "child" ? [...this.canvas.edges.values()].filter((e) => e.from.node === targetNode && !cards.includes(e.to.node.id) && nodeType(e.to.node) !== "group").map((e) => e.to.node) : [];
			const lookFrom = lookKids[lookKids.length - 1] ?? targetNode;
			for (const id of cards) {
				const n = this.canvas.nodes.get(id);
				if (!n || nodeType(n) === "group" || this.ctx.data.node(n).get().kind === "ink") continue;
				if (nodeType(n) === "text" && nodeType(lookFrom) === "text") copyCardStyle(this.ctx, lookFrom, n, true, true);
				const data = this.ctx.data.node(n);
				const nk = data.get().cardScale ?? 1;
				if (Math.abs(nk / tk - 1) > 1e-9) {
					const r = tk / nk;
					const w0 = n.width;
					const h0 = n.height;
					data.set({ cardScale: Math.abs(tk - 1) > 1e-9 ? tk : undefined });
					n.moveAndResize({ x: n.x, y: n.y, width: w0 * r, height: h0 * r });
				}
				if (nodeType(n) === "text" && nodeType(targetNode) === "text" && data.get().fontSize !== tFont) data.set({ fontSize: tFont });
				moved.push(n);
			}
			this.textSized(moved, targetNode);
			sized.push(...moved);
			// Right beside the card on that side (one after the other), the cards beyond moved along to make room.
			if (side) this.placeBesideCard(targetNode, cards, side);
			// Just outside the group on that side (on the board; deep in the paper they stay where dropped).
			else if (box && outSide) {
				if (!(this.cam.f ?? "")) this.placeBesideBox(box, cards, outSide, tk);
			}
			// Clear of the card it was dropped on: a child to its side, a sibling or a group mate below it.
			else for (const id of cards) {
				const n = this.canvas.nodes.get(id);
				if (!n) continue;
				const k = this.ctx.data.node(targetNode).get().cardScale ?? 1;
				const gap = 24 * k;
				const over = n.x < targetNode.x + targetNode.width && n.x + n.width > targetNode.x && n.y < targetNode.y + targetNode.height && n.y + n.height > targetNode.y;
				if (over) {
					// The way the map grows there (right-to-left and downward maps too).
					const tn = targetNode;
					const dir = pick === "child" ? growthOf(this.canvas, tn) : parentNode ? directionBetween(parentNode, tn) : "right";
					const across = dir === "right" || dir === "left";
					const rtl = canvasDirection(this.canvas) === "rtl";
					let x = n.x;
					let y = n.y;
					if (pick === "child") {
						if (dir === "right") x = tn.x + tn.width + gap * 3;
						else if (dir === "left") x = tn.x - gap * 3 - n.width;
						else if (dir === "down") y = tn.y + tn.height + gap * 3;
						else y = tn.y - gap * 3 - n.height;
					} else if (across) y = tn.y + tn.height + gap;
					else x = rtl ? tn.x - gap - n.width : tn.x + tn.width + gap;
					n.moveAndResize({ x, y, width: n.width, height: n.height });
					this.clearOfOthers(n, gap);
				}
			}
			for (const id of cards) {
				const before = this.parentOfCard(id);
				if (before === parent) continue;
				// Its connector from the card above it now goes from the new one.
				let style: Record<string, unknown> = {};
				for (const e of [...this.canvas.edges.values()]) {
					if (e.to.node.id !== id || e.from.node.id !== before) continue;
					const data = e.getData() as Record<string, unknown>;
					style = { ...(data.color ? { color: data.color } : {}), ...(data["x-opc"] ? { "x-opc": data["x-opc"] } : {}) };
					this.canvas.removeEdge(e);
				}
				if (parentNode) {
					const n = this.canvas.nodes.get(id)!;
					const dx = n.x + n.width / 2 - (parentNode.x + parentNode.width / 2);
					const dy = n.y + n.height / 2 - (parentNode.y + parentNode.height / 2);
					const across = Math.abs(dx) * parentNode.height >= Math.abs(dy) * parentNode.width;
					const fromSide = across ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "bottom" : "top";
					const opposite = { top: "bottom", bottom: "top", left: "right", right: "left" } as const;
					this.canvas.importData({ nodes: [], edges: [{ id: randomId(), fromNode: parentNode.id, fromSide, toNode: id, toSide: opposite[fromSide], ...style } as never] }, false);
				}
				if (before) {
					const lv = this.storedLevel(before);
					if (this.levels.some((l) => l.parent === before)) this.saveLevel(before, without(lv, [id]));
				}
			}
			let prev: string | null = pick === "child" ? null : target;
			for (const id of cards) {
				const n = this.canvas.nodes.get(id);
				if (n && parentNode) recordChild(this.ctx, this.canvas, parentNode, n, prev);
				prev = id;
			}
			// Dropped on a connector or in a gap between siblings: its place among them is where it was dropped.
			if (byPlace && parentNode) for (const id of cards) {
				const n = this.canvas.nodes.get(id);
				if (n) recordHandMove(this.ctx, this.canvas, parentNode, n);
			}
			// On a right-angled piece: the first card hangs from that point, the others follow it as siblings.
			if (hang && parentNode && cards[0]) this.hangFrom(parentNode, cards[0], hang);
			// Dropped on Child of a card in a group: a copy of the mother beside them, as for a child made with +.
			if (pick === "child" && parentNode && !(this.cam.f ?? "")) this.copyBeside(parentNode, cards.map((id) => this.canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n && nodeType(n) !== "group"));
			if (!parent) return;
			const level = this.storedLevel(parent);
			const kids = this.kidsOf(parent);
			if (box && outSide) this.saveLevel(parent, placeByBox(level, kids, box, cards, outSide, `o-${Date.now().toString(36)}`));
			else if (pick === "group") this.saveLevel(parent, groupWith(level, kids, target, cards, `g-${Date.now().toString(36)}`));
			else if (side) this.saveLevel(parent, placeAt(level, kids, target, cards, side, `p-${Date.now().toString(36)}`));
			else if (pick === "sibling" && (frameOf(level, target) || this.levels.some((l) => l.parent === parent))) this.saveLevel(parent, besideOf(level, target, cards));
		});
		this.boardChanged();
		this.settleText(sized);
		// Put exactly there by hand (beside a card, beside a group): the map keeps that place (15 Dec:
		// a card set beside another was moved back below it by the automatic layout).
		if (!placeSide(pick) && !outSide) this.arrangeAgain([target, ...cards]);
	}

	/** `ids` put just outside `box` on `side`, a gap apart, one after the other (board units). */
	private placeBesideBox(box: PaperBox, ids: string[], side: Side, k: number): void {
		const gap = 24 * k;
		let x = side === "right" ? box.x + box.w + gap : side === "left" ? box.x - gap : box.x;
		let y = side === "bottom" ? box.y + box.h + gap : side === "top" ? box.y - gap : box.y;
		for (const id of ids) {
			const n = this.canvas.nodes.get(id);
			if (!n) continue;
			n.moveTo({ x: side === "left" ? x - n.width : x, y: side === "top" ? y - n.height : y });
			if (side === "right" || side === "left") y += n.height + gap;
			else x += n.width + gap;
		}
	}

	/**
	 * `ids` put right beside `target` on `side`, a gap apart (one after the other going out), at the
	 * target's scale. Cards of the same frame standing beyond it on that line move along by the room
	 * taken, so nothing is covered and the rest keep their places. Run inside the caller's undo step.
	 */
	private placeBesideCard(target: CanvasNodeLike, ids: string[], side: Side): void {
		const k = this.ctx.data.node(target).get().cardScale ?? 1;
		const gap = 24 * k;
		const nodes = ids.map((id) => this.canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n);
		if (!nodes.length) return;
		const across = side === "left" || side === "right";
		const room = nodes.reduce((sum, n) => sum + (across ? n.width : n.height) + gap, 0);
		// The cards beside the line: the target's other frame mates (and their branches stay put).
		const up = this.parentOfCard(target.id);
		const moving = new Set(ids);
		const mates = (up ? this.kidsOf(up) : []).filter((id) => id !== target.id && !moving.has(id)).map((id) => this.canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n);
		const band = (n: CanvasNodeLike) => (across ? n.y < target.y + target.height && n.y + n.height > target.y : n.x < target.x + target.width && n.x + n.width > target.x);
		for (const n of mates) {
			if (!band(n)) continue;
			if (side === "right" && n.x >= target.x + target.width) n.moveTo({ x: n.x + room, y: n.y });
			else if (side === "left" && n.x + n.width <= target.x) n.moveTo({ x: n.x - room, y: n.y });
			else if (side === "bottom" && n.y >= target.y + target.height) n.moveTo({ x: n.x, y: n.y + room });
			else if (side === "top" && n.y + n.height <= target.y) n.moveTo({ x: n.x, y: n.y - room });
		}
		let x = side === "right" ? target.x + target.width + gap : side === "left" ? target.x - gap : target.x;
		let y = side === "bottom" ? target.y + target.height + gap : side === "top" ? target.y - gap : target.y;
		for (const n of nodes) {
			const at = { x: side === "left" ? x - n.width : x, y: side === "top" ? y - n.height : y };
			n.moveAndResize({ ...at, width: n.width, height: n.height });
			if (side === "right") x += n.width + gap;
			else if (side === "left") x -= n.width + gap;
			else if (side === "bottom") y += n.height + gap;
			else y -= n.height + gap;
			// Deep in the paper: the same place in the target's frame.
			const f = this.ctx.data.node(target).get().cardFrame;
			if (f) {
				const tb = this.placeIn(target, f);
				const per = scaleBetween("", f);
				this.storeCard(n, f, { x: tb.x + (n.x - target.x) * per, y: tb.y + (n.y - target.y) * per, w: n.width * per, h: n.height * per });
			}
		}
	}

	// ---------- the paper's lasso: cards and strokes at any depth ----------

	/** The divider tool on or off (exclusive: it ends the pen and the lasso). */
	toggleDividing(): void {
		this.dividing = !this.dividing;
		this.divLive = null;
		if (this.dividing) {
			if (this.allPages) this.toggleAllPages();
			this.schema.setPen(null);
			this.lassoOn = false;
			this.picking = false;
			this.linking = false;
			if (this.inking) inkHost.api?.stop(this.canvas);
			new Notice(this.ctx.t("infinitePaper.divider.hint"));
		}
		this.renderBar();
		this.draw();
	}

	/** The frame or group a point (local) is in or on the border of, the innermost; with how close it must be (local units). */
	private divBoxAt(p: { x: number; y: number }, tol: number): PaperBox | null {
		let best: PaperBox | null = null;
		for (const b of this.boxes) {
			if (b.folded || p.x < b.x - tol || p.y < b.y - tol || p.x > b.x + b.w + tol || p.y > b.y + b.h + tol) continue;
			if (!best || b.w * b.h < best.w * best.h) best = b;
		}
		return best;
	}

	/** The dividers of a box, in local units. */
	private dividersOf(b: PaperBox): { x1: number; y1: number; x2: number; y2: number }[] {
		return (this.ctx.data.root(this.canvas).get().paperDividers?.[b.id] ?? []).map((d) => ({ x1: b.x + d.x1 * b.w, y1: b.y + d.y1 * b.h, x2: b.x + d.x2 * b.w, y2: b.y + d.y2 * b.h }));
	}

	/**
	 * The line kept for a stroke from `p0` to `p1` in box `b`: straight across or down (the way it
	 * mostly went), from the border or divider nearest where it began to the one nearest where it
	 * ended. Null when it would join nothing.
	 */
	private divLine(b: PaperBox, p0: { x: number; y: number }, p1: { x: number; y: number }): { x1: number; y1: number; x2: number; y2: number } | null {
		const lines = this.dividersOf(b);
		const across = Math.abs(p1.x - p0.x) >= Math.abs(p1.y - p0.y);
		const pad = Math.min(b.w, b.h) * 0.02;
		// The position along which it runs (kept inside the box), and where it may end: the borders and the dividers it crosses.
		const at = across ? Math.min(b.y + b.h - pad, Math.max(b.y + pad, p0.y)) : Math.min(b.x + b.w - pad, Math.max(b.x + pad, p0.x));
		const stops = across ? [b.x, b.x + b.w] : [b.y, b.y + b.h];
		for (const l of lines) {
			if (across && Math.abs(l.x1 - l.x2) < 1e-9 && at >= Math.min(l.y1, l.y2) && at <= Math.max(l.y1, l.y2)) stops.push(l.x1);
			if (!across && Math.abs(l.y1 - l.y2) < 1e-9 && at >= Math.min(l.x1, l.x2) && at <= Math.max(l.x1, l.x2)) stops.push(l.y1);
		}
		stops.sort((u, v) => u - v);
		const v0 = across ? p0.x : p0.y;
		const v1 = across ? p1.x : p1.y;
		const near = (v: number) => stops.reduce((m, s) => (Math.abs(s - v) < Math.abs(m - v) ? s : m), stops[0]!);
		const a = near(v0);
		let z = near(v1);
		if (z === a) {
			// Ended by the border it began from: the next one the way it went.
			const i = stops.indexOf(a);
			z = v1 >= v0 ? (stops[i + 1] ?? a) : (stops[i - 1] ?? a);
		}
		if (Math.abs(z - a) < 1e-9) return null;
		const f = (x: number, y: number) => ({ x: Math.min(1, Math.max(0, (x - b.x) / b.w)), y: Math.min(1, Math.max(0, (y - b.y) / b.h)) });
		const s = across ? f(a, at) : f(at, a);
		const e = across ? f(z, at) : f(at, z);
		return { x1: s.x, y1: s.y, x2: e.x, y2: e.y };
	}

	/**
	 * A press with the divider tool: in a frame or group, drag to draw a divider (shown as it will
	 * be kept, straight, while the finger moves); a tap on a divider takes it away. Elsewhere the
	 * press moves the view as usual. One undo step each.
	 */
	private divideFrom(e: PointerEvent): void {
		const z = this.cam.z;
		const p0 = this.toLocal(e.clientX, e.clientY);
		const b = this.divBoxAt(p0, 16 / z);
		if (!b) return;
		e.preventDefault();
		e.stopImmediatePropagation();
		const id = e.pointerId;
		const sx = e.clientX;
		const sy = e.clientY;
		const win = this.el.win;
		this.divLive = { box: b.id, line: null };
		const move = (ev: PointerEvent) => {
			if (ev.pointerId !== id || !this.divLive) return;
			const far = Math.hypot(ev.clientX - sx, ev.clientY - sy) > 8;
			this.divLive.line = far ? this.divLine(b, p0, this.toLocal(ev.clientX, ev.clientY)) : null;
			this.draw();
		};
		const end = (ev: PointerEvent) => {
			if (ev.pointerId !== id) return;
			win.removeEventListener("pointermove", move, true);
			win.removeEventListener("pointerup", end, true);
			win.removeEventListener("pointercancel", end, true);
			const live = this.divLive;
			this.divLive = null;
			const far = Math.hypot(ev.clientX - sx, ev.clientY - sy) > 8;
			const root = this.ctx.data.root(this.canvas);
			const all = { ...(root.get().paperDividers ?? {}) };
			const list = [...(all[b.id] ?? [])];
			if (ev.type === "pointerup" && far && live?.line) {
				list.push(live.line);
				all[b.id] = list;
				mutate(this.ctx, this.canvas, () => root.set({ paperDividers: all }));
			} else if (ev.type === "pointerup" && !far) {
				// A tap on a divider: it goes away.
				const p = this.toLocal(ev.clientX, ev.clientY);
				const tol = 12 / z;
				const lines = this.dividersOf(b);
				const i = lines.findIndex((l) => {
					const dx = l.x2 - l.x1;
					const dy = l.y2 - l.y1;
					const t = Math.max(0, Math.min(1, ((p.x - l.x1) * dx + (p.y - l.y1) * dy) / (dx * dx + dy * dy || 1)));
					return Math.hypot(l.x1 + t * dx - p.x, l.y1 + t * dy - p.y) <= tol;
				});
				if (i >= 0) {
					list.splice(i, 1);
					if (list.length) all[b.id] = list;
					else delete all[b.id];
					mutate(this.ctx, this.canvas, () => root.set({ paperDividers: Object.keys(all).length ? all : undefined }));
				}
			}
			this.draw();
		};
		win.addEventListener("pointermove", move, true);
		win.addEventListener("pointerup", end, true);
		win.addEventListener("pointercancel", end, true);
	}

	// ---------- schema mode ----------

	/** A schema pen on (exclusive: it ends the drawing pen, the lasso and the divider tool) or off. */
	setSchemaPen(pen: SchemaPen | null): void {
		if (pen) {
			if (this.allPages) this.toggleAllPages();
			if (this.inking) inkHost.api?.stop(this.canvas);
			this.lassoOn = false;
			this.dividing = false;
			this.divLive = null;
			this.picking = false;
			this.linking = false;
			new Notice(this.ctx.t(`schema.pen.${pen}.hint` as never));
		}
		this.schema.setPen(pen);
		this.renderBar();
	}

	/** Schema mode's buttons on or off (tutorials, commands). */
	setSchemaOn(on: boolean): void {
		if (this.schemaOn === on) return;
		this.schemaOn = on;
		this.host.moved(this.state());
		if (!on) this.schema.setPen(null);
		this.renderBar();
		this.selSig = "\u0000";
		this.draw();
	}

	isSchemaOn(): boolean {
		return this.schemaOn;
	}

	/** Automatic schema mode, for tutorials and tests: a drop choice applied to cards, a palette symbol placed at a board point, a symbol selected. */
	schemaDrop(ids: string[], opt: DropOption): void {
		this.applySchemaDrop(opt, ids);
	}

	schemaPlace(kind: SymbolKind, preset: string | null, at: { x: number; y: number }): boolean {
		const r = this.el.getBoundingClientRect();
		const m = this.mid();
		this.schema.ghostAt(kind, preset, r.left + m.x + (at.x - this.cam.cx) * this.cam.z, r.top + m.y + (at.y - this.cam.cy) * this.cam.z);
		return this.schema.ghostDrop();
	}

	schemaSelect(id: string | null): void {
		this.schema.select(id);
	}

	/** Schema mode's automatic placing for these cards (tutorials). */
	schemaAuto(kind: SchemaAuto, ids: string[]): void {
		this.schema.auto(kind, ids);
	}

	// ---------- schema mode, automatic (15 Dec 21:00) ----------

	/** The indicators while cards are dragged in schema mode: round the card under the finger, or on the border of a box. */
	private schemaZone(moving: ReadonlySet<string>, clientX: number, clientY: number): void {
		if (this.modelDirty) this.build();
		this.localize();
		this.showSchemaCursor(clientX, clientY);
		// Standard mode, as the grid (16 Dec): next to a card, a line on its side nearest the finger;
		// let go, the card goes right there, at the usual distance. No choices to aim at.
		// On the "As child" choice next to the guide line (or the portal): that one is taken.
		if (this.schemaStyle() === "standard" && this.schemaHover?.startsWith("beside ")) {
			const pill = this.schemaPillAt(clientX, clientY);
			if (pill) {
				const opt = JSON.parse(pill.dataset.opt!) as DropOption;
				for (const el of Array.from(this.zoneEl.querySelectorAll<HTMLElement>(".opc-schema-zone"))) el.toggleClass("is-active", el === pill);
				if (JSON.stringify(opt) !== JSON.stringify(this.schemaPick)) {
					this.schemaPick = opt;
					this.schema.dropPreview = this.schema.planDrop([...moving], opt)?.placed ?? null;
					this.draw();
				}
				return;
			}
			// Off the choices again: read again what is under the finger (plain beside, or the middle).
			if (this.schemaPick && this.zoneEl.querySelector(".opc-schema-zone.is-active")) {
				this.zoneEl.querySelectorAll(".opc-schema-zone.is-active").forEach((el) => el.removeClass("is-active"));
				this.schemaHover = `${this.schemaHover} off`;
			}
		}
		if (this.schemaStyle() === "standard" && !this.onSchemaPill(clientX, clientY)) {
			const p = this.toLocal(clientX, clientY);
			const st = this.schema.autoState();
			// On the middle of a card (16 Dec 16:43): a box with it, or a child box of it.
			const mid = middleOfCard(st, moving, p);
			if (mid) {
				const key = `beside ${mid} middle`;
				if (key === this.schemaHover) return;
				this.schemaHover = key;
				this.schemaHoverAt = p;
				const opt: DropOption = { kind: "group", target: mid };
				this.schemaPick = opt;
				this.schema.dropPreview = this.schema.planDrop([...moving], opt)?.placed ?? null;
				this.renderMiddleChoices(mid);
				this.draw();
				return;
			}
			const at = besideAt(st, moving, p, 70 / this.cam.z);
			if (at) {
				// Along the side, the card stays where it is let go (as in the grid): the plan follows the finger.
				const opt: DropOption = { kind: "beside", ...at, at: p };
				const placed = this.schema.planDrop([...moving], opt)?.placed ?? null;
				const key = `beside ${at.target} ${at.side} ${placed ? `${Math.round(placed.x)},${Math.round(placed.y)}` : ""}`;
				if (key === this.schemaHover) return;
				this.schemaHover = key;
				this.schemaHoverAt = p;
				this.schemaPick = opt;
				this.schema.dropPreview = placed;
				this.renderBesideGuide(at.target, at.side, p);
				this.draw();
				return;
			}
			if (this.schemaHover?.startsWith("beside ")) this.clearSchemaZone(true);
		}
		// Still on the indicators shown: the one under the finger (they stay put).
		if (this.schemaHover && !this.schemaHover.startsWith("beside ")) {
			const els = [...this.zoneEl.querySelectorAll<HTMLElement>(".opc-schema-zone")];
			let pick: HTMLElement | null = null;
			let near = false;
			// Kept while the finger is on the card or on one of its indicators (a few px round each):
			// off them, what is under the finger is read again (a box border next to the card).
			// (A lit section is no anchor: moving inside a box reads the section, or the line, again.)
			for (const el of [...els, ...this.zoneEl.querySelectorAll<HTMLElement>(".opc-schema-target:not(.is-section)")]) {
				const b = el.getBoundingClientRect();
				const slack = el.dataset.opt ? 3 : 8;
				if (clientX >= b.left - 8 && clientX <= b.right + 8 && clientY >= b.top - 8 && clientY <= b.bottom + 8) near = true;
				if (el.dataset.opt && clientX >= b.left - slack && clientX <= b.right + slack && clientY >= b.top - slack && clientY <= b.bottom + slack) pick = el;
			}
			// Off the border's pills, a card under the finger wins over the border just crossed.
			if (near && !pick && this.schemaHover.includes('"side"')) {
				const h = hoverAt(this.schema.autoState(), moving, this.toLocal(clientX, clientY), 22 / this.cam.z);
				if (h && "card" in h) near = false;
			}
			if (near) {
				for (const el of els) el.toggleClass("is-active", el === pick);
				let opt = pick?.dataset.opt ? (JSON.parse(pick.dataset.opt) as DropOption) : null;
				// Into a section: next to the card nearest to where the finger was (not after the last one).
				if (opt?.kind === "into" && this.schemaHoverAt) opt = { ...opt, near: this.schemaHoverAt };
				if (JSON.stringify(opt) !== JSON.stringify(this.schemaPick)) {
					this.schemaPick = opt;
					this.schema.dropPreview = opt ? (this.schema.planDrop([...moving], opt)?.placed ?? null) : null;
					this.draw();
				}
				return;
			}
		}
		const p = this.toLocal(clientX, clientY);
		const hover = hoverAt(this.schema.autoState(), moving, p, 22 / this.cam.z);
		if (!hover) {
			if (this.schemaHover) this.clearSchemaZone(true);
			return;
		}
		const key = JSON.stringify(hover);
		if (key === this.schemaHover) return;
		this.schemaHover = key;
		this.schemaHoverAt = p;
		this.schemaPick = null;
		this.schema.dropPreview = null;
		this.renderSchemaZone(hover, p, moving);
		this.draw();
	}

	/** The indicators for what is under the finger. Each carries its drop choice. */
	private renderSchemaZone(hover: NonNullable<ReturnType<typeof hoverAt>>, p: { x: number; y: number }, moving: ReadonlySet<string>): void {
		const t = this.ctx.t;
		const z = this.cam.z;
		const m = this.mid();
		const sx = (x: number) => (x - this.cam.cx) * z + m.x;
		const sy = (y: number) => (y - this.cam.cy) * z + m.y;
		this.zoneEl.empty();
		const opts = dropOptions(this.schema.autoState(), hover, moving, this.schemaStyle(), this.canPortal());
		const pill = (opt: DropOption, x: number, y: number, w: number, h: number, icon: string, label: string, cls = "") => {
			const el = this.zoneEl.createDiv({ cls: `opc-schema-zone ${cls}`, attr: { "data-opt": JSON.stringify(opt), "aria-label": label } });
			el.setCssStyles({ left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
			setIcon(el.createSpan({ cls: "opc-schema-zone-icon" }), icon);
			el.createSpan({ cls: "opc-schema-zone-label", text: label });
			return el;
		};
		if ("sections" in hover) {
			// Inside a box: the section under the finger (or the two on each side of a line) lit up,
			// its choices beside the finger: into it, or as its title.
			const two = hover.sections.length === 2;
			const horiz = two && Math.abs(hover.sections[0]!.x - hover.sections[1]!.x) < 1e-6 && hover.sections[0]!.y < hover.sections[1]!.y;
			const PW = 150;
			const PH = 34;
			const fx = sx(p.x);
			const fy = sy(p.y);
			hover.sections.forEach((S, i) => {
				this.zoneEl.createDiv({ cls: "opc-schema-target is-section" }).setCssStyles({ left: `${sx(S.x)}px`, top: `${sy(S.y)}px`, width: `${S.w * z}px`, height: `${S.h * z}px` });
				const mine = opts.filter((o) => (o.kind === "into" || o.kind === "secTitle") && Math.abs(o.at.x - (S.x + S.w / 2)) < 1e-6 && Math.abs(o.at.y - (S.y + S.h / 2)) < 1e-6);
				const title = i === 0 ? opts.find((o) => o.kind === "title") : undefined;
				const list = [...mine, ...(title ? [title] : [])];
				list.forEach((o, k) => {
					const label =
						o.kind === "title" ? t("schema.drop.title") : o.kind === "secTitle" ? t("schema.drop.secTitle") : !two ? t("schema.drop.into") : horiz ? (i === 0 ? t("schema.drop.above") : t("schema.drop.below")) : i === 0 ? t("schema.drop.leftOf") : t("schema.drop.rightOf");
					const icon = o.kind === "title" || o.kind === "secTitle" ? "heading" : !two ? "log-in" : horiz ? (i === 0 ? "arrow-up" : "arrow-down") : i === 0 ? "arrow-left" : "arrow-right";
					let x: number;
					let y: number;
					if (!two) {
						x = fx - PW / 2;
						y = fy - (list.length * (PH + 4)) / 2 + k * (PH + 4);
					} else if (horiz) {
						x = fx - PW - 2 + (k % 2) * (PW + 4);
						y = i === 0 ? fy - 10 - PH * (1 + Math.floor(k / 2)) : fy + 10 + PH * Math.floor(k / 2);
					} else {
						x = i === 0 ? fx - 10 - PW : fx + 10;
						y = fy - PH - 2 + k * (PH + 4);
					}
					pill(o, x, y, PW, PH, icon, label, o.kind === "into" ? "is-inner" : "is-title");
				});
			});
			return;
		}
		if ("card" in hover) {
			const c = this.cards.find((x) => x.id === hover.card);
			if (!c) return;
			const x = sx(c.x);
			const y = sy(c.y);
			const w = c.w * z;
			const h = c.h * z;
			this.zoneEl.createDiv({ cls: "opc-schema-target" }).setCssStyles({ left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
			// The portal: at the card's top-right corner, clear of the side strips.
			const topEnd = x + w / 2 + Math.max(170, w + 20) / 2;
			for (const o of opts) if (o.kind === "portal") pill(o, Math.max(x + w + 76, topEnd + 6), y - 40, 150, 34, "circle-dot", t("schema.drop.portal"), "is-portal");
			if (opts.some((o) => o.kind === "beside")) {
				// Standard indicators: a strip on each side, the card goes right there.
				const T = 70;
				const gap = 6;
				const icons: Record<string, string> = { left: "arrow-left", right: "arrow-right", top: "arrow-up", bottom: "arrow-down" };
				for (const o of opts) {
					if (o.kind !== "beside") continue;
					const label = t(`schema.drop.beside.${o.side}` as never);
					if (o.side === "left" || o.side === "right") {
						const L = Math.max(80, h + 20);
						pill(o, o.side === "left" ? x - gap - T : x + w + gap, y + h / 2 - L / 2, T, L, icons[o.side]!, label, `is-${o.side}`);
					} else {
						const L = Math.max(170, w + 20);
						pill(o, x + w / 2 - L / 2, o.side === "top" ? y - gap - 34 : y + h + gap, L, 34, icons[o.side]!, label, `is-${o.side}`);
					}
				}
				return;
			}
			const gw = Math.min(Math.max(w * 0.7, 96), 150);
			const gh = 34;
			for (const o of opts) if (o.kind === "group") pill(o, x + w / 2 - gw / 2, y + h / 2 - gh - 2, gw, gh, "square-dashed", t("schema.drop.group"), "is-group");
			// A child box of this card (16 Dec 16:43), just under "Box with this".
			for (const o of opts) if (o.kind === "cardBox") pill(o, x + w / 2 - gw / 2, y + h / 2 + 2, gw, gh, "square-arrow-out-down-right", t("schema.drop.childBox"), "is-group");
			const T = 70;
			const gap = 6;
			const icons: Record<string, string> = { left: "arrow-left", right: "arrow-right", top: "arrow-up", bottom: "arrow-down" };
			for (const side of ["left", "right", "top", "bottom"] as const) {
				const child = opts.find((o) => o.kind === "child" && o.side === side)!;
				const sib = opts.find((o) => o.kind === "sibling" && o.side === side)!;
				if (side === "left" || side === "right") {
					const L = Math.max(80, h + 20);
					const bx = side === "left" ? x - gap - T : x + w + gap;
					const by = y + h / 2 - L / 2;
					// Upper half: as a child; lower half: as a sister (15 Dec).
					pill(child, bx, by, T, L / 2 - 1, icons[side]!, t("schema.drop.child"), `is-half is-${side}`);
					pill(sib, bx, by + L / 2 + 1, T, L / 2 - 1, "ellipsis", t("schema.drop.sibling"), `is-half is-${side}`);
				} else {
					const L = Math.max(170, w + 20);
					const bx = x + w / 2 - L / 2;
					const by = side === "top" ? y - gap - 34 : y + h + gap;
					pill(child, bx, by, L / 2 - 1, 34, icons[side]!, t("schema.drop.child"), `is-half is-${side}`);
					pill(sib, bx + L / 2 + 1, by, L / 2 - 1, 34, "ellipsis", t("schema.drop.sibling"), `is-half is-${side}`);
				}
			}
			return;
		}
		const box = this.schema.plain().find((s) => s.kind === "box" && s.id === hover.box);
		if (!box || box.kind !== "box") return;
		const xs = box.pts.map((q) => q.x);
		const ys = box.pts.map((q) => q.y);
		const bx0 = sx(Math.min(...xs));
		const by0 = sy(Math.min(...ys));
		const bx1 = sx(Math.max(...xs));
		const by1 = sy(Math.max(...ys));
		const side = hover.side;
		const across = side === "left" || side === "right";
		// The border lit up; the choices beside the finger along it.
		const line = this.zoneEl.createDiv({ cls: "opc-schema-target is-border" });
		if (across) line.setCssStyles({ left: `${(side === "left" ? bx0 : bx1) - 3}px`, top: `${by0}px`, width: "6px", height: `${by1 - by0}px` });
		else line.setCssStyles({ left: `${bx0}px`, top: `${(side === "top" ? by0 : by1) - 3}px`, width: `${bx1 - bx0}px`, height: "6px" });
		const along = across ? Math.max(by0 + 40, Math.min(by1 - 40, sy(p.y))) : Math.max(bx0 + 80, Math.min(bx1 - 80, sx(p.x)));
		const edge = side === "left" ? bx0 : side === "right" ? bx1 : side === "top" ? by0 : by1;
		const out = side === "left" || side === "top" ? -1 : 1;
		const PW = 128;
		const PH = 34;
		const gap = 8;
		let k = 0;
		for (const o of opts) {
			if (o.kind === "title") {
				pill(o, bx0 + 8, by0 - PH / 2, PW, PH, "heading", t("schema.drop.title"), "is-title");
				continue;
			}
			const label = o.kind === "section" ? t("schema.drop.section") : o.kind === "childBox" ? t("schema.drop.childBox") : t("schema.drop.siblingBox");
			const icon = o.kind === "section" ? "columns-2" : o.kind === "childBox" ? "square-arrow-out-down-right" : "copy";
			// All outside the border, so they never cover the cards inside (a card next to the
			// border stays reachable): the new section first, then the boxes of their own.
			const idx = k++;
			const n = opts.filter((x) => x.kind !== "title").length;
			const lift = side === "top" && opts.some((x) => x.kind === "title") ? PH / 2 + 2 : 0;
			if (across) {
				const px = out > 0 ? edge + gap : edge - gap - PW;
				const py = along - (n * (PH + 2)) / 2 + idx * (PH + 2);
				pill(o, px, py, PW, PH, icon, label, o.kind === "section" ? "is-inner" : "is-outer");
			} else {
				const py = out > 0 ? edge + gap : edge - gap - PH - lift;
				const px = along - (n * (PW + 2)) / 2 + idx * (PW + 2);
				pill(o, px, py, PW, PH, icon, label, o.kind === "section" ? "is-inner" : "is-outer");
			}
		}
	}

	/** The indicator under the finger (a few px round it), if any. */
	private schemaPillAt(clientX: number, clientY: number): HTMLElement | null {
		for (const el of Array.from(this.zoneEl?.querySelectorAll<HTMLElement>(".opc-schema-zone") ?? [])) {
			const b = el.getBoundingClientRect();
			if (el.dataset.opt && clientX >= b.left - 3 && clientX <= b.right + 3 && clientY >= b.top - 3 && clientY <= b.bottom + 3) return el;
		}
		return null;
	}

	private onSchemaPill(clientX: number, clientY: number): boolean {
		return !!this.schemaPillAt(clientX, clientY);
	}

	/** Standard mode: the target card outlined and a thick line on the side the card will take. */
	/** Standard mode, a card dropped on the middle of a card (16 Dec 16:43): a box with it, or a child box of it. */
	private renderMiddleChoices(target: string): void {
		this.zoneEl.empty();
		const c = this.cards.find((x) => x.id === target);
		if (!c) return;
		const t = this.ctx.t;
		const z = this.cam.z;
		const m = this.mid();
		const x = (c.x - this.cam.cx) * z + m.x;
		const y = (c.y - this.cam.cy) * z + m.y;
		const w = c.w * z;
		const h = c.h * z;
		this.zoneEl.createDiv({ cls: "opc-schema-target" }).setCssStyles({ left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
		const gw = 150;
		const gh = 34;
		const pills: [DropOption, string, string][] = [
			[{ kind: "group", target }, "square-dashed", t("schema.drop.group")],
			[{ kind: "cardBox", side: "right", target }, "square-arrow-out-down-right", t("schema.drop.childBox")],
		];
		pills.forEach(([opt, icon, label], i) => {
			const el = this.zoneEl.createDiv({ cls: "opc-schema-zone is-group", attr: { "data-opt": JSON.stringify(opt), "aria-label": label } });
			el.setCssStyles({ left: `${x + w / 2 - gw / 2}px`, top: `${y + h / 2 - gh - 2 + i * (gh + 4)}px`, width: `${gw}px`, height: `${gh}px` });
			setIcon(el.createSpan({ cls: "opc-schema-zone-icon" }), icon);
			el.createSpan({ cls: "opc-schema-zone-label", text: label });
		});
	}

	private renderBesideGuide(target: string, side: "left" | "right" | "top" | "bottom", at?: { x: number; y: number }): void {
		this.zoneEl.empty();
		const c = this.cards.find((x) => x.id === target);
		if (!c) return;
		const z = this.cam.z;
		const m = this.mid();
		const x = (c.x - this.cam.cx) * z + m.x;
		const y = (c.y - this.cam.cy) * z + m.y;
		const w = c.w * z;
		const h = c.h * z;
		this.zoneEl.createDiv({ cls: "opc-schema-target" }).setCssStyles({ left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
		const T = 6;
		const g = 4;
		const line = this.zoneEl.createDiv({ cls: `opc-schema-guide is-${side}`, attr: { "data-target": target, "data-side": side } });
		if (side === "left" || side === "right") line.setCssStyles({ left: `${side === "left" ? x - g - T : x + w + g}px`, top: `${y}px`, width: `${T}px`, height: `${h}px` });
		else line.setCssStyles({ left: `${x}px`, top: `${side === "top" ? y - g - T : y + h + g}px`, width: `${w}px`, height: `${T}px` });
		// "As child" (user, 16 Dec 16:00): just past the line, the card goes right there too, read as a
		// child of this card, with a small arrow between them.
		{
			const opt: DropOption = { kind: "child", side, target, tight: true, ...(at ? { at } : {}) };
			const PW = 118;
			const PH = 30;
			const out = 14;
			const px = side === "left" ? x - g - T - out - PW : side === "right" ? x + w + g + T + out : x + w / 2 - PW / 2;
			const py = side === "top" ? y - g - T - out - PH : side === "bottom" ? y + h + g + T + out : y + h / 2 - PH / 2;
			const el = this.zoneEl.createDiv({ cls: `opc-schema-zone is-child is-${side}`, attr: { "data-opt": JSON.stringify(opt), "aria-label": this.ctx.t("schema.drop.child") } });
			el.setCssStyles({ left: `${px}px`, top: `${py}px`, width: `${PW}px`, height: `${PH}px` });
			setIcon(el.createSpan({ cls: "opc-schema-zone-icon" }), side === "left" ? "arrow-left" : side === "right" ? "arrow-right" : side === "top" ? "arrow-up" : "arrow-down");
			el.createSpan({ cls: "opc-schema-zone-label", text: this.ctx.t("schema.drop.child") });
		}
		// The portal stays offered, at the card's top-right corner.
		if (this.canPortal()) {
			const opt: DropOption = { kind: "portal", target };
			const el = this.zoneEl.createDiv({ cls: "opc-schema-zone is-portal", attr: { "data-opt": JSON.stringify(opt), "aria-label": this.ctx.t("schema.drop.portal") } });
			el.setCssStyles({ left: `${x + w + 76}px`, top: `${y - 40}px`, width: "150px", height: "34px" });
			setIcon(el.createSpan({ cls: "opc-schema-zone-icon" }), "circle-dot");
			el.createSpan({ cls: "opc-schema-zone-label", text: this.ctx.t("schema.drop.portal") });
		}
	}

	private clearSchemaZone(keepCursor = false): void {
		if (!this.schemaHover && !this.schemaPick && !this.schema?.dropPreview && !this.schemaCursor) return;
		this.schemaHover = null;
		this.schemaPick = null;
		if (this.schema.dropPreview) {
			this.schema.dropPreview = null;
			this.request();
		}
		this.schemaHoverAt = null;
		this.zoneEl?.querySelectorAll(".opc-schema-zone, .opc-schema-target, .opc-schema-guide").forEach((el) => el.remove());
		if (!keepCursor) {
			this.schemaCursor?.remove();
			this.schemaCursor = null;
		}
	}

	/** A small mark under the finger while dragging in schema mode: exactly where the drop is read. */
	private showSchemaCursor(clientX: number, clientY: number): void {
		const r = this.el.getBoundingClientRect();
		if (!this.schemaCursor) this.schemaCursor = this.el.createDiv({ cls: "opc-schema-cursor" });
		this.schemaCursor.setCssStyles({ left: `${clientX - r.left}px`, top: `${clientY - r.top}px` });
	}

	/** Applies the drop choice, then checks the cards are where the plan put them (debug log: "schema: drop"). */
	private applySchemaDrop(opt: DropOption, ids: string[]): void {
		if (opt.kind === "portal") return this.schemaPortal(opt.target, ids);
		// Mind map mode (16 Dec 15:49): a child hangs from its card by a real connector, as in the mind map.
		const connect = opt.kind === "child" && !opt.tight && this.schemaStyle() === "map";
		const r = this.schema.drop(ids, connect ? { ...opt, connector: true } : opt);
		if (connect && r && ids[0]) {
			const side = opt.side;
			const target = opt.target;
			mutate(this.ctx, this.canvas, () => {
				const edges = ids.map((id) => ({ id: randomId(), fromNode: target, fromSide: side, toNode: id, toSide: OPPOSITE[side] }));
				this.canvas.importData({ nodes: [], edges: edges as never }, false);
			});
			logTrace("schema: child connector", `${target} -> ${ids.join(",")}`, side);
		}
		this.checkSchemaDrop(r, `${opt.kind}${"side" in opt ? ` ${opt.side}` : ""}`, ids);
	}

	/** The portal can be offered: pages exist and the view is on the board (not deep inside a card). */
	private canPortal(): boolean {
		return !!pagesHost.api && this.sheets.length > 0 && !this.cam.f && !this.locked;
	}

	/**
	 * Portal (user, 15 Dec 21:00): the dropped cards go to a new page. A connector from the target card
	 * runs to a link sign on the nearest edge of its sheet; on the new page the link back leads to them
	 * (the same mechanism as cards taken past the sheet's edge).
	 */
	private schemaPortal(target: string, ids: string[]): void {
		const tn = this.canvas.nodes.get(target);
		if (!tn || !ids.length) return;
		const mid = { x: tn.x + tn.width / 2, y: tn.y + tn.height / 2 };
		const idx = this.sheets.findIndex((s) => mid.x >= s.x && mid.y >= s.y && mid.x <= s.x + s.width && mid.y <= s.y + s.height);
		const sheet = this.sheets[idx];
		if (!sheet) return;
		// The nearest edge, the point on it level with the card.
		const dist: [PaperEdge["fromSide"], number][] = [
			["left", mid.x - sheet.x],
			["right", sheet.x + sheet.width - mid.x],
			["top", mid.y - sheet.y],
			["bottom", sheet.y + sheet.height - mid.y],
		];
		const side = dist.reduce((a, b) => (b[1] < a[1] ? b : a))[0];
		const cross = onEdge(sheet, side, mid);
		mutate(this.ctx, this.canvas, () => {
			const edge = { id: randomId(), fromNode: target, fromSide: side, toNode: ids[0]!, toSide: OPPOSITE[side] };
			this.canvas.importData({ nodes: [], edges: [edge] as never }, false);
		});
		logTrace("schema: portal", `${target} -> ${ids.join(",")}`, `edge ${side}`);
		this.cardsToNewPage(ids, side, cross, idx);
	}

	/** Selected cards side by side at the same level, in a box (or a sub-group inside a box). */
	schemaGroup(ids: string[]): void {
		this.checkSchemaDrop(this.schema.group(ids), "group selection", ids);
	}

	/** After a drop: are the cards where the plan put them? (debug log: "schema: drop"). */
	private checkSchemaDrop(r: DropResult | null, what: string, ids: string[]): void {
		if (!r) {
			logTrace("schema: drop", what, "nothing to do");
			return;
		}
		const win = this.el.win;
		win.requestAnimationFrame(() =>
			win.setTimeout(() => {
				if (this.destroyed) return;
				if (this.modelDirty) this.build();
				this.localize();
				const now = this.schema.autoState().cards;
				const problems = placementProblems(r.moves, now, 1);
				const outline = this.schema.outline();
				const flat = (items: typeof outline, d = 0): string[] => items.flatMap((i) => [`${"-".repeat(d)}${(i.text || "").slice(0, 18)}`, ...flat(i.children, d + 1)]);
				logTrace("schema: drop", what, `${ids.length} card(s), ${r.moves.size - ids.length} moved to make room`, problems.length ? `PLACEMENT PROBLEM: ${problems.join("; ")}` : "placement OK", `outline: ${flat(outline).slice(0, 12).join(" | ")}`);
			}, 60),
		);
	}

	/** The schema bar at the top (15 Dec 21:00): symbols to drag (or tap, then tap the paper), the outline, the pens if kept. */
	private renderSchemaBar(): void {
		const show = this.schemaOn && !this.locked;
		if (!show) {
			this.schemaBarEl?.remove();
			this.schemaBarEl = null;
			this.schemaSelEl?.remove();
			this.schemaSelEl = null;
			return;
		}
		const t = this.ctx.t;
		if (!this.schemaBarEl) {
			this.schemaBarEl = this.el.createDiv({ cls: "opc-schema-bar" });
			// Its presses are its own: the paper must not take (and capture) them.
			this.schemaBarEl.addEventListener("pointerdown", (e) => e.stopPropagation());
		}
		const bar = this.schemaBarEl;
		bar.empty();
		bar.toggleClass("is-low", this.inking);
		// One icon per symbol (user, 16 Dec): drag it and it takes the look of the level where it goes;
		// tap it for its presets (drag one of them, or tap it and then the paper).
		const item = (kind: SymbolKind, icon: string, label: string) => {
			const el = bar.createEl("button", { cls: "clickable-icon opc-schema-item", attr: { "aria-label": label, "data-kind": kind } });
			setIcon(el, icon);
			const armed = this.schemaArmed;
			if (armed && armed.kind === kind) {
				el.addClass("is-armed");
				const pr = armed.preset && armed.preset !== "auto" ? this.schemaPresets().find((p) => p.id === armed.preset) : null;
				if (pr?.color) el.setCssProps({ "--opc-schema-color": pr.color });
			}
			this.paletteDrag(el, kind, "auto", () => this.schemaPresetList(el, kind, label));
		};
		item("box", "square-dashed", t("schema.sym.box"));
		item("bar", "separator-horizontal", t("schema.sym.barAny"));
		item("short", "minus", t("schema.sym.short"));
		item("dots", "ellipsis", t("schema.sym.dots"));
		item("bracket", "brackets", t("schema.sym.bracket"));
		item("arrow", "arrow-down", t("schema.sym.arrow"));
		item("conseq", "arrow-down-to-line", t("schema.sym.conseq"));
		item("brace", "braces", t("schema.sym.brace"));
		item("head", "heading", t("schema.sym.head"));
		bar.createDiv({ cls: "opc-schema-sep" });
		// Which indicators a card dropped on a card shows (user, 16 Dec): a visible switch, with its name.
		const style = this.schemaStyle();
		const sw = bar.createEl("button", { cls: "clickable-icon opc-schema-item opc-schema-style", attr: { "aria-label": t("schema.style.toggle"), "data-style": style } });
		setIcon(sw.createSpan(), style === "map" ? "network" : "layout-grid");
		sw.createSpan({ cls: "opc-schema-style-name", text: style === "map" ? t("schema.style.map") : t("schema.style.standard") });
		sw.addEventListener("click", (e) => {
			e.stopPropagation();
			void Promise.resolve(this.ctx.updateSettings({ schemaDropStyle: style === "map" ? "standard" : "map" } as never)).then(() => this.renderSchemaBar());
		});
		const btn = (icon: string, label: string, run: () => void, active = false) => {
			const el = bar.createEl("button", { cls: "clickable-icon opc-schema-item", attr: { "aria-label": label } });
			setIcon(el, icon);
			if (active) el.addClass("is-armed");
			el.addEventListener("click", (e) => {
				e.stopPropagation();
				run();
			});
		};
		btn("list-tree", t("schema.outline"), () => this.openSchemaOutline());
		if ((this.ctx.settings as { schemaPens?: boolean }).schemaPens) {
			const pen = (pp: SchemaPen, icon: string, key: string) => btn(icon, t(key as never), () => this.setSchemaPen(this.schema.pen === pp ? null : pp), this.schema.pen === pp);
			pen("box", "square-pen", "schema.pen.box");
			pen("sign", "pen-tool", "schema.pen.sign");
			pen("link", "spline", "schema.pen.link");
			pen("erase", "eraser", "schema.pen.erase");
		}
	}

	/** Which indicators a card dropped on a card shows (schema bar toggle, setting schemaDropStyle). */
	private schemaStyle(): DropStyle {
		return (this.ctx.settings as { schemaDropStyle?: DropStyle }).schemaDropStyle === "standard" ? "standard" : "map";
	}

	private schemaPresets(): SchemaPreset[] {
		return (this.ctx.settings as { schemaPresets?: SchemaPreset[] }).schemaPresets ?? [];
	}

	private presetLabel(pr: SchemaPreset): string {
		return this.ctx.t("schema.preset.item", { name: pr.name || "—", level: pr.level ? String(pr.level) : "–" });
	}

	/** A symbol's presets, under its icon: Automatic first. Each can be dragged, or tapped and then the paper tapped. */
	private schemaPresetList(anchor: HTMLElement, kind: SymbolKind, label: string): void {
		const open = this.el.querySelector<HTMLElement>(".opc-schema-presets");
		const was = open?.dataset.kind;
		open?.remove();
		if (was === kind) return;
		const t = this.ctx.t;
		const list = this.el.createDiv({ cls: "opc-schema-presets", attr: { "data-kind": kind, "aria-label": label } });
		list.addEventListener("pointerdown", (e) => e.stopPropagation());
		const r = anchor.getBoundingClientRect();
		const host = this.el.getBoundingClientRect();
		list.setCssStyles({ left: `${r.left - host.left}px`, top: `${r.bottom - host.top + 6}px` });
		const row = (preset: string, text: string, color: string | null, width: number) => {
			const el = list.createEl("button", { cls: "opc-schema-preset", attr: { "data-preset": preset, "aria-label": text } });
			const sw = el.createSpan({ cls: "opc-schema-swatch" });
			if (color) sw.setCssProps({ "--opc-schema-color": color });
			sw.setCssProps({ "--opc-schema-width": `${Math.min(6, width)}px` });
			if (preset === "auto") sw.addClass("is-auto");
			el.createSpan({ text });
			if (this.schemaArmed?.kind === kind && this.schemaArmed.preset === preset) el.addClass("is-armed");
			this.paletteDrag(el, kind, preset, null, () => list.remove());
		};
		row("auto", t("schema.preset.auto"), null, 3);
		for (const pr of this.schemaPresets()) row(pr.id, this.presetLabel(pr), pr.color || null, pr.width);
		// Closes on a press elsewhere.
		const win = this.el.win;
		const away = (e: PointerEvent) => {
			if (list.contains(e.target as Node) || anchor.contains(e.target as Node)) return;
			list.remove();
			win.removeEventListener("pointerdown", away, true);
		};
		win.addEventListener("pointerdown", away, true);
	}

	/**
	 * A palette symbol: drag it onto the paper (shown where it would go). A tap runs `onTap` when
	 * given (the icon: its preset list), else the symbol waits for a tap on the paper.
	 */
	private paletteDrag(el: HTMLElement, kind: SymbolKind, preset: string | null, onTap: (() => void) | null = null, onStart: (() => void) | null = null): void {
		el.addEventListener("pointerdown", (e) => {
			if (e.button > 0) return;
			e.preventDefault();
			e.stopPropagation();
			const id = e.pointerId;
			const sx = e.clientX;
			const sy = e.clientY;
			let dragging = false;
			const win = this.el.win;
			const move = (ev: PointerEvent) => {
				if (ev.pointerId !== id) return;
				if (!dragging && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 8) return;
				if (!dragging) {
					onStart?.();
					this.el.querySelector(".opc-schema-presets")?.remove();
				}
				dragging = true;
				this.showSchemaCursor(ev.clientX, ev.clientY);
				this.schema.ghostAt(kind, preset, ev.clientX, ev.clientY);
			};
			const up = (ev: PointerEvent) => {
				if (ev.pointerId !== id) return;
				win.removeEventListener("pointermove", move, true);
				win.removeEventListener("pointerup", up, true);
				win.removeEventListener("pointercancel", up, true);
				this.schemaCursor?.remove();
				this.schemaCursor = null;
				if (!dragging && onTap) return onTap();
				if (!dragging) {
					// A tap: the symbol waits for a tap on the paper (the way without dragging).
					this.el.querySelector(".opc-schema-presets")?.remove();
					const same = this.schemaArmed?.kind === kind && this.schemaArmed.preset === preset;
					this.schemaArmed = same ? null : { kind, preset };
					if (!same) new Notice(this.ctx.t("schema.symbol.tapHint"));
					this.renderSchemaBar();
					return;
				}
				const r = this.el.getBoundingClientRect();
				const onPaper = ev.type === "pointerup" && ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom && !(this.schemaBarEl?.contains(this.el.doc.elementFromPoint(ev.clientX, ev.clientY)) ?? false);
				if (onPaper) {
					this.schema.ghostAt(kind, preset, ev.clientX, ev.clientY);
					const made = this.schema.ghostDrop();
					logTrace("schema: symbol dragged", kind, preset ?? "", made ? "made" : "fits nowhere");
					if (!made) new Notice(this.ctx.t("schema.symbol.nowhere"));
				} else {
					this.schema.ghost = null;
					this.draw();
				}
			};
			win.addEventListener("pointermove", move, true);
			win.addEventListener("pointerup", up, true);
			win.addEventListener("pointercancel", up, true);
		});
	}

	/** The selected symbol's menu button, beside it. */
	private placeSchemaSel(): void {
		const b = this.schemaOn ? this.schema.selBounds() : null;
		if (!b) {
			this.schemaSelEl?.remove();
			this.schemaSelEl = null;
			return;
		}
		if (!this.schemaSelEl) {
			const el = (this.schemaSelEl = this.el.createEl("button", { cls: "clickable-icon opc-schema-sel", attr: { "aria-label": this.ctx.t("schema.sel.menu") } }));
			setIcon(el, "more-horizontal");
			el.addEventListener("pointerdown", (e) => e.stopPropagation());
			el.addEventListener("click", (e) => {
				e.stopPropagation();
				this.schemaSelMenu(e.clientX, e.clientY);
			});
		}
		const z = this.cam.z;
		const m = this.mid();
		const x = (b.x + b.w - this.cam.cx) * z + m.x;
		const y = (b.y - this.cam.cy) * z + m.y;
		this.schemaSelEl.setCssStyles({ left: `${x + 10}px`, top: `${y - 44}px` });
	}

	private schemaSelMenu(x: number, y: number): void {
		const s = this.schema.selectedShape();
		if (!s) return;
		const t = this.ctx.t;
		const menu = new Menu();
		// Every symbol: the automatic look (its level's preset) or one preset (user, 16 Dec).
		const look = (s as { look?: string }).look;
		menu.addItem((i) => i.setTitle(t("schema.preset.auto")).setIcon("wand-2").setChecked(look === "auto").onClick(() => this.schema.changeSelected({ preset: "auto" })));
		for (const pr of this.schemaPresets())
			menu.addItem((i) =>
				i
					.setTitle(this.presetLabel(pr))
					.setIcon("circle")
					.setChecked(look === pr.id)
					.onClick(() => this.schema.changeSelected({ preset: pr.id })),
			);
		menu.addSeparator();
		if (s.kind === "conseq") menu.addItem((i) => i.setTitle(t("schema.sel.flip")).setIcon("flip-vertical").onClick(() => this.schema.changeSelected("flip")));
		if ("pts" in s && s.pts.length > 2 && s.kind !== "box") menu.addItem((i) => i.setTitle(t("schema.sel.straight")).setIcon("minus").onClick(() => this.schema.changeSelected("straight")));
		menu.addItem((i) => i.setTitle(t("schema.sel.delete")).setIcon("trash-2").onClick(() => this.schema.changeSelected("delete")));
		menu.showAtPosition({ x, y });
	}

	/** The outline of the page shown, in a panel: copy it, or make a note of it. */
	openSchemaOutline(): void {
		new SchemaOutlineModal(this.app, this.ctx, this.schema.outline(), this.canvas.view?.file?.basename ?? "", (i) => (i.card ? this.canvas.nodes.get(i.card)?.text : undefined) ?? i.text, (this.ctx.settings as { schemaDeep?: DeepHeadings }).schemaDeep ?? "callout").open();
	}

	private schemaHost(): import("./schema-tool").SchemaToolHost {
		const settings = () => this.ctx.settings as { schemaConseq?: string; schemaConseqText?: string };
		return {
			el: this.el,
			cam: () => this.cam,
			toLocal: (x, y) => this.toLocal(x, y),
			cards: () => this.cards.filter((c) => !c.group && !c.bare && !c.link && !c.box).map((c) => ({ id: c.id, x: c.x, y: c.y, w: c.w, h: c.h, text: c.text ?? c.label ?? "" })),
			links: () => [...this.canvas.edges.values()].map((e) => ({ from: e.from.node.id, to: e.to.node.id })),
			sheets: () => (this.single ? this.sheets.slice(this.sheetIdx, this.sheetIdx + 1) : this.sheets).map((sh) => ({ x: sh.x, y: sh.y, w: sh.width, h: sh.height })),
			page: () => this.page,
			shapes: () => this.ctx.data.root(this.canvas).get().schema ?? [],
			save: (shapes) => {
				const root = this.ctx.data.root(this.canvas);
				mutate(this.ctx, this.canvas, () => root.set({ schema: shapes.length ? shapes : undefined }));
			},
			redraw: () => this.draw(),
			commit: (moves, shapes) => {
				const root = this.ctx.data.root(this.canvas);
				const f = this.cam.f ?? "";
				const byId = new Map(this.cards.map((c) => [c.id, c]));
				mutate(this.ctx, this.canvas, () => {
					for (const [id, p] of moves) {
						const n = this.canvas.nodes.get(id);
						const c = byId.get(id);
						if (n && c) this.storeCard(n, f, { x: p.x, y: p.y, w: c.w, h: c.h });
					}
					root.set({ schema: shapes.length ? shapes : undefined });
				});
				if (moves.size) this.boardChanged();
			},
			presets: () => (this.ctx.settings as { schemaPresets?: SchemaPreset[] }).schemaPresets ?? [],
			// Not while cards are dragged: worked out on every frame, they froze the iPad (16 Dec); back on the drop.
			autoDots: () => (this.ctx.settings as { schemaAutoDots?: boolean }).schemaAutoDots !== false && !this.canvas.wrapperEl.hasClass("opc-paper-dragging"),
			selected: () => this.placeSchemaSel(),
			menu: (x, y) => this.schemaSelMenu(x, y),
			notice: (key) => new Notice(this.ctx.t(key as never)),
			t: (key) => this.ctx.t(key as never),
			portal: (fromCard, clientX, clientY) => {
				const card = this.cards.find((c) => c.id === fromCard);
				if (!card) return false;
				const p = this.toLocal(clientX, clientY);
				const dx = p.x - (card.x + card.w / 2);
				const dy = p.y - (card.y + card.h / 2);
				const side: PaperEdge["fromSide"] = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "bottom" : "top";
				return this.askConnectorEdge({ from: fromCard, side }, clientX, clientY, () => undefined);
			},
			preset: () => {
				const kind = settings().schemaConseq;
				if (kind === "dot" || kind === "square" || kind === "none") return { kind };
				return { kind: "text", text: settings().schemaConseqText?.trim() || this.ctx.t("schema.conseq.default") };
			},
			theme: () => {
				const th = this.theme ?? this.readTheme();
				return { text: th.text, accent: th.accent ?? th.text, page: th.page ?? "#fff", font: th.font };
			},
		};
	}

	toggleLasso(): void {
		if (this.allPages) this.toggleAllPages();
		this.lassoOn = !this.lassoOn;
		if (this.lassoOn) {
			this.dividing = false;
			this.schema.setPen(null);
		}
		if (this.lassoOn && this.inking) inkHost.api?.stop(this.canvas);
		if (this.lassoOn) new Notice(this.ctx.t("infinitePaper.lasso.boardHint"));
		this.renderBar();
	}

	/** On the selection: a selected card (its id), the lassoed drawings' box (true), or nothing. */
	private selectionHit(clientX: number, clientY: number): string | true | null {
		if (!this.sel.size && !this.selInk.size) return null;
		const card = this.anyCardAt(clientX, clientY);
		if (card && this.sel.has(card)) return card;
		const box = this.inkSelBox();
		if (!box) return null;
		const r = this.el.getBoundingClientRect();
		const x = clientX - r.left;
		const y = clientY - r.top;
		return x >= box.x && y >= box.y && x <= box.x + box.w && y <= box.y + box.h ? true : null;
	}

	/** The lassoed drawings' strokes on screen: their box (view px). */
	private inkSelBox(): { x: number; y: number; w: number; h: number } | null {
		let minX = Infinity;
		let minY = Infinity;
		let maxX = -Infinity;
		let maxY = -Infinity;
		for (const c of this.carriers) {
			if (!this.selInk.has(c.id)) continue;
			const [a] = this.toScreen([{ x: c.box.x, y: c.box.y }]);
			const [b] = this.toScreen([{ x: c.box.x + c.box.width, y: c.box.y + c.box.height }]);
			minX = Math.min(minX, a!.x);
			minY = Math.min(minY, a!.y);
			maxX = Math.max(maxX, b!.x);
			maxY = Math.max(maxY, b!.y);
		}
		if (!Number.isFinite(minX)) return null;
		const pad = 6;
		return { x: minX - pad, y: minY - pad, w: maxX - minX + 2 * pad, h: maxY - minY + 2 * pad };
	}

	/**
	 * The lasso let go: cards whose middle is inside, and strokes whose middle is inside, at any
	 * depth. A drawing partly inside is split, so its selected strokes move on their own.
	 */
	private finishLasso(pts: { x: number; y: number }[]): void {
		if (this.modelDirty) this.build();
		this.localize();
		const m = this.mid();
		const z = this.cam.z;
		const poly = pts.map((p) => ({ x: (p.x - m.x) / z + this.cam.cx, y: (p.y - m.y) / z + this.cam.cy }));
		const cards = this.cards.filter((c) => !c.group && pointIn(c.x + c.w / 2, c.y + c.h / 2, poly)).map((c) => c.id);
		const picks = new Map<string, Set<string>>();
		for (const c of this.carriers) {
			const k = c.frame.s ?? 1;
			const ids = new Set<string>();
			for (const st of c.strokes) {
				const g = strokeGeom(st);
				if (pointIn(c.frame.x + ((g.minX + g.maxX) / 2) * k, c.frame.y + ((g.minY + g.maxY) / 2) * k, poly)) ids.add(st.id);
			}
			if (ids.size) picks.set(c.id, ids);
		}
		const ink = new Set<string>();
		if (picks.size && !this.locked) {
			mutate(this.ctx, this.canvas, () => {
				for (const [id, ids] of picks) ink.add(this.splitCarrier(id, ids));
			});
		}
		this.sel = new Set(cards);
		this.selInk = ink;
		this.selEdge = null;
		this.boardChanged();
	}

	/** A drawing's strokes `ids` in a drawing of their own (the same frame and place); returns its id. */
	private splitCarrier(id: string, ids: Set<string>): string {
		const n = this.canvas.nodes.get(id);
		if (!n) return id;
		const extra = this.ctx.data.node(n).get();
		const strokes = extra.strokes ?? [];
		const pick = strokes.filter((st) => ids.has(st.id));
		if (pick.length === strokes.length || !pick.length) return id;
		const fresh = randomId();
		this.canvas.importData({ nodes: [{ id: fresh, type: "text", text: n.text ?? "", x: n.x, y: n.y, width: n.width, height: n.height, "x-opc": { kind: "ink", strokes: pick, ...(extra.inkScale ? { inkScale: extra.inkScale } : {}), ...(extra.inkOffset ? { inkOffset: extra.inkOffset } : {}), ...(extra.inkFrame ? { inkFrame: extra.inkFrame, inkAt: extra.inkAt } : {}), ...(extra.anchor ? { anchor: extra.anchor } : {}) } } as never], edges: [] }, false);
		this.ctx.data.node(n).set({ strokes: strokes.filter((st) => !ids.has(st.id)) });
		return fresh;
	}

	/** The selection's box on screen (cards and drawings), for its scale corner. */
	private selectionBox(): { x: number; y: number; w: number; h: number } | null {
		let box = this.inkSelBox();
		for (const c of this.cards) {
			if (!this.sel.has(c.id)) continue;
			const b = this.screenBox(c);
			if (!box) box = b;
			else {
				const x = Math.min(box.x, b.x);
				const y = Math.min(box.y, b.y);
				box = { x, y, w: Math.max(box.x + box.w, b.x + b.w) - x, h: Math.max(box.y + box.h, b.y + b.h) - y };
			}
		}
		return box;
	}

	private startScale(press: NonNullable<InfinitePaper["press"]>): void {
		const box = this.selectionBox();
		if (!box) return;
		const m = this.mid();
		const z = this.cam.z;
		const ax = (box.x - m.x) / z + this.cam.cx;
		const ay = (box.y - m.y) / z + this.cam.cy;
		const f = this.cam.f ?? "";
		const board = f ? convert(f, ax, ay, "") : { x: ax, y: ay };
		press.scale = {
			ax,
			ay,
			w: box.w / z,
			h: box.h / z,
			f: 1,
			cards: this.native.cards
				.filter((c) => this.sel.has(c.id))
				.map((c) => {
					// Deep in the paper the cards are scaled in the view's frame (exact), not in board units.
					if (f && (c.f ?? "") !== f) {
						const b = boxIn(c.f ?? "", { x: c.x, y: c.y, width: c.w, height: c.h }, f);
						Object.assign(c, { x: b.x, y: b.y, w: b.width, h: b.height, f });
					}
					const a = !c.f ? board : c.f === f ? { x: ax, y: ay } : convert(f, ax, ay, c.f);
					return { c, x: c.x, y: c.y, w: c.w, h: c.h, ax: a.x, ay: a.y };
				}),
			// The drawings picked, and those of the cards picked (stuck to them, or their own inner paper's): they shrink and grow with their cards.
			ink: this.native.carriers
				.filter((c) => this.selInk.has(c.id) || this.sel.has(this.anchorOfInk(c.id) ?? "") || this.sel.has(this.innerInk.get(c.id) ?? ""))
				.map((c) => {
					const a = c.f === f ? { x: ax, y: ay } : convert(f, ax, ay, c.f);
					return { c, frame: { ...c.frame }, box: { ...c.box }, ax: a.x, ay: a.y };
				}),
		};
		(press.scale as { bx?: number; by?: number }).bx = board.x;
		(press.scale as { bx?: number; by?: number }).by = board.y;
		// The schema's boxes, bars and signs round these cards scale with them (user, 16 Dec).
		const sym = this.schema.belonging(press.scale.cards.map((it) => it.c.id), press.scale.cards.map((it) => ({ x: it.x, y: it.y, w: it.w, h: it.h })));
		(press.scale as { sym?: Set<string> }).sym = sym;
	}

	/** Scales the selection from its top-left corner by the corner under the finger (shown at once, saved when it lifts). */
	private scaleSelection(press: NonNullable<InfinitePaper["press"]>, x: number, y: number): void {
		const sc = press.scale as (NonNullable<NonNullable<InfinitePaper["press"]>["scale"]> & { bx: number; by: number }) | undefined;
		if (!sc) return;
		const p = this.toLocal(x, y);
		this.applyScale(sc, Math.max(0.05, Math.max((p.x - sc.ax) / Math.max(1e-300, sc.w), (p.y - sc.ay) / Math.max(1e-300, sc.h))));
	}

	/** Scales the selection by `factor` from its top-left corner (the bar's 25 %, 50 %… choices; one undo step). */
	scaleSelectionBy(factor: number): void {
		const press = {} as NonNullable<InfinitePaper["press"]>;
		this.startScale(press);
		const sc = press.scale as (NonNullable<NonNullable<InfinitePaper["press"]>["scale"]> & { bx: number; by: number }) | undefined;
		if (!sc) return;
		this.applyScale(sc, factor);
		this.dropScale(press);
	}

	/**
	 * The selection at `f` times its size: cards keep their own size (their text, border and
	 * padding shrink or grow with the box, as drawings do), drawings scale in their frames.
	 */
	private applyScale(sc: NonNullable<NonNullable<InfinitePaper["press"]>["scale"]> & { bx: number; by: number }, f: number): void {
		sc.f = f;
		for (const it of sc.cards) {
			it.c.x = it.ax + (it.x - it.ax) * f;
			it.c.y = it.ay + (it.y - it.ay) * f;
			it.c.w = it.w * f;
			it.c.h = it.h * f;
		}
		for (const it of sc.ink) {
			it.c.frame = { x: it.ax + (it.frame.x - it.ax) * f, y: it.ay + (it.frame.y - it.ay) * f, s: (it.frame.s ?? 1) * f };
			it.c.box = { x: it.ax + (it.box.x - it.ax) * f, y: it.ay + (it.box.y - it.ay) * f, width: it.box.width * f, height: it.box.height * f };
		}
		const sym = (sc as { sym?: Set<string> }).sym;
		if (sym?.size) this.schema.carrying = { ids: sym, map: (p) => ({ x: sc.ax + (p.x - sc.ax) * f, y: sc.ay + (p.y - sc.ay) * f }) };
		this.localFor = null;
		this.request();
	}

	private dropScale(press: NonNullable<InfinitePaper["press"]>): void {
		const sc = press.scale as (NonNullable<NonNullable<InfinitePaper["press"]>["scale"]> & { bx: number; by: number; sym?: Set<string> }) | undefined;
		this.schema.carrying = null;
		if (!sc || sc.f === 1) return;
		// Scaled whole, their text fits as before: auto-resize must not refit them meanwhile (it broke
		// their proportions and made them overlap, 10 Dec).
		const scaled = sc.cards.map((it) => this.canvas.nodes.get(it.c.id)).filter((n): n is CanvasNodeLike => !!n);
		autoResizeHost.api?.hold(scaled, 1500);
		mutate(this.ctx, this.canvas, () => {
			for (const it of sc.cards) {
				const n = this.canvas.nodes.get(it.c.id);
				if (!n) continue;
				// Its content (text, border) shrinks or grows with it: new children take this scale.
				// The scale first, so the card is never measured at its new size with its old scale.
				if (nodeType(n) !== "group") {
					const k = (this.ctx.data.node(n).get().cardScale ?? 1) * sc.f;
					this.ctx.data.node(n).set({ cardScale: Math.abs(k - 1) < 1e-9 ? undefined : k });
				}
				if (it.c.f) this.storeCard(n, it.c.f, it.c);
				else n.moveAndResize({ x: it.c.x, y: it.c.y, width: it.c.w, height: it.c.h });
			}
			for (const it of sc.ink) {
				const n = this.canvas.nodes.get(it.c.id);
				if (n) this.placeCarrier(n, this.ctx.data.node(n).get(), it.c.frame, it.c.f, { dx: 0, dy: 0, f: sc.f, ax: sc.bx, ay: sc.by });
			}
			this.fitNames();
			// Page links in the selection slide along their edge to where they were scaled to.
			this.reEdge(sc.cards.map((it) => this.canvas.nodes.get(it.c.id)).filter((n): n is CanvasNodeLike => !!n));
		});
		this.boardChanged();
		if (sc.sym?.size) {
			const f = sc.f;
			this.localFor = null;
			this.schema.carry(sc.sym, (p) => ({ x: sc.ax + (p.x - sc.ax) * f, y: sc.ay + (p.y - sc.ay) * f }));
		}
		// Page links on a sheet's edge stay on it (connectors going out keep their point on the edge).
		this.snapEdgeSigns();
	}

	/** Resizes the selected card by the corner under the finger (shown at once, saved when it lifts). */
	private resizeCard(press: NonNullable<InfinitePaper["press"]>, x: number, y: number): void {
		const r = press.resize;
		const c = r && this.native.cards.find((v) => v.id === r.id);
		if (!r || !c) return;
		const per = scaleBetween(this.cam.f ?? "", c.f ?? "") / this.cam.z;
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
		const before = { w: n.width, h: n.height };
		mutate(this.ctx, this.canvas, () => {
			if (c.f) this.storeCard(n, c.f, c);
			else n.moveAndResize({ x: c.x, y: c.y, width: c.w, height: c.h });
			// Sized by hand (as on the board): a new height stops the card fitting its text, a new width
			// alone keeps its height growing with the text. Else it would snap back (an image could not shrink).
			if (nodeType(n) === "text" || nodeType(n) === "file") {
				const data = this.ctx.data.node(n);
				const extra = data.get();
				const auto = !!(extra.autoResize || extra.autoWidth || extra.autoFit);
				const tall = Math.abs(n.height - before.h) > 1e-6 * Math.max(1, before.h);
				const wide = Math.abs(n.width - before.w) > 1e-6 * Math.max(1, before.w);
				if (auto && tall) data.set({ autoResize: undefined, autoWidth: undefined, autoFit: undefined, autoWrap: undefined, sizedByHand: true });
				else if (auto && wide && !(extra.autoResize && !extra.autoWidth && !extra.autoFit)) data.set({ autoResize: true, autoWidth: undefined, autoFit: undefined, autoWrap: undefined, sizedByHand: true });
				else if ((tall || wide) && !extra.sizedByHand) data.set({ sizedByHand: true });
			}
			this.fitNames();
		});
		this.boardChanged();
	}

	private deleteSelected(): void {
		const nodes = [...this.sel, ...this.selInk].map((id) => this.canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n);
		this.sel.clear();
		this.selInk.clear();
		if (!nodes.length) return;
		const gone = new Set(nodes.map((n) => n.id));
		const mothers = nodes.map((n) => this.parentOfCard(n.id)).filter((id): id is string => !!id && !gone.has(id));
		// Where they were on the paper: the schema's boxes they leave empty go with them (16 Dec 17:08).
		const rects = this.cards.filter((c) => gone.has(c.id)).map((c) => ({ x: c.x, y: c.y, w: c.w, h: c.h }));
		mutate(this.ctx, this.canvas, () => {
			for (const n of nodes) this.canvas.removeNode(n);
		});
		this.boardChanged();
		if (this.modelDirty) this.build();
		if (this.schema.pruneAfterDelete(rects)) logTrace("schema: symbols of deleted cards removed", `${rects.length} cards`);
		this.arrangeAgain(mothers);
	}

	/**
	 * The selection: a frame around each selected card, corners to resize one card, and its
	 * buttons above (built once per selection, placed every frame).
	 */
	private drawSelection(w: number, h: number): void {
		const ids = [...this.sel].filter((id) => this.canvas.nodes.has(id));
		if (ids.length !== this.sel.size) this.sel = new Set(ids);
		const ink = [...this.selInk].filter((id) => this.canvas.nodes.has(id));
		if (ink.length !== this.selInk.size) this.selInk = new Set(ink);
		if (this.selEdge && (ids.length || ink.length || !this.canvas.edges.has(this.selEdge))) this.selEdge = null;
		this.placeEditor();
		if (this.selEdge && !this.inking && !this.editor) return this.drawEdgeSelection(this.selEdge, w, h);
		const sig = this.inking || this.editor || (!ids.length && !ink.length) ? "" : `${ids.join("|")}#${ink.join("|")}`;
		if (sig !== this.selSig) {
			this.selSig = sig;
			this.selEl.empty();
			if (sig) this.buildSelection(ids, ink);
			else if (this.canvas.selection.size) this.syncBoardSelection([]);
		}
		this.drawLassoLine();
		if (!sig) return;
		this.drawPull();
		// The lassoed drawings' frame, and the whole selection's scale corner.
		const inkBox = this.selEl.querySelector<HTMLElement>(".opc-paper-sel-box.is-ink");
		const ib = ink.length ? this.inkSelBox() : null;
		if (inkBox && ib) inkBox.setCssStyles({ left: `${ib.x}px`, top: `${ib.y}px`, width: `${ib.w}px`, height: `${ib.h}px` });
		const all = this.selEl.querySelector<HTMLElement>(".opc-paper-sel-all");
		const raw = all ? this.selectionBox() : null;
		// A little room round the cards, as round the drawings.
		const ab = raw && { x: raw.x - 6, y: raw.y - 6, w: raw.w + 12, h: raw.h + 12 };
		if (all && ab) {
			all.setCssStyles({ left: `${ab.x}px`, top: `${ab.y}px`, width: `${ab.w}px`, height: `${ab.h}px` });
			all.querySelector(".opc-paper-scale")?.toggleClass("is-hidden", ab.x + ab.w > w + 4 || ab.y + ab.h > h + 4 || ab.x + ab.w < -4 || ab.y + ab.h < -4);
		}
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
		if (ib) {
			top = Math.min(top, ib.y);
			left = Math.min(left, ib.x);
			right = Math.max(right, ib.x + ib.w);
		}
		const bar = this.selEl.querySelector<HTMLElement>(".opc-paper-sel-bar");
		if (bar && Number.isFinite(top)) {
			const bw = bar.offsetWidth;
			const x = Math.max(8, Math.min(w - bw - 8, (Math.max(left, 0) + Math.min(right, w)) / 2 - bw / 2));
			const y = Math.max(8, top - bar.offsetHeight - 10);
			bar.setCssStyles({ left: `${x}px`, top: `${y}px` });
		}
	}

	/** The lasso's line while it is drawn. */
	private drawLassoLine(): void {
		let svg = this.selEl.querySelector<SVGSVGElement>(":scope > svg.opc-paper-lasso");
		const pts = this.lassoPts;
		if (!pts) {
			svg?.remove();
			return;
		}
		if (!svg) {
			svg = this.selEl.createSvg("svg", { cls: ["opc-paper-pull", "opc-paper-lasso"] });
			svg.createSvg("path");
		}
		svg.querySelector("path")?.setAttribute("d", `M${pts.map((p) => `${p.x} ${p.y}`).join(" L")} Z`);
	}

	/** The connector being pulled out: a line from its side to the finger. */
	private drawPull(): void {
		let svg = this.selEl.querySelector<SVGSVGElement>(":scope > svg.opc-paper-pull");
		const pull = this.pull;
		const c = pull && this.cards.find((v) => v.id === pull.from);
		if (!pull || !c) {
			svg?.remove();
			return;
		}
		if (!svg) {
			svg = this.selEl.createSvg("svg", { cls: "opc-paper-pull" });
			svg.createSvg("path");
		}
		const b = this.screenBox(c);
		const p0 = pull.side === "top" ? [b.x + b.w / 2, b.y] : pull.side === "bottom" ? [b.x + b.w / 2, b.y + b.h] : pull.side === "left" ? [b.x, b.y + b.h / 2] : [b.x + b.w, b.y + b.h / 2];
		svg.querySelector("path")?.setAttribute("d", `M${p0[0]} ${p0[1]} L${pull.x} ${pull.y}`);
	}

	/** A selected connector: drawn over in the accent color, its buttons near its middle. */
	private drawEdgeSelection(id: string, w: number, h: number): void {
		const sig = `edge:${id}`;
		if (sig !== this.selSig) {
			this.selSig = sig;
			this.selEl.empty();
			const edge = this.canvas.edges.get(id);
			const svg = this.selEl.createSvg("svg", { cls: "opc-paper-edge-sel" });
			svg.createSvg("polyline");
			// Its arrow end: drag it to another card, onto the empty paper, or past the sheet's edge (a link to a new page).
			if (edge && !this.locked) this.selEl.createDiv({ cls: "opc-paper-dot is-end", attr: { "data-id": edge.from.node.id, "data-side": edge.from.side, "data-edge": id, "aria-label": this.ctx.t("infinitePaper.edge.moveEnd") } });
			if (edge && !this.locked) {
				const t = this.ctx.t;
				const bar = this.selEl.createDiv({ cls: "opc-paper-sel-bar", attr: { role: "toolbar" } });
				const button = (icon: string, label: string, run: (b: HTMLElement, evt: MouseEvent) => void) => {
					const b = bar.createEl("button", { cls: "clickable-icon opc-paper-button", attr: { "aria-label": label, "data-tooltip-position": "top" } });
					setIcon(b, icon);
					b.addEventListener("click", (evt) => {
						evt.stopPropagation();
						run(b, evt);
					});
					return b;
				};
				button("text-cursor-input", t("infinitePaper.edge.label"), () => this.editEdgeLabel(id));
				button("trash-2", t("infinitePaper.edge.delete"), () => this.deleteEdge(id));
				// The board's connector menu (its other modules' items).
				button("more-horizontal", t("infinitePaper.edge.more"), (el) => {
					const edge = this.canvas.edges.get(id);
					if (!edge) return;
					const menu = new Menu();
					try {
						this.app.workspace.trigger("canvas:edge-menu", menu, edge);
					} catch (e) {
						logError("infinite-paper: connector menu", e);
					}
					const r = el.getBoundingClientRect();
					menu.showAtPosition({ x: r.left, y: r.bottom });
				});
				// The board's connector buttons (route, line style, arrows, flip…), on the board's selection.
				try {
					this.canvas.deselectAll();
					this.canvas.updateSelection(() => this.canvas.selection.add(edge));
				} catch (e) {
					logError("infinite-paper: board selection", e);
				}
				const selection = [...this.canvas.selection];
				for (const spec of selectionButtons(this.canvas, selection)) {
					let icon = "";
					let label = "";
					try {
						icon = typeof spec.icon === "function" ? spec.icon(selection) : spec.icon;
						label = typeof spec.tooltip === "function" ? spec.tooltip() : spec.tooltip;
					} catch (e) {
						logError(`infinite-paper: button ${spec.id}`, e);
						continue;
					}
					const b = button(icon, label, (el, evt) => {
						try {
							spec.onClick({ canvas: this.canvas, selection: [...this.canvas.selection], buttonEl: el, evt });
						} catch (e) {
							logError(`infinite-paper: button ${spec.id}`, e);
						}
						window.setTimeout(() => {
							if (!this.destroyed) {
								this.selSig = "\u0000";
								this.boardChanged();
							}
						}, 50);
					});
					b.addClass("opc-menu-button", `opc-menu-${spec.id}`);
					if (spec.isActive?.(selection, this.canvas)) b.addClass("is-active");
				}
			}
		}
		// As drawn (a connector leaving a frame starts at its border).
		const shown = this.structured();
		const e = shown.edges.find((v) => v.id === id);
		const a = e && shown.cards.find((c) => c.id === e.from);
		const b = e && shown.cards.find((c) => c.id === e.to);
		const line = this.selEl.querySelector("svg.opc-paper-edge-sel > polyline");
		if (!e || !a || !b || !line) return;
		const pts = this.toScreen(edgeSamples(e, a, b)).map((p) => ({ x: Math.max(-1e5, Math.min(1e5, p.x)), y: Math.max(-1e5, Math.min(1e5, p.y)) }));
		line.setAttribute("points", pts.map((p) => `${p.x},${p.y}`).join(" "));
		const end = this.selEl.querySelector<HTMLElement>(".opc-paper-dot.is-end");
		const last = pts[pts.length - 1];
		if (end && last) end.setCssStyles({ left: `${last.x}px`, top: `${last.y}px` });
		const bar = this.selEl.querySelector<HTMLElement>(".opc-paper-sel-bar");
		if (bar) {
			const m = pts[Math.floor(pts.length / 2)]!;
			const x = Math.max(8, Math.min(w - bar.offsetWidth - 8, m.x - bar.offsetWidth / 2));
			const y = Math.max(8, Math.min(h - bar.offsetHeight - 8, m.y - bar.offsetHeight - 24));
			bar.setCssStyles({ left: `${x}px`, top: `${y}px` });
		}
	}

	/**
	 * The map's two "+" beside a selected card, as on the board: a child the way its map grows, a
	 * sibling the way its siblings line up (never on the same side). No keyboard needed.
	 */
	private addDots(box: HTMLElement, node: CanvasNodeLike): void {
		const child = growthOf(this.canvas, node);
		const across = canvasDirection(this.canvas) === "rtl" ? "left" : "right";
		const up = this.parentOfCard(node.id);
		const parent = up ? this.canvas.nodes.get(up) : undefined;
		const inbound = parent ? [...this.canvas.edges.values()].find((e) => e.from.node === parent && e.to.node === node) : undefined;
		let sibling: typeof child;
		if (inbound?.to.side === "left" || inbound?.to.side === "right") sibling = "down";
		else if (inbound?.to.side === "top" || inbound?.to.side === "bottom") sibling = across;
		else {
			const g = parent ? directionBetween(parent, node) : "right";
			sibling = g === "down" || g === "up" ? across : "down";
		}
		if (sibling === child) sibling = sibling === "right" || sibling === "left" ? "down" : across;
		const t = this.ctx.t;
		const dot = (kind: "child" | "sibling", at: string) => {
			const b = box.createDiv({ cls: `opc-paper-add-dot is-${kind} at-${at}`, attr: { role: "button", "aria-label": t(kind === "child" ? "infinitePaper.card.addChild" : "infinitePaper.card.addSibling") } });
			setIcon(b, "plus");
			b.addEventListener("pointerdown", (e) => {
				e.stopPropagation();
				e.preventDefault();
			});
			b.addEventListener("click", (e) => {
				e.stopPropagation();
				e.preventDefault();
				this.addCardFrom(node.id, kind);
			});
		};
		dot("child", child);
		dot("sibling", sibling);
	}

	private buildSelection(ids: string[], ink: string[] = []): void {
		const t = this.ctx.t;
		// More than one card, or drawings: one corner scales everything together.
		// The same corner: several things, or a page link's sign (it has no corners of its own).
		const sign = ids.length === 1 && !!this.cards.find((c) => c.id === ids[0])?.link;
		// One card too (10 Dec): its sides and corners resize it, this corner scales it whole (text, border…).
		const whole = (ink.length || ids.length > 0 || sign) && !this.locked;
		const single = ids.length === 1 && !ink.length && !sign;
		// The dashed frame goes round the whole selection (cards and drawings together, as the
		// board's lasso does); only the drawings' when nothing can be scaled (read-only).
		if (ink.length && !whole) this.selEl.createDiv({ cls: "opc-paper-sel-box is-ink" });
		if (whole) this.selEl.createDiv({ cls: `opc-paper-sel-all${ids.length + ink.length > 1 ? " is-framed" : ""}` }).createDiv({ cls: `opc-paper-scale${single ? " is-single" : ""}`, attr: { "aria-label": t("infinitePaper.lasso.scale") } });
		for (const id of ids) {
			const box = this.selEl.createDiv({ cls: "opc-paper-sel-box", attr: { "data-id": id } });
			if (ids.length === 1 && !ink.length && !this.locked && !sign) {
				for (const corner of ["nw", "ne", "sw", "se"]) box.createDiv({ cls: `opc-paper-handle is-${corner}`, attr: { "data-corner": corner, "data-id": id } });
				for (const side of ["top", "right", "bottom", "left"]) box.createDiv({ cls: `opc-paper-dot is-${side}`, attr: { "data-side": side, "data-id": id, "aria-label": t("infinitePaper.edge.connect") } });
				const node = this.canvas.nodes.get(id);
				if (node && nodeType(node) !== "group") this.addDots(box, node);
			}
		}
		if (this.locked) return;
		const bar = this.selEl.createDiv({ cls: "opc-paper-sel-bar", attr: { role: "toolbar" } });
		const button = (icon: string, label: string, run: () => void) => {
			const b = bar.createEl("button", { cls: "clickable-icon opc-paper-button", attr: { "aria-label": label, "data-tooltip-position": "top" } });
			setIcon(b, icon);
			b.addEventListener("click", (e) => {
				e.stopPropagation();
				run();
			});
		};
		const nodes0 = (list: string[]) => list.map((id) => this.canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n);
		// Schema mode, without drawing: its symbols placed for these cards (first, while the mode is on).
		if (this.schemaOn && ids.length && !ink.length) {
			const auto = (icon: string, key: string, kind: SchemaAuto) => button(icon, t(key as never), () => this.schema.auto(kind, ids));
			// Named, not only an icon (user, 16 Dec: "I don't see the option to make sub-sections"): in a box,
			// the selection becomes a sub-section of it; outside, a box of its own. One card: the title of its place.
			const place = this.schema.placeOf(ids);
			const named = (icon: string, label: string, run: () => void) => {
				const b = bar.createEl("button", { cls: "clickable-icon opc-paper-button opc-paper-named", attr: { "aria-label": label } });
				setIcon(b.createSpan(), icon);
				b.createSpan({ cls: "opc-paper-named-text", text: label });
				b.addEventListener("click", (e) => {
					e.stopPropagation();
					run();
				});
			};
			if (ids.length > 1) named(place.box ? "rows-3" : "group", place.box ? t("schema.sel.subsection") : t("schema.sel.groupBox"), () => this.schemaGroup(ids));
			const title = place.title;
			if (title) named("heading", title.kind === "title" ? t("schema.drop.title") : t("schema.drop.secTitle"), () => this.applySchemaDrop(title, ids));
			auto("square-dashed", "schema.auto.box", "box");
			auto("heading", "schema.auto.head", "head");
			if (ids.length > 1) auto("grip-horizontal", "schema.auto.dots", "dots");
			auto("arrow-down", "schema.auto.conseqDown", "conseqDown");
			auto("arrow-right", "schema.auto.conseqRight", "conseqRight");
			auto("separator-horizontal", "schema.auto.barDown", "barDown");
			auto("separator-vertical", "schema.auto.barRight", "barRight");
			auto("plus", "schema.auto.level", "level");
			if (ids.length === 1) auto("spline", "schema.auto.link", "link");
			bar.createSpan({ cls: "opc-paper-sel-sep" });
		}
		// Enhanced Markdown, phase 8: a card and its children shown as a mind map, a diagram, a grid or a table.
		if (!ink.length && this.repScope(ids).size > 1) {
			const b = bar.createEl("button", { cls: "clickable-icon opc-paper-button opc-paper-named opc-paper-rep", attr: { "aria-label": t("infinitePaper.rep.button") } });
			setIcon(b.createSpan(), "network");
			b.createSpan({ cls: "opc-paper-named-text", text: t("superMd.conv.showAs") });
			b.addEventListener("click", (e) => {
				e.stopPropagation();
				this.repMenu(ids, b);
			});
		}
		const one = ids.length === 1 && !ink.length ? this.canvas.nodes.get(ids[0]!) : undefined;
		if (one && nodeType(one) === "text" && !this.ctx.data.node(one).get().paperCard) button("pencil", t("infinitePaper.card.edit"), () => this.startEdit(one.id));
		if (one && this.innerPageOf(one.id) !== null) button("log-in", t("infinitePaper.inner.enter"), () => this.enterPaperCard(one.id));
		// Any card: the view goes into it (it fills the screen), to write and draw inside it at any depth.
		else if (one && nodeType(one) !== "group" && this.inside?.id !== one.id) button("log-in", t("infinitePaper.card.goInto"), () => this.goInto(one.id));
		button("trash-2", t("infinitePaper.card.delete"), () => this.deleteSelected());
		if (one && nodeType(one) !== "group") {
			button("corner-down-right", t("infinitePaper.card.addChild"), () => this.addCardFrom(one.id, "child"));
			if (pagesHost.api && !pagesHost.api.isLink(this.canvas, one.id)) button("file-plus-2", t("infinitePaper.card.linkPage"), () => this.linkCardToPage(one.id));
			if (this.levels.some((l) => l.parent === one.id)) button("layout-grid", t("infinitePaper.frame.arrange"), () => this.arrangeFrames(one.id));
			// Always (10 Dec): a card with no mother gets a sibling beside it, as a root's sibling on the board.
			button("list-plus", t("infinitePaper.card.addSibling"), () => this.addCardFrom(one.id, "sibling"));
		}
		// The card's color (its border on the board): the six colors, none, or one of your own.
		const colored = nodes0(ids);
		if (colored.length) button("palette", t("infinitePaper.card.color"), () => this.colorMenu(colored, bar));
		const patterned = colored.filter((n) => nodeType(n) !== "group" && this.ctx.data.node(n).get().kind !== "ink");
		if (patterned.length) button("grid-3x3", t("paper.pattern"), () => this.patternMenu(patterned, bar));
		// Everything the board's card menu offers (auto layout, fit, templates, pages…).
		button("more-horizontal", t("infinitePaper.card.more"), () => {
			const r = bar.getBoundingClientRect();
			this.boardMenu([...ids, ...ink], r.right, r.bottom);
		});
		// Smaller or bigger, everything in proportion (text, border, drawings).
		bar.createEl("button", { cls: "clickable-icon opc-paper-button opc-paper-scale-menu", attr: { "aria-label": t("infinitePaper.lasso.scaleBy"), "data-tooltip-position": "top" } }, (b) => {
			setIcon(b, "scaling");
			b.addEventListener("click", (e) => {
				e.stopPropagation();
				const menu = new Menu();
				for (const pct of [25, 50, 75, 150, 200]) menu.addItem((i) => i.setTitle(`${pct} %`).onClick(() => this.scaleSelectionBy(pct / 100)));
				const r = b.getBoundingClientRect();
				menu.showAtPosition({ x: r.left, y: r.bottom });
			});
		});
		// The board's own selection buttons (colors, borders, shapes, text size, alignment, layers,
		// lock, copy…): the board's selection is the paper's, so each acts as on the board.
		const nodes = [...ids, ...ink].map((id) => this.canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n);
		this.syncBoardSelection(nodes);
		const selection = [...this.canvas.selection];
		for (const spec of selectionButtons(this.canvas, selection)) {
			const b = bar.createEl("button", { cls: `clickable-icon opc-paper-button opc-menu-button opc-menu-${spec.id}`, attr: { "data-tooltip-position": "top" } });
			try {
				setIcon(b, typeof spec.icon === "function" ? spec.icon(selection) : spec.icon);
				b.setAttribute("aria-label", typeof spec.tooltip === "function" ? spec.tooltip() : spec.tooltip);
				if (spec.isActive?.(selection, this.canvas)) b.addClass("is-active");
			} catch (e) {
				logError(`infinite-paper: button ${spec.id}`, e);
			}
			b.addEventListener("click", (evt) => {
				evt.stopPropagation();
				this.syncBoardSelection(nodes);
				try {
					spec.onClick({ canvas: this.canvas, selection: [...this.canvas.selection], buttonEl: b, evt });
				} catch (e) {
					logError(`infinite-paper: button ${spec.id}`, e);
				}
				// Its state (on, off) and the buttons that apply may have changed.
				window.setTimeout(() => {
					if (!this.destroyed) {
						this.selSig = "\u0000";
						this.boardChanged();
					}
				}, 50);
			});
		}
		// As set in Customize the bars for the popup over a selection (the board's): buttons taken
		// off, their order, commands added (10 Dec: the paper's own bar ignored it).
		try {
			barButtonsHost.applyPopup?.(this.canvas, bar);
		} catch (e) {
			logError("infinite-paper: customized selection bar", e);
		}
		// Going into a card is always offered (11 Dec: taken off with the board's buttons, it could not be found).
		const into = bar.querySelector<HTMLElement>(`button[aria-label="${CSS.escape(t("infinitePaper.card.goInto"))}"]`);
		if (into) {
			into.removeClass("opc-bar-hidden");
			into.style.order = "-1";
		}
	}

	/**
	 * Into a card: the view glides until the card fills the screen. Inside, the paper goes on as
	 * everywhere (write and draw at any depth); its text keeps fitting the card as set; zooming out
	 * or "Fit" gives the whole paper back.
	 */
	goInto(id: string): void {
		if (this.modelDirty) this.build();
		this.localize();
		const c = this.cards.find((v) => v.id === id);
		if (!c) return;
		// Where to come back to (the first card gone into, when going into one inside another).
		const back = this.inside?.back ?? { ...this.cam };
		this.inside = { id, back };
		const r = this.el.getBoundingClientRect();
		// Room left around it for its corners (to make it bigger from inside) and the bars.
		const z = Math.min((r.width * 0.8) / Math.max(1e-9, c.w), (r.height * 0.75) / Math.max(1e-9, c.h));
		this.select([id]);
		this.renderBar();
		this.flyTo({ ...this.frameOnly(), cx: c.x + c.w / 2, cy: c.y + c.h / 2, z });
	}

	/** The card a drawing is stuck to, if any. */
	private anchorOfInk(id: string): string | undefined {
		const n = this.canvas.nodes.get(id);
		return n ? this.ctx.data.node(n).get().anchor : undefined;
	}

	/** Out of the card gone into: back to the view it was gone into from. */
	leaveInside(): void {
		const inside = this.inside;
		if (!inside) return;
		this.inside = null;
		this.insideEl?.remove();
		this.insideEl = null;
		this.renderBar();
		this.flyTo(inside.back);
	}

	/**
	 * Inside a card: all around it is dimmed and its edges show what is in it and what is out; its
	 * corners still resize it (wider, more room inside, the text wraps again).
	 */
	private drawInside(): void {
		const inside = this.inside;
		const c = inside ? this.cards.find((v) => v.id === inside.id) : undefined;
		if (!inside || !c) {
			if (inside && !this.canvas.nodes.has(inside.id)) this.leaveInside();
			this.insideEl?.remove();
			this.insideEl = null;
			return;
		}
		const r = this.screenBox(c);
		if (!this.insideEl) {
			// Over the cards and the ink, under the selection and its buttons.
			this.insideEl = this.el.createDiv({ cls: "opc-paper-inside" });
			if (this.selEl.parentElement === this.el) this.el.insertBefore(this.insideEl, this.selEl);
		}
		this.insideEl.style.transform = `translate(${r.x}px, ${r.y}px)`;
		this.insideEl.style.width = `${r.w}px`;
		this.insideEl.style.height = `${r.h}px`;
	}

	/** The cards' color (the board's six, none, or any color), one undo step. */
	private colorMenu(nodes: CanvasNodeLike[], near: HTMLElement): void {
		const t = this.ctx.t;
		const set = (color: string) => {
			mutate(this.ctx, this.canvas, () => {
				for (const n of nodes) n.setColor(color);
			});
			this.cardLayer.invalidate();
			this.selSig = "\u0000";
			this.boardChanged();
		};
		const current = nodes.every((n) => n.color === nodes[0]!.color) ? (nodes[0]!.color ?? "") : null;
		const menu = new Menu();
		const swatch = (title: string, value: string, css: string | null) =>
			menu.addItem((i) => {
				i.setTitle(title).setIcon(css ? "circle" : "circle-dashed").setChecked(current === value).onClick(() => set(value));
				const dom = (i as unknown as { dom?: HTMLElement }).dom;
				const icon = dom?.querySelector<HTMLElement>(".menu-item-icon svg");
				if (icon && css) icon.setCssStyles({ fill: css, color: css });
			});
		swatch(t("infinitePaper.color.none"), "", null);
		for (const slot of ["1", "2", "3", "4", "5", "6"]) swatch(t("infinitePaper.color.slot", { n: slot }), slot, colorAt(this.el, slot) || null);
		if (current && current.startsWith("#")) swatch(current, current, current);
		menu.addItem((i) =>
			i
				.setTitle(t("infinitePaper.color.custom"))
				.setIcon("pipette")
				.onClick(() => {
					const r = near.getBoundingClientRect();
					openColorPop(this.el, { x: r.left, y: r.bottom + 4 }, current?.startsWith("#") ? current : "#4caf50", t("common.colorPop"), (hex) => set(hex));
				}),
		);
		const r = near.getBoundingClientRect();
		menu.showAtPosition({ x: r.left, y: r.bottom });
	}

	/** The board's selection is the paper's (the board's buttons act on it; its menu stays hidden under the paper). */
	/** The board's selection changed by one of its buttons (it was `before`): the paper selects the same cards and drawings. */
	private adoptBoardSelection(before: ReadonlySet<unknown>): void {
		if (this.destroyed) return;
		const now = this.canvas.selection;
		if (now.size === before.size && [...now].every((x) => before.has(x))) return;
		const sel = new Set<string>();
		const ink = new Set<string>();
		for (const item of now) {
			const id = (item as { id?: string }).id;
			const node = id ? this.canvas.nodes.get(id) : undefined;
			if (!node || node !== item) continue;
			if (this.ctx.data.node(node).get().kind === "ink") ink.add(id!);
			else sel.add(id!);
		}
		this.sel = sel;
		this.selInk = ink;
		this.selEdge = null;
		this.boardChanged();
		this.draw();
	}

	private syncBoardSelection(nodes: CanvasNodeLike[]): void {
		const sel = this.canvas.selection;
		if (sel.size === nodes.length && nodes.every((n) => sel.has(n))) return;
		try {
			this.canvas.deselectAll();
			if (nodes.length) this.canvas.updateSelection(() => nodes.forEach((n) => sel.add(n)));
		} catch (e) {
			logError("infinite-paper: board selection", e);
		}
	}

	/** Types in a card where it is (its text as written, in a box over the card); shown too small or too big to type in, a box opens. */
	startEdit(id: string, fresh = false): void {
		this.finishEdit();
		const node = this.canvas.nodes.get(id);
		if (!node || nodeType(node) !== "text" || this.locked) return;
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
			mutate(this.ctx, this.canvas, () => {
				node.setData({ ...node.getData(), text } as never);
				// Typed in a copy of a mother: her text (the copy follows her).
				const of = this.ctx.data.node(node).get();
				const mother = of.motherCopy && of.ghostOf ? this.canvas.nodes.get(of.ghostOf) : undefined;
				if (mother && nodeType(mother) === "text") mother.setData({ ...mother.getData(), text } as never);
			});
			// A new card of a map with a recorded layout: the map arranges itself again (as on the board), once it fits its text.
			// Not where the card's mother has frames or groups: they keep their places (only Auto layout arranges them).
			const mother = this.parentOfCard(node.id);
			const fresh = ed.fresh && !!mother && !this.levels.some((l) => l.parent === mother);
			autoResizeHost.api?.settle(this.canvas, [node]).then(() => {
				if (this.destroyed) return;
				// A map arranged with Auto layout arranges itself again (groups and frames too); else the map's own rule for new cards.
				const again = ed.fresh && !!mother && !!autoLayoutHost.api?.relayout(this.canvas, node.id);
				if (fresh && !again) layoutNewCard(this.ctx, this.canvas, node);
				this.boardChanged();
			}, () => undefined);
		}
		this.boardChanged();
		this.el.focus({ preventScroll: true });
	}

	/** A new text card where the finger tapped twice, typed in at once (left empty, it goes away). */
	private newCardInline(clientX: number, clientY: number): void {
		const at = this.toBoard(clientX, clientY);
		const k = inkBucket(InfinitePaper.zoomIn(this.cam, ""));
		const width = this.newSize().w * k;
		const height = this.newSize().h * k;
		const id = randomId();
		const round = (v: number) => (k >= 1 ? Math.round(v) : v);
		const local = this.toLocal(clientX, clientY);
		mutate(this.ctx, this.canvas, () => {
			this.canvas.importData({ nodes: [{ id, type: "text", text: "", x: round(at.x - width / 2), y: round(at.y - height / 2), width, height, ...(k < 1 ? { "x-opc": { v: 1, cardScale: k } } : {}) } as never], edges: [] }, false);
			const made = this.canvas.nodes.get(id);
			if (made) this.pinNew(made, local);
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
		const local = this.toLocal(clientX, clientY);
		const k = inkBucket(InfinitePaper.zoomIn(this.cam, ""));
		new CardTextModal(this.app, t("infinitePaper.card.new"), "", t("infinitePaper.card.save"), (text) => {
			if (!text?.trim()) return;
			const width = this.newSize().w * k;
			const height = Math.max(this.newSize().h, 26 + 24 * Math.min(12, text.split("\n").length + Math.floor(text.length / 28))) * k;
			const id = randomId();
			const round = (v: number) => (k >= 1 ? Math.round(v) : v);
			mutate(this.ctx, this.canvas, () => {
				this.canvas.importData({ nodes: [{ id, type: "text", text, x: round(at.x - width / 2), y: round(at.y - height / 2), width, height, ...(k < 1 ? { "x-opc": { v: 1, cardScale: k } } : {}) } as never], edges: [] }, false);
				const made = this.canvas.nodes.get(id);
				if (made) this.pinNew(made, local);
			});
			this.boardChanged();
		}).open();
	}

	// ---------- cards that hold an infinite paper of their own ----------

	/** A card holding a paper of its own: the page (of this same canvas) it opens, if it is one. */
	private innerPageOf(id: string): string | null {
		const n = this.canvas.nodes.get(id);
		const pages = pagesHost.api;
		if (!n || !pages || !this.ctx.data.node(n).get().paperCard) return null;
		const link = pages.links(this.canvas).find((l) => l.anchor === id);
		const root = link ? this.canvas.nodes.get(link.root) : undefined;
		return root ? pages.pageOf(root) : null;
	}

	/**
	 * A new card holding an infinite paper of its own: a page of this canvas (only the page shown
	 * is drawn, so what it holds costs nothing out here), its picture in the card.
	 */
	newPaperCardAt(clientX: number, clientY: number): void {
		const pages = pagesHost.api;
		if (!pages || this.locked) return void new Notice(this.ctx.t("infinitePaper.noPages"));
		const at = this.toBoard(clientX, clientY);
		const k = inkBucket(InfinitePaper.zoomIn(this.cam, ""));
		const title = `${this.ctx.t("infinitePaper.inner.name")} ${pages.pages(this.canvas).length + 1}`;
		const made = pages.newLinkedPage(this.canvas, at, title, k);
		if (!made) return;
		const anchor = pages.links(this.canvas).find((l) => l.root === made.root.id)?.anchor;
		const node = anchor ? this.canvas.nodes.get(anchor) : undefined;
		if (!node) return;
		const width = 480 * k;
		const height = 340 * k;
		mutate(this.ctx, this.canvas, () => {
			this.ctx.data.node(node).set({ paperCard: true, linkSign: undefined, ...(k !== 1 ? { cardScale: k } : {}) });
			node.moveAndResize({ x: at.x - width / 2, y: at.y - height / 2, width, height });
		});
		this.sel = new Set([node.id]);
		this.boardChanged();
	}

	/** Goes into a card's own paper (its page); the bar's back arrow returns to the card. */
	enterPaperCard(id: string): void {
		const pages = pagesHost.api;
		if (!pages || !this.innerPageOf(id)) return;
		pages.follow(this.canvas, id);
		this.pageShown();
	}

	/** The cards a "Show as" takes: the chosen ones (not groups, drawings or table cards) and what hangs from them. */
	private repScope(ids: readonly string[]): Set<string> {
		const cards = ids.filter((id) => {
			const n = this.canvas.nodes.get(id);
			if (!n || nodeType(n) === "group") return false;
			const x = this.ctx.data.node(n).get();
			return x.kind !== "ink" && !x.rep && !x.ghostOf;
		});
		if (!cards.length) return new Set();
		return withChildren(this.canvas.getData() as unknown as CanvasFileData, cards);
	}

	/** Show as: the kinds (mind maps, diagram, grid, the two tables). */
	private repMenu(ids: string[], at: HTMLElement): void {
		const t = this.ctx.t;
		const menu = new Menu();
		menu.addItem((i) => i.setTitle(t("superMd.conv.showAs")).setIsLabel?.(true));
		for (const kind of REP_KINDS) menu.addItem((i) => i.setTitle(t(`superMd.conv.kind.${kind}` as never)).onClick(() => this.representAs(kind, ids)));
		const r = at.getBoundingClientRect();
		menu.showAtPosition({ x: r.left, y: r.bottom });
	}

	/**
	 * Shows a card and its children in another form (one undo step). Maps, diagram, grid: the cards
	 * themselves are arranged (the first keeps its place) and joined mother → child. Tables: a new
	 * card beside them holds the table, tied to them (see syncReps).
	 */
	representAs(kind: RepKind, ids: string[]): void {
		if (this.locked) return;
		if (this.modelDirty) this.build();
		const scope = this.repScope(ids);
		if (scope.size < 2) return;
		const data = this.canvas.getData() as unknown as CanvasFileData;
		const rt = repTree(data, scope, canvasDirection(this.canvas) === "rtl");
		const firstId = rt.ids[rt.tree.i >= 0 ? rt.tree.i : (rt.tree.children[0]?.i ?? 0)];
		const first = firstId ? this.canvas.nodes.get(firstId) : undefined;
		if (!first) return;
		const settings = this.ctx.settings as { repRoom?: number; repLinks?: boolean; repFrames?: boolean };
		// Laid out in the frame the first card is in (deep in the paper too), its cards' own units.
		const ff = InfinitePaper.cardPlace(first, this.ctx.data.node(first).get()).f ?? "";
		const boxes = new Map<string, { x: number; y: number; w: number; h: number }>();
		for (const id of rt.ids) {
			const n = this.canvas.nodes.get(id);
			if (n) boxes.set(id, this.placeIn(n, ff));
		}
		const per = ff ? scaleBetween("", ff) : 1;
		const k = (this.ctx.data.node(first).get().cardScale ?? 1) * per;
		const unit = 16 * k * ((settings.repRoom ?? 100) / 100);
		const home = boxes.get(first.id)!;
		if (TABLE_KINDS.includes(kind)) {
			const text = (id: string) => this.canvas.nodes.get(id)?.text ?? "";
			const tb = tableOf(kind, rt, text, (n) => this.ctx.t("infinitePaper.rep.level", { n: String(n) }));
			let right = -Infinity;
			let top = Infinity;
			for (const b of boxes.values()) {
				right = Math.max(right, b.x + b.w);
				top = Math.min(top, b.y);
			}
			const cols = Math.max(1, ...tb.cells.map((r) => r.length));
			const w = Math.min(1600, 170 * cols) * k;
			const h = (tb.cells.length * 34 + (tb.cap ? 60 : 20)) * k;
			const id = randomId();
			const own = (this.ctx.data.node(first).get().cardScale ?? 1);
			mutate(this.ctx, this.canvas, () => {
				this.canvas.importData({ nodes: [{ id, type: "text", text: tb.md, x: 0, y: 0, width: 10, height: 10, "x-opc": { v: 1, ...(own !== 1 ? { cardScale: own } : {}), rep: { kind, ids: [...scope], cells: tb.cells, ...(tb.cap ? { cap: tb.cap } : {}), last: tb.md } } } as never], edges: [] }, false);
				const n = this.canvas.nodes.get(id);
				if (!n) return;
				const at = { x: right + 120 * k, y: top, w, h };
				if (ff) this.storeCard(n, ff, at);
				else n.moveAndResize({ x: Math.round(at.x), y: Math.round(at.y), width: Math.round(w), height: Math.round(h) });
			});
			this.boardChanged();
			this.select([id]);
			return;
		}
		const out = arrange(kind, rt, (id) => boxes.get(id) ?? { w: 100 * k, h: 40 * k }, { x: home.x, y: home.y }, unit);
		const placed = new Map<string, { x: number; y: number; w: number; h: number }>();
		for (const [id, at] of out.at) {
			const b = boxes.get(id);
			if (b) placed.set(id, { x: at.x, y: at.y, w: b.w, h: b.h });
		}
		const linked = new Set<string>();
		for (const e of this.canvas.edges.values()) {
			linked.add(`${e.from.node.id}>${e.to.node.id}`);
			linked.add(`${e.to.node.id}>${e.from.node.id}`);
		}
		mutate(this.ctx, this.canvas, () => {
			for (const [id, at] of placed) {
				const n = this.canvas.nodes.get(id);
				if (!n) continue;
				if (ff) this.storeCard(n, ff, at);
				else if (Math.abs(n.x - at.x) > 0.01 || Math.abs(n.y - at.y) > 0.01) n.moveAndResize({ x: at.x, y: at.y, width: n.width, height: n.height });
			}
			if (settings.repLinks !== false) {
				const edges = out.links
					.filter(([a, b]) => !linked.has(`${a}>${b}`) && placed.has(a) && placed.has(b))
					.map(([a, b]) => {
						const side = sidesBetween(placed.get(a)!, placed.get(b)!);
						return { id: randomId(), fromNode: a, fromSide: side.from, toNode: b, toSide: side.to };
					});
				if (edges.length) this.canvas.importData({ nodes: [], edges: edges as never }, false);
			}
			// Pseudo-grid: a frame round each column (on the board's own frame only: groups are not kept deep in the paper).
			if (kind === "grid" && !ff && settings.repFrames !== false && out.frames.length) {
				this.canvas.importData({ nodes: out.frames.map((f) => ({ id: randomId(), type: "group", label: "", x: Math.round(f.box.x), y: Math.round(f.box.y), width: Math.round(f.box.w), height: Math.round(f.box.h) })) as never, edges: [] }, false);
			}
			this.fitNames();
		});
		this.boardChanged();
		this.select(rt.ids);
	}

	/**
	 * Table cards tied to cards: text typed in a cell goes to its card, then the table is written
	 * again from the cards (new children of them come in, removed ones go). Runs after each build.
	 */
	private syncReps(): void {
		if (this.locked || this.repSyncing) return;
		const reps = [...this.canvas.nodes.values()].filter((n) => nodeType(n) === "text" && this.ctx.data.node(n).get().rep);
		if (!reps.length) return;
		this.repSyncing = true;
		try {
			for (const node of reps) {
				const rep = this.ctx.data.node(node).get().rep!;
				const now = node.text ?? "";
				const edits = now !== rep.last ? tableEdits(now, rep) : new Map<string, string>();
				for (const [id, text] of edits) {
					const n = this.canvas.nodes.get(id);
					if (n && nodeType(n) === "text" && (n.text ?? "") !== text) n.setData({ ...n.getData(), text } as never);
				}
				const data = this.canvas.getData() as unknown as CanvasFileData;
				const scope = withChildren(data, rep.ids);
				if (!scope.size) continue;
				const rt = repTree(data, scope, canvasDirection(this.canvas) === "rtl");
				const tb = tableOf(rep.kind, rt, (id) => this.canvas.nodes.get(id)?.text ?? "", (n) => this.ctx.t("infinitePaper.rep.level", { n: String(n) }));
				const same = tb.md === now && tb.md === rep.last && JSON.stringify(tb.cells) === JSON.stringify(rep.cells) && tb.cap === rep.cap;
				if (same) continue;
				if (tb.md !== now) node.setData({ ...node.getData(), text: tb.md } as never);
				this.ctx.data.node(node).set({ rep: { kind: rep.kind, ids: rep.ids.filter((id) => this.canvas.nodes.has(id)), cells: tb.cells, ...(tb.cap ? { cap: tb.cap } : {}), last: tb.md } });
			}
			this.canvas.requestSave();
		} catch (e) {
			logError("infinite-paper: table cards", e);
		} finally {
			this.repSyncing = false;
		}
	}

	/** The cards' background: plain, squares, lines or dots (one undo step). */
	private patternMenu(nodes: CanvasNodeLike[], at: HTMLElement): void {
		const t = this.ctx.t;
		const menu = new Menu();
		const now = this.ctx.data.node(nodes[0]!).get().cardPattern;
		const options: [PaperPattern | undefined, string][] = [[undefined, "paper.pattern.plain"], ["grid", "paper.pattern.grid"], ["lines", "paper.pattern.lines"], ["dots", "paper.pattern.dots"]];
		for (const [value, key] of options)
			menu.addItem((i) =>
				i
					.setTitle(t(key as "paper.pattern.plain"))
					.setChecked(now === value)
					.onClick(() => {
						mutate(this.ctx, this.canvas, () => {
							for (const n of nodes) this.ctx.data.node(n).set({ cardPattern: value });
						});
						for (const n of nodes) {
							this.ctx.redecorate(n);
							this.cardLayer.invalidate(n.id);
						}
						this.request();
					}),
			);
		const r = at.getBoundingClientRect();
		menu.showAtPosition({ x: r.left, y: r.bottom + 4 });
	}

	/**
	 * The map of all pages laid out as a map: each page (its cards' box) to the right of the page
	 * that leads to it, the pages from one page stacked top to bottom in the order of their cards.
	 * Only how they are drawn: nothing moves in the note. Board units, per page id.
	 */
	private layoutPages(): Map<string, { x: number; y: number }> {
		const pages = pagesHost.api;
		const shift = new Map<string, { x: number; y: number }>();
		if (!pages) return shift;
		const list = pages.pages(this.canvas);
		if (!list.length) return shift;
		// Each page's box, from its cards as stored (on the board).
		const boxes = new Map<string, { x0: number; y0: number; x1: number; y1: number }>();
		for (const n of this.canvas.nodes.values()) {
			const extra = this.ctx.data.node(n).get();
			const id = extra.page ?? "";
			const b = boxes.get(id);
			const x1 = n.x + n.width;
			const y1 = n.y + n.height;
			if (!b) boxes.set(id, { x0: n.x, y0: n.y, x1, y1 });
			else Object.assign(b, { x0: Math.min(b.x0, n.x), y0: Math.min(b.y0, n.y), x1: Math.max(b.x1, x1), y1: Math.max(b.y1, y1) });
		}
		const kids = new Map<string, PageInfo[]>();
		for (const p of list) if (boxes.has(p.id)) kids.set(p.parent ?? "", [...(kids.get(p.parent ?? "") ?? []), p]);
		const anchorY = (p: PageInfo) => this.canvas.nodes.get(p.anchor)?.y ?? 0;
		// A page and the pages below it: placed with its top-left at (x, y); returns the height used.
		const seen = new Set<string>();
		const place = (id: string, x: number, y: number): number => {
			seen.add(id);
			const b = boxes.get(id)!;
			const w = b.x1 - b.x0;
			const h = b.y1 - b.y0;
			if (id) shift.set(id, { x: x - b.x0, y: y - b.y0 });
			const gap = Math.max(160, 0.08 * Math.max(w, h));
			let cy = y;
			for (const p of [...(kids.get(id) ?? [])].sort((a, c) => anchorY(a) - anchorY(c))) {
				if (seen.has(p.id)) continue;
				cy += place(p.id, x + w + gap * 2, cy) + gap;
			}
			return Math.max(h, cy - y - gap);
		};
		const main = boxes.get("");
		if (main) place("", main.x0, main.y0);
		// Pages that do not hang from a page shown (their page link is lost): under everything.
		let bottom = Math.max(...[...boxes.entries()].filter(([id]) => seen.has(id)).map(([id, b]) => (shift.get(id)?.y ?? 0) + b.y1), main?.y1 ?? 0);
		for (const p of list) if (!seen.has(p.id) && boxes.has(p.id)) bottom += place(p.id, main?.x0 ?? 0, bottom + 400) + 400;
		return shift;
	}

	/** Nothing can be changed: a read-only note, or the map of all pages (an overview: a tap opens a page). */
	private get locked(): boolean {
		return this.canvas.readonly || this.allPages;
	}

	/** Shows every page at once as one map, or back to the page shown. */
	toggleAllPages(): void {
		this.allPages = !this.allPages;
		if (this.allPages) {
			// An overview: the pen and the lasso stop, nothing is edited there.
			this.finishEdit();
			this.lassoOn = false;
			if (this.inking) inkHost.api?.stop(this.canvas);
		}
		this.sel.clear();
		this.boardChanged();
		this.build();
		this.renderBar();
		this.fitAll();
	}

	/** From the map of all pages: the page `card` is on, with the view on that card. */
	private openPageOf(card: string): void {
		const pages = pagesHost.api;
		const n = this.canvas.nodes.get(card);
		if (!pages || !n) return;
		this.allPages = false;
		pages.show(this.canvas, pages.pageOf(n));
		this.pageShown();
		this.build();
		this.renderBar();
		const c = this.native.cards.find((v) => v.id === card);
		if (c) {
			const b = boxIn(c.f ?? "", { x: c.x, y: c.y, width: c.w, height: c.h }, this.cam.f ?? "");
			this.flyTo({ ...this.cam, cx: b.x + b.width / 2, cy: b.y + b.height / 2 });
		}
	}

	/** The card whose paper is shown now (the bar leads back to it), if the page shown is one. */
	private outerCard(): string | null {
		const pages = pagesHost.api;
		if (!pages || !this.page) return null;
		for (const l of pages.links(this.canvas)) {
			const root = this.canvas.nodes.get(l.root);
			const anchor = this.canvas.nodes.get(l.anchor);
			if (root && anchor && pages.pageOf(root) === this.page && this.ctx.data.node(anchor).get().paperCard) return l.anchor;
		}
		return null;
	}

	/** Back to the card that holds the paper shown. */
	private goBack(): void {
		const pages = pagesHost.api;
		const card = this.outerCard();
		const root = card ? pages?.links(this.canvas).find((l) => l.anchor === card)?.root : undefined;
		if (!pages || !root) return;
		pages.follow(this.canvas, root);
		this.pageShown();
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
		this.canvas.wrapperEl.removeClass("opc-paper-dragging");
		if (this.held) {
			this.held = null;
			this.modelDirty = true;
		}
		this.clearDropZone();
		if (this.pull || this.lassoPts) {
			this.pull = null;
			this.lassoPts = null;
			this.request();
		}
		this.press = null;
	}

	private onMove = (e: PointerEvent) => {
		if (!this.pointers.has(e.pointerId)) return;
		const press = this.press;
		if (press && press.id === e.pointerId && !press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) > TAP_SLOP) {
			press.moved = true;
			this.el.win.clearTimeout(press.timer);
			// Rigid groups: their outlines stay where they were while cards are dragged out of them.
			if (press.drag?.length && !press.box && this.rigid()) this.holdGroups(press.drag.map((c) => c.id));
			// The selection's bars step aside while cards are dragged: the drop choices showed under them (10 Dec).
			if (press.drag?.length || press.ink?.length) this.canvas.wrapperEl.addClass("opc-paper-dragging");
			// A box picked with its cards (lasso, or several selected) moves with them, its bars and signs too (16 Dec).
			if (press.drag && (press.drag.length > 1 || press.box)) {
				this.localize();
				const ids = new Set(press.drag.map((c) => c.id));
				const rects = this.cards.filter((c) => ids.has(c.id)).map((c) => ({ x: c.x, y: c.y, w: c.w, h: c.h }));
				const sym = this.schema.belonging([...ids], rects);
				const first = this.cards.find((c) => ids.has(c.id));
				if (sym.size && first) press.carry = { sym, id: first.id, x: first.x, y: first.y };
			}
		}
		this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (press?.lasso && press.id === e.pointerId && this.pointers.size === 1) {
			const r = this.el.getBoundingClientRect();
			this.lassoPts?.push({ x: e.clientX - r.left, y: e.clientY - r.top });
			this.request();
			return;
		}
		if (press?.scale && press.id === e.pointerId && this.pointers.size === 1) {
			if (press.moved) this.scaleSelection(press, e.clientX, e.clientY);
			return;
		}
		if (press?.connect && press.id === e.pointerId && this.pointers.size === 1) {
			if (press.moved) {
				const r = this.el.getBoundingClientRect();
				this.pull = { ...press.connect, x: e.clientX - r.left, y: e.clientY - r.top };
				this.request();
			}
			return;
		}
		if (press && (press.drag || press.resize || press.ink) && press.id === e.pointerId && this.pointers.size === 1) {
			if (press.moved) {
				if (press.resize) this.resizeCard(press, e.clientX, e.clientY);
				else {
					this.dragCards(press, e.clientX, e.clientY);
					this.updateDropZone(press, e.clientX, e.clientY);
				}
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
			this.zoomAt(pinchStep(d, this.pinch.d), mx, my);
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
		// The lasso's line and the drop choice (cancelPress lets go of them).
		const lassoPts = this.lassoPts;
		const schemaPick = this.schemaOn ? this.schemaPick : null;
		let zone = this.dropZone;
		// "Group with this" groups only when the finger stayed on it a moment (15 Dec: cards only moved
		// close to another passed over it on the way and formed a sub-group): else the card stays where it was put.
		if (zone?.pick === "group" && (!this.groupSince || this.groupSince.target !== zone.target || performance.now() - this.groupSince.t < GROUP_HOLD_MS)) {
			logTrace("paper: drop on Group with this too quick, card placed only", zone.target);
			zone = { ...zone, pick: null };
		}
		this.groupSince = null;
		// Rigid groups: the cards let go outside the group they were in (as drawn while dragging).
		const leaving = press && press.id === e.pointerId && this.held && press.drag && !zone?.pick ? this.leavingGroups(press.drag) : [];
		if (press && press.id === e.pointerId) {
			this.cancelPress();
			if (press.link && press.moved) this.dropLink(press);
			else if (press.lasso) {
				const pts = lassoPts ?? [];
				if (press.moved && pts.length > 2) this.finishLasso(pts);
				else this.tap(e.clientX, e.clientY, press.card ?? null);
			} else if (press.scale) {
				if (press.moved) this.dropScale(press);
			} else if (press.connect) {
				this.pull = null;
				if (press.moved) this.dropConnector(press.connect, e.clientX, e.clientY);
				else this.request();
			} else if (press.resize && press.moved) this.dropResize(press);
			else if ((press.drag || press.ink) && press.moved) {
				this.dropCards(press);
				const carry = press.carry;
				this.schema.carrying = null;
				if (carry && !schemaPick && !zone?.pick) {
					this.localFor = null;
					this.localize();
					const c = this.cards.find((v) => v.id === carry.id);
					if (c && (c.x !== carry.x || c.y !== carry.y)) {
						const dx = c.x - carry.x;
						const dy = c.y - carry.y;
						this.schema.carry(carry.sym, (p) => ({ x: p.x + dx, y: p.y + dy }));
						logTrace("schema: symbols moved with the cards", String(carry.sym.size));
					}
				}
				if (this.schemaOn && press.drag?.length) {
					// Automatic schema mode: the indicator chosen places the cards; none: they stay where let go.
					if (schemaPick) this.applySchemaDrop(schemaPick, press.drag.map((c) => c.id));
					else {
						logTrace("schema: cards moved freely", press.drag.map((c) => c.id).join(","));
						// Bars the cards were put on step round them (15 Dec 21:00).
						if (this.schema.adaptBars(press.drag.map((c) => c.id))) logTrace("schema: bars follow the cards");
					}
				} else if (zone?.pick && press.drag?.length) this.restructure(zone.pick, zone.target, press.drag.map((c) => c.id), zone.edge, zone.hang, zone.box);
				else {
					// Past the sheet's edge: the new-page question, also for cards taken out of a group
					// (12 Dec: a card dragged out of its group over the top edge was never asked). While
					// it is asked, the map does not arrange itself again (that would pull the card back).
					const asked = !!press.drag?.length && this.askCardEdge(press.drag, press.dx ?? 0, press.dy ?? 0);
					if (leaving.length) this.leaveGroups(leaving, !asked);
				}
			} else if (press.badge) {
				if (!press.moved) this.toggleFold(press.badge);
			} else if (press.box && !press.moved) {
				this.sizingBox = press.box.id;
				// A collapsed frame or group opens with a tap; an open one shows its menu.
				if (press.box.folded) this.toggleFold(press.box.id, true);
				else this.boxMenu(press.box, e.clientX, e.clientY);
			}
			else if (!press.moved && !press.long && performance.now() - press.t < 450) {
				const link = this.linkAt(e.clientX, e.clientY);
				if (link) this.follow(link);
				else if (!this.openLinkIn(press.target) && !press.finger) this.tap(e.clientX, e.clientY, press.card ?? null);
			}
		}
		this.pointers.delete(e.pointerId);
		this.pointerKinds.delete(e.pointerId);
		if (this.pointers.size < 2 && this.pinch) {
			const st = this.drawStats;
			logTrace("paper: pinch end", `zoom ${this.zoomText(this.cam.z)}`, `apart ${Math.round(this.pinch.d)}`, `${st.frames} frames, avg ${st.frames ? Math.round(st.total / st.frames) : 0} ms, slowest ${Math.round(st.max)} ms`, this.drawCounts());
		}
		if (this.pointers.size < 2) this.pinch = null;
		if (this.pan?.id === e.pointerId) this.pan = null;
		// One finger left after a pinch: it goes on moving the view.
		if (this.pointers.size === 1 && !this.pan) {
			const [id, p] = [...this.pointers][0]!;
			this.pan = { id, x: p.x, y: p.y };
		}
	};

	/** Down pointers as the window saw them: a release outside the paper still counts. */
	private downIds = new Set<number>();
	private onWinDown = (e: PointerEvent) => {
		this.downIds.add(e.pointerId);
	};
	private onWinUp = (e: PointerEvent) => {
		this.downIds.delete(e.pointerId);
		const id = e.pointerId;
		// After the paper's own handlers: a release they never got still ends the pointer.
		this.el.win.setTimeout(() => {
			if (!this.pointers.has(id) || this.downIds.has(id)) return;
			this.forgetPointer(id);
		}, 0);
	};

	private forgetPointer(id: number): void {
		if (this.press?.id === id) this.cancelPress();
		this.pointers.delete(id);
		this.pointerKinds.delete(id);
		if (this.pointers.size < 2) this.pinch = null;
		if (this.pan?.id === id) this.pan = null;
	}

	private dropStalePointers(e: PointerEvent): void {
		for (const id of [...this.pointers.keys()]) {
			if (id === e.pointerId) continue;
			const kind = this.pointerKinds.get(id);
			if (e.pointerType === "pen" || kind === "pen" || !this.downIds.has(id)) {
				logTrace("paper: dropped pointer", `${kind ?? "?"}#${id}`, `on ${e.pointerType} press`);
				this.forgetPointer(id);
			}
		}
	}

	private onCancel = (e: PointerEvent) => {
		if (this.press?.id === e.pointerId) {
			// A link or card dragged then cancelled goes back where it was.
			if ((this.press.link || this.press.drag || this.press.resize || this.press.ink || this.press.scale) && this.press.moved) this.boardChanged();
			this.cancelPress();
		}
		this.pointers.delete(e.pointerId);
		if (this.pointers.size < 2) this.pinch = null;
		if (this.pan?.id === e.pointerId) this.pan = null;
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
		if ((e.key === "Delete" || e.key === "Backspace") && (this.sel.size || this.selInk.size || this.selEdge) && !this.locked) {
			e.preventDefault();
			if (this.selEdge) this.deleteEdge(this.selEdge);
			else this.deleteSelected();
			return;
		}
		if (e.key === "Escape" && this.schema.pen) {
			e.preventDefault();
			this.setSchemaPen(null);
			return;
		}
		if (e.key === "Escape" && this.dividing) {
			e.preventDefault();
			this.toggleDividing();
			return;
		}
		if (e.key === "Escape" && (this.sel.size || this.selInk.size || this.selEdge)) {
			e.preventDefault();
			this.selEdge = null;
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
		// The pen writes on a page: the map of all pages gives way to the page shown.
		if (this.allPages) this.toggleAllPages();
		if (this.inking) {
			api.stop(this.canvas);
			return;
		}
		// The board's own drawing mode (or another view's) gives way.
		if (api.active(this.canvas)) api.stop(this.canvas);
		this.startInk();
	}

	/** Drawing on the paper; one started before on another surface gives way quietly. */
	private startInk(): void {
		const api = inkHost.api;
		if (!api) return;
		// Tools are exclusive: the pen ends the paper's lasso, the divider tool and the schema pens.
		this.lassoOn = false;
		this.dividing = false;
		this.schema.setPen(null);
		this.divLive = null;
		const token = {};
		this.inkToken = token;
		this.inking = true;
		this.preview = null;
		this.el.addClass("is-inking");
		const surface = this.inkSurface();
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
			// Inside a card: what is drawn is that card's own (it moves with it).
			card: () => this.inside?.id ?? null,
		};
	}

	/** A stroke landed: drawn from inside a card, its drawing belongs to that card's own paper. */
	strokeAdded(carrier: CanvasNodeLike): void {
		const id = this.inside?.id;
		if (!id || !this.canvas.nodes.has(id) || this.ctx.data.node(carrier).get().kind !== "ink") return;
		const extra = this.ctx.data.node(carrier).get();
		if (extra.innerOf === id && extra.anchor === id) return;
		this.ctx.data.node(carrier).set({ innerOf: id, anchor: id });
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
				const inside = this.inside?.id;
				// Inside a card only its own drawings are there (the pen joins them, the eraser takes them).
				const own = (n: CanvasNodeLike) => !inside || this.ctx.data.node(n).get().innerOf === inside || this.ctx.data.node(n).get().anchor === inside;
				const reachable = (f: string | undefined) => depthOf(f) - depth < 2;
				if (!this.cam.f) return this.canvas.getIntersectingNodes({ minX: box.minX - margin, minY: box.minY - margin, maxX: box.maxX + margin, maxY: box.maxY + margin }).filter((n) => reachable(this.ctx.data.node(n).get().inkFrame) && own(n));
				if (this.modelDirty) this.build();
				this.localize();
				const out: CanvasNodeLike[] = [];
				for (const c of this.carriers) {
					if (!reachable(c.f)) continue;
					const b = c.box;
					if (b.x > box.maxX + margin || b.y > box.maxY + margin || b.x + b.width < box.minX - margin || b.y + b.height < box.minY - margin) continue;
					const n = this.canvas.nodes.get(c.id);
					if (n && own(n)) out.push(n);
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
		this.schema.destroy();
		this.over = null;
		this.handoff = null;
		this.canvas.wrapperEl.removeClass("opc-paper-over");
		this.canvas.wrapperEl.removeClass("opc-paper-dragging");
		this.el.removeEventListener("pointerdown", this.onPaperPress, true);
		this.canvas.wrapperEl.removeEventListener("pointerdown", this.onBarPress, true);
		this.canvas.wrapperEl.removeEventListener("click", this.onBarPress, true);
		this.el.win.removeEventListener("pointerup", this.onBarUp, true);
		this.el.win.removeEventListener("pointerdown", this.onWinDown, true);
		this.el.win.removeEventListener("pointerup", this.onWinUp, true);
		this.el.win.removeEventListener("pointercancel", this.onWinUp, true);
		this.clearRealItems();
		this.sideGroup?.remove();
		this.canvas.cardMenuEl?.querySelectorAll(":scope > :is(.opc-card-drawing, .opc-card-lasso)").forEach((el) => el.removeClass("is-active"));
		viewTargets.delete(this.spotOf);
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

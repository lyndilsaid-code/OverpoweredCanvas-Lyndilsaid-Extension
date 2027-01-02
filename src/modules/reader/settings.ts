import type { EpubLook } from "./epub-surface";
import { FLOW_LOOK, FLOW_SIZES, type FlowLook } from "./reflow-page";
import { BOX_LOOK, sanitizeBox, type BoxLook } from "./arrow-box";
import { WINDOW_LIST, sanitizeSpot, sanitizeWindowList, type PanelSpot, type WindowList, sanitizeWindows, type PageWindow } from "./page-windows";
import { NO_TREE, sanitizeTree, type PanelTree } from "./panel-tree";

export interface ReaderSettings {
	/** The library: this folder of the vault, its sub-folders are shelves. */
	folder: string;
	/** A finger or pen held this long (ms) on a highlight picks it up to drag it. */
	holdMs: number;
	/** What a link to a place in a book shows. */
	icon: string;
	/** The link before the quoted text, or after it. */
	position: "start" | "end";
	/** The highlight's color goes into the link. */
	withColor: boolean;
	/** Highlight colors. */
	colors: string[];
	/** The color used last (new highlights from "Copy link" or an area). */
	lastColor: string;
	/** Thickness of new underlines, in px. */
	underWidth: number;
	/** New highlights take a dark, see-through color of their own, unlike the ones before and after. */
	autoColor: boolean;
	/** New highlights go into the open drawer. */
	toDrawer: boolean;
	/** PDFs open in the reader (instead of Obsidian's or PDF++'s viewer). */
	pdfDefault: boolean;
	/** EPUB look. */
	look: EpubLook;
	/** PDFs as flowing text instead of their printed pages, and its look. */
	flowOn: boolean;
	flow: FlowLook;
	/** The words read from pictures have a light ground. */
	ocrShown: boolean;
	/** The children of an arrow leave the book in the order their arrows were drawn (else as they stand in the book). */
	arrowOrder: boolean;
	/** PDF zoom (1 = page width). */
	pdfZoom: number;
	/** The highlights panel is open. */
	panel: boolean;
	/** PDF pages dark: light text on black, pictures as they are. */
	pdfDark: boolean;
	/** Links to places in books (PDF++ links too) open in the reader. */
	linksInReader: boolean;
	/** Where a link opens the book: its tab when it is open (else a new one), or always a new tab. */
	linkTab: "reuse" | "new";
	/** With a tool on (highlighter, area, lasso): one finger scrolls and only the pen draws, or one finger draws too. */
	fingers: "scroll" | "draw";
	/** The page bar at the bottom: a slider to move quickly through the pages. */
	scrubber: boolean;
	/** The highlights panel lists them in the order they were made (all colors together), or in the book's order. */
	panelOrder: "taken" | "book";
	/** The arrow box: how it looks and where it is. */
	box: BoxLook;
	/** Dragging the edge of a window on a page: more or less of the page, or all of it larger or smaller. */
	windowEdge: "more" | "scale";
	/** The list of those windows: open or not, and where. */
	windowList: WindowList;
	/** Several windows open at once; off, the saved views take turns in one panel, whose corner is `windowSpot`. */
	windowsMany: boolean;
	windowSpot: PanelSpot | null;
	/** Outside the reader: the same corner, and where the list of all saved windows stands. */
	outsideSpot: PanelSpot | null;
	outsideList: WindowList;
	/** The windows kept in every PDF (each names its book), and those on other files and views. */
	windowsKept: readonly PageWindow[];
	/** Their folders, order and names, and those of the windows kept with their books. */
	windowTree: PanelTree;
}

export const DEFAULT_COLORS = ["#ffd43b", "#8ce99a", "#74c0fc", "#faa2c1", "#ffa94d", "#b197fc"];

export const READER_DEFAULTS: ReaderSettings = {
	folder: "Library",
	holdMs: 350,
	icon: "📖",
	position: "start",
	withColor: true,
	colors: DEFAULT_COLORS,
	lastColor: DEFAULT_COLORS[0]!,
	autoColor: false,
	underWidth: 5,
	toDrawer: true,
	pdfDefault: false,
	look: { fontSize: 100, font: "", lineHeight: 1.6, width: 40, theme: "auto", justify: false, paged: false, margin: 0 },
	flowOn: false,
	flow: FLOW_LOOK,
	ocrShown: false,
	arrowOrder: false,
	pdfZoom: 1,
	panel: false,
	pdfDark: false,
	linksInReader: true,
	linkTab: "reuse",
	fingers: "scroll",
	scrubber: true,
	panelOrder: "taken",
	box: BOX_LOOK,
	windowEdge: "more",
	windowList: WINDOW_LIST,
	windowsMany: false,
	windowSpot: null,
	outsideSpot: null,
	outsideList: WINDOW_LIST,
	windowsKept: [],
	windowTree: NO_TREE,
};

const HEX = /^#[0-9a-f]{6}$/i;
const num = (v: unknown, min: number, max: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d);

export function sanitizeReader(raw: unknown, d: ReaderSettings): ReaderSettings {
	const s = (raw ?? {}) as Partial<ReaderSettings>;
	const look = (s.look ?? {}) as Partial<EpubLook>;
	const flow = (s.flow ?? {}) as Partial<FlowLook>;
	const colors = Array.isArray(s.colors) ? s.colors.filter((c): c is string => typeof c === "string" && HEX.test(c)).slice(0, 16) : d.colors;
	return {
		folder: typeof s.folder === "string" && s.folder.trim() ? s.folder.trim().replace(/^\/+|\/+$/g, "") : d.folder,
		fingers: s.fingers === "draw" ? "draw" : "scroll",
		holdMs: num(s.holdMs, 100, 2000, d.holdMs),
		icon: typeof s.icon === "string" && s.icon.trim() && !/[[\]|]/.test(s.icon) ? s.icon.trim() : d.icon,
		position: s.position === "end" ? "end" : "start",
		withColor: typeof s.withColor === "boolean" ? s.withColor : d.withColor,
		colors: colors.length ? colors : d.colors,
		lastColor: typeof s.lastColor === "string" && HEX.test(s.lastColor) ? s.lastColor : d.lastColor,
		autoColor: typeof s.autoColor === "boolean" ? s.autoColor : d.autoColor,
		underWidth: Math.round(num(s.underWidth, 2, 12, d.underWidth)),
		toDrawer: typeof s.toDrawer === "boolean" ? s.toDrawer : d.toDrawer,
		pdfDefault: typeof s.pdfDefault === "boolean" ? s.pdfDefault : d.pdfDefault,
		look: {
			fontSize: num(look.fontSize, 50, 400, d.look.fontSize),
			font: typeof look.font === "string" && !/[;{}<>]/.test(look.font) ? look.font : d.look.font,
			lineHeight: look.lineHeight === 0 ? 0 : num(look.lineHeight, 1, 3, d.look.lineHeight),
			width: look.width === 0 ? 0 : num(look.width, 20, 120, d.look.width),
			theme: look.theme === "light" || look.theme === "sepia" || look.theme === "dark" ? look.theme : "auto",
			justify: typeof look.justify === "boolean" ? look.justify : d.look.justify,
			paged: typeof look.paged === "boolean" ? look.paged : d.look.paged,
			margin: num(look.margin, 0, 35, d.look.margin),
		},
		ocrShown: s.ocrShown === true,
		arrowOrder: s.arrowOrder === true,
		flowOn: typeof s.flowOn === "boolean" ? s.flowOn : d.flowOn,
		flow: {
			size: Math.round(num(flow.size, ...FLOW_SIZES, d.flow.size)),
			font: typeof flow.font === "string" && !/[;{}<>]/.test(flow.font) ? flow.font : d.flow.font,
			lineHeight: num(flow.lineHeight, 1, 3, d.flow.lineHeight),
			width: flow.width === 0 ? 0 : num(flow.width, 20, 120, d.flow.width),
			justify: typeof flow.justify === "boolean" ? flow.justify : d.flow.justify,
		},
		pdfZoom: num(s.pdfZoom, 0.4, 5, d.pdfZoom),
		panel: typeof s.panel === "boolean" ? s.panel : d.panel,
		pdfDark: typeof s.pdfDark === "boolean" ? s.pdfDark : d.pdfDark,
		linksInReader: typeof s.linksInReader === "boolean" ? s.linksInReader : d.linksInReader,
		linkTab: s.linkTab === "new" ? "new" : "reuse",
		scrubber: typeof s.scrubber === "boolean" ? s.scrubber : d.scrubber,
		panelOrder: s.panelOrder === "book" ? "book" : "taken",
		box: sanitizeBox(s.box),
		windowEdge: s.windowEdge === "scale" ? "scale" : "more",
		windowList: sanitizeWindowList(s.windowList),
		windowsMany: s.windowsMany === true,
		windowSpot: sanitizeSpot(s.windowSpot),
		outsideSpot: sanitizeSpot(s.outsideSpot),
		outsideList: { ...sanitizeWindowList(s.outsideList), open: false },
		windowsKept: sanitizeWindows(s.windowsKept).filter((w) => !!w.book || !!w.view),
		windowTree: sanitizeTree(s.windowTree),
	};
}

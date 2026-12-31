/**
 * Enhanced Markdown: the surface (Lyndilsaid Extension, 16 Dec). A note shown on sheets of paper
 * with the zoom of the Infinite paper: pinch, the wheel with Ctrl, or the buttons; the pen writes
 * on it at any zoom with the same ink as the paper; a tap on a block edits that block's Markdown.
 *
 * How it is drawn:
 * - The note is read as blocks (blocks.ts); each is drawn by Obsidian's own Markdown renderer,
 *   so it looks as in reading view, then the blocks are poured onto sheets (flow.ts).
 * - Only the sheets are moved by the camera, each with one transform worked out here in full
 *   precision (the numbers the browser gets stay small at any depth); sheets out of sight are not
 *   painted. The text is real text, so it is sharp at every zoom.
 * - The ink is drawn on one canvas over the sheets, stroke by stroke from the block it sticks to.
 */
import { viewTargets, type ViewSpot } from "../note-blocks/api";
import { cardCarryHost } from "../../core/card-carry";
import { PalmGuard } from "../../ui/palm-guard";
import { penSamples } from "../../core/pen-samples";
import { openMapPeek } from "./map-peek";
import { textareaBox, type EditBox } from "./edit-box";
import { openImageView } from "./image-view";
import { watchWindows } from "./pop-window";
import type { Component } from "obsidian";
import { setIcon } from "obsidian";
import type { Translate } from "../../i18n";
import { strokeOutline, unpack, hitsStroke, type InkPoint, pack } from "../../geometry/ink";
import { inkBucket, inkColor, strokeGeom, strokeOpacity } from "../infinite-paper/render";
import { PAPER_FORMATS, PX_PER_MM } from "../paper/layout";
import { familyCss, hasFont } from "../text-align/fonts";
import { navControl } from "../../ui/nav-controls";
import { copyText, cutsOf, ordered, replaceCuts, shownAt, toggleSign, type BlockCut, type TextPoint, type TextRange } from "./text-select";
import { branchOut } from "./branch-note";
import { navSpeed, navSpeedHost } from "../nav-speed/layer";
import { fasterFactor } from "../nav-speed/gain";
import { appendBlock, parseBlocks, replaceLines, splitLines, stillThere, toggleTask, type MdBlock } from "./blocks";
import { columnHops, columnWidth, flowSections, sheetPositions, spans, type NoteLayout, type PageFormatSpec, type SectionFlow, type SectionItem } from "./pages";
import { blockAnchor, blockAt, followBlocks, followRange, resolveAnchor, sameAnchor, type InkAnchor, type InkFile, type InkStroke, type LineFont, type UserBreak, type WordMark } from "./ink";
import { editable, joinDown, joinUp, neighbour, onFirstLine, onLastLine, splitAt } from "./flow-edit";
import { flowParts } from "./paragraph";
import { outlineFacts, presetLook, TEXT_PRESETS, type OutlineFacts, type PresetLook, type TextPreset } from "./presets";
import { readNotes, removeNote, shownText, writeNote, type NoteAnchor } from "./notes";
import { canDrop, changeLevel, indentUnit, insertItems, itemsOfLines, moveBlocks, roots, siblingOf, subtreeEnd, appendToLine, type DropWhere } from "./outline-edit";
import { inPolygon } from "../../geometry/ink";
import { LEVEL_COLORS, levels, zoomBlocks, zoomLevels, symbolShape, symbolWidth, type ColorScope, type LevelInfo } from "./hierarchy";
import { CONV_KINDS, DEFAULT_STYLES, LOOK_KINDS, REST_MODES, allNodes, convTree, cellKey, boxMarkdown, canvasToLines, convCanvas, convRanges, roomRanges, isRoom, layoutConv, mermaidOf, rangeFor, styleOf, type Conv, type ConvKind, type ConvStyle, type BoxShape, type LineStyle, type RestMode, type ConvRange, type ConvTarget, type LookKind } from "./convert";
import { ConvView } from "./convert-view";
import { showsSubGrid } from "../presentation/zoom-reveal";
import { buildIndex, findMentions, targetBlock, writtenLinks, type LinkIndex, type LinkName } from "./autolinks";
import { findQuote, occurrenceAt, recognize } from "./smart-pen";
import { rangeRects, textIndex, wordBoxes, type TextIndex } from "./text-geo";
import { barButtonsHost } from "../bar-buttons/api";
import type { CanvasFileData } from "../../data/json-canvas";

export type SmdTool = "text" | "select" | "pen" | "highlighter" | "eraser" | "marker";
/** Session 9: what the word marker puts on the words it is drawn across, and the boxes' borders. */
export const MARKER_KINDS = ["underline", "box", "halfbox", "ellipse", "highlight"] as const;
export type MarkerKind = (typeof MARKER_KINDS)[number];
export const BOX_STYLES = ["round", "sharp", "dashed", "double", "thick"] as const;
export type BoxStyle = (typeof BOX_STYLES)[number];
/** The usual highlighter yellow (a mark's background by default). */
const MARK_YELLOW = "#ffd43b";
export type PageFormat = keyof typeof PAPER_FORMATS | "custom";
/** The limits of a page size of one's own (mm). */
export const OWN_PAGE = { min: 60, max: 1200 };
export type IndentMode = "normal" | "symbols" | "off";

export interface SurfaceSettings {
	format: PageFormat;
	/** The page of one's own (mm), as wide and tall as given in portrait. */
	formatW: number;
	formatH: number;
	/** Margin around the text (mm). */
	margin: number;
	/** Room between sheets (px). */
	gap: number;
	/** Text size on the sheet (px at 100 %). */
	textSize: number;
	/** Deepest zoom (times the sheet's own size). */
	maxZoom: number;
	/** A tap on a block (with the text tool) edits it. */
	tapEdit: boolean;
	/** Obsidian's own editor in a block (live preview); off = a plain text box (24 Dec). */
	liveEdit?: boolean;
	/** The color round the pages (26 Dec), "" = the theme's. */
	deskColor?: string;
	/** A new hidden page's link after its line, and its way back ("" = the usual ones): as last chosen. */
	pageLink?: string;
	pageBack?: string;
	/** The form "Where it is in the map" opens in (24 Dec). */
	peekKind?: ConvKind;
	/** Phase 4: a tap on a block selects it first (its line tools show; a second tap edits), or edits at once. */
	tapFirst: "select" | "edit";
	tool: SmdTool;
	penColor: string;
	penSize: number;
	hlColor: string;
	hlSize: number;
	/** Phase 2: a small section index ("2.3.1") before headings and list items. */
	showIndex: boolean;
	/** Level colors on; which blocks take them (items only, from the first color under each heading, or headings too) and what is colored. */
	levelColors: boolean;
	colorScope: ColorScope;
	colorTarget: "text" | "marker";
	colors: string[];
	/** How list levels are shown: indented, with symbols (no indent), or going past the page's edge. */
	indentMode: IndentMode;
	/** Past the edge: indent per level (em) and the narrowest a block gets (share of the text width, %). */
	offIndent: number;
	offWidth: number;
	/** One size for everything (text, headings, symbols): times the text size. */
	scale: number;
	/** Zoom on a block: shown as if it were the whole note (levels counted again from it), or only the rest hidden. */
	zoomMode: "alone" | "hide" | "title";
	/** Phase 3, for notes without their own: landscape sheets, columns, book mode, pages going down or across. */
	landscape: boolean;
	columns: number;
	book: boolean;
	/** Book mode: headings up to this level run across the page. */
	bookLevel: number;
	pageFlow: "down" | "across" | "three";
	/** Room between columns (mm). */
	colGap: number;
	/** Book mode: how tall a row of columns gets (share of the page's text height) before the text goes on in a new row. */
	bookRow: number;
	/** Phase 5: the look of each kind of converted part, and what a tap on a part (not on a box) does. */
	convStyles: Record<ConvKind, ConvStyle>;
	convTap: "open" | "none";
	/** 23 Dec (session 7): what a new conversion takes, and how deep it goes (0: all), as last chosen in its menu. */
	convTarget: ConvTarget;
	convDepth: number;
	/** Phase 6: words that are a note's name shown as links (shortest name, case, only the first mention); portals at the sheet's edge. */
	autoLinks: boolean;
	autoLinkMin: number;
	autoLinkCase: boolean;
	autoLinkFirst: boolean;
	portals: boolean;
	portalSide: "right" | "left";
	portalAuto: boolean;
	/** Phase 7: the pen reads strokes over words as marks tied to them (which kinds), their line width, the underline's look, free strokes following their word. */
	smartPen: boolean;
	smartBox: boolean;
	smartUnderline: boolean;
	smartDivider: boolean;
	markWidth: number;
	underlineStyle: "single" | "double" | "wavy";
	markKind: MarkerKind;
	boxStyle: BoxStyle;
	/** A background for boxes, half boxes and circles: none, the highlighter yellow, or the line's own color (lighter). */
	markFill: "none" | "yellow" | "auto";
	reanchor: boolean;
	/**
	 * 23 Dec: how wide the page is shown. fit = the page fills the screen's width and the view moves
	 * only up and down; text = the page is as wide as the screen at the text's own size (the text
	 * wraps to the screen); free = moves every way, as before.
	 */
	widthMode: "fit" | "text" | "free";
	/** No pages: the whole note on one sheet as tall as the text. */
	continuous: boolean;
	/** 30 Dec: a line in the heading's color above every heading, in every way the pages stand (absent: only with pages side by side), and how thick lines are (px at 100 %). */
	headRules?: boolean;
	ruleWidth: number;
	/** The last thickness (px at the text size) and color given to a line put in by hand (23 Dec). */
	lineSize?: number;
	lineColor?: string;
	/** Arrows at each column's end to the next column's start (and back), 23 Dec; moving there animated. */
	colArrows: boolean;
	colAnim: boolean;
	justify: boolean;
	/** Session 8: how the outline reads (only the view). */
	preset: TextPreset;
	/** Margins above and below the text (mm); `margin` is the sides'. */
	marginTop: number;
	marginBottom: number;
	/** A text block that does not fit at a page's foot is split at a line (else it goes whole to the next page). */
	splitText: boolean;
	/** Tables, code and other objects: split at a row or line, or moved whole to the next page. Pictures are never cut. */
	splitObjects: "split" | "move";
	/** The room a block moved whole leaves at a page's foot is filled with a frame. */
	fillGaps: boolean;
	/** 26 Dec: colors kept by hand for the pen and the highlighter, beside the ready ones. */
	penSaved: string[];
	hlSaved: string[];
	/** The font of every note without its own ("" = the theme's), and the last ones used. */
	font: string;
	fontsUsed: string[];
}

export interface SurfaceHost {
	t: Translate;
	/** Obsidian's own editor for a block (live preview); none = a plain text box. */
	makeEditBox?(): EditBox | null;
	settings(): SurfaceSettings;
	/** Pen bar choices are kept (tool, colors, sizes). */
	saveTool(patch: Partial<SurfaceSettings>): void;
	/** Draws Markdown into `el` (Obsidian's renderer), its embeds owned by `owner`. */
	render(markdown: string, el: HTMLElement, owner: Component): Promise<void>;
	/** A new Component for one block's embeds. */
	component(): Component;
	/** The note's text changed here (from `before`): save it. */
	write(before: string, after: string): void;
	saveInk(ink: InkFile): void;
	/** Phase 4: keeps a picture in the vault (attachments folder) and gives the link to embed it. */
	saveAttachment(name: string, data: ArrayBuffer): Promise<string>;
	/** A new drawing (a canvas that opens in the Infinite paper) and the link to embed it. */
	createDrawing(): Promise<string>;
	/** Opens an embedded drawing (a canvas) beside the note. */
	openDrawing(link: string): void;
	/** A drawing (an inner infinite paper) holding a picture of the note, to draw on it; gives the link to embed in its place. */
	pictureDrawing(src: string): Promise<string>;
	openLink(href: string, newTab: boolean): void;
	/** Phase 5: writes a part's canvas (a new file when `path` is null or gone) and opens it on the Infinite paper beside the note; gives its path. */
	openPartCanvas(path: string | null, canvas: CanvasFileData, name: string, fresh: boolean): Promise<string>;
	copyText(text: string): void;
	/** 26 Dec: a new note beside this one with `text` (which gets the link back to `backTo`, a block of this note); gives the link to it. */
	createNote?(name: string, text: (back: string) => string, backTo: string): Promise<string>;
	/** Phase 6: the names (and aliases) of the vault's notes, this note's own left out. */
	noteNames(): LinkName[];
	/** A link's path is this note (an empty path is). */
	isSelf(path: string): boolean;
	hoverLink?(evt: MouseEvent, el: HTMLElement, href: string): void;
	/** Something to show briefly (a Notice). */
	notice(text: string): void;
	isDark(): boolean;
	/** Every font there is (the system's and the imported ones), to choose one. */
	pickFont?(current: string, choose: (family: string) => void): void;
}

export interface SmdCamera {
	/** Sheet px at the view's top-left corner. */
	x: number;
	y: number;
	/** Screen px per sheet px. */
	z: number;
}

interface BlockView {
	/** What it shows (kind, nesting and text): a block with the same look is reused. */
	look: string;
	el: HTMLElement;
	owner: Component | null;
	height: number;
	gutter: HTMLElement | null;
	body: HTMLElement;
	/** Where it may be cut across pages, for the size it was measured at. */
	breaks?: { key: string; list: number[] };
	/** A wide block moved sideways on its own (px), the page staying still. */
	side?: number;
}

/** Kinds that are text (split by `splitText`), and objects (split by `splitObjects`). */
const TEXT_KINDS = new Set<string>(["para", "item", "quote"]);
const OBJECT_KINDS = new Set<string>(["table", "code", "math"]);

/** A press that is a tap until it moves (then it moves the view, or a wide block sideways). */
interface TapGesture {
	kind: "tap";
	id: number;
	x: number;
	y: number;
	target: EventTarget | null;
	moved: boolean;
	cam: SmdCamera;
	block: number;
	hold: number;
	lasso: boolean;
	/** The block whose words were pressed (text tool): held, or dragged with the mouse, it selects text. */
	textBlock: number;
	/** While the page fits the screen: the one way this move goes. */
	axis?: "x" | "y";
	/** The last moves (for a glide after a quick swipe). */
	trail?: { t: number; x: number; y: number }[];
	/** The wide block this move slides sideways. */
	side?: number;
}

type Step = { kind: "text"; before: string; after: string } | { kind: "ink"; before: InkStroke[]; after: InkStroke[]; mb?: WordMark[]; ma?: WordMark[] } | { kind: "convs"; before: Conv[]; after: Conv[] } | { kind: "breaks"; before: UserBreak[]; after: UserBreak[] } | { kind: "fonts"; before: LineFont[]; after: LineFont[] };

const MIN_ZOOM = 0.05;
/** A press that moves less than this (px) is a tap. */
const TAP_SLOP = 8;
/** Holding a block this long (ms) without moving picks it up to move it. */
const HOLD_MS = 450;
/** How long a selection dragged in an open block stays still before it can go on into other blocks. */
const SETTLE_MS = 350;
/** Item indent per level and the room for its bullet (em). */
const ITEM_INDENT = 1.6;
/** Pictures that can be drawn on (embedded in a line). */
const PICTURE = /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i;
const ITEM_GUTTER = 1.5;
const BULLETS = ["•", "◦", "▪"];
const SIZES = [1, 2, 4, 8, 16];
/** The ready colors of the pen and of the highlighter. */
const PEN_COLORS = ["#1e1e1e", "#e03131", "#f08c00", "#2f9e44", "#1971c2", "#7048e8", "#868e96", "#ffffff"] as const;
const HL_COLORS = ["#ffd43b", "#69db7c", "#74c0fc", "#f783ac", "#ffa94d", "#b197fc"] as const;
/** Common text fonts offered at once, where the device has them (the whole list is one tap further). */
const FONT_CHOICES = ["Avenir Next", "Georgia", "Palatino", "Baskerville", "Charter", "Iowan Old Style", "Helvetica Neue", "Arial", "Verdana", "Trebuchet MS", "Times New Roman", "Cambria", "Calibri", "Gill Sans", "Optima", "Noteworthy", "Courier New", "Noto Serif", "Roboto"];

const paths = new WeakMap<object, Path2D>();

/** A stroke's outline as a 2D path (its stored units), made once. */
function strokePath(s: InkStroke): Path2D {
	let p = paths.get(s);
	if (p) return p;
	const g = strokeGeom(s);
	p = new Path2D();
	const o = g.outline;
	const n = o.length / 2;
	if (n >= 2) {
		p.moveTo(o[0]!, o[1]!);
		for (let i = 1; i < n; i++) {
			const x0 = o[(i - 1) * 2]!;
			const y0 = o[(i - 1) * 2 + 1]!;
			const x1 = o[i * 2]!;
			const y1 = o[i * 2 + 1]!;
			p.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
		}
		p.closePath();
	} else {
		p.arc(s.pts[0] ?? 0, s.pts[1] ?? 0, s.size / 2, 0, Math.PI * 2);
	}
	paths.set(s, p);
	return p;
}


/** A rounded rectangle on the path. */
function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
	const k = Math.min(r, w / 2, h / 2);
	g.moveTo(x + k, y);
	g.arcTo(x + w, y, x + w, y + h, k);
	g.arcTo(x + w, y + h, x, y + h, k);
	g.arcTo(x, y + h, x, y, k);
	g.arcTo(x, y, x + w, y, k);
	g.closePath();
}

/** Takes away automatic links (their words stay). */
function unlink(el: HTMLElement): void {
	const links = el.querySelectorAll(".opc-smd-autolink");
	if (!links.length) return;
	links.forEach((a) => a.replaceWith(a.ownerDocument.createTextNode(a.textContent ?? "")));
	el.normalize();
}

/** Puts automatic links on the names found in an element's text (not inside links, code, math or our own marks). With `seen`, each note only once. */
function linkText(el: HTMLElement, index: LinkIndex, seen: Set<string> | null): void {
	const doc = el.ownerDocument;
	const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
		acceptNode: (n) => ((n.parentElement?.closest("a, code, pre, .math, .opc-smd-lead, .opc-smd-gutter, .internal-embed, .opc-smd-check") ?? null) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
	});
	const nodes: Text[] = [];
	for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
	for (const node of nodes) {
		const text = node.data;
		const found = findMentions(text, index).filter((m) => {
			if (!seen) return true;
			if (seen.has(m.target)) return false;
			seen.add(m.target);
			return true;
		});
		if (!found.length) continue;
		const frag = doc.createDocumentFragment();
		let at = 0;
		for (const m of found) {
			if (m.start > at) frag.appendChild(doc.createTextNode(text.slice(at, m.start)));
			const a = doc.createElement("a");
			a.className = "internal-link opc-smd-autolink";
			a.dataset.href = m.target;
			a.setAttribute("href", m.target);
			a.textContent = text.slice(m.start, m.end);
			frag.appendChild(a);
			at = m.end;
		}
		if (at < text.length) frag.appendChild(doc.createTextNode(text.slice(at)));
		node.replaceWith(frag);
	}
}

/** What sits over the paper: a press there is not one on the page. */
const NOT_PAPER = ".opc-smd-bar, .opc-smd-nav, .opc-smd-editor, .opc-smd-pop";

export class MdSurface {
	readonly el: HTMLElement;
	private readonly desk: HTMLElement;
	private readonly ink: HTMLCanvasElement;
	private readonly measure: HTMLElement;
	private readonly bar: HTMLElement;
	private readonly nav: HTMLElement;
	private readonly pageLabel: HTMLElement;
	/** Phase 4: the selected blocks (indexes), the line tools over them, and what follows a drag. */
	selected = new Set<number>();
	private readonly lineBar: HTMLElement;
	private readonly dropLine: HTMLElement;
	private readonly ghost: HTMLElement;
	/** Blocks to select again once the note is read after a move ({kind, body} and where they were). */
	private reselect: { kind: string; body: string; near: number }[] | null = null;
	private sheetEls: HTMLElement[] = [];
	/** Phase 5: the converted parts (by id), where they are now, and a start marked for the next one. */
	private convViews = new Map<string, ConvView>();
	/** Zoom grid parts (session 12b): the boxes showing their sub-grid, per part (while the note is open). */
	private zgOpen = new Map<string, Set<number>>();
	private zgTimer = 0;
	ranges: ConvRange[] = [];
	private convOf = new Map<number, ConvRange>();
	/**
	 * Session 6: blocks cut from a part (past its depth, or a box's branch on its own), shown after
	 * it as the part's `rest` says: the box they hang from, its part, how deep they are under it,
	 * and the heading level they start from (headings mode).
	 */
	private restOf = new Map<number, { cut: number; id: string; mode: RestMode; rel: number; h: number }>();
	private convStart: number | null = null;
	/** Phase 7: where each word mark is now (sheet px, line by line), and how far free strokes moved with their word. */
	private markGeo = new Map<WordMark, { x: number; y: number; w: number; h: number }[]>();
	/** Session 9: a mark's syllable lines and its pieces (sheet px). */
	private markCuts = new Map<WordMark, { lines: { x: number; y: number; h: number }[]; segs: { x: number; y: number; w: number; h: number }[][] }>();
	/** Session 9: marks picked with the lasso (their own menu). */
	private pickedMarks: WordMark[] = [];
	private strokeShift = new Map<InkStroke, { x: number; y: number; s: number }>();
	/** Phase 6: the names automatic links look for (made again when notes change), and the signs at the sheets' edges. */
	private linkIndex: LinkIndex | null = null;
	private linkVersion = 0;
	private linkedKey = "";
	private portalEls: HTMLElement[] = [];
	/** Session 8: the yellow signs of annotations, the last words chosen in the editor, the annotation open now. */
	private noteSignEls: HTMLElement[] = [];
	private editSel: { index: number; start: number; end: number; text: string; at: number } | null = null;
	private notePane: { id: string; el: HTMLElement; surface: MdSurface; recorder?: MediaRecorder } | null = null;
	/** Where a portal inside the note was taken from (its sign back sits at the target). */
	private back: { cam: SmdCamera; target: number; page: number } | null = null;
	text = "";
	blocks: MdBlock[] = [];
	/** Each block's section index, depth and color slot. */
	levels: LevelInfo[] = [];
	private views: (BlockView | null)[] = [];
	private flow: SectionFlow = { placed: [], sheets: [], pieces: [], fillers: [], rules: [] };
	/** Where each sheet is (sheet px, from the first sheet's corner). */
	private pos: { x: number; y: number }[] = [];
	/** The page formats of the last layout (the note's own first). */
	private formatList: PageFormatSpec[] = [];
	private flingRaf = 0;
	private detachSpeed: (() => void) | null = null;
	/** The view's width at the last layout (the page follows it while the text fits the screen). */
	private lastWidth = 0;
	/** Copies showing the rest of split blocks, and the frames filling page feet. */
	private pieceEls: HTMLElement[] = [];
	cam: SmdCamera = { x: 0, y: 0, z: 1 };
	private fitted = false;
	private generation = 0;
	inkFile: InkFile = { v: 1, strokes: [] };
	/** Each stroke's block now (index into blocks), -1 for a sheet anchor. */
	private strokeBlock = new Map<InkStroke, number>();
	private readonly undoList: Step[] = [];
	private readonly redoList: Step[] = [];
	private editor: { ta: EditBox; index: number | "end"; block: MdBlock | null; insertAt?: number; last?: number } | null = null;
	/** 26 Dec: text selected across blocks (in the text each block shows), its boxes (sheet px), its two handles and its bar. */
	private textSel: TextRange | null = null;
	private textGeo: { x: number; y: number; w: number; h: number }[] = [];
	private readonly textWords = new Map<number, { ti: TextIndex; words: ReturnType<typeof wordBoxes> } | null>();
	private readonly textFull = new Map<number, { x: number; y: number; w: number; h: number }[]>();
	private readonly selHandles: [HTMLElement, HTMLElement];
	private readonly selBar: HTMLElement;
	/** 26 Dec: the pen's colors, always at hand while it writes. */
	private readonly colorBar: HTMLElement;
	private selScroll = 0;
	/** Blocks in the order they are laid out, as the pages flow (branches on a page of their own come last). */
	/** The window just closed, so that the same one opened again at once stays where it was. */
	private popWas: { cls: string; top: number; style: string; sized: boolean; at: number } | null = null;
	/** A move from block to block is writing the note: the editor's blur must not commit meanwhile. */
	private flowing = false;
	private readonly pointers = new Map<number, { x: number; y: number; type: string }>();
	private gesture:
		| { kind: "none" }
		| TapGesture
		| { kind: "lasso"; id: number; pts: { x: number; y: number }[] }
		| { kind: "drag"; id: number; moving: number[]; drop: { target: number; where: DropWhere } | null; x: number; y: number }
		| { kind: "pinch"; d: number; mx: number; my: number; cam: SmdCamera }
		| { kind: "draw"; id: number; pts: InkPoint[]; sheet: number }
		| { kind: "textsel"; id: number; base: TextRange; word: boolean; ox: number; oy: number; x: number; y: number }
		| { kind: "erase"; id: number; before: InkStroke[]; mb: WordMark[]; hit: boolean } = { kind: "none" };
	/** An Apple Pencil (or other pen) was used: fingers then only move and zoom. */
	penSeen = false;
	/** Zoom tool on: a pen (or mouse) tap chooses the block to show alone; fingers still move. */
	zoomTool = false;
	/** The block shown alone with its sub-outline (none: the whole note). */
	private zoomAnchor: InkAnchor | null = null;
	private raf = 0;
	private settleTimer = 0;
	private relayoutTimer = 0;
	private inkTimer = 0;
	private readonly resize: ResizeObserver;
	private readonly blockResize: ResizeObserver;
	private destroyed = false;
	/** Called after every layout (tests and the view wait on it). */
	onLaid: (() => void) | null = null;

	constructor(
		parent: HTMLElement,
		private readonly host: SurfaceHost,
		start?: Partial<SmdCamera> | null,
	) {
		const doc = parent.ownerDocument;
		this.el = parent.createDiv({ cls: "opc-smd" });
		// Obsidian's mobile swipes (side panels, the pull-down command palette) leave this view alone:
		// a stroke or a scroll here never opens a menu by accident.
		this.el.setAttr("data-ignore-swipe", "true");
		// Focusable, for Ctrl/Cmd+Z and Page Up / Page Down.
		this.el.tabIndex = -1;
		this.desk = this.el.createDiv({ cls: "opc-smd-desk" });
		// Backgrounds of marks go under the words (23 Dec): their own canvas, blended so the text shows
		// through untouched (multiply on a light page, screen on a dark one).
		this.under = this.el.createEl("canvas", { cls: "opc-smd-ink opc-smd-ink-under" });
		this.ink = this.el.createEl("canvas", { cls: "opc-smd-ink" });
		this.measure = this.el.createDiv({ cls: "opc-smd-sheet opc-smd-measure markdown-rendered" });
		this.bar = this.el.createDiv({ cls: "opc-smd-bar" });
		this.offBar = barButtonsHost.viewBar?.(this.bar, "sheets", { edge: "right" });
		this.colorBar = this.el.createDiv({ cls: "opc-smd-bar opc-smd-colorbar" });
		this.nav = this.el.createDiv({ cls: "opc-smd-nav" });
		this.pageLabel = this.nav.createDiv({ cls: "opc-smd-page" });
		this.lineBar = this.el.createDiv({ cls: "opc-smd-linebar" });
		this.selBar = this.el.createDiv({ cls: "opc-smd-linebar opc-smd-selbar" });
		const handle = (end: string) => this.el.createDiv({ cls: `opc-smd-selhandle is-${end}`, attr: { "data-end": end } });
		this.selHandles = [handle("start"), handle("end")];
		this.dropLine = this.el.createDiv({ cls: "opc-smd-dropline" });
		this.ghost = this.el.createDiv({ cls: "opc-smd-ghost" });
		viewTargets.add(this.spotOf);
		this.unwatchWindows = watchWindows(this.el);
		this.desk.addEventListener("scroll", this.onOwnScroll);
		this.el.addEventListener("scroll", this.onOwnScroll);
		if (start && typeof start.z === "number" && start.z > 0) {
			this.cam = { x: start.x ?? 0, y: start.y ?? 0, z: start.z };
			this.fitted = true;
		}
		this.paintDesk();
		this.renderBar();
		this.renderNav();
		this.guard = new PalmGuard(
			this.el,
			{ get: () => ({ ...this.cam }), set: (cam) => ((this.cam = { ...(cam as SmdCamera) }), this.draw()) },
			false,
			(target) => this.drawTool() && !(target as HTMLElement | null)?.closest?.(NOT_PAPER),
		);
		this.el.addEventListener("pointerdown", this.onDown);
		this.el.addEventListener("pointermove", this.onMove);
		this.el.addEventListener("pointerup", this.onUp);
		this.el.addEventListener("pointercancel", this.onCancel);
		this.el.addEventListener("wheel", this.onWheel, { passive: false });
		// The navigation speed: the wheel through its layer, fingers here (dragPan, the pinch).
		this.detachSpeed = navSpeedHost.attach?.(this.el, { pointers: false }) ?? null;
		// Links are followed by our own tap (a click would also make the browser go to their address).
		this.el.addEventListener("click", this.onClick, true);
		this.el.addEventListener("mouseover", this.onHover);
		doc.defaultView?.addEventListener("pointerup", this.onWinUp, true);
		doc.defaultView?.addEventListener("pointercancel", this.onWinUp, true);
		this.el.addEventListener("keydown", this.onKey);
		this.resize = new ResizeObserver(() => this.sized());
		this.resize.observe(this.el);
		this.blockResize = new ResizeObserver(() => {
			if (this.destroyed || this.relayoutTimer) return;
			this.relayoutTimer = window.setTimeout(() => {
				this.relayoutTimer = 0;
				if (this.heightsChanged()) this.layout();
			}, 120);
		});
	}

	private unwatchWindows: () => void;
	/** While a pen draws: the hand resting on the page (28 Dec: it ended strokes and moved the page). */
	private readonly guard: PalmGuard;

	/**
	 * The page moves by the camera only. But a box that hides what is outside it can still be
	 * scrolled by the browser itself, to show the text cursor above the keyboard: the text then went
	 * up while the marks and the selection stayed (26 Dec: about 255 px off). That scroll becomes a
	 * move of the camera, so everything goes together.
	 */
	private readonly onOwnScroll = (e?: Event): void => {
		if (e && e.target !== this.desk && e.target !== this.el) return;
		const x = this.desk.scrollLeft + this.el.scrollLeft;
		const y = this.desk.scrollTop + this.el.scrollTop;
		if (!x && !y) return;
		for (const box of [this.desk, this.el]) {
			box.scrollLeft = 0;
			box.scrollTop = 0;
		}
		this.cam.x += x / this.cam.z;
		this.cam.y += y / this.cam.z;
		this.place();
	};
	private readonly under: HTMLCanvasElement;

	private offBar: (() => void) | undefined;

	destroy(): void {
		this.destroyed = true;
		viewTargets.delete(this.spotOf);
		this.offBar?.();
		this.guard.destroy();
		cancelAnimationFrame(this.selScroll);
		this.unwatchWindows();
		this.closeNote();
		this.commitEdit();
		this.resize.disconnect();
		this.blockResize.disconnect();
		const win = this.el.ownerDocument.defaultView;
		win?.removeEventListener("pointerup", this.onWinUp, true);
		win?.removeEventListener("pointercancel", this.onWinUp, true);
		cancelAnimationFrame(this.raf);
		cancelAnimationFrame(this.flingRaf);
		this.detachSpeed?.();
		window.clearTimeout(this.settleTimer);
		window.clearTimeout(this.relayoutTimer);
		window.clearTimeout(this.zgTimer);
		if (this.inkTimer) {
			window.clearTimeout(this.inkTimer);
			this.host.saveInk(this.inkFile);
		}
		for (const v of this.views) v?.owner?.unload();
		for (const cv of this.convViews.values()) cv.destroy();
		this.el.remove();
	}

	// ---------- the note ----------

	private get settings(): SurfaceSettings {
		return this.host.settings();
	}

	/** Sheet size and margin (sheet px). */
	page(): { width: number; height: number; margin: number } {
		const [w, h] = this.pageMm(false);
		return { width: Math.round(w * PX_PER_MM), height: Math.round(h * PX_PER_MM), margin: Math.round(this.settings.margin * PX_PER_MM) };
	}

	/** The page's sides in mm: one of one's own is as given, turned when landscape. */
	private pageMm(landscape: boolean): [number, number] {
		const s = this.settings;
		if (s.format === "custom") return landscape ? [s.formatH, s.formatW] : [s.formatW, s.formatH];
		const [a, b] = PAPER_FORMATS[s.format] ?? PAPER_FORMATS.A4;
		return landscape ? [b, a] : [a, b];
	}

	/** The note is written packed (see blocks.ts): set by the view before the text. */
	packed = false;

	private parse(text: string): MdBlock[] {
		return parseBlocks(text, { packed: this.packed });
	}

	/** Shows a note's text (again): blocks that did not change keep what they drew. */
	async setText(text: string): Promise<void> {
		this.setTextSel(null);
		if (text === this.text && this.views.length) return;
		this.noteMarkPlaces();
		const before = this.blocks;
		this.text = text;
		this.blocks = this.parse(text);
		if (before.length) this.followText(before);
		this.convStart = null;
		const gen = ++this.generation;
		const old = new Map<string, BlockView[]>();
		for (const v of this.views) if (v) old.set(v.look, [...(old.get(v.look) ?? []), v]);
		const next: (BlockView | null)[] = [];
		const waits: Promise<void>[] = [];
		for (const b of this.blocks) {
			if (b.kind === "front" || b.kind === "comment") {
				next.push(null);
				continue;
			}
			const look = `${b.kind}|${b.depth ?? ""}|${b.marker ?? ""}|${b.task ?? ""}|${b.kind === "heading" ? b.text : b.body}`;
			const reuse = old.get(look)?.shift();
			if (reuse) {
				next.push(reuse);
				continue;
			}
			const view = this.makeBlock(b, look, waits);
			next.push(view);
		}
		for (const list of old.values())
			for (const v of list) {
				v.owner?.unload();
				this.blockResize.unobserve(v.el);
				v.el.remove();
			}
		this.views = next;
		this.views.forEach((v, i) => {
			if (v) v.el.dataset.index = String(i);
		});
		await Promise.all(waits);
		if (gen !== this.generation || this.destroyed) return;
		this.followMarks();
		this.findRooms();
		this.decorate();
		await this.buildConvs();
		if (gen !== this.generation || this.destroyed) return;
		this.restoreSelection();
		this.layout();
		this.anchorInk();
	}

	private makeBlock(b: MdBlock, look: string, waits: Promise<void>[]): BlockView {
		const el = this.measure.createDiv({ cls: `opc-smd-block is-${b.kind}` });
		const owner = this.host.component();
		owner.load();
		let markdown = b.kind === "heading" ? `${"#".repeat(b.level ?? 1)} ${b.body}` : b.kind === "item" ? b.body : b.text;
		let gutter: HTMLElement | null = null;
		if (b.kind === "item") {
			el.addClass("is-item");
			el.style.setProperty("--opc-smd-depth", String(b.depth ?? 0));
			gutter = el.createDiv({ cls: "opc-smd-gutter" });
			if (b.task !== undefined && b.task !== " ") el.addClass("is-done");
			if (!markdown.trim()) markdown = "\u200b";
		}
		const body = el.createDiv({ cls: "opc-smd-body" });
		const view: BlockView = { look, el, owner, height: 0, gutter, body };
		waits.push(
			this.host.render(markdown, body, owner).catch(() => {
				body.setText(b.text);
			}),
		);
		this.blockResize.observe(el);
		return view;
	}

	/** Ink saved for this note (read once when the note opens). */
	setInk(ink: InkFile): void {
		this.inkFile = ink;
		this.anchorInk();
		// The note's own layout, fonts and lines came with its ink: the page and the icons show them at once.
		if (!this.blocks.length) return;
		this.renderBar();
		this.decorate();
		this.layout();
	}

	/** Where the marks' words were just before a change of the text (kept until the new text is drawn). */
	private readonly markWas = new Map<{ a: InkAnchor; q: string; n: number }, { text: string; at: number }>();

	/** Before the text changes: each mark's words in the text as shown now. */
	private noteMarkPlaces(): void {
		const all = [...(this.inkFile.marks ?? []), ...(this.inkFile.notes ?? [])];
		const texts = new Map<number, string>();
		for (const m of all) {
			if (!m.q || this.markWas.has(m)) continue;
			const i = resolveAnchor(this.blocks, m.a, (k) => !!this.views[k]);
			const body = this.views[i]?.body;
			if (!body) continue;
			if (!texts.has(i)) texts.set(i, textIndex(body).text);
			const text = texts.get(i)!;
			const at = findQuote(text, m.q, m.n);
			if (at >= 0) this.markWas.set(m, { text, at });
		}
	}

	/** The text changed: everything tied to a block goes with that block, wherever it is now. */
	private followText(before: readonly MdBlock[]): void {
		const to = followBlocks(before, this.blocks);
		const shown = (i: number) => before[i]!.kind !== "front" && before[i]!.kind !== "comment";
		let changed = false;
		const moved = (a: InkAnchor): InkAnchor => {
			const i = resolveAnchor(before, a, shown);
			const j = i >= 0 ? to[i]! : -1;
			if (j < 0) return a;
			const next = blockAnchor(this.blocks, j);
			if (sameAnchor(a, next)) return a;
			changed = true;
			return next;
		};
		const f = this.inkFile;
		for (const x of [...f.strokes, ...(f.marks ?? []), ...(f.notes ?? []), ...(f.breaks ?? []), ...(f.fonts ?? []), ...(f.layout?.pages ?? [])]) x.a = moved(x.a);
		for (const c of f.convs ?? []) {
			c.a = moved(c.a);
			c.z = moved(c.z);
		}
		if (this.zoomAnchor) this.zoomAnchor = moved(this.zoomAnchor);
		if (this.room) this.room = moved(this.room);
		if (changed) this.saveInkSoon();
	}

	/**
	 * The new text is drawn: a mark's words that were changed themselves (a letter put right, a word
	 * added inside) are read again, so the mark stays on them; words that went to another block (a
	 * line split or joined) are found there. Words that are nowhere keep their mark, not shown, and
	 * it is back as soon as they are (undo).
	 */
	private followMarks(): void {
		const texts = new Map<number, string>();
		const textOf = (i: number) => {
			if (!texts.has(i)) texts.set(i, this.views[i] ? textIndex(this.views[i]!.body).text : "");
			return texts.get(i)!;
		};
		let changed = false;
		for (const m of [...(this.inkFile.marks ?? []), ...(this.inkFile.notes ?? [])] as (WordMark | NoteAnchor)[]) {
			if (!m.q) continue;
			const i = resolveAnchor(this.blocks, m.a, (k) => !!this.views[k]);
			if (i < 0) continue;
			const was = this.markWas.get(m);
			const now = textOf(i);
			if (was && was.text === now) continue;
			const r = was ? followRange(was.text, now, was.at, was.at + m.q.length) : null;
			const words = r ? now.slice(r[0], r[1]) : "";
			// The same words, where the change put them.
			if (r && words === m.q) {
				const n = occurrenceAt(now, m.q, r[0]);
				if (n !== m.n) {
					m.n = n;
					changed = true;
				}
				continue;
			}
			if (now.includes(m.q)) continue;
			// Whole again in another block near by (a line split in two, joined to the one before, moved).
			const j = this.nearWith(i, m.q);
			if (j >= 0) {
				m.a = blockAnchor(this.blocks, j);
				m.n = 0;
				changed = true;
				continue;
			}
			if (!r || !words.trim()) continue;
			if ("cuts" in m && m.cuts?.length) {
				const cuts = m.cuts.map((c) => followRange(m.q, words, 0, c)?.[1] ?? 0).filter((c, k, all) => c > 0 && c < words.length && all.indexOf(c) === k);
				if (cuts.length !== m.cuts.length) delete m.segs;
				m.cuts = cuts;
			}
			m.q = words;
			m.n = occurrenceAt(now, words, r[0]);
			changed = true;
		}
		this.markWas.clear();
		if (changed) this.saveInkSoon();
	}

	/** The block nearest to one (not itself) that shows these words (-1: none). Short words are everywhere: only right beside. */
	private nearWith(i: number, words: string): number {
		const reach = words.trim().length < 4 ? 2 : this.blocks.length;
		for (let d = 1; d <= reach; d++) for (const k of [i + d, i - d]) if (this.views[k] && this.wordsShown(k).includes(words)) return k;
		return -1;
	}

	/** Marks whose words are nowhere in the text as it is now (looked for once per text). */
	private readonly markLost = new WeakMap<WordMark, number>();

	/** Finds each stroke's block again; anchors that moved to another key are saved. */
	private anchorInk(): void {
		this.strokeBlock.clear();
		let changed = false;
		for (const s of this.inkFile.strokes) {
			const i = resolveAnchor(this.blocks, s.a, (k) => !!this.views[k]);
			this.strokeBlock.set(s, i);
			if (i >= 0) {
				const a = blockAnchor(this.blocks, i);
				if (!sameAnchor(a, s.a)) {
					s.a = a;
					changed = true;
				}
			}
		}
		if (changed) this.saveInkSoon();
		this.draw();
	}

	/**
	 * How a zoomed part is indented again: nothing when only the rest is hidden; from its first
	 * line ("as if alone"); or with that line as a title, its children starting the outline.
	 */
	private zoomShift(): { shift: number; title: boolean; headShift: number } {
		const z = this.zoomRange();
		const mode = this.zoomAnchor ? this.settings.zoomMode : "title";
		if (!z || mode === "hide") return { shift: 0, title: false, headShift: 0 };
		const zb = zoomBlocks(this.blocks, z.from, z.to);
		const first = this.blocks[z.from];
		if (mode !== "title") return { shift: zb.depth, title: false, headShift: 0 };
		return { shift: zb.depth + (first?.kind === "item" ? 1 : 0), title: true, headShift: zb.level };
	}

	/** Section index, level colors and the bullet or symbol of every block (phase 2). */
	decorate(): void {
		const s = this.settings;
		this.paintFonts();
		const lineFonts = this.fontsByBlock();
		const z = this.zoomRange();
		const alone = !!z && (!this.zoomAnchor || s.zoomMode !== "hide");
		this.levels = z && alone ? zoomLevels(this.blocks, z.from, z.to, s.colorScope) : levels(this.blocks, s.colorScope);
		const { shift, title, headShift } = this.zoomShift();
		const userBreaks = this.breaksByBlock();
		const colors = s.colors.length ? s.colors : [...LEVEL_COLORS];
		const facts = this.outline();
		this.blocks.forEach((b, i) => {
			const v = this.views[i];
			if (!v) return;
			// Zoomed as a title (23 Dec): the line shown as a level 1 heading, the headings under it
			// one level up each, as the note's own beginning.
			const zh = !title || !z || i < z.from || i >= z.to ? 0 : i === z.from ? 1 : b.kind === "heading" ? Math.max(1, (b.level ?? 1) - headShift) : 0;
			if (zh) v.el.dataset.zoomH = String(zh);
			else delete v.el.dataset.zoomH;
			const info = this.levels[i]!;
			const color = s.levelColors && info.color >= 0 ? colors[info.color % colors.length]! : "";
			const own = lineFonts.get(i);
			v.el.toggleClass("has-font", !!own?.font);
			if (own?.font) v.el.style.setProperty("--opc-smd-line-font", familyCss(own.font));
			else v.el.style.removeProperty("--opc-smd-line-font");
			v.body.style.fontSize = own?.size ? `${own.size}em` : "";
			v.el.toggleClass("is-colored", !!color);
			v.el.toggleClass("is-colored-text", !!color && s.colorTarget === "text");
			if (color) v.el.style.setProperty("--opc-smd-color", color);
			else v.el.style.removeProperty("--opc-smd-color");
			// The lead: checkbox (with symbols) and the section index, at the start of the first line.
			let lead = v.body.querySelector<HTMLElement>(".opc-smd-lead");
			const first = (v.body.firstElementChild as HTMLElement | null) ?? v.body;
			const symbols = s.indentMode === "symbols" && b.kind === "item";
			const preset = b.kind === "item" ? this.lookOf(i, Math.max(0, (b.depth ?? 0) - shift), shift) : null;
			// A preset hides or reuses the bullet's place: the checkbox goes before the words.
			const wantCheck = b.task !== undefined && (symbols || (!!preset && !["list", "note"].includes(preset.role)));
			const wantIndex = s.showIndex && !!info.index && !preset?.role.startsWith("num");
			if (!wantCheck && !wantIndex) lead?.remove();
			else {
				if (!lead) lead = v.el.ownerDocument.createElement("span");
				lead.className = "opc-smd-lead";
				if (first.firstChild !== lead) first.prepend(lead);
				lead.empty();
				if (wantCheck) lead.createSpan({ cls: `opc-smd-check${b.task !== " " ? " is-checked" : ""}` });
				if (wantIndex) lead.createSpan({ cls: "opc-smd-index", text: info.index });
			}
			this.decorateBreaks(v.el, userBreaks.get(i) ?? []);
			const g = v.gutter;
			if (!g) return;
			g.empty();
			g.className = "opc-smd-gutter";
			const d = Math.max(0, (b.depth ?? 0) - shift);
			v.el.style.setProperty("--opc-smd-depth", String(d));
			// Session 8: the text look of this line (the classes are only the view's).
			const look = b.kind === "item" ? this.lookOf(i, d, shift) : null;
			if (look) v.el.dataset.look = look.role;
			else delete v.el.dataset.look;
			// A level lying at the edge shows its level symbol (as in the symbols mode).
			const marked = !!look?.role.startsWith("mark");
			// Tiered numbers, as wide as the number is.
			if (look?.role.startsWith("num")) {
				const n = facts[i]!.path.slice(shift).join(".");
				g.addClass("is-number");
				g.setText(n);
				v.el.style.setProperty("--opc-smd-gutter", `${(n.length * 0.56 + 0.7).toFixed(2)}em`);
				// A long number takes room from the first row only.
				v.el.toggleClass("is-long-number", n.length > 5);
				return;
			}
			v.el.toggleClass("is-bare", b.marker === "" && !look && !symbols);
			// One thin line per level, in the level's color.
			if (look?.role.startsWith("line")) {
				g.addClass("is-lines");
				for (let k = 0; k <= d; k++) g.createSpan().style.background = colors[k % colors.length]!;
				v.el.style.setProperty("--opc-smd-gutter", `${(d * 0.42 + 0.85).toFixed(2)}em`);
				return;
			}
			if (marked || symbols) {
				const w = symbolWidth(d);
				g.addClass("is-symbol");
				v.el.style.setProperty("--opc-smd-gutter", `${w + 0.4}em`);
				const sym = g.createDiv({ cls: `opc-smd-symbol is-${symbolShape(d)}`, text: String(d + 1) });
				sym.style.width = `${w}em`;
				sym.style.setProperty("--opc-smd-symbol", colors[d % colors.length]!);
				return;
			}
			v.el.style.removeProperty("--opc-smd-gutter");
			if (b.task !== undefined) g.createDiv({ cls: `opc-smd-check${b.task !== " " ? " is-checked" : ""}` });
			else if (/\d/.test(b.marker ?? "")) g.setText(b.marker!);
			else if (b.marker !== "") g.setText(BULLETS[Math.max(0, d - (this.packed && b.raw !== undefined && b.raw < (b.depth ?? 0) ? 1 : 0)) % BULLETS.length]!);
		});
	}

	/** The note's font and its headings': the note's own, else the settings' ("" = the theme's). */
	private paintFonts(): void {
		const lay = this.inkFile.layout ?? {};
		const text = lay.font ?? this.settings.font;
		const head = lay.headFont || text;
		for (const [name, font] of [["--opc-smd-font", text], ["--opc-smd-head-font", head]] as const)
			if (font) this.el.style.setProperty(name, familyCss(font));
			else this.el.style.removeProperty(name);
		this.el.toggleClass("has-text-font", !!text);
		this.el.toggleClass("has-head-font", !!head);
	}

	private fontsByBlock(): Map<number, LineFont> {
		const out = new Map<number, LineFont>();
		for (const f of this.inkFile.fonts ?? []) {
			const i = resolveAnchor(this.blocks, f.a, (k) => !!this.views[k]);
			if (i >= 0) out.set(i, f);
		}
		return out;
	}

	/** The chosen lines get a font or a size of their own ("" / 1: back to the note's). */
	setLineFont(lines: readonly number[], patch: { font?: string; size?: number }): void {
		const now = this.fontsByBlock();
		const before = [...(this.inkFile.fonts ?? [])];
		const mine = new Set(lines.map((i) => now.get(i)).filter((f) => !!f));
		const after = before.filter((f) => !mine.has(f));
		for (const i of lines) {
			if (!this.blocks[i]) continue;
			const next = { ...(now.get(i) ?? {}), ...patch };
			const font = next.font || undefined;
			const size = next.size && Math.abs(next.size - 1) > 0.01 ? next.size : undefined;
			if (font || size) after.push({ a: blockAnchor(this.blocks, i), ...(font ? { font } : {}), ...(size ? { size } : {}) });
		}
		this.pushStep({ kind: "fonts", before, after });
		this.putFonts(after);
	}

	private putFonts(list: LineFont[]): void {
		this.inkFile.fonts = list.length ? [...list] : undefined;
		this.saveInkSoon();
		this.decorate();
		this.layout();
	}

	/** Which text the font menu changes. */
	private fontFor: "lines" | "note" | "heads" | "all" = "note";

	/** 26 Dec: the font, as in a text editor: of the selected lines, of this note, of its headings, or of every note. */
	private openFontPop(anchor: HTMLElement, lines: readonly number[] = []): void {
		const { t } = this.host;
		const { pop, close } = this.popAt(anchor, "opc-smd-font-pop");
		const draw = () => {
			pop.empty();
			const s = this.settings;
			const lay = this.inkFile.layout ?? {};
			if (this.fontFor === "lines" && !lines.length) this.fontFor = "note";
			this.popTitle(pop, t("superMd.font.name"), t("superMd.font.desc"));
			const row = pop.createDiv({ cls: "opc-smd-pop-row" });
			for (const k of lines.length ? (["lines", "note", "heads", "all"] as const) : (["note", "heads", "all"] as const))
				this.choice(row, t(`superMd.font.${k}`), `opc-smd-font-for-${k}`, this.fontFor === k, () => {
					this.fontFor = k;
					draw();
				});
			const own = lines.length ? this.fontsByBlock().get(lines[0]!) : undefined;
			const now = this.fontFor === "lines" ? (own?.font ?? "") : this.fontFor === "heads" ? (lay.headFont ?? "") : this.fontFor === "all" ? s.font : (lay.font ?? s.font);
			const set = (font: string) => {
				if (font) this.host.saveTool({ fontsUsed: [font, ...this.settings.fontsUsed.filter((f) => f !== font)].slice(0, 12) });
				if (this.fontFor === "lines") this.setLineFont(lines, { font });
				else if (this.fontFor === "all") {
					// This note follows too: its own font would hide the choice.
					if (this.inkFile.layout?.font !== undefined) {
						this.inkFile.layout = { ...this.inkFile.layout };
						delete this.inkFile.layout.font;
						this.saveInkSoon();
					}
					this.setLook({ font });
				} else {
					// Every line is selected: those with a font of their own follow too.
					if (this.fontFor === "note" && this.allSelected()) {
						const own = [...this.fontsByBlock()].filter(([, f]) => f.font).map(([i]) => i);
						if (own.length) this.setLineFont(own, { font: "" });
					}
					this.setLayout(this.fontFor === "heads" ? { headFont: font } : { font });
				}
				if (pop.isConnected) draw();
			};
			const list = pop.createDiv({ cls: "opc-smd-font-list" });
			this.choice(list, t(this.fontFor === "lines" || this.fontFor === "heads" ? "superMd.font.asNote" : "superMd.font.theme"), "opc-smd-font-none", !now, () => set(""));
			const doc = this.el.ownerDocument;
			const ready = FONT_CHOICES.filter((f) => hasFont(doc, f));
			for (const f of [...new Set([...(now ? [now] : []), ...s.fontsUsed, ...ready])].slice(0, 16)) {
				const b = this.choice(list, f, "opc-smd-font-one", f === now, () => set(f));
				b.style.fontFamily = familyCss(f);
			}
			if (this.host.pickFont)
				this.choice(pop, t("superMd.font.more"), "opc-smd-font-more", false, () => {
					const target = this.fontFor;
					close();
					this.host.pickFont?.(now, (f) => {
						this.fontFor = target;
						set(f);
					});
				});
			if (this.fontFor === "lines") {
				const size = own?.size ?? 1;
				const r = pop.createDiv({ cls: "opc-smd-pop-row opc-smd-font-size" });
				r.createSpan({ cls: "opc-smd-opt-label", text: `${t("superMd.font.size")}: ${Math.round(size * 100)} %` });
				for (const [icon, d] of [["minus", -0.1], ["plus", 0.1]] as const)
					this.button(r, icon, `${t("superMd.font.size")} ${d > 0 ? "+" : "−"}`, () => {
						this.setLineFont(lines, { size: Math.round(Math.min(4, Math.max(0.4, size + d)) * 10) / 10 });
						draw();
					}).addClass(d > 0 ? "is-plus" : "is-minus");
			}
		};
		draw();
	}

	/** The whole note as a map, this line's box in the middle (24 Dec). */
	openPeek(i: number): void {
		const { t } = this.host;
		const kind = this.settings.peekKind ?? "map";
		openMapPeek({
			area: this.el,
			blocks: this.blocks,
			at: i,
			kind,
			em: this.em(),
			colors: this.settings.colors.length ? this.settings.colors : [...LEVEL_COLORS],
			text: { close: t("superMd.image.close"), zoomIn: t("superMd.zoomIn"), zoomOut: t("superMd.zoomOut"), fit: t("superMd.image.fit"), go: t("superMd.peek.go"), kind: (k) => t(`superMd.conv.kind.${k}` as never) },
			onKind: (k) => this.host.saveTool({ peekKind: k }),
			goTo: (k) => {
				this.jumpTo(k);
				this.select([k]);
			},
		});
	}

	/** What the text presets need to know of each block (found once per text). */
	private outline(): OutlineFacts[] {
		if (this.outlineFor !== this.blocks) {
			this.outlineFor = this.blocks;
			this.outlineNow = outlineFacts(this.blocks);
		}
		return this.outlineNow;
	}

	private outlineFor: MdBlock[] | null = null;
	private outlineNow: OutlineFacts[] = [];

	/** How the chosen text preset shows a list line (`depth` as shown, `shift` levels hidden above it). */
	private lookOf(i: number, depth: number, shift: number): PresetLook | null {
		if (this.settings.preset === "none") return null;
		const f = this.outline()[i]!;
		return presetLook(this.settings.preset, depth, { ...f, section: Math.max(0, f.section - shift), under: shift ? 1 : f.under });
	}

	private heightsChanged(): boolean {
		return this.views.some((v) => v && v.el.offsetHeight !== v.height);
	}

	/** The page formats: the note's own (0), then each page change in order, and which block starts each. */
	private formats(): { formats: PageFormatSpec[]; starts: number[] } {
		const s = this.settings;
		const lay = this.inkFile.layout ?? {};
		// "Text fits the screen": the page is as wide as the view at the text's own size.
		const screen = s.widthMode === "text" && !this.across() ? this.screenWidth() : 0;
		const make = (landscape: boolean, columns: number): PageFormatSpec => {
			let [w, h] = this.pageMm(landscape).map((v) => Math.round(v * PX_PER_MM)) as [number, number];
			if (screen) {
				h = Math.round((h * screen) / w);
				w = screen;
			}
			// 24 Dec: pages side by side can be lower or taller than the paper.
			if (this.three() && lay.rowHeight) h = Math.round(h * lay.rowHeight);
			return {
				width: w,
				height: h,
				margin: Math.round(s.margin * PX_PER_MM),
				top: Math.round(s.marginTop * PX_PER_MM),
				bottom: Math.round(s.marginBottom * PX_PER_MM),
				continuous: s.continuous,
				columns,
				gap: Math.round(s.colGap * PX_PER_MM),
				book: lay.book ?? s.book,
				bookLevel: s.bookLevel,
				rowShare: lay.bookRow ?? s.bookRow,
				...(this.rulesOn() ? { headRules: true } : {}),
			};
		};
		const docLandscape = lay.landscape ?? s.landscape;
		const docColumns = lay.columns ?? s.columns;
		const formats = [make(docLandscape, docColumns)];
		const starts = [0];
		const changes = (lay.pages ?? [])
			.map((o) => ({ o, i: resolveAnchor(this.blocks, o.a, (k) => !!this.views[k]) }))
			.filter((c) => c.i > 0)
			.sort((a, b) => a.i - b.i);
		for (const c of changes) {
			if (starts.includes(c.i)) continue;
			formats.push(make(c.o.landscape ?? docLandscape, c.o.columns ?? docColumns));
			starts.push(c.i);
		}
		return { formats, starts };
	}

	/** Pours the blocks onto the sheets (again). */
	layout(): void {
		this.linkify();
		const s = this.settings;
		const em = this.em();
		const { formats, starts } = this.formats();
		this.formatList = formats;
		const sectionOf = (i: number) => {
			let k = 0;
			starts.forEach((st, n) => {
				if (i >= st) k = n;
			});
			return k;
		};
		const pg = formats[0]!;
		this.el.style.setProperty("--opc-smd-text", `${em}px`);
		this.el.style.setProperty("--opc-smd-rule-size", `${s.ruleWidth}px`);
		this.el.toggleClass("is-justified", s.justify);
		for (const p of TEXT_PRESETS) this.el.toggleClass(`is-preset-${p}`, s.preset === p && p !== "none");
		// Portals on: the links to books in the lines are hidden (the sign at the page's edge holds them).
		this.el.toggleClass("is-portals", s.portals);
		this.el.toggleClass("is-continuous", s.continuous);
		this.el.style.setProperty("--opc-smd-width", `${pg.width}px`);
		this.measure.style.width = `${pg.width - pg.margin * 2}px`;
		const z = this.zoomRange();
		const { shift } = this.zoomShift();
		const userBreaks = this.breaksByBlock();
		this.decorateRest();
		const items: SectionItem[] = this.blocks.map((b, i) => {
			const v = this.views[i];
			const out = !this.seenHere(i);
			v?.el.toggleClass("is-zoomed-out", out);
			if (out) return { kind: b.kind, level: b.level, indent: 0, width: 0, height: 0, hidden: true, section: sectionOf(i) };
			const section = sectionOf(i);
			const f = formats[section]!;
			const across = spans(f, b.kind, b.level);
			const text = across ? f.width - f.margin * 2 : columnWidth(f);
			const d = b.kind === "item" ? (b.depth ?? 0) : 0;
			// Zoomed as if alone: indented again from the zoomed block (past the edge, nothing moves).
			const dn = Math.max(0, d - shift);
			let indent = 0;
			let width = text;
			// Past the edge needs the whole page: with columns, levels are indented.
			const mode = s.indentMode === "off" && f.columns > 1 ? "normal" : s.indentMode;
			const look = b.kind === "item" ? this.lookOf(i, dn, shift) : null;
			if (look) {
				// Session 8: a text preset sets its own indent (26 Dec: also when levels go past the page's edge).
				indent = Math.min(look.indent * ITEM_INDENT * em, text * 0.6);
				width = text - indent;
			} else if (b.kind === "item" && mode === "normal") {
				indent = Math.min(dn * ITEM_INDENT * em, text * 0.6);
				width = text - indent;
			} else if (b.kind === "item" && mode === "off") {
				// Deep levels go on past the page's edge, keeping their width.
				indent = d * s.offIndent * em;
				width = Math.max(text - indent, (text * s.offWidth) / 100);
			}
			// Session 6: cut from a part, shown after it (from the left edge, as headings, or at its own indent).
			const rest = this.restOf.get(i);
			if (rest) {
				if (rest.mode === "section" && !(z && z.from === rest.cut)) return { kind: b.kind, level: b.level, indent: 0, width: 0, height: 0, hidden: true, section };
				if (rest.mode === "headings") {
					indent = 0;
					width = text;
				} else if (rest.mode !== "indent" && rest.mode !== "section") {
					indent = Math.min(rest.rel * ITEM_INDENT * em, text * 0.6);
					width = text - indent;
				}
			}
			if (v) v.el.style.width = `${width}px`;
			const part = this.convOf.get(i);
			v?.el.toggleClass("is-in-conv", !!part);
			if (part && v) {
				if (part.from !== i) return { kind: b.kind, level: b.level, indent: 0, width, height: 0, hidden: true, section };
				// The part takes its first block's place: shrunk to the column, or going past the edge.
				const cv = this.convViews.get(part.conv.id);
				const st = styleOf(part.conv, s.convStyles, this.inkFile.layout?.conv);
				// It starts where its first line did (its indent), or at the margin (option "start").
				const pin = st.start === "indent" && b.kind === "item" ? indent : 0;
				const room = columnWidth(f) - pin;
				if (cv && part.conv.kind === "para") {
					// A paragraph wraps in its column, and goes on on the next page as any text.
					cv.scale = 1;
					cv.inner.style.width = cv.el.style.width = `${room}px`;
					cv.el.style.height = "";
					cv.width = room;
					cv.height = cv.inner.offsetHeight;
					return { kind: "para" as const, indent: pin, width: room, height: cv.el.offsetHeight, section, split: s.splitText, breaks: () => this.breaksOf(i), fill: s.fillGaps };
				}
				const natural = cv?.width ?? 0;
				const scale = st.fit === "fit" && natural > room ? room / natural : 1;
				if (cv) cv.scale = scale;
				return { kind: "para" as const, indent: pin, width: Math.max(room, natural * scale), height: Math.ceil((cv?.height ?? 0) * scale) + Math.round(em * 1.6), section, fill: s.fillGaps };
			}
			const split = TEXT_KINDS.has(b.kind) ? s.splitText : OBJECT_KINDS.has(b.kind) ? s.splitObjects === "split" : false;
			const starts = b.kind !== "heading" && (b.kind !== "item" || (b.depth ?? 0) === 0);
			const own = userBreaks.get(i) ?? [];
			// 26 Dec: headings of a level that starts a new column or page
			// (not right under a higher heading: that one just started it).
			let above = i - 1;
			while (above >= 0 && !this.views[above]) above--;
			const up = this.blocks[above];
			const head = b.kind === "heading" && !(up?.kind === "heading" && (up.level ?? 1) < (b.level ?? 1)) ? this.inkFile.layout?.headStart?.[(b.level ?? 1) as 1] : undefined;
			const breakBefore = own.some((x) => x.kind === "page") ? ("page" as const) : own.some((x) => x.kind === "column") ? ("column" as const) : head;
			return { kind: b.kind, level: b.level, indent, width, height: 0, hidden: !v, section, split, breaks: () => this.breaksOf(i), fill: s.fillGaps && b.kind !== "heading", starts, ...(breakBefore ? { breakBefore } : {}) };
		});
		for (const [i, part] of this.convOf) if (part.from === i) this.convViews.get(part.conv.id)?.el.toggleClass("is-zoomed-out", !this.seenHere(i));
		// Heights at their width (wherever the blocks are, their layout size is the same).
		this.views.forEach((v, i) => {
			if (!v || this.convOf.has(i)) return;
			v.height = v.el.offsetHeight;
			items[i]!.height = v.height;
		});
		const flow = flowSections(items, formats, em);
		// An empty note still has its first page, to write on (23 Dec: an empty annotation showed none).
		if (!flow.sheets.length && formats[0]) flow.sheets.push({ section: 0, width: formats[0].width, height: formats[0].height });
		this.flow = flow;
		this.pos = sheetPositions(flow.sheets, s.gap, this.across(), this.three(), this.perRow());
		this.sheetEls.forEach((el, i) => el.toggleClass("is-in-three", this.three() && i % this.perRow() > 0));
		// Sheets: as many as needed.
		while (this.sheetEls.length < flow.sheets.length) {
			const el = this.desk.createDiv({ cls: "opc-smd-sheet markdown-rendered" });
			this.sheetEls.push(el);
		}
		while (this.sheetEls.length > flow.sheets.length) this.sheetEls.pop()!.remove();
		this.sheetEls.forEach((el, i) => {
			const sh = flow.sheets[i]!;
			el.style.width = `${sh.width}px`;
			el.style.height = `${sh.height}px`;
			el.dataset.sheet = String(i);
			el.toggleClass("is-landscape", sh.width > sh.height);
		});
		flow.placed.forEach((p, i) => {
			const v = this.views[i];
			if (!v || !p) return;
			const sheet = this.sheetEls[p.sheet]!;
			if (v.el.parentElement !== sheet) sheet.appendChild(v.el);
			v.el.style.left = `${p.x}px`;
			v.el.style.top = `${p.y}px`;
			this.clipBlock(i);
			const part = this.convOf.get(i);
			const cv = part ? this.convViews.get(part.conv.id) : undefined;
			if (cv) {
				if (cv.el.parentElement !== sheet) sheet.appendChild(cv.el);
				cv.el.style.left = `${p.x}px`;
				cv.el.style.top = `${p.y}px`;
				cv.el.style.width = `${p.w}px`;
				cv.el.style.height = `${p.full ?? p.h}px`;
				cv.inner.style.transform = cv.scale === 1 ? "" : `scale(${cv.scale})`;
			}
		});
		this.placePieces();
		this.placeColumnArrows();
		if (!this.fitted && this.el.clientWidth > 0) {
			this.fitted = true;
			this.fitWidth(false);
		}
		this.placePortals();
		this.placeNoteSigns();
		this.placeEditor();
		this.measureMarks();
		this.place();
		this.onLaid?.();
	}

	/**
	 * Where a block may be cut across pages (px from its top): under each line of text, each table
	 * row; never inside a picture, an embed or a drawing. Measured only when a block does not fit.
	 */
	private breaksOf(i: number): number[] {
		const v = this.views[i];
		if (!v) return [];
		const part = this.convOf.get(i);
		const el = (part && this.convViews.get(part.conv.id)?.el) || v.el;
		const height = el === v.el ? v.height : el.offsetHeight;
		const key = `${height}:${el.style.width}${el === v.el ? "" : part!.conv.id}`;
		if (v.breaks?.key === key) return v.breaks.list;
		const base = el.getBoundingClientRect();
		const k = el.offsetHeight > 0 && base.height > 0 ? base.height / el.offsetHeight : 1;
		const lines: { top: number; bottom: number }[] = [];
		const add = (r: DOMRect) => {
			if (r.height > 0 && r.width > 0) lines.push({ top: (r.top - base.top) / k, bottom: (r.bottom - base.top) / k });
		};
		const doc = el.ownerDocument;
		const walk = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
		const range = doc.createRange();
		for (let n = walk.nextNode(); n; n = walk.nextNode()) {
			if (!n.textContent?.trim()) continue;
			range.selectNodeContents(n);
			for (const r of Array.from(range.getClientRects())) add(r);
		}
		const cuts = new Set<number>();
		for (const l of lines) cuts.add(Math.round(l.bottom));
		el.querySelectorAll("tr").forEach((tr) => cuts.add(Math.round((tr.getBoundingClientRect().bottom - base.top) / k)));
		// What is never cut: pictures and other embeds, and a line of text itself.
		const solid: { top: number; bottom: number }[] = [...lines];
		el.querySelectorAll("img, svg, canvas, video, iframe, .internal-embed, .math-block, mjx-container[display]").forEach((x) => {
			const r = x.getBoundingClientRect();
			if (r.height > 0) solid.push({ top: (r.top - base.top) / k, bottom: (r.bottom - base.top) / k });
		});
		const list = [...cuts].filter((c) => c > 0 && c < height - 0.5 && !solid.some((z) => z.top < c - 1 && z.bottom > c + 1)).sort((a, b) => a - b);
		v.breaks = { key, list };
		return list;
	}

	/** A cut block shows only its first part here; a wide block moved sideways hides what went past the margin. */
	private clipBlock(i: number): void {
		const v = this.views[i];
		const p = this.flow.placed[i];
		if (!v || !p) return;
		const part = this.convOf.get(i);
		if (part) {
			// A converted part past the edge slides as a whole (its first block holds its place).
			const cv = part.from === i ? this.convViews.get(part.conv.id) : undefined;
			if (cv) {
				const below = p.full ? Math.max(0, p.full - p.h) : 0;
				cv.el.style.transform = cv.side ? `translateX(${-cv.side}px)` : "";
				cv.el.style.clipPath = cv.side || below ? `inset(0 -4000px ${below}px ${cv.side}px)` : "";
			}
			return;
		}
		const below = p.full ? Math.max(0, p.full - p.h) : 0;
		const side = v.side ?? 0;
		v.el.style.transform = side ? `translateX(${-side}px)` : "";
		v.el.style.clipPath = below || side ? `inset(0 -4000px ${below}px ${side}px)` : "";
	}

	/** The rest of each split block (a copy that shows the part below the cut), and the frames that fill empty page feet. */
	private placePieces(): void {
		for (const el of this.pieceEls) el.remove();
		this.pieceEls = [];
		for (const pc of this.flow.pieces) {
			const v = this.views[pc.index];
			const sheet = this.sheetEls[pc.sheet];
			const full = this.flow.placed[pc.index]?.full;
			if (!v || !sheet || !full) continue;
			const part = this.convOf.get(pc.index);
			const copy = ((part && this.convViews.get(part.conv.id)?.el) || v.el).cloneNode(true) as HTMLElement;
			copy.addClass("opc-smd-piece");
			copy.removeClass("is-editing", "is-selected");
			copy.style.left = `${pc.x}px`;
			copy.style.top = `${pc.y - pc.from}px`;
			const side = v.side ?? 0;
			copy.style.transform = side ? `translateX(${-side}px)` : "";
			copy.style.clipPath = `inset(${pc.from}px -4000px ${Math.max(0, full - pc.from - pc.h)}px ${side}px)`;
			sheet.appendChild(copy);
			this.pieceEls.push(copy);
		}
		// Book mode lines, each in its heading's color.
		const colors = new Map<number, string>();
		const colorOf = (g: number) => {
			if (!colors.has(g)) {
				const h = g >= 0 ? this.views[g]?.body.querySelector<HTMLElement>("h1, h2, h3, h4, h5, h6") : null;
				colors.set(g, h ? getComputedStyle(h).color : "");
			}
			return colors.get(g)!;
		};
		for (const r of this.flow.rules) {
			const sheet = this.sheetEls[r.sheet];
			if (!sheet) continue;
			const el = sheet.createDiv({ cls: `opc-smd-rule is-${r.kind}`, attr: { "aria-hidden": "true" } });
			el.style.left = `${r.x}px`;
			el.style.top = `${r.y}px`;
			if (r.kind === "column") el.style.height = `${r.len}px`;
			else el.style.width = `${r.len}px`;
			const c = colorOf(r.group);
			if (c) el.style.setProperty("--opc-smd-rule", c);
			this.pieceEls.push(el);
		}
		for (const f of this.flow.fillers) {
			const sheet = this.sheetEls[f.sheet];
			if (!sheet) continue;
			const el = sheet.createDiv({ cls: "opc-smd-filler", attr: { "aria-hidden": "true" } });
			el.style.left = `${f.x}px`;
			el.style.top = `${f.y}px`;
			el.style.width = `${f.w}px`;
			el.style.height = `${f.h}px`;
			this.pieceEls.push(el);
		}
	}

	/**
	 * Sheet px of a point inside block `i` (lx, ly from the block's corner): below a cut, on the page
	 * the rest went to.
	 */
	private blockPoint(i: number, lx: number, ly: number): { x: number; y: number } | null {
		const p = this.flow.placed[i];
		if (!p) return null;
		if (p.full && ly >= p.h) {
			const pc = this.flow.pieces.find((q) => q.index === i && ly >= q.from && ly < q.from + q.h) ?? [...this.flow.pieces].reverse().find((q) => q.index === i);
			if (pc) {
				const at = this.pos[pc.sheet] ?? { x: 0, y: 0 };
				return { x: at.x + pc.x + lx, y: at.y + pc.y + (ly - pc.from) };
			}
		}
		const at = this.pos[p.sheet] ?? { x: 0, y: 0 };
		return { x: at.x + p.x + lx, y: at.y + p.y + ly };
	}

	/** The page's width when the text fits the screen (sheet px at 100 %). */
	private screenWidth(): number {
		const w = this.el.clientWidth || 800;
		return Math.max(320, Math.round(w - Math.min(24, w * 0.04) * 2));
	}

	/** Three pages side by side, like one landscape page in three big columns (rows of three going down). */
	private three(): boolean {
		return !this.across() && (this.inkFile.layout?.three ?? this.settings.pageFlow === "three");
	}

	/** A line above every heading: the note's own choice, else the one for every note, else only with pages side by side. */
	private rulesOn(): boolean {
		return this.inkFile.layout?.headRules ?? this.settings.headRules ?? this.three();
	}

	/** Pages side by side: how many in a row (24 Dec: 2 to 5, three by default). */
	private perRow(): number {
		return this.inkFile.layout?.rowPages ?? 3;
	}

	/** Pages go side by side (else one under the other). */
	private across(): boolean {
		return this.inkFile.layout?.across ?? this.settings.pageFlow === "across";
	}

	// ---------- the camera ----------

	private sized(): void {
		if (!this.fitted && this.el.clientWidth > 0 && this.flow.sheets.length) {
			this.fitted = true;
			this.fitWidth(false);
		}
		const w = this.el.clientWidth;
		if (w > 0 && this.lastWidth && w !== this.lastWidth && this.lockedX() && this.flow.sheets.length) {
			// The view changed width (a turned tablet, a side panel): the page still fits it.
			const before = this.fitZoom();
			const atFit = Math.abs(this.cam.z - before) / before < 0.02;
			const topY = this.cam.y;
			this.lastWidth = w;
			if (this.settings.widthMode === "text") this.layout();
			if (atFit || this.settings.widthMode === "text") this.cam = { ...this.cam, z: this.fitZoom(), y: topY };
		}
		if (w > 0) this.lastWidth = w;
		this.place();
	}

	/** A sheet fills the view's width (the sheet in the middle of the view, or the first). */
	fitWidth(keepPlace = true): void {
		const w = this.el.clientWidth || 800;
		const pad = Math.min(24, w * 0.04);
		const sheet = keepPlace ? this.sheetAt(this.cam.x + this.el.clientWidth / 2 / this.cam.z, this.cam.y + this.el.clientHeight / 2 / this.cam.z) : 0;
		const sh = this.flow.sheets[sheet];
		const at = this.pos[sheet] ?? { x: 0, y: 0 };
		if (this.three()) {
			// The row of three pages fills the width.
			const n = this.perRow();
			const row = Math.floor(sheet / n) * n;
			const first = this.pos[row] ?? at;
			let right = first.x;
			for (let k = row; k < Math.min(row + n, this.flow.sheets.length); k++) right = Math.max(right, (this.pos[k]?.x ?? 0) + (this.flow.sheets[k]?.width ?? 0));
			const z3 = Math.max(MIN_ZOOM, (w - pad * 2) / Math.max(1, right - first.x));
			this.cam = { x: first.x - pad / z3, y: first.y - pad / z3, z: z3 };
			this.place();
			return;
		}
		const z = Math.max(MIN_ZOOM, (w - pad * 2) / (sh?.width ?? this.page().width));
		this.cam = { x: at.x - pad / z, y: at.y - pad / z, z };
		this.place();
	}

	/** Shows a sheet (its top, at the zoom of now). */
	showSheet(index: number): void {
		const at = this.pos[Math.max(0, Math.min(index, this.pos.length - 1))];
		if (!at) return;
		const pad = 16 / this.cam.z;
		this.animateTo({ ...this.cam, x: this.across() ? at.x - pad : this.cam.x, y: at.y - pad });
	}

	/** Zooms by `factor` around a view point. */
	zoomAt(factor: number, vx: number, vy: number): void {
		const z = Math.min(this.settings.maxZoom, Math.max(MIN_ZOOM, this.cam.z * factor));
		const wx = this.cam.x + vx / this.cam.z;
		const wy = this.cam.y + vy / this.cam.z;
		this.cam = { x: wx - vx / z, y: wy - vy / z, z };
		this.moving();
		this.place();
	}

	panBy(dx: number, dy: number): void {
		this.cam = { ...this.cam, x: this.cam.x - dx / this.cam.z, y: this.cam.y - dy / this.cam.z };
		this.place();
	}

	/** Keeps some sheet in sight. */
	private clamp(): void {
		const vw = this.el.clientWidth / this.cam.z;
		const vh = this.el.clientHeight / this.cam.z;
		let right = 0;
		let bottom = 0;
		this.flow.sheets.forEach((sh, i) => {
			const at = this.pos[i] ?? { x: 0, y: 0 };
			right = Math.max(right, at.x + sh.width);
			bottom = Math.max(bottom, at.y + sh.height);
		});
		if (this.lockedX() && this.flow.sheets.length) {
			// The page fits the screen: centered while it is narrower than the view, else kept inside its edges.
			let left = Infinity;
			let wide = 0;
			this.flow.sheets.forEach((sh, i) => {
				const at = this.pos[i] ?? { x: 0, y: 0 };
				left = Math.min(left, at.x);
				wide = Math.max(wide, at.x + sh.width);
			});
			const pad = Math.min(24, this.el.clientWidth * 0.04) / this.cam.z;
			if (wide - left + pad * 2 <= vw + 0.5) this.cam.x = (left + wide) / 2 - vw / 2;
			else this.cam.x = Math.min(wide + pad - vw, Math.max(left - pad, this.cam.x));
		} else {
			right = Math.max(right, this.contentRight());
			this.cam.x = Math.min(right - vw * 0.2, Math.max(-vw * 0.8, this.cam.x));
		}
		this.cam.y = Math.min(bottom - vh * 0.2, Math.max(-vh * 0.8, this.cam.y));
	}

	/** The zoom at which the widest sheet fills the view's width. */
	private fitZoom(): number {
		const w = this.el.clientWidth || 800;
		const pad = Math.min(24, w * 0.04);
		let left = Infinity;
		let right = 0;
		this.flow.sheets.forEach((sh, i) => {
			const at = this.pos[i] ?? { x: 0, y: 0 };
			left = Math.min(left, at.x);
			right = Math.max(right, at.x + sh.width);
		});
		return Math.max(MIN_ZOOM, (w - pad * 2) / Math.max(1, right - (Number.isFinite(left) ? left : 0)));
	}

	/** The text size (px at 100 %): the setting times the size multiplier. */
	em(): number {
		return this.settings.textSize * this.settings.scale;
	}

	/** How far right something is shown (blocks past the page's edge included). */
	private contentRight(): number {
		let right = 0;
		for (const p of this.flow.placed) if (p) right = Math.max(right, (this.pos[p.sheet]?.x ?? 0) + p.x + p.w + (this.formatList[0]?.margin ?? 0));
		return right;
	}

	/** While the view moves, sheets are moved as pictures; once still, the text is drawn sharp again. */
	private moving(): void {
		this.el.addClass("is-moving");
		window.clearTimeout(this.settleTimer);
		this.settleTimer = window.setTimeout(() => this.el.removeClass("is-moving"), 180);
	}

	/** The sheet at a point (sheet px), or the nearest one. */
	sheetAt(x: number, y: number): number {
		let best = 0;
		let bestD = Infinity;
		this.flow.sheets.forEach((sh, i) => {
			const at = this.pos[i] ?? { x: 0, y: 0 };
			const dx = x < at.x ? at.x - x : x > at.x + sh.width ? x - at.x - sh.width : 0;
			const dy = y < at.y ? at.y - y : y > at.y + sh.height ? y - at.y - sh.height : 0;
			const d = dx + dy;
			if (d < bestD) {
				bestD = d;
				best = i;
			}
		});
		return best;
	}

	/** Moves the sheets for the camera and draws the ink. */
	place(): void {
		if (this.destroyed) return;
		this.clamp();
		const { x, y, z } = this.cam;
		const vw = this.el.clientWidth;
		const vh = this.el.clientHeight;
		this.sheetEls.forEach((el, i) => {
			const sh = this.flow.sheets[i];
			const at = this.pos[i] ?? { x: 0, y: 0 };
			const sx = (at.x - x) * z;
			const sy = (at.y - y) * z;
			// A block past the page's edge is seen beside the sheet too.
			const right = Math.max(sh?.width ?? 0, this.contentRight() - at.x) * z;
			const shown = !!sh && sx < vw && sx + right > 0 && sy < vh && sy + sh.height * z > 0;
			el.toggleClass("is-off", !shown);
			if (shown) el.style.transform = `translate(${sx}px, ${sy}px) scale(${z})`;
		});
		this.placeLineBar();
		this.placeTextSel();
		const mid = this.sheetAt(x + vw / 2 / z, y + vh / 2 / z);
		this.pageLabel.setText(this.flow.sheets.length ? `${mid + 1} / ${this.flow.sheets.length}` : "");
		this.draw();
		this.zgSoon();
	}

	/** Zoom grid parts that open by zooming: checked once the view rests (one pass over their boxes). */
	private zgSoon(): void {
		if (this.zgTimer || ![...this.convViews.values()].some((cv) => cv.conv.kind === "zgrid")) return;
		this.zgTimer = window.setTimeout(() => {
			this.zgTimer = 0;
			if (!this.destroyed) this.zgCheck();
		}, 140);
	}

	/** The boxes of zoom grid parts big enough on screen show their sub-grid; smaller again, they are boxes again. */
	private zgCheck(): void {
		const vr = this.el.getBoundingClientRect();
		let changed = false;
		for (const cv of this.convViews.values()) {
			if (cv.conv.kind !== "zgrid" || !cv.el.isConnected) continue;
			const st = styleOf(cv.conv, this.settings.convStyles, this.inkFile.layout?.conv);
			if (st.reveal === "icon") continue;
			const was = this.zgOpen.get(cv.conv.id) ?? new Set<number>();
			const next = new Set<number>();
			for (const cell of Array.from(cv.el.querySelectorAll<HTMLElement>(".opc-smd-zg-cell.has-sub"))) {
				const i = Number(cell.dataset.zg);
				if (showsSubGrid(vr, cell.getBoundingClientRect(), was.has(i))) next.add(i);
			}
			if (next.size === was.size && [...next].every((i) => was.has(i))) continue;
			this.zgOpen.set(cv.conv.id, next);
			changed = true;
		}
		if (changed) this.refreshConvs();
	}

	/** A zoom grid box's sub-grid shown or hidden by its button. */
	private zgToggle(id: string, i: number): void {
		const set = this.zgOpen.get(id) ?? new Set<number>();
		if (set.has(i)) set.delete(i);
		else set.add(i);
		this.zgOpen.set(id, set);
		this.refreshConvs();
	}

	/** Every box of a zoom grid part shows its sub-grid (its first level), or every one is a box again. */
	private zgAll(id: string, show: boolean): void {
		const cv = this.convViews.get(id);
		const set = new Set<number>();
		if (show && cv) for (const pin of cv.pins) set.add(Number(pin.dataset.zg));
		this.zgOpen.set(id, set);
		this.refreshConvs();
	}

	// ---------- ink ----------

	/** A stroke's corner in sheet px from the top of the first sheet (its block's corner, or its sheet's). */
	private origin(s: InkStroke): { x: number; y: number; k: number } | null {
		let i = this.strokeBlock.get(s);
		if (i === undefined) i = resolveAnchor(this.blocks, s.a, (k) => !!this.flow.placed[k]);
		if (i >= 0) {
			const p = this.flow.placed[i];
			if (!p) return null;
			const at = this.pos[p.sheet] ?? { x: 0, y: 0 };
			const shift = this.strokeShift.get(s);
			const k = s.k * (shift?.s ?? 1);
			let x = at.x + p.x + (shift?.x ?? 0) - (this.views[i]?.side ?? 0);
			let y = at.y + p.y + (shift?.y ?? 0);
			// Drawn on the part of a split block that is now on the next page: it goes there with it.
			if (p.full) {
				const g = strokeGeom(s);
				const mid = (shift?.y ?? 0) + ((g.minY + g.maxY) / 2) * k;
				if (mid >= p.h) {
					const q = this.blockPoint(i, 0, mid);
					if (q) {
						x += q.x - (at.x + p.x);
						y += q.y - (at.y + p.y + mid);
					}
				}
			}
			return { x, y, k };
		}
		if ("s" in s.a) {
			const at = this.pos[Math.min(s.a.s, this.pos.length - 1)];
			return at ? { x: at.x, y: at.y, k: s.k } : null;
		}
		return null;
	}

	/** Draws the ink (now, or at the next frame). */
	draw(): void {
		if (this.raf) return;
		this.raf = requestAnimationFrame(() => {
			this.raf = 0;
			this.drawNow();
		});
	}

	drawNow(): void {
		if (this.destroyed) return;
		const c = this.ink;
		const dpr = window.devicePixelRatio || 1;
		const w = this.el.clientWidth;
		const h = this.el.clientHeight;
		if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
			c.width = Math.round(w * dpr);
			c.height = Math.round(h * dpr);
		}
		const g = c.getContext("2d");
		if (!g) return;
		g.setTransform(1, 0, 0, 1, 0, 0);
		g.clearRect(0, 0, c.width, c.height);
		const u = this.under;
		if (u.width !== c.width || u.height !== c.height) {
			u.width = c.width;
			u.height = c.height;
		}
		const gu = u.getContext("2d") ?? g;
		gu.setTransform(1, 0, 0, 1, 0, 0);
		gu.clearRect(0, 0, u.width, u.height);
		const { x, y, z } = this.cam;
		const dark = this.host.isDark();
		u.toggleClass("is-dark", dark);
		for (const s of this.inkFile.strokes) {
			const o = this.origin(s);
			if (!o) continue;
			const geom = strokeGeom(s);
			const k = o.k;
			const x0 = (o.x + geom.minX * k - x) * z;
			const x1 = (o.x + geom.maxX * k - x) * z;
			const y0 = (o.y + geom.minY * k - y) * z;
			const y1 = (o.y + geom.maxY * k - y) * z;
			if (x1 < -4 || y1 < -4 || x0 > w + 4 || y0 > h + 4) continue;
			g.setTransform(dpr * z * k, 0, 0, dpr * z * k, dpr * (o.x - x) * z, dpr * (o.y - y) * z);
			g.globalAlpha = strokeOpacity(s);
			g.fillStyle = inkColor(s.color, dark);
			g.fill(strokePath(s));
		}
		g.globalAlpha = 1;
		this.drawMarks(g, gu, dpr, w, h, dark);
		if (this.textGeo.length) {
			g.setTransform(dpr * z, 0, 0, dpr * z, -dpr * x * z, -dpr * y * z);
			g.fillStyle = "rgba(51, 144, 255, 0.32)";
			for (const r of this.textGeo) if ((r.y + r.h - y) * z > 0 && (r.y - y) * z < h) g.fillRect(r.x, r.y, r.w, r.h);
		}
		// The stroke being drawn.
		const live = this.gesture.kind === "draw" ? this.gesture : null;
		if (live && live.pts.length) {
			const tool = this.settings.tool === "highlighter" ? "highlighter" : "pen";
			const size = (tool === "highlighter" ? this.settings.hlSize : this.settings.penSize) / z;
			const outline = strokeOutline(live.pts, tool, size);
			g.setTransform(dpr * z, 0, 0, dpr * z, -dpr * x * z, -dpr * y * z);
			g.globalAlpha = tool === "highlighter" ? 0.35 : 1;
			g.fillStyle = inkColor(tool === "highlighter" ? this.settings.hlColor : this.settings.penColor, dark);
			g.beginPath();
			if (outline.length >= 2) {
				g.moveTo(outline[0]![0]!, outline[0]![1]!);
				for (let i = 1; i < outline.length; i++) {
					const [ax = 0, ay = 0] = outline[i - 1]!;
					const [bx = 0, by = 0] = outline[i]!;
					g.quadraticCurveTo(ax, ay, (ax + bx) / 2, (ay + by) / 2);
				}
				g.closePath();
			} else {
				const p = live.pts[0]!;
				g.arc(p.x, p.y, size / 2, 0, Math.PI * 2);
			}
			g.fill();
			g.globalAlpha = 1;
		}
		// The lasso being drawn.
		if (this.gesture.kind === "lasso" && this.gesture.pts.length > 1) {
			g.setTransform(dpr, 0, 0, dpr, 0, 0);
			g.beginPath();
			this.gesture.pts.forEach((p, i) => {
				const sx = (p.x - x) * z;
				const sy = (p.y - y) * z;
				if (i) g.lineTo(sx, sy);
				else g.moveTo(sx, sy);
			});
			g.setLineDash([6, 5]);
			g.lineWidth = 1.5;
			g.strokeStyle = "rgba(123, 108, 217, 0.9)";
			g.stroke();
			g.setLineDash([]);
		}
	}

	private saveInkSoon(): void {
		window.clearTimeout(this.inkTimer);
		this.inkTimer = window.setTimeout(() => {
			this.inkTimer = 0;
			this.host.saveInk(this.inkFile);
		}, 400);
	}

	/** A view point in sheet px (from the top of the first sheet). */
	toWorld(vx: number, vy: number): { x: number; y: number } {
		return { x: this.cam.x + vx / this.cam.z, y: this.cam.y + vy / this.cam.z };
	}

	private viewPoint(e: { clientX: number; clientY: number }): { x: number; y: number } {
		const r = this.el.getBoundingClientRect();
		return { x: e.clientX - r.left, y: e.clientY - r.top };
	}

	/** Keeps a finished stroke: it sticks to the block under its middle (or to its sheet). */
	private commitStroke(pts: InkPoint[], sheet: number): void {
		if (!pts.length) return;
		// Session 9: the word marker marks the words it went across (a tap on a mark opens its menu).
		if (this.settings.tool === "marker") {
			this.markRange(pts, sheet);
			return;
		}
		const tool = this.settings.tool === "highlighter" ? "highlighter" : "pen";
		const z = this.cam.z;
		const k = inkBucket(z);
		let minY = Infinity;
		let maxY = -Infinity;
		for (const p of pts) {
			minY = Math.min(minY, p.y);
			maxY = Math.max(maxY, p.y);
		}
		const at = this.pos[sheet] ?? { x: 0, y: 0 };
		const top = at.y;
		const midX = pts.reduce((a, p) => a + p.x, 0) / pts.length;
		const index = blockAt(this.flow.placed, sheet, (minY + maxY) / 2 - top, midX - at.x);
		const blocks = this.blocks;
		const anchor = index >= 0 ? blockAnchor(blocks, index) : { s: sheet };
		const place = index >= 0 ? this.flow.placed[index]! : null;
		const ox = at.x + (place ? place.x : 0);
		const oy = top + (place ? place.y : 0);
		// The pen over words: a mark tied to them (a box, an underline, a highlight, a divider).
		if (tool === "pen" && index >= 0 && this.settings.smartPen && this.markFrom(pts, index, sheet)) return;
		const local = pts.map((p) => ({ ...p, x: (p.x - ox) / k, y: (p.y - oy) / k }));
		const size = (tool === "highlighter" ? this.settings.hlSize : this.settings.penSize) / z / k;
		const stroke: InkStroke = {
			id: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
			tool,
			color: tool === "highlighter" ? this.settings.hlColor : this.settings.penColor,
			size: Math.round(size * 1000) / 1000,
			...pack(local),
			k,
			a: anchor,
		};
		// The word nearest the stroke: after an edit, the stroke follows it.
		const near = index >= 0 ? this.nearestWord(index, pts) : null;
		if (near) stroke.w = { q: near.q, n: near.n, dx: Math.round((near.x - ox) * 100) / 100, dy: Math.round((near.y - oy) * 100) / 100, h: Math.round(near.h * 100) / 100 };
		const before = [...this.inkFile.strokes];
		this.inkFile.strokes.push(stroke);
		this.strokeBlock.set(stroke, index);
		this.pushStep({ kind: "ink", before, after: [...this.inkFile.strokes] });
		this.saveInkSoon();
	}

	/** Strokes under a view point go (the eraser). */
	private eraseAt(vx: number, vy: number): boolean {
		const p = this.toWorld(vx, vy);
		const r = 10 / this.cam.z;
		const keep = this.inkFile.strokes.filter((s) => {
			const o = this.origin(s);
			if (!o) return true;
			const local = { x: (p.x - o.x) / o.k, y: (p.y - o.y) / o.k };
			return !hitsStroke(local, r / o.k, unpack(s.pts), s.size);
		});
		const marks = this.inkFile.marks ?? [];
		const em = this.em();
		const keepMarks = marks.filter((m) => {
			const pad = r + (m.size * em) / 16 + em * 0.2;
			return !(this.markGeo.get(m) ?? []).some((q) => p.x >= q.x - pad && p.x <= q.x + q.w + pad && p.y >= q.y - pad && p.y <= q.y + q.h + pad);
		});
		if (keep.length === this.inkFile.strokes.length && keepMarks.length === marks.length) return false;
		this.inkFile.strokes = keep;
		if (keepMarks.length !== marks.length) {
			this.inkFile.marks = keepMarks;
			this.measureMarks();
		}
		this.draw();
		return true;
	}

	// ---------- history ----------

	private pushStep(step: Step): void {
		this.undoList.push(step);
		if (this.undoList.length > 100) this.undoList.shift();
		this.redoList.length = 0;
	}

	undo(): void {
		this.commitEdit();
		const step = this.undoList.pop();
		if (!step) return;
		this.redoList.push(step);
		this.applyStep(step, true);
	}

	redo(): void {
		const step = this.redoList.pop();
		if (!step) return;
		this.undoList.push(step);
		this.applyStep(step, false);
	}

	private applyStep(step: Step, back: boolean): void {
		if (step.kind === "fonts") return this.putFonts(back ? step.before : step.after);
		if (step.kind === "breaks") {
			const list = back ? step.before : step.after;
			this.inkFile.breaks = list.length ? [...list] : undefined;
			this.saveInkSoon();
			this.decorate();
			this.layout();
			return;
		}
		if (step.kind === "convs") {
			this.inkFile.convs = [...(back ? step.before : step.after)];
			this.saveInkSoon();
			this.refreshConvs();
			return;
		}
		if (step.kind === "ink") {
			this.inkFile.strokes = [...(back ? step.before : step.after)];
			const marks = back ? step.mb : step.ma;
			if (marks) {
				this.inkFile.marks = [...marks];
				this.measureMarks();
			}
			this.anchorInk();
			this.saveInkSoon();
			return;
		}
		const from = back ? step.after : step.before;
		const to = back ? step.before : step.after;
		if (this.text !== from) {
			this.host.notice(this.host.t("superMd.undo.changed"));
			return;
		}
		this.host.write(from, to);
		void this.setText(to);
	}

	// ---------- editing ----------

	/**
	 * Edits a block's Markdown in place ("end": a new block at the end of the note). `ta` reuses the
	 * editor of a move from block to block (the on-screen keyboard stays up); `insertAt` writes a new
	 * paragraph at that line of the note.
	 */
	startEdit(index: number | "end", opts: { caret?: number; ta?: EditBox; insertAt?: number; last?: number; select?: [number, number] } = {}): void {
		if (!opts.ta) this.commitEdit();
		// 24 Dec: several blocks at once (from `index` to `last`), edited as one piece of text.
		const last = index !== "end" && opts.last !== undefined && opts.last > index ? Math.min(opts.last, this.blocks.length - 1) : undefined;
		const block = index === "end" ? null : last !== undefined ? this.rangeBlock(index, last) : (this.blocks[index] ?? null);
		if (index !== "end" && !block) return;
		const fresh = !opts.ta;
		const ta = opts.ta ?? (this.settings.liveEdit !== false ? this.host.makeEditBox?.() : null) ?? textareaBox(this.el.ownerDocument);
		ta.value = block ? block.text : "";
		this.editor = { ta, index, block, ...(opts.insertAt !== undefined ? { insertAt: opts.insertAt } : {}), ...(last !== undefined ? { last } : {}) };
		if (index !== "end") for (let k = index; k <= (last ?? index); k++) this.views[k]?.el.addClass("is-editing");
		if (fresh) {
			const box = ta.el;
			box.addClass("opc-smd-editor");
			if (ta.live) box.addClass("is-live");
			box.spellcheck = true;
			box.setAttr("aria-label", this.host.t("superMd.editor"));
			ta.onInput(() => this.growEditor());
			// Session 8: the words chosen in the editor are kept a moment (the Annotate button takes them after the editor closes).
			// 26 Dec: the tablet's own handles cannot leave the editor. Words just chosen stay in it (to type
			// over them); once their ends are dragged, the selection goes on with handles that reach other blocks.
			let byTouch = false;
			let down = false;
			let first = "";
			let settle = 0;
			const stay = () => window.clearTimeout(settle);
			const follow = () => {
				const now = ta.selectionEnd > ta.selectionStart ? `${ta.selectionStart}-${ta.selectionEnd}` : "";
				if (!now || !first) {
					stay();
					first = now;
					return;
				}
				if (now === first || !byTouch) return;
				first = now;
				stay();
				const go = () => {
					if (this.editor?.ta !== ta || this.flowing) return;
					if (down) settle = window.setTimeout(go, SETTLE_MS);
					else void this.selFromEditor();
				};
				settle = window.setTimeout(go, SETTLE_MS);
			};
			box.addEventListener("pointerdown", (e) => {
				byTouch = e.pointerType !== "mouse";
				down = true;
			}, true);
			for (const type of ["pointerup", "pointercancel"] as const) box.addEventListener(type, () => (down = false), true);
			box.addEventListener("keydown", () => {
				byTouch = false;
				stay();
			}, true);
			ta.onInput(stay);
			const keepSel = () => {
				const ed = this.editor;
				if (ed?.ta === ta) {
					this.renderSelBar();
					follow();
				}
				if (!ed || ed.ta !== ta || typeof ed.index !== "number" || ed.last !== undefined || ta.selectionStart >= ta.selectionEnd) return;
				this.editSel = { index: ed.index, start: ta.selectionStart, end: ta.selectionEnd, text: ta.value, at: Date.now() };
			};
			for (const type of ["select", "keyup", "pointerup", "touchend"] as const) box.addEventListener(type, keepSel);
			box.ownerDocument.addEventListener("selectionchange", () => this.editor?.ta === ta && ta.hasFocus() && keepSel());
			// The box loses the focus (a link suggestion or the mobile toolbar keeps it inside).
			box.addEventListener("focusout", (e) => {
				const to = e.relatedTarget as Node | null;
				if (to && box.contains(to)) return;
				window.setTimeout(() => !this.flowing && this.editor?.ta === ta && !ta.hasFocus() && this.commitEdit(), 0);
			});
			// Before the editor's own keys (capture): Escape keeps the change, the keys that go across blocks.
			box.addEventListener(
				"keydown",
				(e) => {
					if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
						e.preventDefault();
						e.stopPropagation();
						this.commitEdit();
						return;
					}
					if (!this.flowing && !e.isComposing && (this.growRange(e) || this.flowKey(e))) {
						e.preventDefault();
						e.stopPropagation();
						return;
					}
					// The live editor gets its own keys; nothing goes on to the view behind it.
					if (!ta.live) e.stopPropagation();
				},
				true,
			);
			if (ta.live) box.addEventListener("keydown", (e) => e.stopPropagation());
			for (const type of ["pointerdown", "pointermove", "pointerup", "wheel", "touchstart", "touchmove"] as const) box.addEventListener(type, (e) => e.stopPropagation());
			// A drag that selects past the box's top or bottom takes the next block in too.
			box.addEventListener("pointermove", (e) => {
				if (!e.buttons || e.pointerType === "touch" || ta.selectionStart === ta.selectionEnd) return;
				const r = box.getBoundingClientRect();
				if (e.clientY > r.bottom + 4) this.widenEdit(1);
				else if (e.clientY < r.top - 4) this.widenEdit(-1);
			});
		}
		this.placeEditor();
		if (!ta.hasFocus()) ta.focus();
		const caret = Math.max(0, Math.min(opts.caret ?? ta.value.length, ta.value.length));
		if (opts.select) ta.setSelectionRange(opts.select[0], opts.select[1]);
		else if (opts.caret !== undefined || !fresh) ta.setSelectionRange(caret, caret);
		this.growEditor();
	}

	/**
	 * Keys that write across blocks, as in a text editor: Enter goes on in a new line (a list goes on
	 * as a list), Backspace at the start joins the line above, Delete at the end the line below, the
	 * arrows at the edge of a block go on into the next one, Tab and Shift+Tab change an item's level.
	 * Shift+Enter is a new line inside the block. True when the key was used.
	 */
	private flowKey(e: KeyboardEvent): boolean {
		const ed = this.editor;
		if (!ed || ed.index === "end" && ed.insertAt === undefined || e.altKey || e.metaKey || e.ctrlKey) return false;
		// Several blocks open together: the keys work as inside one text.
		if (ed.last !== undefined) return false;
		const ta = ed.ta;
		const value = ta.value;
		const a = ta.selectionStart;
		const z = ta.selectionEnd;
		const i = typeof ed.index === "number" ? ed.index : -1;
		const block = ed.block;
		// Blocks inside a converted part (a map, a table of cards) are edited as before.
		if (i >= 0 && this.convOf.get(i)) return false;
		const kind = block?.kind ?? "para";
		if (block && !editable(block)) return false;
		if (e.key === "Enter" && !e.shiftKey) {
			if (kind === "quote") return false;
			if (!block) {
				// A new paragraph: Enter writes it and opens the next one below.
				if (!value.trim()) return false;
				const r = this.withEditor(value);
				if (!r) return false;
				const at = r.blocks.find((b) => b.from >= (ed.insertAt ?? 0) - 1 && b.text === value.replace(/\s+$/, ""));
				if (!at) return false;
				void this.flowTo({ text: r.text, line: at.to, caret: 0, fresh: true });
				return true;
			}
			const base = this.textWith(block, value, false);
			if (base === null) return false;
			// A line whose branch is on a hidden page: the new line goes after the whole branch.
			if (kind === "item" && a === value.length && value.trim() && i !== this.roomAt && this.rooms.some((r) => r.mother === i)) {
				const lead = /^(\s*)([-*+]|\d+[.)])\s+(\[.\]\s+)?/.exec(value);
				const after = subtreeEnd(this.blocks, i);
				const line = this.blocks[after - 1]!.to + value.split(/\r?\n/).length - (block.to - block.from);
				const lines = splitLines(base).lines;
				const fresh = `${lead?.[1] ?? ""}${lead?.[2] ?? "-"} ${lead?.[3] ? "[ ] " : ""}`;
				lines.splice(line, 0, fresh);
				void this.flowTo({ text: lines.join(splitLines(base).eol), line, caret: fresh.length });
				return true;
			}
			void this.flowTo(splitAt(base, { ...block, to: block.from + value.split(/\r?\n/).length, text: value }, value, a));
			return true;
		}
		if (a !== z || !block) return false;
		if (e.key === "Backspace" && a === 0) {
			// Never into lines kept on a page not shown now.
			if (i > 0 && this.views[i - 1] && !this.seenHere(i - 1)) return true;
			const base = this.textWith(block, value);
			if (base === null) return false;
			const blocks = this.parse(base);
			const j = blocks.findIndex((b) => b.from === block.from);
			const r = j > 0 ? joinUp(base, blocks, j, trimEnd(value)) : null;
			if (!r) return false;
			void this.flowTo(r);
			return true;
		}
		if (e.key === "Delete" && a === value.length) {
			if (this.views[i + 1] && !this.seenHere(i + 1)) return true;
			const base = this.text;
			if (!stillThere(base, block)) return false;
			const r = joinDown(base, this.blocks, i, value, (x) => this.parse(x));
			if (!r) return false;
			void this.flowTo(r);
			return true;
		}
		const up = (e.key === "ArrowUp" && onFirstLine(value, a)) || (e.key === "ArrowLeft" && a === 0);
		const down = (e.key === "ArrowDown" && onLastLine(value, a)) || (e.key === "ArrowRight" && a === value.length);
		if (up || down) {
			const k = neighbour(this.blocks, i, up ? -1 : 1, (n) => this.seenHere(n));
			if (k < 0) return false;
			const base = this.textWith(block, value);
			if (base === null) return false;
			const shift = trimEnd(value).split(/\r?\n/).length - (block.to - block.from);
			const target = this.blocks[k]!;
			const line = up ? target.from : target.from + shift;
			void this.flowTo({ text: base, line, caret: up ? Number.MAX_SAFE_INTEGER : 0 });
			return true;
		}
		if (e.key === "Tab" && kind === "item") {
			const base = this.textWith(block, value);
			if (base === null) return true;
			const blocks = this.parse(base);
			const j = blocks.findIndex((b) => b.from === block.from);
			const next = j >= 0 ? changeLevel(base, blocks, [j], e.shiftKey ? -1 : 1) : null;
			if (!next) return true;
			const grown = (splitLines(next).lines[block.from]?.length ?? 0) - (splitLines(base).lines[block.from]?.length ?? 0);
			void this.flowTo({ text: next, line: block.from, caret: a + grown });
			return true;
		}
		return false;
	}

	/** The note with the editor's text in its block (null when the block changed meanwhile). */
	private textWith(block: MdBlock, value: string, trim = true): string | null {
		if (!stillThere(this.text, block)) {
			this.host.notice(this.host.t("superMd.edit.changed"));
			return null;
		}
		return replaceLines(this.text, block.from, block.to, trim ? trimEnd(value) : value);
	}

	/** The note with a new paragraph's text written where it goes. */
	private withEditor(value: string): { text: string; blocks: MdBlock[] } | null {
		const ed = this.editor;
		if (!ed) return null;
		const text = ed.insertAt !== undefined ? insertParagraph(this.text, ed.insertAt, value) : appendBlock(this.text, value);
		return { text, blocks: this.parse(text) };
	}

	/** Writes the note and goes on editing at `line` (the same editor, so the keyboard stays up). */
	private async flowTo(r: { text: string; line: number; caret: number; fresh?: boolean }): Promise<void> {
		const ed = this.editor;
		if (!ed) return;
		this.flowing = true;
		try {
			this.unmarkEditing(ed);
			this.editor = null;
			if (r.text !== this.text) {
				this.pushStep({ kind: "text", before: this.text, after: r.text });
				this.host.write(this.text, r.text);
				await this.setText(r.text);
			}
			const k = this.blocks.findIndex((b) => b.from === r.line);
			// Written on a page not shown now (a new line under a heading whose branch is hidden): that page.
			const on = k >= 0 ? k : this.blocks.reduce((n, b, x) => (b.from < r.line ? x : n), -1);
			if (on >= 0 && this.views[on] && !this.onThisPage(on)) this.showRoom(this.roomOf.get(on) ?? -1);
			if (!r.fresh && k >= 0 && editable(this.blocks[k])) this.startEdit(k, { ta: ed.ta, caret: r.caret });
			else {
				const total = splitLines(this.text).lines.length;
				const end = r.line >= total || !this.blocks.some((b) => b.from >= r.line);
				this.startEdit("end", { ta: ed.ta, caret: 0, ...(end ? {} : { insertAt: r.line }) });
			}
		} finally {
			this.flowing = false;
		}
	}

	private growEditor(): void {
		this.editor?.ta.grow();
	}

	/** A new paragraph below the text shown: at the note's end, or at the end of the hidden page. */
	private writeBelow(): void {
		const at = this.roomAt;
		if (at < 0 || this.zoomAnchor) return this.startEdit("end");
		const last = subtreeEnd(this.blocks, at) - 1;
		// Under a list line, what comes after a paragraph would no longer be its own: the last line opens.
		if (this.blocks[at]!.kind === "heading") this.startEdit("end", { insertAt: this.blocks[last]!.to });
		else if (this.seenHere(last)) this.startEdit(last);
	}

	/** The blocks from `i` to `last` as one block (their lines, in one piece). */
	private rangeBlock(i: number, last: number): MdBlock | null {
		const a = this.blocks[i];
		const z = this.blocks[last];
		if (!a || !z) return null;
		const lines = splitLines(this.text).lines.slice(a.from, z.to);
		return { ...a, to: z.to, text: lines.join("\n") };
	}

	private unmarkEditing(ed: { index: number | "end"; last?: number }): void {
		if (ed.index === "end") return;
		for (let k = ed.index; k <= (ed.last ?? ed.index); k++) this.views[k]?.el.removeClass("is-editing");
	}

	/**
	 * Takes the block above or below into the open editor, keeping what is selected (24 Dec: select
	 * across bullets and paragraphs as in a text editor). The text written so far goes in first.
	 */
	widenEdit(dir: 1 | -1): boolean {
		const ed = this.editor;
		if (!ed || ed.index === "end" || !ed.block || this.flowing) return false;
		const first = ed.index;
		const last = ed.last ?? ed.index;
		const next = dir > 0 ? last + 1 : first - 1;
		if (next < 0 || next >= this.blocks.length || !editable(this.blocks[next])) return false;
		const ta = ed.ta;
		const value = ta.value;
		let a = ta.selectionStart;
		let z = ta.selectionEnd;
		if (value !== ed.block.text) {
			// Written but not saved yet: keep it, then widen.
			const base = this.textWith(ed.block, value, false);
			if (base === null) return false;
			this.unmarkEditing(ed);
			this.editor = null;
			this.pushStep({ kind: "text", before: this.text, after: base });
			this.host.write(this.text, base);
			void this.setText(base).then(() => this.startEdit(Math.min(first, next), { ta, last: Math.max(last, next), select: dir > 0 ? [a, z] : [a + this.blocks[next]!.text.length + 1, z + this.blocks[next]!.text.length + 1] }));
			return true;
		}
		this.unmarkEditing(ed);
		this.editor = null;
		if (dir < 0) {
			const shift = this.rangeBlock(next, last)!.text.length - value.length;
			a += shift;
			z += shift;
		}
		this.startEdit(Math.min(first, next), { ta, last: Math.max(last, next), select: [a, z] });
		this.placeEditor();
		return true;
	}

	/** Shift+arrow at the editor's first or last line selects on into the block above or below. */
	private growRange(e: KeyboardEvent): boolean {
		const ed = this.editor;
		if (!ed || !e.shiftKey || e.altKey || e.metaKey || e.ctrlKey || ed.index === "end") return false;
		const ta = ed.ta;
		const value = ta.value;
		const head = ta.selectionEnd;
		if (e.key === "ArrowDown" && onLastLine(value, head) && head === value.length) return this.widenEdit(1);
		if (e.key === "ArrowUp" && onFirstLine(value, ta.selectionStart) && ta.selectionStart === 0) return this.widenEdit(-1);
		return false;
	}

	/** Puts the editor where its block is. */
	private placeEditor(): void {
		const ed = this.editor;
		if (!ed) return;
		const pg = this.formatList[0] ?? { ...this.page(), columns: 1, gap: 0 };
		let sheet = this.sheetEls.length - 1;
		let x = pg.margin;
		let y = pg.margin;
		let w = pg.width - pg.margin * 2;
		const node = ed.index !== "end" ? this.nodeOf(ed.index) : undefined;
		const part = ed.index !== "end" ? this.convOf.get(ed.index) : undefined;
		const pp = part ? this.flow.placed[part.from] : null;
		if (node && part && pp) {
			// A box of a converted part: the editor over the box (at least a third of the column wide).
			const cv = this.convViews.get(part.conv.id)!;
			sheet = pp.sheet;
			const line = part.conv.kind === "para";
			x = pp.x - cv.side + (line ? 0 : node.offsetLeft * cv.scale);
			y = pp.y + node.offsetTop * cv.scale;
			w = line ? pp.w : Math.max(node.offsetWidth * cv.scale, columnWidth(pg as PageFormatSpec) / 3);
		} else if (ed.index !== "end") {
			const p = this.flow.placed[ed.index];
			if (p) ({ sheet, x, y, w } = p);
		} else {
			// Below the last block (a new paragraph in the middle: below the block above it).
			const above = ed.insertAt !== undefined ? this.blocks.reduce((k, b, n) => (b.from < ed.insertAt! ? n : k), -1) : -1;
			const last = above >= 0 ? this.flow.placed[above] : [...this.flow.placed].reverse().find((p) => p);
			if (last) {
				sheet = last.sheet;
				y = last.y + last.h + this.em() * 0.75;
				x = last.x;
				w = last.w;
				const h = this.flow.sheets[sheet]?.height ?? pg.height;
				if (y > h - pg.margin - 40) y = Math.max(pg.margin, h - pg.margin - 80);
			}
		}
		const s = this.sheetEls[Math.max(0, sheet)];
		if (!s) return;
		const box = ed.ta.el;
		if (box.parentElement !== s) s.appendChild(box);
		box.style.left = `${x - 6}px`;
		box.style.top = `${y - 6}px`;
		box.style.width = `${w + 12}px`;
	}

	/** Writes the edited block back into the note (only its own lines change). */
	commitEdit(): Promise<void> | void {
		const ed = this.editor;
		if (!ed) return;
		this.editor = null;
		this.renderSelBar();
		const value = ed.ta.value.replace(/\s+$/, "");
		ed.ta.destroy();
		this.unmarkEditing(ed);
		let next = this.text;
		if (ed.block) {
			if (value === ed.block.text.replace(/\s+$/, "")) return;
			if (!stillThere(this.text, ed.block)) {
				this.host.notice(this.host.t("superMd.edit.changed"));
				return;
			}
			next = replaceLines(this.text, ed.block.from, ed.block.to, value);
		} else {
			if (!value.trim()) return;
			next = ed.insertAt !== undefined ? insertParagraph(this.text, ed.insertAt, value) : appendBlock(this.text, value);
		}
		if (next === this.text) return;
		this.pushStep({ kind: "text", before: this.text, after: next });
		this.host.write(this.text, next);
		return this.setText(next);
	}

	isEditing(): boolean {
		return !!this.editor;
	}

	private toggleCheck(index: number): void {
		const b = this.blocks[index];
		if (!b) return;
		const next = toggleTask(this.text, b);
		if (next === this.text) return;
		this.pushStep({ kind: "text", before: this.text, after: next });
		this.host.write(this.text, next);
		void this.setText(next);
	}

	// ---------- pointers ----------

	/** The blocks shown with a zoom on: the chosen one and its sub-outline (none: the whole note). */
	zoomRange(): { from: number; to: number } | null {
		const i = this.zoomAnchor ? resolveAnchor(this.blocks, this.zoomAnchor) : this.roomAt;
		if (i < 0) return null;
		return { from: i, to: subtreeEnd(this.blocks, i) };
	}

	// ---------- 26 Dec: hidden pages ----------
	// What is under a line can be kept on a page of its own: not after the note's text, but a page
	// that shows only when opened from its line, like a chapter apart. The note's lines stay as they are.

	/** The hidden pages, and the page each block is on (the line it hangs from; none: the note's own pages). */
	private rooms: (ConvRange & { mother: number })[] = [];
	private roomOf = new Map<number, number>();
	/** The hidden page shown now, by its line (null, -1: the note's own pages). */
	private room: InkAnchor | null = null;
	private roomAt = -1;
	/** Where the view was when each hidden page was opened. */
	private readonly roomCams = new Map<string, SmdCamera>();

	private findRooms(): void {
		const shown = (k: number) => !!this.views[k];
		const convs = this.inkFile.convs ?? [];
		this.rooms = convs.some(isRoom) ? roomRanges(this.blocks, convs, convRanges(this.blocks, convs, shown), shown) : [];
		this.roomOf.clear();
		// Outer ones first: a page inside another page keeps its own lines.
		for (const r of this.rooms) for (let i = r.from; i < r.to; i++) this.roomOf.set(i, r.mother);
		const at = this.room ? resolveAnchor(this.blocks, this.room, shown) : -1;
		this.roomAt = this.rooms.some((r) => r.mother === at) ? at : -1;
		if (this.roomAt < 0) this.room = null;
	}

	/** On the page shown now (the line a hidden page hangs from is its title, and stays in its own place too). */
	private onThisPage(i: number): boolean {
		return i === this.roomAt || (this.roomOf.get(i) ?? -1) === this.roomAt;
	}

	/** Shown now: on this page, and not hidden by the zoom. */
	private seenHere(i: number): boolean {
		if (!this.onThisPage(i)) return false;
		if (!this.zoomAnchor) return true;
		const z = this.zoomRange();
		return !z || (i >= z.from && i < z.to);
	}

	/** Some of the lines between two are on a page not shown now. */
	private hidesBetween(a: number, z: number): boolean {
		for (let i = a; i <= z; i++) if (this.views[i] && !this.onThisPage(i)) return true;
		return false;
	}

	/** Shows a hidden page (-1: the note's own pages). */
	private showRoom(at: number): void {
		if (at === this.roomAt && !this.zoomAnchor) return;
		if (this.editor && !this.flowing) {
			const key = at >= 0 ? blockAnchor(this.blocks, at) : null;
			this.commitEdit();
			this.findRooms();
			if (key) at = resolveAnchor(this.blocks, key);
		}
		const into = at >= 0 ? this.rooms.find((r) => r.mother === at) : undefined;
		if (into && this.onThisPage(at)) this.roomCams.set(into.conv.id, { ...this.cam });
		this.zoomAnchor = null;
		this.back = null;
		this.roomAt = into ? at : -1;
		this.room = into ? blockAnchor(this.blocks, at) : null;
		this.setTextSel(null);
		this.select([]);
		this.decorate();
		this.layout();
		this.fitWidth(false);
		this.renderBar();
	}

	/** Out of the hidden page, back to its line where it was left. */
	leaveRoom(): void {
		const at = this.roomAt;
		const r = this.rooms.find((x) => x.mother === at);
		if (!r) return;
		const cam = this.roomCams.get(r.conv.id);
		this.showRoom(this.roomOf.get(at) ?? -1);
		if (cam) {
			this.cam = { ...cam };
			this.place();
		} else this.jumpTo(at);
		const el = this.views[at]?.el;
		el?.addClass("is-flash");
		window.setTimeout(() => el?.removeClass("is-flash"), 1200);
	}

	/** Shows only a block and its sub-outline (null: the whole note again). */
	zoomTo(index: number | null): void {
		const was = this.zoomRange();
		this.zoomAnchor = index !== null && this.blocks[index] ? blockAnchor(this.blocks, index) : null;
		const now = this.zoomRange();
		if (was?.from === now?.from && was?.to === now?.to) return;
		this.commitEdit();
		this.select([]);
		this.decorate();
		this.layout();
		this.fitWidth(false);
		this.renderBar();
	}

	/** The zoom tool's tap: the block there alone, or the whole note again off the shown blocks. */
	private lensAt(x: number, y: number): void {
		const i = this.blockAtView(x, y, 16 / this.cam.z);
		const part = i >= 0 ? this.convOf.get(i) : undefined;
		const hit = part ? part.from : i;
		const z = this.zoomRange();
		if (hit < 0 || (z && (hit < z.from || hit >= z.to))) this.zoomTo(null);
		else this.zoomTo(hit);
	}

	/** The zoom tool on or off (off also shows the whole note again). */
	setZoomTool(on: boolean): void {
		this.zoomTool = on;
		this.el.toggleClass("is-zooming", on);
		if (!on) this.zoomTo(null);
		this.renderBar();
	}

	private drawTool(): boolean {
		const t = this.settings.tool;
		return t === "pen" || t === "highlighter" || t === "eraser" || t === "marker";
	}

	private readonly onDown = (e: PointerEvent): void => {
		const target = e.target as HTMLElement;
		if (target.closest(NOT_PAPER)) return;
		if (this.guard.down(e)) return;
		if (e.pointerType === "touch") this.guard.pass(e);
		this.stopFling();
		const at = this.viewPoint(e);
		// 26 Dec: a handle of the selected text is dragged.
		const handle = target.closest<HTMLElement>(".opc-smd-selhandle");
		if (handle && this.textSel) {
			e.preventDefault();
			this.pointers.clear();
			this.pointers.set(e.pointerId, { ...at, type: e.pointerType });
			const start = handle.dataset.end === "start";
			const fixed = start ? this.textSel.z : this.textSel.a;
			const end = this.textEnd(start);
			this.gesture = { kind: "textsel", id: e.pointerId, base: { a: fixed, z: fixed }, word: false, ox: end ? end.x - at.x : 0, oy: end ? end.y - at.y : 0, ...at };
			try {
				this.el.setPointerCapture(e.pointerId);
			} catch {
				/* not a live pointer */
			}
			return;
		}
		if (!this.editor) this.el.focus({ preventScroll: true });
		if (e.pointerType === "pen") {
			this.penSeen = true;
			// A palm resting on the screen: forget it.
			this.pointers.clear();
			if (this.gesture.kind === "pinch" || this.gesture.kind === "tap") this.gesture = { kind: "none" };
		}
		// A press whose release never came: it is over now.
		if (this.gesture.kind === "draw" || this.gesture.kind === "erase") {
			if (!this.pointers.has(this.gesture.id)) this.finishGesture(false);
		}
		this.pointers.set(e.pointerId, { ...at, type: e.pointerType });
		const touch = e.pointerType === "touch";
		// Zoom tool: a pen (or mouse, or a finger before any pen) tap on a block shows it alone; off the shown blocks, the whole note again.
		if (this.zoomTool && (!touch || !this.penSeen) && e.button === 0 && this.pointers.size === 1 && !target.closest(".opc-smd-linebar, .opc-smd-portal")) {
			e.preventDefault();
			this.pointers.delete(e.pointerId);
			this.lensAt(at.x, at.y);
			return;
		}
		const draws = this.drawTool() && (!touch || !this.penSeen) && e.button === 0;
		if (touch && this.pointers.size >= 2) {
			// Two fingers: pinch (a stroke, a lasso or a hold a finger began is dropped).
			const was = this.gesture;
			if (was.kind === "tap") window.clearTimeout(was.hold);
			if (was.kind === "drag") this.finishDrag(false);
			if (was.kind === "draw" || was.kind === "lasso") this.gesture = { kind: "none" };
			const [a, b] = [...this.pointers.values()].filter((p) => p.type === "touch");
			if (a && b) this.gesture = { kind: "pinch", d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, cam: { ...this.cam } };
			this.draw();
			return;
		}
		if (draws) {
			e.preventDefault();
			try {
				this.el.setPointerCapture(e.pointerId);
			} catch {
				/* a pointer the browser no longer knows */
			}
			this.commitEdit();
			if (this.settings.tool === "eraser") {
				const before = [...this.inkFile.strokes];
				this.gesture = { kind: "erase", id: e.pointerId, before, mb: [...(this.inkFile.marks ?? [])], hit: this.eraseAt(at.x, at.y) };
				return;
			}
			const w = this.toWorld(at.x, at.y);
			this.gesture = { kind: "draw", id: e.pointerId, pts: [{ x: w.x, y: w.y, p: e.pressure || 0.5 }], sheet: this.sheetAt(w.x, w.y) };
			this.draw();
			return;
		}
		// A press on a block: held still, it picks the block up (with the selection it is in).
		const blockEl = target.closest<HTMLElement>(".opc-smd-sheet .opc-smd-block");
		// Session 6: a box of a part is held and dragged as its line (to another column, between two entries…).
		const boxEl = target.closest<HTMLElement>(".opc-smd-sheet .opc-smd-conv-node:not(.is-root-dot):not(.is-cont)");
		const block = boxEl && !target.closest("a, .opc-smd-conv-link") && this.blocks[Number(boxEl.dataset.index)] ? Number(boxEl.dataset.index) : blockEl && !target.closest("a, .opc-smd-check, .opc-smd-conv, .opc-smd-rest-head, .opc-smd-rest-back, .opc-smd-page-back") ? Number(blockEl.dataset.index) : -1;
		const id = e.pointerId;
		const words = this.settings.tool === "text" && blockEl && target.closest(".opc-smd-body") && !target.closest(".opc-smd-check, .internal-embed, .opc-smd-conv-link") ? Number(blockEl.dataset.index) : -1;
		// The sentences of a paragraph are text as any line's.
		const said = this.settings.tool === "text" && boxEl?.hasClass("is-sentence") && !target.closest(".internal-embed, .opc-smd-conv-link") ? Number(boxEl.dataset.index) : -1;
		const textBlock = said >= 0 ? (this.selected.has(said) ? -1 : said) : words >= 0 && !this.selected.has(words) && !this.convOf.has(words) ? words : -1;
		const hold = (block >= 0 || textBlock >= 0) && this.settings.tool !== "eraser" ? window.setTimeout(() => this.holdFired(id), HOLD_MS) : 0;
		// The select tool draws a lasso (fingers too, until a pen is used: then fingers move the view).
		const lasso = this.settings.tool === "select" && (!touch || !this.penSeen);
		this.gesture = { kind: "tap", id, x: at.x, y: at.y, target: e.target, moved: false, cam: { ...this.cam }, block, hold, lasso, textBlock };
		if (lasso || hold) {
			try {
				this.el.setPointerCapture(id);
			} catch {
				/* not a live pointer */
			}
		}
	};

	/** A block held still: it is picked up to move. */
	private holdFired(id: number): void {
		const g = this.gesture;
		if (g.kind !== "tap" || g.id !== id || g.moved) return;
		// 26 Dec: held on its words, a line selects text, as in any text editor (it is moved by its bullet, or once chosen).
		if (g.textBlock >= 0 && this.beginTextSel(id, g.x, g.y, true)) return;
		if (g.block < 0) return;
		this.commitEdit();
		const moving = this.selected.has(g.block) ? [...this.selected] : [g.block];
		this.gesture = { kind: "drag", id, moving, drop: null, x: g.x, y: g.y };
		this.ghost.empty();
		const first = this.blocks[roots(this.blocks, moving)[0]!];
		this.ghost.setText((first?.body ?? "").split("\n")[0]!.slice(0, 60) + (moving.length > 1 ? `  +${moving.length - 1}` : ""));
		this.ghost.addClass("is-shown");
		this.el.addClass("is-dragging");
		for (const i of moving) this.views[i]?.el.addClass("is-moving-block");
		this.updateDrag(g.x, g.y);
		cardCarryHost.begin?.(
			{ root: this.el, name: (first?.body ?? "").split("\n")[0]!.slice(0, 60), items: () => itemsOfLines(this.text, this.blocks, moving) },
			{
				el: this.el,
				pointerId: id,
				away: () => {
					this.ghost.removeClass("is-shown");
					this.dropLine.removeClass("is-shown");
				},
			},
		);
	}

	private readonly onMove = (e: PointerEvent): void => {
		this.guard.move(e);
		const p = this.pointers.get(e.pointerId);
		if (!p) return;
		const at = this.viewPoint(e);
		const dx = at.x - p.x;
		const dy = at.y - p.y;
		p.x = at.x;
		p.y = at.y;
		const g = this.gesture;
		if (g.kind === "draw" && g.id === e.pointerId) {
			for (const c of penSamples(e)) {
				const q = this.viewPoint(c);
				const w = this.toWorld(q.x, q.y);
				g.pts.push({ x: w.x, y: w.y, p: c.pressure || 0.5 });
			}
			this.draw();
			return;
		}
		if (g.kind === "erase" && g.id === e.pointerId) {
			if (this.eraseAt(at.x, at.y)) g.hit = true;
			return;
		}
		if (g.kind === "pinch") {
			const touches = [...this.pointers.values()].filter((q) => q.type === "touch");
			const [a, b] = touches;
			if (!a || !b) return;
			const d = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
			const mx = (a.x + b.x) / 2;
			const my = (a.y + b.y) / 2;
			// The point under the fingers' middle at the start stays under it.
			const z = Math.min(this.settings.maxZoom, Math.max(MIN_ZOOM, g.cam.z * fasterFactor(d / g.d, navSpeed.z)));
			const wx = g.cam.x + g.mx / g.cam.z;
			const wy = g.cam.y + g.my / g.cam.z;
			this.cam = { x: wx - mx / z, y: wy - my / z, z };
			this.moving();
			this.place();
			return;
		}
		if (g.kind === "drag" && g.id === e.pointerId) {
			this.updateDrag(at.x, at.y);
			return;
		}
		if (g.kind === "lasso" && g.id === e.pointerId) {
			g.pts.push(this.toWorld(at.x, at.y));
			this.draw();
			return;
		}
		if (g.kind === "textsel" && g.id === e.pointerId) {
			g.x = at.x;
			g.y = at.y;
			this.dragTextSel();
			return;
		}
		if (g.kind === "tap" && g.id === e.pointerId) {
			if (!g.moved && Math.hypot(at.x - g.x, at.y - g.y) > TAP_SLOP) {
				g.moved = true;
				window.clearTimeout(g.hold);
				// The mouse dragged over words selects them.
				if (e.pointerType === "mouse" && g.textBlock >= 0 && this.beginTextSel(g.id, g.x, g.y, false)) return;
				if (g.lasso) {
					this.gesture = { kind: "lasso", id: g.id, pts: [this.toWorld(g.x, g.y), this.toWorld(at.x, at.y)] };
					this.draw();
					return;
				}
			}
			if (g.moved) this.dragPan(g, dx, dy);
		}
	};

	/**
	 * A finger (or the mouse) moving the view: sped up by the navigation speed. While the page fits
	 * the screen a move goes one way only (mostly down: only down); sideways on a block wider than
	 * the page, that block moves alone.
	 */
	private dragPan(g: TapGesture, dx: number, dy: number): void {
		const k = navSpeed.k;
		const locked = this.lockedX();
		if (locked && !g.axis) {
			g.axis = Math.abs(dx) > Math.abs(dy) * 1.5 ? "x" : "y";
			// The block under the finger, or the converted part (it slides as a whole, by its first block).
			const partEl = g.block < 0 ? (g.target as HTMLElement | null)?.closest?.<HTMLElement>(".opc-smd-conv") : null;
			let wide = partEl ? (this.ranges.find((r) => r.conv.id === partEl.dataset.conv)?.from ?? -1) : g.block;
			const inPart = wide >= 0 ? this.convOf.get(wide) : undefined;
			if (inPart) wide = inPart.from;
			if (g.axis === "x" && wide >= 0 && this.wideness(wide) > 0) g.side = wide;
		}
		const now = performance.now();
		g.trail = [...(g.trail ?? []).filter((q) => now - q.t < 100), { t: now, x: dx * k, y: dy * k }];
		if (locked && g.axis === "x" && g.side !== undefined) {
			this.sideBy(g.side, -dx * k);
			return;
		}
		if (locked && g.axis === "y") this.panBy(0, dy * k);
		else if (locked) this.panBy(dx * k, 0);
		else this.panBy(dx * k, dy * k);
	}

	/** How far a block reaches past the page's right margin (px), 0 when it fits. */
	private wideness(i: number): number {
		const v = this.views[i];
		const p = this.flow.placed[i];
		const sh = p ? this.flow.sheets[p.sheet] : undefined;
		if (!v || !p || !sh) return 0;
		const part = this.convOf.get(i);
		const cv = part && part.from === i ? this.convViews.get(part.conv.id) : undefined;
		if (part && !cv) return 0;
		const f = this.formatList[sh.section] ?? this.formatList[0];
		const right = cv ? p.x + cv.width * cv.scale : p.x + Math.max(p.w, v.el.scrollWidth);
		const over = right - (sh.width - (f?.margin ?? 0));
		return over > 4 ? over : 0;
	}

	/** Moves a wide block sideways by `d` (px), between its start and its right end at the margin. */
	private sideBy(i: number, d: number): void {
		const v = this.views[i];
		if (!v) return;
		const max = this.wideness(i);
		const next = Math.max(0, Math.min(max, this.sideOf(i) + d / this.cam.z));
		if (next === this.sideOf(i)) return;
		this.setSide(i, next);
		this.placePieces();
		this.measureMarks();
		this.draw();
	}

	/** How far a block (or the converted part it starts) is slid left, px. */
	private sideOf(i: number): number {
		const part = this.convOf.get(i);
		if (part) return part.from === i ? (this.convViews.get(part.conv.id)?.side ?? 0) : 0;
		return this.views[i]?.side ?? 0;
	}

	private setSide(i: number, side: number): void {
		const part = this.convOf.get(i);
		if (part) {
			const cv = part.from === i ? this.convViews.get(part.conv.id) : undefined;
			if (cv) cv.side = side;
		} else {
			const v = this.views[i];
			if (v) v.side = side || undefined;
		}
		this.clipBlock(i);
	}

	/** The view moves only up and down (the page fits the screen's width). */
	private lockedX(): boolean {
		return this.settings.widthMode !== "free" && !this.across();
	}

	/** After a quick swipe the view glides on and slows down. */
	private fling(vx: number, vy: number): void {
		cancelAnimationFrame(this.flingRaf);
		let last = performance.now();
		const step = (now: number) => {
			const dt = Math.min(40, now - last);
			last = now;
			const decay = Math.exp(-dt / 325);
			vx *= decay;
			vy *= decay;
			if (Math.hypot(vx, vy) < 0.02) {
				this.flingRaf = 0;
				return;
			}
			this.moving();
			this.panBy(vx * dt, vy * dt);
			this.flingRaf = requestAnimationFrame(step);
		};
		this.flingRaf = requestAnimationFrame(step);
	}

	private stopFling(): void {
		cancelAnimationFrame(this.flingRaf);
		this.flingRaf = 0;
	}

	private readonly onUp = (e: PointerEvent): void => {
		this.guard.up(e);
		const g = this.gesture;
		const known = this.pointers.has(e.pointerId);
		this.pointers.delete(e.pointerId);
		if (!known) return;
		if ((g.kind === "draw" || g.kind === "erase") && g.id === e.pointerId) {
			this.finishGesture(true);
			return;
		}
		if (g.kind === "pinch") {
			if (this.pointers.size < 2) this.gesture = { kind: "none" };
			return;
		}
		if (g.kind === "textsel" && g.id === e.pointerId) {
			this.gesture = { kind: "none" };
			this.renderSelBar();
			return;
		}
		if (g.kind === "drag" && g.id === e.pointerId) {
			this.finishDrag(true);
			return;
		}
		if (g.kind === "lasso" && g.id === e.pointerId) {
			this.gesture = { kind: "none" };
			this.lassoSelect(g.pts);
			return;
		}
		if (g.kind === "tap" && g.id === e.pointerId) {
			window.clearTimeout(g.hold);
			this.gesture = { kind: "none" };
			// Session 8: with the zoom tool, a finger tap zooms too once the pen was used (a finger drag still moves the view).
			if (!g.moved && this.zoomTool && e.pointerType === "touch" && !(g.target as HTMLElement | null)?.closest?.(".opc-smd-linebar, .opc-smd-portal, a")) this.lensAt(g.x, g.y);
			else if (!g.moved) this.tap(g.target as HTMLElement | null, g.x, g.y, e);
			else if (e.pointerType !== "mouse" && g.side === undefined) {
				// A quick swipe glides on (px per ms over the last tenth of a second).
				const now = performance.now();
				const trail = (g.trail ?? []).filter((q) => now - q.t < 100);
				const span = trail.length > 1 ? Math.max(16, now - trail[0]!.t) : 0;
				if (span) {
					const sx = trail.reduce((a, q) => a + q.x, 0) / span;
					const sy = trail.reduce((a, q) => a + q.y, 0) / span;
					const locked = this.lockedX();
					const vx = locked && g.axis !== "x" ? 0 : sx;
					const vy = locked && g.axis === "x" ? 0 : sy;
					if (Math.hypot(vx, vy) > 0.3) this.fling(vx, vy);
				}
			}
		}
	};

	private readonly onCancel = (e: PointerEvent): void => {
		this.guard.up(e);
		this.pointers.delete(e.pointerId);
		const g = this.gesture;
		if (g.kind === "tap") window.clearTimeout(g.hold);
		if (g.kind === "drag" && g.id === e.pointerId) this.finishDrag(false);
		else if (g.kind === "textsel" && g.id === e.pointerId) {
			this.gesture = { kind: "none" };
			this.renderSelBar();
		} else if (g.kind === "lasso" && g.id === e.pointerId) {
			this.gesture = { kind: "none" };
			this.draw();
		} else if ((g.kind === "draw" || g.kind === "erase" || g.kind === "tap") && g.id === e.pointerId) this.finishGesture(g.kind !== "tap");
		else if (g.kind === "pinch" && this.pointers.size < 2) this.gesture = { kind: "none" };
	};

	/** A release outside the view still ends what the press began. */
	private readonly onWinUp = (e: PointerEvent): void => {
		if (!this.pointers.has(e.pointerId) || this.el.contains(e.target as Node)) return;
		this.onUp(e);
	};

	private finishGesture(keep: boolean): void {
		const g = this.gesture;
		this.gesture = { kind: "none" };
		if (g.kind === "draw" && keep) this.commitStroke(g.pts, g.sheet);
		if (g.kind === "erase" && g.hit) {
			this.pushStep({ kind: "ink", before: g.before, after: [...this.inkFile.strokes], mb: g.mb, ma: [...(this.inkFile.marks ?? [])] });
			this.saveInkSoon();
		}
		this.draw();
	}

	private tap(target: HTMLElement | null, vx: number, vy: number, e: PointerEvent): void {
		if (this.textSel && !target?.closest(".opc-smd-linebar")) {
			// Shift+click goes on with the selection; any other tap ends it.
			const p = e.shiftKey ? this.textPointAt(vx, vy) : null;
			if (p) this.setTextSel(ordered(p.i < this.textSel.a.i || (p.i === this.textSel.a.i && p.at < this.textSel.a.at) ? this.textSel.z : this.textSel.a, p));
			else this.setTextSel(null);
			return;
		}
		const link = target?.closest<HTMLAnchorElement>("a");
		if (link) {
			const href = link.dataset.href ?? link.getAttr("href") ?? "";
			if (link.hasClass("internal-link")) {
				const [path = "", ...rest] = href.split("#");
				const t = this.host.isSelf(path) ? targetBlock(this.blocks, rest.join("#")) : -1;
				if (t >= 0) this.jumpTo(t);
				else this.host.openLink(href, e.ctrlKey || e.metaKey);
				return;
			}
			if (/^[a-z][a-z0-9+.-]*:/i.test(href)) {
				window.open(href, "_blank");
				return;
			}
		}
		// 23 Dec: a hand-made line or break: its menu.
		const userBreak = target?.closest<HTMLElement>(".opc-smd-user-line, .opc-smd-user-break");
		if (userBreak?.dataset.break) {
			this.openBreakMenu(userBreak.dataset.break, userBreak);
			return;
		}
		// 23 Dec: a picture opens alone, to zoom in without limit.
		const picture = target?.closest<HTMLElement>(".opc-smd-body .image-embed, .opc-smd-body img, .opc-smd-conv img");
		const pic = picture instanceof HTMLImageElement ? picture : picture?.querySelector("img");
		if (pic?.src && this.settings.tool !== "select") {
			const { t } = this.host;
			openImageView(this.el, pic.currentSrc || pic.src, { close: t("superMd.image.close"), zoomIn: t("superMd.zoomIn"), zoomOut: t("superMd.zoomOut"), fit: t("superMd.image.fit") });
			return;
		}
		const embed = target?.closest<HTMLElement>(".internal-embed");
		const src = embed?.getAttr("src") ?? "";
		if (embed && /\.canvas$/i.test(src.split("#")[0]!)) {
			this.host.openDrawing(src);
			return;
		}
		// Session 12b: a zoom grid box's sub-grid button.
		const zgPin = target?.closest<HTMLElement>(".opc-smd-zg-pin");
		const zgPart = zgPin?.closest<HTMLElement>(".opc-smd-conv")?.dataset.conv;
		if (zgPin && zgPart && !this.editor) {
			this.zgToggle(zgPart, Number(zgPin.dataset.zg));
			return;
		}
		// Session 6: a box's sign goes to its sub-outline after the part; the sign at its end comes back.
		const restLink = target?.closest<HTMLElement>(".opc-smd-conv-link, .opc-smd-rest-back, .opc-smd-page-back");
		if (restLink && !this.editor) {
			const k = Number(restLink.dataset.index);
			if (restLink.hasClass("opc-smd-page-back")) this.leaveRoom();
			else if (restLink.hasClass("opc-smd-rest-back")) this.goToBox(k);
			else this.goToRest(k);
			return;
		}
		const blockEl = target?.closest<HTMLElement>(".opc-smd-rest-head, .opc-smd-block, .opc-smd-conv-node");
		const index = blockEl ? Number(blockEl.dataset.index) : NaN;
		// A picture in a selected line: it opens on an inner infinite paper to draw on (the drawing takes its place in the line).
		if (embed && PICTURE.test(src.split("#")[0]!) && Number.isFinite(index) && this.selected.has(index) && !this.editor) {
			void this.drawOnPicture(index, src);
			return;
		}
		// A press on a converted part, not on one of its boxes: it opens on the Infinite paper (setting).
		const partEl = !blockEl || blockEl.hasClass("is-root-dot") ? target?.closest<HTMLElement>(".opc-smd-conv") : null;
		if (partEl && !this.editor) {
			if (this.selected.size) this.select([]);
			else if (this.settings.convTap === "open" && partEl.dataset.conv) void this.openOnPaper(partEl.dataset.conv);
			return;
		}
		if (target?.closest(".opc-smd-check") && Number.isFinite(index)) {
			this.toggleCheck(index);
			return;
		}
		if (this.editor) {
			this.commitEdit();
			return;
		}
		// Past the page's edge: a tap on a block not wholly in sight brings it into sight first.
		if (Number.isFinite(index) && this.settings.indentMode === "off" && this.bringIntoSight(index)) return;
		// A part shrunk to fit: a tap on a box zooms on it first, so its text shows at reading size.
		if (Number.isFinite(index) && blockEl?.hasClass("opc-smd-conv-node") && this.settings.tool !== "select" && this.zoomOnCell(index)) return;
		const tool = this.settings.tool;
		// Session 9: with the word marker, a finger tap on a mark opens its menu; with the pen or the
		// highlighter (the drawing tools), a finger tap on a mark does too (23 Dec).
		if ((tool === "pen" || tool === "highlighter") && e.pointerType === "touch") {
			const w = this.toWorld(vx, vy);
			const hit = this.marksAt(w.x, w.y);
			if (hit.length) {
				this.openMarkMenu(hit.map((h) => h.m), w.x, w.y, hit[0]!.seg);
				return;
			}
		}
		if (tool === "marker") {
			const w = this.toWorld(vx, vy);
			const hit = this.marksAt(w.x, w.y);
			if (hit.length) this.openMarkMenu(hit.map((h) => h.m), w.x, w.y, hit[0]!.seg);
			return;
		}
		if (tool === "select") {
			// The select tool: a tap adds a block to the selection or takes it out.
			if (Number.isFinite(index) && this.blocks[index]) {
				const next = new Set(this.selected);
				if (next.has(index)) next.delete(index);
				else next.add(index);
				this.select([...next]);
			} else this.select([]);
			return;
		}
		if (tool !== "text") return;
		if (Number.isFinite(index) && this.blocks[index]) {
			const only = this.selected.size === 1 && this.selected.has(index);
			if (this.settings.tapEdit && (only || this.settings.tapFirst === "edit")) {
				this.select([]);
				this.startEdit(index);
			} else this.select([index]);
			return;
		}
		if (this.selected.size) {
			this.select([]);
			return;
		}
		if (!this.settings.tapEdit) return;
		// Below the last block (or on an empty note): a new block at the end.
		const w = this.toWorld(vx, vy);
		const sheet = this.sheetAt(w.x, w.y);
		const lastIndex = this.flow.placed.reduce((acc, p, i) => (p ? i : acc), -1);
		const last = lastIndex >= 0 ? this.flow.placed[lastIndex]! : null;
		const at = this.pos[sheet] ?? { x: 0, y: 0 };
		const top = at.y;
		const sh = this.flow.sheets[sheet];
		const onSheet = !!sh && w.x >= at.x && w.x <= at.x + sh.width && w.y >= top && w.y <= top + sh.height;
		if (!onSheet) return;
		if (!last || (sheet === last.sheet && w.y - top > last.y + last.h) || sheet > last.sheet) this.writeBelow();
	}

	/** Moves the view sideways so a block is in sight, its start first (true if it moved). */
	bringIntoSight(index: number): boolean {
		if (this.lockedX()) return this.slideIntoSight(index);
		const r = this.blockRect(index);
		if (!r) return false;
		const vw = this.el.clientWidth;
		const pad = 24;
		const room = vw - pad * 2;
		if (r.x >= 0 && r.x + Math.min(r.w, room) <= vw) return false;
		// Its start at the left edge, or (if it fits) its end at the right edge, whichever moves less.
		const dx = r.x < pad || r.w > room ? r.x - pad : r.x + r.w - (vw - pad);
		this.animateTo({ ...this.cam, x: this.cam.x + dx / this.cam.z });
		return true;
	}

	/**
	 * The page fits the screen: a block past the page's edge is brought into sight by sliding the
	 * blocks that go past the edge (each as far as it can), the page itself staying still. A tap on a
	 * block that fits slides them all back.
	 */
	private slideIntoSight(index: number): boolean {
		const p = this.flow.placed[index];
		const sh = p ? this.flow.sheets[p.sheet] : undefined;
		const f = sh ? (this.formatList[sh.section] ?? this.formatList[0]) : undefined;
		if (!p || !sh || !f) return false;
		const wide = this.wideness(index);
		const target = wide > 0 ? Math.max(0, Math.min(p.x - f.margin, wide)) : 0;
		let changed = false;
		this.views.forEach((v, i) => {
			if (!v) return;
			const next = target ? Math.min(target, this.wideness(i)) : 0;
			if (this.sideOf(i) === next) return;
			this.setSide(i, next);
			changed = true;
		});
		if (!changed) return false;
		this.placePieces();
		this.measureMarks();
		this.draw();
		return true;
	}

	/**
	 * Zooms on a box of a converted part that is shrunk to the page (the part's option "zoom on a
	 * box"): the box comes to the middle, its text at the size of the note's text. False when the
	 * option is off, the part is not shrunk, or the view already shows it at that size.
	 */
	zoomOnCell(index: number): boolean {
		const part = this.convOf.get(index);
		const cv = part ? this.convViews.get(part.conv.id) : undefined;
		const node = this.nodeOf(index);
		const pp = part ? this.flow.placed[part.from] : undefined;
		if (!part || !cv || !node || !pp) return false;
		if (!styleOf(part.conv, this.settings.convStyles, this.inkFile.layout?.conv).zoomCell || cv.scale >= 0.98) return false;
		const z = Math.min(this.settings.maxZoom, this.fitZoom() / cv.scale);
		if (this.cam.z >= z * 0.95) return false;
		// The box's middle, in sheet px (a table cell's offsets are from its cell, so measured on screen).
		const nr = node.getBoundingClientRect();
		const ir = cv.inner.getBoundingClientRect();
		const k = this.cam.z * cv.scale;
		if (!(k > 0) || !(nr.width > 0)) return false;
		const at = this.pos[pp.sheet] ?? { x: 0, y: 0 };
		const cx = at.x + pp.x - cv.side + ((nr.left + nr.width / 2 - ir.left) / k) * cv.scale;
		const cy = at.y + pp.y + ((nr.top + nr.height / 2 - ir.top) / k) * cv.scale;
		this.animateTo({ x: cx - this.el.clientWidth / 2 / z, y: cy - this.el.clientHeight / 2 / z, z });
		return true;
	}

	/** Glides the view to a camera (a quarter of a second). */
	animateTo(to: SmdCamera): void {
		const from = { ...this.cam };
		const start = performance.now();
		const step = (now: number) => {
			if (this.destroyed) return;
			const t = Math.min(1, (now - start) / 250);
			const e = t * (2 - t);
			this.cam = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, z: from.z + (to.z - from.z) * e };
			this.place();
			if (t < 1) requestAnimationFrame(step);
		};
		requestAnimationFrame(step);
	}

	// ---------- phase 4: selecting and moving lines ----------

	/** Selects these blocks (the line tools show over them). */
	select(indexes: number[]): void {
		if (indexes.length) this.setTextSel(null);
		for (const i of this.selected) {
			this.views[i]?.el.removeClass("is-selected");
			this.nodeOf(i)?.removeClass("is-selected");
		}
		this.selected = new Set(indexes.filter((i) => this.views[i]));
		for (const i of this.selected) {
			this.views[i]?.el.addClass("is-selected");
			this.nodeOf(i)?.addClass("is-selected");
		}
		this.renderLineBar();
		this.placeLineBar();
	}

	/** Every line there is to select (those of the hidden pages and outside the zoom are not here). */
	private selectable(): number[] {
		return this.views.flatMap((v, i) => (v && this.seenHere(i) ? [i] : []));
	}

	allSelected(): boolean {
		const all = this.selectable();
		return all.length > 0 && all.every((i) => this.selected.has(i));
	}

	/** Selects the whole note, or lets it go (30 Dec). */
	selectAll(): void {
		this.commitEdit();
		this.select(this.allSelected() ? [] : this.selectable());
	}

	/** After a move the note is read again: the moved blocks are selected again (found by their text). */
	private restoreSelection(): void {
		const want = this.reselect;
		this.reselect = null;
		for (const v of this.views) v?.el.removeClass("is-selected");
		if (!want) {
			// Same note shape: keep what is still there.
			this.select([...this.selected].filter((i) => i < this.blocks.length));
			return;
		}
		const used = new Set<number>();
		const found: number[] = [];
		for (const w of want) {
			let best = -1;
			this.blocks.forEach((b, i) => {
				if (used.has(i) || b.kind !== w.kind || b.body !== w.body) return;
				if (best < 0 || Math.abs(i - w.near) < Math.abs(best - w.near)) best = i;
			});
			if (best >= 0) {
				used.add(best);
				found.push(best);
			}
		}
		this.select(found);
	}

	/** Writes a changed note (one undo step) and keeps the selection on the blocks that moved. */
	private applyNote(next: string | null, keep: number[]): boolean {
		if (next === null || next === this.text) return false;
		this.reselect = keep.map((i) => ({ kind: this.blocks[i]!.kind, body: this.blocks[i]!.body, near: i }));
		this.pushStep({ kind: "text", before: this.text, after: next });
		this.host.write(this.text, next);
		void this.setText(next);
		return true;
	}

	/** The selected blocks one level deeper or higher (`delta` levels at once). */
	shiftLevel(delta: number): void {
		const sel = [...this.selected];
		if (!sel.length) return;
		const r = roots(this.blocks, sel);
		if (!this.applyNote(changeLevel(this.text, this.blocks, sel, delta), r)) this.host.notice(this.host.t("superMd.line.cannot"));
	}

	/** The selection before its sibling above (-1) or after the one below (1). */
	moveStep(dir: -1 | 1): void {
		const r = roots(this.blocks, [...this.selected]);
		if (!r.length) return;
		const edge = dir < 0 ? r[0]! : r[r.length - 1]!;
		const sib = siblingOf(this.blocks, edge, dir);
		if (sib < 0 || !this.applyNote(moveBlocks(this.text, this.blocks, r, sib, dir < 0 ? "before" : "after"), r)) this.host.notice(this.host.t("superMd.line.cannot"));
	}

	/** The block under a view point (the one whose box holds it, else the nearest in that column). */
	private blockAtView(vx: number, vy: number, within = Infinity): number {
		const w = this.toWorld(vx, vy);
		const sheet = this.sheetAt(w.x, w.y);
		const at = this.pos[sheet] ?? { x: 0, y: 0 };
		const lx = w.x - at.x;
		const ly = w.y - at.y;
		let best = -1;
		let bestD = Infinity;
		const test = (p: { sheet: number; x: number; y: number; w: number; h: number }, i: number) => {
			if (p.sheet !== sheet) return;
			const dx = lx < p.x ? p.x - lx : lx > p.x + p.w ? lx - p.x - p.w : 0;
			const dy = ly < p.y ? p.y - ly : ly > p.y + p.h ? ly - p.y - p.h : 0;
			const d = dy + dx * 0.5;
			if (d < bestD && Math.max(dx, dy) <= within) {
				bestD = d;
				best = i;
			}
		};
		this.flow.placed.forEach((p, i) => p && test(p, i));
		// The rest of a split block, on the next page.
		for (const pc of this.flow.pieces) test(pc, pc.index);
		return best;
	}

	/** Where a dragged block would land: the block under the finger, before it (its top third), as its child (right of its start) or after it. */
	private updateDrag(vx: number, vy: number): void {
		const g = this.gesture;
		if (g.kind !== "drag") return;
		g.x = vx;
		g.y = vy;
		this.ghost.style.transform = `translate(${vx + 14}px, ${vy + 10}px)`;
		for (const v of this.views) v?.el.removeClass("is-drop-target");
		this.el.querySelectorAll(".opc-smd-conv-node.is-drop-target").forEach((x) => x.removeClass("is-drop-target"));
		// Over a box of a part: it is the target (before it, after it, or as its child), as a line would be.
		const base = this.el.getBoundingClientRect();
		const under = this.el.ownerDocument.elementFromPoint(base.left + vx, base.top + vy) as HTMLElement | null;
		const boxEl = under?.closest<HTMLElement>(".opc-smd-sheet .opc-smd-conv-node:not(.is-root-dot):not(.is-cont)");
		const boxAt = boxEl ? Number(boxEl.dataset.index) : -1;
		let t = boxAt >= 0 && this.blocks[boxAt] && !g.moving.includes(boxAt) ? boxAt : -1;
		let r: { x: number; y: number; w: number; h: number } | null = null;
		if (t >= 0 && boxEl) {
			const b = boxEl.getBoundingClientRect();
			r = { x: b.left - base.left, y: b.top - base.top, w: b.width, h: b.height };
			boxEl.addClass("is-drop-target");
		} else {
			t = this.blockAtView(vx, vy);
			r = t >= 0 ? this.blockRect(t) : null;
		}
		g.drop = null;
		this.dropLine.removeClass("is-shown");
		this.ghost.addClass("is-shown");
		if (!r || t < 0) return;
		const em = this.em() * this.cam.z;
		let where: DropWhere = (vy - r.y) / Math.max(1, r.h) < 0.3 ? "before" : vx - r.x > 2.5 * em && canDrop(this.blocks, g.moving, t, "child") ? "child" : "after";
		if (!canDrop(this.blocks, g.moving, t, where)) {
			where = where === "child" ? "after" : where;
			if (!canDrop(this.blocks, g.moving, t, where)) return;
		}
		g.drop = { target: t, where };
		this.showDropLine(t, r, where);
	}

	/** The line where something dropped goes: before, after or under a block. */
	private showDropLine(t: number, r: { x: number; y: number; w: number; h: number }, where: DropWhere): void {
		const em = this.em() * this.cam.z;
		this.views[t]?.el.addClass("is-drop-target");
		const indent = where === "child" ? ITEM_INDENT * em : 0;
		this.dropLine.style.left = `${r.x + indent}px`;
		this.dropLine.style.top = `${where === "before" ? r.y : r.y + r.h}px`;
		this.dropLine.style.width = `${Math.max(40, r.w - indent)}px`;
		this.dropLine.dataset.label = this.host.t(where === "child" ? "superMd.drop.child" : where === "before" ? "superMd.drop.before" : "superMd.drop.after");
		this.dropLine.addClass("is-shown");
	}

	private hideDropLine(): void {
		this.dropLine.removeClass("is-shown");
		for (const v of this.views) v?.el.removeClass("is-drop-target");
	}

	/** Blocks, drawer entries and cards of a map dragged over the page: they become lines of its outline, the ones under them indented. */
	private readonly spotOf = (x: number, y: number): ViewSpot | null => {
		const hit = this.el.ownerDocument.elementFromPoint(x, y);
		if (this.destroyed || !hit || !this.el.contains(hit)) return null;
		const base = this.el.getBoundingClientRect();
		const [vx, vy] = [x - base.left, y - base.top];
		const t = hit.closest(".opc-smd-sheet") ? this.blockAtView(vx, vy) : -1;
		const r = t >= 0 ? this.blockRect(t) : null;
		const b = this.blocks[t];
		// (A note with nothing in it yet takes them too.)
		if ((!r || !b) && this.blocks.length) return { show: () => {}, hide: () => {}, drop: () => false, result: "note" };
		const deep = b?.kind === "item" || b?.kind === "heading";
		const where: DropWhere = !r ? "after" : (vy - r.y) / Math.max(1, r.h) < 0.3 ? "before" : deep && vx - r.x > 2.5 * this.em() * this.cam.z ? "child" : "after";
		return {
			show: () => r && this.showDropLine(t, r, where),
			hide: () => this.hideDropLine(),
			drop: (items) => {
				this.hideDropLine();
				this.commitEdit();
				return this.applyNote(insertItems(this.text, this.blocks, t, where, items), []);
			},
			result: "note",
		};
	};

	private finishDrag(keep: boolean): void {
		const g = this.gesture;
		this.gesture = { kind: "none" };
		this.ghost.removeClass("is-shown");
		this.dropLine.removeClass("is-shown");
		this.el.removeClass("is-dragging");
		for (const v of this.views) v?.el.removeClass("is-drop-target", "is-moving-block");
		this.el.querySelectorAll(".opc-smd-conv-node.is-drop-target").forEach((x) => x.removeClass("is-drop-target"));
		if (g.kind !== "drag" || !keep || !g.drop) return;
		const r = roots(this.blocks, g.moving);
		this.applyNote(moveBlocks(this.text, this.blocks, g.moving, g.drop.target, g.drop.where), r);
	}

	/** The lasso closed: the blocks whose middle is inside it are selected. */
	private lassoSelect(pts: { x: number; y: number }[]): void {
		const found: number[] = [];
		if (pts.length > 2)
			this.flow.placed.forEach((p, i) => {
				if (!p || this.convOf.has(i)) return;
				const at = this.pos[p.sheet] ?? { x: 0, y: 0 };
				const mid = { x: at.x + p.x + Math.min(p.w, 120) / 2, y: at.y + p.y + p.h / 2 };
				if (inPolygon(mid, pts)) found.push(i);
			});
		// Session 6: the boxes of parts inside it too (one by one, to color them together, for example).
		const base = this.el.getBoundingClientRect();
		for (const cv of this.convViews.values())
			for (const [i, node] of cv.nodes) {
				if (!node.isConnected || found.includes(i)) continue;
				const b = node.getBoundingClientRect();
				if (!b.width) continue;
				const mid = this.toWorld(b.left + b.width / 2 - base.left, b.top + b.height / 2 - base.top);
				if (inPolygon(mid, pts)) found.push(i);
			}
		this.select(found);
		// Session 9: marks inside it: their own menu (the line's color and the background apart).
		this.pickedMarks = pts.length > 2 ? [...this.markGeo].filter(([, rects]) => rects.some((r) => inPolygon({ x: r.x + r.w / 2, y: r.y + r.h / 2 }, pts))).map(([m]) => m) : [];
		this.draw();
		if (this.pickedMarks.length) {
			const last = pts[pts.length - 1]!;
			this.openMarkMenu(this.pickedMarks, last.x, last.y);
		}
	}

	/** The line tools: level up / down (one or many levels), move up / down, edit, picture, drawing, done. */
	private renderLineBar(): void {
		const bar = this.lineBar;
		bar.empty();
		bar.toggleClass("is-shown", this.selected.size > 0);
		if (!this.selected.size) return;
		const { t } = this.host;
		const r = roots(this.blocks, [...this.selected]);
		const first = this.blocks[r[0]!];
		this.button(bar, "chevrons-left", t("superMd.line.up"), () => this.shiftLevel(-1)).addClass("opc-smd-line-up");
		this.button(bar, "chevrons-right", t("superMd.line.down"), () => this.shiftLevel(1)).addClass("opc-smd-line-down");
		if (first && (first.kind === "item" || first.kind === "heading")) {
			const now = first.kind === "item" ? (first.depth ?? 0) + 1 : (first.level ?? 1);
			const lv = bar.createEl("button", { cls: "opc-smd-line-level", text: first.kind === "heading" ? `H${now}` : `L${now}`, attr: { "aria-label": t("superMd.line.level") } });
			navControl(lv, () => this.openLevelPop(lv, now, first.kind === "heading"));
		}
		this.button(bar, "arrow-up", t("superMd.line.moveUp"), () => this.moveStep(-1)).addClass("opc-smd-line-moveup");
		this.button(bar, "arrow-down", t("superMd.line.moveDown"), () => this.moveStep(1)).addClass("opc-smd-line-movedown");
		if (this.selected.size > 1) {
			// 24 Dec: the selected lines (from the first to the last) open as one text, to select across them.
			const list = [...this.selected].sort((a, b) => a - b);
			const a = list[0]!;
			const z = list[list.length - 1]!;
			if (this.blocks.slice(a, z + 1).every((b) => editable(b)) && !list.some((k) => this.convOf.get(k)))
				this.button(bar, "text-cursor-input", t("superMd.line.editTogether"), () => {
					this.select([]);
					this.startEdit(a, { last: z, caret: 0 });
				}).addClass("opc-smd-line-edit-all");
		}
		if (this.selected.size === 1) {
			const only = [...this.selected][0]!;
			this.button(bar, "pencil", t("superMd.line.edit"), () => {
				this.select([]);
				this.startEdit(only);
			}).addClass("opc-smd-line-edit");
			this.button(bar, "image-plus", t("superMd.line.picture"), () => this.pickPictures(only)).addClass("opc-smd-line-picture");
			this.button(bar, "pen-tool", t("superMd.line.drawing"), () => void this.addDrawing(only)).addClass("opc-smd-line-drawing");
			// Session 8: an annotation on this line (on chosen words: choose them in the editor first), and the line alone.
			this.button(bar, "message-square-plus", t("superMd.note.add"), () => this.annotate()).addClass("opc-smd-line-note");
			// 24 Dec: where this line sits in the whole note, drawn as a map on the spot.
			this.button(bar, "map", t("superMd.peek.button"), () => this.openPeek(only)).addClass("opc-smd-line-peek");
			this.button(bar, "scan-search", t("superMd.zoom.here"), () => {
				this.select([]);
				this.zoomTo(only);
			}).addClass("opc-smd-line-zoom");
			// 23 Dec: a line of one's own above it, or a page or column break before it (only the view).
			const brk = this.button(bar, "separator-horizontal", t("superMd.userBreak.button"), () => {
				const { pop, close } = this.popAt(brk, "opc-smd-break-pop");
				this.popTitle(pop, t("superMd.userBreak.button"), t("superMd.info.userBreak"));
				for (const kind of ["line", "page", "column"] as const)
					this.choice(pop, t(`superMd.userBreak.${kind}`), `opc-smd-break-${kind}`, false, () => {
						close();
						this.addBreak(only, kind);
					});
			});
			brk.addClass("opc-smd-line-break");
		}
		const fontB = this.button(bar, "type-outline", t("superMd.font.lines.button"), () => {
			this.fontFor = this.allSelected() ? "note" : "lines";
			this.openFontPop(fontB, [...this.selected]);
		});
		fontB.addClass("opc-smd-line-font");
		const part = this.convOf.get(r[0]!);
		// Session 6: boxes of a part: their own color (several at once, e.g. after the lasso), and a box's branch on its own.
		const boxes = [...this.selected].filter((i) => this.nodeOf(i));
		if (boxes.length) {
			const paint = this.button(bar, "paintbrush", t("superMd.cell.color"), () => this.openCellColor(boxes, paint));
			paint.addClass("opc-smd-line-cellcolor");
			const one = boxes.length === 1 ? boxes[0]! : -1;
			const owner = one >= 0 ? this.convOf.get(one) : undefined;
			const cutNow = !!owner && !!owner.conv.cells?.[cellKey(this.blocks, one)]?.cut;
			const hasKids = one >= 0 && subtreeEnd(this.blocks, one) > one + 1;
			if (owner && (hasKids || cutNow)) {
				const out = this.button(bar, "git-branch-plus", t(cutNow ? "superMd.cell.join" : "superMd.cell.cut"), () => this.setCell(owner.conv.id, [one], { cut: !cutNow }));
				out.addClass("opc-smd-line-cellcut");
				out.toggleClass("is-active", cutNow);
			}
		}
		// 26 Dec: this line's words selected with handles (then across other lines), and its whole branch taken to another page.
		if (this.selected.size === 1 && first && editable(first) && !part) {
			const only = r[0]!;
			this.button(bar, "text-select", t("superMd.sel.words"), () => {
				const n = this.shownOf(only)?.length ?? 0;
				this.select([]);
				this.setTextSel({ a: { i: only, at: 0 }, z: { i: only, at: n } });
				this.renderSelBar();
			}).addClass("opc-smd-line-words");
		}
		const out = this.button(bar, "file-output", t("superMd.toPage.button"), () => this.openToPage(out));
		out.addClass("opc-smd-line-topage");
		const conv = this.button(bar, "network", t(part ? "superMd.conv.menu" : "superMd.conv.button"), () => {
			if (part) this.openPartMenu(part, conv);
			else this.openConvertPop(conv);
		});
		conv.addClass("opc-smd-line-convert");
		conv.toggleClass("is-active", this.convStart !== null);
		this.button(bar, "x", t("superMd.line.done"), () => this.select([])).addClass("opc-smd-line-done");
	}

	// ---------- 26 Dec: text selected across blocks ----------

	/** The text block `i` shows (null: not on a page). */
	private shownOf(i: number): string | null {
		return this.wordsAt(i)?.ti.text ?? null;
	}

	/** A block's words and where they are, kept until the next layout. */
	private wordsAt(i: number): { ti: TextIndex; words: ReturnType<typeof wordBoxes> } | null {
		if (!this.textWords.has(i)) this.textWords.set(i, this.wordsOf(i));
		return this.textWords.get(i) ?? null;
	}

	/**
	 * The place in the text at a view point: the nearest character of the nearest word (with the
	 * word's own ends in `from` and `to`). `near`: only when a word is about there.
	 */
	private textPointAt(vx: number, vy: number, near = false): (TextPoint & { from: number; to: number }) | null {
		let i = this.blockAtView(vx, vy);
		if (i < 0) return null;
		const w = this.toWorld(vx, vy);
		const part = this.convOf.get(i);
		if (part?.conv.kind === "para") i = this.sentenceAt(part, vx, vy);
		else if (part) {
			// A converted part is taken whole.
			if (near) return null;
			const r = this.blockRect(part.from);
			if (r && vy < r.y + r.h / 2) return { i: part.from, at: 0, from: 0, to: 0 };
			i = part.to - 1;
			const n = this.shownOf(i)?.length ?? 0;
			return { i, at: n, from: n, to: n };
		}
		const found = this.wordsAt(i);
		if (!found) return null;
		const text = found.ti.text;
		let best: (typeof found.words)[number] | null = null;
		let bestD = Infinity;
		for (const b of found.words) {
			const dy = w.y < b.y ? b.y - w.y : w.y > b.y + b.h ? w.y - b.y - b.h : 0;
			const dx = w.x < b.x ? b.x - w.x : w.x > b.x + b.w ? w.x - b.x - b.w : 0;
			// The line first, then the word on it.
			const d = dy * 1000 + dx;
			if (d < bestD) {
				bestD = d;
				best = b;
			}
			if (near && dy <= this.em() * 0.4 && dx <= this.em()) near = false;
		}
		if (near) return null;
		if (!best) {
			const r = this.blockRect(i);
			const at = r && vy > r.y + r.h / 2 ? text.length : 0;
			return { i, at, from: at, to: at };
		}
		// The signs that touch the word go with it at its outer side.
		let from = best.start;
		let to = best.end;
		while (from > 0 && /[^\s\p{L}\p{N}]/u.test(text[from - 1]!)) from--;
		while (to < text.length && /[^\s\p{L}\p{N}]/u.test(text[to]!)) to++;
		let at: number;
		if (w.x <= best.x) at = from;
		else if (w.x >= best.x + best.w) at = to;
		else {
			at = best.start;
			const map = this.frameMap(i);
			for (let c = best.start; map && c < best.end; c++) {
				const r = rangeRects(found.ti, c, c + 1)[0];
				if (!r) continue;
				if (w.x > (map(r.left, r.top).x + map(r.right, r.top).x) / 2) at = c + 1;
			}
		}
		return { i, at, from: best.start, to: best.end };
	}

	/** The sentence of a paragraph nearest to a view point. */
	private sentenceAt(part: ConvRange, vx: number, vy: number): number {
		const base = this.el.getBoundingClientRect();
		const [x, y] = [base.left + vx, base.top + vy];
		let best = part.from;
		let least = Infinity;
		for (const [i, el] of this.convViews.get(part.conv.id)?.nodes ?? [])
			for (const r of el.getClientRects()) {
				const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
				const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
				if (dy * 1000 + dx < least) [least, best] = [dy * 1000 + dx, i];
			}
		return best;
	}

	/** Text selection begins at a press (`word`: it goes word by word). False when no word is there. */
	private beginTextSel(id: number, x: number, y: number, word: boolean): boolean {
		const p = this.textPointAt(x, y, true);
		if (!p) return false;
		void this.commitEdit();
		this.select([]);
		const base = word ? { a: { i: p.i, at: p.from }, z: { i: p.i, at: p.to } } : { a: { i: p.i, at: p.at }, z: { i: p.i, at: p.at } };
		this.gesture = { kind: "textsel", id, base, word, ox: 0, oy: 0, x, y };
		this.setTextSel(base);
		return true;
	}

	/** The selection follows the finger (from its fixed end), the page scrolling at the view's edges. */
	private dragTextSel(): void {
		const g = this.gesture;
		if (g.kind !== "textsel") return;
		const p = this.textPointAt(g.x + g.ox, g.y + g.oy);
		if (p) {
			const back = p.i < g.base.a.i || (p.i === g.base.a.i && p.at < g.base.a.at);
			const at = g.word ? (back ? p.from : p.to) : p.at;
			const next = back ? { a: { i: p.i, at }, z: g.base.z } : ordered(g.base.a, { i: p.i, at: g.word && p.i === g.base.z.i ? Math.max(at, g.base.z.at) : at });
			const now = this.textSel;
			if (!now || now.a.i !== next.a.i || now.a.at !== next.a.at || now.z.i !== next.z.i || now.z.at !== next.z.at) this.setTextSel(next);
		}
		if (this.selScroll) return;
		const step = () => {
			this.selScroll = 0;
			const d = this.gesture;
			if (d.kind !== "textsel" || this.destroyed) return;
			const h = this.el.clientHeight;
			const by = d.y < 80 ? (80 - d.y) / 5 : d.y > h - 70 ? (h - 70 - d.y) / 5 : 0;
			if (!by) return;
			this.panBy(0, Math.max(-18, Math.min(18, by)));
			this.dragTextSel();
		};
		this.selScroll = requestAnimationFrame(step);
	}

	/** Selects text (null: none). */
	setTextSel(range: TextRange | null): void {
		if (!range && !this.textSel) return;
		this.textSel = range;
		this.measureTextSel();
		this.placeTextSel();
		if (!range) this.renderSelBar();
		this.draw();
	}

	/** The boxes of the selected text (sheet px), line by line. */
	private measureTextSel(): void {
		this.textGeo = [];
		const s = this.textSel;
		if (!s) return;
		for (let i = s.a.i; i <= s.z.i; i++) {
			const inner = i > s.a.i && i < s.z.i;
			const kept = inner ? this.textFull.get(i) : undefined;
			if (kept) {
				this.textGeo.push(...kept);
				continue;
			}
			const ti = this.wordsAt(i)?.ti;
			const map = ti ? this.frameMap(i) : null;
			if (!ti || !map) continue;
			const rects = rangeRects(ti, i === s.a.i ? s.a.at : 0, i === s.z.i ? s.z.at : ti.text.length).map((r) => ({ ...map(r.left, r.top), w: r.width / map.scale, h: r.height / map.scale }));
			if (inner) this.textFull.set(i, rects);
			this.textGeo.push(...rects);
		}
	}

	/** Where an end of the selection is (view px, the middle of its line). */
	private textEnd(start: boolean): { x: number; y: number; h: number } | null {
		const r = start ? this.textGeo[0] : this.textGeo[this.textGeo.length - 1];
		if (!r) return null;
		const { x, y, z } = this.cam;
		return { x: ((start ? r.x : r.x + r.w) - x) * z, y: (r.y + r.h / 2 - y) * z, h: r.h * z };
	}

	/** The handles at the two ends, and the bar above (or below) the selection. */
	private placeTextSel(): void {
		const on = !!this.textSel && this.textGeo.length > 0;
		for (const [k, el] of this.selHandles.entries()) {
			const p = on ? this.textEnd(k === 0) : null;
			el.toggleClass("is-shown", !!p);
			if (!p) continue;
			el.style.setProperty("--opc-smd-line", `${p.h}px`);
			el.style.transform = `translate(${p.x}px, ${p.y - p.h / 2}px)`;
		}
		if (!this.selBar.hasClass("is-shown")) return;
		let top: { x: number; y: number; h: number } | null = null;
		let bottom: { x: number; y: number; h: number } | null = null;
		if (on) {
			top = this.textEnd(true);
			bottom = this.textEnd(false);
		} else if (this.editor) {
			const r = this.editor.ta.el.getBoundingClientRect();
			const base = this.el.getBoundingClientRect();
			top = { x: r.left - base.left, y: r.top - base.top, h: 0 };
			bottom = { x: top.x, y: r.bottom - base.top, h: 0 };
		}
		if (!top || !bottom) return;
		const h = this.selBar.offsetHeight || 44;
		const vh = this.el.clientHeight;
		const above = top.y - top.h / 2 - h - 26;
		const below = bottom.y + bottom.h / 2 + 30;
		const y = above >= 54 ? above : below + h < vh - 8 ? below : Math.max(54, vh - h - 60);
		const x = Math.max(8, Math.min(this.el.clientWidth - (this.selBar.offsetWidth || 300) - 8, top.x));
		this.selBar.style.transform = `translate(${x}px, ${y}px)`;
	}

	/** What can be done with the selected text; in the editor, the way on into other blocks. */
	private renderSelBar(): void {
		const bar = this.selBar;
		const ed = this.editor;
		const inEditor = !this.textSel && !!ed && typeof ed.index === "number" && ed.last === undefined && !this.convOf.has(ed.index) && ed.ta.selectionEnd > ed.ta.selectionStart;
		const mode = this.textSel ? "text" : inEditor ? "editor" : "";
		bar.toggleClass("is-shown", !!mode);
		if (bar.dataset.mode !== mode) {
			bar.dataset.mode = mode;
			bar.empty();
			const { t } = this.host;
			const add = (icon: string, label: string, cls: string, run: () => void, words = false) => {
				const b = this.button(bar, icon, label, run);
				b.addClass(`opc-smd-sel-${cls}`);
				if (words) {
					b.addClass("has-words");
					b.createSpan({ text: label });
				}
			};
			if (mode === "editor") add("text-select", t("superMd.sel.goOn"), "goon", () => void this.selFromEditor(), true);
			if (mode === "text") {
				add("copy", t("superMd.sel.copy"), "copy", () => this.selCopy());
				add("scissors", t("superMd.sel.cut"), "cut", () => this.selCopy() && this.selRemove());
				add("pencil", t("superMd.sel.edit"), "edit", () => this.selEdit());
				add("trash-2", t("superMd.sel.remove"), "remove", () => this.selRemove());
				add("bold", t("superMd.sel.bold"), "bold", () => this.selSign("**"));
				add("italic", t("superMd.sel.italic"), "italic", () => this.selSign("*"));
				add("strikethrough", t("superMd.sel.strike"), "strike", () => this.selSign("~~"));
				add("highlighter", t("superMd.sel.highlight"), "highlight", () => this.selSign("=="));
				add("rows-3", t("superMd.sel.lines"), "lines", () => {
					const s = this.textSel;
					if (s) this.select(Array.from({ length: s.z.i - s.a.i + 1 }, (_, k) => s.a.i + k));
				});
				add("x", t("superMd.line.done"), "done", () => this.setTextSel(null));
			}
		}
		if (mode) this.placeTextSel();
	}

	/** The selection in the note's Markdown (with a notice when it cannot be told). */
	private selCuts(): BlockCut[] | null {
		const s = this.textSel;
		if (!s || (s.a.i === s.z.i && s.a.at === s.z.at)) return null;
		const cuts = cutsOf(this.blocks, (i) => this.shownOf(i), s);
		if (!cuts) this.host.notice(this.host.t("superMd.sel.cannot"));
		// Lines on a page not shown now are not part of what is seen selected.
		return cuts?.filter((c) => !this.views[c.i] || this.onThisPage(c.i)) ?? null;
	}

	private selCopy(): boolean {
		const cuts = this.selCuts();
		if (!cuts) return false;
		this.host.copyText(copyText(this.blocks, cuts));
		this.host.notice(this.host.t("superMd.sel.copied"));
		return true;
	}

	private writeNote(next: string): Promise<void> {
		this.pushStep({ kind: "text", before: this.text, after: next });
		this.host.write(this.text, next);
		return this.setText(next);
	}

	private selRemove(): void {
		const cuts = this.selHides() ? null : this.selCuts();
		const r = cuts ? replaceCuts(this.blocks, cuts) : null;
		if (r) void this.writeNote(replaceLines(this.text, r.from, r.to, r.text));
	}

	/** The selection goes over a line whose branch is on a hidden page: it cannot be rewritten as one text (nothing unseen is ever deleted). */
	private selHides(): boolean {
		const s = this.textSel;
		if (!s || !this.hidesBetween(s.a.i, s.z.i)) return false;
		this.host.notice(this.host.t("superMd.toPage.inside"));
		return true;
	}

	/** Bold or highlighted words, in every block of the selection (which stays). */
	private selSign(sign: string): void {
		const cuts = this.selCuts();
		if (!cuts) return;
		const changed = toggleSign(this.blocks, cuts, sign);
		if (!changed) return void this.host.notice(this.host.t("superMd.sel.cannot"));
		let next = this.text;
		for (const [i, text] of [...changed].reverse()) next = replaceLines(next, this.blocks[i]!.from, this.blocks[i]!.to, text);
		const keep = this.textSel;
		void this.writeNote(next).then(() => {
			this.setTextSel(keep);
			this.renderSelBar();
		});
	}

	/** The blocks of the selection open as one text, the same words selected (`put` typed over them). */
	private selEdit(put?: string): void {
		if (this.selHides()) return;
		const cuts = this.selCuts();
		if (!cuts) return;
		const a = cuts[0]!;
		const z = cuts[cuts.length - 1]!;
		if ((this.convOf.has(a.i) || this.convOf.has(z.i)) && a.i !== z.i) return void this.host.notice(this.host.t("superMd.sel.cannot"));
		const lines = splitLines(this.text).lines;
		const offset = (i: number) => lines.slice(this.blocks[a.i]!.from, this.blocks[i]!.from).reduce((n, l) => n + l.length + 1, 0);
		const select: [number, number] = [a.from, offset(z.i) + z.to];
		this.setTextSel(null);
		this.startEdit(a.i, { ...(z.i > a.i ? { last: z.i } : {}), select });
		const ta = this.editor?.ta;
		if (put === undefined || !ta) return;
		ta.value = ta.value.slice(0, select[0]) + put + ta.value.slice(select[1]);
		ta.setSelectionRange(select[0] + put.length, select[0] + put.length);
		this.growEditor();
	}

	/** Keys on selected text, as in a text editor. */
	private selKey(e: KeyboardEvent): boolean {
		const mod = e.ctrlKey || e.metaKey;
		const k = e.key.toLowerCase();
		if (e.key === "Escape") this.setTextSel(null);
		else if (e.key === "Backspace" || e.key === "Delete") this.selRemove();
		else if (e.key === "Enter") this.selEdit();
		else if (mod && k === "c") this.selCopy();
		else if (mod && k === "x") void (this.selCopy() && this.selRemove());
		else if (mod && k === "b") this.selSign("**");
		else if (!mod && !e.altKey && e.key.length === 1) this.selEdit(e.key);
		else return false;
		return true;
	}

	/** Words chosen in a block's editor go on as a selection with handles, which reaches other blocks. */
	private async selFromEditor(): Promise<void> {
		const ed = this.editor;
		if (!ed || typeof ed.index !== "number") return;
		const { selectionStart: a, selectionEnd: z, value } = ed.ta;
		const i = ed.index;
		await this.commitEdit();
		this.el.ownerDocument.getSelection()?.removeAllRanges();
		const b = this.blocks[i];
		const shown = this.shownOf(i);
		if (!b || shown === null || !value.startsWith(b.text.trimEnd())) return;
		this.setTextSel({ a: { i, at: shownAt(b.text, shown, a) }, z: { i, at: shownAt(b.text, shown, z) } });
		this.renderSelBar();
	}

	// ---------- 26 Dec: a branch to another page ----------

	/** Takes the selected lines, each with everything under it, to a page of their own or to a new note. */
	private openToPage(anchor: HTMLElement): void {
		const { t } = this.host;
		const chosen = roots(this.blocks, [...this.selected]);
		const { pop, close } = this.popAt(anchor, "opc-smd-topage-pop");
		this.popTitle(pop, t("superMd.toPage.button"), t("superMd.toPage.info"));
		const here = this.rooms.find((r) => chosen.includes(r.mother));
		if (here) {
			this.choice(pop, t("superMd.toPage.back"), "opc-smd-topage-back", false, () => {
				close();
				this.select([]);
				if (here.mother === this.roomAt) this.leaveRoom();
				this.unconvert(here.conv.id);
			});
			this.pageSigns(pop, here);
		} else
			this.choice(pop, t("superMd.toPage.here"), "opc-smd-topage-here", false, () => {
				close();
				this.convertSelection("page", "children", 0);
			});
		if (this.host.createNote)
			this.choice(pop, t("superMd.toPage.note"), "opc-smd-topage-note", false, () => {
				close();
				void this.branchToNote(chosen);
			});
	}

	/** A hidden page's link after its line and its way back: a sign, or words of one's own (also for the next pages made). */
	private pageSigns(pop: HTMLElement, r: ConvRange): void {
		const { t } = this.host;
		const st = styleOf(r.conv, this.settings.convStyles, this.inkFile.layout?.conv);
		const group = (title: string, info: string, cls: string, now: string, signs: readonly [string, string][], put: (v: string) => void) => {
			this.popTitle(pop, title, info);
			const row = pop.createDiv({ cls: `opc-smd-pop-row ${cls}` });
			const all: HTMLElement[] = [];
			const mark = (v: string) => signs.forEach(([k], n) => all[n]!.toggleClass("is-active", k === v));
			for (const [v, shown] of signs) {
				const b = row.createEl("button", { cls: "opc-smd-choice", text: shown });
				all.push(b);
				navControl(b, () => {
					own.value = "";
					put(v);
					mark(v);
				});
			}
			const own = pop.createEl("input", { cls: "opc-smd-page-own", attr: { type: "text", maxlength: "40", placeholder: t("superMd.toPage.own"), "aria-label": t("superMd.toPage.own") } });
			if (!signs.some(([k]) => k === now)) own.value = now;
			own.addEventListener("change", () => {
				const v = own.value.trim();
				put(v || signs[0]![0]);
				mark(v || signs[0]![0]);
			});
			mark(now);
		};
		const opts = { linkMark: st.linkMark, backMark: st.backMark };
		const save = () => this.patchConv(r.conv.id, { opts: { ...(this.inkFile.convs?.find((c) => c.id === r.conv.id)?.opts ?? {}), ...opts } });
		group(t("superMd.toPage.link"), t("superMd.toPage.link.info"), "is-link", st.linkMark, [["↘", "↘"], ["🔗", "🔗"], ["→", "→"], ["»", "»"]], (v) => {
			opts.linkMark = v;
			this.host.saveTool({ pageLink: v });
			save();
		});
		group(t("superMd.toPage.return"), t("superMd.toPage.return.info"), "is-return", st.backMark, [["", `↩ ${t("superMd.rest.backLine")}`], ["↩", "↩"], ["↖", "↖"], ["🔗", "🔗"], ["«", "«"]], (v) => {
			opts.backMark = v;
			this.host.saveTool({ pageBack: v });
			save();
		});
	}

	/** Each line's branch into a new note beside this one, with links both ways (one undo step for this note). */
	private async branchToNote(chosen: number[]): Promise<void> {
		await this.commitEdit();
		const { t } = this.host;
		const start = this.text;
		let next = start;
		let made = 0;
		// From the last one up: the lines of the ones above do not move.
		for (const i of [...chosen].reverse()) {
			const r = branchOut(next, this.blocks, i, `p${Date.now().toString(36)}${made}`);
			if (!r || !this.host.createNote) continue;
			next = r.note(await this.host.createNote(r.name, r.content, r.backTo));
			made++;
		}
		if (!made) return void this.host.notice(t("superMd.toPage.none"));
		if (this.text !== start) return void this.host.notice(t("superMd.edit.changed"));
		this.select([]);
		await this.writeNote(next);
		this.host.notice(t("superMd.toPage.done"));
	}

	// ---------- 23 Dec: lines and breaks put in by hand ----------

	/** A block's own lines above it (room made at its top) and the signs of the breaks before it. */
	private decorateBreaks(el: HTMLElement, list: readonly UserBreak[]): void {
		for (const x of Array.from(el.querySelectorAll(":scope > .opc-smd-user-line, :scope > .opc-smd-user-break"))) x.remove();
		const em = this.em();
		let room = 0;
		for (const b of list) {
			if (b.kind === "line") {
				const size = ((b.size ?? 3) * em) / 16;
				const line = el.createDiv({ cls: "opc-smd-user-line", attr: { "data-break": b.id } });
				line.style.top = `${room + em * 0.45}px`;
				line.style.height = `${Math.max(1, size)}px`;
				line.style.background = b.color ?? "var(--text-normal)";
				room += size + em * 0.9;
			} else {
				const sign = el.createDiv({ cls: `opc-smd-user-break is-${b.kind}`, attr: { "data-break": b.id, "aria-label": this.host.t(`superMd.userBreak.${b.kind}`) } });
				setIcon(sign, b.kind === "page" ? "file-plus-2" : "columns-2");
			}
		}
		el.style.paddingTop = room ? `${room}px` : "";
	}

	/** The hand-made breaks and lines, by the block they come before. */
	private breaksByBlock(): Map<number, UserBreak[]> {
		const out = new Map<number, UserBreak[]>();
		for (const b of this.inkFile.breaks ?? []) {
			const i = resolveAnchor(this.blocks, b.a, (k) => !!this.views[k]);
			if (i < 0) continue;
			out.set(i, [...(out.get(i) ?? []), b]);
		}
		return out;
	}

	private saveBreaks(list: UserBreak[]): void {
		const before = [...(this.inkFile.breaks ?? [])];
		this.inkFile.breaks = list.length ? list : undefined;
		this.pushStep({ kind: "breaks", before, after: list });
		this.saveInkSoon();
		this.decorate();
		this.layout();
	}

	/** A line (thickness and color as last chosen) above block `i`, or a page or column break before it. */
	addBreak(i: number, kind: UserBreak["kind"]): void {
		if (!this.blocks[i]) return;
		const list = (this.inkFile.breaks ?? []).filter((b) => !(b.kind === kind && kind !== "line" && resolveAnchor(this.blocks, b.a) === i));
		const id = `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
		const s = this.settings;
		list.push({ id, a: blockAnchor(this.blocks, i) as UserBreak["a"], kind, ...(kind === "line" ? { size: s.lineSize ?? 3, color: s.lineColor ?? s.penColor } : {}) });
		this.select([]);
		this.saveBreaks(list);
	}

	/** A tap on a hand-made line or break: its color and thickness (a line), or remove it. */
	private openBreakMenu(id: string, at: HTMLElement): void {
		const { t } = this.host;
		const b = (this.inkFile.breaks ?? []).find((x) => x.id === id);
		if (!b) return;
		const { pop, close } = this.popAt(at, "opc-smd-break-menu");
		const change = (patch: Partial<UserBreak> | null) => {
			const list = (this.inkFile.breaks ?? []).flatMap((x) => (x.id !== id ? [x] : patch ? [{ ...x, ...patch }] : []));
			if (patch && b.kind === "line") this.host.saveTool({ ...(patch.size ? { lineSize: patch.size } : {}), ...(patch.color ? { lineColor: patch.color } : {}) });
			this.saveBreaks(list);
		};
		this.popTitle(pop, t(`superMd.userBreak.${b.kind}`), t("superMd.info.userBreak"));
		if (b.kind === "line") {
			const colors = pop.createDiv({ cls: "opc-smd-pop-row opc-smd-break-colors" });
			for (const c of [...new Set([...(this.settings.colors.length ? this.settings.colors : LEVEL_COLORS), "#868e96", "#000000"])]) {
				const dot = colors.createEl("button", { cls: "opc-smd-dot", attr: { "aria-label": c } });
				dot.style.background = c;
				dot.toggleClass("is-active", b.color === c);
				navControl(dot, () => {
					close();
					change({ color: c });
				});
			}
			const row = pop.createDiv({ cls: "opc-smd-pop-row opc-smd-break-size" });
			row.createSpan({ cls: "opc-smd-opt-label", text: `${t("superMd.mark.size")}: ${b.size ?? 3}` });
			for (const [icon, d] of [["minus", -1], ["plus", 1]] as const)
				this.button(row, icon, `${t("superMd.mark.size")} ${d > 0 ? "+" : "−"}`, () => {
					close();
					change({ size: Math.min(24, Math.max(1, (b.size ?? 3) + d)) });
				}).addClass(d > 0 ? "is-plus" : "is-minus");
		}
		this.choice(pop, t("superMd.userBreak.remove"), "opc-smd-break-remove", false, () => {
			close();
			change(null);
		});
	}

	/** Puts the line tools just above the first selected block (below it at the top of the view). */
	private placeLineBar(): void {
		if (!this.selected.size) return;
		const first = Math.min(...this.selected);
		const r = this.blockRect(first);
		if (!r) return;
		const h = this.lineBar.offsetHeight || 40;
		const top = r.y - h - 8 < 50 ? r.y + r.h + 8 : r.y - h - 8;
		const left = Math.max(8, Math.min(this.el.clientWidth - (this.lineBar.offsetWidth || 300) - 8, r.x));
		this.lineBar.style.transform = `translate(${left}px, ${top}px)`;
	}

	/** Choose the level at once (several levels in one go). */
	private openLevelPop(anchor: HTMLElement, now: number, heading: boolean): void {
		this.el.querySelector(".opc-smd-pop")?.remove();
		const pop = this.el.createDiv({ cls: "opc-smd-pop is-list opc-smd-level-pop" });
		const r = anchor.getBoundingClientRect();
		const base = this.el.getBoundingClientRect();
		pop.style.left = `${r.left - base.left}px`;
		pop.style.top = `${r.bottom - base.top + 6}px`;
		const keep = this.keepPop(pop, "other");
		const close = () => {
			keep();
			pop.remove();
			this.el.ownerDocument.removeEventListener("pointerdown", away, true);
		};
		const away = (e: PointerEvent) => {
			if (!pop.contains(e.target as Node) && e.target !== anchor) close();
		};
		this.el.ownerDocument.addEventListener("pointerdown", away, true);
		const max = heading ? 6 : Math.max(now + 1, 2) + 3;
		for (let n = 1; n <= max; n++) {
			const b = pop.createEl("button", { cls: "opc-smd-choice", text: heading ? `H${n}` : this.host.t("superMd.line.levelN", { n: String(n) }) });
			if (n === now) b.addClass("is-active");
			navControl(b, () => {
				close();
				if (n !== now) this.shiftLevel(n - now);
			});
		}
	}

	/** Pictures from the device go into the vault and beside the block's words (several sit side by side). */
	private pickPictures(index: number): void {
		const input = this.el.ownerDocument.createElement("input");
		input.type = "file";
		input.accept = "image/*";
		input.multiple = true;
		input.addEventListener("change", () => {
			void (async () => {
				const files = [...(input.files ?? [])];
				const links: string[] = [];
				for (const f of files) links.push(await this.host.saveAttachment(f.name || "Picture.png", await f.arrayBuffer()));
				const b = this.blocks[index];
				if (!b || !links.length) return;
				this.applyNote(appendToLine(this.text, b, links.map((l) => `![[${l}]]`).join(" ")), [index]);
			})();
		});
		input.click();
	}

	/** A picture of a line becomes a drawing holding it (opened to draw on); the line embeds the drawing instead. */
	async drawOnPicture(index: number, src: string): Promise<void> {
		const b = this.blocks[index];
		if (!b) return;
		let link: string;
		try {
			link = await this.host.pictureDrawing(src);
		} catch {
			return;
		}
		const esc = src.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		const lines = splitLines(this.text).lines.slice(b.from, b.to).join("\n");
		const swapped = lines.replace(new RegExp(`!\\[\\[${esc}(\\|[^\\]]*)?\\]\\]`), `![[${link}]]`);
		if (swapped === lines) return;
		this.applyNote(replaceLines(this.text, b.from, b.to, swapped), [index]);
		this.host.openDrawing(link);
	}

	/** A new drawing (an inner infinite paper) beside the block's words. */
	private async addDrawing(index: number): Promise<void> {
		const link = await this.host.createDrawing();
		const b = this.blocks[index];
		if (!b) return;
		this.applyNote(appendToLine(this.text, b, `![[${link}]]`), [index]);
	}

	private readonly onClick = (e: MouseEvent): void => {
		if ((e.target as HTMLElement).closest(".opc-smd-bar, .opc-smd-nav, .opc-smd-pop, .opc-smd-editor")) return;
		if ((e.target as HTMLElement).closest("a, input")) e.preventDefault();
	};

	private readonly onHover = (e: MouseEvent): void => {
		const link = (e.target as HTMLElement).closest<HTMLAnchorElement>("a.internal-link");
		if (link && this.host.hoverLink) this.host.hoverLink(e, link, link.dataset.href ?? link.getAttr("href") ?? "");
	};

	private readonly onWheel = (e: WheelEvent): void => {
		if ((e.target as HTMLElement).closest(".opc-smd-editor, .opc-smd-pop")) return;
		e.preventDefault();
		this.stopFling();
		const at = this.viewPoint(e);
		const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.el.clientHeight : 1;
		if (e.ctrlKey || e.metaKey) {
			this.zoomAt(Math.exp((-e.deltaY * unit) / 300), at.x, at.y);
			return;
		}
		const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
		const dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY;
		this.panBy(-dx * unit, -dy * unit);
	};

	private readonly onKey = (e: KeyboardEvent): void => {
		if (this.editor) return;
		if (this.textSel && this.selKey(e)) {
			e.preventDefault();
			return;
		}
		const mod = e.ctrlKey || e.metaKey;
		if (mod && e.key.toLowerCase() === "z") {
			e.preventDefault();
			if (e.shiftKey) this.redo();
			else this.undo();
		} else if (mod && e.key.toLowerCase() === "a") {
			e.preventDefault();
			this.selectAll();
		} else if (mod && e.key.toLowerCase() === "y") {
			e.preventDefault();
			this.redo();
		} else if (e.key === "PageDown" || e.key === "PageUp") {
			e.preventDefault();
			this.panBy(0, (e.key === "PageDown" ? -1 : 1) * this.el.clientHeight * 0.9);
		}
	};

	// ---------- bars ----------

	// ---------- phase 7: the pen on the text ----------

	/** The element a block's text is shown in (a converted block: its box). */
	private textElOf(i: number): HTMLElement | null {
		return (this.convOf.has(i) ? this.nodeOf(i) : this.views[i]?.body) ?? null;
	}

	/** Screen px → sheet px for what is inside a block, by the element that block sits in (its sheet may be out of sight, a part may be shrunk). */
	private frameMap(i: number): ((cx: number, cy: number) => { x: number; y: number }) & { scale: number } | null {
		const part = this.convOf.get(i);
		const el = part ? this.convViews.get(part.conv.id)?.el : this.views[i]?.el;
		const p = this.flow.placed[part ? part.from : i];
		if (!el || !p || !el.isConnected) return null;
		const at = this.pos[p.sheet] ?? { x: 0, y: 0 };
		const r = el.getBoundingClientRect();
		const scale = el.offsetWidth > 0 && r.width > 0 ? r.width / el.offsetWidth : this.cam.z;
		const k = part ? part.from : i;
		// A block moved sideways: its words are where they are drawn. Below a cut: on the next page.
		const side = this.sideOf(k);
		const f = (cx: number, cy: number) => {
			const lx = (cx - r.left) / scale;
			const ly = (cy - r.top) / scale;
			if (p.full && ly >= p.h) return this.blockPoint(k, lx - side, ly) ?? { x: at.x + p.x + lx, y: at.y + p.y + ly };
			return { x: at.x + p.x + lx - side, y: at.y + p.y + ly };
		};
		return Object.assign(f, { scale });
	}

	/** A block's words as shown (nothing measured). */
	private wordsShown(i: number): string {
		const body = this.views[i]?.body;
		return body ? textIndex(body).text : "";
	}

	/** Where every word mark is now, and how far each free stroke's word moved. */
	measureMarks(): void {
		this.textWords.clear();
		this.textFull.clear();
		if (this.textSel) this.measureTextSel();
		this.markGeo.clear();
		this.markCuts.clear();
		this.strokeShift.clear();
		const marks = this.inkFile.marks ?? [];
		const follow = this.settings.reanchor ? this.inkFile.strokes.filter((s) => s.w) : [];
		if (!marks.length && !follow.length) return;
		const texts = new Map<number, TextIndex | null>();
		const indexOf = (i: number) => {
			if (!texts.has(i)) {
				const el = this.textElOf(i);
				texts.set(i, el && el.isConnected ? textIndex(el) : null);
			}
			return texts.get(i) ?? null;
		};
		for (const m of marks) {
			let i = resolveAnchor(this.blocks, m.a, (k) => !!this.views[k]);
			// The text was changed elsewhere while this view was closed: the words are looked for near by.
			if (i >= 0 && !("s" in m.a) && this.blocks[i]!.key !== m.a.b && this.markLost.get(m) !== this.generation && findQuote(this.wordsShown(i), m.q, 0) < 0) {
				const j = this.nearWith(i, m.q);
				if (j < 0) this.markLost.set(m, this.generation);
				if (j >= 0) {
					i = j;
					m.a = blockAnchor(this.blocks, j);
					m.n = 0;
					this.saveInkSoon();
				}
			}
			const ti = i >= 0 ? indexOf(i) : null;
			const map = ti ? this.frameMap(i) : null;
			if (!ti || !map) continue;
			const at = findQuote(ti.text, m.q, m.n);
			if (at < 0) continue;
			if (m.kind === "divider") {
				// In the middle of the space between the two words (at the line's edge when there is none).
				const pos = m.edge === "start" ? at : at + m.q.length;
				const left = pos > 0 ? rangeRects(ti, pos - 1, pos)[0] : undefined;
				const right = rangeRects(ti, pos, pos + 1)[0];
				const space = m.edge === "start" ? (at > 0 ? rangeRects(ti, at - 1, at)[0] : undefined) : right;
				const r = left ?? right;
				if (!r) continue;
				const sameLine = space && Math.abs(space.top - r.top) < r.height / 2 && /\s/.test(ti.text[m.edge === "start" ? at - 1 : pos] ?? "");
				const cx = sameLine ? (space.left + space.right) / 2 : m.edge === "start" ? (right ?? r).left : r.right;
				const q = map(cx, r.top);
				this.markGeo.set(m, [{ x: q.x, y: q.y, w: 0, h: r.height / map.scale }]);
				continue;
			}
			const toSheet = (r: DOMRect) => ({ ...map(r.left, r.top), w: r.width / map.scale, h: r.height / map.scale });
			const rects = rangeRects(ti, at, at + m.q.length).map(toSheet);
			if (rects.length) this.markGeo.set(m, rects);
			// Session 9: lines between syllables, and the pieces between them.
			if (m.cuts?.length && rects.length) {
				const lines: { x: number; y: number; h: number }[] = [];
				for (const c of m.cuts) {
					const r = rangeRects(ti, at + c - 1, at + c)[0];
					if (!r) continue;
					const q = map(r.right, r.top);
					lines.push({ x: q.x, y: q.y, h: r.height / map.scale });
				}
				const edges = [0, ...m.cuts, m.q.length];
				const segs = edges.slice(1).map((e, k) => rangeRects(ti, at + edges[k]!, at + e).map(toSheet));
				this.markCuts.set(m, { lines, segs });
			}
		}
		for (const s of follow) {
			const i = this.strokeBlock.get(s) ?? -1;
			const p = i >= 0 ? this.flow.placed[i] : null;
			const ti = p ? indexOf(i) : null;
			const map = ti ? this.frameMap(i) : null;
			if (!ti || !map || !p || !s.w) continue;
			const at = findQuote(ti.text, s.w.q, s.w.n);
			const r = at >= 0 ? rangeRects(ti, at, at + s.w.q.length)[0] : undefined;
			if (!r) continue;
			const o = this.pos[p.sheet] ?? { x: 0, y: 0 };
			const q = map(r.left, r.top);
			// The word's size now against when it was drawn: the stroke grows or shrinks with the text, round the word.
			const hNow = r.height / map.scale;
			const sc = s.w.h && hNow > 0 && Math.abs(hNow / s.w.h - 1) > 0.02 ? hNow / s.w.h : 1;
			const dx = q.x - (o.x + p.x) - s.w.dx * sc;
			const dy = q.y - (o.y + p.y) - s.w.dy * sc;
			if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5 || sc !== 1) this.strokeShift.set(s, { x: dx, y: dy, s: sc });
		}
	}

	/** The words of a block (sheet px). */
	private wordsOf(i: number): { ti: TextIndex; words: ReturnType<typeof wordBoxes> } | null {
		const el = this.textElOf(i);
		const map = el ? this.frameMap(i) : null;
		if (!el || !map) return null;
		const ti = textIndex(el);
		return { ti, words: wordBoxes(ti, map, map.scale) };
	}

	/** A pen stroke over words made into a mark tied to them (false: it stays a free stroke). */
	private markFrom(pts: InkPoint[], at: number, sheet: number): boolean {
		const s = this.settings;
		const em = this.em();
		let index = at;
		let found = this.wordsOf(index);
		const kinds = { box: s.smartBox, underline: s.smartUnderline, divider: s.smartDivider };
		let r = found ? recognize(pts, found.words, em, kinds) : null;
		// 26 Dec: a line drawn just under a block's last words is nearer to the next block (or in the
		// room between the two): the blocks round it are asked too, and the nearest words win.
		if (!r || r.kind === "underline") {
			const o = this.pos[sheet] ?? { x: 0, y: 0 };
			const ys = pts.map((p) => p.y - o.y);
			const xs = pts.map((p) => p.x - o.x);
			const [y0, y1, x0, x1] = [Math.min(...ys), Math.max(...ys), Math.min(...xs), Math.max(...xs)];
			for (const [i, p] of this.flow.placed.entries()) {
				if (i === at || !p || p.sheet !== sheet || y1 < p.y || y0 > p.y + p.h + em * 1.5 || x1 < p.x || x0 > p.x + p.w) continue;
				const words = this.wordsOf(i);
				const q = words ? recognize(pts, words.words, em, { box: false, underline: s.smartUnderline, divider: false }) : null;
				if (!q || !words || (r && (r.d ?? 0) <= (q.d ?? 0))) continue;
				r = q;
				found = words;
				index = i;
			}
		}
		if (!found) return false;
		// Session 9: a stroke up and down inside a box (or a half box, a circle) splits its words between syllables.
		if (s.smartDivider && this.cutMark(pts, index)) return true;
		if (!r) return false;
		const text = found.ti.text;
		let q = text.slice(r.from, r.to);
		let edge: "start" | "end" | undefined;
		let start = r.from;
		if (r.kind === "divider") {
			// Tied to the word before the place (or the one after, at the start of a line).
			const before = found.words.filter((w) => w.end <= r.from).pop();
			const after = found.words.find((w) => w.start >= r.from);
			const w = before && before.end === r.from ? before : after;
			if (!w) return false;
			q = text.slice(w.start, w.end);
			start = w.start;
			edge = w === before ? "end" : "start";
		}
		if (!q.trim()) return false;
		const mark: WordMark = {
			id: `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
			kind: r.kind,
			a: blockAnchor(this.blocks, index),
			q,
			n: occurrenceAt(text, q, start),
			...(edge ? { edge } : {}),
			color: s.penColor,
			// As thick as the stroke drawn (23 Dec), in the marks' unit (sixteenths of the text size).
			size: Math.round(Math.min(8, Math.max(0.5, ((s.penSize / this.cam.z) * 16) / this.em())) * 2) / 2,
			...(r.kind === "underline" ? { style: s.underlineStyle } : {}),
			...this.markLook(r.kind, s.penColor),
		};
		const before = [...(this.inkFile.marks ?? [])];
		this.inkFile.marks = [...before, mark];
		this.pushStep({ kind: "ink", before: [...this.inkFile.strokes], after: [...this.inkFile.strokes], mb: before, ma: [...this.inkFile.marks] });
		this.measureMarks();
		this.saveInkSoon();
		this.draw();
		return true;
	}

	// ---------- session 9: the word marker ----------

	/** A new mark's border style and background, from the settings. */
	private markLook(kind: WordMark["kind"], color: string): Partial<WordMark> {
		const s = this.settings;
		const out: Partial<WordMark> = {};
		if (kind === "box" || kind === "halfbox") out.style = s.boxStyle;
		if ((kind === "box" || kind === "halfbox" || kind === "ellipse") && s.markFill !== "none") out.fill = s.markFill === "yellow" ? MARK_YELLOW : color;
		return out;
	}

	/** Adds marks (one per block), as one step. */
	private addMarks(marks: WordMark[]): void {
		if (!marks.length) return;
		const before = [...(this.inkFile.marks ?? [])];
		this.inkFile.marks = [...before, ...marks];
		this.pushStep({ kind: "ink", before: [...this.inkFile.strokes], after: [...this.inkFile.strokes], mb: before, ma: [...this.inkFile.marks] });
		this.measureMarks();
		this.saveInkSoon();
		this.draw();
	}

	/** Changes marks (their color, background, shape…), as one step. */
	private changeMarks(marks: WordMark[], patch: (m: WordMark) => WordMark | null): void {
		const before = [...(this.inkFile.marks ?? [])];
		const next: WordMark[] = [];
		const picked: WordMark[] = [];
		for (const m of before) {
			if (!marks.includes(m)) {
				next.push(m);
				continue;
			}
			const n = patch(m);
			if (n) {
				next.push(n);
				picked.push(n);
			}
		}
		this.inkFile.marks = next;
		if (this.pickedMarks.length) this.pickedMarks = picked;
		this.pushStep({ kind: "ink", before: [...this.inkFile.strokes], after: [...this.inkFile.strokes], mb: before, ma: [...next] });
		this.measureMarks();
		this.saveInkSoon();
		this.draw();
	}

	/** The marks under a sheet point (with which of a mark's pieces it is on). */
	private marksAt(wx: number, wy: number): { m: WordMark; seg: number }[] {
		const em = this.em();
		const pad = em * 0.3;
		const out: { m: WordMark; seg: number }[] = [];
		for (const [m, rects] of this.markGeo) {
			if (!rects.some((r) => wx >= r.x - pad && wx <= r.x + r.w + pad && wy >= r.y - pad && wy <= r.y + r.h + pad)) continue;
			const segs = this.markCuts.get(m)?.segs ?? [];
			const seg = segs.findIndex((rs) => rs.some((r) => wx >= r.x - 1 && wx <= r.x + r.w + 1 && wy >= r.y - pad && wy <= r.y + r.h + pad));
			out.push({ m, seg });
		}
		return out;
	}

	/**
	 * The marker drawn across words: they get the chosen mark (underline, box, half box, circle,
	 * highlight), from the word where it started to the word where it ended, like a text tool's
	 * selection (over several lines: one mark per line). A tap on a mark opens its menu; a tap on a
	 * word marks that word.
	 */
	private markRange(pts: InkPoint[], sheet: number): void {
		const s = this.settings;
		const first = pts[0]!;
		const last = pts[pts.length - 1]!;
		const em = this.em();
		const moved = pts.some((p) => Math.hypot(p.x - first.x, p.y - first.y) > em * 0.4);
		if (!moved) {
			const hit = this.marksAt(first.x, first.y);
			if (hit.length) {
				this.openMarkMenu(hit.map((h) => h.m), first.x, first.y, hit[0]!.seg);
				return;
			}
		}
		const at = this.pos[sheet] ?? { x: 0, y: 0 };
		const blockOf = (p: InkPoint) => {
			const i = blockAt(this.flow.placed, this.sheetAt(p.x, p.y), p.y - (this.pos[this.sheetAt(p.x, p.y)] ?? at).y);
			return i;
		};
		let i0 = blockOf(first);
		let i1 = blockOf(last);
		if (i0 < 0 && i1 < 0) return;
		if (i0 < 0) i0 = i1;
		if (i1 < 0) i1 = i0;
		let a = first;
		let b = last;
		if (i1 < i0) {
			[i0, i1] = [i1, i0];
			[a, b] = [b, a];
		}
		const near = (words: ReturnType<typeof wordBoxes>, p: InkPoint) => {
			let best = -1;
			let bestD = Infinity;
			words.forEach((w, k) => {
				const dx = Math.max(w.x - p.x, 0, p.x - (w.x + w.w));
				const dy = Math.max(w.y - p.y, 0, p.y - (w.y + w.h));
				const d = dx + dy * 3;
				if (d < bestD) {
					bestD = d;
					best = k;
				}
			});
			nearD = bestD;
			return best;
		};
		let nearD = 0;
		const kind = s.markKind;
		const color = kind === "highlight" ? s.hlColor : s.penColor;
		const marks: WordMark[] = [];
		for (let i = i0; i <= i1; i++) {
			const found = this.views[i] || this.convOf.has(i) ? this.wordsOf(i) : null;
			if (!found?.words.length) continue;
			const words = found.words;
			let from = i === i0 ? near(words, a) : 0;
			const dA = i === i0 ? nearD : 0;
			let to = i === i1 ? near(words, b) : words.length - 1;
			const dB = i === i1 ? nearD : 0;
			// Far from any words (a tap on the margin): nothing is marked.
			if (Math.min(dA, dB) > em * (moved ? 1.5 : 0.6)) continue;
			if (from > to) [from, to] = [to, from];
			const text = found.ti.text;
			const start = words[from]!.start;
			const end = words[to]!.end;
			const q = text.slice(start, end);
			if (!q.trim()) continue;
			marks.push({
				id: `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}${i}`,
				kind,
				a: blockAnchor(this.blocks, i),
				q,
				n: occurrenceAt(text, q, start),
				color,
				size: s.markWidth,
				...(kind === "underline" ? { style: s.underlineStyle } : {}),
				...this.markLook(kind, color),
			});
		}
		this.addMarks(marks);
	}

	/** A stroke up and down inside a box: a line between two syllables of its words (false: not inside one). */
	private cutMark(pts: InkPoint[], index: number): boolean {
		let minX = Infinity;
		let maxX = -Infinity;
		let minY = Infinity;
		let maxY = -Infinity;
		for (const p of pts) {
			minX = Math.min(minX, p.x);
			maxX = Math.max(maxX, p.x);
			minY = Math.min(minY, p.y);
			maxY = Math.max(maxY, p.y);
		}
		const em = this.em();
		const h = maxY - minY;
		if (h < em * 0.6 || maxX - minX > h * 0.7) return false;
		const mx = (minX + maxX) / 2;
		const my = (minY + maxY) / 2;
		const m = this.marksAt(mx, my).find((x) => x.m.kind === "box" || x.m.kind === "halfbox" || x.m.kind === "ellipse")?.m;
		if (!m || resolveAnchor(this.blocks, m.a, (k) => !!this.views[k]) !== index) return false;
		const el = this.textElOf(index);
		const map = el ? this.frameMap(index) : null;
		if (!el || !map) return false;
		const ti = textIndex(el);
		const at = findQuote(ti.text, m.q, m.n);
		if (at < 0) return false;
		// The nearest place between two characters of the mark's words, on the stroke's line.
		let best = -1;
		let bestD = Infinity;
		for (let c = 1; c < m.q.length; c++) {
			const r = rangeRects(ti, at + c - 1, at + c)[0];
			if (!r) continue;
			const q = map(r.right, r.top);
			const hh = r.height / map.scale;
			if (my < q.y - em * 0.4 || my > q.y + hh + em * 0.4) continue;
			const d = Math.abs(q.x - mx);
			if (d < bestD) {
				bestD = d;
				best = c;
			}
		}
		if (best < 0 || bestD > em * 0.6) return false;
		if (m.cuts?.includes(best)) return true;
		this.changeMarks([m], (x) => {
			const cuts = [...(x.cuts ?? []), best].sort((p, q) => p - q);
			// The pieces keep their own backgrounds: the one split gives its color to both halves.
			const k = cuts.indexOf(best);
			const segs = x.segs ? [...x.segs.slice(0, k + 1), x.segs[k] ?? null, ...x.segs.slice(k + 1)] : undefined;
			return { ...x, cuts, ...(segs ? { segs } : {}) };
		});
		return true;
	}

	/**
	 * The menu of marks (one tapped, or several picked with the lasso): the line's color and the
	 * background apart, the shape and its border, thicker or thinner, the color of the piece tapped
	 * (between syllable lines), and Remove.
	 */
	private openMarkMenu(marks: WordMark[], wx: number, wy: number, seg = -1): void {
		if (!marks.length) return;
		const { t } = this.host;
		this.el.querySelector(".opc-smd-mark-menu")?.remove();
		const pop = this.el.createDiv({ cls: "opc-smd-pop is-list opc-smd-mark-menu" });
		const vx = (wx - this.cam.x) * this.cam.z;
		const vy = (wy - this.cam.y) * this.cam.z;
		pop.style.left = `${Math.max(8, Math.min(vx, this.el.clientWidth - 260))}px`;
		pop.style.top = `${Math.max(8, Math.min(vy + 18, this.el.clientHeight - 320))}px`;
		pop.style.maxHeight = `${Math.max(200, this.el.clientHeight - 40)}px`;
		const close = () => {
			pop.remove();
			this.el.ownerDocument.removeEventListener("pointerdown", away, true);
			if (this.pickedMarks.length) {
				this.pickedMarks = [];
				this.draw();
			}
		};
		const away = (e: PointerEvent) => {
			if (!pop.contains(e.target as Node)) close();
		};
		window.setTimeout(() => this.el.ownerDocument.addEventListener("pointerdown", away, true), 0);
		let list = marks;
		const change = (patch: (m: WordMark) => WordMark | null) => {
			const keep = this.pickedMarks.length > 0;
			this.changeMarks(list, patch);
			const ids = new Set(list.map((m) => m.id));
			list = (this.inkFile.marks ?? []).filter((m) => ids.has(m.id));
			if (keep) this.pickedMarks = list;
			this.draw();
		};
		const dots = (title: string, cls: string, colors: (string | null)[], on: (string | null) | undefined, run: (c: string | null) => void) => {
			this.popTitle(pop, title);
			const row = pop.createDiv({ cls: `opc-smd-pop-row opc-smd-mark-${cls}` });
			for (const c of colors) {
				const dot = row.createEl("button", { cls: `opc-smd-dot${c ? "" : " is-none"}`, attr: { "aria-label": c ?? t("superMd.markFill.none") } });
				if (c) dot.style.setProperty("--opc-smd-swatch", c);
				dot.dataset.color = c ?? "";
				if ((on ?? null) === c) dot.addClass("is-active");
				navControl(dot, () => {
					run(c);
					row.querySelectorAll(".opc-smd-dot").forEach((d) => d.toggleClass("is-active", d === dot));
				});
			}
		};
		const LINE = ["#1e1e1e", "#e03131", "#f08c00", "#2f9e44", "#1971c2", "#7048e8", "#868e96"];
		const FILL = [null, MARK_YELLOW, "#69db7c", "#74c0fc", "#f783ac", "#ffa94d", "#b197fc"];
		dots(t("superMd.mark.line"), "line", LINE, list[0]!.color, (c) => c && change((m) => ({ ...m, color: c })));
		const boxy = list.some((m) => m.kind === "box" || m.kind === "halfbox" || m.kind === "ellipse");
		if (boxy) dots(t("superMd.mark.fill"), "fill", FILL, list[0]!.fill ?? null, (c) => change((m) => (m.kind === "box" || m.kind === "halfbox" || m.kind === "ellipse" ? (c ? { ...m, fill: c } : (({ fill: _f, ...rest }) => rest)(m)) : m)));
		const one = list.length === 1 ? list[0]! : null;
		if (one?.cuts?.length && seg >= 0)
			dots(t("superMd.mark.piece"), "piece", FILL, one.segs?.[seg] ?? null, (c) =>
				change((m) => {
					const segs = Array.from({ length: (m.cuts?.length ?? 0) + 1 }, (_, i) => m.segs?.[i] ?? null);
					segs[seg] = c;
					return { ...m, segs };
				}),
			);
		this.popTitle(pop, t("superMd.mark.shape"), t("superMd.info.markShape"));
		for (const k of MARKER_KINDS)
			this.choice(pop, t(`superMd.marker.${k}`), `opc-smd-mark-kind-${k}`, list.every((m) => m.kind === k), () =>
				change((m) => {
					const look = this.markLook(k, m.color);
					const { style: _s, ...rest } = m;
					return { ...rest, kind: k, ...(k === "underline" ? { style: this.settings.underlineStyle } : look.style ? { style: m.kind === "box" || m.kind === "halfbox" ? (m.style ?? look.style) : look.style } : {}), ...(k === "box" || k === "halfbox" || k === "ellipse" ? (m.fill || look.fill ? { fill: m.fill ?? look.fill } : {}) : {}) } as WordMark;
				}),
			);
		if (list.some((m) => m.kind === "box" || m.kind === "halfbox")) {
			this.popTitle(pop, t("superMd.boxStyle.name"), t("superMd.info.boxStyle"));
			for (const b of BOX_STYLES) this.choice(pop, t(`superMd.boxStyle.${b}`), `opc-smd-mark-style-${b}`, list.every((m) => (m.style ?? "round") === b), () => change((m) => (m.kind === "box" || m.kind === "halfbox" ? { ...m, style: b } : m)));
		}
		const size = pop.createDiv({ cls: "opc-smd-pop-row opc-smd-mark-size" });
		size.createSpan({ cls: "opc-smd-opt-label", text: t("superMd.mark.size") });
		for (const [icon, d] of [["minus", -0.5], ["plus", 0.5]] as const) this.button(size, icon, `${t("superMd.mark.size")} ${d > 0 ? "+" : "−"}`, () => change((m) => ({ ...m, size: Math.min(8, Math.max(0.5, m.size + d)) }))).addClass(d > 0 ? "is-plus" : "is-minus");
		if (list.some((m) => m.cuts?.length)) this.choice(pop, t("superMd.mark.noCuts"), "opc-smd-mark-nocuts", false, () => change((m) => (({ cuts: _c, segs: _g, ...rest }) => rest)(m) as WordMark));
		this.choice(pop, t("superMd.mark.remove"), "opc-smd-mark-remove", false, () => {
			change(() => null);
			close();
		});
	}

	/** The word nearest a stroke's middle (its text, which of the same, and its corner, sheet px). */
	private nearestWord(index: number, pts: InkPoint[]): { q: string; n: number; x: number; y: number; h: number } | null {
		if (!this.settings.reanchor) return null;
		const found = this.wordsOf(index);
		if (!found?.words.length) return null;
		const mx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
		const my = pts.reduce((a, p) => a + p.y, 0) / pts.length;
		let best = found.words[0]!;
		let bestD = Infinity;
		for (const w of found.words) {
			const d = Math.hypot(w.x + w.w / 2 - mx, w.y + w.h / 2 - my);
			if (d < bestD) {
				bestD = d;
				best = w;
			}
		}
		const q = found.ti.text.slice(best.start, best.end);
		return { q, n: occurrenceAt(found.ti.text, q, best.start), x: best.x, y: best.y, h: best.h };
	}

	/** The word marks, drawn from where their words are now. */
	private drawMarks(g: CanvasRenderingContext2D, gu: CanvasRenderingContext2D, dpr: number, vw: number, vh: number, dark: boolean): void {
		if (!this.markGeo.size) return;
		const { x, y, z } = this.cam;
		const em = this.em();
		g.setTransform(dpr * z, 0, 0, dpr * z, -dpr * x * z, -dpr * y * z);
		gu.setTransform(dpr * z, 0, 0, dpr * z, -dpr * x * z, -dpr * y * z);
		const scaleOf = (rects: { h: number }[]) => Math.max(0.5, Math.min(4, (rects[0]?.h ?? em * 1.2) / (em * 1.2)));
		const underLines: { x: number; y: number; w: number; h: number; lw: number }[] = [];
		for (const [m, rects] of this.markGeo) if (m.kind === "underline") for (const r of rects) underLines.push({ ...r, lw: ((m.size * em) / 16) * scaleOf(rects) });
		for (const [m, rects] of this.markGeo) {
			// Session 9: the line and the room round the words follow the words' own text size (a heading's are bigger).
			const k = scaleOf(rects);
			const lw = ((m.size * em) / 16) * k;
			const pad = em * 0.14 * k;
			const shown = rects.some((r) => (r.x + r.w - x) * z > -20 && (r.x - x) * z < vw + 20 && (r.y + r.h - y) * z > -20 && (r.y - y) * z < vh + 20);
			if (!shown) continue;
			const color = inkColor(m.color, dark);
			g.strokeStyle = color;
			g.fillStyle = color;
			g.lineWidth = lw;
			g.lineCap = "round";
			g.lineJoin = "round";
			g.globalAlpha = 1;
			g.setLineDash([]);
			if (m.kind === "highlight") {
				gu.globalAlpha = 0.45;
				gu.fillStyle = color;
				for (const r of rects) gu.fillRect(r.x - pad * 0.3, r.y + r.h * 0.08, r.w + pad * 0.6, r.h * 0.86);
				gu.globalAlpha = 1;
				continue;
			}
			// A box over underlined words stops at the underline (23 Dec: its sides went on below it).
			// 26 Dec: nothing drawn round or between the words shows below their underline (a thicker line ends a little higher).
			const floor = (r: { x: number; y: number; w: number; h: number }, bottom: number) => {
				const line = underLines.find((u) => u.x <= r.x + r.w && u.x + u.w >= r.x && Math.abs(u.y + u.h - (r.y + r.h)) < r.h * 0.35);
				return line ? Math.min(bottom, line.y + line.h * 0.96 - Math.max(0, (g.lineWidth - line.lw) / 2)) : bottom;
			};
			const box = (r: { x: number; y: number; w: number; h: number }) => {
				const b = { x: r.x - pad, y: r.y - pad * 0.4, w: r.w + pad * 2, h: r.h + pad * 0.8 };
				if (m.kind !== "box" && m.kind !== "halfbox") return b;
				b.h = floor(r, b.y + b.h) - b.y;
				return b;
			};
			const style = m.kind === "box" || m.kind === "halfbox" ? (m.style ?? "round") : "";
			const radius = style === "sharp" || style === "double" ? 0 : em * 0.18 * k;
			// The background (the whole mark, then each piece's own).
			const cut = this.markCuts.get(m);
			if (m.fill || cut?.segs.some((_, i) => m.segs?.[i])) {
				gu.globalAlpha = 0.45;
				const paint = (r: { x: number; y: number; w: number; h: number }, c: string) => {
					gu.fillStyle = inkColor(c, dark);
					const b = box(r);
					gu.beginPath();
					if (m.kind === "ellipse") gu.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2 + pad * 1.2, b.h / 2 + pad, 0, 0, Math.PI * 2);
					else roundRect(gu, b.x, b.y, b.w, b.h, radius);
					gu.fill();
				};
				if (m.fill) for (const r of rects) paint(r, m.fill);
				cut?.segs.forEach((seg, i) => {
					const c = m.segs?.[i];
					if (c) for (const r of seg) paint(i === 0 ? { ...r } : { x: r.x + pad, y: r.y, w: r.w - pad, h: r.h }, c);
				});
				gu.globalAlpha = 1;
			}
			if (style === "dashed") g.setLineDash([lw * 3, lw * 2.2]);
			if (style === "thick") g.lineWidth = lw * 2.2;
			g.beginPath();
			if (m.kind === "box") {
				for (const r of rects) {
					const b = box(r);
					roundRect(g, b.x, b.y, b.w, b.h, radius);
					if (style === "double") roundRect(g, b.x - lw * 2, b.y - lw * 2, b.w + lw * 4, b.h + lw * 4, 0);
				}
			} else if (m.kind === "halfbox") {
				// Open at the bottom (under an underline it closes into a box).
				for (const r of rects) {
					const b = box(r);
					g.moveTo(b.x, b.y + b.h);
					g.lineTo(b.x, b.y + radius);
					if (radius) g.quadraticCurveTo(b.x, b.y, b.x + radius, b.y);
					g.lineTo(b.x + b.w - radius, b.y);
					if (radius) g.quadraticCurveTo(b.x + b.w, b.y, b.x + b.w, b.y + radius);
					g.lineTo(b.x + b.w, b.y + b.h);
					if (style === "double") {
						g.moveTo(b.x - lw * 2, b.y + b.h);
						g.lineTo(b.x - lw * 2, b.y - lw * 2);
						g.lineTo(b.x + b.w + lw * 2, b.y - lw * 2);
						g.lineTo(b.x + b.w + lw * 2, b.y + b.h);
					}
				}
			} else if (m.kind === "ellipse") {
				const minX = Math.min(...rects.map((r) => r.x));
				const minY = Math.min(...rects.map((r) => r.y));
				const maxX = Math.max(...rects.map((r) => r.x + r.w));
				const maxY = Math.max(...rects.map((r) => r.y + r.h));
				g.ellipse((minX + maxX) / 2, (minY + maxY) / 2, (maxX - minX) / 2 + pad * 2.2, (maxY - minY) / 2 + pad * 1.4, 0, 0, Math.PI * 2);
			} else if (m.kind === "underline") {
				for (const r of rects) {
					const by = r.y + r.h - r.h * 0.04;
					if (m.style === "wavy") {
						const step = em * 0.25 * k;
						g.moveTo(r.x, by);
						for (let xx = r.x, j = 0; xx < r.x + r.w; xx += step, j++) g.quadraticCurveTo(xx + step / 2, by + (j % 2 ? -1 : 1) * em * 0.12 * k, Math.min(xx + step, r.x + r.w), by);
					} else {
						g.moveTo(r.x, by);
						g.lineTo(r.x + r.w, by);
						if (m.style === "double") {
							g.moveTo(r.x, by + lw * 2.2);
							g.lineTo(r.x + r.w, by + lw * 2.2);
						}
					}
				}
			} else if (m.kind === "divider") {
				const r = rects[0]!;
				const amp = em * 0.13 * k;
				const top = r.y - em * 0.1 * k;
				const bottom = floor(r, r.y + r.h + em * 0.1 * k);
				const steps = 6;
				const cx = r.x;
				g.moveTo(cx, top);
				for (let j = 1; j <= steps; j++) g.lineTo(cx + (j === steps ? 0 : j % 2 ? amp : -amp), top + ((bottom - top) * j) / steps);
			}
			// Syllable lines inside the mark.
			for (const l of cut?.lines ?? []) {
				g.moveTo(l.x, l.y - pad * 0.4);
				g.lineTo(l.x, floor({ ...l, w: 0 }, l.y + l.h + pad * 0.4));
			}
			g.stroke();
			g.setLineDash([]);
			// Picked with the lasso: a soft outline round it.
			if (this.pickedMarks.includes(m)) {
				g.strokeStyle = "rgba(124, 92, 255, 0.8)";
				g.lineWidth = 1.5 / z;
				g.setLineDash([4 / z, 3 / z]);
				g.beginPath();
				for (const r of rects) g.rect(r.x - pad * 2, r.y - pad * 1.5, r.w + pad * 4, r.h + pad * 3);
				g.stroke();
				g.setLineDash([]);
			}
		}
	}

	// ---------- phase 6: automatic links and portals ----------

	/** The vault's notes changed (or the settings): automatic links are found again. */
	refreshLinks(): void {
		this.linkIndex = null;
		this.linkVersion++;
		this.layout();
	}

	/** The elements a block shows its text in, in the note's order (a converted block: its box). */
	private textEls(): HTMLElement[] {
		const out: HTMLElement[] = [];
		this.blocks.forEach((_, i) => {
			const el = this.convOf.has(i) ? this.nodeOf(i) : this.views[i]?.body;
			if (el) out.push(el);
		});
		return out;
	}

	/** Words that are a note's name become links (shown only: the note's text stays as it is). */
	private linkify(): void {
		const s = this.settings;
		const key = `${this.generation}|${this.linkVersion}|${s.autoLinks}|${s.autoLinkMin}|${s.autoLinkCase}|${s.autoLinkFirst}|${[...this.convViews.values()].map((c) => c.key.length).join(",")}|${this.blocks.length}`;
		if (key === this.linkedKey) return;
		this.linkedKey = key;
		const els = this.textEls();
		if (!s.autoLinks) {
			for (const el of els) if (el.dataset.lk) unlink(el);
			return;
		}
		if (!this.linkIndex) this.linkIndex = buildIndex(this.host.noteNames(), { caseSensitive: s.autoLinkCase, minLength: s.autoLinkMin });
		const index = this.linkIndex;
		const seen = s.autoLinkFirst ? new Set<string>() : null;
		const version = `${this.linkVersion}|${s.autoLinkMin}|${s.autoLinkCase}|${s.autoLinkFirst}`;
		for (const el of els) {
			if (!seen && el.dataset.lk === version) continue;
			unlink(el);
			linkText(el, index, seen);
			el.dataset.lk = version;
		}
	}

	/** Glides to a block of this note (a portal or a link to a heading); a sign back waits at the target. */
	jumpTo(index: number): void {
		// On a page not shown now: that page first.
		if (!this.seenHere(index)) this.showRoom(this.onThisPage(index) ? this.roomAt : (this.roomOf.get(index) ?? -1));
		const part = this.convOf.get(index);
		const p = this.flow.placed[part ? part.from : index];
		if (!p) return;
		const at = this.pos[p.sheet] ?? { x: 0, y: 0 };
		const z = this.cam.z;
		this.back = { cam: { ...this.cam }, target: index, page: this.middleSheet() };
		const x = this.across() || p.x * z > this.el.clientWidth ? at.x + p.x - 24 / z : this.cam.x;
		this.animateTo({ x, y: at.y + p.y - 60 / z, z });
		this.placePortals();
	}

	/**
	 * At the end of each column an arrow to the start of the next one (the next page's first column
	 * after the last), and at the top of the next one an arrow back to where the previous one ended.
	 * Rows of three pages: the same from the end of the third page to the next row (23 Dec).
	 */
	private placeColumnArrows(): void {
		for (const el of Array.from(this.desk.querySelectorAll(".opc-smd-col-hop"))) el.remove();
		if (this.settings.colArrows === false || this.settings.continuous) return;
		const { t } = this.host;
		const hops = columnHops(this.flow, this.formats().formats, this.across() || this.three());
		const go = (sheet: number, x: number, y: number, up: boolean) => {
			const at = this.pos[sheet] ?? { x: 0, y: 0 };
			const z = this.cam.z;
			const vh = this.el.clientHeight;
			// Up: the previous column's end near the bottom of the view; down: the next one's start near the top.
			// Sideways only where the view may move sideways (or pages lie side by side).
			const side = !this.lockedX() || this.across() || this.three();
			const cam = { z, x: side ? at.x + x - 24 / z : this.cam.x, y: up ? at.y + y - (vh - 80) / z : at.y + y - 60 / z };
			if (this.settings.colAnim !== false) this.animateTo(cam);
			else {
				this.cam = cam;
				this.place();
			}
		};
		for (const h of hops) {
			const down = this.sheetEls[h.from.sheet];
			const back = this.sheetEls[h.to.sheet];
			if (!down || !back) continue;
			const next = down.createEl("button", { cls: "opc-smd-col-hop is-next clickable-icon", attr: { "aria-label": t("superMd.colArrows.next") } });
			setIcon(next, "arrow-down-right");
			next.style.left = `${h.from.x + h.from.w / 2}px`;
			next.style.top = `${h.from.y + 4}px`;
			navControl(next, () => go(h.to.sheet, h.to.x, h.to.y, false));
			const prev = back.createEl("button", { cls: "opc-smd-col-hop is-prev clickable-icon", attr: { "aria-label": t("superMd.colArrows.prev") } });
			setIcon(prev, "arrow-up-left");
			prev.style.left = `${h.to.x + h.to.w / 2}px`;
			prev.style.top = `${Math.max(2, h.to.y - 26)}px`;
			navControl(prev, () => go(h.from.sheet, h.from.x, h.from.y, true));
		}
	}

	/** The way back from the last portal taken. */
	goBack(): void {
		const b = this.back;
		if (!b) return;
		this.back = null;
		this.animateTo(b.cam);
		this.placePortals();
	}

	/** Round signs on the sheet's edge beside each block that links elsewhere: to a page of this note (its number) or to another note. */
	private placePortals(): void {
		for (const el of this.portalEls) el.remove();
		this.portalEls = [];
		const s = this.settings;
		const { t } = this.host;
		const em = this.em();
		const size = em * 1.7;
		const sign = (sheet: number, y: number, k: number, cls: string, text: string, label: string, run: () => void, side = s.portalSide) => {
			const host = this.sheetEls[sheet];
			const sh = this.flow.sheets[sheet];
			if (!host || !sh) return;
			const el = host.createDiv({ cls: `opc-smd-portal ${cls}`, text, attr: { "aria-label": label } });
			el.style.width = `${size}px`;
			el.style.height = `${size}px`;
			el.style.left = `${side === "right" ? sh.width - size / 2 : -size / 2}px`;
			el.style.top = `${y + k * (size + em * 0.3)}px`;
			navControl(el, run);
			this.portalEls.push(el);
		};
		if (s.portals) {
			const done = new Set<number>();
			this.blocks.forEach((b, i) => {
				const part = this.convOf.get(i);
				const p = this.flow.placed[part ? part.from : i];
				if (!p || b.kind === "code" || b.kind === "math") return;
				const targets = new Map<string, { path: string; sub: string }>();
				for (const l of writtenLinks(b.text)) targets.set(`${l.path}#${l.sub}`, l);
				if (s.portalAuto) {
					const el = part ? this.nodeOf(i) : this.views[i]?.body;
					el?.querySelectorAll<HTMLElement>(".opc-smd-autolink").forEach((a) => targets.set(`${a.dataset.href}#`, { path: a.dataset.href ?? "", sub: "" }));
				}
				let k = part ? [...done].filter((d) => this.convOf.get(d) === part).length : 0;
				for (const l of targets.values()) {
					if (k >= 4) break;
					if (this.host.isSelf(l.path)) {
						const to = targetBlock(this.blocks, l.sub);
						const tp = to >= 0 ? this.flow.placed[this.convOf.get(to)?.from ?? to] : null;
						if (!tp || tp.sheet === p.sheet) continue;
						sign(p.sheet, p.y, k++, "is-page", String(tp.sheet + 1), t("superMd.portal.page", { n: String(tp.sheet + 1) }), () => this.jumpTo(to));
					} else if (l.path) {
						const name = l.path.split("/").pop() ?? l.path;
						sign(p.sheet, p.y, k++, "is-note", "↗", t("superMd.portal.note", { name: l.sub ? `${name} › ${l.sub}` : name }), () => this.host.openLink(l.sub ? `${l.path}#${l.sub}` : l.path, false));
					}
				}
				done.add(i);
			});
		}
		// The way back, beside the block the last portal led to.
		const b = this.back;
		if (b) {
			const p = this.flow.placed[this.convOf.get(b.target)?.from ?? b.target];
			if (p) sign(p.sheet, p.y, 0, "is-back", `↩${b.page + 1}`, t("superMd.portal.back", { n: String(b.page + 1) }), () => this.goBack(), s.portalSide === "right" ? "left" : "right");
		}
	}

	// ---------- phase 5: converted parts ----------

	/** The preset "Flowing text": the note's own paragraphs, wherever nothing was converted by hand (never kept with the note). */
	private addFlowing(): void {
		if (this.settings.preset !== "flow") return;
		const taken = new Set<number>();
		for (const r of this.ranges) for (let i = r.mother ?? r.from; i < r.to; i++) taken.add(i);
		for (const r of this.rooms) taken.add(r.mother);
		const flowing = flowParts(this.blocks, (i) => taken.has(i) || !this.views[i]).map(({ from, to, lead }): ConvRange => {
			const a = blockAnchor(this.blocks, from) as { b: string; n: number; line: number };
			return { conv: { id: `flow-${a.b}-${a.n}`, a, z: blockAnchor(this.blocks, to - 1), kind: "para", opts: { lead: lead ? "bold" : "line" } }, from, to };
		});
		this.ranges = [...this.ranges, ...flowing].sort((x, y) => x.from - y.from);
	}

	/** Draws the converted parts (again where their blocks or their look changed). */
	private async buildConvs(): Promise<void> {
		const s = this.settings;
		this.ranges = convRanges(this.blocks, this.inkFile.convs ?? [], (k) => !!this.views[k]);
		this.findRooms();
		this.addFlowing();
		this.convOf.clear();
		const isLook = (r: ConvRange) => LOOK_KINDS.includes(r.conv.kind as LookKind);
		for (const r of this.ranges) if (!isLook(r)) for (let i = r.from; i < r.to; i++) this.convOf.set(i, r);
		const keep = new Set(this.ranges.filter((r) => !isLook(r)).map((r) => r.conv.id));
		for (const [id, cv] of this.convViews)
			if (!keep.has(id)) {
				cv.destroy();
				this.convViews.delete(id);
			}
		const em = this.em();
		const colors = s.colors.length ? s.colors : [...LEVEL_COLORS];
		const avail = columnWidth(this.formats().formats[0]!);
		const waits: Promise<void>[] = [];
		for (const r of this.ranges) {
			if (isLook(r)) continue;
			const st = styleOf(r.conv, s.convStyles, this.inkFile.layout?.conv);
			const open = r.conv.kind === "zgrid" ? (this.zgOpen.get(r.conv.id) ?? new Set<number>()) : new Set<number>();
			const key = JSON.stringify([r.conv.kind, st, em, colors, avail, [...open].sort((a, b) => a - b), r.conv.cells ?? null, r.mother !== undefined ? this.blocks[r.mother]?.text : null, this.blocks.slice(r.from, r.to).map((b) => b.text)]);
			let cv = this.convViews.get(r.conv.id);
			if (cv) cv.conv = r.conv;
			cv?.el.toggleClass("is-own", r.conv.id.startsWith("flow-"));
			if (cv && cv.key === key) continue;
			if (!cv) {
				cv = new ConvView(r.conv, this.measure);
				setIcon(cv.icon, "network");
				cv.icon.setAttr("aria-label", this.host.t("superMd.conv.menu"));
				const id = r.conv.id;
				const icon = cv.icon;
				navControl(icon, () => {
					const now = this.ranges.find((x) => x.conv.id === id);
					if (now) this.openPartMenu(now, icon);
				});
				this.convViews.set(r.conv.id, cv);
			}
			// Measured where nothing hides it (a sheet out of sight is not laid out).
			if (cv.el.parentElement !== this.measure) this.measure.appendChild(cv.el);
			const made = cv;
			waits.push(cv.build(this.host, this.blocks, r.from, r.to, st, em, colors, key, avail, r.mother, open).then(() => void made.el.toggleClass("is-own", r.conv.id.startsWith("flow-"))));
		}
		await Promise.all(waits);
		// What the parts cut out is shown after them as blocks of their own again.
		this.restOf.clear();
		for (const r of this.ranges) {
			// Session 7: lines only shown otherwise (as headings, or in a section of their own).
			if (isLook(r)) {
				const mode: RestMode = r.conv.kind === "headings" ? "headings" : "section";
				// Session 8: headings that start again from the first level (the note's look, or this part's).
				const top0 = styleOf(r.conv, s.convStyles, this.inkFile.layout?.conv).heads === "top";
				const top = r.mother ?? r.from;
				let h = 1;
				for (let k = top; k >= 0; k--)
					if (this.blocks[k]?.kind === "heading") {
						h = this.blocks[k]!.level ?? 1;
						break;
					}
				const mb = r.mother !== undefined ? this.blocks[r.mother] : undefined;
				const fb = this.blocks[r.from];
				const base = mb ? (mb.kind === "item" ? (mb.depth ?? 0) : -1) : fb?.kind === "item" ? (fb.depth ?? 0) - 1 : -1;
				for (let i = r.from; i < r.to; i++) {
					const b = this.blocks[i]!;
					const rel = b.kind === "item" ? Math.max(1, (b.depth ?? 0) - base) : 1;
					this.restOf.set(i, { cut: r.mother ?? -1, id: r.conv.id, mode, rel, h: mode === "headings" ? (top0 ? 0 : h - 1) : h });
				}
				continue;
			}
			const cv = this.convViews.get(r.conv.id);
			if (!cv) continue;
			const st = styleOf(r.conv, s.convStyles, this.inkFile.layout?.conv);
			let h = 1;
			for (let k = r.from; k >= 0; k--)
				if (this.blocks[k]?.kind === "heading") {
					h = this.blocks[k]!.level ?? 1;
					break;
				}
			for (const [i, cut] of cv.rest) {
				this.convOf.delete(i);
				const cb = this.blocks[cut]!;
				const b = this.blocks[i]!;
				const base = cb.kind === "item" ? (cb.depth ?? 0) : -1;
				const rel = b.kind === "item" ? Math.max(1, (b.depth ?? 0) - base) : 1;
				this.restOf.set(i, { cut, id: r.conv.id, mode: st.rest, rel, h: st.rest === "headings" && st.heads === "top" ? 0 : h });
			}
		}
		for (const i of this.selected) this.nodeOf(i)?.addClass("is-selected");
	}

	/**
	 * Session 6: the blocks cut from a part, each first one under its box with the box's text again
	 * as its head (a tap there is a tap on the box), the last one with a way back to the box; the
	 * look each mode gives (symbol, color, heading size).
	 */
	private decorateRest(): void {
		for (const v of this.views) {
			if (!v) continue;
			v.el.querySelectorAll(":scope > .opc-smd-rest-head, :scope > .opc-smd-rest-back, .opc-smd-look-link, .opc-smd-page-back").forEach((x) => x.remove());
			v.el.removeClass("is-rest", ...REST_MODES.map((m) => `is-rest-${m}`));
			v.el.removeAttribute("data-rest-h");
			v.el.style.removeProperty("--opc-smd-sym");
			v.el.style.removeProperty("--opc-smd-rest-color");
			if (v.gutter) v.gutter.style.top = "";
		}
		const syms = ["◆", "■", "▲", "●", "◇", "□"];
		const firsts = new Map<number, number>();
		const lasts = new Map<number, number>();
		for (const [i, r] of this.restOf) {
			if (!firsts.has(r.cut) || i < firsts.get(r.cut)!) firsts.set(r.cut, i);
			if (!lasts.has(r.cut) || i > lasts.get(r.cut)!) lasts.set(r.cut, i);
			const v = this.views[i];
			if (!v) continue;
			v.el.addClass("is-rest", `is-rest-${r.mode}`);
			if (r.mode === "headings") v.el.dataset.restH = String(Math.min(6, r.h + 1 + r.rel));
			if (r.mode === "symbol") v.el.style.setProperty("--opc-smd-sym", `"${syms[(r.rel - 1) % syms.length]}"`);
			const box = this.convViews.get(r.id)?.nodes.get(r.cut);
			const color = box?.style.getPropertyValue("--opc-smd-color");
			if (color) v.el.style.setProperty("--opc-smd-rest-color", color);
		}
		const { t } = this.host;
		const s = this.settings;
		for (const [cut, i] of firsts) {
			const v = this.views[i];
			const r = this.restOf.get(i)!;
			const box = this.convViews.get(r.id)?.nodes.get(cut);
			if (!v || !box) continue;
			const head = createDiv({ cls: `opc-smd-rest-head is-rest-${r.mode}` });
			head.dataset.index = String(cut);
			if (r.mode === "headings") head.dataset.restH = String(Math.min(6, r.h + 1));
			const copy = box.cloneNode(true) as HTMLElement;
			copy.querySelectorAll(".opc-smd-conv-link").forEach((x) => x.remove());
			for (const c of [...copy.childNodes]) head.appendChild(c);
			const color = box.style.getPropertyValue("--opc-smd-color");
			if (color) head.style.setProperty("--opc-smd-rest-color", color);
			// Indented as its branch (outline-like modes: from the left edge; own indent: where its line is).
			if (r.mode !== "headings" && this.blocks[i]!.kind === "item") head.style.marginLeft = `${-ITEM_INDENT * this.em()}px`;
			v.el.prepend(head);
			// The line's marker stays beside its own text, below the head.
			if (v.gutter) v.gutter.style.top = `${head.offsetHeight}px`;
		}
		// A hidden page: a sign after its line opens it; on the page itself, the way back stands there.
		for (const r of this.rooms) {
			const mv = this.views[r.mother];
			if (!mv) continue;
			const at = mv.body.lastElementChild && !/^(UL|OL|TABLE|PRE)$/.test(mv.body.lastElementChild.tagName) ? (mv.body.lastElementChild as HTMLElement) : mv.body;
			const st = styleOf(r.conv, s.convStyles, this.inkFile.layout?.conv);
			const here = r.mother === this.roomAt;
			const mark = at.createSpan({ cls: here ? "opc-smd-page-back" : "opc-smd-conv-link opc-smd-look-link", text: ` ${here ? st.backMark || `↩ ${t("superMd.rest.backLine")}` : st.linkMark}` });
			mark.dataset.index = String(r.mother);
		}
		for (const [cut, i] of lasts) {
			const v = this.views[i];
			const r = this.restOf.get(i);
			if (!v || !r || cut < 0) continue;
			// Lines only shown as headings stay where they are: no way back needed.
			const box = this.convViews.has(r.id);
			if (!box && r.mode !== "section") continue;
			const back = v.el.createDiv({ cls: "opc-smd-rest-back", text: `↩ ${t(box ? "superMd.rest.back" : "superMd.rest.backLine")}` });
			back.dataset.index = String(cut);
		}
	}

	// ---------- session 8: annotations ----------

	/**
	 * A new annotation: on the words last chosen in the editor (in the last half minute), else at
	 * the end of the selected line. Its page opens at once.
	 */
	annotate(): void {
		const { t } = this.host;
		const sel = this.editSel && Date.now() - this.editSel.at < 30000 && this.blocks[this.editSel.index] ? this.editSel : null;
		let index = -1;
		let q = "";
		let n = 0;
		if (sel) {
			index = sel.index;
			const before = shownText(sel.text.slice(0, sel.start));
			q = shownText(sel.text.slice(sel.start, sel.end));
			n = occurrenceAt(shownText(sel.text), q, before.length);
		} else if (this.selected.size) {
			index = Math.min(...this.selected);
			const words = shownText(this.blocks[index]!.kind === "heading" ? this.blocks[index]!.body : this.blocks[index]!.text).split(" ");
			q = words.slice(-4).join(" ");
			const all = shownText(this.blocks[index]!.kind === "heading" ? this.blocks[index]!.body : this.blocks[index]!.text);
			n = Math.max(0, occurrenceAt(all, q, all.length) - 1);
		}
		if (index < 0 || !q) {
			this.host.notice(t("superMd.note.pick"));
			return;
		}
		this.commitEdit();
		this.editSel = null;
		const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
		(this.inkFile.notes ??= []).push({ id, a: blockAnchor(this.blocks, index), q, n });
		this.saveInkSoon();
		this.applyNote(writeNote(this.text, id, ""), []);
		this.select([]);
		this.openNote(id);
	}

	/**
	 * The general index: the note's headings under one another, each with the page it starts on (a
	 * note without headings: its first-level lines). A tap goes there.
	 */
	openIndex(anchor: HTMLElement): void {
		const { t } = this.host;
		const { pop, close } = this.popAt(anchor, "opc-smd-toc");
		this.popTitle(pop, t("superMd.toc.button"), t("superMd.info.toc"));
		const every = this.blocks.map((b, i) => ({ b, i }));
		const heads = every.some(({ b }) => b.kind === "heading");
		// Lines with a hidden page are listed too: it is a chapter of the note.
		const opens = new Map(this.rooms.map((r) => [r.mother, r]));
		const list = every.filter(({ b, i }) => opens.has(i) || (heads ? b.kind === "heading" : b.kind === "item" && (b.depth ?? 0) === 0));
		if (!list.length) {
			pop.createDiv({ cls: "opc-smd-pop-empty", text: t("superMd.toc.empty") });
			return;
		}
		const top = Math.min(...list.map(({ b }) => (b.kind === "heading" ? (b.level ?? 1) : 9)));
		let under = -1;
		const chain: number[] = [];
		for (const { b, i } of list) {
			// A heading at its own level; a list line one step under its heading, and under the listed lines it hangs from.
			let level = 0;
			if (b.kind === "heading") {
				level = (b.level ?? 1) - top;
				under = level;
				chain.length = 0;
			} else {
				while (chain.length && subtreeEnd(this.blocks, chain[chain.length - 1]!) <= i) chain.pop();
				level = under + 1 + chain.length;
				chain.push(i);
			}
			const row = pop.createEl("button", { cls: "opc-smd-toc-row" });
			row.dataset.index = String(i);
			row.style.paddingLeft = `${0.6 + level * 1.1}em`;
			row.toggleClass("is-top", level === 0);
			const name = row.createSpan({ cls: "opc-smd-toc-name", text: shownText(b.kind === "heading" ? b.body : b.body) || "…" });
			// Each heading keeps its own color here (23 Dec), as on the page.
			const shown = this.views[i]?.body.querySelector<HTMLElement>("h1, h2, h3, h4, h5, h6") ?? (b.kind === "heading" ? null : this.views[i]?.body);
			const color = shown ? getComputedStyle(shown).color : "";
			if (color) name.style.color = color;
			const placed = this.flow.placed[i];
			const own = opens.get(i);
			if (own) row.createSpan({ cls: "opc-smd-toc-hidden", text: "↘", attr: { "aria-label": t("superMd.toPage.here") } });
			row.toggleClass("is-on-hidden", !this.onThisPage(i));
			if (placed) row.createSpan({ cls: "opc-smd-toc-page", text: String(placed.sheet + 1) });
			navControl(row, () => {
				close();
				this.jumpTo(i);
			});
		}
	}

	/** The word marker's choices: what it puts on the words, the boxes' border, the background, the thickness. */
	private openMarkerPop(anchor: HTMLElement): void {
		const { t } = this.host;
		const { pop, close } = this.popAt(anchor, "opc-smd-marker-pop");
		const s = this.settings;
		const redo = () => {
			close();
			this.renderBar();
			const b = this.bar.querySelector<HTMLElement>(".opc-smd-marker-options");
			if (b) this.openMarkerPop(b);
		};
		this.popTitle(pop, t("superMd.mark.shape"), t("superMd.info.markShape"));
		for (const k of MARKER_KINDS)
			this.choice(pop, t(`superMd.marker.${k}`), `opc-smd-marker-${k}`, s.markKind === k, () => {
				this.host.saveTool({ markKind: k });
				redo();
			});
		if (s.markKind === "box" || s.markKind === "halfbox") {
			this.popTitle(pop, t("superMd.boxStyle.name"), t("superMd.info.boxStyle"));
			for (const b of BOX_STYLES)
				this.choice(pop, t(`superMd.boxStyle.${b}`), `opc-smd-marker-style-${b}`, s.boxStyle === b, () => {
					this.host.saveTool({ boxStyle: b });
					redo();
				});
		}
		if (s.markKind === "underline") {
			this.popTitle(pop, t("superMd.underlineStyle.name"), t("superMd.info.underline"));
			for (const u of ["single", "double", "wavy"] as const)
				this.choice(pop, t(`superMd.underlineStyle.${u}`), `opc-smd-marker-ul-${u}`, s.underlineStyle === u, () => {
					this.host.saveTool({ underlineStyle: u });
					redo();
				});
		}
		if (s.markKind !== "underline" && s.markKind !== "highlight") {
			this.popTitle(pop, t("superMd.markFill.name"), t("superMd.markFill.desc"));
			for (const f of ["none", "yellow", "auto"] as const)
				this.choice(pop, t(`superMd.markFill.${f}`), `opc-smd-marker-fill-${f}`, s.markFill === f, () => {
					this.host.saveTool({ markFill: f });
					redo();
				});
		}
		const size = pop.createDiv({ cls: "opc-smd-pop-row opc-smd-marker-size" });
		size.createSpan({ cls: "opc-smd-opt-label", text: `${t("superMd.mark.size")}: ${s.markWidth}` });
		for (const [icon, d] of [["minus", -0.25], ["plus", 0.25]] as const)
			this.button(size, icon, `${t("superMd.mark.size")} ${d > 0 ? "+" : "−"}`, () => {
				this.host.saveTool({ markWidth: Math.min(8, Math.max(0.5, s.markWidth + d)) });
				redo();
			}).addClass(d > 0 ? "is-plus" : "is-minus");
		pop.createDiv({ cls: "opc-smd-pop-hint", text: t("superMd.marker.hint") });
	}

	/** The text looks (off by default): how the outline reads. */
	private openPresetPop(anchor: HTMLElement): void {
		const { t } = this.host;
		const { pop, close } = this.popAt(anchor, "opc-smd-preset");
		this.popTitle(pop, t("superMd.preset.name"), t("superMd.preset.desc"));
		const colors = this.settings.colors.length ? this.settings.colors : [...LEVEL_COLORS];
		for (const p of TEXT_PRESETS) {
			const row = this.choice(pop, "", `opc-smd-preset-${p}`, this.settings.preset === p, () => {
				close();
				this.setLook({ preset: p });
			});
			this.presetSample(row, p, colors);
			const words = row.createDiv({ cls: "opc-smd-preset-words" });
			words.createDiv({ cls: "opc-smd-preset-name", text: t(`superMd.preset.${p}`) });
			words.createDiv({ cls: "opc-smd-preset-about", text: t(`superMd.preset.${p}.desc`) });
		}
	}

	/** A small picture of a preset: six levels of an outline as it shows them. */
	private presetSample(row: HTMLElement, p: TextPreset, colors: string[]): void {
		const pic = row.createDiv({ cls: "opc-smd-preset-pic" });
		for (let d = 0; d < 6; d++) {
			const look = p === "flow" ? { role: d ? "plain" : "h3", indent: 0 } : presetLook(p, d, { section: 5, head: d < 5, under: 1 });
			const role = look?.role ?? "list";
			const line = pic.createDiv({ cls: "opc-smd-preset-line", attr: { "data-look": role } });
			line.style.marginInlineStart = `${(look ? look.indent : d) * 9}px`;
			const sign = role.startsWith("num") ? Array.from({ length: d + 1 }, () => "1").join(".") : role === "list" ? "•" : role === "note" ? "–" : "";
			if (sign) line.createSpan({ cls: "opc-smd-preset-sign", text: sign });
			if (role.startsWith("mark")) line.createSpan({ cls: "opc-smd-preset-mark" }).style.background = colors[d % colors.length]!;
			if (role.startsWith("line")) for (let k = 0; k <= d; k++) line.createSpan({ cls: "opc-smd-preset-rule" }).style.background = colors[k % colors.length]!;
			line.createSpan({ cls: "opc-smd-preset-bar" });
		}
	}

	/** The yellow sign after the words of each annotation (a tap opens it). */
	private placeNoteSigns(): void {
		for (const el of this.noteSignEls) el.remove();
		this.noteSignEls = [];
		const notes = this.inkFile.notes ?? [];
		if (!notes.length) return;
		const kept = readNotes(this.text);
		const em = this.em();
		for (const a of notes) {
			if (!kept.has(a.id)) continue;
			const i = resolveAnchor(this.blocks, a.a, (k) => !!this.views[k]);
			const el = i >= 0 ? this.textElOf(i) : null;
			const map = el && el.isConnected ? this.frameMap(i) : null;
			const part = i >= 0 ? this.convOf.get(i) : undefined;
			const p = i >= 0 ? this.flow.placed[part ? part.from : i] : undefined;
			if (!el || !map || !p) continue;
			const ti = textIndex(el);
			let at = findQuote(ti.text, a.q, a.n);
			if (at < 0) at = findQuote(ti.text, a.q, 0);
			const rects = at >= 0 ? rangeRects(ti, at, at + a.q.length) : [];
			const last = rects[rects.length - 1];
			const box = el.getBoundingClientRect();
			const q = last ? map(last.right, last.top) : map(box.right, box.top);
			const sheetAt = this.pos[p.sheet] ?? { x: 0, y: 0 };
			const host = this.sheetEls[p.sheet];
			if (!host) continue;
			const sign = host.createDiv({ cls: "opc-smd-note-sign", attr: { "aria-label": this.host.t("superMd.note.open") } });
			setIcon(sign, "message-square");
			// Small but visible, raised at the end of the words (like a note mark), so the next word stays readable.
			const size = Math.max(10, em * 0.7);
			sign.style.width = `${size}px`;
			sign.style.height = `${size}px`;
			sign.style.left = `${q.x - sheetAt.x - size * 0.15}px`;
			sign.style.top = `${q.y - sheetAt.y - size * 0.75}px`;
			sign.dataset.note = a.id;
			navControl(sign, () => this.openNote(a.id));
			this.noteSignEls.push(sign);
		}
	}

	/**
	 * An annotation's own page, over the note: its words at the top, below them a page to write on
	 * as in the note itself (pen, pictures, everything), recordings, and the way back. It opens
	 * where it was left.
	 */
	openNote(id: string): void {
		const { t } = this.host;
		const anchor = (this.inkFile.notes ?? []).find((x) => x.id === id);
		if (!anchor) return;
		this.closeNote();
		this.commitEdit();
		const el = this.el.createDiv({ cls: "opc-smd-note-pane" });
		const head = el.createDiv({ cls: "opc-smd-note-head" });
		const back = head.createEl("button", { cls: "clickable-icon opc-smd-note-back", attr: { "aria-label": t("superMd.note.back") } });
		setIcon(back, "arrow-left");
		navControl(back, () => this.closeNote());
		head.createDiv({ cls: "opc-smd-note-quote", text: `“${anchor.q}”` });
		const mic = head.createEl("button", { cls: "clickable-icon opc-smd-note-record", attr: { "aria-label": t("superMd.note.record") } });
		setIcon(mic, "mic");
		navControl(mic, () => void this.toggleRecording(mic));
		// Where to write (23 Dec: with another tool on, an empty annotation showed nowhere to type).
		const write = head.createEl("button", { cls: "clickable-icon opc-smd-note-write", attr: { "aria-label": t("superMd.note.write") } });
		setIcon(write, "pencil-line");
		navControl(write, () => this.notePane?.surface.startEdit("end"));
		const del = head.createEl("button", { cls: "clickable-icon opc-smd-note-delete", attr: { "aria-label": t("superMd.note.delete") } });
		setIcon(del, "trash-2");
		navControl(del, () => this.deleteNote(id));
		const room = el.createDiv({ cls: "opc-smd-note-room" });
		const host: SurfaceHost = {
			...this.host,
			// The annotation's page writes into its hidden section of this note.
			write: (_before, after) => {
				const cur = this.text;
				const next = writeNote(cur, id, after);
				if (next === cur) return;
				this.pushStep({ kind: "text", before: cur, after: next });
				this.host.write(cur, next);
				void this.setText(next);
			},
			saveInk: (ink) => {
				anchor.ink = ink;
				this.saveInkSoon();
			},
		};
		const surface = new MdSurface(room, host);
		this.notePane = { id, el, surface };
		if (anchor.ink) surface.setInk(anchor.ink);
		const body = readNotes(this.text).get(id)?.body ?? "";
		void surface.setText(body).then(() => {
			if (this.notePane?.surface !== surface) return;
			if (anchor.cam) {
				surface.fitted = true;
				surface.cam = { ...anchor.cam };
				surface.place();
			}
			// A new annotation opens ready to type in, whatever tool is on.
			if (!body.trim()) surface.startEdit("end");
		});
	}

	/** Back to the note: where the annotation's page was is kept, a recording going on is finished. */
	closeNote(): void {
		const pane = this.notePane;
		if (!pane) return;
		if (pane.recorder && pane.recorder.state !== "inactive") pane.recorder.stop();
		const anchor = (this.inkFile.notes ?? []).find((x) => x.id === pane.id);
		if (anchor) {
			anchor.cam = { ...pane.surface.cam };
			this.saveInkSoon();
		}
		pane.surface.destroy();
		pane.el.remove();
		this.notePane = null;
		this.placeNoteSigns();
	}

	/** The annotation and its sign taken away (one undo brings its text back). */
	deleteNote(id: string): void {
		this.closeNote();
		this.inkFile.notes = (this.inkFile.notes ?? []).filter((x) => x.id !== id);
		this.saveInkSoon();
		this.applyNote(removeNote(this.text, id), []);
	}

	/** Records from the microphone into the open annotation (a tap starts, a second tap stops): the sound is kept with the attachments and embedded at the page's end. */
	private async toggleRecording(button: HTMLElement): Promise<void> {
		const pane = this.notePane;
		if (!pane) return;
		const { t } = this.host;
		if (pane.recorder && pane.recorder.state !== "inactive") {
			pane.recorder.stop();
			return;
		}
		const media = this.el.ownerDocument.defaultView?.navigator.mediaDevices;
		const Rec = (this.el.ownerDocument.defaultView as unknown as { MediaRecorder?: typeof MediaRecorder } | null)?.MediaRecorder;
		if (!media?.getUserMedia || !Rec) {
			this.host.notice(t("superMd.note.noMic"));
			return;
		}
		let stream: MediaStream;
		try {
			stream = await media.getUserMedia({ audio: true });
		} catch {
			this.host.notice(t("superMd.note.noMic"));
			return;
		}
		const rec = new Rec(stream);
		const chunks: Blob[] = [];
		rec.addEventListener("dataavailable", (e) => e.data.size && chunks.push(e.data));
		rec.addEventListener("stop", () => {
			for (const tr of stream.getTracks()) tr.stop();
			button.removeClass("is-recording");
			void (async () => {
				const type = rec.mimeType || chunks[0]?.type || "audio/webm";
				const ext = /mp4|aac|m4a/.test(type) ? "m4a" : /ogg/.test(type) ? "ogg" : "webm";
				const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
				const data = await new Blob(chunks, { type }).arrayBuffer();
				const link = await this.host.saveAttachment(`Recording ${stamp}.${ext}`, data);
				const id = pane.id;
				const body = readNotes(this.text).get(id)?.body ?? "";
				const next = `${body.replace(/\s+$/, "")}${body.trim() ? "\n\n" : ""}![[${link}]]`;
				const cur = this.text;
				const after = writeNote(cur, id, next);
				this.pushStep({ kind: "text", before: cur, after });
				this.host.write(cur, after);
				await this.setText(after);
				if (this.notePane?.id === id) await this.notePane.surface.setText(next);
			})();
		});
		pane.recorder = rec;
		rec.start();
		button.addClass("is-recording");
		this.host.notice(t("superMd.note.recording"));
	}

	/** Goes to a box of a part (the way back from its sub-outline): the whole note again, the box in the middle, lit up a moment. */
	goToBox(i: number): void {
		if (this.zoomAnchor) this.zoomTo(null);
		const part = this.convOf.get(i);
		const cv = part ? this.convViews.get(part.conv.id) : undefined;
		const node = this.nodeOf(i);
		const pp = part ? this.flow.placed[part.from] : undefined;
		// Not a box (the line a section was made from): back to that line.
		if (!part || !cv || !node || !pp) {
			if (this.flow.placed[i]) this.jumpTo(i);
			return;
		}
		const at = this.pos[pp.sheet] ?? { x: 0, y: 0 };
		const z = this.cam.z;
		const nr = node.getBoundingClientRect();
		const ir = cv.inner.getBoundingClientRect();
		const k = z * cv.scale;
		const cy = at.y + pp.y + (k > 0 ? ((nr.top - ir.top) / k) * cv.scale : 0);
		this.animateTo({ ...this.cam, y: cy - this.el.clientHeight / 3 / z });
		node.addClass("is-flash");
		window.setTimeout(() => node.removeClass("is-flash"), 1200);
	}

	/** Goes from a box to its sub-outline after the part (a section of its own: shown alone). */
	goToRest(cut: number): void {
		if (this.rooms.some((r) => r.mother === cut)) return this.showRoom(cut);
		const first = [...this.restOf].find(([, r]) => r.cut === cut);
		if (!first) return;
		if (first[1].mode === "section") {
			this.zoomTo(cut);
			return;
		}
		this.jumpTo(first[0]);
	}

	/** The parts drawn again, then the sheets laid out. */
	private refreshConvs(): void {
		void this.buildConvs().then(() => {
			if (this.destroyed) return;
			this.layout();
			this.anchorInk();
		});
	}

	/** A block's box in a converted part. */
	private nodeOf(i: number): HTMLElement | undefined {
		const r = this.convOf.get(i);
		return r ? this.convViews.get(r.conv.id)?.nodes.get(i) : undefined;
	}

	/** The parts changed (one undo step): kept with the note and drawn again. */
	private saveConvs(next: Conv[], undoable = true): void {
		const before = [...(this.inkFile.convs ?? [])];
		this.inkFile.convs = next;
		if (undoable) this.pushStep({ kind: "convs", before, after: [...next] });
		this.saveInkSoon();
		this.refreshConvs();
	}

	/** Shows blocks [from, to) in another form (a part already there is replaced). */
	convert(from: number, to: number, kind: ConvKind | LookKind, _target?: undefined, depth = 0): void {
		this.convertMany([{ from, to }], kind, depth);
	}

	/** The selection (and a start marked before it) converted. */
	convertSelection(kind: ConvKind | LookKind, target: ConvTarget = this.settings.convTarget, depth = this.settings.convDepth, opts?: Partial<ConvStyle>): void {
		const chosen = [...this.selected];
		const marked = this.convStart !== null && !!this.blocks[this.convStart];
		if (marked) chosen.push(this.convStart!);
		// From a start mark, or the line itself: the lines as chosen (the old way).
		if (marked || (target === "self" && kind !== "section" && kind !== "page")) {
			const r = rangeFor(this.blocks, chosen);
			if (r) this.convertMany([{ from: r[0], to: r[1] }], kind, depth, opts);
			return;
		}
		// The children of each chosen line (or of each of its sisters): each line stays, one part under each.
		let mothers = roots(this.blocks, chosen);
		if (target === "sisters") {
			const all = new Set<number>();
			for (const m of mothers) {
				let k = m;
				while (siblingOf(this.blocks, k, -1) >= 0) k = siblingOf(this.blocks, k, -1);
				for (; k >= 0; k = siblingOf(this.blocks, k, 1)) all.add(k);
			}
			mothers = [...all].sort((a, b) => a - b);
		}
		const withKids = mothers.filter((m) => subtreeEnd(this.blocks, m) > m + 1);
		if (!withKids.length) {
			this.host.notice(this.host.t("superMd.conv.noChildren"));
			return;
		}
		this.convertMany(withKids.map((m) => ({ from: m, to: subtreeEnd(this.blocks, m), mother: true })), kind, depth, opts);
	}

	/** Several parts at once (one undo step): each over its blocks, `mother` taking only the line's children. */
	private convertMany(list: { from: number; to: number; mother?: boolean }[], kind: ConvKind | LookKind, depth: number, opts?: Partial<ConvStyle>): void {
		this.commitEdit();
		const page = kind === "page" || (kind === "section" && list.every((x) => x.mother));
		const made: Conv[] = [];
		for (const x of list) {
			if (x.from < 0 || x.to <= x.from || !this.blocks[x.to - 1]) continue;
			const conv: Conv = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}${made.length}`, a: blockAnchor(this.blocks, x.from), z: blockAnchor(this.blocks, x.to - 1), kind };
			if (x.mother) conv.target = "children";
			if (page && (this.settings.pageLink || this.settings.pageBack)) conv.opts = { ...(this.settings.pageLink ? { linkMark: this.settings.pageLink } : {}), ...(this.settings.pageBack ? { backMark: this.settings.pageBack } : {}) };
			if (depth > 0 && kind !== "columns" && CONV_KINDS.includes(kind as ConvKind)) conv.opts = { depth };
			if (opts) conv.opts = { ...(conv.opts ?? {}), ...opts };
			made.push(conv);
		}
		const covers = (c: Conv) => this.ranges.some((r) => r.conv.id === c.id && list.some((x) => r.from < x.to && x.from < r.to));
		// A hidden page keeps the parts and pages inside it; a part keeps the hidden pages around it.
		const same = (c: Conv) => this.rooms.some((r) => r.conv.id === c.id && list.some((x) => x.from === r.mother));
		const rest = (this.inkFile.convs ?? []).filter((c) => (page ? !same(c) : !covers(c)));
		this.convStart = null;
		this.select([]);
		this.saveConvs([...rest, ...made]);
	}

	private patchConv(id: string, patch: Partial<Conv> | null): void {
		const list = this.inkFile.convs ?? [];
		this.saveConvs(patch ? list.map((c) => (c.id === id ? { ...c, ...patch } : c)) : list.filter((c) => c.id !== id));
	}

	/** Session 6: boxes' own choices (their branch on its own, their color; undefined takes one away). One undo step. */
	setCell(id: string, indexes: number[], patch: { cut?: boolean; color?: string | null }): void {
		const c = (this.inkFile.convs ?? []).find((x) => x.id === id);
		if (!c) return;
		const cells = { ...(c.cells ?? {}) };
		for (const i of indexes) {
			const key = cellKey(this.blocks, i);
			const o = { ...(cells[key] ?? {}) };
			if (patch.cut !== undefined) {
				if (patch.cut) o.cut = true;
				else delete o.cut;
			}
			if (patch.color !== undefined) {
				if (patch.color) o.color = patch.color;
				else delete o.color;
			}
			if (Object.keys(o).length) cells[key] = o;
			else delete cells[key];
		}
		this.patchConv(id, { cells: Object.keys(cells).length ? cells : undefined });
	}

	/** The color of the selected boxes (each part they are in), or back to their level or family color. */
	private openCellColor(indexes: number[], anchor: HTMLElement): void {
		const { t } = this.host;
		const { pop, close } = this.popAt(anchor, "opc-smd-cell-color");
		const byPart = new Map<string, number[]>();
		for (const i of indexes) {
			const p = this.convOf.get(i);
			if (p) byPart.set(p.conv.id, [...(byPart.get(p.conv.id) ?? []), i]);
		}
		const apply = (color: string | null) => {
			close();
			const before = [...(this.inkFile.convs ?? [])];
			for (const [id, list] of byPart) this.setCellQuiet(id, list, color);
			this.saveConvs(this.inkFile.convs ?? [], false);
			this.pushStep({ kind: "convs", before, after: [...(this.inkFile.convs ?? [])] });
		};
		const row = pop.createDiv({ cls: "opc-smd-swatches" });
		const colors = this.settings.colors.length ? this.settings.colors : [...LEVEL_COLORS];
		for (const c of colors) {
			const b = row.createEl("button", { cls: "opc-smd-swatch-choice", attr: { "aria-label": c } });
			b.style.background = c;
			navControl(b, () => apply(c));
		}
		this.choice(pop, t("superMd.cell.auto"), "opc-smd-cell-auto", false, () => apply(null));
	}

	/** As setCell for the color, without its own undo step (several parts at once). */
	private setCellQuiet(id: string, indexes: number[], color: string | null): void {
		const list = this.inkFile.convs ?? [];
		this.inkFile.convs = list.map((c) => {
			if (c.id !== id) return c;
			const cells = { ...(c.cells ?? {}) };
			for (const i of indexes) {
				const key = cellKey(this.blocks, i);
				const o = { ...(cells[key] ?? {}) };
				if (color) o.color = color;
				else delete o.color;
				if (Object.keys(o).length) cells[key] = o;
				else delete cells[key];
			}
			return { ...c, cells: Object.keys(cells).length ? cells : undefined };
		});
	}

	/** A part's own look (over the settings); null: as the settings say. */
	setPartStyle(id: string, patch: Partial<ConvStyle> | null): void {
		const c = (this.inkFile.convs ?? []).find((x) => x.id === id);
		if (!c) return;
		const opts = patch ? { ...(c.opts ?? {}), ...patch } : undefined;
		this.patchConv(id, { opts });
	}

	/** The part back to plain text. */
	unconvert(id: string): void {
		this.patchConv(id, null);
	}

	/** A start mark for the next conversion (the end is the line selected when converting). */
	markStart(index: number | null): void {
		if (this.convStart !== null) this.views[this.convStart]?.el.removeClass("is-conv-start");
		this.convStart = index;
		if (index !== null) this.views[index]?.el.addClass("is-conv-start");
		this.renderLineBar();
	}

	/** The part as a Mermaid flowchart, copied. */
	copyMermaid(id: string): string {
		const cv = this.convViews.get(id);
		if (!cv?.tree) return "";
		const text = mermaidOf(cv.tree, (i) => boxMarkdown(this.blocks[i]!), cv.conv.kind as ConvKind);
		this.host.copyText(text);
		this.host.notice(this.host.t("superMd.conv.copied"));
		return text;
	}

	/** The note's lines a part covers, as they are now. */
	private partText(r: { from: number; to: number }): string {
		const { lines } = splitLines(this.text);
		return lines.slice(this.blocks[r.from]!.from, this.blocks[r.to - 1]!.to).join("\n");
	}

	/** Opens a part on the Infinite paper (a canvas of its own beside the note); its changes come back into the note. */
	async openOnPaper(id: string): Promise<void> {
		const r = this.ranges.find((x) => x.conv.id === id);
		const cv = this.convViews.get(id);
		if (!r || !cv?.tree) return;
		// The part's own lines, all of them (not the mother's box, nothing cut by the depth): what comes back writes exactly these lines.
		const whole = r.mother === undefined && !cv.rest.size;
		const tree = whole ? cv.tree : convTree(this.blocks, r.from, r.to);
		const em2 = (this.em() * styleOf(r.conv, this.settings.convStyles, this.inkFile.layout?.conv).size) / 100;
		const k = 16 / Math.max(1, em2);
		let drawing = whole ? cv.drawing : null;
		if (!drawing) {
			const sizes = new Map<number, { w: number; h: number }>();
			for (const n of allNodes(tree)) {
				const el = cv.nodes.get(n.i);
				sizes.set(n.i, { w: Math.max(40, el?.offsetWidth ?? 120), h: Math.max(20, el?.offsetHeight ?? 30) });
			}
			drawing = layoutConv("tree", tree, (i) => sizes.get(i) ?? { w: 120, h: 30 }, { gapX: em2 * 3, gapY: em2, line: "elbow" });
		}
		const scaled = { ...drawing, boxes: drawing.boxes.map((b) => ({ ...b, x: b.x * k, y: b.y * k, w: b.w * k, h: b.h * k })) };
		const { canvas, cards } = convCanvas(this.blocks, scaled, tree, 12);
		const now = this.partText(r);
		const fresh = !r.conv.canvas || r.conv.snap !== now;
		const name = (this.blocks[r.from]!.body || this.blocks[r.from]!.text).replace(/[\\/:*?"<>|#^[\]]/g, " ").trim().slice(0, 40) || "Part";
		const path = await this.host.openPartCanvas(r.conv.canvas ?? null, canvas, name, fresh);
		const unit = indentUnit(splitLines(this.text).lines, this.blocks);
		// Kept on the part itself (the one the view and its ranges share).
		Object.assign(r.conv, { canvas: path, ...(fresh ? { cards, snap: now, base: canvasToLines(canvas, cards, unit) } : {}) });
		this.saveInkSoon();
	}

	/** A part's canvas changed: its cards written back into the note's lines (true when the note changed). */
	syncFromCanvas(path: string, canvas: CanvasFileData): boolean {
		const r = this.ranges.find((x) => x.conv.canvas === path);
		if (!r || !r.conv.cards) return false;
		const { lines } = splitLines(this.text);
		const unit = indentUnit(lines, this.blocks);
		const next = canvasToLines(canvas, r.conv.cards, unit);
		const now = this.partText(r);
		if (next === now || next === r.conv.base) return false;
		if (r.conv.snap !== undefined && now !== r.conv.snap) {
			this.host.notice(this.host.t("superMd.conv.changedBoth"));
			return false;
		}
		const start = this.blocks[r.from]!.from;
		const text = replaceLines(this.text, start, this.blocks[r.to - 1]!.to, next);
		// The part keeps covering the same lines: its anchors from the new blocks.
		const blocks = this.parse(text);
		const end = start + next.split("\n").length;
		const first = blocks.findIndex((b) => b.from >= start);
		let last = first;
		blocks.forEach((b, i) => {
			if (b.from >= start && b.from < end) last = i;
		});
		if (first < 0) return false;
		this.inkFile.convs = (this.inkFile.convs ?? []).map((c) => (c.id === r.conv.id ? { ...c, a: blockAnchor(blocks, first), z: blockAnchor(blocks, last), snap: next, base: next } : c));
		this.saveInkSoon();
		this.pushStep({ kind: "text", before: this.text, after: text });
		this.host.write(this.text, text);
		void this.setText(text);
		return true;
	}

	/** A small list under a button (closed by a press elsewhere). */
	private popAt(anchor: HTMLElement, cls: string): { pop: HTMLElement; close: () => void } {
		this.el.querySelector(".opc-smd-pop")?.remove();
		const pop = this.el.createDiv({ cls: `opc-smd-pop is-list ${cls}` });
		const r = anchor.getBoundingClientRect();
		const base = this.el.getBoundingClientRect();
		pop.style.left = `${Math.max(8, Math.min(r.left - base.left, this.el.clientWidth - 240))}px`;
		pop.style.top = `${r.bottom - base.top + 6}px`;
		pop.style.maxHeight = `${Math.max(160, this.el.clientHeight - (r.bottom - base.top) - 20)}px`;
		const keep = this.keepPop(pop, cls);
		const close = () => {
			keep();
			pop.remove();
			this.el.ownerDocument.removeEventListener("pointerdown", away, true);
		};
		const away = (e: PointerEvent) => {
			if (!pop.contains(e.target as Node) && e.target !== anchor && !anchor.contains(e.target as Node)) close();
		};
		this.el.ownerDocument.addEventListener("pointerdown", away, true);
		return { pop, close };
	}

	private choice(pop: HTMLElement, text: string, cls: string, active: boolean, run: () => void): HTMLElement {
		const b = pop.createEl("button", { cls: `opc-smd-choice ${cls}`, text });
		b.toggleClass("is-active", active);
		navControl(b, run);
		return b;
	}

	/** Convert the selected lines: the kinds, and the start / end marks. */
	private openConvertPop(anchor: HTMLElement): void {
		const { t } = this.host;
		const { pop, close } = this.popAt(anchor, "opc-smd-convert-pop");
		const s = this.settings;
		const again = () => window.setTimeout(() => this.openConvertPop(anchor), 0);
		// 23 Dec (session 7): what it takes (kept for the next time), and how deep it goes.
		if (this.convStart === null) {
			this.popTitle(pop, t("superMd.conv.target"), t("superMd.info.convTarget"));
			for (const target of ["children", "sisters", "self"] as ConvTarget[])
				this.choice(pop, t(`superMd.conv.target.${target}`), `opc-smd-conv-target-${target}`, s.convTarget === target, () => {
					close();
					this.host.saveTool({ convTarget: target });
					again();
				});
		}
		this.popTitle(pop, t("superMd.conv.opt.depth"), t("superMd.info.convDepth"));
		const drow = pop.createDiv({ cls: "opc-smd-pop-row opc-smd-conv-depth" });
		drow.createSpan({ cls: "opc-smd-opt-label", text: `${t("superMd.conv.opt.depth")}: ${s.convDepth ? String(s.convDepth) : t("superMd.conv.depth.all")}` });
		for (const [icon, d] of [["minus", -1], ["plus", 1]] as const) {
			const b = this.button(drow, icon, `${t("superMd.conv.opt.depth")} ${d > 0 ? "+" : "−"}`, () => {
				close();
				this.host.saveTool({ convDepth: Math.min(12, Math.max(0, s.convDepth + d)) });
				again();
			});
			b.addClass(d > 0 ? "is-plus" : "is-minus");
		}
		this.popTitle(pop, t(this.convStart !== null ? "superMd.conv.fromMark" : "superMd.conv.to"), t("superMd.info.convTo"));
		for (const k of CONV_KINDS)
			this.choice(pop, t(`superMd.conv.kind.${k}` as never), `opc-smd-conv-kind-${k}`, false, () => {
				close();
				this.convertSelection(k);
			});
		this.choice(pop, t("superMd.conv.para.bold"), "opc-smd-conv-kind-para-bold", false, () => {
			close();
			this.convertSelection("para", undefined, undefined, { lead: "bold" });
		});
		for (const k of LOOK_KINDS)
			this.choice(pop, t(`superMd.conv.kind.${k}`), `opc-smd-conv-kind-${k}`, false, () => {
				close();
				this.convertSelection(k);
			});
		const only = this.selected.size === 1 ? [...this.selected][0]! : -1;
		if (only >= 0 && this.convStart !== only)
			this.choice(pop, t("superMd.conv.markStart"), "opc-smd-conv-start", false, () => {
				close();
				this.markStart(only);
			});
		if (this.convStart !== null)
			this.choice(pop, t("superMd.conv.forgetStart"), "opc-smd-conv-forget", false, () => {
				close();
				this.markStart(null);
			});
	}

	/** The menu of a converted part (its icon): another form, back to text, fit, the Infinite paper, Mermaid, options. */
	private openPartMenu(r: { conv: Conv; from: number; to: number }, anchor: HTMLElement): void {
		const { t } = this.host;
		const { pop, close } = this.popAt(anchor, "opc-smd-part-menu");
		const id = r.conv.id;
		const st = styleOf(r.conv, this.settings.convStyles, this.inkFile.layout?.conv);
		this.popTitle(pop, t("superMd.conv.showAs"), t("superMd.info.convTo"));
		for (const k of CONV_KINDS)
			this.choice(pop, t(`superMd.conv.kind.${k}` as never), `opc-smd-conv-kind-${k}`, k === r.conv.kind, () => {
				close();
				if (k !== r.conv.kind) this.patchConv(id, { kind: k });
			});
		if (r.conv.kind === "para") {
			this.popTitle(pop, t("superMd.conv.para.lead"), t("superMd.info.convPara"));
			for (const lead of ["line", "bold"] as const)
				this.choice(pop, t(`superMd.conv.para.${lead}`), `opc-smd-para-lead-${lead}`, st.lead === lead, () => {
					close();
					this.setPartStyle(id, { lead });
				});
		}
		if (r.conv.kind === "itable") {
			this.popTitle(pop, t("infiniteMap.table.kids"), t("infiniteMap.table.kids.info"));
			for (const kids of ["rows", "grid", "both"] as const)
				this.choice(pop, t(`infiniteMap.table.kids.${kids}`), `opc-smd-it-kids-${kids}`, st.kids === kids, () => {
					close();
					this.setPartStyle(id, { kids });
				});
			this.popTitle(pop, t("infiniteMap.table.flow"), t("infiniteMap.table.flow.info"));
			for (const flow of ["right", "down"] as const)
				this.choice(pop, t(`infiniteMap.table.flow.${flow}`), `opc-smd-it-flow-${flow}`, st.flow === flow, () => {
					close();
					this.setPartStyle(id, { flow });
				});
		}
		// Session 12b: how the zoom grid's sub-grids show (as the zoom grid view's three ways), all at once.
		if (r.conv.kind === "zgrid") {
			this.popTitle(pop, t("presentation.zoomGrid.mode"), t("superMd.info.zoomGrid"));
			for (const reveal of ["zoom", "icon", "inline"] as const)
				this.choice(pop, t(`presentation.zoomGrid.reveal.${reveal}`), `opc-smd-zg-reveal-${reveal}`, st.reveal === reveal, () => {
					close();
					this.zgOpen.delete(id);
					this.setPartStyle(id, { reveal });
				});
			if (st.reveal === "icon") {
				const cv = this.convViews.get(id);
				const open = this.zgOpen.get(id);
				const all = !!cv?.pins.length && cv.pins.every((p) => open?.has(Number(p.dataset.zg)));
				this.choice(pop, t(all ? "presentation.zoomGrid.hideAll" : "presentation.zoomGrid.showAll"), "opc-smd-zg-all", false, () => {
					close();
					this.zgAll(id, !all);
				});
			}
		}
		this.popTitle(pop, t("superMd.conv.width"), t("superMd.info.convWidth"));
		this.choice(pop, t("superMd.conv.fit"), "opc-smd-conv-fit", st.fit === "fit", () => {
			close();
			this.setPartStyle(id, { fit: "fit" });
		});
		this.choice(pop, t("superMd.conv.overflow"), "opc-smd-conv-overflow", st.fit === "overflow", () => {
			close();
			this.setPartStyle(id, { fit: "overflow" });
		});
		this.popTitle(pop, t("superMd.conv.more"), t("superMd.info.convMore"));
		this.choice(pop, t("superMd.conv.options"), "opc-smd-conv-options", false, () => {
			close();
			this.openPartOptions(id, anchor);
		});
		this.choice(pop, t("superMd.conv.open"), "opc-smd-conv-open", false, () => {
			close();
			void this.openOnPaper(id);
		});
		this.choice(pop, t("superMd.conv.mermaid"), "opc-smd-conv-mermaid", false, () => {
			close();
			this.copyMermaid(id);
		});
		this.choice(pop, t("superMd.conv.back"), "opc-smd-conv-back", false, () => {
			close();
			this.unconvert(id);
		});
	}

	/** This part's own look: box width, room, text size, shape, lines, colors (or as the note and the settings). */
	private openPartOptions(id: string, anchor: HTMLElement): void {
		const c = (this.inkFile.convs ?? []).find((x) => x.id === id);
		if (!c) return;
		const { pop, close } = this.popAt(anchor, "opc-smd-part-options");
		this.styleOptions(pop, styleOf(c, this.settings.convStyles, this.inkFile.layout?.conv), !c.opts, (patch) => {
			close();
			this.setPartStyle(id, patch);
			if (patch) window.setTimeout(() => this.openPartOptions(id, anchor), 0);
		});
	}

	/** The look of every table and diagram of this note (the bar's button): over the settings, under each part's own options. */
	private openNoteConvOptions(anchor: HTMLElement): void {
		const { pop, close } = this.popAt(anchor, "opc-smd-note-conv");
		this.popTitle(pop, this.host.t("superMd.conv.note"), this.host.t("superMd.info.convNote")).addClass("is-main");
		const own = this.inkFile.layout?.conv;
		// Shown as a table would be (the kind most parts are), with this note's choices.
		const st = { ...DEFAULT_STYLES.table, ...this.settings.convStyles.table, ...(own ?? {}) };
		this.styleOptions(pop, st, !own, (patch) => {
			close();
			this.setNoteConv(patch);
			if (patch) window.setTimeout(() => this.openNoteConvOptions(anchor), 0);
		});
	}

	/** This note's look of tables and diagrams; null: as the settings say. */
	setNoteConv(patch: Partial<ConvStyle> | null): void {
		const lay = this.inkFile.layout ?? {};
		const conv = patch ? { ...(lay.conv ?? {}), ...patch } : undefined;
		this.inkFile.layout = { ...lay, conv };
		if (!conv) delete this.inkFile.layout.conv;
		this.saveInkSoon();
		this.refreshConvs();
	}

	/**
	 * The options of a look (one panel, for a part and for the whole note): fit or past the edge,
	 * zoom on a box, box width, room, text size, smaller deeper levels, where it starts, shape,
	 * lines, borders, colors (as backgrounds or text, by column or by family).
	 */
	private styleOptions(pop: HTMLElement, st: ConvStyle, isDefault: boolean, set: (patch: Partial<ConvStyle> | null) => void): void {
		const { t } = this.host;
		const stepper = (label: string, key: "boxWidth" | "gapX" | "gapY" | "size" | "border" | "perColumn" | "perRow", step: number, unit: string, min: number, max: number) => {
			const row = pop.createDiv({ cls: `opc-smd-pop-row opc-smd-opt-${key}` });
			row.createSpan({ cls: "opc-smd-opt-label", text: `${label}: ${Math.round(st[key] * 10) / 10}${unit}` });
			for (const [icon, d] of [["minus", -step], ["plus", step]] as const) {
				const b = this.button(row, icon, `${label} ${d > 0 ? "+" : "−"}`, () => set({ [key]: Math.min(max, Math.max(min, Math.round((st[key] + d) * 100) / 100)) }));
				b.addClass(d > 0 ? "is-plus" : "is-minus");
			}
		};
		const pair = <K extends keyof ConvStyle>(title: string, key: K, values: ConvStyle[K][], label: (v: ConvStyle[K]) => string, info: string) => {
			this.popTitle(pop, title, info);
			for (const v of values) this.choice(pop, label(v), `opc-smd-opt-${String(key)}-${String(v)}`, st[key] === v, () => set({ [key]: v } as Partial<ConvStyle>));
		};
		pair(t("superMd.conv.width"), "fit", ["fit", "overflow"], (v) => t(v === "fit" ? "superMd.conv.fit" : "superMd.conv.overflow"), t("superMd.info.convWidth"));
		this.popTitle(pop, t("superMd.conv.group.tap"), t("superMd.info.convTap"));
		this.toggle(pop, t("superMd.conv.opt.zoomCell"), "opc-smd-opt-zoomCell", st.zoomCell, () => set({ zoomCell: !st.zoomCell }));
		this.popTitle(pop, t("superMd.conv.group.size"), t("superMd.info.convSize"));
		stepper(t("superMd.conv.opt.boxWidth"), "boxWidth", 2, " em", 4, 60);
		stepper(t("superMd.conv.opt.gapX"), "gapX", 0.5, " em", 0, 20);
		stepper(t("superMd.conv.opt.gapY"), "gapY", 0.25, " em", 0, 20);
		stepper(t("superMd.conv.opt.size"), "size", 10, " %", 40, 200);
		this.toggle(pop, t("superMd.conv.opt.shrink"), "opc-smd-opt-shrink", st.shrink, () => set({ shrink: !st.shrink }));
		pair(t("superMd.conv.opt.start"), "start", ["indent", "margin"], (v) => t(`superMd.conv.start.${v}`), t("superMd.info.convStart"));
		this.popTitle(pop, t("superMd.conv.opt.shape"), t("superMd.info.convShape"));
		for (const shape of ["rounded", "rect", "pill", "plain"] as BoxShape[])
			this.choice(pop, t(`superMd.conv.shape.${shape}` as never), `opc-smd-shape-${shape}`, st.shape === shape, () => set({ shape }));
		this.popTitle(pop, t("superMd.conv.opt.line"), t("superMd.info.convLine"));
		for (const line of ["curve", "elbow", "straight"] as LineStyle[])
			this.choice(pop, t(`superMd.conv.line.${line}` as never), `opc-smd-line-${line}`, st.line === line, () => set({ line }));
		stepper(t("superMd.conv.opt.border"), "border", 0.5, " px", 0, 8);
		this.popTitle(pop, t("superMd.conv.group.colors"), t("superMd.info.convColors"));
		this.toggle(pop, t("superMd.conv.opt.colors"), "opc-smd-opt-colors", st.colors, () => set({ colors: !st.colors }));
		if (st.colors) {
			pair(t("superMd.conv.opt.paint"), "paint", ["fill", "text"], (v) => t(`superMd.conv.paint.${v}`), t("superMd.info.convPaint"));
			pair(t("superMd.conv.opt.by"), "by", ["column", "family"], (v) => t(`superMd.conv.by.${v}`), t("superMd.info.convBy"));
		}
		// Session 6: how deep the part goes, and how what is deeper goes on after it.
		this.popTitle(pop, t("superMd.conv.opt.depth"), t("superMd.info.convDepth"));
		const drow = pop.createDiv({ cls: "opc-smd-pop-row opc-smd-opt-depth" });
		drow.createSpan({ cls: "opc-smd-opt-label", text: `${t("superMd.conv.opt.depth")}: ${st.depth ? String(st.depth) : t("superMd.conv.depth.all")}` });
		for (const [icon, d] of [["minus", -1], ["plus", 1]] as const) {
			const b = this.button(drow, icon, `${t("superMd.conv.opt.depth")} ${d > 0 ? "+" : "−"}`, () => set({ depth: Math.min(12, Math.max(0, st.depth + d)) }));
			b.addClass(d > 0 ? "is-plus" : "is-minus");
		}
		this.choice(pop, t("superMd.conv.depth.all"), "opc-smd-opt-depth-all", st.depth === 0, () => set({ depth: 0 }));
		pair(t("superMd.conv.opt.rest"), "rest", [...REST_MODES], (v) => t(`superMd.conv.rest.${v}`), t("superMd.info.convRest"));
		pair(t("superMd.conv.opt.heads"), "heads", ["next", "top"], (v) => t(`superMd.conv.heads.${v}`), t("superMd.info.convHeads"));
		pair(t("superMd.conv.opt.linkMark"), "linkMark", ["↘", "🔗", "→", "»"], (v) => v, t("superMd.info.convLink"));
		this.popTitle(pop, t("superMd.conv.group.wrap"), t("superMd.info.convWrap"));
		stepper(t("superMd.conv.opt.perColumn"), "perColumn", 1, "", 1, 50);
		stepper(t("superMd.conv.opt.perRow"), "perRow", 1, "", 1, 20);
		pop.createDiv({ cls: "opc-smd-sep-line" });
		this.choice(pop, t("superMd.conv.opt.reset"), "opc-smd-opt-reset", isDefault, () => set(null));
	}

	/**
	 * A menu's title: in the accent color, over a line that parts it from what is above. With `info`,
	 * an "i" beside it shows and hides what the choices below do (26 Dec).
	 */
	private popTitle(pop: HTMLElement, text: string, info?: string): HTMLElement {
		const el = pop.createDiv({ cls: "opc-smd-pop-title" });
		el.createSpan({ text });
		if (!info) return el;
		const b = el.createEl("button", { cls: "opc-smd-info clickable-icon", attr: { "aria-label": `${this.host.t("superMd.info.button")}: ${text}`, "aria-expanded": "false" } });
		setIcon(b, "info");
		let note: HTMLElement | null = null;
		navControl(b, () => {
			if (note) {
				note.remove();
				note = null;
			} else {
				note = createDiv({ cls: "opc-smd-pop-info", text: info });
				el.after(note);
			}
			b.setAttr("aria-expanded", String(!!note));
		});
		return el;
	}

	/** An on / off entry of a menu (its box is ticked), told apart from a choice of one among several. */
	private toggle(pop: HTMLElement, text: string, cls: string, on: boolean, run: () => void): HTMLElement {
		const b = this.choice(pop, "", `${cls} is-toggle`, on, run);
		setIcon(b.createSpan({ cls: "opc-smd-toggle-box" }), on ? "check-square" : "square");
		b.createSpan({ text });
		return b;
	}

	/** The color round the pages. */
	private paintDesk(): void {
		this.el.style.background = this.settings.deskColor || "";
	}

	/** The same menu opened again at once (after a choice in it) stays as it was: scrolled, moved and sized. */
	private keepPop(pop: HTMLElement, cls: string): () => void {
		const was = this.popWas;
		this.popWas = null;
		if (was && was.cls === cls && performance.now() - was.at < 400) {
			if (was.sized) pop.addClass("is-sized");
			pop.style.cssText = was.style;
			requestAnimationFrame(() => (pop.scrollTop = was.top));
		}
		return () => (this.popWas = { cls, top: pop.scrollTop, style: pop.style.cssText, sized: pop.hasClass("is-sized"), at: performance.now() });
	}

	private button(parent: HTMLElement, icon: string, label: string, run: () => void): HTMLElement {
		const b = parent.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
		setIcon(b, icon);
		navControl(b, run);
		return b;
	}

	/** The tools at the top: text, pen, highlighter, eraser, color, size, undo, redo. */
	renderBar(): void {
		const { t } = this.host;
		this.bar.empty();
		const s = this.settings;
		const tools: [SmdTool, string, string][] = [
			["text", "type", t("superMd.tool.text")],
			["select", "lasso", t("superMd.tool.select")],
			["pen", "pen-line", t("superMd.tool.pen")],
			["highlighter", "highlighter", t("superMd.tool.highlighter")],
			["marker", "underline", t("superMd.tool.marker")],
			["eraser", "eraser", t("superMd.tool.eraser")],
		];
		for (const [tool, icon, label] of tools) {
			const b = this.button(this.bar, icon, label, () => {
				this.commitEdit();
				if (tool !== "text" && tool !== "select") this.select([]);
				this.setTextSel(null);
				this.host.saveTool({ tool });
				this.renderBar();
			});
			b.addClass(`opc-smd-tool-${tool}`);
			b.toggleClass("is-active", s.tool === tool);
		}
		this.button(this.bar, "list-checks", t("superMd.selectAll"), () => this.selectAll()).addClass("opc-smd-select-all");
		const hl = this.hlInk();
		const color = hl ? s.hlColor : s.penColor;
		this.renderColors();
		const swatch = this.button(this.bar, "palette", t("superMd.color"), () => this.openPop("color", swatch));
		swatch.addClass("opc-smd-swatch");
		swatch.style.setProperty("--opc-smd-swatch", color);
		if (s.tool === "marker") {
			// Session 9: the marker's shape, border, background and thickness.
			const markB = this.button(this.bar, "shapes", t("superMd.marker.options"), () => this.openMarkerPop(markB));
			markB.addClass("opc-smd-marker-options");
		} else {
			const sizeB = this.button(this.bar, "circle-dot", t("superMd.size", { n: String(hl ? s.hlSize : s.penSize) }), () => this.openPop("size", sizeB));
			sizeB.addClass("opc-smd-size");
		}
		this.button(this.bar, "undo-2", t("superMd.undo"), () => this.undo());
		this.button(this.bar, "redo-2", t("superMd.redo"), () => this.redo());
		// Phase 2: how the hierarchy shows.
		this.bar.createDiv({ cls: "opc-smd-sep" });
		// 26 Dec: how the outline reads comes first, with a sign of its own (a T was taken for the Text tool).
		const presetB = this.button(this.bar, "book-open-text", t("superMd.preset.name"), () => this.openPresetPop(presetB));
		presetB.addClass("opc-smd-preset-button");
		presetB.toggleClass("is-active", s.preset !== "none");
		const index = this.button(this.bar, "list-ordered", t("superMd.showIndex.name"), () => this.setLook({ showIndex: !this.settings.showIndex }));
		index.addClass("opc-smd-index-button");
		index.toggleClass("is-active", s.showIndex);
		const colors = this.button(this.bar, "rainbow", t("superMd.levelColors.name"), () => this.setLook({ levelColors: !this.settings.levelColors }));
		colors.addClass("opc-smd-colors-button");
		colors.toggleClass("is-active", s.levelColors);
		const modeIcon = s.indentMode === "symbols" ? "shapes" : s.indentMode === "off" ? "move-right" : "indent-increase";
		const mode = this.button(this.bar, modeIcon, `${t("superMd.indentMode.name")}: ${t(`superMd.indent.${s.indentMode}` as never)}`, () => this.openPop("indent", mode));
		mode.addClass("opc-smd-indent-button");
		mode.dataset.bar = "indent-mode";
		const scale = this.button(this.bar, "a-large-small", `${t("superMd.scale.name")}: ×${s.scale}`, () => this.openPop("scale", scale));
		scale.addClass("opc-smd-scale-button");
		const fontB = this.button(this.bar, "type-outline", `${t("superMd.font.name")}: ${(this.inkFile.layout?.font ?? s.font) || t("superMd.font.theme")}`, () => this.openFontPop(fontB));
		fontB.addClass("opc-smd-font-button");
		// 30 Dec: read on without pages, and the lines above headings, each a tap away.
		const contB = this.button(this.bar, "scroll-text", t("superMd.continuous.name"), () => {
			this.setLook({ continuous: !this.settings.continuous });
		});
		contB.addClass("opc-smd-continuous-button");
		contB.toggleClass("is-active", s.continuous);
		const rulesB = this.button(this.bar, "separator-horizontal", t("superMd.row.rules"), () => this.openRulesPop(rulesB));
		rulesB.addClass("opc-smd-rules-button");
		// Phase 3: pages.
		const pageB = this.button(this.bar, "columns-2", t("superMd.page.button"), () => this.openPop("page", pageB));
		pageB.addClass("opc-smd-page-button");
		// 24 Dec: pages side by side have their own choices (how many, how tall, lines above headings).
		const rowB = this.button(this.bar, "layout-panel-left", t("superMd.row.button"), () => this.openPop("row", rowB));
		rowB.addClass("opc-smd-row-button");
		rowB.toggleClass("is-hidden", !this.three());
		this.rowButton = rowB;
		// 23 Dec: how wide the page is shown, its margins, what happens at a page's foot.
		const widthIcon = s.widthMode === "free" ? "move" : s.widthMode === "text" ? "wrap-text" : "move-vertical";
		const widthB = this.button(this.bar, widthIcon, `${t("superMd.widthMode.name")}: ${t(`superMd.width.${s.widthMode}`)}`, () => this.openPop("width", widthB));
		widthB.addClass("opc-smd-width-button");
		widthB.dataset.bar = "width-mode";
		const marginB = this.button(this.bar, "square-dashed", t("superMd.margins.button"), () => this.openPop("margins", marginB));
		marginB.addClass("opc-smd-margins-button");
		const deskB = this.button(this.bar, "paint-bucket", t("superMd.desk.name"), () => this.openPop("desk", deskB));
		deskB.addClass("opc-smd-desk-button");
		if (s.deskColor) deskB.style.setProperty("box-shadow", `inset 0 -4px 0 ${s.deskColor}`);
		// Justified text on the bar too (23 Dec: it was only inside the page width menu).
		const justB = this.button(this.bar, s.justify ? "align-justify" : "align-left", t("superMd.justify.name"), () => this.setLook({ justify: !this.settings.justify }));
		justB.addClass("opc-smd-justify-button");
		justB.toggleClass("is-active", s.justify);
		justB.dataset.bar = "justify";
		const breaksB = this.button(this.bar, "scissors", t("superMd.breaks.button"), () => this.openPop("breaks", breaksB));
		breaksB.addClass("opc-smd-breaks-button");
		// Session 8: the general index (headings with their pages, under one another).
		const indexB = this.button(this.bar, "list-tree", t("superMd.toc.button"), () => this.openIndex(indexB));
		indexB.addClass("opc-smd-toc-button");
		// Session 8: an annotation on the words chosen in the editor (or on the selected line).
		const noteB = this.button(this.bar, "message-square-plus", t("superMd.note.add"), () => this.annotate());
		noteB.addClass("opc-smd-note-button");
		// 23 Dec: how this note's tables and diagrams look.
		const convB = this.button(this.bar, "table-properties", t("superMd.conv.note"), () => this.openNoteConvOptions(convB));
		convB.addClass("opc-smd-conv-note-button");
		convB.toggleClass("is-active", !!this.inkFile.layout?.conv);
		navSpeedHost.mountChip?.(this.bar, "clickable-icon opc-smd-button");
		// Zoom: a tap shows one block and its sub-outline alone.
		this.bar.createDiv({ cls: "opc-smd-sep" });
		const zoomB = this.button(this.bar, "scan-search", t("superMd.zoom.tool"), () => this.setZoomTool(!this.zoomTool));
		zoomB.addClass("opc-smd-zoom-button");
		zoomB.toggleClass("is-active", this.zoomTool);
		if (this.roomAt >= 0) {
			const upB = this.button(this.bar, "corner-left-up", t("superMd.toPage.up"), () => this.leaveRoom());
			upB.addClass("opc-smd-room-up");
			upB.addClass("is-active");
		}
		if (this.zoomAnchor) {
			this.button(this.bar, "maximize-2", t("superMd.zoom.all"), () => this.zoomTo(null)).addClass("opc-smd-zoom-all");
			// How the zoomed line shows (23 Dec): its structure kept, as if alone, or as the note's title.
			const icon = { hide: "eye-off", alone: "indent-decrease", title: "heading-1" }[this.settings.zoomMode];
			const modeB = this.button(this.bar, icon, t("superMd.zoom.name"), () => {
				const { pop, close } = this.popAt(modeB, "opc-smd-zoom-mode-pop");
				this.popTitle(pop, t("superMd.zoom.name"), t("superMd.zoom.desc"));
				for (const m of ["hide", "alone", "title"] as const)
					this.choice(pop, t(`superMd.zoom.${m}`), `opc-smd-zoom-${m}`, this.settings.zoomMode === m, () => {
						close();
						this.setLook({ zoomMode: m });
					});
			});
			modeB.addClass("opc-smd-zoom-mode");
		}
	}

	/** The color in use is the highlighter's (the word marker too, when it highlights). */
	private hlInk(): boolean {
		const s = this.settings;
		return s.tool === "highlighter" || (s.tool === "marker" && s.markKind === "highlight");
	}

	private setInkColor(c: string): void {
		const s = this.settings;
		this.host.saveTool(this.hlInk() ? { hlColor: c } : { penColor: c, ...(s.tool === "text" || s.tool === "eraser" ? { tool: "pen" as const } : {}) });
		this.renderBar();
	}

	/** Keeps a color beside the ready ones (or lets it go). */
	private keepColor(c: string, keep: boolean): void {
		const key = this.hlInk() ? "hlSaved" : "penSaved";
		const list = this.settings[key].filter((x) => x.toLowerCase() !== c.toLowerCase());
		const ready: readonly string[] = this.hlInk() ? HL_COLORS : PEN_COLORS;
		this.host.saveTool({ [key]: keep && !ready.includes(c.toLowerCase()) ? [...list, c].slice(-24) : list });
		if (keep) this.setInkColor(c);
		else this.renderBar();
	}

	/** The ready colors and the kept ones, a tap each (`+`: another one, kept at once; the bin: lets go of the one in use). */
	private colorDots(at: HTMLElement, done: () => void = () => {}): void {
		const { t } = this.host;
		const s = this.settings;
		const hl = this.hlInk();
		const now = (hl ? s.hlColor : s.penColor).toLowerCase();
		const saved = hl ? s.hlSaved : s.penSaved;
		const ready = hl ? HL_COLORS : PEN_COLORS;
		const dot = (c: string, cls: string) => {
			const b = at.createEl("button", { cls: `opc-smd-dot ${cls}`, attr: { "aria-label": c } });
			b.style.setProperty("--opc-smd-swatch", c);
			b.toggleClass("is-active", c.toLowerCase() === now);
			navControl(b, () => {
				done();
				this.setInkColor(c);
			});
		};
		for (const c of ready) dot(c, "is-ready");
		if (saved.length) at.createDiv({ cls: "opc-smd-sep" });
		for (const c of saved) dot(c, "is-saved");
		const known = [...ready, ...saved].some((c) => c.toLowerCase() === now);
		// A color in use that is not kept yet: shown, a tap on the bookmark keeps it.
		if (!known) {
			dot(now, "is-loose");
			this.button(at, "bookmark-plus", t("superMd.color.keep"), () => {
				done();
				this.keepColor(now, true);
			}).addClass("opc-smd-color-keep");
		}
		const add = at.createEl("label", { cls: "clickable-icon opc-smd-color-add", attr: { "aria-label": t("superMd.color.add") } });
		setIcon(add, "plus");
		const input = add.createEl("input", { attr: { type: "color", "aria-label": t("superMd.color.add") } });
		input.value = /^#[0-9a-f]{6}$/i.test(now) ? now : "#1e1e1e";
		input.addEventListener("change", () => {
			done();
			this.keepColor(input.value, true);
		});
		if (saved.some((c) => c.toLowerCase() === now))
			this.button(at, "trash-2", t("superMd.color.forget"), () => {
				done();
				this.keepColor(now, false);
			}).addClass("opc-smd-color-forget");
	}

	private renderColors(): void {
		const on = ["pen", "highlighter", "marker"].includes(this.settings.tool);
		this.colorBar.empty();
		this.colorBar.toggleClass("is-hidden", !on);
		if (on) this.colorDots(this.colorBar);
	}

	/** A look setting changed from the bar: kept, and the sheets laid out again. */
	setLook(patch: Partial<SurfaceSettings>): void {
		this.commitEdit();
		this.host.saveTool(patch);
		this.renderBar();
		this.decorate();
		this.layout();
		if ("scale" in patch || "colors" in patch || "preset" in patch) this.refreshConvs();
	}

	/** The note's own layout changed (kept with its ink): laid out again. */
	setLayout(patch: Partial<NoteLayout>): void {
		this.commitEdit();
		this.inkFile.layout = { ...(this.inkFile.layout ?? {}), ...patch };
		this.saveInkSoon();
		this.paintFonts();
		this.layout();
		this.rowButton?.toggleClass("is-hidden", !this.three());
	}

	/** From the sheet in the middle of the view on: another format (null: as the note's). On the first sheet it is the note's own. */
	setPageFormat(patch: { landscape?: boolean; columns?: number } | null, sheet = this.middleSheet()): void {
		this.commitEdit();
		const first = this.flow.placed.findIndex((p) => p && p.sheet === sheet);
		if (first <= 0) {
			if (patch) this.setLayout(patch);
			return;
		}
		const lay = this.inkFile.layout ?? {};
		const a = blockAnchor(this.blocks, first) as { b: string; n: number; line: number };
		const pages = (lay.pages ?? []).filter((o) => resolveAnchor(this.blocks, o.a, (k) => !!this.views[k]) !== first);
		const old = (lay.pages ?? []).find((o) => resolveAnchor(this.blocks, o.a, (k) => !!this.views[k]) === first);
		if (patch) pages.push({ ...(old ?? {}), ...patch, a });
		this.inkFile.layout = { ...lay, pages };
		this.saveInkSoon();
		this.layout();
	}

	/** The sheet in the middle of the view. */
	middleSheet(): number {
		const { x, y, z } = this.cam;
		return this.sheetAt(x + this.el.clientWidth / 2 / z, y + this.el.clientHeight / 2 / z);
	}

	/** The format the sheet in the middle of the view has, and whether it is the note's own. */
	private pageFormatHere(): { landscape: boolean; columns: number; own: boolean } {
		const sheet = this.middleSheet();
		const info = this.flow.sheets[sheet];
		const f = info ? this.formatList[info.section] : undefined;
		return { landscape: !!f && f.width > f.height, columns: f?.columns ?? 1, own: !!info && info.section > 0 };
	}

	private rowButton: HTMLElement | null = null;

	/** The page's size: the paper sizes, or one's own in millimeters (the menu stays open). */
	private formatRows(row: HTMLElement): void {
		const { t } = this.host;
		const own = createDiv({ cls: "opc-smd-own-format" });
		row.after(own);
		const set = (patch: Partial<SurfaceSettings>) => {
			// "Text fits the screen" makes its own width: the page chosen here would not show.
			this.setLook({ ...patch, ...(this.settings.widthMode === "text" ? { widthMode: "fit" as const } : {}) });
			this.fitWidth();
			draw();
		};
		const draw = () => {
			const s = this.settings;
			row.empty();
			own.empty();
			for (const f of [...(Object.keys(PAPER_FORMATS) as (keyof typeof PAPER_FORMATS)[]), "custom" as const])
				this.choice(row, f === "custom" ? t("superMd.format.custom") : f, `opc-smd-format-${f}`, s.format === f, () => set({ format: f }));
			if (s.format !== "custom") return;
			for (const [key, label] of [["formatW", t("superMd.format.width")], ["formatH", t("superMd.format.height")]] as const) {
				const put = (v: number) => Number.isFinite(v) && set({ [key]: Math.round(Math.min(OWN_PAGE.max, Math.max(OWN_PAGE.min, v))) });
				const line = own.createDiv({ cls: "opc-smd-pop-row" });
				line.createSpan({ cls: "opc-smd-opt-label", text: label });
				this.button(line, "minus", `${label} −10`, () => put(this.settings[key] - 10)).addClass(`opc-smd-${key}-less`);
				const field = line.createEl("input", { cls: `opc-smd-${key}`, attr: { type: "number", inputmode: "numeric", min: String(OWN_PAGE.min), max: String(OWN_PAGE.max), "aria-label": label } });
				field.value = String(s[key]);
				field.addEventListener("change", () => put(Number(field.value)));
				this.button(line, "plus", `${label} +10`, () => put(this.settings[key] + 10)).addClass(`opc-smd-${key}-more`);
			}
		};
		draw();
	}

	/** 30 Dec: a line in the heading's color above every heading: in this note, in every note, how thick. */
	private openRulesPop(anchor: HTMLElement): void {
		const { t } = this.host;
		const { pop } = this.popAt(anchor, "opc-smd-rules-pop");
		const draw = () => {
			pop.empty();
			const on = this.rulesOn();
			const row = (title: string, info: string) => {
				this.popTitle(pop, title, info);
				return pop.createDiv({ cls: "opc-smd-pop-row" });
			};
			const set = (v: boolean) => {
				this.setLayout({ headRules: v });
				draw();
			};
			const mine = row(t("superMd.row.rules"), t("superMd.info.rowRules"));
			this.choice(mine, t("superMd.row.rulesOff"), "opc-smd-rules-off", !on, () => set(false));
			this.choice(mine, t("superMd.row.rulesOn"), "opc-smd-rules-on", on, () => set(true));
			const size = row(t("superMd.rules.size"), t("superMd.info.rulesSize"));
			for (const v of [1, 2, 3, 5, 8, 12])
				this.choice(size, String(v), `opc-smd-rules-size-${v}`, this.settings.ruleWidth === v, () => {
					this.setLook({ ruleWidth: v });
					if (!on) this.setLayout({ headRules: true });
					draw();
				});
			this.choice(pop, t("superMd.rules.all"), "opc-smd-rules-all", this.settings.headRules === on && this.inkFile.layout?.headRules === undefined, () => {
				if (this.inkFile.layout) {
					this.inkFile.layout = { ...this.inkFile.layout };
					delete this.inkFile.layout.headRules;
					this.saveInkSoon();
				}
				this.setLook({ headRules: on });
				draw();
			});
		};
		draw();
	}

	private openPop(kind: "color" | "size" | "indent" | "scale" | "page" | "width" | "margins" | "breaks" | "row" | "desk", anchor: HTMLElement): void {
		this.el.querySelector(".opc-smd-pop")?.remove();
		const pop = this.el.createDiv({ cls: "opc-smd-pop" });
		const r = anchor.getBoundingClientRect();
		const base = this.el.getBoundingClientRect();
		pop.style.left = `${r.left - base.left}px`;
		pop.style.top = `${r.bottom - base.top + 6}px`;
		const s = this.settings;
		const hl = s.tool === "highlighter";
		const keep = this.keepPop(pop, kind);
		const close = () => {
			keep();
			pop.remove();
			this.el.ownerDocument.removeEventListener("pointerdown", away, true);
		};
		const away = (e: PointerEvent) => {
			if (!pop.contains(e.target as Node) && e.target !== anchor && !anchor.contains(e.target as Node)) close();
		};
		this.el.ownerDocument.addEventListener("pointerdown", away, true);
		if (kind === "row") {
			const { t } = this.host;
			pop.addClass("is-list");
			const lay = this.inkFile.layout ?? {};
			const row = (title: string, info: string) => {
				this.popTitle(pop, title, info);
				return pop.createDiv({ cls: "opc-smd-pop-row" });
			};
			const choice = (parent: HTMLElement, label: string, on: boolean, run: () => void, cls: string) => {
				const b = parent.createEl("button", { cls: `opc-smd-choice ${cls}`, text: label });
				if (on) b.addClass("is-active");
				navControl(b, () => {
					close();
					run();
				});
			};
			const n = row(t("superMd.row.count"), t("superMd.info.rowCount"));
			for (const k of [2, 3, 4, 5]) choice(n, String(k), this.perRow() === k, () => {
				this.setLayout({ rowPages: k });
				this.fitWidth();
			}, `opc-smd-row-count-${k}`);
			const h = row(t("superMd.row.height"), t("superMd.info.rowHeight"));
			const now = lay.rowHeight ?? 1;
			for (const v of [0.5, 0.75, 1, 1.25, 1.5]) choice(h, `${Math.round(v * 100)} %`, Math.abs(now - v) < 0.01, () => this.setLayout({ rowHeight: v }), `opc-smd-row-height-${Math.round(v * 100)}`);
			const r = row(t("superMd.row.rules"), t("superMd.info.rowRules"));
			const rulesOn = this.rulesOn();
			choice(r, t("superMd.row.rulesOff"), !rulesOn, () => this.setLayout({ headRules: false }), "opc-smd-row-rules-off");
			choice(r, t("superMd.row.rulesOn"), rulesOn, () => this.setLayout({ headRules: true }), "opc-smd-row-rules-on");
			return;
		}
		if (kind === "page") {
			const { t } = this.host;
			pop.addClass("is-list");
			const lay = this.inkFile.layout ?? {};
			const docLand = lay.landscape ?? s.landscape;
			const docCols = lay.columns ?? s.columns;
			const book = lay.book ?? s.book;
			const across = this.across();
			const here = this.pageFormatHere();
			const row = (title: string, info: string) => {
				this.popTitle(pop, title, info);
				return pop.createDiv({ cls: "opc-smd-pop-row" });
			};
			const choice = (parent: HTMLElement, label: string, on: boolean, run: () => void, cls = "") => {
				const b = parent.createEl("button", { cls: `opc-smd-choice ${cls}`.trim(), text: label });
				if (on) b.addClass("is-active");
				navControl(b, () => {
					close();
					run();
				});
			};
			const cont = row(t("superMd.page.pages"), t("superMd.info.paged"));
			choice(cont, t("superMd.page.paged"), !s.continuous, () => this.setLook({ continuous: false }), "opc-smd-paged");
			choice(cont, t("superMd.page.continuous"), s.continuous, () => this.setLook({ continuous: true }), "opc-smd-continuous");
			this.formatRows(row(t("superMd.format.name"), t("superMd.info.format")));
			const note = row(t("superMd.page.note"), t("superMd.info.pageNote"));
			choice(note, t("superMd.page.portrait"), !docLand, () => this.setLayout({ landscape: false }), "opc-smd-doc-portrait");
			choice(note, t("superMd.page.landscape"), docLand, () => this.setLayout({ landscape: true }), "opc-smd-doc-landscape");
			const cols = row(t("superMd.page.columns"), t("superMd.info.pageColumns"));
			for (const n of [1, 2, 3]) choice(cols, String(n), docCols === n, () => this.setLayout({ columns: n }), `opc-smd-doc-cols-${n}`);
			const flow = row(t("superMd.page.flow"), t("superMd.info.pageFlow"));
			choice(flow, t("superMd.page.down"), !across && !this.three(), () => this.setLayout({ across: false, three: false }), "opc-smd-flow-down");
			choice(flow, t("superMd.page.across"), across, () => this.setLayout({ across: true, three: false }), "opc-smd-flow-across");
			choice(flow, t("superMd.page.three"), this.three(), () => {
				this.setLayout({ across: false, three: true });
				this.fitWidth();
			}, "opc-smd-flow-three");
			const rowH = row(t("superMd.page.bookRow"), t("superMd.info.bookRow"));
			const share = lay.bookRow ?? s.bookRow;
			for (const v of [1, 0.75, 0.5, 0.33]) choice(rowH, t(`superMd.page.row.${String(v).replace(".", "")}` as never), Math.abs(share - v) < 0.01, () => this.setLayout({ bookRow: v }), `opc-smd-book-row-${String(v).replace(".", "")}`);
			const bk = row(t("superMd.page.book"), t("superMd.info.book"));
			choice(bk, t("superMd.page.bookOff"), !book, () => this.setLayout({ book: false }), "opc-smd-book-off");
			choice(bk, t("superMd.page.bookOn"), book, () => this.setLayout({ book: true, ...(docCols < 2 ? { columns: 2 } : {}) }), "opc-smd-book-on");
			const pg = row(t("superMd.page.fromHere", { n: String(this.middleSheet() + 1) }), t("superMd.info.fromHere"));
			choice(pg, t("superMd.page.portrait"), here.own && !here.landscape, () => this.setPageFormat({ landscape: false }), "opc-smd-here-portrait");
			choice(pg, t("superMd.page.landscape"), here.own && here.landscape, () => this.setPageFormat({ landscape: true }), "opc-smd-here-landscape");
			const pc = pop.createDiv({ cls: "opc-smd-pop-row" });
			for (const n of [1, 2, 3]) choice(pc, t("superMd.page.cols", { n: String(n) }), here.own && here.columns === n, () => this.setPageFormat({ columns: n }), `opc-smd-here-cols-${n}`);
			if (here.own) choice(pop, t("superMd.page.asNote"), false, () => this.setPageFormat(null), "opc-smd-here-reset");
			const hop = row(t("superMd.colArrows.name"), t("superMd.colArrows.desc"));
			const arrowsOn = s.colArrows !== false;
			const animOn = s.colAnim !== false;
			choice(hop, t("superMd.colArrows.off"), !arrowsOn, () => this.setLook({ colArrows: false }), "opc-smd-col-arrows-off");
			choice(hop, t("superMd.colArrows.on"), arrowsOn && !animOn, () => this.setLook({ colArrows: true, colAnim: false }), "opc-smd-col-arrows-on");
			choice(hop, t("superMd.colArrows.anim"), arrowsOn && animOn, () => this.setLook({ colArrows: true, colAnim: true }), "opc-smd-col-arrows-anim");
			const just = row(t("superMd.page.align"), t("superMd.info.align"));
			choice(just, t("superMd.page.left"), !s.justify, () => this.setLook({ justify: false }), "opc-smd-align-left");
			choice(just, t("superMd.page.justify"), s.justify, () => this.setLook({ justify: true }), "opc-smd-align-justify");
			return;
		}
		if (kind === "width" || kind === "breaks") {
			const { t } = this.host;
			pop.addClass("is-list");
			const choice = (parent: HTMLElement, label: string, on: boolean, run: () => void, cls: string) => {
				const b = parent.createEl("button", { cls: `opc-smd-choice ${cls}`, text: label });
				if (on) b.addClass("is-active");
				navControl(b, () => {
					close();
					run();
				});
			};
			if (kind === "width") {
				this.popTitle(pop, t("superMd.widthMode.name"), t("superMd.widthMode.desc"));
				for (const m of ["fit", "text", "free"] as const)
					choice(pop, t(`superMd.width.${m}`), s.widthMode === m, () => {
						this.setLook({ widthMode: m });
						this.fitWidth();
					}, `opc-smd-width-${m}`);
				return;
			}
			const row = (title: string, info: string) => {
				this.popTitle(pop, title, info);
				return pop.createDiv({ cls: "opc-smd-pop-row" });
			};
			const text = row(t("superMd.breaks.text"), t("superMd.info.breaksText"));
			choice(text, t("superMd.breaks.split"), s.splitText, () => this.setLook({ splitText: true }), "opc-smd-split-text");
			choice(text, t("superMd.breaks.move"), !s.splitText, () => this.setLook({ splitText: false }), "opc-smd-move-text");
			const obj = row(t("superMd.breaks.objects"), t("superMd.info.breaksObjects"));
			choice(obj, t("superMd.breaks.split"), s.splitObjects === "split", () => this.setLook({ splitObjects: "split" }), "opc-smd-split-objects");
			choice(obj, t("superMd.breaks.move"), s.splitObjects === "move", () => this.setLook({ splitObjects: "move" }), "opc-smd-move-objects");
			const fill = row(t("superMd.breaks.fill"), t("superMd.info.breaksFill"));
			choice(fill, t("superMd.breaks.frame"), s.fillGaps, () => this.setLook({ fillGaps: true }), "opc-smd-fill-on");
			choice(fill, t("superMd.breaks.empty"), !s.fillGaps, () => this.setLook({ fillGaps: false }), "opc-smd-fill-off");
			pop.createDiv({ cls: "opc-smd-pop-note", text: t("superMd.breaks.pictures") });
			// 26 Dec: headings of a level start the next column or a new page (kept with the note).
			this.popTitle(pop, t("superMd.headStart.name"), t("superMd.info.headStart"));
			const levels = [...new Set(this.blocks.flatMap((b) => (b.kind === "heading" ? [b.level ?? 1] : [])))].sort() as (1 | 2 | 3 | 4 | 5 | 6)[];
			if (!levels.length) pop.createDiv({ cls: "opc-smd-pop-note", text: t("superMd.headStart.none") });
			const own = this.inkFile.layout?.headStart ?? {};
			for (const l of levels) {
				const line = pop.createDiv({ cls: "opc-smd-pop-row opc-smd-head-start" });
				line.createSpan({ cls: "opc-smd-opt-label", text: `H${l}` });
				for (const v of ["on", "column", "page"] as const)
					choice(line, t(`superMd.headStart.${v}`), (own[l] ?? "on") === v, () => {
						const next = { ...own };
						if (v === "on") delete next[l];
						else next[l] = v;
						this.setLayout({ headStart: Object.keys(next).length ? next : undefined });
						this.openPop("breaks", anchor);
					}, `opc-smd-head-start-${l}-${v}`);
			}
			return;
		}
		if (kind === "margins") {
			const { t } = this.host;
			pop.addClass("is-list");
			this.popTitle(pop, t("superMd.margins.button"), t("superMd.info.margins"));
			const rows: ["marginTop" | "marginBottom" | "margin", string, number][] = [
				["marginTop", t("superMd.margins.top"), 0],
				["marginBottom", t("superMd.margins.bottom"), 0],
				["margin", t("superMd.margins.sides"), 2],
			];
			for (const [key, label, min] of rows) {
				const r = pop.createDiv({ cls: `opc-smd-pop-row opc-smd-margin-${key}` });
				r.createSpan({ cls: "opc-smd-margin-name", text: label });
				const value = r.createSpan({ cls: "opc-smd-margin-value" });
				const show = () => value.setText(`${this.settings[key]} mm`);
				const step = (d: number) => {
					const next = Math.max(min, Math.min(40, this.settings[key] + d));
					if (next === this.settings[key]) return;
					this.setLook({ [key]: next } as Partial<SurfaceSettings>);
					show();
				};
				const less = r.createEl("button", { cls: "opc-smd-choice opc-smd-margin-less", text: "−", attr: { "aria-label": `${label} −` } });
				navControl(less, () => step(-2));
				r.appendChild(value);
				const more = r.createEl("button", { cls: "opc-smd-choice opc-smd-margin-more", text: "+", attr: { "aria-label": `${label} +` } });
				navControl(more, () => step(2));
				show();
			}
			return;
		}
		if (kind === "indent" || kind === "scale") {
			const { t } = this.host;
			const choices: [string, () => void, boolean][] =
				kind === "indent"
					? (["normal", "symbols", "off"] as const).map((m) => [t(`superMd.indent.${m}` as never), () => this.setLook({ indentMode: m }), s.indentMode === m])
					: [0.6, 0.8, 1, 1.2, 1.5, 2, 2.5].map((n) => [`×${n}`, () => this.setLook({ scale: n }), Math.abs(s.scale - n) < 0.001]);
			pop.addClass("is-list");
			this.popTitle(pop, t(kind === "indent" ? "superMd.indentMode.name" : "superMd.scale.name"), t(kind === "indent" ? "superMd.indentMode.desc" : "superMd.scale.desc"));
			for (const [label, run, on] of choices) {
				const b = pop.createEl("button", { cls: "opc-smd-choice", text: label });
				if (on) b.addClass("is-active");
				navControl(b, () => {
					close();
					run();
				});
			}
			return;
		}
		if (kind === "desk") {
			// 26 Dec: the color round the pages, to tell them apart.
			const { t } = this.host;
			this.popTitle(pop, t("superMd.desk.name"), t("superMd.desk.desc"));
			const set = (c: string) => {
				this.host.saveTool({ deskColor: c });
				this.paintDesk();
				this.renderBar();
			};
			const now = s.deskColor ?? "";
			for (const c of ["#000000", "#3b3b3b", "#7a7a7a", "#d6d6d6", "#1f3a5f", "#2d5a4c", "#5b3a6e", "#6b4a2b"]) {
				const dot = pop.createEl("button", { cls: "opc-smd-dot", attr: { "aria-label": c } });
				dot.style.setProperty("--opc-smd-swatch", c);
				dot.toggleClass("is-active", c === now);
				navControl(dot, () => {
					close();
					set(c);
				});
			}
			const any = pop.createEl("input", { cls: "opc-smd-desk-any", attr: { type: "color", "aria-label": t("superMd.color.any") } });
			any.value = now || "#3b3b3b";
			any.addEventListener("input", () => set(any.value));
			this.choice(pop, t("superMd.desk.theme"), "opc-smd-desk-theme", !now, () => {
				close();
				set("");
			});
			return;
		}
		if (kind === "color") {
			this.colorDots(pop, close);
		} else {
			for (const n of hl ? [8, 12, 16, 24, 32] : SIZES) {
				const dot = pop.createEl("button", { cls: "opc-smd-sizedot", attr: { "aria-label": String(n) } });
				dot.createDiv().style.setProperty("--opc-smd-dot", `${Math.min(22, Math.max(3, n * (hl ? 0.7 : 1.4)))}px`);
				if (n === (hl ? s.hlSize : s.penSize)) dot.addClass("is-active");
				navControl(dot, () => {
					this.host.saveTool(hl ? { hlSize: n } : { penSize: n });
					close();
					this.renderBar();
				});
			}
		}
	}

	/** Zoom buttons and the sheet number, bottom right. */
	private renderNav(): void {
		const { t } = this.host;
		this.button(this.nav, "zoom-out", t("superMd.zoomOut"), () => this.zoomAt(1 / 1.6, this.el.clientWidth / 2, this.el.clientHeight / 2));
		this.button(this.nav, "scan", t("superMd.fitWidth"), () => this.fitWidth());
		this.button(this.nav, "zoom-in", t("superMd.zoomIn"), () => this.zoomAt(1.6, this.el.clientWidth / 2, this.el.clientHeight / 2));
		this.nav.appendChild(this.pageLabel);
	}

	/** Settings changed: draw again. */
	refresh(): void {
		this.paintDesk();
		this.linkIndex = null;
		this.linkVersion++;
		this.renderBar();
		this.decorate();
		this.layout();
		this.refreshConvs();
	}

	/** For tests: the blocks as laid out. */
	debugLayout(): { sheets: number; placed: ({ sheet: number; x: number; y: number; w: number; h: number } | null)[]; strokes: number } {
		return { sheets: this.flow.sheets.length, placed: this.flow.placed.map((p) => (p ? { ...p } : null)), strokes: this.inkFile.strokes.length };
	}

	/** For tests: the word marks and where they are drawn (view px). */
	debugMarks(): { kind: string; q: string; rects: { x: number; y: number; w: number; h: number }[] }[] {
		const { x, y, z } = this.cam;
		return [...this.markGeo].map(([m, rects]) => ({ kind: m.kind, q: m.q, rects: rects.map((r) => ({ x: (r.x - x) * z, y: (r.y - y) * z, w: r.w * z, h: r.h * z })) }));
	}

	/** For tests: where a stroke starts now (view px). */
	debugStrokeAt(id: string): { x: number; y: number } | null {
		const s = this.inkFile.strokes.find((k) => k.id === id);
		const o = s ? this.origin(s) : null;
		if (!s || !o) return null;
		const pts = unpack(s.pts);
		return { x: (o.x + (pts[0]?.x ?? 0) * o.k - this.cam.x) * this.cam.z, y: (o.y + (pts[0]?.y ?? 0) * o.k - this.cam.y) * this.cam.z };
	}

	/** Where a block is on screen (view px), for tests and the tutorial. */
	blockRect(index: number): { x: number; y: number; w: number; h: number } | null {
		const node = this.nodeOf(index);
		if (node && node.isConnected) {
			const r = node.getBoundingClientRect();
			const base = this.el.getBoundingClientRect();
			return { x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height };
		}
		const p = this.flow.placed[index];
		if (!p) return null;
		const { x, y, z } = this.cam;
		const at = this.pos[p.sheet] ?? { x: 0, y: 0 };
		const side = this.views[index]?.side ?? 0;
		return { x: (at.x + p.x - side - x) * z, y: (at.y + p.y - y) * z, w: p.w * z, h: p.h * z };
	}
}

/** A block's text without trailing blank space (an empty block stays as it is). */
const trimEnd = (value: string): string => value.replace(/\s+$/, "") || value;

/** The note with a new paragraph at `line`, a blank line on each side. */
export function insertParagraph(note: string, line: number, value: string): string {
	const { lines, eol } = splitLines(note);
	const before = lines.slice(0, line);
	const after = lines.slice(line);
	while (before.length && !before[before.length - 1]!.trim()) before.pop();
	while (after.length && !after[0]!.trim()) after.shift();
	return [...before, ...(before.length ? [""] : []), ...value.split(/\r?\n/), ...(after.length ? ["", ...after] : [""])].join(eol);
}

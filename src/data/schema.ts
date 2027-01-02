/**
 * The "x-opc" extra-data schema, stored on nodes, edges and the canvas root.
 * See docs/SCHEMA.md for the rationale. Bump SCHEMA_VERSION and add a migration in
 * migrations/ whenever a stored shape changes incompatibly.
 */
import type { EdgeSide } from "./json-canvas";
import type { SchemaShape } from "./schema-shapes";

export const SCHEMA_KEY = "x-opc";
export const SCHEMA_VERSION = 1;

export const DIRECTIONS = ["ltr", "rtl", "auto"] as const;
export type Direction = (typeof DIRECTIONS)[number];

export const NODE_KINDS = ["sticky", "shape", "line", "ink", "text", "guide"] as const;
export type NodeKind = (typeof NODE_KINDS)[number];

export const FLOWCHART_SHAPES = [
	"terminal",
	"process",
	"decision",
	"input-output",
	"on-page-reference",
	"predefined-process",
	"document",
	"database",
	"pill",
] as const;
export type FlowchartShape = (typeof FLOWCHART_SHAPES)[number];

/** Standalone shapes (section D #2). Lines and arrows are kind "line", not shapes. */
export const STANDALONE_SHAPES = [
	"rectangle",
	"rounded-rectangle",
	"ellipse",
	"diamond",
	"triangle",
	"parallelogram",
	"trapezoid",
	"pentagon",
	"hexagon",
	"octagon",
	"star",
	"cross",
	"heart",
	"cylinder",
	"cloud",
	"speech-bubble",
	"callout",
	"block-arrow-left",
	"block-arrow-right",
	"block-arrow-up",
	"block-arrow-down",
	"block-arrow-double",
] as const;
export type StandaloneShape = (typeof STANDALONE_SHAPES)[number];
export type ShapeName = FlowchartShape | StandaloneShape;
export const SHAPES: readonly ShapeName[] = [...FLOWCHART_SHAPES, ...STANDALONE_SHAPES];

export const BORDER_STYLES = ["solid", "dotted", "dashed", "none"] as const;
export type BorderStyle = (typeof BORDER_STYLES)[number];

/** Logical alignment: "start" is left in LTR and right in RTL. */
export const TEXT_ALIGNS = ["start", "center", "end", "justify"] as const;
export type TextAlign = (typeof TEXT_ALIGNS)[number];

export const VERTICAL_ALIGNS = ["top", "middle", "bottom"] as const;
export type VerticalAlign = (typeof VERTICAL_ALIGNS)[number];
/** Smallest and largest text size of a card, in pixels. */
export const CARD_FONT_MIN = 6;
export const CARD_FONT_MAX = 200;

export const ARROW_STYLES = [
	"triangle",
	"triangle-outline",
	"halved-triangle",
	"thin-triangle",
	"diamond",
	"diamond-outline",
	"circle",
	"circle-outline",
	"blunted",
	"none",
] as const;
export type ArrowStyle = (typeof ARROW_STYLES)[number];

export const EDGE_PATH_STYLES = ["solid", "dotted", "short-dashed", "long-dashed"] as const;
export type EdgePathStyle = (typeof EDGE_PATH_STYLES)[number];

export const EDGE_ROUTES = ["bezier", "straight", "orthogonal", "astar"] as const;
export type EdgeRoute = (typeof EDGE_ROUTES)[number];

export const EDGE_SIDES = ["top", "right", "bottom", "left"] as const satisfies readonly EdgeSide[];

/** How a mind map is arranged (auto layout); "right"/"left" are logical (mirrored in RTL). */
/** Infinite mind map layouts: one way, both sides, above and below, compact (pseudo-radial). */
export const IMAP_SECTORS = ["off", "light", "medium", "strong"] as const;
export const IMAP_SHAPES = ["right", "left", "down", "up", "both", "vertical", "compact", "fishbone-right", "fishbone-left", "timeline", "timeline-h", "outline", "radial", "organic", "fan", "shelves", "org", "chain-down", "chain-right", "chain-left", "snake", "table", "mix"] as const;

/** One way to show a saved view: its branch's layout and whether it is shown alone or only the rest hidden. */
export interface ImapViewLook {
	name?: string;
	shape?: (typeof IMAP_SHAPES)[number];
	mode?: "alone" | "hide";
}

/** A saved view of the infinite mind map: a card's branch shown alone, in one or more ways (`look` = the one used last). */
export interface ImapView {
	id: string;
	card: string;
	name?: string;
	looks?: ImapViewLook[];
	look?: number;
}

/** Infinite mind map: how a card can also show its children inside itself. */
export const IMAP_KIDS_SHOW = ["table", "grid"] as const;

export const MAP_LAYOUTS = ["right", "left", "down", "up", "balanced", "radial", "condensed", "layered-right", "layered-left", "layered-down", "layered-up", "grid"] as const;
export type MapLayout = (typeof MAP_LAYOUTS)[number];

export const STROKE_TOOLS = ["pen", "pencil", "marker", "highlighter", "fountain", "ballpoint"] as const;
export type StrokeTool = (typeof STROKE_TOOLS)[number];

export type Point = [x: number, y: number];

/** Where an end of a free line attaches. Without `side` the end floats to the nearest side. */
/** A dividing line in a frame or group: from (x1, y1) to (x2, y2), as fractions (0–1) of its box. */
export interface PaperDivider {
	x1: number;
	y1: number;
	x2: number;
	y2: number;
}

export interface Attach {
	node: string;
	side?: EdgeSide;
}

export interface LineData {
	/** Polyline points relative to the node's x/y. At least two. */
	points: Point[];
	from?: Attach;
	to?: Attach;
	startArrow?: ArrowStyle;
	endArrow?: ArrowStyle;
}

/** An infinite line (kind "guide"): horizontal lines run along x, vertical ones along y. */
export interface GuideData {
	/** The nearest of horizontal / vertical; the whole direction when `angle` is absent. */
	axis: "h" | "v";
	/** Degrees clockwise from horizontal, in [0, 180). Absent: 0 for "h", 90 for "v". */
	angle?: number;
	/** Line thickness in canvas pixels. */
	width: number;
}

export interface StickyData {
	author?: string;
	/** Unix ms. */
	created?: number;
	footer?: boolean;
}

/** Normalized (0–1) crop rectangle of an image node. Non-destructive. */
export interface CropRect {
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface KanbanBinding {
	key: string;
	value: string;
}

/** Filter of a query group (Phase 7). Every present criterion must match. */
export interface QuerySpec {
	tags?: string[];
	folder?: string;
	properties?: { key: string; value?: string }[];
	linksTo?: string[];
	auto?: boolean;
}

export interface Stroke {
	id: string;
	tool: StrokeTool;
	color: string;
	size: number;
	opacity?: number;
	smoothing?: number;
	locked?: boolean;
	/** Drawn without pressure sensitivity: the same width all along. */
	uniform?: boolean;
	/** Pencil with grain: side of one point of the paper, stored units. Absent: the plain pencil of older drawings. */
	grain?: number;
	/** Drawn as dashes or dots, as long and as far apart as the width asks. */
	dash?: "dash" | "dot";
	/** Flat [x, y, pressure, x, y, pressure, …] relative to the carrier node, rounded. */
	pts: number[];
	/** Optional flat [tiltX, tiltY, …], one pair per point. */
	tilt?: number[];
	/** Handwriting shown as typed words: `pts` is then only the box of the words. */
	typed?: TypedWords;
	/** Handwriting neatened: how to put this stroke back as it was written. */
	neat?: NeatMove;
}

/** Words shown in a font in place of the handwriting they come from, which is kept. */
export interface TypedWords {
	text: string;
	/** A font of the plugin's list (drawing/typed.ts), or a font's own name. */
	font: string;
	bold?: boolean;
	/** `text` is a formula, in a small part of LaTeX (geometry/math.ts). */
	math?: boolean;
	/** The words' box when they were made [left, top, right, bottom], stored units: the handwriting follows the box. */
	at: number[];
	/** The handwriting, in the units it had then. */
	was: Stroke[];
}

/** The written stroke is the one shown turned by `turn` and sized by `k` about its first point, then moved by `off`. */
export interface NeatMove {
	turn: number;
	k: number;
	off: Point;
	/** The shown stroke's extent then: `off` grows with it. */
	len: number;
}

/** Tags on some handwriting. */
export interface InkTagged {
	tags: string[];
	ids: string[];
}

/** What some handwriting says, for searching. */
export interface InkWords {
	/** Its strokes. */
	ids: string[];
	text: string;
	/** As the second language reads it. */
	alt?: string;
	/** Written by the person, not read by a machine. */
	own?: boolean;
}

export interface OpcRoot {
	v: number;
	frontmatter?: Record<string, unknown>;
	dir?: Direction;
	presentation?: PresentationInfo;
	frameOrder?: string[];
	/** Layers, bottom to top. Absent: one implicit layer holding everything. */
	layers?: LayerInfo[];
	/** The layer new items go to; absent or unknown: the bottom layer. */
	activeLayer?: string;
	/** Root card id → the auto layout last applied to its map (Markdown round trip re-applies it). */
	mapLayouts?: Record<string, MapLayout>;
	/** Infinite mind map: this map's layout (absent = the one in the settings). See infinite-map/layout.ts. */
	imapShape?: (typeof IMAP_SHAPES)[number];
	/** Infinite mind map: each level's size against the level above, for cards without a size of their own (absent = 1). */
	imapRatio?: number;
	/** Infinite mind map: each generation's own size against its mother's, from the first under the start; the last goes on for deeper ones. Wins over `imapRatio`. */
	imapLevels?: number[];
	/** Infinite mind map, organic layout: how strongly whole branches shrink round their card, to be opened by zooming (absent = "medium"). */
	imapSectors?: (typeof IMAP_SECTORS)[number];
	/** Infinite mind map: saved views (a branch shown alone), in the order saved. See infinite-map/views.ts. */
	imapViews?: ImapView[];
	/** Pages: parts of the board shown one at a time (nodes carry `page`). */
	pages?: PageInfo[];
	/** What the handwriting says (ink-words): one entry a line, or lassoed words. */
	inkWords?: InkWords[];
	/** Words the person added so this note is found by them, one a line. */
	inkData?: string;
	/** Tags of the whole note (no "#"; "a/b" for one inside another). */
	inkTags?: string[];
	/** Tags of lassoed strokes. */
	inkTagged?: InkTagged[];
	/** Page index cards: text cards that list every page and its subpages as links, kept up to date. */
	pageIndexCards?: string[];
	/** Parent card id → its children's ids in outline order (sibling order kept by every layout). */
	childOrder?: Record<string, string[]>;
	/**
	 * Table of contents, free arrangement: parent card id (or "page:<page id>", "page:" for the
	 * main page's top level) → how its children's cells are arranged and grouped.
	 */
	tocLayouts?: Record<string, TocArrangement>;
	/**
	 * Table of contents (Lyndilsaid Extension): level key (as in `tocLayouts`) → the frame each
	 * cell's row is shown in, when the level is split into several frames (frame 0 is left out).
	 */
	tocFrames?: Record<string, Record<string, number>>;
	/**
	 * Table of contents: the look of each separator (a bar or an arrow placed among the cells; its
	 * cell in an arrangement is "sep:<id>"). Separators have no place in the hierarchy.
	 */
	tocSeparators?: Record<string, TocSeparator>;
	/** Table of contents: the layout is locked (cells and groups can't be moved; reading, tools and navigating still work). */
	tocLocked?: boolean;
	/** Drawing embeds: SVG file path (in the vault) → the drawings it shows; written again when they change. */
	inkEmbeds?: Record<string, string[]>;
	/** Page format: the board shows sheets of this paper size (absent: the infinite canvas). */
	paper?: PaperSpec;
	/** Infinite paper: this canvas opens straight in the Infinite paper (its own view). */
	paperView?: boolean;
	/** Infinite paper: bookmarks (a named place and zoom), in folders ("a/b" paths, absent = top). */
	paperMarks?: PaperMark[];
	/** Infinite paper: frames and groups collapsed (their ids: "card#2" for a frame, the grid's group id). */
	paperFolded?: string[];
	/**
	 * Grid pages (23 Dec, session 14): a card's grid (it and its children) placed on sheets or an
	 * endless page, by the card it is the grid of. `x`/`y`: its top left in page px (sheets stacked
	 * from the top, a gap between them); `inside`: shown inside its mother's grid; `scale`/`border`:
	 * its own look (absent: its mother grid's). `mode`: on sheets (default) or one endless page.
	 * `paper`: the sheets' size and look (absent: plain A4). Handwriting on the sheets is ink on the
	 * private page "~grid-pages" (pages/api.ts), placed in page px.
	 */
	gridPages?: GridPagesData;
	/** Rooms of the 3D view: for each room (a card with children, "*" = the hall of several first cards), its 4 walls' cards in order. */
	rooms?: Record<string, string[][]>;
	/** Furnished rooms of the 3D view: which object, furniture and kind of room each card has, 9 letters a card (space-3d/loci.ts). */
	loci?: string;
	/** Infinite paper: frames and groups made bigger by hand (room added right and below, in their cards' units). */
	paperBoxGrow?: Record<string, { w: number; h: number }>;
	/** Infinite paper: lines dividing a frame or group (its id), drawn in its border's look; ends as fractions of its box. */
	paperDividers?: Record<string, PaperDivider[]>;
	/** Schema mode: boxes, bars and signs drawn (or placed) on the infinite paper that give its cards a hierarchy. */
	schema?: SchemaShape[];
}

/** A point of the Infinite paper and the zoom it is seen at. */
export interface PaperPlace {
	cx: number;
	cy: number;
	z: number;
	/** The nested frame that cx, cy and z are in; absent: the board. */
	f?: string;
	page?: string;
}

export interface PaperMark {
	id: string;
	name: string;
	cx: number;
	cy: number;
	z: number;
	/** The nested frame (see OpcNode.inkFrame) that cx, cy and z are in; absent: the board. */
	f?: string;
	/** The page (Pages) it is on; absent = the main page. */
	page?: string;
	folder?: string;
	/** A line of the note's contents, and how deep it is (1 = a chapter). Absent: a bookmark. */
	level?: number;
}

export const PAPER_PATTERNS = ["grid", "lines", "dots"] as const;

/** Tables a card can show of other cards: by levels, or one column per branch. */
export const CARD_REP_KINDS = ["table", "columns"] as const;

/** A table card tied to cards: when they change the table follows; text typed in a cell goes back to its card. */
export interface CardRep {
	kind: (typeof CARD_REP_KINDS)[number];
	/** The cards shown (their children added later are shown too). */
	ids: string[];
	/** Which card each cell shows ("" = none), row 0 the header. */
	cells: string[][];
	/** The card shown as the table's title, above it. */
	cap?: string;
	/** The table as last written (to tell what was typed in it). */
	last: string;
}
export type PaperPattern = (typeof PAPER_PATTERNS)[number];

export const PAPER_FORMAT_IDS = ["A3", "A4", "A5", "Letter", "Legal", "custom"] as const;
export type PaperFormatId = (typeof PAPER_FORMAT_IDS)[number];

/** A page format and where its sheets are. */
export interface PaperSpec {
	format: PaperFormatId;
	landscape?: boolean;
	/** Custom size in millimetres. */
	width?: number;
	height?: number;
	/** Each page of the canvas ("" = the main page) → its stack of sheets: top-left and sheets added by hand. */
	stacks?: Record<string, { x: number; y: number; count?: number }>;
	/** Infinite paper: one sheet at a time (the view stays on the sheet, turned like pages). */
	single?: boolean;
	/** Infinite paper: around the sheets is paper without limits too (ink is not cut at their edges). */
	free?: boolean;
	/** The sheets' ruling (5 mm apart); absent = plain. */
	pattern?: PaperPattern;
	/** Colors (#rrggbb) of the desk around the sheets (Infinite paper) and of the ruling; absent = from the theme. */
	desk?: string;
	ruleColor?: string;
	/** Ruling line width (px on screen, 0.5–6) and gap between lines in millimetres (2–30; absent = 5, lines 7.5). */
	ruleWidth?: number;
	ruleGap?: number;
}

/**
 * A cell (the card id), or cells side by side ("row") or one under another ("col"). A split with
 * `group` is a sub-group: its cells inside an outline of their own, inside the block's group.
 */
export type TocTree = string | TocSplit;

export interface TocSplit {
	dir: "row" | "col";
	items: TocTree[];
	group?: TocSubGroup;
}

export const TOC_LINES = ["solid", "dashed", "dotted"] as const;
export type TocLine = (typeof TOC_LINES)[number];

/** How a group's or sub-group's outline looks; absent fields use the settings' defaults. */
export interface TocGroupStyle {
	/** A canvas color "1"–"6", a theme's extra color "7"–"32", or "#rrggbb". */
	color?: string;
	/** Outline thickness in px. */
	width?: number;
	line?: TocLine;
	/** Corner radius in px. */
	radius?: number;
	/**
	 * The card that names the group (Lyndilsaid Extension): a real card of the map whose children
	 * are the group's cells, so the group is a level of the hierarchy in every view (a line of the
	 * Markdown outline, a card in the column view and on the board).
	 */
	card?: string;
	/**
	 * No group: only cards that share one cell (no outline, color or name of their own); a drop on the
	 * "make a group" sign turns it into one.
	 */
	plain?: boolean;
	/** The color was picked by hand (a level's preset in the settings does not replace it). */
	colorSet?: boolean;
}

/** A sub-group's id and outline. */
export interface TocSubGroup extends TocGroupStyle {
	id: string;
}

/** A cell of the table of contents' grid: one card, or a cell group (with its outline; groups only). */
export interface TocBlock extends TocGroupStyle {
	id: string;
	tree: TocTree;
	/**
	 * Cells placed beside or below each other without forming a group (no outline): short cells
	 * stacked next to a tall one instead of leaving a gap in a rigid row.
	 */
	stack?: boolean;
}

/** A separator of the table of contents: a bar across where it stands, or an arrow along it. */
export interface TocSeparator {
	/** An arrow (pointing along the row or column it stands in) instead of a bar. */
	arrow?: boolean;
	/** The arrow points back (left or up). */
	reverse?: boolean;
	/** A bar across the whole frame (else it stops where the row or column it stands in ends). */
	full?: boolean;
	/** A canvas color "1"–"32", or "#rrggbb"; absent: the text color. */
	color?: string;
	/** Thickness in px. */
	width?: number;
	line?: TocLine;
}

/** Grid pages of a canvas (see OpcRoot.gridPages). */
export interface GridPagesData {
	mode?: "sheets" | "endless";
	grids: Record<string, GridPlace>;
	paper?: PaperSpec;
	/** How the grids were last split into sheets, to take it up again. */
	split?: GridSplit;
	/** The whole map on one endless page: which way it goes, and the places once some were changed by hand (absent: all by itself). */
	map?: { flow?: GridFlow; grids?: Record<string, GridPlace> };
	/** Every grid of the map is on the sheets: one that comes later finds a place there (absent: when they were split). */
	all?: boolean;
	saved?: SavedGridView[];
}

/** A saved view of the grid pages: pages of its own, over the same cards. */
export interface SavedGridView extends Omit<GridPagesData, "saved"> {
	id: string;
	name: string;
	/** It opens on the whole map (else on its sheets). */
	whole?: boolean;
}

/** Which way the children's grids go from their mother's ("both": right and down, filling the page; "around": round her right side, as close as can be). */
export type GridFlow = "right" | "around" | "star" | "both" | "down" | "sides" | "left" | "up";

/** A cut line: down at x = `at`, or across at y = `at`, through the areas it was drawn over. */
export interface GridCut {
	dir: "row" | "col";
	at: number;
	from: number;
	to: number;
}

export interface GridSplit {
	kind: "auto" | "hand";
	/** By itself: how many sheets (0: as needed), the grids' size in %, children under their mother too. */
	count?: number;
	size?: number;
	both?: boolean;
	/** Along lines: over the map laid out this way, and what is too big for a sheet keeps its size. */
	flow?: GridFlow;
	cuts?: GridCut[];
	real?: boolean;
}

/** The rows of the table of contents' grid, each a list of cells and cell groups. */
export interface GridPlace {
	x: number;
	y: number;
	inside?: boolean;
	/** Text size of earlier versions (cards now show at their own size). */
	font?: number;
	border?: number;
	/** How big the grid is drawn (1 = its cards at their size on the board). */
	scale?: number;
	/** Inside its mother's cell: its size there, next to its mother grid's (absent: 1). */
	fit?: number;
	/** On another sheet than its mother: the side of her sheet its connector leaves through (absent: the right one). */
	via?: SheetSide;
}

export type SheetSide = "right" | "bottom" | "left" | "top";

export interface TocArrangement {
	rows: TocBlock[][];
}

/** A page made from a branch: `anchor` stays in the parent page and leads to `root`. */
export interface PageInfo {
	id: string;
	/** The card left in the parent page (the break point). */
	anchor: string;
	/** The page's root card (a copy of the anchor that holds the branch). */
	root: string;
	/** The page the anchor is on; absent: the main page. */
	parent?: string;
}

/** How a step of a presentation by layers changes what is shown. */
export const LAYER_REVEALS = ["accumulate", "replace"] as const;
export type LayerReveal = (typeof LAYER_REVEALS)[number];

/** Where a step of a presentation by layers moves the view: nowhere, to the layer's cards, to everything presented. */
export const LAYER_CAMERAS = ["keep", "layer", "canvas"] as const;
export type LayerCamera = (typeof LAYER_CAMERAS)[number];

/** One step of a presentation by layers: the layer it reveals; absent fields use the sequence's. */
export interface LayerStepInfo {
	layer: string;
	reveal?: LayerReveal;
	camera?: LayerCamera;
}

/** A presentation by layers: layers revealed one step at a time. */
export interface LayerSequence {
	/** In order; absent or empty: every layer, bottom to top. */
	steps?: LayerStepInfo[];
	/** Default "accumulate". */
	reveal?: LayerReveal;
	/** Default "canvas". */
	camera?: LayerCamera;
	/** Layers shown all the time (a background, a title). */
	base?: string[];
}

export interface PresentationInfo {
	start?: string;
	last?: string;
	layers?: LayerSequence;
}

export interface LayerInfo {
	id: string;
	name: string;
	hidden?: boolean;
	locked?: boolean;
}

/** Fonts a card's text can take besides the canvas's own. */
export const CARD_FONTS = ["hand", "serif", "sans", "mono"] as const;
/** Font weights a card can take, thin (100) to black (900); 400 is the regular weight. */
export const FONT_WEIGHTS = [100, 200, 300, 400, 500, 600, 700, 800, 900] as const;
export type CardFont = (typeof CARD_FONTS)[number];
/** A font family name that is safe to put in CSS: letters, digits, spaces, dashes, dots. */
export const FONT_FAMILY = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,79}$/u;

/** A note on the Infinite paper: on handwriting (`ink`), or set at a point. */
/** A recording on the paper; the card's text links to its file. */
export interface InkSound {
	/** How long it is (s). */
	len: number;
	/** The strokes written while it was recorded: id → the second it landed. */
	said?: Record<string, number>;
}

export interface InkNote {
	/** The strokes it is on (their ids, whatever drawing holds them). Absent: a sticky note. */
	ink?: string[];
	/** False: no ring round the strokes. */
	ring?: boolean;
	/** Its page of plain text (Markdown). */
	text?: string;
	/** The ruling of its own paper. */
	paper?: PaperPattern;
	/** No note of its own: a link to another note of the vault, the one in the card's text ("[[Name]]"). */
	link?: boolean;
	/** With `link`: the place it leads to, in that note, or in this one when the card's text links to none. */
	place?: PaperPlace;
	/** With `place`: arrives at the zoom of the moment, not at the one kept. */
	keepZoom?: boolean;
	/** With `place`: the card of the link's other end (in its own note). */
	twin?: string;
	/** With `link`: a recording, played where it is. */
	sound?: InkSound;
}

export interface OpcNode {
	kind?: NodeKind;
	shape?: ShapeName;
	border?: BorderStyle;
	/** Border thickness in px; without it the theme's. */
	borderWidth?: number;
	/** Border color: a canvas color "1"–"32" or "#rrggbb"; without it the card's color. */
	borderColor?: string;
	/**
	 * Background color, apart from the card's color (which colors its border): a canvas color
	 * "1"–"32" or "#rrggbb". Shown on the board, in the grid and in the columns.
	 */
	background?: string;
	/** The background was given by "backgrounds by hierarchy" (it may change with the map); a picked one never does. */
	autoBackground?: boolean;
	align?: TextAlign;
	/** Vertical text position; without it text sits at the top (stickies: middle). */
	valign?: VerticalAlign;
	/** Text size of the card in pixels; without it the canvas's own size. */
	fontSize?: number;
	/** The card's font: handwriting, serif, sans-serif or monospace; without it the canvas's own font. */
	font?: CardFont;
	/** A font family of the system by name (the font list); wins over `font`. */
	fontFamily?: string;
	/** How thick the card's letters are: 100 (thin) to 900 (black); without it the font's regular. */
	fontWeight?: number;
	/** A header card: a heading in the Markdown note. 0 = automatic level, 1–6 = its own level, -1 = never (wins over the automatic header rules). */
	header?: number;
	dir?: Direction;
	/** Grow and shrink in height to fit the text. */
	autoResize?: boolean;
	/** Grow and shrink in width to fit the longest line (lines don't wrap). */
	autoWidth?: boolean;
	/** Width fits the text up to a maximum (then lines wrap); height follows. */
	autoFit?: boolean;
	/** With `autoWidth`: stops growing at the auto-resize maximum width, then lines wrap. */
	autoWrap?: boolean;
	/** The card was resized by hand: "Fit text (soft)" leaves its size alone. */
	sizedByHand?: boolean;
	/** Ink carriers: the card the strokes were drawn on; the ink moves, copies and deletes with it. */
	anchor?: string;
	/**
	 * A text card written on by hand: how wide its lines of text were (`text`, px of the card's own
	 * content) at card width `card`, so the words stay under the strokes when styles or borders change.
	 */
	inkText?: { card: number; text: number };
	/** A card made to hold a drawing ("Embed into a new card"): the ink stuck to it stretches when it is resized. */
	drawingCard?: boolean;
	/** A page link made as a sign (Infinite paper): only a link, shown as a small round link icon with its name. */
	linkSign?: boolean;
	/**
	 * Infinite paper: a page link sign set on a sheet's edge (a connector or cards went past it):
	 * "side:along:sheet" (along 0 to 1, sheet its index on the page). Auto layout puts it back there.
	 */
	edgeAt?: string;
	/** Infinite paper: ink of a card's own inner paper (drawn from inside it); seen from outside only within that card. */
	innerOf?: string;
	/** Infinite paper: this card (a page link's card) holds a paper of its own, its page, shown inside it. */
	paperCard?: boolean;
	/** Infinite paper: this page link is a note, its page the note's own paper (notes.ts). */
	inkNote?: InkNote;
	/** Infinite paper: a copy of a card of another page (id), where a connector went on to this page; hidden in the map of all pages. */
	ghostOf?: string;
	/** Infinite paper: with ghostOf, a copy of the mother card (ghostOf) beside her children, outside the hierarchy (it shows which card of a group they belong to). */
	motherCopy?: boolean;
	/** The card's background: squares, lines or dots, like the paper's sheets (absent = plain). */
	cardPattern?: PaperPattern;
	/** Infinite paper: this card shows other cards as a table, tied to them (see infinite-paper/represent.ts). */
	rep?: CardRep;
	locked?: boolean;
	breakpoint?: number;
	collapsed?: boolean;
	styles?: Record<string, string>;
	fill?: string;
	stroke?: string;
	strokeWidth?: number;
	opacity?: number;
	rotation?: number;
	line?: LineData;
	sticky?: StickyData;
	crop?: CropRect;
	/** Left by PDF annotation (docs/REMOVED.md): kept, so putting it back finds its pages. */
	pdf?: { pinned: boolean };
	portal?: { open: boolean };
	kanban?: KanbanBinding;
	query?: QuerySpec;
	queryOwner?: string;
	strokes?: Stroke[];
	/**
	 * Ink drawn at another zoom (Infinite paper): board units per stored unit. Points and widths
	 * of `strokes` are multiplied by it. Absent: 1.
	 */
	inkScale?: number;
	/**
	 * Where the strokes' origin is, from the card's top-left corner (board units, below one).
	 * The core keeps cards at whole positions; ink drawn deep in the zoom keeps its exact place
	 * here. Absent: the corner itself.
	 */
	inkOffset?: Point;
	/**
	 * Ink drawn deep in the Infinite paper's zoom: the nested frame its units belong to ("i,j/i,j/…",
	 * each level 65536 times finer than the one above). Then `inkOffset` is the strokes' origin in
	 * that frame (not from the card's corner) and `inkScale` is frame units per stored unit; the
	 * card's own box on the board is only approximate.
	 */
	inkFrame?: string;
	/**
	 * With `inkFrame`: the card's corner on the board when the ink was stored. A card moved on the
	 * board since moves its ink by as much.
	 */
	inkAt?: Point;
	/**
	 * A card made or moved deep in the Infinite paper: the nested frame it is placed in (as
	 * `inkFrame`), its top-left corner there (`cardPos`), and its corner on the board when that was
	 * stored (`cardAt`; a card moved on the board since moves by as much). The board box is approximate.
	 */
	cardFrame?: string;
	cardPos?: Point;
	cardAt?: Point;
	/** Its exact size in `cardFrame`, and the board size it had then (the board rounds: deep down that is 0). */
	cardSize?: [width: number, height: number, boardWidth: number, boardHeight: number];
	/**
	 * A card made deep in the Infinite paper's zoom: board units per unit of its content (text
	 * size, padding). The card's box is its real size on the board; its content is drawn this much
	 * smaller, so it reads the same at the zoom it was made at. Absent: 1.
	 */
	cardScale?: number;
	guide?: GuideData;
	/** Id of the layer the item is on; absent or unknown: the bottom layer. */
	layer?: string;
	/** The page this item is on; absent: the main page. */
	page?: string;
	/** A presentation slide (a group made with "Add slide"). */
	slide?: boolean;
	/** Layer ids a presentation (along edges or through frames) reveals when it reaches this card. */
	revealLayers?: string[];
	/** Smart group id: cards with the same id are selected and moved as one (no frame). */
	smartGroup?: string;
	/** Infinite map: size of this card and its branch relative to the level above (absent: 1, the same size). */
	mapScale?: number;
	/** Indented table: the background of this card's cell, and of its children's cells (a canvas color or "#rrggbb"; absent: the table's own colors). */
	cellColor?: string;
	cellKidsColor?: string;
	/** Infinite map: where this card's branch grows from its parent (absent: as its parent's branch). */
	mapDir?: "right" | "left" | "up" | "down";
	/**
	 * Infinite map: the branch hangs on the connector to a sibling (`on`) instead of leaving its
	 * parent: on piece `piece` of that connector (0 = out of the parent, 1 = the shared stem,
	 * 2 = into the sibling), at `t` (0…1) along it, growing toward `mapDir` (across the piece).
	 */
	mapHang?: { on: string; piece: 0 | 1 | 2; t: number };
	/** Infinite map, one card at a time: where the card was put by hand, its middle from the middle of its mother `of` (her units), for each way to place the cards. */
	mapNear?: { of: string; map?: Point; near?: Point };
	/** Infinite map: how this card's children are laid out (absent: as the map's layout says). */
	mapKidsShape?: (typeof IMAP_SHAPES)[number];
	/** Infinite map: the card also shows its children inside itself, as a table or a grid (one column per branch); the children still branch out. */
	mapKidsShow?: (typeof IMAP_KIDS_SHOW)[number];
	/** Flash cards: when this card comes back (spaced repetition, see flashcards/schedule.ts). */
	flash?: { due: number; ivl: number; ease: number; reps: number; lapses: number };
}

export interface OpcEdge {
	path?: EdgePathStyle;
	arrows?: { from?: ArrowStyle; to?: ArrowStyle };
	route?: EdgeRoute;
	/** Absolute canvas coordinates. When present they override `route`. */
	waypoints?: Point[];
	/** Label position along the path, 0–1. */
	labelT?: number;
	/** Line thickness (px at 100% zoom); unset: the theme's. */
	width?: number;
	floating?: { from?: boolean; to?: boolean };
	/** Presentation order among a node's outgoing edges. */
	order?: number;
	portalTarget?: { end: "from" | "to"; nodeId: string };
	styles?: Record<string, string>;
	/** Created by the auto-edges module from a frontmatter property; removed with the property. */
	auto?: boolean;
	/** `route` was set by auto layout because no side gave a clear path; a later layout may undo it. */
	bent?: boolean;
}

/** Values equal to these are not stored, which keeps files small. */
export const NODE_DEFAULTS: Readonly<Partial<OpcNode>> = {
	border: "solid",
	align: "start",
	autoResize: false,
	autoWidth: false,
	autoFit: false,
	autoWrap: false,
	sizedByHand: false,
	locked: false,
	collapsed: false,
	opacity: 1,
	rotation: 0,
};

export const EDGE_DEFAULTS: Readonly<Partial<OpcEdge>> = {
	path: "solid",
	route: "bezier",
	auto: false,
};

export const ROOT_DEFAULTS: Readonly<Partial<OpcRoot>> = {};

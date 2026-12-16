/**
 * Schema mode (Lyndilsaid Extension): the symbols drawn (or placed) on the infinite paper that give
 * its cards a hierarchy, as they are saved in the canvas (root `x-opc.schema`). Board coordinates.
 * Pure types: no Obsidian imports.
 *
 * - box: a closed outline around cards (rectangle, rounded, ellipse or a polygon with right angles).
 * - bar: a divider drawn with the box pen. Touching borders at both ends it splits its box or page
 *   into sections (read one after the other); an arrow on it only changes that order. A `tag` hung
 *   on it (a small frame with + signs) gives the section below it a heading level.
 * - conseq: a short bar with an arrow, or a curly brace pointing one way (sign pen): what lies on
 *   the arrow's side is a consequence of what lies on the other side, one level down.
 * - dots: a row of dots between cards: same level (also the default).
 * - head: an H sign beside a card: that card is a heading.
 * - link: a connector (connector pen) from a card, or a whole box, to boxes: their content is a
 *   child of the card (or of the box's header).
 */

export interface Pt {
	x: number;
	y: number;
}

/** What "ne consegue" writes in the outline: a phrase, a dot, a square, or no line at all. */
export type ConseqPreset = { kind: "text"; text: string } | { kind: "dot" } | { kind: "square" } | { kind: "none" };

/** Where a symbol's points are: the nested frame (see OpcNode.inkFrame; absent: the board) and the page (Pages; absent: the main page). */
export interface SchemaPlace {
	f?: string;
	page?: string;
}

/** How a bar, bracket or sign looks (automatic mode presets): the preset's id, its color ("" or none = text color) and line width. */
export interface SchemaLook {
	/** A preset's id, or "auto": the preset of the level where the symbol sits (worked out when drawn). */
	look?: string;
	color?: string;
	width?: number;
}

export interface SchemaBox extends SchemaPlace, SchemaLook {
	id: string;
	kind: "box";
	/** The outline, closed (last point joins the first). */
	pts: Pt[];
	form: "rect" | "round" | "ellipse" | "poly";
	/** Automatic mode: the outline follows the cards it holds (re-fitted after each change). */
	fit?: boolean;
}

export interface SchemaBar extends SchemaPlace, SchemaLook {
	id: string;
	kind: "bar";
	/** A polyline: two points for a straight bar, more for a bar with bends. */
	pts: Pt[];
	/** Arrows drawn on the bar: where each points to (a point on the side it points to). */
	arrows?: Pt[];
	/** Tags hung on the bar (a small frame with + signs): the heading level of the section each hangs into; `at` = the tag's centre. */
	tags?: { level: number; at: Pt }[];
}

export interface SchemaConseq extends SchemaPlace, SchemaLook {
	id: string;
	kind: "conseq";
	/** The bar (or the brace's spine) as a polyline. */
	pts: Pt[];
	/** A point on the side the arrow points to. */
	toward: Pt;
	/** bar: a short bar, its arrow across it; brace: a curly brace; arrow: an arrow pointing at what follows (pts = tail, tip). */
	form: "bar" | "brace" | "arrow";
	preset?: ConseqPreset;
	/** A small, light arrow between two cards side by side (a child right beside its card, 16 Dec 16:01). */
	thin?: boolean;
}

export interface SchemaDots extends SchemaPlace, SchemaLook {
	id: string;
	kind: "dots";
	pts: Pt[];
	/** A bar with a tick at each end (⊢—⊣) under or beside cards: they are one group, set apart from the others (pts = its two ends). */
	bracket?: boolean;
	/** On a bracket bar: + tags (1 = +, 2 = ++…): the cards it holds are a heading of that level. */
	level?: number;
}

export interface SchemaHead extends SchemaPlace, SchemaLook {
	id: string;
	kind: "head";
	at: Pt;
	/** The card it marks (found again from `at` when missing). */
	card?: string;
	/**
	 * Automatic mode titles (user, 16 Dec): instead of an H, a frame round the card. "tab": the card is
	 * the title of box `box`, in a tab on its top border; "corner": the title of the section it sits
	 * in, framed in its top-left corner.
	 */
	frame?: "tab" | "corner";
	box?: string;
}

export interface SchemaLink extends SchemaPlace, SchemaLook {
	id: string;
	kind: "link";
	/** A card id or a box id. */
	from: string;
	/** Box ids. */
	to: string[];
	/** The line as drawn (the part inside the starting box is not shown). */
	pts: Pt[];
	/** Box to box without an arrow: the second box's content is at the same level, right after the first's (with an arrow: one level down). */
	same?: boolean;
}

export type SchemaShape = SchemaBox | SchemaBar | SchemaConseq | SchemaDots | SchemaHead | SchemaLink;

export interface SchemaCard {
	id: string;
	x: number;
	y: number;
	w: number;
	h: number;
	text: string;
}

export interface SchemaPage {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** One line of the outline the drawing reads as. */
export interface SchemaItem {
	text: string;
	/** The card it comes from (none for "ne consegue" lines). */
	card?: string;
	/** Heading level (1 and up; above 6 the Markdown writer uses its own heading style). */
	heading?: number;
	/** A line made by a consequence sign. */
	marker?: ConseqPreset["kind"];
	children: SchemaItem[];
}

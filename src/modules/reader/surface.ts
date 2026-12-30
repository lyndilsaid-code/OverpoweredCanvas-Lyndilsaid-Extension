/** What the reader view needs from a book shown on screen (a PDF or an EPUB). */
import type { Anchor } from "./links";
import type { ShownArrow, ShownSquare } from "./arrows";
import { isDarkColor } from "./auto-color";

export interface ShownHighlight {
	key: string;
	anchor: Anchor;
	color: string;
	/** Linked from a note or a canvas. */
	linked: boolean;
	/** Picked with the lasso. */
	picked: boolean;
	/** Drawn as a thick underline (the underliner). */
	underline?: boolean;
	/** An underline's thickness (px). */
	width?: number;
	/** An arrow starts or ends at it (an underline turns grey). */
	arrowed?: boolean;
}

export interface SelectionPlace {
	anchor: Anchor;
	text: string;
	/** Where the selection is on screen. */
	rect: DOMRect;
}

export interface Surface {
	/** The scrolling element. */
	readonly el: HTMLElement;
	load(): Promise<void>;
	/** Shows a place (and flashes it). */
	goTo(anchor: Anchor, flash?: boolean): Promise<void>;
	/** Draws these highlights (again). */
	show(list: readonly ShownHighlight[]): void;
	/** The text selected in the book now, as a place. */
	selection(): SelectionPlace | null;
	/** The words of a place, when it is shown now (null otherwise; "" for an area). */
	textOf(anchor: Anchor): string | null;
	/** The highlight under a screen point. */
	highlightAt(x: number, y: number): string | null;
	/** Where a highlight is drawn on screen (empty when it is not drawn now). */
	rectsOf(key: string): DOMRect[];
	/** Arrows between highlights, drawn on the pages shown (null: off, nothing is drawn or kept). */
	showArrows(list: readonly ShownArrow[] | null, squares?: readonly ShownSquare[]): void;
	/** The sign of an arrow whose other end is in another book, tapped. */
	onAway: (book: string, anchor: Anchor) => void;
	/** The square under a screen point (its key), while arrows are shown. */
	squareAt(x: number, y: number): string | null;
	/** A place on the page under a screen point, for a square (null where there is none: an EPUB). */
	pointAnchor(x: number, y: number): Anchor | null;
	/** The arrow under a screen point (its key), while arrows are shown. */
	arrowAt(x: number, y: number): string | null;
	/** Where reading is (to come back to it). */
	position(): string | null;
	restore(position: string): Promise<void>;
	/** "12 / 340", "Chapter 3". */
	status(): string;
	/** The order of places in the book (for lists): a sort key. */
	order(anchor: Anchor): number;
	destroy(): void;
}

/** A color with some see-through, for highlights over text. */
export function highlightFill(color: string, alpha = 0.38): string {
	// Dark tones (the automatic color) are fainter over text, so the words stay easy to read.
	if (alpha < 0.6 && isDarkColor(color)) alpha *= 0.5;
	const named: Record<string, string> = { yellow: "#ffd43b", red: "#ff8787", green: "#8ce99a", blue: "#74c0fc", note: "#74c0fc", important: "#ff8787", purple: "#b197fc", orange: "#ffa94d", pink: "#faa2c1" };
	const c = named[color.toLowerCase()] ?? color;
	return `color-mix(in srgb, ${c} ${Math.round(alpha * 100)}%, transparent)`;
}

/** The color of an arrow from a highlight: its color, darker, so a light yellow still shows on white. */
export function arrowColor(color: string): string {
	return `color-mix(in srgb, ${highlightFill(color, 1)} 62%, #000)`;
}

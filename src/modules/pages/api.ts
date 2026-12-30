/**
 * What other modules may ask the Pages module (set while it is enabled, else null): the page a
 * card is on, showing a page, and the links between a break-point card and its page.
 */
import type { CanvasFileData } from "../../data/json-canvas";
import type { PageInfo } from "../../data/schema";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";

/**
 * Pages no list shows: what is on them belongs to another view of the canvas (the handwriting on the
 * sheets of Grid pages) and is off the board and every page. Their ids start with "~".
 */
export const SHEET_INK_PAGE = "~grid-pages";
export const MAP_INK_PAGE = "~grid-map";
export const isPrivatePage = (page: string | undefined): boolean => !!page?.startsWith("~");

export interface PageLink {
	/** The card left in the map, which leads to the page. */
	anchor: string;
	/** The page's root card, which leads back. */
	root: string;
}

export interface PagesApi {
	/** "" for the main page. */
	pageOf(node: CanvasNodeLike): string;
	/** The page shown in this view. */
	current(canvas: CanvasLike): string;
	/** Shows the page `node` is on (if another one) before something reveals it. */
	reveal(canvas: CanvasLike, node: CanvasNodeLike): void;
	links(canvas: CanvasLike): PageLink[];
	/** The page a canvas shows when it is next opened. */
	remember(path: string, page: string): void;
	openIndex(): Promise<void>;
	/** Tells the pages index that what it shows changed. */
	refreshIndex(): void;
	/** Runs `fn` (an import that set each card's page itself): new cards keep the page they have. */
	keepingPages<T>(fn: () => T): T;
	/** Shows `page` in this view (as the index does). */
	show(canvas: CanvasLike, page: string): void;
	/**
	 * Adds a copy of a canvas that has pages (a template, ids already fresh): its main page lands
	 * on the page shown, centered on `center`; each of its pages becomes a page under it, in a free
	 * region. One undo step. Null when it could not be added.
	 */
	insertWithPages(canvas: CanvasLike, data: CanvasFileData, center: { x: number; y: number }): CanvasNodeLike[] | null;
	/**
	 * A new empty page linked from `at` on the page shown (both cards titled `title`), the link
	 * centered there. `scale` sizes both signs (board units per unit: the Infinite paper passes
	 * 1 / its zoom, so a sign is as big on the paper as where it was made). One undo step.
	 */
	newLinkedPage(canvas: CanvasLike, at: { x: number; y: number }, title: string, scale?: number): { page: string; root: CanvasNodeLike } | null;
	/** Adds a card listing every page and subpage as links (kept up to date), centered on `at`. */
	insertIndexCard(canvas: CanvasLike, at: { x: number; y: number }): CanvasNodeLike | null;
	/** Shows the other end of a page link and returns its card (null: `id` is no page link). */
	follow(canvas: CanvasLike, id: string): CanvasNodeLike | null;
	/** The card leads to a page or back from one. */
	isLink(canvas: CanvasLike, id: string): boolean;
	pages(canvas: CanvasLike): PageInfo[];
	/** A page's title as plain text ("" for the main page: the canvas itself). */
	title(canvas: CanvasLike, page: string): string;
	/**
	 * Moves lassoed strokes (carrier id → stroke ids) to a new page (`{ title }`, linked from `at`)
	 * or an existing one (its id, "" the main page); a link sign stays where they were.
	 */
	moveInk(canvas: CanvasLike, selection: ReadonlyMap<string, ReadonlySet<string>>, target: string | { title: string }, at: { x: number; y: number }): { page: string; carriers: string[] } | null;
}

/** What the index and the bar show: the pages of a canvas on the board or in another view. */
export interface PagesSource {
	/** Identifies what is shown: the index draws again when it changes. */
	key: object;
	/** The file the pages are of (the index remembers which pages are folded in it). */
	path?: string;
	alive(): boolean;
	pages(): PageInfo[];
	/** "" for the main page. */
	current(): string;
	/** The page's title as one line of Markdown (shown formatted, see ui/card-title.ts). */
	title(page: string): string;
	count(page: string): number;
	show(page: string): void;
	merge?(page: string): void;
}

export const pagesHost: { api: PagesApi | null } = { api: null };

/** Views other than canvases that show pages (notes with pages): the index asks them too. */
export const pageSources = new Set<(view: unknown) => PagesSource | null>();

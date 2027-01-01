/**
 * What an arrow drawn over the screen can start from or land on (31 Dec): a card, in whichever view
 * shows it, or a place marked in a book. The views that draw their cards on a canvas of their own
 * say here which one is under a point; the link-arrows module draws the arrows.
 */
import type { CanvasLike } from "../internals/types";
import type { DropItem } from "../modules/note-blocks/api";

/** On screen, in px. */
export interface ScreenBox {
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface CardSpot {
	id: string;
	box: ScreenBox;
	/** Makes cards of these under the card, as blocks dropped on it in this view (absent: as on the board). */
	adopt?: (items: readonly DropItem[]) => boolean;
}

/** `undefined`: `hit` is not in this view; null: it is, with no card there. */
export type CardSpots = (canvas: CanvasLike, hit: Element, x: number, y: number) => CardSpot | null | undefined;
export const cardSpots = new Set<CardSpots>();

export interface PlaceSpot {
	/** The same marked place has the same key. */
	key: string;
	name: string;
	boxes: ScreenBox[];
	/** Its link, with the places its own arrows lead to under it. */
	item: () => DropItem | null;
}
export const placeSpots = new Set<(hit: Element, x: number, y: number) => PlaceSpot | null>();

export const screenBox = (r: DOMRect): ScreenBox => ({ x: r.left, y: r.top, w: r.width, h: r.height });

/** The arrows between views, for the bars and the reader (set while the module is on). */
export const linkArrowsHost: {
	available: boolean;
	isOn: () => boolean;
	toggle: () => void;
	/** A reader draws its own arrows: only those that start on a card in one of its panels are drawn here. */
	reader: (view: object, on: boolean) => void;
	/** Is there a card under a point of the screen? */
	overCard: (x: number, y: number) => boolean;
	/** An arrow of the reader let go at a point: on a card, its place goes under that card. */
	land: (place: PlaceSpot, x: number, y: number) => boolean;
	/** Told when the arrows are turned on or off. */
	watch: Set<() => void>;
} = { available: false, isOn: () => false, toggle: () => {}, reader: () => {}, overCard: () => false, land: () => false, watch: new Set() };

/** Where a card or a block held over the column view goes: on a card (its child, a group with it) or beside one. */
import type { I18nKey } from "../../i18n";
import { isSep } from "./toc-layout";
import { placeOn, PlaceSigns, type Place, type PlaceBox, type PlaceSide } from "../../ui/place-signs";

/** Beside a card, between two of them: still one of them, this near (px). */
const REACH = 36;

const boxOf = (el: HTMLElement): PlaceBox => {
	const r = el.getBoundingClientRect();
	return { x: r.left, y: r.top, w: r.width, h: r.height };
};

/** The sides a card of a line has others at: above and below it, or before and after it. */
const sidesOf = (vertical: boolean): readonly PlaceSide[] => (vertical ? ["left", "right"] : ["top", "bottom"]);

/** A cell of a small grid attached to a card: its sides are the grid's, not the line's. */
export const inSmallGrid = (card: HTMLElement): boolean => card.hasClass("opc-toc-cell");

/** The cell of a small grid under a point (it takes no presses itself); between its cells, the card it belongs to. */
export function smallCellAt(small: HTMLElement, x: number, y: number): HTMLElement | null {
	const over = Array.from(small.querySelectorAll<HTMLElement>(".opc-toc-cell[data-id]")).filter((c) => {
		const r = c.getBoundingClientRect();
		return !isSep(c.dataset.id!) && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
	});
	return over.pop() ?? small.parentElement?.querySelector<HTMLElement>(":scope > .opc-columns-card") ?? null;
}

/** The place on a card. `sisters`: it has a mother, so cards can stand beside it. */
export function dropPlace(card: HTMLElement, vertical: boolean, sisters: boolean, x: number, y: number): Place {
	return placeOn(boxOf(card), x, y, !sisters ? [] : inSmallGrid(card) ? ["top", "bottom", "left", "right"] : sidesOf(vertical));
}

/** The card of a line a point in the room between its cards belongs to. */
export function cardBeside(root: HTMLElement, vertical: boolean, x: number, y: number): HTMLElement | null {
	let best: { card: HTMLElement; d: number } | null = null;
	for (const card of Array.from(root.querySelectorAll<HTMLElement>(".opc-columns-card[data-id]"))) {
		if (card.closest(".opc-toc")) continue;
		const r = card.getBoundingClientRect();
		const [along, across] = vertical ? [Math.max(r.left - x, x - r.right), Math.max(r.top - y, y - r.bottom)] : [Math.max(r.top - y, y - r.bottom), Math.max(r.left - x, x - r.right)];
		if (across > 0 || along > REACH) continue;
		if (!best || along < best.d) best = { card, d: along };
	}
	return best?.card ?? null;
}

/** The card a drag is over, and the signs of its place there. */
export class DropZones {
	private card: HTMLElement | null = null;
	private readonly signs: PlaceSigns;

	constructor(t: (key: I18nKey) => string) {
		this.signs = new PlaceSigns(t);
	}

	show(card: HTMLElement, both: boolean, place: Place): void {
		if (this.card !== card) {
			this.card?.removeClass("opc-columns-drop");
			card.addClass("opc-columns-drop");
			this.card = card;
		}
		this.signs.show(card.ownerDocument, boxOf(card), place, both);
	}

	clear(): void {
		this.card?.removeClass("opc-columns-drop");
		this.card = null;
		this.signs.clear();
	}
}

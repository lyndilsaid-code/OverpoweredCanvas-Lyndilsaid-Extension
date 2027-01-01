/**
 * Where something held over a card would land (1 Jan 18:09): a bar at one of its sides, or in its middle
 * two round signs, its child (left) or a group with it (right), and in words what it is. The same signs in
 * the columns, the indented table, the map at a grid's sizes and the grids inside cards, for a card of the
 * view itself and for one that comes from a panel or another map. Drawn over everything at a size of its
 * own, so they are as readable on a card shown small, in a narrow panel, or under the card that moves.
 */
import { setIcon } from "obsidian";
import type { I18nKey } from "../i18n";

export type PlaceSide = "top" | "bottom" | "left" | "right";
/** Beside the card, in it (its child), or in a group with it. */
export type Place = PlaceSide | "in" | "group";
export interface PlaceBox {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** This near a side of the card (part of its size): beside it there. */
const EDGE = 0.28;
/** Right of this: a group. Just over the middle, so that the very middle of a card is its child. */
const HALF = 0.55;
const BAR = 6;

/** The place on a card a point is over. `sides`: those a card can stand at; none: only in it. */
export function placeOn(box: PlaceBox, x: number, y: number, sides: readonly PlaceSide[]): Place {
	if (!sides.length) return "in";
	const u = (x - box.x) / Math.max(1, box.w);
	const v = (y - box.y) / Math.max(1, box.h);
	const far: Record<PlaceSide, number> = { top: v, bottom: 1 - v, left: u, right: 1 - u };
	const near = sides.reduce((a, b) => (far[b] < far[a] ? b : a));
	if (far[near] < EDGE) return near;
	return u > HALF ? "group" : "in";
}

export const isBeside = (p: Place): p is PlaceSide => p !== "in" && p !== "group";

export class PlaceSigns {
	private el: HTMLElement | null = null;

	constructor(private readonly t: (key: I18nKey) => string) {}

	/** `box` on screen. `both`: a group with the card is possible too. */
	show(doc: Document, box: PlaceBox, place: Place, both: boolean): void {
		const el = (this.el ??= doc.body.createDiv({ cls: "opc-place" }));
		if (el.ownerDocument !== doc) doc.body.appendChild(el);
		el.empty();
		el.dataset.place = place;
		const flat = place === "top" || place === "bottom";
		const at = !isBeside(place)
			? { x: box.x - 2, y: box.y - 2, w: box.w + 4, h: box.h + 4 }
			: flat
				? { x: box.x, y: (place === "top" ? box.y : box.y + box.h) - BAR / 2, w: box.w, h: BAR }
				: { x: (place === "left" ? box.x : box.x + box.w) - BAR / 2, y: box.y, w: BAR, h: box.h };
		el.setCssProps({ "--opc-place-x": `${Math.round(at.x)}px`, "--opc-place-y": `${Math.round(at.y)}px`, "--opc-place-w": `${Math.round(at.w)}px`, "--opc-place-h": `${Math.round(at.h)}px` });
		el.createDiv({ cls: isBeside(place) ? "opc-place-bar" : "opc-place-frame" });
		if (!isBeside(place)) {
			const icons = el.createDiv({ cls: "opc-place-icons" });
			// On a card shown small: beside it, or they would hide it and its neighbours.
			icons.toggleClass("is-beside", box.w < 100 || box.h < 46);
			for (const [p, icon] of [["in", "log-in"], ["group", "group"]] as const) {
				if (p === "group" && !both) continue;
				const s = icons.createSpan({ cls: "opc-place-icon" });
				s.toggleClass("is-on", p === place);
				setIcon(s, icon);
			}
		}
		const label = el.createDiv({ cls: "opc-place-label", text: this.t(`place.${place}`), attr: { dir: "auto" } });
		// Inside the window, and off the card it speaks of.
		const r = label.getBoundingClientRect();
		const win = doc.defaultView ?? window;
		const below = at.y + at.h + 6;
		const top = place === "top" ? at.y - r.height - 6 : below + r.height > win.innerHeight ? at.y - r.height - 6 : below;
		const left = Math.max(4, Math.min(at.x, win.innerWidth - r.width - 4));
		el.setCssProps({ "--opc-place-label-x": `${Math.round(left)}px`, "--opc-place-label-y": `${Math.round(Math.max(4, top))}px` });
	}

	/** Only words, by a point: why nothing can be put there. */
	say(doc: Document, x: number, y: number, text: string): void {
		const el = (this.el ??= doc.body.createDiv({ cls: "opc-place" }));
		el.empty();
		el.dataset.place = "";
		el.createDiv({ cls: "opc-place-label is-no", text, attr: { dir: "auto" } });
		el.setCssProps({ "--opc-place-label-x": `${Math.round(x + 12)}px`, "--opc-place-label-y": `${Math.round(y + 18)}px` });
	}

	clear(): void {
		this.el?.remove();
		this.el = null;
	}
}

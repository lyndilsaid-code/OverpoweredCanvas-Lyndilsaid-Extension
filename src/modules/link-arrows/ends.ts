import { cardSpots, placeSpots, screenBox, type CardSpot, type PlaceSpot, type ScreenBox } from "../../core/arrow-ends";
import type { ModuleContext } from "../../core/module";
import type { CanvasLike } from "../../internals/types";
import { isHiddenNode, nodeType } from "../shared";

export interface CardEnd {
	kind: "card";
	canvas: CanvasLike;
	spot: CardSpot;
}
export interface PlaceEnd {
	kind: "place";
	spot: PlaceSpot;
}
export type End = CardEnd | PlaceEnd;

export const boxesOf = (e: End): ScreenBox[] => (e.kind === "card" ? [e.spot.box] : e.spot.boxes);

const pathOf = (c: CanvasLike) => c.view.file?.path;
/** The same file, in one view or in two (a tab and a panel). */
export const sameMap = (a: CanvasLike, b: CanvasLike): boolean => a === b || (!!pathOf(a) && pathOf(a) === pathOf(b));

export function sameEnd(a: End, b: End): boolean {
	if (a.kind === "place" || b.kind === "place") return a.kind === "place" && b.kind === "place" && a.spot.key === b.spot.key;
	return a.spot.id === b.spot.id && sameMap(a.canvas, b.canvas);
}

/** The card or the marked place on top at a point of the screen. */
export function endAt(ctx: ModuleContext<object>, x: number, y: number): End | null {
	const hit = activeDocument.elementFromPoint(x, y);
	if (!hit) return null;
	for (const at of placeSpots) {
		const spot = at(hit, x, y);
		if (spot) return { kind: "place", spot };
	}
	const canvas = ctx.canvases().find((c) => c.wrapperEl.contains(hit));
	const spot = canvas && cardAt(ctx, canvas, hit, x, y);
	return spot ? { kind: "card", canvas, spot } : null;
}

function cardAt(ctx: ModuleContext<object>, canvas: CanvasLike, hit: Element, x: number, y: number): CardSpot | null {
	const usable = (id: string | undefined): id is string => {
		const n = id ? canvas.nodes.get(id) : undefined;
		return !!n && nodeType(n) !== "group" && ctx.data.node(n).get().kind !== "ink";
	};
	for (const at of cardSpots) {
		const spot = at(canvas, hit, x, y);
		if (spot !== undefined) return spot && usable(spot.id) ? spot : null;
	}
	// The columns, the grids, the sheets, the flash cards: their cards are elements with their id.
	const el = hit.closest<HTMLElement>("[data-id]");
	if (el && canvas.wrapperEl.contains(el) && usable(el.dataset.id)) return { id: el.dataset.id, box: screenBox(el.getBoundingClientRect()) };
	// The board itself, when no view covers it.
	const node = hit.closest(".canvas-node") ? [...canvas.nodes.values()].find((n) => n.nodeEl?.contains(hit)) : undefined;
	return node && usable(node.id) && !isHiddenNode(node) ? { id: node.id, box: screenBox(node.nodeEl.getBoundingClientRect()) } : null;
}

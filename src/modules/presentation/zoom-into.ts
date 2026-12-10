/**
 * The grid and the column view zoom up to their own limit. Pushed on past it over a card, the
 * Infinite paper opens over the view on that card, where it shows on screen, and the zoom goes on
 * without end there (the pen writes at any depth). Zooming back out past that point, or its back
 * button, gives the view back as it was. One path for both views.
 */
import type { CanvasLike } from "../../internals/types";
import { infinitePaperHost } from "../infinite-paper/api";

/** How far past the limit a zoom must push (a pinch that just reaches the limit stays in the view). */
const PUSH = 1.3;

export class ZoomInto {
	private push = 1;

	constructor(
		private readonly canvas: CanvasLike,
		private readonly root: HTMLElement,
		private readonly selector: string,
	) {}

	/**
	 * A zoom by `factor` asked at `zoom` (limit `max`), around `at`. `pinch`: the factor is the whole
	 * pinch's wish so far (not one more step). True: the paper has taken over.
	 */
	step(zoom: number, max: number, factor: number, at?: { x: number; y: number }, pinch = false): boolean {
		if (!infinitePaperHost.zoomInto || factor <= 1 || zoom < max - 1e-6) {
			this.push = 1;
			return false;
		}
		// Already over the view (the rest of a pinch that went on): nothing more here.
		if (this.canvas.wrapperEl.hasClass("opc-paper-over")) return true;
		this.push = pinch ? factor : this.push * factor;
		if (this.push < PUSH) return false;
		this.push = 1;
		const r = this.root.getBoundingClientRect();
		const point = at ?? { x: r.left + r.width / 2, y: r.top + r.height / 2 };
		const card = this.cardAt(point);
		const id = card?.dataset.id;
		if (!card || !id || !this.canvas.nodes.get(id)) return false;
		return infinitePaperHost.zoomInto(this.canvas, id, card.getBoundingClientRect(), () => undefined);
	}

	private cardAt(p: { x: number; y: number }): HTMLElement | null {
		for (const el of this.root.doc.elementsFromPoint(p.x, p.y)) {
			const card = el.closest<HTMLElement>(this.selector);
			if (card && this.root.contains(card)) return card;
		}
		return null;
	}
}

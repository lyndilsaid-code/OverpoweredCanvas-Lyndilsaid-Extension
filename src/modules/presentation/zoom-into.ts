/**
 * The grid and the column view zoom up to their own limit. Pushed on past it over a card, the
 * Infinite paper opens over the view on that card, where it shows on screen, and the zoom goes on
 * without end there (the pen writes at any depth). Zooming back out past that point, or its back
 * button, gives the view back as it was. One path for both views.
 */
import type { CanvasLike } from "../../internals/types";
import { infinitePaperHost } from "../infinite-paper/api";

/**
 * How far past the limit a zoom must push. Barely: the view stood still at its limit until the
 * pinch had pushed 30 % more, and the zoom seemed to stop, then jump (10 Dec).
 */
const PUSH = 1.02;

type Pt = { x: number; y: number };

export class ZoomInto {
	private push = 1;
	/** The pinch that opened the paper goes on there (its fingers still press on this view). */
	private following = false;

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

	/** The paper is over the view now. */
	over(): boolean {
		return this.canvas.wrapperEl.hasClass("opc-paper-over");
	}

	/**
	 * The fingers of the pinch that opened the paper moved: the paper zooms on with them (they
	 * pressed on this view, so the paper never hears them). One gesture from the view into the card.
	 */
	follow(a: Pt, b: Pt): void {
		this.following = true;
		infinitePaperHost.pinchOver?.(this.canvas, a, b);
	}

	/**
	 * The paper gave the view back while the same pinch went on: true once, and the view starts the
	 * pinch afresh from where the fingers are (its old start would zoom it straight back in).
	 */
	backFromOver(): boolean {
		if (!this.following || this.over()) return false;
		this.following = false;
		infinitePaperHost.pinchOver?.(this.canvas, null, null);
		return true;
	}

	/** The pinch ended. */
	end(): void {
		if (!this.following) return;
		this.following = false;
		infinitePaperHost.pinchOver?.(this.canvas, null, null);
	}

	private cardAt(p: { x: number; y: number }): HTMLElement | null {
		for (const el of this.root.doc.elementsFromPoint(p.x, p.y)) {
			const card = el.closest<HTMLElement>(this.selector);
			if (card && this.root.contains(card)) return card;
		}
		return null;
	}
}

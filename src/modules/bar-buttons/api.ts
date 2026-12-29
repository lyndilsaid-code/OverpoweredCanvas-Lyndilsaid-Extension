/** What other modules may ask the bar-buttons module (set while it is enabled). */
import type { CanvasLike } from "../../internals/types";

export interface ViewBarOptions {
	/** Only the fold button (the bar's buttons are chosen elsewhere). */
	foldOnly?: boolean;
	/** The side of the view a folded bar goes to (left when absent). */
	edge?: "left" | "right";
	/** How a button of this bar is made, when not as a plain icon button; `group`: the box it needs. */
	item?: { tag: "div" | "button"; cls: string; group?: string };
}

export const barButtonsHost: {
	/** Views with a popup of their own over a selection (the Infinite paper) set it up as the board's popup is set. */
	applyPopup: ((canvas: CanvasLike, el: HTMLElement) => void) | null;
	/** A view gives its bar here once: it can then be folded and customized (kept per `id`). Gives back how to let it go. */
	viewBar: ((el: HTMLElement, id: string, o?: ViewBarOptions) => () => void) | null;
} = { applyPopup: null, viewBar: null };

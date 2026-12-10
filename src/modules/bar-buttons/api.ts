/** What other modules may ask the bar-buttons module (set while it is enabled). */
import type { CanvasLike } from "../../internals/types";

/** Views with a popup of their own over a selection (the Infinite paper) set it up as the board's popup is set. */
export const barButtonsHost: { applyPopup: ((canvas: CanvasLike, el: HTMLElement) => void) | null } = { applyPopup: null };

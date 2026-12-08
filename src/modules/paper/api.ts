/**
 * What other modules may ask the Page format module (set while it is enabled, else null): the
 * sheets of the page shown, adding one, and the format dialog. The Infinite paper draws the
 * sheets and turns them.
 */
import type { CanvasLike } from "../../internals/types";
import type { Box } from "./layout";

export interface PaperApi {
	/** The sheets of the page shown, top to bottom (none without a page format). */
	sheets(canvas: CanvasLike): Box[];
	/** Adds a sheet below the last one (one undo step); `quiet`: the board's view stays. Returns the new sheet. */
	addSheet(canvas: CanvasLike, quiet?: boolean): Box | null;
	/** Opens the page format dialog. */
	setUp(canvas: CanvasLike): void;
}

export const paperHost: { api: PaperApi | null } = { api: null };

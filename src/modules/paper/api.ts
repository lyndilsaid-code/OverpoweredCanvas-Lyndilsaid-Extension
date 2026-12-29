/**
 * What other modules may ask the Page format module (set while it is enabled, else null): the
 * sheets of the page shown, adding one, and the format dialog. The Infinite paper draws the
 * sheets and turns them.
 */
import type { CanvasLike } from "../../internals/types";
import type { Box } from "./layout";
import type { PaperSpec } from "../../data/schema";

export interface PaperApi {
	/** The sheets of the page shown, top to bottom (none without a page format). */
	sheets(canvas: CanvasLike): Box[];
	/** Adds a sheet below the last one (one undo step); `quiet`: the board's view stays. Returns the new sheet. */
	addSheet(canvas: CanvasLike, quiet?: boolean): Box | null;
	/** Opens the page format dialog. */
	setUp(canvas: CanvasLike): void;
	/** The same dialog for the sheets of another view: `done` gets the format chosen (null: no sheets). */
	pick(current: PaperSpec | undefined, done: (spec: PaperSpec | null) => void): void;
	/** `spec` with the default look (Settings) where it has none of its own. */
	look(spec: PaperSpec): PaperSpec;
	/** The canvas's page format with the default look (Settings) where it has none of its own (ruling, desk). */
	spec(canvas: CanvasLike): PaperSpec | undefined;
	/** The sheets of any page (at least `count`), where its sheets were placed; none if never shown. */
	sheetsOf(canvas: CanvasLike, page: string, count: number): Box[];
}

export const paperHost: { api: PaperApi | null } = { api: null };

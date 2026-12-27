/** What a level of the grid shows and how it is arranged: shared by the grid and the 3D model of it. */
import type { ModuleContext } from "../../core/module";
import type { CanvasLike } from "../../internals/types";
import { nameBox } from "./named-groups";
import { levelCells, namedGroups, normalize, placeNamed, rowFrame, simpleArrangement, type TocArrangement, type TocFrames } from "./toc-layout";
import { columnArrangement } from "./zoom-reveal";

export interface LevelLayoutOptions {
	/** Plain rows, whatever was arranged by hand. */
	simple: boolean;
	perRow: number;
	/** The settings give groups at that depth a color. */
	presetColor(depth: number): boolean;
	/** A level never arranged by hand: columns of so many cards (null: rows). */
	columns: number | null;
}

/** `key`: the level's place in the saved layouts; `kids`: its parent's children (or the cards at the top). */
export function levelLayout(ctx: ModuleContext<object>, canvas: CanvasLike, key: string, kids: readonly string[], kidsOf: (id: string) => string[], o: LevelLayoutOptions): { children: string[]; arrangement: TocArrangement; frames: TocFrames; named: Map<string, string> } {
	const root = ctx.data.root(canvas).get();
	const stored = root.tocLayouts?.[key];
	// Named groups: the name card is the group's title, its children are the group's cells.
	const named = o.simple ? new Map<string, string>() : new Map([...namedGroups(stored)].filter(([box]) => nameBox(canvas, box)));
	const children = levelCells(kids, named, kidsOf);
	const frames: TocFrames = o.simple ? {} : { ...(root.tocFrames?.[key] ?? {}) };
	// New cards go to the main frame (frame 0), never into the last row of another frame.
	const base = stored ?? (o.columns ? columnArrangement(children, o.columns) : undefined);
	const arrangement = o.simple ? simpleArrangement(children, o.perRow) : placeNamed(normalize(base, children, o.perRow, (d) => o.presetColor(d), (row) => rowFrame(row, frames) === 0), named, kidsOf);
	return { children, arrangement, frames, named };
}

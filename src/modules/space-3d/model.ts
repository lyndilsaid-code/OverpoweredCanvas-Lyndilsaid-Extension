/**
 * What a level of the grid looks like as rows, columns and groups (`ModelSplit`), for the indented table
 * and its buildings, and the grounds of those buildings. Pure (y grows downward; heights are given upward).
 */
import type { TocLine } from "../../data/schema";
import type { Half, Rgb } from "./boxes";
import type { Placed, Vec3 } from "./layout";

/** What stands side by side ("row") or one below the other ("col"); a group has a ground of its own. */
export interface ModelSplit {
	dir: "row" | "col";
	items: (string | ModelSplit)[];
	group?: { id: string; color: Rgb | null; name?: string; width?: number; line?: TocLine };
}

/** A piece of ground, seen from above: its middle and its sizes, and how high it lies. */
export interface Lot {
	x: number;
	z: number;
	w: number;
	d: number;
	up: number;
}

export interface Place {
	id: string;
	/** Its building's ground. */
	lot: Lot;
	/** The card, on the roof. */
	lid: { pos: Vec3; half: Half };
}

export interface Model extends Placed {
	places: Map<string, Place>;
}

/** The corners of a piece of ground. */
export const lotCorners = (l: Lot): Vec3[] => [-1, 1].flatMap((a) => [-1, 1].map((b) => ({ x: l.x + (a * l.w) / 2, y: -l.up, z: l.z + (b * l.d) / 2 })));

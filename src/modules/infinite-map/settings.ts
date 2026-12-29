import { readTableOptions, TABLE_DEFAULTS, type TableOptions } from "./indent-table";
import { LOOK_DEFAULTS, readLook, type MapLook } from "./look";
import { readWalk, WALK_DEFAULTS, type WalkOptions } from "./walk";
import { MAP_SHAPES, shapeBase, type MapDir, type MapShape } from "./layout";

export interface InfiniteMapSettings {
	/** Branch sizes offered in the card menu (% of the level above), besides 100%. */
	steps: number[];
	/** "Bigger / smaller level" changes a branch's size by this much (%). */
	levelStep: number;
	/** Where new branches grow when nothing says otherwise (kept as the layout's first way). */
	dir: MapDir;
	/** The maps' layout (a map can have its own, from the map's bar). */
	shape: MapShape;
	/** Whether cards with many children spread them (the button on the map's bar). */
	split: boolean;
	/** A card with this many children or more spreads them in groups toward more directions (0 = never). */
	splitFrom: number;
	/** Children per group when they spread. */
	splitPer: number;
	/** Pen width: part of the card (it shrinks with the card) or the same on screen at any zoom. */
	penSize: "card" | "screen";
	/** Show the map at the grid's sizes (read only): branches under a named group keep 100%. */
	gridSizes: boolean;
	/** In grid sizes, each level is this much of the level above (%). */
	gridRatio: number;
	/** A card smaller than this on screen (px wide) is drawn as a mark. */
	minCard: number;
	/** A card made or moved into a branch takes the size of the cards already there. */
	adoptSize: boolean;
	/** How the map draws its connectors: as the board does (its default route), or its own way. */
	edges: MapEdges;
	/** Zoom on a branch: shown as if it were the whole map (laid out again from it), or only the rest hidden. */
	soloMode: "alone" | "hide";
	/** A saved view stops where a deeper saved view starts (a sign there opens it). */
	viewLinks: boolean;
	/** The indented table: how it looks (chosen from its own bar). */
	table: TableOptions;
	/** How the map tells families apart: colors, dashes, areas (chosen from its own bar). */
	look: MapLook;
	/** One card at a time: its mother and children near it (chosen from the map's bar). */
	walk: WalkOptions;
}

export type MapEdges = "board" | "curve" | "elbow" | "straight";
export const MAP_EDGES: readonly MapEdges[] = ["board", "curve", "elbow", "straight"];

export const INFINITE_MAP_DEFAULTS: InfiniteMapSettings = {
	steps: [75, 50, 25],
	levelStep: 50,
	dir: "right",
	shape: "right",
	split: true,
	splitFrom: 6,
	splitPer: 3,
	penSize: "card",
	gridSizes: false,
	gridRatio: 50,
	minCard: 24,
	adoptSize: true,
	edges: "board",
	soloMode: "alone",
	viewLinks: true,
	table: TABLE_DEFAULTS,
	look: LOOK_DEFAULTS,
	walk: WALK_DEFAULTS,
};

const DIRS: readonly MapDir[] = ["right", "left", "up", "down"];
const num = (v: unknown, min: number, max: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d);

/** Parses "75, 50, 25" (or a list) into sizes between 1 and 400 %, in the order given, without repeats. */
export function parseSteps(raw: unknown): number[] | null {
	const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[,;\s]+/) : null;
	if (!list) return null;
	const out: number[] = [];
	for (const v of list) {
		const n = typeof v === "number" ? v : Number.parseFloat(String(v));
		if (!Number.isFinite(n) || n < 1 || n > 400 || n === 100) continue;
		const r = Math.round(n);
		if (!out.includes(r)) out.push(r);
	}
	return out.slice(0, 12);
}

export function sanitizeInfiniteMap(raw: unknown, d: InfiniteMapSettings): InfiniteMapSettings {
	const s = (raw ?? {}) as Partial<InfiniteMapSettings>;
	const steps = parseSteps(s.steps);
	return {
		steps: steps ?? d.steps,
		levelStep: num(s.levelStep, 5, 95, d.levelStep),
		...(() => {
			// Before layouts, the direction alone said it.
			const dir = DIRS.includes(s.dir as MapDir) ? (s.dir as MapDir) : d.dir;
			const shape = MAP_SHAPES.includes(s.shape as MapShape) ? (s.shape as MapShape) : dir;
			return { shape, dir: shapeBase(shape) };
		})(),
		split: typeof s.split === "boolean" ? s.split : d.split,
		splitFrom: Math.round(num(s.splitFrom, 0, 50, d.splitFrom)),
		splitPer: Math.round(num(s.splitPer, 2, 10, d.splitPer)),
		penSize: s.penSize === "screen" ? "screen" : "card",
		gridSizes: typeof s.gridSizes === "boolean" ? s.gridSizes : d.gridSizes,
		gridRatio: num(s.gridRatio, 5, 100, d.gridRatio),
		minCard: num(s.minCard, 4, 200, d.minCard),
		adoptSize: typeof s.adoptSize === "boolean" ? s.adoptSize : d.adoptSize,
		edges: MAP_EDGES.includes(s.edges as MapEdges) ? (s.edges as MapEdges) : d.edges,
		soloMode: s.soloMode === "hide" ? "hide" : "alone",
		viewLinks: typeof s.viewLinks === "boolean" ? s.viewLinks : d.viewLinks,
		table: readTableOptions(s.table),
		look: readLook(s.look),
		walk: readWalk(s.walk),
	};
}

/**
 * Nested frames: how the Infinite paper zooms without end.
 *
 * A double keeps about 16 digits, so one set of board coordinates can only go some ten thousand
 * billion times deeper than the board before two points a pixel apart become the same number.
 * The paper therefore splits space into frames, each 2^16 times finer than its parent:
 *
 * - The board is the root frame, "".
 * - A frame's children are the cells of a grid in it, CELL units wide; the child of cell (i, j)
 *   has its origin at (i × CELL, j × CELL) in the parent and its units are SCALE parent units, so
 *   one cell is CELL / SCALE = 2^20 child units wide.
 * - A frame's id is its path of cells from the board: "i,j/i,j/…". Frames are never stored:
 *   the id says where the frame is, at any depth.
 *
 * A point given in one frame is expressed in another by climbing to their common frame and going
 * down the other path, one level at a time with exact integer offsets, so it stays exact near the
 * frame it is expressed in, whatever the depth (points far away get large and are left out).
 */

/** Bits of zoom between a frame and its children. */
export const LEVEL_BITS = 16;
/** Child units per parent unit. */
export const LEVEL = 2 ** LEVEL_BITS;
/** Parent units per child unit. */
export const SCALE = 1 / LEVEL;
/** A cell's width in its parent's units. */
export const CELL = 16;
/** A cell's width in its own units. */
export const SPAN = CELL * LEVEL;

/**
 * Biggest coordinate a conversion returns. Points that far away are off any screen; keeping them
 * finite (instead of Infinity, and then NaN once subtracted) lets callers cull them normally,
 * however many levels apart two frames are. There is no deepest frame: depth is only a string.
 */
export const FAR = 1e200;

function sat(v: number): number {
	return v > FAR ? FAR : v < -FAR ? -FAR : v !== v ? 0 : v;
}

export interface Cell {
	i: number;
	j: number;
}

const cache = new Map<string, Cell[]>();

/** The path of a frame id ("" = the board). */
export function cellsOf(id: string | undefined): Cell[] {
	if (!id) return [];
	let cells = cache.get(id);
	if (cells) return cells;
	cells = [];
	for (const part of id.split("/")) {
		const [a, b] = part.split(",");
		const i = Number(a);
		const j = Number(b);
		if (!Number.isInteger(i) || !Number.isInteger(j)) return [];
		cells.push({ i, j });
	}
	if (cache.size > 2000) cache.clear();
	cache.set(id, cells);
	return cells;
}

export function idOf(cells: readonly Cell[]): string {
	return cells.map((c) => `${c.i},${c.j}`).join("/");
}

export function depthOf(id: string | undefined): number {
	return cellsOf(id).length;
}

/** A well-formed frame id (possibly ""). */
export function isFrameId(id: unknown): id is string {
	return typeof id === "string" && (id === "" || /^-?\d+,-?\d+(?:\/-?\d+,-?\d+)*$/.test(id));
}

/** The child frame holding point (x, y) of frame `id`, and the point in the child's units. */
export function childAt(id: string, x: number, y: number): { id: string; x: number; y: number } {
	const i = Math.floor(x / CELL);
	const j = Math.floor(y / CELL);
	return { id: id ? `${id}/${i},${j}` : `${i},${j}`, x: (x - i * CELL) * LEVEL, y: (y - j * CELL) * LEVEL };
}

/** The parent of frame `id` and point (x, y) of `id` in the parent's units. Null at the board. */
export function parentOf(id: string, x: number, y: number): { id: string; x: number; y: number } | null {
	const cells = cellsOf(id);
	const last = cells[cells.length - 1];
	if (!last) return null;
	return { id: idOf(cells.slice(0, -1)), x: last.i * CELL + x * SCALE, y: last.j * CELL + y * SCALE };
}

/** Units of frame `to` per unit of frame `from`. */
export function scaleBetween(from: string | undefined, to: string | undefined): number {
	// Clamped so that frames hundreds of levels apart give a huge or tiny finite number, never 0/Infinity.
	const bits = Math.max(-1000, Math.min(1000, LEVEL_BITS * (depthOf(to) - depthOf(from))));
	return 2 ** bits;
}

/** Point (x, y) of frame `from`, in frame `to`'s units (exact near `to`). */
export function convert(from: string | undefined, x: number, y: number, to: string | undefined): { x: number; y: number } {
	const a = cellsOf(from);
	const b = cellsOf(to);
	let common = 0;
	while (common < a.length && common < b.length && a[common]!.i === b[common]!.i && a[common]!.j === b[common]!.j) common++;
	// Up from `from` to the common frame.
	for (let k = a.length - 1; k >= common; k--) {
		x = sat(a[k]!.i * CELL + x * SCALE);
		y = sat(a[k]!.j * CELL + y * SCALE);
	}
	// Down `to`'s path: subtract each cell's corner (whole numbers) before scaling up.
	for (let k = common; k < b.length; k++) {
		x = sat((x - b[k]!.i * CELL) * LEVEL);
		y = sat((y - b[k]!.j * CELL) * LEVEL);
	}
	return { x, y };
}

/**
 * Where a camera should be anchored: the deepest frame in which its zoom (px per unit) stays
 * between `low` and `high`, and its middle within the frame's cell (a neighbouring cell when it
 * moved out). Returns the camera unchanged when it already fits.
 */
export function anchor(cam: { f: string; cx: number; cy: number; z: number }, low = 2, high = 2 ** 18): { f: string; cx: number; cy: number; z: number } {
	let { f, cx, cy, z } = cam;
	// Out of its cell (panned far while deep): the same point in the neighbouring cell.
	const cells = cellsOf(f);
	if (cells.length && (cx < 0 || cy < 0 || cx >= SPAN || cy >= SPAN) && Number.isFinite(cx) && Number.isFinite(cy)) {
		const di = Math.floor(cx / SPAN);
		const dj = Math.floor(cy / SPAN);
		const last = cells[cells.length - 1]!;
		f = idOf([...cells.slice(0, -1), { i: last.i + di, j: last.j + dj }]);
		cx -= di * SPAN;
		cy -= dj * SPAN;
	}
	for (let guard = 0; guard < 64 && z > high; guard++) {
		const c = childAt(f, cx, cy);
		f = c.id;
		cx = c.x;
		cy = c.y;
		z *= SCALE;
	}
	for (let guard = 0; guard < 64 && z < low && f; guard++) {
		const p = parentOf(f, cx, cy)!;
		f = p.id;
		cx = p.x;
		cy = p.y;
		z *= LEVEL;
	}
	return { f, cx, cy, z };
}

/** log10 of a zoom given in frame `f` as a zoom on the board (it may be far beyond what a double holds). */
export function boardZoomLog10(f: string | undefined, z: number): number {
	return Math.log10(z) + depthOf(f) * LEVEL_BITS * Math.log10(2);
}

/** One coordinate (axis 0: x, 1: y) of frame `from` in frame `to` (as convert, for one axis). */
export function convertAxis(from: string | undefined, v: number, to: string | undefined, axis: 0 | 1): number {
	const a = cellsOf(from);
	const b = cellsOf(to);
	let common = 0;
	while (common < a.length && common < b.length && a[common]!.i === b[common]!.i && a[common]!.j === b[common]!.j) common++;
	for (let k = a.length - 1; k >= common; k--) v = sat((axis === 0 ? a[k]!.i : a[k]!.j) * CELL + v * SCALE);
	for (let k = common; k < b.length; k++) v = sat((v - (axis === 0 ? b[k]!.i : b[k]!.j) * CELL) * LEVEL);
	return v;
}

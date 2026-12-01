/**
 * Named groups of the table of contents on the board (Lyndilsaid Extension): a group's name is a
 * real card of the map, and the group's cells are that card's children. So a named group is a
 * level of the hierarchy everywhere: a line of the Markdown outline with its cells below it, a
 * card in the column view, a card with its branch on the board.
 *
 * The arrangement says which group each cell is in; `syncHierarchy` makes the board's arrows say
 * the same (a cell moved into a named group hangs from its name, one moved out from the level's
 * parent again). Run inside the caller's undo step.
 */
import type { ModuleContext } from "../../core/module";
import type { EdgeSide } from "../../data/json-canvas";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { directionBetween, type Dir } from "../mindmap/tree";
import { nodeText } from "../canvas-markdown/structure";
import { randomId } from "../shared";
import { mapModel } from "./map-model";
import { namedGroups, parentsIn, type TocArrangement } from "./toc-layout";
import { treeParent } from "./walk";

const SIDE: Record<Dir, EdgeSide> = { right: "right", left: "left", down: "bottom", up: "top" };
const OPPOSITE: Record<Dir, EdgeSide> = { right: "left", left: "right", down: "top", up: "bottom" };

/** The standard name of new named groups (set by the Named groups module; a square when it is off). */
export const namedGroupsHost: { defaultName: () => string; enabled: boolean } = { defaultName: () => "■", enabled: false };

/** Hangs `child` from `to` (null: from nothing), taking away its arrow from `from`; the arrow keeps its color. */
export function moveUnder(canvas: CanvasLike, child: CanvasNodeLike, from: string | null, to: CanvasNodeLike | null): void {
	let color = "";
	if (from)
		for (const e of canvas.getEdgesForNode(child)) {
			if (e.to.node !== child || e.from.node.id !== from) continue;
			color ||= e.color;
			canvas.removeEdge(e);
		}
	if (!to) return;
	const dir = directionBetween(to, child);
	canvas.importData({ nodes: [], edges: [{ id: randomId(), fromNode: to.id, fromSide: SIDE[dir], toNode: child.id, toSide: OPPOSITE[dir], ...(color ? { color } : {}) }] }, false);
}

/**
 * Makes the board's hierarchy match `arr` (the arrangement of `levelParent`'s grid on `page`):
 * every card under the name of the innermost named group around it, else under the level's
 * parent. Names that `before` had and `arr` no longer has, left without children and still
 * carrying the standard name, are removed (they were only placeholders).
 */
export function syncHierarchy(ctx: ModuleContext<object>, canvas: CanvasLike, arr: TocArrangement, levelParent: string, page: string, before?: TocArrangement): void {
	const { nodes, edges } = mapModel(ctx, canvas, page);
	const names = new Set([...namedGroups(arr).keys(), ...namedGroups(before).keys()]);
	for (const [id, want] of parentsIn(arr, levelParent)) {
		const node = canvas.nodes.get(id);
		if (!node) continue;
		// Only moves into, out of or between named groups touch the arrows (a card with two
		// parents, a cross link, stays as it is).
		const parents = edges.filter((e) => e.to === id && e.from !== id).map((e) => e.from);
		if (parents.includes(want) || (want === "" && !parents.length)) continue;
		const have = parents.find((p) => names.has(p)) ?? treeParent(nodes, edges, id, new Map()) ?? "";
		if (!names.has(want) && !names.has(have)) continue;
		const to = want ? (canvas.nodes.get(want) ?? null) : null;
		if (want && !to) continue;
		moveUnder(canvas, node, have || null, to);
	}
	if (!before) return;
	const now = namedGroups(arr);
	for (const card of namedGroups(before).keys()) {
		if (now.has(card)) continue;
		const node = canvas.nodes.get(card);
		if (!node) continue;
		const hasKids = [...canvas.edges.values()].some((e) => e.from.node === node && e.to.node !== node);
		if (!hasKids && nodeText(node.getData()).trim() === namedGroupsHost.defaultName().trim()) canvas.removeNode(node);
	}
}

/** A new name card for a group whose cells are `cells`: the standard name, left of (or before) the first cell. */
export function createNameCard(canvas: CanvasLike, cells: readonly CanvasNodeLike[], rtl: boolean): CanvasNodeLike {
	const size = canvas.config.defaultTextNodeDimensions;
	const left = Math.min(...cells.map((c) => c.x));
	const right = Math.max(...cells.map((c) => c.x + c.width));
	const top = Math.min(...cells.map((c) => c.y));
	const pos = { x: rtl ? right + 80 : left - size.width - 80, y: top };
	return canvas.createTextNode({ pos, size, text: namedGroupsHost.defaultName(), save: false, focus: false });
}

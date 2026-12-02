/**
 * Named groups of the table of contents on the board (Lyndilsaid Extension): a named group is a
 * canvas group, its label the name, holding the group's cells. The group is a level of the
 * hierarchy everywhere: a line of the Markdown outline with its cells below it, a card in the
 * column view, a group with its cards on the board (arrows into it count as arrows to the group).
 *
 * The arrangement says which group each cell is in; `syncBoard` moves cards into and out of the
 * boxes and fits the boxes around them (see named-board.ts). Run inside the caller's undo step.
 */
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import type { EdgeSide } from "../../data/json-canvas";
import { directionBetween, type Dir } from "../mindmap/tree";
import { nodeType, randomId } from "../shared";
import { SCHEMA_KEY } from "../../data/schema";
import { nodeText } from "../canvas-markdown/structure";
import { GROUP_PAD, planBoard, type Box } from "./named-board";
import { relayoutMap, type DataHost } from "../auto-layout/arrange";
import { logError } from "../../core/log";
import { cardsOf, namedGroups, parentsIn, withoutCells, type TocArrangement } from "./toc-layout";

const SIDE: Record<Dir, EdgeSide> = { right: "right", left: "left", down: "bottom", up: "top" };
const OPPOSITE: Record<Dir, EdgeSide> = { right: "left", left: "right", down: "top", up: "bottom" };

/** The standard name of new named groups (set by the Named groups module; a square when it is off). */
export const namedGroupsHost: { defaultName: () => string; enabled: boolean } = { defaultName: () => "■", enabled: false };

/** The group box on the board that names a group, if `id` is one. */
export function nameBox(canvas: CanvasLike, id: string | undefined): CanvasNodeLike | null {
	const node = id ? canvas.nodes.get(id) : undefined;
	return node && nodeType(node) === "group" ? node : null;
}

/** The name a named group shows (its box's label). */
export function nameOf(node: CanvasNodeLike): string {
	return node.getData().label ?? node.label ?? "";
}

/** Changes the name of a named group (its box's label). */
export function setName(node: CanvasNodeLike, label: string): void {
	const data = node.getData();
	if ((data.label ?? "") === label) return;
	node.setData({ ...data, label });
}

/** A new box with the standard name around `cells` (syncBoard fits it). */
export function createNameBox(canvas: CanvasLike, cells: readonly CanvasNodeLike[], label = namedGroupsHost.defaultName()): CanvasNodeLike | null {
	if (!cells.length) return null;
	const x = Math.min(...cells.map((c) => c.x)) - GROUP_PAD;
	const y = Math.min(...cells.map((c) => c.y)) - GROUP_PAD;
	const width = Math.max(...cells.map((c) => c.x + c.width)) + GROUP_PAD - x;
	const height = Math.max(...cells.map((c) => c.y + c.height)) + GROUP_PAD - y;
	const id = randomId();
	canvas.importData({ nodes: [{ id, type: "group", label, x, y, width, height }], edges: [] }, false);
	return canvas.nodes.get(id) ?? null;
}

/**
 * Makes the board match `arr`: every card of a named group inside its box, the boxes fitted around
 * their cards. Names that `before` had and `arr` no longer has lose their box (the cards stay).
 */
export function syncBoard(canvas: CanvasLike, arr: TocArrangement, before?: TocArrangement): boolean {
	let changed = false;
	const names = new Set([...namedGroups(arr).keys()].filter((id) => nameBox(canvas, id)));
	if (before)
		for (const id of namedGroups(before).keys()) {
			if (names.has(id) || namedGroups(arr).has(id)) continue;
			const box = nameBox(canvas, id);
			if (box) {
				canvas.removeNode(box);
				changed = true;
			}
		}
	if (!names.size) return changed;
	// Pen strokes stuck to a card (ink carriers) are not cards of their own: they go where their card goes.
	const anchorOf = (n: CanvasNodeLike) => ((n.getData() as Record<string, unknown>)[SCHEMA_KEY] as { anchor?: string } | undefined)?.anchor;
	const stuck = new Map<string, CanvasNodeLike[]>();
	for (const n of canvas.nodes.values()) {
		const a = anchorOf(n);
		if (a) stuck.set(a, [...(stuck.get(a) ?? []), n]);
	}
	const all: Box[] = [...canvas.nodes.values()].filter((n) => !anchorOf(n)).map((n) => ({ id: n.id, x: n.x, y: n.y, width: n.width, height: n.height, group: nodeType(n) === "group" }));
	const plan = planBoard(all, parentsIn(arr, ""), names);
	for (const [id, r] of plan) {
		const node = canvas.nodes.get(id);
		if (!node) continue;
		const dx = r.x - node.x;
		const dy = r.y - node.y;
		// The drawing module moves the ink of a moved card itself: move only what it left behind.
		const ink = (stuck.get(id) ?? []).map((n) => ({ n, x: n.x, y: n.y }));
		// Only real changes: a resize to the same size is not free (see CLAUDE.md).
		if (node.width === r.width && node.height === r.height) node.moveTo({ x: r.x, y: r.y });
		else node.moveAndResize(r);
		if ((dx || dy) && nodeType(node) !== "group") for (const s of ink) if (s.n.x === s.x && s.n.y === s.y) s.n.moveTo({ x: s.x + dx, y: s.y + dy });
		changed = true;
	}
	return changed;
}

/**
 * Cards linked to another parent by hand (dropped on a card's child / sibling target) leave the
 * grids they were in, and their named groups: only the cards move, the groups stay where they are.
 * Run inside the caller's undo step.
 */
export function leaveGrids(ctx: DataHost, canvas: CanvasLike, cards: readonly string[]): void {
	const root = ctx.data.root(canvas);
	const all = { ...(root.get().tocLayouts ?? {}) };
	const set = new Set(cards);
	let changed = false;
	for (const [key, arr] of Object.entries(all)) {
		if (!arr.rows.some((row) => row.some((b) => cardsOf(b.tree).some((c) => set.has(c))))) continue;
		const next = withoutCells(arr, set);
		all[key] = next;
		changed = true;
		if (namedGroups(arr).size) syncBoard(canvas, next, arr);
	}
	if (changed) root.set({ tocLayouts: all });
}

/**
 * A map with a recorded layout (auto layout) arranges itself again after its named groups changed
 * on the board, as after a card dropped into it. `parent`: the card whose grid changed (never a
 * card in a named group: the layout would lay that one out on its own). Call right after the undo step.
 */
export function relayoutAfter(ctx: DataHost, canvas: CanvasLike, parent: string): void {
	const start = canvas.nodes.get(parent);
	if (start && nodeType(start) !== "group") void relayoutMap(ctx, canvas, start).catch((e) => logError("[overpowered-canvas] named groups: layout", e));
}

/**
 * A card dropped on a group's name: its text becomes the name, and the card goes away. Arrows
 * that left the card now leave the group, so its children stay in the map.
 */
export function cardToName(canvas: CanvasLike, card: CanvasNodeLike, box: CanvasNodeLike): void {
	setName(box, nodeText(card.getData()).trim());
	const out = [...canvas.getEdgesForNode(card)].filter((e) => e.from.node === card && e.to.node !== card && e.to.node !== box);
	const edges = out.map((e) => {
		const d = e.getData();
		return { ...d, id: randomId(), fromNode: box.id };
	});
	canvas.removeNode(card);
	if (edges.length) canvas.importData({ nodes: [], edges }, false);
}

/** A group's name taken out as a card of its own, below the box; the name becomes the standard one. */
export function nameToCard(canvas: CanvasLike, box: CanvasNodeLike, parent: CanvasNodeLike | null): CanvasNodeLike | null {
	const text = nameOf(box).trim();
	if (!text || text === namedGroupsHost.defaultName().trim()) return null;
	const size = canvas.config.defaultTextNodeDimensions;
	const card = canvas.createTextNode({ pos: { x: box.x, y: box.y + box.height + 20 }, size, text, save: false, focus: false });
	setName(box, namedGroupsHost.defaultName());
	if (parent) {
		const dir = directionBetween(parent, card);
		canvas.importData({ nodes: [], edges: [{ id: randomId(), fromNode: parent.id, fromSide: SIDE[dir], toNode: card.id, toSide: OPPOSITE[dir] }] }, false);
	}
	return card;
}

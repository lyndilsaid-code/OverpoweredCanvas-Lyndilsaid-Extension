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
import { GROUP_PAD, gridRects, planBoard, type Box, type GridTree } from "./named-board";
import { relayoutMap, type DataHost } from "../auto-layout/arrange";
import { logError } from "../../core/log";
import { cardsOf, isGroup, namedGroups, parentsIn, withoutCells, type TocArrangement, type TocGroupStyle, type TocTree } from "./toc-layout";

const SIDE: Record<Dir, EdgeSide> = { right: "right", left: "left", down: "bottom", up: "top" };
const OPPOSITE: Record<Dir, EdgeSide> = { right: "left", left: "right", down: "top", up: "bottom" };

/** The standard name of new named groups (set by the Named groups module; a square when it is off). */
export const namedGroupsHost: {
	defaultName: () => string;
	enabled: boolean;
	/** The grid's outline color preset of each depth (settings of the Presentation module). */
	levelColors: () => (string | undefined)[];
} = { defaultName: () => "■", enabled: false, levelColors: () => [] };

/**
 * The named groups of `arr` laid out as in the grid (outermost first), each with the color its
 * outline has in the grid (its own when picked by hand, else its depth's preset, else its automatic one).
 */
function namedLayout(arr: TocArrangement, names: ReadonlySet<string>): { trees: GridTree[]; colors: Map<string, string> } {
	const trees: GridTree[] = [];
	const colors = new Map<string, string>();
	const levels = namedGroupsHost.levelColors();
	const colorOf = (style: TocGroupStyle, depth: number) => (style.colorSet ? style.color : undefined) ?? levels[depth] ?? style.color;
	const grid = (tree: TocTree, depth: number): string | GridTree => {
		if (typeof tree === "string") return tree;
		const box = tree.group?.card && names.has(tree.group.card) ? tree.group.card : undefined;
		if (box && tree.group) {
			const c = colorOf(tree.group, depth);
			if (c) colors.set(box, c);
		}
		return { dir: tree.dir, items: tree.items.map((i) => grid(i, tree.group ? depth + 1 : depth)), ...(box ? { box } : {}) };
	};
	/** The outermost named sub-groups of an unnamed tree. */
	const find = (tree: TocTree, depth: number) => {
		if (typeof tree === "string") return;
		if (tree.group?.card && names.has(tree.group.card)) {
			const g = grid(tree, depth);
			if (typeof g !== "string") trees.push(g);
			return;
		}
		for (const item of tree.items) find(item, tree.group ? depth + 1 : depth);
	};
	for (const block of arr.rows.flat()) {
		if (block.card && names.has(block.card)) {
			const c = colorOf(block, 0);
			if (c) colors.set(block.card, c);
			const inner = typeof block.tree === "string" ? { dir: "col" as const, items: [block.tree] } : { dir: block.tree.dir, items: block.tree.items.map((i) => grid(i, 1)) };
			trees.push({ ...inner, box: block.card });
		} else find(block.tree, isGroup(block) ? 1 : 0);
	}
	return { trees, colors };
}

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
	// Inside each named group, the cards stand as in the grid (rows, columns, sub-groups in their boxes).
	const { trees, colors } = namedLayout(arr, names);
	const byId = new Map(all.map((b) => [b.id, b]));
	const sizes = new Map(all.filter((b) => !b.group).map((b) => [b.id, { width: b.width, height: b.height }]));
	for (const tree of trees) {
		const box = byId.get(tree.box!);
		if (!box) continue;
		for (const [id, r] of gridRects(tree, sizes, { x: box.x, y: box.y })) {
			const b = byId.get(id);
			if (b) Object.assign(b, r);
		}
	}
	const plan = planBoard(all, parentsIn(arr, ""), names);
	// Planned from the laid-out places: every card and box that is not where it now stands moves.
	for (const b of all) {
		const node = canvas.nodes.get(b.id);
		if (node && !plan.has(b.id) && (node.x !== b.x || node.y !== b.y || node.width !== b.width || node.height !== b.height)) plan.set(b.id, { x: b.x, y: b.y, width: b.width, height: b.height });
	}
	// The boxes take the colors their outlines have in the grid.
	for (const [id, color] of colors) {
		const box = canvas.nodes.get(id);
		if (box && (box.color ?? "") !== color) {
			box.setColor(color);
			changed = true;
		}
	}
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

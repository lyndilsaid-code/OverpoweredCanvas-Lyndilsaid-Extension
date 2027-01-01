import { Notice, setIcon, type EventRef } from "obsidian";
import { canvasModes, numberIn, textIn } from "../../core/canvas-modes";
import { inPanel } from "../../core/panel-leaf";
import { navSpeed, navSpeedHost } from "../nav-speed/layer";
import type { ModuleContext } from "../../core/module";
import { logError } from "../../core/log";
import type { EdgeSide } from "../../data/json-canvas";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { relayoutMap } from "../auto-layout/arrange";
import { copyCardStyle, layoutNewCard } from "../mindmap/new-card";
import { inkHost } from "../drawing/api";
import { drawerHost, noteBlocksHost, viewTargets, type ViewSpot } from "../note-blocks/api";
import { growthOf, makeSiblingRoom } from "../mindmap/room";
import { recordChild } from "../mindmap/order-store";
import { childPosition, childrenOf, descendants, directionBetween, type Dir, type TNode } from "../mindmap/tree";
import { pagesHost } from "../pages/api";
import { canvasDirection, centerOn, mutate, nodeType, randomId, selectedNodes } from "../shared";
import { marksHost, type MarkMode } from "../text-highlight/api";
import { tableMove } from "../infinite-map/table-edit";
import { DropZones, dropPlace, inSmallGrid } from "./column-drop";
import { placeBeside } from "./grid-places";
import type { Place } from "../../ui/place-signs";
import { pasteClip } from "./grid-actions";
import { ColumnView, type ColumnHost, type ColumnOptions, type ColumnTool } from "./columns";
import { embeddedSpot } from "./toc";
import { mapModel, shownInMap as shown } from "./map-model";
import { clampSplits, columnPanesHost, defaultSplits, isPaneLayout, moveSplit, paneCount, paneDividers, paneRects, showPanesMenu, type PaneLayout } from "./panes";
import { largestRoot, orderedChildren, pathTo, tapDirection, treeParent, treeStep, walkStep } from "./walk";

/** What the arrow keys follow: the map's hierarchy, or where the cards sit. */
export type WalkKeys = "tree" | "layout";

export interface WalkOptions {
	keys: WalkKeys;
	/** A tap on the empty board around the card acts as an arrow key. */
	tapZones: boolean;
	/** Small arrows around the card, where a step is possible. */
	hints: boolean;
	columns: ColumnOptions;
	/** Your own colors (shared with the grid). */
	palette: string[];
}

interface Walk {
	/** The file walked: a tab that opens another canvas keeps its canvas object. */
	file: string;
	start: string;
	current: string;
	/** Per parent: the child last visited under it. */
	visited: Map<string, string>;
	wasReadonly: boolean;
	hints: HTMLElement | null;
	columns: ColumnView | null;
	/** The way down to the current card, as the column view last showed it. */
	path: string[];
	/** The tool used in the column view, if any. */
	tool: ColumnTool | null;
	/** Changes on the board waiting to be shown in the column view. */
	pending: { ink: boolean; all: boolean; timer: number };
	/** The card just added from the column view, and the undo step before it. */
	fresh: { id: string; step: number; back: string } | null;
	/**
	 * The column view in panes: each pane has its own view and its own way through the map. The
	 * pane in use keeps its way in the walk itself (`columns`, `current`, `visited`, `path`,
	 * `fresh`), so everything else acts on it; its entry here is brought up to date when another
	 * pane is taken.
	 */
	panes: ColumnPane[];
	layout: PaneLayout;
	splits: number[];
	active: number;
	lines: HTMLElement[];
	cleanup: () => void;
}

interface ColumnPane {
	view: ColumnView;
	current: string;
	visited: Map<string, string>;
	path: string[];
	fresh: Walk["fresh"];
}

const WALK_KEYS = ["walk.up", "walk.down", "walk.left", "walk.right", "walk.end", "walk.start", "walk.zoomIn", "walk.zoomOut"] as const;
const COLUMN_KEYS = ["columns.child", "columns.sibling", "columns.edit"] as const;
const SIDE: Record<Dir, EdgeSide> = { right: "right", left: "left", down: "bottom", up: "top" };
const OPPOSITE: Record<Dir, EdgeSide> = { right: "left", left: "right", down: "top", up: "bottom" };

/**
 * A new card under `parent` (after `after` among its children, else last), placed on the
 * board as a mind map places it: beside the parent and its other children, making room among
 * them, linked by an arrow; inside a group when the parent is a group. One undo step.
 */
export function createCard(ctx: ModuleContext<object>, canvas: CanvasLike, parent: CanvasNodeLike, held: TNode[], after: CanvasNodeLike | null): CanvasNodeLike | null {
	const size = canvas.config.defaultTextNodeDimensions;
	let created: CanvasNodeLike | null = null;
	const ok = mutate(ctx, canvas, () => {
		if (nodeType(parent) === "group") {
			// What the group holds reads top to bottom: the new card goes below `after` (the
			// cards under it move down) or below the last one.
			const below = after && held.some((h) => h.id === after.id) ? after : null;
			const lowest = held.reduce<TNode | null>((low, h) => (!low || h.y + h.height > low.y + low.height ? h : low), null);
			const anchor = below ?? lowest;
			const pos = anchor ? { x: anchor.x, y: anchor.y + anchor.height + GROUP_PAD } : { x: parent.x + GROUP_PAD, y: parent.y + GROUP_PAD * 2 };
			if (below) {
				for (const h of held) {
					const n = canvas.nodes.get(h.id);
					if (n && n !== below && n.y >= below.y + below.height) n.moveTo({ x: n.x, y: n.y + size.height + GROUP_PAD });
				}
			}
			created = canvas.createTextNode({ pos, size, save: false, focus: false });
			copyCardStyle(ctx, after ?? held.map((h) => canvas.nodes.get(h.id)).find((n) => !!n), created);
			// The group grows around everything it holds.
			const inside = [created, ...held.map((h) => canvas.nodes.get(h.id)).filter((n): n is CanvasNodeLike => !!n)];
			const right = Math.max(parent.x + parent.width, ...inside.map((n) => n.x + n.width + GROUP_PAD));
			const bottom = Math.max(parent.y + parent.height, ...inside.map((n) => n.y + n.height + GROUP_PAD));
			if (right > parent.x + parent.width || bottom > parent.y + parent.height) parent.moveAndResize({ x: parent.x, y: parent.y, width: right - parent.x, height: bottom - parent.y });
			return;
		}
		const linked = after && [...canvas.edges.values()].some((e) => e.from.node === parent && e.to.node === after);
		let dir: Dir;
		let pos: { x: number; y: number };
		if (after && linked) {
			dir = directionBetween(parent, after);
			pos = makeSiblingRoom(canvas, parent, after, size);
		} else {
			dir = growthOf(canvas, parent);
			const kids = childrenOf(
				[...canvas.edges.values()].map((e) => ({ from: e.from.node.id, to: e.to.node.id })),
				parent.id,
			)
				.map((id) => canvas.nodes.get(id))
				.filter((n): n is CanvasNodeLike => !!n);
			pos = childPosition(parent, kids, size, dir);
		}
		created = canvas.createTextNode({ pos, size, save: false, focus: false });
		copyCardStyle(ctx, after && linked ? after : parent, created);
		const color = parent.color;
		canvas.importData({ nodes: [], edges: [{ id: randomId(), fromNode: parent.id, fromSide: SIDE[dir], toNode: created.id, toSide: OPPOSITE[dir], ...(color ? { color } : {}) }] }, false);
		recordChild(ctx, canvas, parent, created, after && linked ? after.id : undefined);
	});
	if (!ok || !created) return null;
	const card: CanvasNodeLike = created;
	// A map with a recorded layout arranges itself again, as after a card dropped into it.
	if (nodeType(parent) !== "group") layoutNewCard(ctx, canvas, card, after?.id);
	return card;
}
/** A press that moved less than this is a tap (jump to that card). */
const TAP_MOVE = 6;
const ZOOM_STEP = 0.5;
/** The cards nothing leads to, as they are read on the board. */
function rootsOf(nodes: Map<string, TNode>, edges: readonly { from: string; to: string }[]): string[] {
	const led = new Set(edges.map((e) => e.to));
	return [...nodes.values()].filter((n) => !led.has(n.id)).sort((a, b) => a.y - b.y || a.x - b.x).map((n) => n.id);
}

/** Board changes are shown in the column view this long after the last one. */
const REFRESH_MS = 80;
/** Ink alone is drawn again sooner: the pen's stroke waits for it (no blink after pen-up). */
const INK_REFRESH_MS = 16;
/** Room around a card added inside a group. */
const GROUP_PAD = 20;
/** Controls drawn by the walk: a tap on them is not a tap on the board. */
const WALK_UI = ".opc-walk-pad, .opc-walk-hints, .opc-columns";
const DIRS: Dir[] = ["up", "down", "left", "right"];
const LABELS = { up: "presentation.walk.up", down: "presentation.walk.down", left: "presentation.walk.left", right: "presentation.walk.right" } as const;

/**
 * Walking through a map without slides: the arrow keys (or the on-screen arrows) move along the
 * map's links at the current zoom. Read-only on the board; Esc ends it. The column view shows the
 * map as columns, one page at a time, and lets cards be added, edited, marked and drawn on.
 */
/** Top to bottom columns: down goes to the children, up to the parent, left and right along the siblings. */
const DOWNWARD: Record<Dir, Dir> = { up: "left", down: "right", left: "up", right: "down" };

export function enableWalk(ctx: ModuleContext<object>, presenting: (canvas: CanvasLike) => boolean, options: () => WalkOptions, flipColumns: () => void, keepColor: (hex: string) => void, setColumnOption: ColumnHost["setOption"]) {
	const walks = new Map<CanvasLike, Walk>();

	const pageOf = (node: CanvasNodeLike | undefined) => (node && pagesHost.api ? pagesHost.api.pageOf(node) : "");
	/** The page the column view shows: the current card's. */
	const columnPage = (canvas: CanvasLike, walk: Walk) => pageOf(canvas.nodes.get(walk.current));

	const model = (canvas: CanvasLike, page?: string) => mapModel(ctx, canvas, page);
	const modelFor = (canvas: CanvasLike, walk: Walk) => model(canvas, walk.columns ? columnPage(canvas, walk) : undefined);

	const nextFrom = (canvas: CanvasLike, walk: Walk, dir: Dir) => {
		const { nodes, edges, order } = modelFor(canvas, walk);
		const rtl = canvasDirection(canvas) === "rtl";
		// The column view shows the hierarchy, so its arrows always follow it.
		const byTree = options().keys === "tree" || !!walk.columns;
		return { edges, next: byTree ? treeStep(nodes, edges, walk.current, dir, walk.visited, rtl, order) : walkStep(nodes, edges, walk.current, dir, walk.visited) };
	};

	const labelOf = (move: Dir) => (options().keys === "tree" && move === "left" ? "presentation.walk.parent" : options().keys === "tree" && move === "right" ? "presentation.walk.child" : LABELS[move]);

	/** Keeps the arrows the same size on screen at any zoom. */
	const sizeHints = (canvas: CanvasLike, walk: Walk) => walk.hints?.setCssProps({ "--opc-hint-unit": String(1 / canvas.scale) });

	/** The arrows around the current card: only where a step leads somewhere. */
	const drawHints = (canvas: CanvasLike, walk: Walk) => {
		walk.hints?.remove();
		walk.hints = null;
		const node = canvas.nodes.get(walk.current);
		if (!node || walk.columns || !options().hints) return;
		const hints = node.nodeEl.createDiv({ cls: "opc-walk-hints", attr: { dir: "ltr" } });
		walk.hints = hints;
		sizeHints(canvas, walk);
		// Each arrow does what the same arrow of the walking pad does (by the hierarchy: right is
		// always deeper, left always back up), wherever the cards sit on the board.
		for (const dir of DIRS) {
			if (!nextFrom(canvas, walk, dir).next) continue;
			const hint = hints.createEl("button", { cls: `clickable-icon opc-walk-hint opc-walk-hint-${dir}`, attr: { "aria-label": ctx.t(labelOf(dir)) } });
			setIcon(hint, `arrow-${dir}`);
			hint.addEventListener("pointerdown", (evt) => evt.stopPropagation());
			hint.addEventListener("click", (evt) => {
				evt.preventDefault();
				evt.stopPropagation();
				step(canvas, dir, "tap");
			});
		}
	};

	/** What the column view shows for the current card. `keep`: same zoom and scroll (a refresh). */
	const drawColumns = (canvas: CanvasLike, walk: Walk, keep = false) => {
		if (walk.columns) walk.path = drawPane(canvas, walk.columns, walk.current, walk.visited, keep);
	};
	/** Draws one view of the column view at `current`; returns the way down to it. */
	const drawPane = (canvas: CanvasLike, view: ColumnView, current: string, visited: Map<string, string>, keep: boolean): string[] => {
		const { nodes, edges, order } = model(canvas, pageOf(canvas.nodes.get(current)));
		const rtl = canvasDirection(canvas) === "rtl";
		const path = pathTo(nodes, edges, current, visited);
		const ids = (list: { id: string }[]) => list.map((n) => n.id);
		const columns = path.map((id, i) => ({ ids: i === 0 ? [id] : ids(orderedChildren(nodes, edges, path[i - 1]!, rtl, order)), active: id }));
		const children = ids(orderedChildren(nodes, edges, current, rtl, order));
		if (children.length) columns.push({ ids: children, active: "" });
		view.show(columns, current, path, keep);
		return path;
	};

	// ---------- the column view in panes ----------

	/** The panes that are not in use, with their own way through the map. */
	const otherPanes = (walk: Walk) => walk.panes.filter((_, i) => i !== walk.active);
	const allViews = (walk: Walk) => walk.panes.map((p, i) => (i === walk.active && walk.columns ? walk.columns : p.view));

	/** The layout of the panes of a note is kept on this device, with each pane's card. */
	const paneKey = (canvas: CanvasLike) => `opc-columns-panes|${ctx.app.vault.getName()}|${canvas.view?.file?.path ?? ""}`;
	const storePanes = (canvas: CanvasLike, walk: Walk) => {
		if (inPanel(canvas)) return;
		try {
			if (walk.layout === "1") window.localStorage.removeItem(paneKey(canvas));
			else window.localStorage.setItem(paneKey(canvas), JSON.stringify({ layout: walk.layout, splits: walk.splits, cards: walk.panes.map((p, i) => (i === walk.active ? walk.current : p.current)) }));
		} catch {
			// Storage can be off (private mode): the panes just aren't remembered.
		}
	};
	const loadPanes = (canvas: CanvasLike): { layout: PaneLayout; splits: number[]; cards: string[] } | null => {
		if (inPanel(canvas)) return null;
		try {
			const raw = JSON.parse(window.localStorage.getItem(paneKey(canvas)) ?? "null") as { layout?: unknown; splits?: unknown; cards?: unknown } | null;
			if (!raw || !isPaneLayout(raw.layout) || raw.layout === "1") return null;
			const splits = Array.isArray(raw.splits) ? raw.splits.filter((v): v is number => typeof v === "number") : [];
			const cards = Array.isArray(raw.cards) ? raw.cards.map((v) => (typeof v === "string" ? v : "")) : [];
			return { layout: raw.layout, splits: clampSplits(raw.layout, splits), cards };
		} catch {
			return null;
		}
	};

	/** Takes the pane showing `view`: its way through the map becomes the walk's. */
	const activate = (canvas: CanvasLike, walk: Walk, view: ColumnView, endTools = true): boolean => {
		const i = walk.panes.findIndex((p) => p.view === view);
		if (i < 0 || i === walk.active || !walk.columns) return false;
		// Tools belong to the pane they were taken in.
		if (endTools) {
			endTool(canvas, walk);
			walk.columns.setTool(null);
		}
		walk.panes[walk.active] = { view: walk.columns, current: walk.current, visited: walk.visited, path: walk.path, fresh: walk.fresh };
		const next = walk.panes[i]!;
		canvas.nodes.get(walk.current)?.nodeEl.removeClass("opc-walk-current");
		walk.active = i;
		walk.columns = next.view;
		walk.current = next.current;
		walk.visited = next.visited;
		walk.path = next.path;
		walk.fresh = next.fresh;
		canvas.nodes.get(walk.current)?.nodeEl.addClass("opc-walk-current");
		for (const [k, p] of walk.panes.entries()) p.view.el.toggleClass("is-active-pane", walk.layout !== "1" && k === i);
		return true;
	};
	/** Runs `fn` on the pane showing `view` (taking it), as the user acts there. */
	const inPane = (canvas: CanvasLike, view: ColumnView) => {
		const walk = walks.get(canvas);
		if (walk) activate(canvas, walk, view);
	};

	const placePanes = (canvas: CanvasLike, walk: Walk) => {
		for (const line of walk.lines) line.remove();
		walk.lines = [];
		if (walk.layout === "1") {
			walk.panes[0]?.view.place(null);
			return;
		}
		const rects = paneRects(walk.layout, walk.splits);
		walk.panes.forEach((p, i) => p.view.place(rects[i] ?? null, i === walk.active));
		const pct = (v: number) => `${(v * 100).toFixed(3)}%`;
		walk.lines = paneDividers(walk.layout, walk.splits).map((div, index) => {
			const line = canvas.wrapperEl.createDiv({ cls: `opc-toc-pane-line opc-columns-pane-line is-${div.axis}` });
			line.setCssStyles({ left: pct(div.x), top: pct(div.y), width: div.axis === "x" ? "" : pct(div.w), height: div.axis === "y" ? "" : pct(div.h) });
			line.addEventListener("pointerdown", (e) => {
				e.preventDefault();
				e.stopPropagation();
				try {
					line.setPointerCapture(e.pointerId);
				} catch {
					// Synthetic pointers can't be captured.
				}
				line.addClass("is-dragging");
				const box = canvas.wrapperEl.getBoundingClientRect();
				const move = (ev: PointerEvent) => {
					const at = div.axis === "x" ? (ev.clientX - box.left) / Math.max(1, box.width) : (ev.clientY - box.top) / Math.max(1, box.height);
					walk.splits = moveSplit(walk.layout, walk.splits, div.split, at);
					const next = paneRects(walk.layout, walk.splits);
					walk.panes.forEach((p, i) => p.view.place(next[i] ?? null, i === walk.active));
					const d = paneDividers(walk.layout, walk.splits)[index];
					if (d) line.setCssStyles({ left: pct(d.x), top: pct(d.y), width: d.axis === "x" ? "" : pct(d.w), height: d.axis === "y" ? "" : pct(d.h) });
				};
				const up = () => {
					line.removeEventListener("pointermove", move);
					line.removeEventListener("pointerup", up);
					line.removeEventListener("pointercancel", up);
					line.removeClass("is-dragging");
					placePanes(canvas, walk);
					storePanes(canvas, walk);
				};
				line.addEventListener("pointermove", move);
				line.addEventListener("pointerup", up);
				line.addEventListener("pointercancel", up);
			});
			return line;
		});
	};

	/** Shows the column view in `layout`: panes are added (each at its kept card, or the card in use) or removed. */
	const setLayout = (canvas: CanvasLike, layout: PaneLayout, cards: string[] = [], splits?: number[]) => {
		const walk = walks.get(canvas);
		if (!walk?.columns) return;
		const n = paneCount(layout);
		// The pane in use stays: the last pane kept is taken if it goes.
		if (walk.active >= n) activate(canvas, walk, walk.panes[n - 1]!.view);
		while (walk.panes.length > n) walk.panes.pop()?.view.destroy();
		const added: ColumnPane[] = [];
		while (walk.panes.length < n) {
			const kept = cards[walk.panes.length];
			const pane: ColumnPane = { view: makeView(canvas), current: kept && canvas.nodes.has(kept) ? kept : walk.current, visited: new Map(walk.visited), path: [], fresh: null };
			walk.panes.push(pane);
			added.push(pane);
		}
		walk.splits = clampSplits(layout, splits ?? (layout === walk.layout ? walk.splits : defaultSplits(layout)));
		walk.layout = layout;
		placePanes(canvas, walk);
		for (const pane of added) pane.path = drawPane(canvas, pane.view, pane.current, pane.visited, false);
		storePanes(canvas, walk);
		ctx.events.emit("column-panes", canvas, layout);
	};

	const panesMenu = (canvas: CanvasLike, at: { x: number; y: number }) => {
		const walk = walks.get(canvas);
		if (walk?.columns) showPanesMenu((k) => ctx.t(k), walk.layout, at, (layout) => setLayout(canvas, layout, [], defaultSplits(layout)));
	};

	/** Closes every pane of the column view (it is turned off, or the walk ends). */
	const closePanes = (canvas: CanvasLike, walk: Walk) => {
		if (walk.columns) storePanes(canvas, walk);
		for (const line of walk.lines) line.remove();
		walk.lines = [];
		for (const view of allViews(walk)) view.destroy();
		walk.panes = [];
		walk.active = 0;
		walk.layout = "1";
		walk.columns = null;
	};

	const go = (canvas: CanvasLike, walk: Walk, id: string, from?: string, how?: "tap") => {
		const node = canvas.nodes.get(id);
		if (!node) return;
		canvas.nodes.get(walk.current)?.nodeEl.removeClass("opc-walk-current");
		if (from && from !== id) walk.visited.set(from, id);
		walk.current = id;
		// A card on another page: show that page first.
		pagesHost.api?.reveal(canvas, node);
		node.nodeEl.addClass("opc-walk-current");
		centerOn(canvas, node);
		drawHints(canvas, walk);
		drawColumns(canvas, walk);
		ctx.events.emit("map-walk-moved", canvas, node, how);
	};

	const step = (canvas: CanvasLike, dir: Dir, how?: "tap") => {
		const walk = walks.get(canvas);
		if (!walk) return;
		// The keys and the pad's arrows go the way the levels run on screen.
		if (walk.columns && options().columns.vertical) dir = DOWNWARD[dir];
		const { next, edges } = nextFrom(canvas, walk, dir);
		if (!next) return;
		// Each parent remembers the child visited last (going down, or along the siblings), so
		// going back up and down again returns there.
		const down = edges.some((e) => e.from === walk.current && e.to === next);
		const sharedParent = edges.find((e) => e.to === next && edges.some((f) => f.from === e.from && f.to === walk.current))?.from;
		go(canvas, walk, next, down ? walk.current : sharedParent, how);
	};

	const zoom = (canvas: CanvasLike, delta: number) => {
		const columns = walks.get(canvas)?.columns;
		if (columns) return columns.zoomBy(Math.pow(2, delta / 2));
		canvas.tZoom = Math.min(1, Math.max(-4, canvas.tZoom + delta));
		canvas.zoomCenter = null;
		canvas.markViewportChanged();
	};

	// ---------- the column view's tools ----------

	/** Ends the tool used in the column view (if any). */
	const endTool = (canvas: CanvasLike, walk: Walk) => {
		const tool = walk.tool;
		walk.tool = null;
		if (tool === "ink") inkHost.api?.stop(canvas);
		else if (tool) marksHost.api?.stop(canvas);
	};

	/** The tools the column view offers here: drawing, the highlighter and the text color tool. */
	const tools = (walk: Walk): ColumnTool[] => {
		if (walk.wasReadonly) return [];
		const out: ColumnTool[] = [];
		if (inkHost.api) out.push("ink");
		if (marksHost.api) out.push("highlight", "color");
		return out;
	};

	const useTool = (canvas: CanvasLike, tool: ColumnTool) => {
		const walk = walks.get(canvas);
		const view = walk?.columns;
		if (!walk || !view) return;
		const was = walk.tool;
		endTool(canvas, walk);
		if (was === tool) return;
		walk.tool = tool;
		const ended = () => {
			const w = walks.get(canvas);
			if (!w || w.tool !== tool) return;
			w.tool = null;
			w.columns?.setTool(null);
		};
		if (tool === "ink") {
			// Handwriting lands where it shows only on cards at their size on the board.
			view.setTool("ink");
			inkHost.api?.start(canvas, view.inkSurface(), ended);
		} else {
			view.setTool(tool);
			marksHost.api?.start(canvas, tool satisfies MarkMode, view.markSurface(), ended);
		}
		// A tool that could not start (a read-only board): nothing is on.
		if (tool === "ink" ? !inkHost.api?.active(canvas) : !marksHost.api?.active(canvas)) ended();
	};

	// ---------- adding cards from the column view ----------

	/** Adds a child of the current card, or a sibling right after it, and edits it. */
	const addCard = (canvas: CanvasLike, kind: "child" | "sibling") => {
		const walk = walks.get(canvas);
		if (!walk?.columns || walk.wasReadonly || canvas.readonly) return;
		const node = canvas.nodes.get(walk.current);
		if (!node) return;
		const { nodes, edges } = modelFor(canvas, walk);
		const path = pathTo(nodes, edges, walk.current, walk.visited);
		const parentId = kind === "child" ? walk.current : path[path.length - 2];
		const parent = parentId ? canvas.nodes.get(parentId) : undefined;
		if (!parent) {
			new Notice(ctx.t("presentation.columns.noParent"));
			return;
		}
		endTool(canvas, walk);
		const held = edges.filter((e) => e.from === parent.id && e.inside).map((e) => nodes.get(e.to)).filter((n): n is TNode => !!n);
		const step = canvas.history.current;
		const card = createCard(ctx, canvas, parent, held, kind === "sibling" ? node : null);
		if (!card) return;
		walk.fresh = { id: card.id, step, back: node.id };
		walk.visited.set(parent.id, card.id);
		go(canvas, walk, card.id);
		walk.columns.edit(card.id, true);
		ctx.events.emit("column-card-added", canvas, card, kind);
	};

	/**
	 * A card added from the column view and left empty is taken away again, as if it had never
	 * been added: its step is undone (the cards moved to make room go back) and can't be redone.
	 */
	const discard = (canvas: CanvasLike, id: string) => {
		const walk = walks.get(canvas);
		const node = canvas.nodes.get(id);
		if (!walk || !node) return;
		const fresh = walk.fresh?.id === id ? walk.fresh : null;
		// Back to the card it was added from.
		const back = fresh?.back ?? walk.path[walk.path.length - 2];
		walk.fresh = null;
		const history = canvas.history;
		if (fresh && history.current === fresh.step + 1) {
			canvas.undo();
			history.data.length = history.current + 1;
		} else mutate(ctx, canvas, () => canvas.removeNode(node));
		if (back && canvas.nodes.has(back)) go(canvas, walk, back);
	};

	/**
	 * A card resized in the column view: the board card takes the size (its top-left corner stays,
	 * so ink on it keeps its place), one undo step; a map with a recorded layout arranges itself
	 * again around the new size.
	 */
	const resizeCard = (canvas: CanvasLike, id: string, size: { width: number; height: number }): boolean => {
		const node = canvas.nodes.get(id);
		const walk = walks.get(canvas);
		if (!node || !walk || walk.wasReadonly || canvas.readonly) return false;
		// Only a real change (a resize to the same size is not free, see CLAUDE.md).
		if (size.width === node.width && size.height === node.height) return true;
		const ok = mutate(ctx, canvas, () => {
			node.moveAndResize({ x: node.x, y: node.y, width: size.width, height: size.height });
			// Sized by hand: the card no longer fits itself to its text, so it keeps this size (it
			// went back to its old size when auto-resize fitted it again).
			ctx.data.node(node).set({ autoResize: undefined, autoWidth: undefined, autoFit: undefined, autoWrap: undefined, sizedByHand: true });
		});
		if (ok) {
			ctx.events.emit("column-card-resized", canvas, node);
			void relayoutMap(ctx, canvas, node).catch((e) => logError("[overpowered-canvas] columns: layout", e));
		}
		return ok;
	};

	// ---------- following the board ----------

	/** Shows the board's changes in the column view (debounced; never while a card is edited). */
	const schedule = (canvas: CanvasLike, ink: boolean) => {
		const walk = walks.get(canvas);
		if (!walk?.columns) return;
		if (ink) walk.pending.ink = true;
		else walk.pending.all = true;
		canvas.wrapperEl.win.clearTimeout(walk.pending.timer);
		walk.pending.timer = canvas.wrapperEl.win.setTimeout(() => flush(canvas), walk.pending.all ? REFRESH_MS : INK_REFRESH_MS);
	};
	const flush = (canvas: CanvasLike) => {
		const walk = walks.get(canvas);
		const view = walk?.columns;
		if (!walk || !view) return;
		if (allViews(walk).some((v) => v.isEditing())) {
			walk.pending.timer = canvas.wrapperEl.win.setTimeout(() => flush(canvas), REFRESH_MS * 4);
			return;
		}
		const { ink, all } = walk.pending;
		walk.pending = { ink: false, all: false, timer: 0 };
		if (!canvas.nodes.has(walk.current)) {
			// The current card is gone (deleted, undone): back to the nearest card still there.
			const back = [...walk.path].reverse().find((id) => canvas.nodes.has(id)) ?? walk.start;
			if (canvas.nodes.has(back)) go(canvas, walk, back);
			else stop(canvas);
			return;
		}
		if (all) drawColumns(canvas, walk, true);
		else if (ink) view.refreshInk();
		// The other panes follow the board too (a card gone: back to the nearest one still there).
		for (const pane of otherPanes(walk)) {
			if (!canvas.nodes.has(pane.current)) pane.current = [...pane.path].reverse().find((id) => canvas.nodes.has(id)) ?? walk.current;
			if (all || !canvas.nodes.has(pane.current)) pane.path = drawPane(canvas, pane.view, pane.current, pane.visited, true);
			else if (ink) pane.view.refreshInk();
		}
	};
	const isInk = (node: CanvasNodeLike) => ctx.data.node(node).get().kind === "ink";
	ctx.on("node-set-data", (node) => schedule(node.canvas, isInk(node)));
	ctx.on("node-extra-change", (node) => schedule(node.canvas, isInk(node)));
	ctx.on("node-added", (node) => schedule(node.canvas, isInk(node)));
	ctx.on("node-removed", (node) => schedule(node.canvas, isInk(node)));
	ctx.on("node-moved", (node) => schedule(node.canvas, isInk(node)));
	ctx.on("edge-added", (edge) => schedule(edge.canvas, false));
	ctx.on("edge-removed", (edge) => schedule(edge.canvas, false));
	ctx.on("history-apply", (canvas) => schedule(canvas, false));
	// The board selects nothing behind the column view (keys like Delete would act on it).
	ctx.on("selection-change", (canvas) => {
		if (walks.get(canvas)?.columns && canvas.selection.size) queueMicrotask(() => canvas.deselectAll());
	});
	// Another page shown on the board (the pages index or bar): the column view goes there.
	const workspace = ctx.app.workspace as unknown as { on(name: string, cb: (canvas: CanvasLike, page: string) => void): EventRef };
	ctx.registerEvent(
		workspace.on("overpowered-canvas:page-shown", (canvas, page) => {
			const walk = walks.get(canvas);
			if (!walk?.columns || columnPage(canvas, walk) === page) return;
			const { nodes, edges } = model(canvas, page);
			const root = largestRoot(nodes, edges);
			if (root) go(canvas, walk, root);
		}),
	);

	const stop = (canvas: CanvasLike) => {
		const walk = walks.get(canvas);
		if (!walk) return;
		walks.delete(canvas);
		endTool(canvas, walk);
		canvas.wrapperEl.win.clearTimeout(walk.pending.timer);
		walk.cleanup();
		walk.hints?.remove();
		closePanes(canvas, walk);
		canvas.nodes.get(walk.current)?.nodeEl.removeClass("opc-walk-current");
		canvas.setReadonly(walk.wasReadonly);
		const node = canvas.nodes.get(walk.current);
		if (node) canvas.selectOnly(node);
		ctx.events.emit("map-walk-ended", canvas);
		canvasModes.changed(canvas);
	};

	/** Inside the undo step that brings them: cards dropped by one of a line take that very place, in the order and in the grid of their mother. */
	const settleBeside = (canvas: CanvasLike, mother: CanvasNodeLike, ids: string[], beside: string, place: Place, grid: boolean): void => {
		placeBeside(ctx, canvas, mother, ids, beside, place === "top" || place === "left");
		tableMove(ctx, canvas, mother.id, ids, { ref: beside, side: place, box: { x: 0, y: 0, w: 1, h: 1 } }, grid);
	};

	/** A view of the column view (one per pane): what the user does in it happens in its pane. */
	const makeView = (canvas: CanvasLike): ColumnView => {
		// eslint-disable-next-line prefer-const
		let view: ColumnView;
		const mine = () => inPane(canvas, view);
		view = new ColumnView(ctx.app, ctx, canvas, {
			open: (id) => {
				mine();
				const w = walks.get(canvas);
				if (w && id !== w.current) go(canvas, w, id);
			},
			sibling: (delta) => {
				mine();
				step(canvas, delta > 0 ? "down" : "up");
			},
			options: () => options().columns,
			save: (id, text) => {
				const node = canvas.nodes.get(id);
				const w = walks.get(canvas);
				if (!node || !w || w.wasReadonly) return false;
				return mutate(ctx, canvas, () => node.setData({ ...node.getData(), text }));
			},
			editable: () => !walks.get(canvas)?.wasReadonly,
			add: (kind) => {
				mine();
				addCard(canvas, kind);
			},
			discard: (id) => {
				// An empty new card left (its editor lost the focus, often to a press in another
				// pane): taken away in its own pane, and the pane in use stays in use.
				const w = walks.get(canvas);
				const back = w?.columns;
				if (w && back && back !== view && activate(canvas, w, view, false)) {
					discard(canvas, id);
					activate(canvas, w, back, false);
				} else discard(canvas, id);
			},
			tools: () => {
				const w = walks.get(canvas);
				return w ? tools(w) : [];
			},
			useTool: (tool) => {
				mine();
				useTool(canvas, tool);
			},
			resize: (id, size) => resizeCard(canvas, id, size),
			flip: flipColumns,
			parentOf: (id) => {
				const w = walks.get(canvas);
				if (!w) return null;
				const pane = w.panes.find((p) => p.view === view);
				const visited = !pane || w.columns === view ? w.visited : pane.visited;
				const current = !pane || w.columns === view ? w.current : pane.current;
				const { nodes, edges } = model(canvas, pageOf(canvas.nodes.get(current)));
				return treeParent(nodes, edges, id, visited);
			},
			pageOf: (id) => pageOf(canvas.nodes.get(id)),
			childrenOf: (near) => {
				const { nodes, edges, order } = model(canvas, pageOf(canvas.nodes.get(near)));
				const rtl = canvasDirection(canvas) === "rtl";
				return (of) => orderedChildren(nodes, edges, of, rtl, order).map((n) => n.id);
			},
			outline: (near, start) => {
				const { nodes, edges, order } = model(canvas, pageOf(canvas.nodes.get(near)));
				const rtl = canvasDirection(canvas) === "rtl";
				const seen = new Set<string>();
				const out: string[] = [];
				const walkDown = (id: string) => {
					if (seen.has(id)) return;
					seen.add(id);
					const n = canvas.nodes.get(id);
					// A group is only a name: its cards are asked, not it.
					if (n && nodeType(n) !== "group") out.push(id);
					for (const k of orderedChildren(nodes, edges, id, rtl, order)) walkDown(k.id);
				};
				if (start) walkDown(start);
				else for (const r of rootsOf(nodes, edges)) walkDown(r);
				return out;
			},
			branches: (near) => {
				const { nodes, edges, order } = model(canvas, pageOf(canvas.nodes.get(near)));
				const rtl = canvasDirection(canvas) === "rtl";
				return rootsOf(nodes, edges).filter((r) => edges.some((e) => e.from === r)).flatMap((r) => [r, ...orderedChildren(nodes, edges, r, rtl, order).map((n) => n.id)]).slice(0, 40);
			},
			below: (id) => {
				const { edges } = model(canvas, pageOf(canvas.nodes.get(id)));
				return descendants(edges, id);
			},
			move: (ids, target, kind, grid) => {
				mine();
				const w = walks.get(canvas);
				const to = canvas.nodes.get(target);
				if (!w || !to || w.wasReadonly) return false;
				const { nodes, edges } = model(canvas, pageOf(to));
				const mother = kind !== "in" ? treeParent(nodes, edges, target, w.visited) : null;
				if (kind !== "in" && !mother) return false;
				const up = mother ? (canvas.nodes.get(mother) ?? null) : null;
				const moved = pasteClip(ctx, canvas, { canvas, ids, cut: true }, to, kind === "in", up, (placed) => up && settleBeside(canvas, up, placed.map((n) => n.id), target, kind, grid));
				if (!moved.length) return false;
				const first = moved[0]!.id;
				w.visited.set(mother ?? target, first);
				if (w.current === first) drawColumns(canvas, w);
				else go(canvas, w, first);
				return true;
			},
			setOption: setColumnOption,
			palette: () => options().palette,
			keepColor,
			panesMenu: (at) => {
				mine();
				panesMenu(canvas, at);
			},
		});
		// The pane touched last is the one the pad, the keys and the tools act on. While a tool is
		// on, a finger on another pane is a resting hand: it does nothing there.
		view.el.addEventListener(
			"pointerdown",
			(evt) => {
				const w = walks.get(canvas);
				if (!w || w.columns === view) return;
				if (w.tool && evt.pointerType === "touch") {
					evt.preventDefault();
					evt.stopImmediatePropagation();
					return;
				}
				activate(canvas, w, view);
			},
			true,
		);
		return view;
	};

	const toggleColumns = (canvas: CanvasLike) => {
		const walk = walks.get(canvas);
		if (!walk) return;
		if (walk.columns) {
			endTool(canvas, walk);
			closePanes(canvas, walk);
			// Walking on the board is for reading.
			canvas.setReadonly(true);
		} else {
			// The column view edits (text, new cards, marks, ink): the board takes changes again,
			// unless it was read-only before the walk.
			canvas.setReadonly(walk.wasReadonly);
			canvas.deselectAll();
			walk.columns = makeView(canvas);
			walk.panes = [{ view: walk.columns, current: walk.current, visited: walk.visited, path: walk.path, fresh: walk.fresh }];
			walk.active = 0;
			walk.layout = "1";
			walk.splits = [];
		}
		go(canvas, walk, walk.current);
		canvas.wrapperEl.querySelector(".opc-walk-columns")?.toggleClass("is-active", !!walk.columns);
		canvas.wrapperEl.toggleClass("opc-walk-in-columns", !!walk.columns);
		// The panes this note had last time on this device.
		const kept = walk.columns ? loadPanes(canvas) : null;
		if (kept) setLayout(canvas, kept.layout, kept.cards, kept.splits);
		canvasModes.changed(canvas);
	};

	const start = (canvas: CanvasLike, from?: CanvasNodeLike, inColumns = false) => {
		if (walks.has(canvas)) {
			if (inColumns && !walks.get(canvas)!.columns) toggleColumns(canvas);
			return;
		}
		if (presenting(canvas)) return;
		// The column view starts on the page shown.
		const { nodes, edges } = model(canvas, inColumns && pagesHost.api ? pagesHost.api.current(canvas) : undefined);
		const picked = from ?? selectedNodes(canvas)[0];
		const flagged = ctx.data.root(canvas).get().presentation?.start;
		const id = picked && nodes.has(picked.id) ? picked.id : flagged && nodes.has(flagged) ? flagged : largestRoot(nodes, edges);
		if (!id) return;

		const wrapper = canvas.wrapperEl;
		const win = wrapper.win;
		const pad = wrapper.createDiv({ cls: "opc-walk-pad", attr: { dir: "ltr" } });
		const button = (cls: string, icon: string, label: string, run: () => void) => {
			const b = pad.createEl("button", { cls: `clickable-icon opc-walk-${cls}`, attr: { "aria-label": label } });
			setIcon(b, icon);
			b.addEventListener("click", (evt) => {
				evt.preventDefault();
				run();
			});
		};
		button("up", "arrow-up", ctx.t("presentation.walk.up"), () => step(canvas, "up"));
		button("left", "arrow-left", ctx.t("presentation.walk.left"), () => step(canvas, "left"));
		button("right", "arrow-right", ctx.t("presentation.walk.right"), () => step(canvas, "right"));
		button("down", "arrow-down", ctx.t("presentation.walk.down"), () => step(canvas, "down"));
		button("zoom-in", "zoom-in", ctx.t("presentation.walk.zoomIn"), () => zoom(canvas, ZOOM_STEP * navSpeed.z));
		button("zoom-out", "zoom-out", ctx.t("presentation.walk.zoomOut"), () => zoom(canvas, -ZOOM_STEP * navSpeed.z));
		navSpeedHost.mountChip?.(pad, "clickable-icon opc-walk-speed");
		button("close", "x", ctx.t("presentation.walk.end"), () => stop(canvas));
		button("columns", "columns-3", ctx.t("presentation.walk.columns"), () => toggleColumns(canvas));
		if (drawerHost.available) button("drawer", "archive", ctx.t("drawer.toggle"), () => drawerHost.toggle());
		// The pad is not part of the board: no panning or selecting through it.
		pad.addEventListener("pointerdown", (evt) => evt.stopPropagation());
		// On a phone the navigation bar lies over the bottom of the board: the pad sits above it.
		const navbar = wrapper.doc.querySelector<HTMLElement>(".mobile-navbar");
		const lift = navbar && navbar.offsetParent ? wrapper.getBoundingClientRect().bottom - navbar.getBoundingClientRect().top : 0;
		// (Set on the board, so the column view's tools sit above it too.)
		if (lift > 0) wrapper.setCssProps({ "--opc-pad-lift": `${Math.round(lift)}px` });

		const onKey = (evt: KeyboardEvent) => {
			if (ctx.activeCanvas() !== canvas) return;
			// Typing in a card edited from the column view.
			const typing = evt.target as HTMLElement | null;
			const walk = walks.get(canvas);
			if (!walk) return;
			if (typing?.closest?.("textarea, input, [contenteditable=true]") || allViews(walk).some((v) => v.isEditing())) return;
			// Keys from the Shortcuts window. The column view's own keys first (they take Tab and Enter).
			const inColumns = !!walk.columns;
			if (walk.columns?.studyKey(evt)) {
				evt.preventDefault();
				evt.stopPropagation();
				return;
			}
			const action = (inColumns ? ctx.shortcutOf(evt, COLUMN_KEYS) : null) ?? ctx.shortcutOf(evt, WALK_KEYS);
			// The end key with a tool of the column view on ends the tool (it handles it), not the walk.
			if (walk.tool && action === "walk.end") return;
			if (action === "walk.up" || action === "walk.down" || action === "walk.left" || action === "walk.right") step(canvas, action.slice(5) as Dir);
			else if (action === "walk.end") stop(canvas);
			else if (action === "walk.start") go(canvas, walk, walk.start);
			else if (action === "walk.zoomIn") zoom(canvas, ZOOM_STEP);
			else if (action === "walk.zoomOut") zoom(canvas, -ZOOM_STEP);
			else if (action === "columns.child") addCard(canvas, "child");
			else if (action === "columns.sibling") addCard(canvas, "sibling");
			else if (action === "columns.edit") walk.columns?.edit(walk.current);
			else return;
			evt.preventDefault();
			evt.stopPropagation();
		};
		// Nothing pasted onto the board from behind the column view.
		const onPaste = (evt: ClipboardEvent) => {
			const walk = walks.get(canvas);
			if (!walk?.columns || ctx.activeCanvas() !== canvas) return;
			if ((evt.target as HTMLElement | null)?.closest?.("textarea, input, [contenteditable=true]")) return;
			evt.preventDefault();
			evt.stopPropagation();
		};
		// Tapping a card walks to it.
		let down: { x: number; y: number; id: number } | null = null;
		const onDown = (evt: PointerEvent) => {
			down = evt.isPrimary ? { x: evt.clientX, y: evt.clientY, id: evt.pointerId } : null;
		};
		const onUp = (evt: PointerEvent) => {
			const d = down;
			down = null;
			const walk = walks.get(canvas);
			if (!walk || !d || d.id !== evt.pointerId || Math.hypot(evt.clientX - d.x, evt.clientY - d.y) > TAP_MOVE) return;
			const target = evt.target as HTMLElement | null;
			if (target?.closest?.(WALK_UI)) return;
			const el = target?.closest?.(".canvas-node");
			if (el) {
				const node = [...canvas.nodes.values()].find((n) => n.nodeEl === el);
				if (node && shown(node) && node.id !== walk.current) go(canvas, walk, node.id);
				return;
			}
			// Empty board: the side of the card it is on stands for that arrow of the pad.
			if (!options().tapZones || (target !== wrapper && !target?.closest?.(".canvas, .canvas-background"))) return;
			const rect = canvas.nodes.get(walk.current)?.nodeEl.getBoundingClientRect();
			const dir = rect ? tapDirection(rect, evt.clientX, evt.clientY) : null;
			if (dir) step(canvas, dir, "tap");
		};
		win.addEventListener("keydown", onKey, true);
		win.addEventListener("paste", onPaste, true);
		wrapper.addEventListener("pointerdown", onDown, true);
		wrapper.addEventListener("pointerup", onUp, true);
		wrapper.addClass("opc-walking");

		const walk: Walk = {
			file: canvas.view.file?.path ?? "",
			start: id,
			current: id,
			visited: new Map(),
			wasReadonly: canvas.readonly,
			hints: null,
			columns: null,
			path: [id],
			tool: null,
			pending: { ink: false, all: false, timer: 0 },
			fresh: null,
			panes: [],
			layout: "1",
			splits: [],
			active: 0,
			lines: [],
			cleanup: () => {
				win.removeEventListener("keydown", onKey, true);
				win.removeEventListener("paste", onPaste, true);
				wrapper.removeEventListener("pointerdown", onDown, true);
				wrapper.removeEventListener("pointerup", onUp, true);
				wrapper.removeClass("opc-walking");
				wrapper.removeClass("opc-walk-in-columns");
				wrapper.setCssProps({ "--opc-pad-lift": "" });
				pad.remove();
			},
		};
		walks.set(canvas, walk);
		canvas.deselectAll();
		canvas.setReadonly(true);
		ctx.events.emit("map-walk-started", canvas, canvas.nodes.get(id)!);
		go(canvas, walk, id);
		if (inColumns) toggleColumns(canvas);
	};
	// Walking on the board itself is a moment's reading: only the column view is opened again.
	ctx.register(
		canvasModes.register({
			id: "columns",
			rank: 1,
			state: (canvas) => {
				const walk = walks.get(canvas);
				return walk?.columns ? { card: walk.current, zoom: walk.columns.shownZoom() } : null;
			},
			open: (canvas, s) => {
				start(canvas, canvas.nodes.get(textIn(s.card) ?? ""), true);
				const zoom = numberIn(s.zoom, 0.05, 20);
				if (zoom !== null) walks.get(canvas)?.columns?.showZoom(zoom);
			},
		}),
	);

	ctx.register(() => {
		for (const canvas of [...walks.keys()]) stop(canvas);
	});
	ctx.onCanvas((canvas) => () => stop(canvas));
	ctx.on("data-load", (canvas) => {
		const walk = walks.get(canvas);
		if (walk && walk.file !== (canvas.view.file?.path ?? "")) stop(canvas);
	});
	ctx.on("canvas-frame", (canvas) => {
		const walk = walks.get(canvas);
		if (walk) sizeHints(canvas, walk);
	});

	// Blocks dragged from a note or the drawer onto a card of the column view: "Add as child" and
	// "Add as sibling" targets on the card, as on the board (the nearer one is taken).
	const zones = new DropZones((k) => ctx.t(k));
	const clearZones = () => zones.clear();
	const columnsSpot = (x: number, y: number): ViewSpot | null => {
		// The children shown as a grid: the grid's own places.
		const grid = embeddedSpot(x, y);
		if (grid) return grid;
		for (const [canvas, walk] of walks) {
			const hit = walk.columns ? canvas.wrapperEl.doc.elementFromPoint(x, y) : null;
			const pane = hit ? allViews(walk).find((v) => v.el.contains(hit)) : undefined;
			if (!hit || !pane) continue;
			const card = pane.dropCardAt(x, y);
			const node = card?.dataset.id ? canvas.nodes.get(card.dataset.id) : undefined;
			const place = noteBlocksHost.place;
			// Over the column view, never on the board hidden under it: no card there takes nothing.
			const ok = !!card && !!node && !!place && !walk.wasReadonly && !canvas.readonly && nodeType(node) !== "group";
			const mother = node ? ([...canvas.edges.values()].find((e) => e.to.node === node)?.from.node ?? null) : null;
			const where: Place = ok ? dropPlace(card, options().columns.vertical, !!mother, x, y) : "in";
			const up = where === "in" ? null : mother;
			const done = (first: string) => {
				walk.visited.set(up?.id ?? node!.id, first);
				go(canvas, walk, first);
			};
			return {
				show: () => {
					if (!ok || !card) return clearZones();
					zones.show(card, !!mother, where);
				},
				hide: clearZones,
				drop: (items) => {
					clearZones();
					if (!ok || !node || !place) return false;
					// Dropped in a pane: that pane is the one in use.
					activate(canvas, walk, pane);
					const tops: string[] = [];
					let prev: CanvasNodeLike = node;
					mutate(ctx, canvas, () => {
						for (const item of items) {
							const made = place(canvas, item, up ? { kind: "sibling", node: prev } : { kind: "child", node }, { x: node.x, y: node.y })[0];
							if (!made) continue;
							tops.push(made.id);
							prev = made;
						}
						if (up && tops.length) settleBeside(canvas, up, tops, node.id, where, inSmallGrid(card));
					});
					if (!tops.length) return false;
					done(tops[0]!);
					ctx.events.emit("view-blocks-dropped", canvas, "columns", items.length);
					return true;
				},
				take: (ids) => {
					clearZones();
					if (!ok || !node) return;
					activate(canvas, walk, pane);
					const moved = pasteClip(ctx, canvas, { canvas, ids: [...ids], cut: true }, node, !up, up, (placed) => up && settleBeside(canvas, up, placed.map((n) => n.id), node.id, where, inSmallGrid(card!)));
					if (!moved.length) return void new Notice(ctx.t("presentation.toc.lasso.cannotMove"));
					done(moved[0]!.id);
				},
				...(ok && node ? { at: { id: node.id, kind: up ? ("sibling" as const) : ("child" as const) } } : {}),
			};
		}
		return null;
	};
	ctx.register(clearZones);
	viewTargets.add(columnsSpot);
	ctx.register(() => viewTargets.delete(columnsSpot));

	/** Settings changed: the column views draw again. */
	const refresh = () => {
		for (const [canvas, walk] of walks) {
			if (!walk.columns) continue;
			drawColumns(canvas, walk, true);
			for (const pane of otherPanes(walk)) pane.path = drawPane(canvas, pane.view, pane.current, pane.visited, true);
		}
	};
	columnPanesHost.setLayout = (canvas, layout) => setLayout(canvas, layout, [], defaultSplits(layout));
	ctx.register(() => (columnPanesHost.setLayout = null));

	return { start, stop, refresh, walking: (canvas: CanvasLike) => walks.has(canvas) };
}

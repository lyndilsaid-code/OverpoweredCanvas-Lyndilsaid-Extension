import { betterDefaultsHost } from "../better-defaults/api";
import { MarkdownView, Notice, Platform, Setting, setIcon, setTooltip } from "obsidian";
import { syncCanvasRect } from "../../core/canvas-rect";
import { defineModule, type ModuleContext } from "../../core/module";
import type { EdgeSide } from "../../data/json-canvas";
import type { CanvasLike, CanvasNodeLike, CanvasViewLike, SelectionDragLike } from "../../internals/types";
import { mergeWithDefaults } from "../../settings/settings";
import { relayoutMap } from "../auto-layout/arrange";
import { estimateSize } from "../canvas-markdown/size";
import { growthOf, makeSiblingRoom } from "../mindmap/room";
import { recordChild } from "../mindmap/order-store";
import { copyCardStyle } from "../mindmap/new-card";
import { leaveGrids } from "../presentation/named-groups";
import { childPosition, childrenOf, descendants, directionBetween, parentOf, type Dir, type TEdge } from "../mindmap/tree";
import { canvasDirection, centerOn, isHiddenNode, isTextBox, mutate, nodeType, randomId, selectedNodes } from "../shared";
import { blockAt, type Block } from "./block";
import { drawerHost, noteBlocksHost, viewTargets, type BlockAim, type DropItem, type DropResult, type ViewSpot } from "./api";
import { parseOutline, type OutlineItem } from "../canvas-markdown/outline";
import { keepBeside } from "../presentation/grid-places";
import { CropModal, loadImage } from "./crop";
import { logError, logTrace, timed } from "../../core/log";

/** Wait before centering a dropped card; a card that fits its text is measured again once the view
 * reaches it, so it is centered a second time (unless the board was moved meanwhile). */
const FOLLOW_DELAY = 200;
/** When (ms after a drop) a dropped card's size is checked again, to make room if it grew. */
const RESIZE_CHECKS = [350, 800, 1600];
const FOLLOW_AGAIN = 500;

interface NoteBlocksSettings {
	/** Hold this long (ms) on a line to pick up its block. */
	holdMs: number;
	/** Work in notes on phones, where a note and a canvas rarely fit side by side. */
	phones: boolean;
	/** A long press picks up the block on touch screens too (it normally selects text there). */
	touchHold: boolean;
	/** A block dropped somewhere else leaves its note (moved instead of copied). */
	moveOut: boolean;
	/** A dropped outline (a bullet with bullets under it): one card, or a card for each bullet, linked as in the outline. */
	outline: "card" | "tree";
	/** A drag handle beside the line under the mouse. */
	handle: boolean;
	/** Show the handle only while a canvas is open beside the note. */
	handleNeedsCanvas: boolean;
	/** "Add as child" / "Add as sibling" targets over mind-map cards while dragging. */
	dropZones: boolean;
	/** The same targets while moving a card that is already on the canvas: it is linked again. */
	moveZones: boolean;
	/** After a drop, glide the view to the new card: on child/sibling targets, every drop, never. */
	follow: "targets" | "all" | "off";
	/** Label of the group that clicked blocks are sent to (inbox mode). */
	inboxName: string;
	/** Size of what follows the finger while dragging (blocks, drawer entries, grid cards), percent. */
	dragSize: number;
	/** The handle's look: an emoji or short text ("" = the dot grip). */
	handleSymbol: string;
	/** The handle's look as a small image (data URL; wins over the symbol). */
	handleImage: string;
}

const SIDE: Record<Dir, EdgeSide> = { right: "right", left: "left", down: "bottom", up: "top" };
const OPPOSITE: Record<Dir, EdgeSide> = { right: "left", left: "right", down: "top", up: "bottom" };
/** A press that moves farther than this (px) is a scroll or a selection, not a hold. */
const SLOP = 8;
const MAX_WIDTH = 480;
/** Around a card and its child / sibling targets (px), the targets stay while dragging. */
const ZONE_MARGIN = 24;
/** How far left of the text (px) the pointer still counts as on a line: the way to the handle. */
const HANDLE_REACH = 48;
/** Longest custom handle symbol (characters). */
const SYMBOL_MAX = 4;

const shortSymbol = (v: string) => [...v.trim()].slice(0, SYMBOL_MAX).join("");

/** The parts of CodeMirror's EditorView used here (Obsidian's editor exposes it as `cm`). */
interface CmView {
	posAtCoords(coords: { x: number; y: number }, precise?: false): number | null;
	coordsAtPos(pos: number): { top: number; bottom: number; left: number } | null;
	state: { doc: { lines: number; lineAt(pos: number): { number: number; from: number }; line(n: number): { from: number; to: number } } };
	contentDOM: HTMLElement;
	scrollDOM: HTMLElement;
}

function cmOf(view: MarkdownView): CmView | null {
	const cm = (view.editor as unknown as { cm?: CmView }).cm;
	return cm && typeof cm.posAtCoords === "function" ? cm : null;
}

/** The block under a screen point of an editor, with its lines (0-based). */
function blockUnder(view: MarkdownView, x: number, y: number): Block | null {
	const cm = cmOf(view);
	if (!cm) return null;
	const pos = cm.posAtCoords({ x, y }, false);
	if (pos === null) return null;
	const line = cm.state.doc.lineAt(pos).number - 1;
	return blockAt(view.editor.getValue().split("\n"), line);
}

type Zone = "child" | "sibling";

const LIST_LINE = /^([ \t]*)([-+*]|\d{1,9}[.)])(?:[ \t]+|$)/;

/** Where a block dropped in a note goes: after the block at `line` of `view` (source mode). */
interface NoteSpot {
	view: MarkdownView;
	/** The line the new text starts on (0-based; the line count = at the end). */
	at: number;
	/** The bullet indent to give it ("" outside a list), or null for a paragraph of its own. */
	indent: string | null;
}

/** The note under a screen point (in editing mode), and where a block dropped there would go. */
function noteSpotAt(views: readonly MarkdownView[], x: number, y: number): NoteSpot | null {
	const el = activeDocument.elementFromPoint(x, y);
	if (!el) return null;
	for (const view of views) {
		if (!view.contentEl.contains(el) || view.getMode() !== "source") continue;
		const cm = cmOf(view);
		if (!cm) return null;
		const pos = cm.posAtCoords({ x, y }, false);
		const lines = view.editor.getValue().split("\n");
		if (pos === null) return { view, at: lines.length, indent: null };
		const line = cm.state.doc.lineAt(pos).number - 1;
		const block = blockAt(lines, line);
		const m = LIST_LINE.exec(lines[block?.from ?? line] ?? "");
		return { view, at: block ? block.to + 1 : line + 1, indent: m ? m[1]! : null };
	}
	return null;
}

/** Puts `text` into the note at `spot`: a bullet beside the one there, or a paragraph of its own. */
function insertAt(spot: NoteSpot, text: string): void {
	const { editor } = spot.view;
	const count = editor.lineCount();
	let insert: string;
	if (spot.indent !== null) {
		const ind = spot.indent;
		const own = text.split("\n");
		insert = LIST_LINE.test(own[0] ?? "") ? own.map((l) => ind + l).join("\n") : own.map((l, i) => (i === 0 ? `${ind}- ${l}` : `${ind}  ${l}`)).join("\n");
	} else insert = `\n${text}\n`;
	if (spot.at < count) editor.replaceRange(`${insert}\n`, { line: spot.at, ch: 0 });
	else editor.replaceRange(`\n${insert}`, { line: count - 1, ch: editor.getLine(count - 1).length });
}

interface Target {
	canvas: CanvasLike;
	/** Canvas coordinates of the pointer. */
	pos: { x: number; y: number };
	/** A drop zone under the pointer, and the card it belongs to. */
	zone: { kind: Zone; node: CanvasNodeLike } | null;
}

/**
 * Note blocks → canvas: hold a line with the mouse (or grab its handle) to pick up the whole
 * block — a bullet with its children, a heading with its section, a paragraph — and drop it on a
 * canvas as a card, or onto a mind-map card's "child" / "sibling" target. Inbox mode sends clicked
 * blocks into a named group of the open canvas. On touch screens a long press stays the system's
 * text selection: a tap shows the handle. Notes on phones are left alone unless asked for. Nothing
 * is picked up without a canvas in the window. Pointer and touch events both drive it (iPad).
 */
export const noteBlocksModule = defineModule<NoteBlocksSettings>({
	id: "note-blocks",
	name: "noteBlocks.name",
	description: "noteBlocks.desc",
	group: "data",
	defaultEnabled: true,
	defaultSettings: { holdMs: 350, phones: false, touchHold: false, moveOut: false, outline: "card", handle: true, handleNeedsCanvas: true, dropZones: true, moveZones: true, follow: "targets", inboxName: "Inbox", dragSize: 100, handleSymbol: "", handleImage: "" },
	sanitizeSettings: (raw, defaults) => {
		const s = mergeWithDefaults(raw, defaults);
		return {
			holdMs: typeof s.holdMs === "number" && s.holdMs >= 150 && s.holdMs <= 2000 ? s.holdMs : defaults.holdMs,
			phones: typeof s.phones === "boolean" ? s.phones : defaults.phones,
			touchHold: typeof s.touchHold === "boolean" ? s.touchHold : defaults.touchHold,
			moveOut: typeof s.moveOut === "boolean" ? s.moveOut : defaults.moveOut,
			outline: s.outline === "tree" || s.outline === "card" ? s.outline : defaults.outline,
			handle: typeof s.handle === "boolean" ? s.handle : defaults.handle,
			handleNeedsCanvas: typeof s.handleNeedsCanvas === "boolean" ? s.handleNeedsCanvas : defaults.handleNeedsCanvas,
			dropZones: typeof s.dropZones === "boolean" ? s.dropZones : defaults.dropZones,
			moveZones: typeof s.moveZones === "boolean" ? s.moveZones : defaults.moveZones,
			follow: s.follow === "targets" || s.follow === "all" || s.follow === "off" ? s.follow : defaults.follow,
			inboxName: typeof s.inboxName === "string" && s.inboxName.trim() ? s.inboxName.trim() : defaults.inboxName,
			dragSize: typeof s.dragSize === "number" && s.dragSize >= 40 && s.dragSize <= 150 ? Math.round(s.dragSize) : defaults.dragSize,
			handleSymbol: typeof s.handleSymbol === "string" ? shortSymbol(s.handleSymbol) : defaults.handleSymbol,
			handleImage: typeof s.handleImage === "string" && s.handleImage.startsWith("data:image/") ? s.handleImage : defaults.handleImage,
		};
	},

	enable(ctx) {
		const app = ctx.app;
		const t = ctx.t;
		// What follows the finger while dragging, everywhere (blocks, drawer entries, the grid's token).
		const dragScale = () => document.body.style.setProperty("--opc-drag-scale", String(ctx.settings.dragSize / 100));
		dragScale();
		ctx.onSettingsChange(dragScale);
		ctx.register(() => document.body.style.removeProperty("--opc-drag-scale"));
		let inbox = false;
		/** Notes on a phone are left alone: moving cards on the board still works there. */
		const notesOff = () => (Platform.isPhone || activeDocument.body.hasClass("is-phone")) && !ctx.settings.phones;

		// ---- Placing cards ---------------------------------------------------------------

		const sizeFor = (canvas: CanvasLike, text: string) => {
			const base = canvas.config.defaultTextNodeDimensions;
			const est = estimateSize(text, Math.max(base.width, MAX_WIDTH));
			return { width: Math.max(base.width, est.width), height: Math.max(base.height, est.height) };
		};

		const edgesOf = (canvas: CanvasLike): TEdge[] => [...canvas.edges.values()].map((e) => ({ from: e.from.node.id, to: e.to.node.id }));

		/** Which way a card's children grow: from its children, else from its own parent, else forward. */
		const growth = growthOf;

		const relayout = (canvas: CanvasLike, start: CanvasNodeLike, after?: string) => relayoutMap(ctx, canvas, start, after);

		const followCard = (canvas: CanvasLike, card: CanvasNodeLike) => {
			if (canvas.nodes.get(card.id) !== card) return;
			centerOn(canvas, card);
			const aim = { x: canvas.tx, y: canvas.ty };
			window.setTimeout(() => {
				if (canvas.nodes.get(card.id) === card && canvas.tx === aim.x && canvas.ty === aim.y) centerOn(canvas, card);
			}, FOLLOW_AGAIN);
		};

		/**
		 * A card for a dropped block. `quiet`: one card of a whole tree being made: the map is arranged
		 * once for the tree (settleTree), not once per card (23 Dec: a quote with many sub-outlines
		 * arranged the whole map again for each of its cards, and again after each one took its size).
		 */
		const dropCard = (target: Target, text: string, quiet = false): CanvasNodeLike | null => {
			const { canvas } = target;
			if (canvas.readonly) return null;
			const size = sizeFor(canvas, text);
			let created: CanvasNodeLike | null = null;
			let parent: CanvasNodeLike | null = null;
			let dir: Dir = "right";
			if (target.zone) {
				const node = target.zone.node;
				if (target.zone.kind === "child") parent = node;
				else {
					const p = parentOf(edgesOf(canvas), node.id);
					parent = p ? (canvas.nodes.get(p) ?? null) : null;
				}
				dir = parent ? (target.zone.kind === "sibling" ? directionBetween(parent, node) : growth(canvas, parent)) : "down";
			}
			const sibling = target.zone?.kind === "sibling" ? target.zone.node : null;
			const ok = mutate(ctx, canvas, () => {
				let pos: { x: number; y: number };
				if (parent && sibling) pos = makeSiblingRoom(canvas, parent, sibling, size);
				else if (parent) {
					const kids = childrenOf(edgesOf(canvas), parent.id).map((id) => canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n);
					pos = childPosition(parent, kids, size, dir);
				} else if (target.zone) {
					// A sibling of a card without a parent: right below it.
					const n = target.zone.node;
					pos = { x: n.x, y: n.y + n.height + 30 };
				} else pos = { x: target.pos.x - size.width / 2, y: target.pos.y - size.height / 2 };
				created = canvas.createTextNode({ pos: { x: Math.round(pos.x), y: Math.round(pos.y) }, size, text, save: false, focus: false });
				// A card of its own (no card it hangs from) starts with the look chosen for new cards, before
				// its own children copy it (board, grid, columns and paper alike).
				if (!parent && created) betterDefaultsHost.api?.styleNew(created);
				if (parent && created) {
					const color = parent.color;
					canvas.importData({ nodes: [], edges: [{ id: randomId(), fromNode: parent.id, fromSide: SIDE[dir], toNode: created.id, toSide: OPPOSITE[dir], ...(color ? { color } : {}) }] }, false);
					// Its place among the siblings: after the target, or after all of them.
					recordChild(ctx, canvas, parent, created, sibling?.id);
					copyCardStyle(ctx, sibling ?? parent, created);
				}
			});
			if (!ok || !created) return null;
			const card: CanvasNodeLike = created;
			if (quiet) {
				ctx.events.emit("note-block-dropped", canvas, card);
				return card;
			}
			const follow = ctx.settings.follow === "all" || (ctx.settings.follow === "targets" && !!target.zone);
			// Center the card once the map has made room for it and the card has its final size.
			const settled = parent ? relayout(canvas, card, sibling?.id).catch((e) => logError("[overpowered-canvas] note-blocks layout", e)) : Promise.resolve();
			// The card takes its final size only once its text is shown (auto-resize, a long outline
			// wrapping): the map makes room again then, so it never overlaps the card after it.
			if (parent) {
				let seen = { width: card.width, height: card.height };
				for (const ms of RESIZE_CHECKS)
					window.setTimeout(() => {
						if (canvas.nodes.get(card.id) !== card || (card.width === seen.width && card.height === seen.height)) return;
						seen = { width: card.width, height: card.height };
						relayout(canvas, card).catch((e) => logError("[overpowered-canvas] note-blocks layout", e));
					}, ms);
			}
			if (follow) void settled.then(() => window.setTimeout(() => followCard(canvas, card), FOLLOW_DELAY));
			ctx.events.emit("note-block-dropped", canvas, card);
			return card;
		};

		/** The cards a block becomes: one, or (outline as a hierarchy) one per bullet, nested. */
		const itemsOf = (texts: readonly string[]): DropItem[] => {
			if (ctx.settings.outline !== "tree" && !forceTree) return texts.map((text) => ({ text, children: [] }));
			const conv = (i: OutlineItem): DropItem => ({ text: i.text, children: i.children.map(conv) });
			return texts.flatMap((text) => {
				const parsed = parseOutline(text);
				return parsed.length ? parsed.map(conv) : [{ text, children: [] }];
			});
		};

		/**
		 * After a whole tree of cards was made: the map arranges itself once, and once more only if
		 * some of them took another size when their text was shown (one check for all of them).
		 */
		const settleTree = (target: Target, made: readonly CanvasNodeLike[]): void => {
			const { canvas } = target;
			const top = made[0];
			if (!top) return;
			const t0 = performance.now();
			const sibling = target.zone?.kind === "sibling" ? target.zone.node : null;
			const joined = !!target.zone && (target.zone.kind === "child" || !!parentOf(edgesOf(canvas), target.zone.node.id));
			const settled = joined ? relayout(canvas, top, sibling?.id).catch((e) => logError("[overpowered-canvas] note-blocks layout", e)) : Promise.resolve();
			if (made.length > 1) logTrace("note-blocks: tree dropped", `${made.length} cards`, `${canvas.nodes.size} cards on the canvas`, `${Math.round(performance.now() - t0)} ms to arrange`);
			if (joined) {
				const size = (n: CanvasNodeLike) => `${n.width}x${n.height}`;
				let seen = made.map(size);
				for (const ms of RESIZE_CHECKS)
					window.setTimeout(() => {
						const live = made.filter((n) => canvas.nodes.get(n.id) === n);
						if (!live.length || canvas.nodes.get(top.id) !== top) return;
						const now = made.map(size);
						if (now.every((v, i) => v === seen[i])) return;
						seen = now;
						relayout(canvas, top).catch((e) => logError("[overpowered-canvas] note-blocks layout", e));
					}, ms);
			}
			const follow = ctx.settings.follow === "all" || (ctx.settings.follow === "targets" && !!target.zone);
			if (follow) void settled.then(() => window.setTimeout(() => followCard(canvas, top), FOLLOW_DELAY));
		};

		/** An item and the items under it on a canvas: each one a child of the one above. */
		const dropTree = (target: Target, item: DropItem): CanvasNodeLike | null => {
			if (!item.children.length) return dropCard(target, item.text);
			const made: CanvasNodeLike[] = [];
			const walk = (at: Target, it: DropItem): CanvasNodeLike | null => {
				const card = dropCard(at, it.text, true);
				if (!card) return null;
				made.push(card);
				for (const child of it.children) walk({ canvas: at.canvas, pos: at.pos, zone: { kind: "child", node: card } }, child);
				return card;
			};
			const top = timed("drop: make the cards", () => mutate(ctx, target.canvas, () => void walk(target, item)), () => `${made.length} cards`) ? made[0] ?? null : null;
			settleTree(target, made);
			return top;
		};

		/** The view (grid, columns) under a screen point that takes blocks, if any. */
		const viewSpotAt = (x: number, y: number): ViewSpot | null => {
			for (const at of viewTargets) {
				const spot = at(x, y);
				if (spot) return spot;
			}
			return null;
		};

		// ---- Inbox -----------------------------------------------------------------------

		/** The canvas last worked in (still open), else a visible one, else any. */
		let lastCanvas: CanvasLike | null = null;
		ctx.registerEvent(
			app.workspace.on("active-leaf-change", (leaf) => {
				const view = leaf?.view as CanvasViewLike | undefined;
				if (view?.getViewType?.() === "canvas" && view.canvas) lastCanvas = view.canvas;
			}),
		);
		const activeCanvas = (): CanvasLike | null => {
			const open = app.workspace.getLeavesOfType("canvas").map((l) => (l.view as CanvasViewLike).canvas).filter((c): c is CanvasLike => !!c);
			if (lastCanvas && open.includes(lastCanvas)) return lastCanvas;
			return open.find((c) => c.wrapperEl.isShown()) ?? open[0] ?? null;
		};

		const sendToInbox = (text: string) => {
			// With the drawer open, the inbox is the drawer.
			if (drawerHost.isOpen()) return drawerHost.add(text);
			const canvas = activeCanvas();
			if (!canvas) {
				new Notice(t("noteBlocks.noCanvas"));
				return;
			}
			const name = ctx.settings.inboxName.toLowerCase();
			const group = [...canvas.nodes.values()].find((n) => nodeType(n) === "group" && (n.label ?? "").trim().toLowerCase() === name);
			if (!group) {
				new Notice(t("noteBlocks.inbox.missing", { name: ctx.settings.inboxName }));
				return;
			}
			if (canvas.readonly) return;
			const size = sizeFor(canvas, text);
			const pad = 20;
			const inside = [...canvas.nodes.values()].filter((n) => n !== group && n.x >= group.x && n.y >= group.y && n.x + n.width <= group.x + group.width && n.y + n.height <= group.y + group.height);
			const bottom = inside.length ? Math.max(...inside.map((n) => n.y + n.height)) : group.y + pad;
			const rtl = canvasDirection(canvas) === "rtl";
			const pos = { x: rtl ? group.x + group.width - pad - size.width : group.x + pad, y: Math.round(bottom + pad) };
			let created: CanvasNodeLike | null = null;
			mutate(ctx, canvas, () => {
				created = canvas.createTextNode({ pos, size, text, save: false, focus: false });
				// The group grows to hold the new card.
				const needW = size.width + 2 * pad;
				const needH = pos.y + size.height + pad - group.y;
				if (group.width < needW || group.height < needH) {
					const width = Math.max(group.width, needW);
					group.moveAndResize({ x: rtl ? group.x + group.width - width : group.x, y: group.y, width, height: Math.max(group.height, needH) });
				}
			});
			if (created) {
				new Notice(t("noteBlocks.inbox.sent", { name: group.label ?? ctx.settings.inboxName }));
				ctx.events.emit("note-block-dropped", canvas, created);
			}
		};

		const toggleInbox = () => {
			inbox = !inbox;
			renderStatus();
			new Notice(inbox ? t("noteBlocks.inbox.on", { name: ctx.settings.inboxName }) : t("noteBlocks.inbox.off"));
		};
		// A button in each canvas's side controls.
		const inboxButtons = new Set<HTMLElement>();
		ctx.onCanvas((canvas) => {
			const group = canvas.wrapperEl.querySelector(".canvas-controls")?.createDiv({ cls: "canvas-control-group mod-raised opc-inbox-control" });
			if (!group) return;
			const item = group.createDiv({ cls: "canvas-control-item", attr: { "aria-label": t("noteBlocks.inboxButton"), "aria-pressed": String(inbox) } });
			setIcon(item, "inbox");
			setTooltip(item, t("noteBlocks.inboxButton"), { placement: "left" });
			item.toggleClass("is-active", inbox);
			item.addEventListener("click", toggleInbox);
			inboxButtons.add(item);
			group.toggle(!notesOff());
			return () => {
				inboxButtons.delete(item);
				group.remove();
			};
		});
		const status = ctx.addStatusBarItem();
		status.addClass("opc-note-blocks-status");
		const renderStatus = () => {
			if (notesOff()) inbox = false;
			status.setText(inbox ? t("noteBlocks.inbox.status", { name: ctx.settings.inboxName }) : "");
			status.toggle(inbox);
			for (const b of inboxButtons) {
				b.toggleClass("is-active", inbox);
				b.setAttr("aria-pressed", String(inbox));
				b.parentElement?.toggle(!notesOff());
			}
		};
		ctx.onSettingsChange(renderStatus);
		status.onClickEvent(() => {
			inbox = false;
			renderStatus();
		});
		renderStatus();
		ctx.addCommand({
			id: "toggle-inbox",
			name: t("noteBlocks.cmd.inbox"),
			icon: "inbox",
			checkCallback: (checking) => {
				if (notesOff()) return false;
				if (!checking) toggleInbox();
				return true;
			},
		});

		// ---- Dragging --------------------------------------------------------------------

		/** The canvas (and drop zone) under a screen point. */
		const targetAt = (x: number, y: number, zonesEl: HTMLElement | null): Target | null => {
			const el = activeDocument.elementFromPoint(x, y);
			const wrapper = el?.closest(".canvas-wrapper");
			if (!wrapper) return null;
			// (The canvases of the panels too: they are not among the workspace's tabs.)
			for (const canvas of ctx.canvases()) {
				if (canvas.wrapperEl !== wrapper) continue;
				syncCanvasRect(canvas);
				let zone: Target["zone"] = null;
				const z = el?.closest<HTMLElement>(".opc-note-blocks-zone");
				if (z && zonesEl?.contains(z)) {
					const node = canvas.nodes.get(zonesEl.dataset.node ?? "");
					if (node) zone = { kind: z.dataset.zone as Zone, node };
				}
				return { canvas, pos: canvas.posFromClient({ x, y }), zone };
			}
			return null;
		};

		/** The card under a canvas point that can take a child or a sibling (not one of `skip`). */
		const cardAt = (canvas: CanvasLike, p: { x: number; y: number }, skip?: Set<CanvasNodeLike>): CanvasNodeLike | null => {
			let best: CanvasNodeLike | null = null;
			for (const n of canvas.nodes.values()) {
				const type = nodeType(n);
				if (type === "group" || n.id.includes("~") || skip?.has(n) || !isTextBox(ctx, n) || isHiddenNode(n)) continue;
				if (p.x >= n.x && p.x <= n.x + n.width && p.y >= n.y && p.y <= n.y + n.height) best = n;
			}
			return best;
		};

		/** Whether a screen point is still around a card and its targets (on the way to one). */
		const nearZones = (zones: HTMLElement | null, card: CanvasNodeLike | null, x: number, y: number): boolean => {
			if (!zones || !card) return false;
			const rects = [card.nodeEl.getBoundingClientRect(), ...[...zones.children].map((z) => z.getBoundingClientRect())];
			const left = Math.min(...rects.map((r) => r.left)) - ZONE_MARGIN;
			const right = Math.max(...rects.map((r) => r.right)) + ZONE_MARGIN;
			const top = Math.min(...rects.map((r) => r.top)) - ZONE_MARGIN;
			const bottom = Math.max(...rects.map((r) => r.bottom)) + ZONE_MARGIN;
			return x >= left && x <= right && y >= top && y <= bottom;
		};

		/** "Add as child" / "Add as sibling" targets around a card, on the side its map grows to. */
		const renderZones = (canvas: CanvasLike, card: CanvasNodeLike): HTMLElement => {
			const dir = growth(canvas, card);
			const r = card.nodeEl.getBoundingClientRect();
			const host = canvas.wrapperEl.getBoundingClientRect();
			const zones = canvas.wrapperEl.createDiv({ cls: "opc-note-blocks-zones" });
			zones.dataset.node = card.id;
			zones.dataset.dir = dir;
			const add = (kind: Zone, label: string, left: number, top: number) => {
				const z = zones.createDiv({ cls: `opc-note-blocks-zone is-${kind}`, text: label });
				z.dataset.zone = kind;
				z.style.left = `${left - host.left}px`;
				z.style.top = `${top - host.top}px`;
				// Keep it inside the canvas pane (a card at the edge would push it out of sight).
				const zr = z.getBoundingClientRect();
				const shiftX = zr.right > host.right - 4 ? host.right - 4 - zr.right : zr.left < host.left + 4 ? host.left + 4 - zr.left : 0;
				const shiftY = zr.bottom > host.bottom - 4 ? host.bottom - 4 - zr.bottom : zr.top < host.top + 4 ? host.top + 4 - zr.top : 0;
				if (shiftX || shiftY) {
					z.style.left = `${left - host.left + shiftX}px`;
					z.style.top = `${top - host.top + shiftY}px`;
				}
			};
			// Child on the side the map grows to; sibling after the card along its siblings.
			const cx = dir === "right" ? r.right + 8 : dir === "left" ? r.left - 8 : r.left + r.width / 2;
			const cy = dir === "down" ? r.bottom + 8 : dir === "up" ? r.top - 8 : r.top + r.height / 2;
			add("child", t("noteBlocks.zone.child"), cx, cy);
			const horizontal = dir === "right" || dir === "left";
			// Siblings of up / down maps follow the reading direction: right to left in right-to-left canvases.
			const leading = !horizontal && canvasDirection(canvas) === "rtl";
			if (leading) zones.addClass("is-rtl");
			add("sibling", t("noteBlocks.zone.sibling"), horizontal ? r.left + r.width / 2 : leading ? r.left - 8 : r.right + 8, horizontal ? r.bottom + 8 : r.top + r.height / 2);
			return zones;
		};

		/** Text dragged the usual way (from a card being edited, or selected text in a note) gets
		 * the same targets: dropped on one, it becomes a linked card; elsewhere the core handles it. */
		ctx.onCanvas((canvas) => {
			const wrapper = canvas.wrapperEl;
			let zones: HTMLElement | null = null;
			let zoneNode: CanvasNodeLike | null = null;
			const clear = () => {
				zones?.remove();
				zones = null;
				zoneNode = null;
			};
			const textDrag = (e: DragEvent) => {
				const types = e.dataTransfer?.types ?? [];
				return types.includes("text/plain") && !types.includes("Files") && !types.includes("obsidian/canvas");
			};
			const zoneUnder = (e: DragEvent): { kind: Zone; node: CanvasNodeLike } | null => {
				const z = (activeDocument.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>(".opc-note-blocks-zone");
				const node = zoneNode;
				return z && node && zones?.contains(z) ? { kind: z.dataset.zone as Zone, node } : null;
			};
			const onOver = (e: DragEvent) => {
				if (!ctx.settings.dropZones || canvas.readonly || !textDrag(e)) return;
				syncCanvasRect(canvas);
				const hot = zoneUnder(e);
				zones?.querySelectorAll(".opc-note-blocks-zone").forEach((z) => z.toggleClass("is-hot", (z as HTMLElement).dataset.zone === hot?.kind));
				if (hot) {
					e.preventDefault();
					return;
				}
				const card = cardAt(canvas, canvas.posFromClient({ x: e.clientX, y: e.clientY }));
				if (card === zoneNode || (!card && nearZones(zones, zoneNode, e.clientX, e.clientY))) return;
				clear();
				if (card) {
					zoneNode = card;
					zones = renderZones(canvas, card);
				}
			};
			const onDrop = (e: DragEvent) => {
				const hot = textDrag(e) ? zoneUnder(e) : null;
				const text = e.dataTransfer?.getData("text/plain") ?? "";
				clear();
				if (!hot || !text.trim()) return;
				e.preventDefault();
				e.stopPropagation();
				dropCard({ canvas, pos: canvas.posFromClient({ x: e.clientX, y: e.clientY }), zone: hot }, text.trim());
			};
			const onLeave = (e: DragEvent) => {
				if (!e.relatedTarget || !wrapper.contains(e.relatedTarget as Node)) clear();
			};
			wrapper.addEventListener("dragover", onOver, true);
			wrapper.addEventListener("drop", onDrop, true);
			wrapper.addEventListener("dragleave", onLeave, true);
			wrapper.addEventListener("dragend", clear, true);
			return () => {
				clear();
				wrapper.removeEventListener("dragover", onOver, true);
				wrapper.removeEventListener("drop", onDrop, true);
				wrapper.removeEventListener("dragleave", onLeave, true);
				wrapper.removeEventListener("dragend", clear, true);
			};
		});

		// ---- Moving cards that are already on the canvas ---------------------------------------

		/**
		 * The cards being moved and their branches, when the selection is one or more cards, each
		 * with its whole branch or part of it (the top cards, in reading order, are the ones linked).
		 */
		const movedBranch = (canvas: CanvasLike): { roots: CanvasNodeLike[]; branch: Set<CanvasNodeLike> } | null => {
			const nodes = selectedNodes(canvas);
			if (!nodes.length) return null;
			const edges = edgesOf(canvas);
			const ids = new Set(nodes.map((n) => n.id));
			const tops = nodes.filter((n) => !ids.has(parentOf(edges, n.id) ?? ""));
			if (!tops.length || tops.some((n) => !isTextBox(ctx, n) && nodeType(n) !== "link")) return null;
			const branch = new Set<CanvasNodeLike>();
			for (const root of tops) {
				branch.add(root);
				for (const id of descendants(edges, root.id)) {
					const n = canvas.nodes.get(id);
					if (n) branch.add(n);
				}
			}
			// Anything else selected (a group, a drawing…) makes it an ordinary move.
			if (nodes.some((n) => !branch.has(n))) return null;
			const roots = [...tops].sort((a, b) => a.y - b.y || a.x - b.x);
			return { roots, branch };
		};

		/** Links moved cards (and their branches) as children or siblings of `zone.node`, in their order. */
		const relink = (canvas: CanvasLike, roots: CanvasNodeLike[], branch: Set<CanvasNodeLike>, zone: { kind: Zone; node: CanvasNodeLike }) => {
			const edges = edgesOf(canvas);
			const target = zone.node;
			const parentId = zone.kind === "child" ? target.id : parentOf(edges, target.id);
			const parent = parentId ? (canvas.nodes.get(parentId) ?? null) : null;
			if (!parent || branch.has(parent) || branch.has(target)) return;
			const dir: Dir = zone.kind === "sibling" ? directionBetween(parent, target) : growth(canvas, parent);
			const linked = new Set<CanvasNodeLike>();
			let after = target;
			const ok = mutate(ctx, canvas, () => {
				for (const root of roots) {
					const own = new Set([root, ...descendants(edgesOf(canvas), root.id).map((id) => canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n)]);
					const size = { width: root.width, height: root.height };
					for (const e of [...canvas.edges.values()]) if (e.to.node === root && !own.has(e.from.node)) canvas.removeEdge(e);
					let pos: { x: number; y: number };
					if (zone.kind === "sibling") pos = makeSiblingRoom(canvas, parent, after, size);
					else {
						const kids = childrenOf(edgesOf(canvas), parent.id).map((id) => canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n && (!branch.has(n) || linked.has(n)));
						pos = childPosition(parent, kids, size, dir);
					}
					const dx = Math.round(pos.x) - root.x;
					const dy = Math.round(pos.y) - root.y;
					for (const n of own) n.moveTo({ x: n.x + dx, y: n.y + dy });
					const color = parent.color;
					canvas.importData({ nodes: [], edges: [{ id: randomId(), fromNode: parent.id, fromSide: SIDE[dir], toNode: root.id, toSide: OPPOSITE[dir], ...(color ? { color } : {}) }] }, false);
					recordChild(ctx, canvas, parent, root, zone.kind === "sibling" ? after.id : undefined);
					// Like a new card, it takes the look of the card it joins.
					copyCardStyle(ctx, zone.kind === "sibling" ? target : parent, root);
					linked.add(root);
					after = root;
				}
				// They leave their old grids and named groups; the groups themselves stay.
				leaveGrids(ctx, canvas, roots.map((r) => r.id));
			});
			if (!ok) return;
			const last = roots[roots.length - 1]!;
			void relayout(canvas, last, zone.kind === "sibling" ? (roots.length > 1 ? roots[roots.length - 2]!.id : target.id) : undefined).catch((e) => logError("[overpowered-canvas] note-blocks layout", e));
			for (const root of roots) ctx.events.emit("card-relinked", canvas, root);
		};

		/** The core's handlers for moving the selection, with child / sibling targets on the way. */
		const withTargets = (canvas: CanvasLike, drag: SelectionDragLike | undefined): SelectionDragLike | undefined => {
			if (!drag || !ctx.settings.moveZones || canvas.readonly) return drag;
			const moving = movedBranch(canvas);
			if (!moving) return drag;
			let zones: HTMLElement | null = null;
			let zoneNode: CanvasNodeLike | null = null;
			let hot: { kind: Zone; node: CanvasNodeLike } | null = null;
			// The core cleans up before it ends the gesture: the target stays known until then.
			const clear = () => {
				zones?.remove();
				zones = null;
				zoneNode = null;
			};
			// The moved card is under the pointer: targets are found by their boxes.
			const zoneAt = (x: number, y: number): Zone | null => {
				for (const z of zones ? [...zones.children] : []) {
					const r = z.getBoundingClientRect();
					if (x >= r.left - 4 && x <= r.right + 4 && y >= r.top - 4 && y <= r.bottom + 4) return (z as HTMLElement).dataset.zone as Zone;
				}
				return null;
			};
			return {
				...drag,
				move: (e: PointerEvent) => {
					drag.move?.(e);
					// Over another map: its own signs show.
					if (activeDocument.body.hasClass("opc-card-carry")) {
						hot = null;
						return clear();
					}
					const kind = zoneAt(e.clientX, e.clientY);
					hot = kind && zoneNode ? { kind, node: zoneNode } : null;
					zones?.querySelectorAll(".opc-note-blocks-zone").forEach((z) => z.toggleClass("is-hot", (z as HTMLElement).dataset.zone === kind));
					if (kind) return;
					const card = cardAt(canvas, canvas.posFromEvt(e), moving.branch);
					if (card === zoneNode || (!card && nearZones(zones, zoneNode, e.clientX, e.clientY))) return;
					clear();
					if (card) {
						zoneNode = card;
						zones = renderZones(canvas, card);
						zones.addClass("is-moving");
					}
				},
				end: (e: PointerEvent) => {
					const target = hot;
					hot = null;
					clear();
					if (!target) return drag.end?.(e);
					// The card goes where the link puts it: the drag itself is not a step of its own.
					drag.cancel?.();
					relink(canvas, moving.roots, moving.branch, target);
				},
				cancel: () => {
					hot = null;
					clear();
					drag.cancel?.();
				},
				cleanup: () => {
					clear();
					drag.cleanup?.();
				},
			};
		};

		const patchedDrag = new WeakSet<object>();
		ctx.onCanvas((canvas) => {
			const proto = Object.getPrototypeOf(canvas) as CanvasLike;
			if (patchedDrag.has(proto) || typeof proto.handleSelectionDrag !== "function") return;
			patchedDrag.add(proto);
			ctx.patch("canvas.handleSelectionDrag", proto as CanvasLike & Required<Pick<CanvasLike, "handleSelectionDrag">>, {
				handleSelectionDrag: (next) =>
					function (this: CanvasLike, evt: PointerEvent, clickEl: HTMLElement, node?: CanvasNodeLike) {
						return withTargets(this, next.call(this, evt, clickEl, node));
					},
			});
		});

		/** Views drawn over a board that say nothing of blocks: a card there takes them as children, never the board hidden under it. */
		const COVERS = ".opc-3d, .opc-fc, .opc-gp";
		const coverSpot = (el: Element | null): ViewSpot | null | undefined => {
			const cover = el?.closest<HTMLElement>(COVERS);
			if (!el || !cover) return undefined;
			const card = el.closest<HTMLElement>("[data-id]");
			const canvas = ctx.canvases().find((c) => c.wrapperEl.contains(cover));
			const node = card ? canvas?.nodes.get(card.dataset.id ?? "") : undefined;
			const place = noteBlocksHost.place;
			if (!canvas || !card || !node || !place || canvas.readonly || nodeType(node) === "group" || cover.hasClass("opc-fc")) return null;
			return {
				show: () => card.addClass("opc-note-blocks-over"),
				hide: () => card.removeClass("opc-note-blocks-over"),
				drop: (items) => items.map((it) => place(canvas, it, { kind: "child", node }, { x: node.x, y: node.y })).some((made) => made.length > 0),
				at: { id: node.id, kind: "child" },
			};
		};

		/** What is under a drag: its signs, and what a release there does. One for every kind of drag. */
		const aimer = (): BlockAim & { readonly zoned: boolean } => {
			let spot: ViewSpot | null = null;
			let zones: HTMLElement | null = null;
			let zoneNode: CanvasNodeLike | null = null;
			const noZones = () => {
				zones?.remove();
				zones = null;
				zoneNode = null;
			};
			const showZones = (target: Target, x: number, y: number) => {
				const card = ctx.settings.dropZones ? cardAt(target.canvas, target.pos) : null;
				if (card === zoneNode && (card || !zones)) return;
				// Leaving the card towards one of its targets keeps them.
				if (!card && nearZones(zones, zoneNode, x, y)) return;
				noZones();
				if (!card) return;
				zoneNode = card;
				zones = renderZones(target.canvas, card);
			};
			const boardSpot = (target: Target): ViewSpot => ({
				show: () => {},
				hide: () => {},
				drop: (items) => {
					let prev = items[0] ? dropTree(target, items[0]) : null;
					if (!prev) return false;
					// Several blocks: each one below the one before (its sibling in a map).
					for (const item of items.slice(1)) prev = dropTree({ canvas: target.canvas, pos: target.pos, zone: { kind: "sibling", node: prev } }, item) ?? prev;
					return true;
				},
				result: "canvas",
				...(target.zone ? { at: { id: target.zone.node.id, kind: target.zone.kind } } : {}),
			});
			const find = (x: number, y: number): { spot: ViewSpot | null; board: Target | null } => {
				const view = viewSpotAt(x, y);
				if (view) return { spot: view, board: null };
				const over = coverSpot(activeDocument.elementFromPoint(x, y));
				if (over !== undefined) return { spot: over, board: null };
				const board = targetAt(x, y, zones);
				return { spot: board && boardSpot(board), board };
			};
			return {
				get zoned() {
					return !!zones;
				},
				move: (x, y) => {
					spot?.hide();
					const found = find(x, y);
					spot = found.spot;
					if (found.board) {
						zones?.querySelectorAll(".opc-note-blocks-zone").forEach((z) => z.toggleClass("is-hot", !!found.board?.zone && (z as HTMLElement).dataset.zone === found.board.zone.kind));
						if (!found.board.zone) showZones(found.board, x, y);
					} else noZones();
					spot?.show();
					return spot;
				},
				take: (x, y) => {
					spot?.hide();
					spot = null;
					const found = find(x, y).spot;
					noZones();
					return found;
				},
				clear: () => {
					spot?.hide();
					spot = null;
					noZones();
				},
			};
		};

		const startDrag = (block: Block, source: MarkdownView | null, x: number, y: number, pointerId: number | null, report?: (where: DropResult) => void, more: readonly string[] = []) => {
			const doc = activeDocument;
			// Moved instead of copied (setting): the block leaves its note once it landed.
			const before = source?.editor.getValue();
			const done = (where: DropResult) => {
				if (where && source && ctx.settings.moveOut && block.from >= 0 && source.editor.getValue() === before) {
					const { editor } = source;
					const last = editor.lineCount() - 1;
					if (block.to < last) editor.replaceRange("", { line: block.from, ch: 0 }, { line: block.to + 1, ch: 0 });
					else editor.replaceRange("", block.from > 0 ? { line: block.from - 1, ch: editor.getLine(block.from - 1).length } : { line: 0, ch: 0 }, { line: last, ch: editor.getLine(last).length });
				}
				report?.(where);
			};
			const notes = () => app.workspace.getLeavesOfType("markdown").map((l) => l.view).filter((v): v is MarkdownView => v instanceof MarkdownView && v !== source && v.containerEl.isShown());
			// Where the block would go in a note: a line between the blocks.
			const line = doc.body.createDiv({ cls: "opc-note-blocks-line" });
			line.hide();
			const aim = aimer();
			const ghost = doc.body.createDiv({ cls: "opc-note-blocks-ghost" });
			ghost.setText(block.text.length > 240 ? `${block.text.slice(0, 240)}…` : block.text);
			if (more.length) ghost.createDiv({ cls: "opc-note-blocks-count", text: String(more.length + 1) });
			let last = { x, y };
			doc.body.addClass("opc-note-blocks-dragging");
			doc.getSelection()?.removeAllRanges();

			const move = (mx: number, my: number) => {
				last = { x: mx, y: my };
				// A small token just above the finger (as the grid's), so the place under it stays in sight.
				ghost.style.transform = `translate(${mx}px, ${my}px) translate(-50%, calc(-100% - 28px)) scale(var(--opc-drag-scale, 1))`;
				const intoDrawer = (!!source || toDrawer) && drawerHost.isOver(mx, my);
				ghost.toggleClass("is-over-drawer", intoDrawer);
				// Over the grid, the columns…: their own guides; on a board, the child and sibling targets.
				if (intoDrawer) aim.clear();
				const spot = intoDrawer ? null : aim.move(mx, my);
				showLine(spot || intoDrawer ? null : noteSpotAt(notes(), mx, my));
				ghost.toggleClass("is-over-canvas", !!spot);
				ghost.toggleClass("is-compact", aim.zoned);
			};

			const showLine = (spot: NoteSpot | null) => {
				const cm = spot ? cmOf(spot.view) : null;
				if (!spot || !cm) return void line.hide();
				const count = cm.state.doc.lines;
				const at = cm.coordsAtPos(spot.at < count ? cm.state.doc.line(spot.at + 1).from : cm.state.doc.line(count).to);
				const box = cm.contentDOM.getBoundingClientRect();
				if (!at) return void line.hide();
				line.show();
				line.setCssProps({ "--opc-line-x": `${Math.round(box.left)}px`, "--opc-line-y": `${Math.round(spot.at < count ? at.top : at.bottom)}px`, "--opc-line-w": `${Math.round(box.width)}px` });
			};

			const finish = (drop: boolean) => {
				const into = drop && (!!source || toDrawer) && drawerHost.isOver(last.x, last.y);
				const landed = drop && !into ? aim.take(last.x, last.y) : null;
				cleanup();
				if (!drop) return done(null);
				if (into) {
					for (const text of [block.text, ...more]) drawerHost.add(text, last.x, last.y);
					return done("drawer");
				}
				if (landed) return done(landed.drop(itemsOf([block.text, ...more])) ? (landed.result ?? "view") : null);
				const spot = noteSpotAt(notes(), last.x, last.y);
				if (spot) {
					// Inserted at the same place from the last one up, so they keep their order.
					for (const text of [block.text, ...more].reverse()) insertAt(spot, text);
					return done("note");
				}
				done(null);
			};

			const onPointerMove = (e: PointerEvent) => {
				if (pointerId !== null && e.pointerId !== pointerId) return;
				e.preventDefault();
				move(e.clientX, e.clientY);
			};
			const onPointerUp = (e: PointerEvent) => {
				if (pointerId !== null && e.pointerId !== pointerId) return;
				finish(true);
			};
			// A touch drag may lose its pointer stream to the browser; touch events carry on.
			const onTouchMove = (e: TouchEvent) => {
				e.preventDefault();
				const tt = e.touches[0];
				if (tt) move(tt.clientX, tt.clientY);
			};
			const onTouchEnd = () => finish(true);
			const onKey = (e: KeyboardEvent) => {
				if (ctx.isShortcut("noteBlocks.cancel", e)) {
					e.preventDefault();
					finish(false);
				}
			};
			// A mouse hold started CodeMirror's selection drag: keep it from seeing the moves.
			const swallow = (e: MouseEvent) => e.stopPropagation();
			const win = doc.win;
			win.addEventListener("mousemove", swallow, true);
			win.addEventListener("mouseup", swallow, true);
			win.addEventListener("pointermove", onPointerMove, { capture: true, passive: false });
			win.addEventListener("pointerup", onPointerUp, true);
			win.addEventListener("touchmove", onTouchMove, { capture: true, passive: false });
			win.addEventListener("touchend", onTouchEnd, true);
			win.addEventListener("keydown", onKey, true);
			const cleanup = () => {
				win.removeEventListener("pointermove", onPointerMove, true);
				win.removeEventListener("pointerup", onPointerUp, true);
				win.removeEventListener("touchmove", onTouchMove, true);
				win.removeEventListener("touchend", onTouchEnd, true);
				win.removeEventListener("keydown", onKey, true);
				win.removeEventListener("mousemove", swallow, true);
				win.removeEventListener("mouseup", swallow, true);
				ghost.remove();
				line.remove();
				aim.clear();
				doc.body.removeClass("opc-note-blocks-dragging");
				active = null;
				// The click that ends a mouse drag must not move the editor's cursor.
				win.setTimeout(() => (suppressClickUntil = 0), 0);
			};
			active = cleanup;
			suppressClickUntil = Date.now() + 60_000;
			// Show what is being moved in the note (selecting would open the keyboard on touch).
			if (source && (pointerId === null || !isTouch)) source.editor.setSelection({ line: block.from, ch: 0 }, { line: block.to, ch: source.editor.getLine(block.to).length });
			move(x, y);
		};

		let active: (() => void) | null = null;
		let suppressClickUntil = 0;
		let isTouch = false;
		/** The drag may end on a drawer (the reader's highlights; a note's blocks always may). */
		let toDrawer = false;
		/** The drag's outline becomes branches whatever the setting (highlights joined by arrows). */
		let forceTree = false;
		ctx.register(() => active?.());
		// The drawer drags its entries the same way (to a canvas, a note).
		noteBlocksHost.drag = (texts, x, y, pointerId, done, opts) => {
			if (!texts.length) return;
			active?.();
			isTouch = pointerId !== null;
			toDrawer = !!opts?.drawer;
			forceTree = !!opts?.tree;
			startDrag({ from: -1, to: -1, text: texts[0]! }, null, x, y, pointerId, done, texts.slice(1));
		};
		ctx.register(() => (noteBlocksHost.drag = null));
		noteBlocksHost.aim = aimer;
		ctx.register(() => (noteBlocksHost.aim = null));
		// The grid and the columns make dropped cards the same way.
		noteBlocksHost.place = (canvas, item, at, pos) => {
			const made: CanvasNodeLike[] = [];
			const quiet = item.children.length > 0;
			const tree = (target: Target, it: DropItem): void => {
				const card = dropCard(target, it.text, quiet);
				if (!card) return;
				made.push(card);
				for (const child of it.children) tree({ canvas, pos, zone: { kind: "child", node: card } }, child);
			};
			timed("drop: make the cards", () => mutate(ctx, canvas, () => {
				tree({ canvas, pos, zone: at }, item);
				if (at?.kind === "sibling" && made.length) keepBeside(ctx, canvas, [made[0]!.id], at.node.id);
			}), () => `${made.length} cards`);
			if (quiet) settleTree({ canvas, pos, zone: at }, made);
			return made;
		};
		ctx.register(() => (noteBlocksHost.place = null));

		// ---- Editors: hold to pick up, handle on hover, click in inbox mode ----------------

		// The handle's look: the dot grip, or the user's own emoji or image.
		const handles = new Set<HTMLElement>();
		const styleHandle = (el: HTMLElement) => {
			const { handleImage, handleSymbol } = ctx.settings;
			el.empty();
			el.toggleClass("mod-image", !!handleImage);
			el.toggleClass("mod-symbol", !handleImage && !!handleSymbol);
			if (handleImage) el.createEl("img", { attr: { src: handleImage, alt: "", draggable: "false" } });
			else if (handleSymbol) el.setText(handleSymbol);
		};
		ctx.onSettingsChange((next, prev) => {
			if (next.handleImage !== prev.handleImage || next.handleSymbol !== prev.handleSymbol) for (const el of handles) styleHandle(el);
		});

		/** A canvas showing in the same window as the note (where a block could be dropped). */
		const canvasBeside = (view: MarkdownView) =>
			drawerHost.isOpen() ||
			app.workspace.getLeavesOfType("canvas").some((leaf) => {
				const el = leaf.view.containerEl;
				return el.doc === view.containerEl.doc && el.isShown();
			});

		const attached = new WeakSet<MarkdownView>();
		const attach = (view: MarkdownView) => {
			if (attached.has(view)) return;
			attached.add(view);
			const content = view.contentEl;
			const handle = content.createDiv({ cls: "opc-note-blocks-handle", attr: { "aria-label": t("noteBlocks.handle") } });
			handle.hide();
			handles.add(handle);
			styleHandle(handle);
			let handleBlock: Block | null = null;
			/** Where the shown block's first line starts on screen. */
			let handleTextLeft = 0;
			let lastX = 0;
			/** The handle was shown by a tap: it stays on its line until the next tap. */
			let tapped = false;
			let press: { x: number; y: number; id: number; timer: number; type: string } | null = null;

			const editing = () => view.getMode() === "source" && !!cmOf(view);
			const inText = (e: PointerEvent) => editing() && (e.target as HTMLElement | null)?.closest?.(".cm-content") != null;

			const cancelPress = () => {
				if (press) window.clearTimeout(press.timer);
				press = null;
			};

			/** Puts the handle beside the block's first line; false when that line is out of sight. */
			const placeHandle = (block: Block): boolean => {
				const cm = cmOf(view);
				if (!cm || block.from >= cm.state.doc.lines) return false;
				const coords = cm.coordsAtPos(cm.state.doc.line(block.from + 1).from);
				if (!coords) return false;
				const mid = (coords.top + coords.bottom) / 2;
				const scroller = cm.scrollDOM.getBoundingClientRect();
				if (mid < scroller.top || mid > scroller.bottom) return false;
				const text = cm.contentDOM.getBoundingClientRect();
				handle.show();
				const parent = (handle.offsetParent as HTMLElement | null) ?? content;
				const box = parent.getBoundingClientRect();
				// Centred on the block's first line.
				handle.style.top = `${mid - box.top + parent.scrollTop - handle.offsetHeight / 2}px`;
				handle.style.left = `${Math.max(0, text.left - box.left + parent.scrollLeft - handle.offsetWidth - 4)}px`;
				handleBlock = block;
				handleTextLeft = coords.left;
				return true;
			};

			const onDown = (e: PointerEvent) => {
				if (notesOff() || handle.contains(e.target as Node)) return;
				if (!inText(e) || (e.pointerType === "mouse" && e.button !== 0)) return;
				cancelPress();
				const id = e.pointerId;
				const pickUp = () => {
					const p = press;
					press = null;
					if (!p || !canvasBeside(view)) return;
					const block = blockUnder(view, p.x, p.y);
					if (!block) return;
					isTouch = p.type !== "mouse";
					navigator.vibrate?.(15);
					forceTree = false;
					startDrag(block, view, p.x, p.y, id);
				};
				// The press is kept without a timer too: a tap ends it (inbox mode, the handle).
				const holds = e.pointerType === "mouse" || ctx.settings.touchHold;
				press = { x: e.clientX, y: e.clientY, id, type: e.pointerType, timer: holds ? window.setTimeout(pickUp, ctx.settings.holdMs) : 0 };
			};
			const onMove = (e: PointerEvent) => {
				if (press && e.pointerId === press.id && Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLOP) cancelPress();
				// Handle beside the line under the mouse.
				if (e.pointerType !== "mouse" || notesOff() || !ctx.settings.handle || active || !editing() || e.buttons) return;
				tapped = false;
				handle.removeClass("is-touch");
				if (ctx.settings.handleNeedsCanvas && !canvasBeside(view)) {
					handle.hide();
					handleBlock = null;
					return;
				}
				if (handle.contains(e.target as Node)) return;
				const cm = cmOf(view);
				const text = cm?.contentDOM.getBoundingClientRect();
				// The line goes by height alone, and the strip left of the text counts too: moving
				// sideways towards the handle never switches to another line.
				const near = !!text && e.clientY >= text.top && e.clientY <= text.bottom && e.clientX >= text.left - HANDLE_REACH && e.clientX <= text.right;
				// On the way to the handle (moving left, or already left of the text), a little up or
				// down keeps the same line.
				const towards = e.clientX < lastX || e.clientX < handleTextLeft;
				lastX = e.clientX;
				if (near && handleBlock && towards) {
					const r = handle.getBoundingClientRect();
					if (Math.abs(e.clientY - (r.top + r.bottom) / 2) <= r.height) return;
				}
				const block = near && text ? blockUnder(view, text.left + 1, e.clientY) : null;
				if (!block || !cm || !text) {
					handle.hide();
					handleBlock = null;
					return;
				}
				placeHandle(block);
			};
			/** Touch and pen have no hover: a tap on a line shows its handle. */
			const showOnTap = (e: PointerEvent) => {
				if (!ctx.settings.handle || !inText(e) || (ctx.settings.handleNeedsCanvas && !canvasBeside(view))) return;
				const block = blockUnder(view, e.clientX, e.clientY);
				if (!block) return;
				handle.addClass("is-touch");
				tapped = true;
				if (!placeHandle(block)) handle.hide();
			};
			const onUp = (e: PointerEvent) => {
				const wasPress = press && e.pointerId === press.id;
				cancelPress();
				if (!wasPress || notesOff()) return;
				// Inbox mode: a plain click sends the block under it.
				if (inbox && inText(e)) {
					const block = blockUnder(view, e.clientX, e.clientY);
					if (block) sendToInbox(block.text);
				}
				if (e.pointerType !== "mouse") showOnTap(e);
			};
			const onClick = (e: MouseEvent) => {
				if (Date.now() < suppressClickUntil) {
					e.preventDefault();
					e.stopPropagation();
				}
			};
			const onHandleDown = (e: PointerEvent) => {
				if (!handleBlock || (e.pointerType === "mouse" && e.button !== 0)) return;
				e.preventDefault();
				e.stopPropagation();
				isTouch = e.pointerType !== "mouse";
				// A handle shown by a tap can outlive edits to its block.
				const block = blockAt(view.editor.getValue().split("\n"), handleBlock.from) ?? handleBlock;
				forceTree = false;
				startDrag(block, view, e.clientX, e.clientY, e.pointerId);
			};
			// A tapped handle stays with its line (the keyboard opening scrolls the note).
			const onScroll = () => {
				if (!tapped || !handleBlock || !placeHandle(handleBlock)) handle.hide();
			};
			// Stop iOS from scrolling or selecting once a hold has turned into a drag.
			const onTouchMove = (e: TouchEvent) => {
				if (active) e.preventDefault();
			};

			content.addEventListener("pointerdown", onDown, true);
			content.addEventListener("pointermove", onMove, true);
			content.addEventListener("pointerup", onUp, true);
			content.addEventListener("pointercancel", cancelPress, true);
			content.addEventListener("click", onClick, true);
			content.addEventListener("scroll", onScroll, true);
			content.addEventListener("touchmove", onTouchMove, { capture: true, passive: false });
			content.addEventListener("pointerleave", (e) => {
				if (e.pointerType === "mouse") handle.hide();
			});
			handle.addEventListener("pointerdown", onHandleDown);
			ctx.register(() => {
				cancelPress();
				content.removeEventListener("pointerdown", onDown, true);
				content.removeEventListener("pointermove", onMove, true);
				content.removeEventListener("pointerup", onUp, true);
				content.removeEventListener("pointercancel", cancelPress, true);
				content.removeEventListener("click", onClick, true);
				content.removeEventListener("scroll", onScroll, true);
				content.removeEventListener("touchmove", onTouchMove, true);
				handle.remove();
				handles.delete(handle);
			});
		};
		const attachAll = () => {
			for (const leaf of app.workspace.getLeavesOfType("markdown")) if (leaf.view instanceof MarkdownView) attach(leaf.view);
		};
		app.workspace.onLayoutReady(attachAll);
		ctx.registerEvent(app.workspace.on("layout-change", attachAll));
		ctx.registerEvent(app.workspace.on("active-leaf-change", attachAll));
	},

	renderSettings(el, ctx: ModuleContext<NoteBlocksSettings>) {
		new Setting(el)
			.setName(ctx.t("noteBlocks.dragSize.name"))
			.setDesc(ctx.t("noteBlocks.dragSize.desc"))
			.addSlider((s) => s.setLimits(40, 150, 10).setDynamicTooltip().setValue(ctx.settings.dragSize).onChange((v) => ctx.updateSettings({ dragSize: v })));
		new Setting(el)
			.setName(ctx.t("noteBlocks.hold.name"))
			.setDesc(ctx.t("noteBlocks.hold.desc"))
			.addSlider((s) => s.setLimits(150, 1500, 50).setValue(ctx.settings.holdMs).onChange((v) => ctx.updateSettings({ holdMs: v })));
		new Setting(el)
			.setName(ctx.t("noteBlocks.phones.name"))
			.setDesc(ctx.t("noteBlocks.phones.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.phones).onChange((v) => ctx.updateSettings({ phones: v })));
		new Setting(el)
			.setName(ctx.t("noteBlocks.touchHold.name"))
			.setDesc(ctx.t("noteBlocks.touchHold.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.touchHold).onChange((v) => ctx.updateSettings({ touchHold: v })));
		new Setting(el)
			.setName(ctx.t("noteBlocks.outline.name"))
			.setDesc(ctx.t("noteBlocks.outline.desc"))
			.addDropdown((d) =>
				d
					.addOption("card", ctx.t("noteBlocks.outline.card"))
					.addOption("tree", ctx.t("noteBlocks.outline.tree"))
					.setValue(ctx.settings.outline)
					.onChange((v) => ctx.updateSettings({ outline: v === "tree" ? "tree" : "card" })),
			);
		new Setting(el)
			.setName(ctx.t("noteBlocks.moveOut.name"))
			.setDesc(ctx.t("noteBlocks.moveOut.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.moveOut).onChange((v) => ctx.updateSettings({ moveOut: v })));
		new Setting(el)
			.setName(ctx.t("noteBlocks.handleSetting.name"))
			.setDesc(ctx.t("noteBlocks.handleSetting.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.handle).onChange((v) => ctx.updateSettings({ handle: v })));
		new Setting(el)
			.setName(ctx.t("noteBlocks.needsCanvas.name"))
			.setDesc(ctx.t("noteBlocks.needsCanvas.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.handleNeedsCanvas).onChange((v) => ctx.updateSettings({ handleNeedsCanvas: v })));
		const look = new Setting(el).setName(ctx.t("noteBlocks.handleLook.name")).setDesc(ctx.t("noteBlocks.handleLook.desc"));
		const preview = look.controlEl.createDiv({ cls: "opc-note-blocks-handle-preview" });
		const showPreview = () => {
			const { handleImage, handleSymbol } = ctx.settings;
			preview.empty();
			preview.toggleClass("mod-grip", !handleImage && !handleSymbol);
			if (handleImage) preview.createEl("img", { attr: { src: handleImage, alt: "" } });
			else if (handleSymbol) preview.setText(handleSymbol);
		};
		showPreview();
		let symbolInput: HTMLInputElement | null = null;
		look.addText((tx) => {
			symbolInput = tx.inputEl;
			tx.setPlaceholder(ctx.t("noteBlocks.handleLook.placeholder"))
				.setValue(ctx.settings.handleSymbol)
				.onChange(async (v) => {
					await ctx.updateSettings({ handleSymbol: shortSymbol(v), handleImage: "" });
					showPreview();
				});
		});
		look.addButton((b) =>
			b.setButtonText(ctx.t("noteBlocks.handleLook.image")).onClick(() => {
				// Created in the settings' own window (it may be a separate one): a file input of
				// another window gets no file dialog.
				look.controlEl.querySelector("input[type=file]")?.remove();
				const input = look.controlEl.createEl("input", { cls: "opc-hidden-file", attr: { type: "file", accept: "image/png,image/jpeg,image/gif,image/webp,image/svg+xml" } });
				input.addEventListener("cancel", () => input.remove());
				input.addEventListener("change", () => {
					const file = input.files?.[0];
					input.remove();
					if (!file) return;
					loadImage(file)
						.then((img) =>
							new CropModal(ctx.app, ctx.t, img, (url) => {
								if (!url) return;
								void ctx.updateSettings({ handleImage: url }).then(showPreview);
							}).open(),
						)
						.catch(() => new Notice(ctx.t("noteBlocks.handleLook.bad")));
				});
				input.click();
			}),
		);
		look.addExtraButton((b) =>
			b
				.setIcon("rotate-ccw")
				.setTooltip(ctx.t("noteBlocks.handleLook.reset"))
				.onClick(async () => {
					await ctx.updateSettings({ handleSymbol: "", handleImage: "" });
					if (symbolInput) symbolInput.value = "";
					showPreview();
				}),
		);
		new Setting(el)
			.setName(ctx.t("noteBlocks.zones.name"))
			.setDesc(ctx.t("noteBlocks.zones.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.dropZones).onChange((v) => ctx.updateSettings({ dropZones: v })));
		new Setting(el)
			.setName(ctx.t("noteBlocks.moveZones.name"))
			.setDesc(ctx.t("noteBlocks.moveZones.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.moveZones).onChange((v) => ctx.updateSettings({ moveZones: v })));
		new Setting(el)
			.setName(ctx.t("noteBlocks.follow.name"))
			.setDesc(ctx.t("noteBlocks.follow.desc"))
			.addDropdown((d) =>
				d
					.addOptions({ targets: ctx.t("noteBlocks.follow.targets"), all: ctx.t("noteBlocks.follow.all"), off: ctx.t("noteBlocks.follow.off") })
					.setValue(ctx.settings.follow)
					.onChange((v) => ctx.updateSettings({ follow: v as NoteBlocksSettings["follow"] })),
			);
		new Setting(el)
			.setName(ctx.t("noteBlocks.inboxName.name"))
			.setDesc(ctx.t("noteBlocks.inboxName.desc"))
			.addText((tx) => tx.setPlaceholder("Inbox").setValue(ctx.settings.inboxName).onChange((v) => ctx.updateSettings({ inboxName: v.trim() || "Inbox" })));
	},
});

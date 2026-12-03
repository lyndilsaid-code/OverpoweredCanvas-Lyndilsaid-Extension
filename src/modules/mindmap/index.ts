import { Setting, setIcon } from "obsidian";
import { submenuOf } from "../../ui/submenu";
import { defineModule, type ModuleContext } from "../../core/module";
import type { EdgeSide } from "../../data/json-canvas";
import type { ShapeName } from "../../data/schema";
import { shapeMinSize } from "../../geometry/shapes";
import type { I18nKey } from "../../i18n";
import type { CanvasItemLike, CanvasLike, CanvasNodeLike } from "../../internals/types";
import { canvasDirection, mutate, nodeType, randomId, selectedNodes } from "../shared";
import { makeSiblingRoom } from "./room";
import { orderedKids, recordChild } from "./order-store";
import { copyCardStyle, isPendingNewCard, layoutAfterEditing, layoutNewCard, newCardHost } from "./new-card";
import { childPosition, childrenOf, descendants, directionBetween, logical, neighbor, parentOf, type Dir, type TEdge } from "./tree";

interface MindmapSettings {
	direction: "right" | "down";
	mirrorRtl: boolean;
	/** New cards take the color, text size and font of the card they were made from. */
	inheritStyle: boolean;
	/** A map with a recorded layout arranges itself again when a card is added. */
	layoutNew: boolean;
	/** Buttons in the selection toolbar to go to the parent, a sibling or the first child. */
	navButtons: boolean;
	/** "+" beside the selected card to add a child or a sibling. */
	addDots: boolean;
}

const SIDE: Record<Dir, EdgeSide> = { right: "right", left: "left", down: "bottom", up: "top" };
const OPPOSITE: Record<Dir, EdgeSide> = { right: "left", left: "right", down: "top", up: "bottom" };
const ARROW: Record<string, Dir> = { ArrowRight: "right", ArrowLeft: "left", ArrowDown: "down", ArrowUp: "up" };
/** The shapes a flowchart is made of: a child card can be added straight in one of them. */
export const CHILD_SHAPES = ["process", "terminal", "decision", "input-output"] as const satisfies readonly ShapeName[];
const SHAPE_ICONS: Record<(typeof CHILD_SHAPES)[number], string> = { process: "square", terminal: "pill", decision: "diamond", "input-output": "rectangle-horizontal" };

function edgesOf(canvas: CanvasLike): TEdge[] {
	return [...canvas.edges.values()].map((e) => ({ from: e.from.node.id, to: e.to.node.id }));
}

function visible(n: CanvasNodeLike): boolean {
	return !n.nodeEl.hasClass("opc-hidden-by-collapse") && !n.nodeEl.hasClass("opc-hidden-by-branch");
}

/**
 * Mind-map editing (Canvas MindMap parity): Tab adds a child, Enter a sibling, Alt+Arrows move
 * between cards, Ctrl/Cmd+Arrows add a floating card and Ctrl/Cmd+Shift+Arrows a child in that
 * direction, and other modifiers a child in a flowchart shape (rectangle, rounded, diamond,
 * parallelogram). Right and left are mirrored in right-to-left canvases (setting).
 */
export const mindmapModule = defineModule<MindmapSettings>({
	id: "mindmap",
	name: "mindmap.name",
	description: "mindmap.desc",
	group: "mindmap",
	defaultEnabled: true,
	defaultSettings: { direction: "right", mirrorRtl: true, inheritStyle: true, layoutNew: true, navButtons: true, addDots: true },
	overlapsWith: ["canvas-mindmap", "cammvas"],

	enable(ctx) {
		const syncHost = () => {
			newCardHost.inherit = ctx.settings.inheritStyle !== false;
			newCardHost.layout = ctx.settings.layoutNew !== false;
		};
		syncHost();
		ctx.onSettingsChange(syncHost);
		// Mind map keys off: Column and Grid mode keep arranging maps, as before these settings.
		ctx.register(() => Object.assign(newCardHost, { inherit: false, layout: true }));
		ctx.on("node-editing", (node, editing) => {
			if (!editing) layoutAfterEditing(ctx, node);
		});
		// A card the core makes at the end of an arrow dragged into empty space: it takes the
		// style of the card the arrow comes from, and the map arranges itself. Only an empty card
		// added a moment ago that is selected or being edited (never cards of a file being opened).
		const added = new WeakMap<CanvasNodeLike, number>();
		ctx.on("node-added", (node) => added.set(node, Date.now()));
		ctx.on("edge-added", (edge) => {
			const from = edge.from.node;
			const to = edge.to.node;
			const at = added.get(to);
			const fromAt = added.get(from);
			// A file being opened adds every card at once: the arrow's own card must be older.
			if (at === undefined || Date.now() - at > 1500 || (fromAt !== undefined && at - fromAt < 2000) || nodeType(to) !== "text" || isPendingNewCard(to)) return;
			window.setTimeout(() => {
				const canvas = to.canvas;
				if (canvas.readonly || canvas.nodes.get(to.id) !== to || (to.text ?? "").trim() || isPendingNewCard(to)) return;
				copyCardStyle(ctx, from, to, false);
				canvas.overrideHistory();
				canvas.requestSave();
				layoutNewCard(ctx, canvas, to);
			}, 60);
		});
		const dirFor = (canvas: CanvasLike, dir: Dir) => (ctx.settings.mirrorRtl ? logical(dir, canvasDirection(canvas) === "rtl") : dir);
		const single = (canvas: CanvasLike) => {
			const nodes = selectedNodes(canvas);
			return nodes.length === 1 && canvas.selection.size === 1 ? nodes[0]! : null;
		};

		const startEditing = (canvas: CanvasLike, node: CanvasNodeLike) => {
			canvas.selectOnly(node);
			node.attach();
			node.render();
			// Let the selection render before opening the editor.
			window.setTimeout(() => node.startEditing(), 20);
		};

		/** A new card's size: the canvas's own, or what its shape needs to hold text. */
		const sizeFor = (canvas: CanvasLike, shape?: ShapeName) => (shape ? shapeMinSize(shape, canvas.config.defaultTextNodeDimensions) : canvas.config.defaultTextNodeDimensions);

		/** `pos` may be computed inside the change (when making room moves other cards). */
		/** `link.after`: the sibling the new card comes right after (absent: after all of them). */
		/** `origin`: the card it is made from (its style is copied); a child's parent by default. */
		const create = (canvas: CanvasLike, pos: { x: number; y: number } | (() => { x: number; y: number }), link: { from: CanvasNodeLike; dir: Dir; after?: string } | null, shape?: ShapeName, origin?: CanvasNodeLike): CanvasNodeLike | null => {
			let created: CanvasNodeLike | null = null;
			mutate(ctx, canvas, () => {
				const size = sizeFor(canvas, shape);
				const at = typeof pos === "function" ? pos() : pos;
				created = canvas.createTextNode({ pos: at, size, save: false, focus: false });
				// Grid snapping would pull the card off its parent's center line.
				if (created.x !== at.x || created.y !== at.y) created.moveAndResize({ ...at, width: created.width, height: created.height });
				if (shape) ctx.data.node(created).set({ shape });
				copyCardStyle(ctx, origin ?? link?.from, created);
				if (link) {
					const color = link.from.color;
					canvas.importData({ nodes: [], edges: [{ id: randomId(), fromNode: link.from.id, fromSide: SIDE[link.dir], toNode: created.id, toSide: OPPOSITE[link.dir], ...(color ? { color } : {}) }] }, false);
					recordChild(ctx, canvas, link.from, created, link.after);
				}
			});
			if (created) {
				startEditing(canvas, created);
				if (link) layoutNewCard(ctx, canvas, created, link.after);
			}
			return created;
		};

		const addChild = (canvas: CanvasLike, parent: CanvasNodeLike, physicalDir?: Dir, shape?: ShapeName) => {
			const dir = physicalDir ?? dirFor(canvas, ctx.settings.direction);
			const kids = childrenOf(edgesOf(canvas), parent.id).map((id) => canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n);
			return create(canvas, childPosition(parent, kids, sizeFor(canvas, shape), dir), { from: parent, dir }, shape);
		};

		const addSibling = (canvas: CanvasLike, node: CanvasNodeLike) => {
			const parentId = parentOf(edgesOf(canvas), node.id);
			const parent = parentId ? canvas.nodes.get(parentId) : null;
			// Right after this card among its siblings, not after the last one.
			if (parent) return create(canvas, () => makeSiblingRoom(canvas, parent, node, canvas.config.defaultTextNodeDimensions), { from: parent, dir: directionBetween(parent, node), after: node.id }, undefined, node);
			const gap = 30;
			return create(canvas, { x: node.x, y: node.y + node.height + gap }, null, undefined, node);
		};

		// "+" beside the selected card (also while writing in it): a child on the side the map
		// grows to, a sibling on the side its siblings line up. No keyboard needed.
		const growthOf = (canvas: CanvasLike, node: CanvasNodeLike): Dir => {
			const kid = childrenOf(edgesOf(canvas), node.id).map((id) => canvas.nodes.get(id)).find((n): n is CanvasNodeLike => !!n);
			return kid ? directionBetween(node, kid) : dirFor(canvas, ctx.settings.direction);
		};
		const siblingSide = (canvas: CanvasLike, node: CanvasNodeLike, child: Dir): Dir => {
			const across: Dir = canvasDirection(canvas) === "rtl" ? "left" : "right";
			const parentId = parentOf(edgesOf(canvas), node.id);
			const parent = parentId ? canvas.nodes.get(parentId) : null;
			// The side the parent's arrow comes in by says how the siblings line up (an arrow that
			// comes down a long line and turns into the card's left side still means "stacked").
			const inbound = parent ? [...canvas.edges.values()].find((e) => e.from.node === parent && e.to.node === node) : undefined;
			const side = inbound?.to.side;
			let d: Dir;
			if (side === "left" || side === "right") d = "down";
			else if (side === "top" || side === "bottom") d = across;
			else {
				const g = parent ? directionBetween(parent, node) : "right";
				d = g === "down" || g === "up" ? across : "down";
			}
			// Never on the child's side: the two dots would sit on each other.
			if (d === child) d = d === "right" || d === "left" ? "down" : across;
			return d;
		};
		const dotsByCanvas = new Map<CanvasLike, HTMLElement>();
		const dotFor = (box: HTMLElement, kind: "child" | "sibling", onPress: () => void) => {
			const b = box.createDiv({ cls: `opc-add-dot is-${kind}`, attr: { "aria-label": ctx.t(kind === "child" ? "mindmap.addChild" : "mindmap.addSibling"), role: "button" } });
			setIcon(b, "plus");
			// Our own press: the core must not start dragging or selecting under it.
			b.addEventListener("pointerdown", (e) => {
				e.stopPropagation();
				e.preventDefault();
			});
			b.addEventListener("click", (e) => {
				e.stopPropagation();
				e.preventDefault();
				onPress();
			});
			return b;
		};
		const updateDots = (canvas: CanvasLike) => {
			const old = dotsByCanvas.get(canvas);
			const node = ctx.settings.addDots && !canvas.readonly ? single(canvas) : null;
			if (!node || nodeType(node) === "group") {
				old?.remove();
				dotsByCanvas.delete(canvas);
				return;
			}
			const child = growthOf(canvas, node);
			const sibling = siblingSide(canvas, node, child);
			const key = `${node.id}|${child}|${sibling}`;
			if (old && old.parentElement === node.nodeEl && old.dataset.key === key) return;
			old?.remove();
			const box = node.nodeEl.createDiv({ cls: "opc-add-dots", attr: { "data-key": key } });
			dotFor(box, "child", () => addChild(canvas, node, child)).addClass(`at-${child}`);
			dotFor(box, "sibling", () => addSibling(canvas, node)).addClass(`at-${sibling}`);
			dotsByCanvas.set(canvas, box);
		};
		ctx.on("selection-change", (canvas) => updateDots(canvas));
		ctx.on("node-editing", (node) => updateDots(node.canvas));
		ctx.on("edge-added", (edge) => updateDots(edge.from.node.canvas));
		ctx.on("readonly-change", (canvas) => updateDots(canvas));
		ctx.onSettingsChange(() => {
			for (const canvas of [...dotsByCanvas.keys()]) updateDots(canvas);
		});
		ctx.register(() => {
			for (const el of dotsByCanvas.values()) el.remove();
			dotsByCanvas.clear();
		});

		const addFloating = (canvas: CanvasLike, node: CanvasNodeLike, dir: Dir) => {
			const size = canvas.config.defaultTextNodeDimensions;
			const gap = 80;
			const pos = dir === "right" ? { x: node.x + node.width + gap, y: node.y } : dir === "left" ? { x: node.x - gap - size.width, y: node.y } : dir === "down" ? { x: node.x, y: node.y + node.height + gap } : { x: node.x, y: node.y - gap - size.height };
			return create(canvas, pos, null, undefined, node);
		};

		const navigate = (canvas: CanvasLike, node: CanvasNodeLike, dir: Dir) => {
			const others = [...canvas.nodes.values()].filter((n) => n !== node && visible(n) && nodeType(n) !== "group");
			const id = neighbor(node, others, dir);
			const next = id ? canvas.nodes.get(id) : null;
			if (!next) return;
			canvas.selectOnly(next);
			canvas.panIntoView(next.getBBox());
		};

		/** The parent, the siblings before and after (in the map's order) and the first child. */
		const relatives = (canvas: CanvasLike, node: CanvasNodeLike) => {
			const parentId = parentOf(edgesOf(canvas), node.id);
			const parent = parentId ? (canvas.nodes.get(parentId) ?? null) : null;
			const siblings = parent ? orderedKids(ctx, canvas, parent) : [];
			const i = siblings.indexOf(node);
			return {
				parent,
				prev: i > 0 ? siblings[i - 1]! : null,
				next: i >= 0 && i < siblings.length - 1 ? siblings[i + 1]! : null,
				child: orderedKids(ctx, canvas, node)[0] ?? null,
			};
		};
		/** Goes to a related card; while editing, goes on editing there. */
		const goTo = (canvas: CanvasLike, from: CanvasNodeLike, to: CanvasNodeLike) => {
			const editing = from.isEditing;
			if (editing) from.blur();
			canvas.selectOnly(to);
			canvas.panIntoView(to.getBBox());
			if (editing && nodeType(to) === "text") startEditing(canvas, to);
		};
		const NAV = [
			{ id: "parent", icon: "corner-left-up", key: "mindmap.nav.parent" },
			{ id: "prev", icon: "chevron-up", key: "mindmap.nav.prev" },
			{ id: "next", icon: "chevron-down", key: "mindmap.nav.next" },
			{ id: "child", icon: "corner-right-down", key: "mindmap.nav.child" },
		] as const;
		for (const [i, nav] of NAV.entries()) {
			const target = (selection: CanvasItemLike[], canvas: CanvasLike) => {
				if (!ctx.settings.navButtons || selection.length !== 1) return null;
				const node = selection[0]!;
				if (!("nodeEl" in node) || nodeType(node) === "group") return null;
				return relatives(canvas, node)[nav.id];
			};
			ctx.addMenuButton({
				id: `nav-${nav.id}`,
				icon: nav.icon,
				tooltip: () => ctx.t(nav.key),
				order: 90 + i,
				readonly: true,
				command: false,
				isVisible: (selection, canvas) => !!target(selection, canvas),
				onClick: ({ canvas, selection }) => {
					const to = target(selection, canvas);
					const from = selection[0];
					if (to && from && "nodeEl" in from) goTo(canvas, from, to);
				},
			});
		}

		const selectSubtree = (canvas: CanvasLike, node: CanvasNodeLike) => {
			const ids = [node.id, ...descendants(edgesOf(canvas), node.id)];
			const items = new Set<CanvasItemLike>(ids.map((id) => canvas.nodes.get(id)).filter((n): n is CanvasNodeLike => !!n));
			for (const e of canvas.edges.values()) if (items.has(e.from.node) && items.has(e.to.node)) items.add(e);
			canvas.selectAll(items);
		};

		const colorEdges = (canvas: CanvasLike, nodes: CanvasNodeLike[]) =>
			mutate(ctx, canvas, () => {
				for (const node of nodes) for (const e of canvas.getEdgesForNode(node)) if (e.from.node === node) e.setColor(node.color);
			});

		// Canvas-local keys, set in the Shortcuts window (sticky notes take the same keys on stickies first).
		const key = (shortcut: string, fn: (canvas: CanvasLike, node: CanvasNodeLike) => void) =>
			ctx.addCanvasKey({
				shortcut,
				handle: (canvas) => {
					const node = single(canvas);
					if (!node || canvas.readonly) return false;
					fn(canvas, node);
					return true;
				},
			});
		key("mindmap.child", (c, n) => addChild(c, n));
		key("mindmap.sibling", (c, n) => addSibling(c, n));
		for (const dir of Object.values(ARROW)) {
			key(`mindmap.go.${dir}`, (c, n) => navigate(c, n, dir));
			key(`mindmap.floating.${dir}`, (c, n) => addFloating(c, n, dir));
			key(`mindmap.childAt.${dir}`, (c, n) => addChild(c, n, dir));
			for (const shape of CHILD_SHAPES) key(`mindmap.shape.${shape}.${dir}`, (c, n) => addChild(c, n, dir, shape));
		}
		const shapeName = (shape: ShapeName) => ctx.t(`shape.${shape}` as I18nKey);

		const command = (id: string, name: string, icon: string, fn: (c: CanvasLike, n: CanvasNodeLike) => void, needsWrite = true) =>
			ctx.addCommand({
				id,
				name,
				icon,
				checkCallback: (checking) => {
					const canvas = ctx.activeCanvas();
					const node = canvas ? single(canvas) : null;
					if (!canvas || !node || (needsWrite && canvas.readonly)) return false;
					if (!checking) fn(canvas, node);
					return true;
				},
			});
		command("add-child", ctx.t("mindmap.addChild"), "git-branch-plus", (c, n) => addChild(c, n));
		command("add-sibling", ctx.t("mindmap.addSibling"), "list-plus", addSibling);
		for (const shape of CHILD_SHAPES) command(`add-child-${shape}`, ctx.t("mindmap.addChildShape", { shape: shapeName(shape) }), SHAPE_ICONS[shape], (c, n) => addChild(c, n, undefined, shape));
		command("add-floating", ctx.t("mindmap.addFloating"), "square-plus", (c, n) => addFloating(c, n, dirFor(c, "right")));
		command("select-subtree", ctx.t("mindmap.selectSubtree"), "network", selectSubtree, false);
		command("color-edges", ctx.t("mindmap.colorEdges"), "palette", (c, n) => colorEdges(c, [n]));
		command("edit", ctx.t("mindmap.edit"), "pencil", (c, n) => startEditing(c, n));
		ctx.addCommand({
			id: "stop-editing",
			name: ctx.t("mindmap.stopEditing"),
			icon: "check",
			checkCallback: (checking) => {
				const canvas = ctx.activeCanvas();
				const node = canvas ? [...canvas.nodes.values()].find((n) => n.isEditing) : undefined;
				if (!canvas || !node) return false;
				if (!checking) {
					node.blur();
					canvas.selectOnly(node);
					canvas.wrapperEl.focus();
				}
				return true;
			},
		});

		ctx.onNodeMenu((menu, node) => {
			const canvas = node.canvas;
			// Tab and Enter without a keyboard.
			if (!canvas.readonly && nodeType(node) !== "group") {
				menu.addItem((item) => item.setSection("action").setTitle(ctx.t("mindmap.addChild")).setIcon("git-branch-plus").onClick(() => addChild(canvas, node)));
				// The shaped children without a keyboard.
				menu.addItem((item) => {
					item.setSection("action").setTitle(ctx.t("mindmap.addChildShapes")).setIcon("shapes");
					const sub = submenuOf(item);
					for (const shape of CHILD_SHAPES) {
						const add = () => addChild(canvas, node, undefined, shape);
						if (sub) sub.addItem((i) => i.setTitle(shapeName(shape)).setIcon(SHAPE_ICONS[shape]).onClick(add));
					}
					if (!sub) item.onClick(() => addChild(canvas, node, undefined, CHILD_SHAPES[0]));
				});
				if (parentOf(edgesOf(canvas), node.id)) menu.addItem((item) => item.setSection("action").setTitle(ctx.t("mindmap.addSibling")).setIcon("list-plus").onClick(() => addSibling(canvas, node)));
			}
			if (childrenOf(edgesOf(canvas), node.id).length === 0) return;
			menu.addItem((item) => item.setSection("selection").setTitle(ctx.t("mindmap.selectSubtree")).setIcon("network").onClick(() => selectSubtree(canvas, node)));
			if (!canvas.readonly) menu.addItem((item) => item.setSection("canvas").setTitle(ctx.t("mindmap.colorEdges")).setIcon("palette").onClick(() => colorEdges(canvas, [node])));
		});
	},

	renderSettings(el, ctx: ModuleContext<MindmapSettings>) {
		new Setting(el)
			.setName(ctx.t("mindmap.keys.name"))
			.setDesc(ctx.t("mindmap.keys.desc"))
			.addButton((b) => b.setButtonText(ctx.t("shortcuts.open")).onClick(() => ctx.openShortcuts(ctx.t("shortcuts.cat.mindmap"))));
		new Setting(el)
			.setName(ctx.t("mindmap.direction.name"))
			.addDropdown((d) =>
				d
					.addOptions({ right: ctx.t("mindmap.direction.forward"), down: ctx.t("mindmap.direction.down") })
					.setValue(ctx.settings.direction)
					.onChange((v) => ctx.updateSettings({ direction: v as MindmapSettings["direction"] })),
			);
		new Setting(el)
			.setName(ctx.t("mindmap.mirror.name"))
			.setDesc(ctx.t("mindmap.mirror.desc"))
			.addToggle((t) => t.setValue(ctx.settings.mirrorRtl).onChange((v) => ctx.updateSettings({ mirrorRtl: v })));
		new Setting(el)
			.setName(ctx.t("mindmap.addDots.name"))
			.setDesc(ctx.t("mindmap.addDots.desc"))
			.addToggle((t) => t.setValue(ctx.settings.addDots).onChange((v) => ctx.updateSettings({ addDots: v })));
		new Setting(el)
			.setName(ctx.t("mindmap.navButtons.name"))
			.setDesc(ctx.t("mindmap.navButtons.desc"))
			.addToggle((t) => t.setValue(ctx.settings.navButtons).onChange((v) => ctx.updateSettings({ navButtons: v })));
		new Setting(el)
			.setName(ctx.t("mindmap.inheritStyle.name"))
			.setDesc(ctx.t("mindmap.inheritStyle.desc"))
			.addToggle((t) => t.setValue(ctx.settings.inheritStyle).onChange((v) => ctx.updateSettings({ inheritStyle: v })));
		new Setting(el)
			.setName(ctx.t("mindmap.layoutNew.name"))
			.setDesc(ctx.t("mindmap.layoutNew.desc"))
			.addToggle((t) => t.setValue(ctx.settings.layoutNew).onChange((v) => ctx.updateSettings({ layoutNew: v })));
	},
});

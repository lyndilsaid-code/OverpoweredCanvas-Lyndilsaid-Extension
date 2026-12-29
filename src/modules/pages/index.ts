import { ItemView, Notice, Setting, TFile, setIcon, setTooltip, type App, type Menu, type WorkspaceLeaf } from "obsidian";
import { defineModule, type ModuleContext } from "../../core/module";
import type { CanvasEdgeData, CanvasFileData, CanvasNodeData } from "../../data/json-canvas";
import { SCHEMA_KEY, type MapLayout, type PageInfo, type Stroke } from "../../data/schema";
import { CARRIER_TEXT, carrierFrame, refit, strokeBounds, type Frame } from "../drawing/carriers";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { mapRootOf, relayoutMap } from "../auto-layout/arrange";
import { centerOn, mutate, nodeType, randomId, renderedZ, selectedNodes } from "../shared";
import { isPrivatePage, pageSources, pagesHost, type PagesSource } from "./api";
import { renderPagesBar } from "./bar";
import { boundsOf, branchOf, cardLink, freeRegion, indexMarkdown, pageChildren, pointLinksAt, titleOf, withLink, withoutLink, withoutPage, type PlanNode } from "./logic";
import { logError, logTrace } from "../../core/log";
import { debugMode, debugNotice } from "../../core/debug";
import { joinTopLane, LANE_RANK } from "../../ui/top-lane";
import { escapeMarkdown, plainTitle, renderTitle, titleMarkdown } from "../../ui/card-title";

export const PAGES_VIEW = "opc-pages";

interface PagesSettings {
	/** Show one page at a time (off: every page shows in its own region of the board). */
	onePage: boolean;
	/** Text of the links between a card and its page ("" = the word for "Link" in the UI language). */
	linkLabel: string;
}

type Ctx = ModuleContext<PagesSettings>;
type BBoxLike = { minX: number; minY: number; maxX: number; maxY: number };
type HitTestingCanvas = CanvasLike & { hitTestNode(pos: { x: number; y: number }, margin?: number): CanvasNodeLike | null; nodeIndex: { search(bbox: BBoxLike): CanvasNodeLike[] } };

const HIDDEN = "opc-page-hidden";
const SIGN = "opc-link-sign";
/** A link sign's card: as wide as its name, one line high. */
const signSize = (title: string) => ({ width: Math.round(Math.min(420, Math.max(120, 56 + title.length * 9))), height: 44 });
/** Extra height for the link line added under a card's text (a blank line and the link). */
const LINK_ROOM = 48;

/** Per open view: the page it shows and where each page was last looked at. */
interface ViewState {
	page: string;
	viewports: Map<string, { x: number; y: number; zoom: number }>;
	/** The view knew its file when the state was read: a view that is opening doesn't yet. */
	restored: boolean;
}

interface Placing {
	anchor: string;
	cleanup: () => void;
}

/**
 * Pages: a big map in parts, still one canvas. "Move branch to a new page" takes everything
 * below a card to a page of its own; the card stays in the map and links to the page's root
 * (a copy of it), which links back. One page shows at a time in each view; the index lists them
 * as a tree, and the bar at the top of the board shows where you are.
 */
export const pagesModule = defineModule<PagesSettings>({
	id: "pages",
	name: "pages.name",
	description: "pages.desc",
	group: "mindmap",
	defaultEnabled: true,
	defaultSettings: { onePage: true, linkLabel: "" },
	sanitizeSettings: (raw, defaults) => {
		const r = (raw ?? {}) as Partial<PagesSettings>;
		return {
			onePage: typeof r.onePage === "boolean" ? r.onePage : defaults.onePage,
			linkLabel: typeof r.linkLabel === "string" ? r.linkLabel.replace(/[[\]|\n]/g, "").slice(0, 40) : defaults.linkLabel,
		};
	},

	enable(ctx) {
		const views = new WeakMap<CanvasLike, ViewState>();
		/** Last page shown per file, so reopening a canvas returns there. */
		const lastPage = new Map<string, string>();
		/** Files to frame on the remembered page when they open (coming from another view). */
		const framing = new Set<string>();
		const placing = new Map<CanvasLike, Placing>();
		/** Nodes this module adds itself: their page is set already. */
		const ours = new Set<string>();
		/**
		 * New cards until their page is written. The core and the tools select a card as soon as they
		 * create it: until then it counts as on the page shown, or that selection would switch pages.
		 */
		const arriving = new Set<CanvasNodeLike>();
		let replaying = 0;

		const label = () => ctx.settings.linkLabel || ctx.t("pages.link");
		const pagesOf = (canvas: CanvasLike): PageInfo[] => ctx.data.root(canvas).get().pages ?? [];
		const pageOf = (node: CanvasNodeLike): string => ctx.data.node(node).get().page ?? "";
		const hasPages = (canvas: CanvasLike) => pagesOf(canvas).length > 0;
		const hiding = (canvas: CanvasLike) => ctx.settings.onePage && hasPages(canvas);
		const isHidden = (node: CanvasNodeLike) => node.nodeEl.hasClass(HIDDEN);
		const offPage = (node: CanvasNodeLike) => isPrivatePage(pageOf(node)) || (hiding(node.canvas) && !arriving.has(node) && pageOf(node) !== current(node.canvas));

		const stateOf = (canvas: CanvasLike): ViewState => {
			let s = views.get(canvas);
			if (!s) {
				s = { page: "", viewports: new Map(), restored: false };
				views.set(canvas, s);
			}
			const path = canvas.view.file?.path;
			if (!s.restored && path) {
				s.restored = true;
				s.page = lastPage.get(path) ?? "";
			}
			return s;
		};
		const current = (canvas: CanvasLike): string => {
			const s = stateOf(canvas);
			if (s.page && !pagesOf(canvas).some((p) => p.id === s.page)) s.page = "";
			return s.page;
		};

		// ---------- showing one page ----------

		const refreshViews = (canvas?: CanvasLike) => {
			for (const leaf of ctx.app.workspace.getLeavesOfType(PAGES_VIEW)) {
				const view = leaf.view;
				if (view instanceof PagesView) view.refresh(canvas);
			}
		};
		/**
		 * Links to a new page made by the first versions were a card with the name and a "Link" line:
		 * they become signs like the new ones (the link keeps its target, the name becomes its text).
		 */
		const upgradeSigns = (canvas: CanvasLike) => {
			if (canvas.readonly) return;
			let changed = false;
			for (const p of pagesOf(canvas)) {
				for (const [id, to] of [[p.anchor, p.root], [p.root, p.anchor]] as const) {
					const n = canvas.nodes.get(id);
					if (!n || nodeType(n) !== "text" || ctx.data.node(n).get().linkSign || n.width !== 260 || n.height !== 60 + LINK_ROOM) continue;
					const m = /^([^\n]+)\n\n(\[\[[^\]|#]*#)([^\]|]+)\|[^\]]*\]\]$/.exec(n.text ?? "");
					if (!m || m[3] !== to) continue;
					const title = m[1]!.replace(/[\[\]|]+/g, " ").trim();
					if (!title) continue;
					const { width, height } = signSize(title);
					n.setData({ ...n.getData(), text: `${m[2]}${to}|${title}]]`, width, height, y: Math.round(n.y + (n.height - height) / 2) });
					ctx.data.node(n).set({ linkSign: true });
					changed = true;
				}
			}
			if (changed) canvas.requestSave();
		};

		const decorate = (canvas: CanvasLike) => {
			upgradeSigns(canvas);
			for (const n of canvas.nodes.values()) {
				n.nodeEl.toggleClass(HIDDEN, offPage(n));
				n.nodeEl.toggleClass(SIGN, !!ctx.data.node(n).get().linkSign);
			}
			for (const e of canvas.edges.values()) {
				const hidden = isHidden(e.from.node) || isHidden(e.to.node);
				e.lineGroupEl.toggleClass(HIDDEN, hidden);
				e.lineEndGroupEl.toggleClass(HIDDEN, hidden);
				e.labelElement?.wrapperEl.toggleClass(HIDDEN, hidden);
			}
			canvas.wrapperEl.toggleClass("opc-has-pages", hasPages(canvas));
			renderBar(canvas);
			refreshViews();
			refreshIndexCards(canvas);
		};

		/** Selected cards on pages not shown are let go. */
		const prune = (canvas: CanvasLike) => {
			const drop = [...canvas.selection].filter((item): item is CanvasNodeLike => canvas.nodes.get(item.id) === item && isHidden(item));
			if (drop.length) canvas.updateSelection(() => drop.forEach((n) => canvas.selection.delete(n)));
		};

		const pageBox = (canvas: CanvasLike, page: string) =>
			boundsOf([...canvas.nodes.values()].filter((n) => pageOf(n) === page && !n.id.includes("~")).map((n) => ({ x: n.x, y: n.y, width: n.width, height: n.height })));

		/** Shows `page` in this view: back where it was last looked at, else the whole page. */
		const show = (canvas: CanvasLike, page: string, opts: { focus?: CanvasNodeLike; keepView?: boolean } = {}) => {
			const s = stateOf(canvas);
			const from = current(canvas);
			if (page && !pagesOf(canvas).some((p) => p.id === page)) page = "";
			if (from !== page) s.viewports.set(from, { x: canvas.tx, y: canvas.ty, zoom: canvas.tZoom });
			s.page = page;
			const path = canvas.view.file?.path;
			if (path) lastPage.set(path, page);
			decorate(canvas);
			prune(canvas);
			if (opts.focus) {
				canvas.tx = opts.focus.x + opts.focus.width / 2;
				canvas.ty = opts.focus.y + opts.focus.height / 2;
				canvas.zoomCenter = null;
				canvas.markViewportChanged();
			} else if (!opts.keepView && from !== page) {
				const saved = s.viewports.get(page);
				const box = pageBox(canvas, page);
				if (saved) {
					canvas.tx = saved.x;
					canvas.ty = saved.y;
					canvas.tZoom = saved.zoom;
					canvas.zoomCenter = null;
					canvas.markViewportChanged();
				} else if (box) canvas.zoomToBbox(box);
			}
			canvas.markViewportChanged();
			if (from !== page) ctx.events.emit("page-shown", canvas, page);
			if (debugMode()) {
				const all = ["", ...pagesOf(canvas).map((p) => p.id)];
				debugNotice("debug.nav.shown", { page: plainTitle(pageTitle(canvas, page)), at: `${all.indexOf(page) + 1} / ${all.length}`, place: path ?? "" });
			}
		};

		/** A page's title as one line of Markdown (its first card's first line). */
		const pageTitle = (canvas: CanvasLike, page: string): string => {
			if (!page) return escapeMarkdown(canvas.view.file?.basename ?? ctx.t("pages.main"));
			const info = pagesOf(canvas).find((p) => p.id === page);
			const root = info ? canvas.nodes.get(info.root) : undefined;
			const text = root ? (nodeType(root) === "text" ? titleMarkdown(root.text ?? "") : escapeMarkdown(nodeLabel(root))) : "";
			return text || escapeMarkdown(ctx.t("pages.untitled"));
		};

		// ---------- the bar at the top of the board ----------

		const bars = new WeakMap<CanvasLike, HTMLElement>();
		const renderBar = (canvas: CanvasLike) => {
			let bar = bars.get(canvas);
			if (!hasPages(canvas)) {
				bar?.remove();
				bars.delete(canvas);
				return;
			}
			if (!bar || !bar.isConnected) {
				// A plugin reload leaves the old bar behind.
				canvas.wrapperEl.querySelectorAll(".opc-pages-bar").forEach((el) => el.remove());
				bar = canvas.wrapperEl.createDiv({ cls: "opc-pages-bar" });
				joinTopLane(canvas.wrapperEl, bar, LANE_RANK.pages);
				// The bar is not part of the board: no panning or selecting through it.
				bar.addEventListener("pointerdown", (evt) => evt.stopPropagation());
				bars.set(canvas, bar);
			}
			renderPagesBar(ctx.app, bar, sourceOf(canvas), ctx.t, () => void openIndex(), ctx.settings.onePage);
		};

		/** The pages of a canvas on the board, for the bar and the index. */
		const sourceOf = (canvas: CanvasLike): PagesSource => ({
			key: canvas,
			path: canvas.view.file?.path,
			alive: () => canvas.wrapperEl.isConnected,
			pages: () => pagesOf(canvas),
			current: () => current(canvas),
			title: (page) => pageTitle(canvas, page),
			count: (page) => [...canvas.nodes.values()].filter((n) => pageOf(n) === page).length,
			show: (page) => show(canvas, page),
			...(canvas.readonly ? {} : { merge: (page: string) => void mergePage(canvas, page) }),
		});

		// ---------- moving a branch ----------

		const planNodes = (canvas: CanvasLike): PlanNode[] =>
			[...canvas.nodes.values()]
				.filter((n) => !n.id.includes("~"))
				.map((n) => {
					const extra = ctx.data.node(n).get();
					return { id: n.id, x: n.x, y: n.y, width: n.width, height: n.height, group: nodeType(n) === "group", page: extra.page ?? "", ...(extra.anchor ? { stuckTo: extra.anchor } : {}) };
				});
		const planEdges = (canvas: CanvasLike) => [...canvas.edges.values()].map((e) => ({ from: e.from.node.id, to: e.to.node.id }));

		const branchNodes = (canvas: CanvasLike, anchor: CanvasNodeLike) =>
			branchOf(planNodes(canvas), planEdges(canvas), anchor.id)
				.map((id) => canvas.nodes.get(id))
				.filter((n): n is CanvasNodeLike => !!n);

		const linktextOf = (canvas: CanvasLike) => {
			const file = canvas.view.file;
			return file ? ctx.app.metadataCache.fileToLinktext(file, "", false) : "";
		};

		/**
		 * Moves the branch below `anchor` to a new page (`to` = "page") or to a point of the same page
		 * (the new root's center lands there). A copy of the anchor becomes the branch's root; the two
		 * link to each other. One undo step.
		 */
		const moveBranch = async (canvas: CanvasLike, anchor: CanvasNodeLike, to: "page" | { x: number; y: number }) => {
			if (canvas.readonly) return;
			const moving = branchNodes(canvas, anchor);
			if (moving.length === 0) {
				new Notice(ctx.t("pages.noBranch"));
				return;
			}
			const pageId = to === "page" ? randomId(8) : null;
			const parentPage = pageOf(anchor);
			const delta =
				to === "page"
					? (() => {
							const region = freeRegion(planNodes(canvas));
							const box = boundsOf([anchor, ...moving])!;
							return { x: region.x - box.minX, y: region.y - box.minY };
						})()
					: { x: Math.round(to.x - (anchor.x + anchor.width / 2)), y: Math.round(to.y - (anchor.y + anchor.height / 2)) };
			const rootId = randomId();
			const linktext = linktextOf(canvas);
			const isText = nodeType(anchor) === "text";
			const anchorData = anchor.getData();
			const anchorText = String((anchorData as { text?: string }).text ?? "");
			const extra = { ...ctx.data.node(anchor).get() };
			delete extra.page;
			// The page's root is a copy: copies never join the anchor's smart group.
			delete extra.smartGroup;
			if (pageId) extra.page = pageId;
			else if (parentPage) extra.page = parentPage;
			// Text cards grow by the link's line so it shows.
			const grow = isText ? LINK_ROOM : 0;
			const rootData = {
				...anchorData,
				id: rootId,
				x: anchor.x + delta.x,
				y: anchor.y + delta.y,
				height: anchor.height + grow,
				...(isText ? { text: withLink(anchorText, cardLink(linktext, anchor.id, label())) } : {}),
				"x-opc": { v: 1, ...extra },
			} as CanvasNodeData;
			const children = canvas.getEdgesForNode(anchor).filter((e) => e.from.node === anchor && moving.includes(e.to.node));
			const layouts = ctx.data.root(canvas).get().mapLayouts ?? {};
			const mapRoot = mapRootOf(planEdges(canvas), anchor.id);
			const layout = layouts[mapRoot];
			let root: CanvasNodeLike | undefined;
			ours.add(rootId);
			const ok = mutate(ctx, canvas, () => {
				canvas.importData({ nodes: [rootData], edges: [] }, false);
				root = canvas.nodes.get(rootId);
				if (!root) throw new Error("the page's root card was not created");
				// The branch hangs from the new root now.
				const rewired: CanvasEdgeData[] = children.map((e) => ({ ...e.getData(), fromNode: rootId }));
				for (const e of children) canvas.removeEdge(e);
				canvas.importData({ nodes: [], edges: rewired }, false);
				for (const n of moving) {
					n.moveTo({ x: n.x + delta.x, y: n.y + delta.y });
					if (pageId) ctx.data.node(n).set({ page: pageId });
				}
				if (isText) anchor.setData({ ...anchor.getData(), height: anchor.height + grow, text: withLink(anchorText, cardLink(linktext, rootId, label())) });
				const root0 = ctx.data.root(canvas);
				if (pageId) root0.set({ pages: [...pagesOf(canvas), { id: pageId, anchor: anchor.id, root: rootId, ...(parentPage ? { parent: parentPage } : {}) }] });
				if (layout) root0.set({ mapLayouts: { ...layouts, [rootId]: layout } });
				// The branch's sibling order goes with it to the new root.
				const { [anchor.id]: kept, ...order } = root0.get().childOrder ?? {};
				if (kept) root0.set({ childOrder: { ...order, [rootId]: kept } });
			});
			ours.delete(rootId);
			if (!ok || !root) return;
			// The map closes the gap the branch left (when it has a recorded layout).
			if (layout) await relayoutMap(ctx, canvas, anchor).catch((e) => logError("[overpowered-canvas] pages: layout", e));
			ctx.events.emit("branch-moved", canvas, anchor, root, pageId);
			if (pageId && ctx.settings.onePage) {
				show(canvas, pageId, { keepView: true });
				const box = pageBox(canvas, pageId);
				if (box) canvas.zoomToBbox(box);
			} else if (!pageId) decorate(canvas);
			else {
				decorate(canvas);
				centerOn(canvas, root);
			}
			canvas.selectOnly(root);
			new Notice(ctx.t(pageId ? "pages.moved" : "pages.placed", { name: nodeLabel(anchor) || ctx.t("pages.untitled") }));
		};

		/** Puts a page back into its parent page, where the branch was. One undo step. */
		const mergePage = async (canvas: CanvasLike, pageId: string) => {
			if (canvas.readonly) return;
			const info = pagesOf(canvas).find((p) => p.id === pageId);
			if (!info) return;
			const anchor = canvas.nodes.get(info.anchor);
			const root = canvas.nodes.get(info.root);
			const members = [...canvas.nodes.values()].filter((n) => pageOf(n) === pageId);
			const delta = anchor && root ? { x: anchor.x - root.x, y: anchor.y - root.y } : { x: 0, y: 0 };
			const layouts = ctx.data.root(canvas).get().mapLayouts ?? {};
			const ok = mutate(ctx, canvas, () => {
				if (anchor && root) {
					// The branch hangs from the anchor again; the copy goes.
					const edges = canvas.getEdgesForNode(root);
					const rewired: CanvasEdgeData[] = edges
						.filter((e) => e.from.node !== anchor && e.to.node !== anchor)
						.map((e) => {
							const d = e.getData();
							return { ...d, ...(d.fromNode === root.id ? { fromNode: anchor.id } : {}), ...(d.toNode === root.id ? { toNode: anchor.id } : {}) };
						});
					for (const e of edges) canvas.removeEdge(e);
					canvas.removeNode(root);
					canvas.importData({ nodes: [], edges: rewired }, false);
					if (nodeType(anchor) === "text") {
						const text = withoutLink(anchor.text ?? "", root.id);
						const shrink = text !== anchor.text ? LINK_ROOM : 0;
						anchor.setData({ ...anchor.getData(), height: Math.max(40, anchor.height - shrink), text });
					}
				}
				for (const n of members) {
					if (n === root) continue;
					if (anchor && root) n.moveTo({ x: n.x + delta.x, y: n.y + delta.y });
					ctx.data.node(n).set({ page: info.parent });
				}
				const nextLayouts = { ...layouts };
				if (root) delete nextLayouts[root.id];
				// Back under the anchor, in the order the page had.
				const { [root?.id ?? ""]: back, ...order } = ctx.data.root(canvas).get().childOrder ?? {};
				if (anchor && back) ctx.data.root(canvas).set({ childOrder: { ...order, [anchor.id]: back } });
				ctx.data.root(canvas).set({ pages: withoutPage(pagesOf(canvas), pageId), mapLayouts: Object.keys(nextLayouts).length ? nextLayouts : undefined });
				if (pagesOf(canvas).length === 0) ctx.data.root(canvas).set({ pages: undefined });
			});
			if (!ok) return;
			show(canvas, info.parent ?? "", { keepView: true });
			if (anchor) {
				await relayoutMap(ctx, canvas, anchor).catch((e) => logError("[overpowered-canvas] pages: layout", e));
				canvas.selectOnly(anchor);
				centerOn(canvas, anchor);
			}
			ctx.events.emit("page-merged", canvas, pageId);
		};

		/**
		 * A new empty page linked from a point of the page shown (the Infinite paper's "link to a new
		 * page"): a card there leads to the new page, whose first card (same title) leads back. One undo
		 * step. Returns the new page and its first card.
		 */
		const newLinkedPage = (canvas: CanvasLike, at: { x: number; y: number }, title: string, scale = 1): { page: string; root: CanvasNodeLike } | null => {
			if (canvas.readonly) return null;
			const pageId = randomId(8);
			const parentPage = current(canvas);
			const anchorId = randomId();
			const rootId = randomId();
			const linktext = linktextOf(canvas);
			const region = freeRegion(planNodes(canvas));
			// A sign: only the link, named after the page (the round icon and the name, in the paper and on the board).
			const k = Number.isFinite(scale) && scale > 0 ? Math.min(8, Math.max(1e-6, scale)) : 1;
			const plain = signSize(title);
			const width = k === 1 ? plain.width : plain.width * k;
			const height = k === 1 ? plain.height : plain.height * k;
			// Whole board units at the board's size; a sign made deep in the paper's zoom keeps its exact place.
			const place = (v: number) => (k >= 1 ? Math.round(v) : v);
			const card = (id: string, x: number, y: number, to: string, page: string): CanvasNodeData =>
				({ id, type: "text", x: place(x), y: place(y), width, height, text: cardLink(linktext, to, title.replace(/[\[\]|\n]+/g, " ").trim() || label()), "x-opc": { v: 1, linkSign: true, ...(page ? { page } : {}) } }) as CanvasNodeData;
			// The icon (as wide as 0.64 of the sign's height, at its left) centered on `at`.
			const anchorData = card(anchorId, at.x - height * 0.32, at.y - height / 2, rootId, parentPage);
			const rootData = card(rootId, region.x, region.y, anchorId, pageId);
			let root: CanvasNodeLike | undefined;
			ours.add(anchorId);
			ours.add(rootId);
			const ok = mutate(ctx, canvas, () => {
				canvas.importData({ nodes: [anchorData, rootData], edges: [] }, false);
				root = canvas.nodes.get(rootId);
				if (!root || !canvas.nodes.get(anchorId)) throw new Error("the page's cards were not created");
				ctx.data.root(canvas).set({ pages: [...pagesOf(canvas), { id: pageId, anchor: anchorId, root: rootId, ...(parentPage ? { parent: parentPage } : {}) }] });
			});
			ours.delete(anchorId);
			ours.delete(rootId);
			if (!ok || !root) return null;
			decorate(canvas);
			return { page: pageId, root };
		};

		/** A link sign's target card (the card its link points to), or null. */
		const signTarget = (canvas: CanvasLike, node: CanvasNodeLike): string | null => {
			if (!ctx.data.node(node).get().linkSign) return null;
			const m = /\[\[[^\]|#]*#([^\]|]+)/.exec(node.text ?? "");
			return m && canvas.nodes.has(m[1]!) ? m[1]! : null;
		};

		/**
		 * Moves strokes (lassoed: carrier id → stroke ids) to another page, keeping their shapes and
		 * sizes: a new page (`{ title }`, linked from `at` as by newLinkedPage) or an existing one
		 * (its id; "" the main page), where they go below what is there. Where they were, a link
		 * sign to them stays. One undo step for the move (a new page is a step of its own before it).
		 */
		const moveInk = (canvas: CanvasLike, selection: ReadonlyMap<string, ReadonlySet<string>>, target: string | { title: string }, at: { x: number; y: number }): { page: string; carriers: string[] } | null => {
			if (canvas.readonly || !selection.size) return null;
			// What moves, and where it is now.
			const parts: { node: CanvasNodeLike; frame: Frame; moved: Stroke[]; kept: Stroke[] }[] = [];
			let minX = Infinity;
			let minY = Infinity;
			for (const [id, ids] of selection) {
				const node = canvas.nodes.get(id);
				const extra = node ? ctx.data.node(node).get() : null;
				if (!node || extra?.kind !== "ink") continue;
				const frame = carrierFrame(node, extra);
				const all = extra.strokes ?? [];
				const moved = all.filter((st) => ids.has(st.id));
				if (!moved.length) continue;
				for (const st of moved) {
					const b = strokeBounds(st, frame);
					minX = Math.min(minX, b.minX);
					minY = Math.min(minY, b.minY);
				}
				parts.push({ node, frame, moved, kept: all.filter((st) => !ids.has(st.id)) });
			}
			if (!parts.length) return null;
			const from = current(canvas);
			let page: string;
			let dest: { x: number; y: number };
			let made: { page: string; root: CanvasNodeLike } | null = null;
			if (typeof target === "string") {
				if (target === from || (target && !pagesOf(canvas).some((p) => p.id === target))) return null;
				page = target;
				const box = pageBox(canvas, page);
				dest = box ? { x: box.minX, y: box.maxY + 60 } : { x: minX, y: minY };
			} else {
				made = newLinkedPage(canvas, at, target.title);
				if (!made) return null;
				page = made.page;
				dest = { x: made.root.x, y: made.root.y + made.root.height + 40 };
			}
			// Whole board units: the ink's exact place inside its card (inkOffset) stays as it is.
			const dx = Math.round(dest.x - minX);
			const dy = Math.round(dest.y - minY);
			const carriers: string[] = [];
			const nodes: CanvasNodeData[] = [];
			for (const part of parts) {
				const frame = { x: part.frame.x + dx, y: part.frame.y + dy, s: part.frame.s };
				const fit = refit(part.moved, frame);
				if (!fit) continue;
				const id = randomId();
				carriers.push(id);
				nodes.push({ id, type: "text", text: CARRIER_TEXT, ...fit.box, [SCHEMA_KEY]: { v: 1, kind: "ink", strokes: fit.strokes, ...(fit.extra.inkScale ? { inkScale: fit.extra.inkScale, inkOffset: fit.extra.inkOffset } : {}), ...(page ? { page } : {}) } } as CanvasNodeData);
			}
			for (const id of carriers) ours.add(id);
			const signId = randomId();
			const ok = mutate(ctx, canvas, () => {
				for (const part of parts) {
					const rest = refit(part.kept, part.frame);
					if (!rest) {
						canvas.removeNode(part.node);
						continue;
					}
					part.node.setData({ ...part.node.getData(), ...rest.box });
					ctx.data.node(part.node).set({ strokes: rest.strokes, inkScale: rest.extra.inkScale, inkOffset: rest.extra.inkOffset, inkFrame: undefined, inkAt: undefined });
				}
				canvas.importData({ nodes, edges: [] }, false);
				// An existing page: a sign where the strokes were, leading to them.
				if (!made && carriers[0]) {
					const title = plainTitle(pageTitle(canvas, page)) || ctx.t("pages.untitled");
					const { width, height } = signSize(title);
					ours.add(signId);
					canvas.importData({ nodes: [{ id: signId, type: "text", x: Math.round(at.x - 14), y: Math.round(at.y - height / 2), width, height, text: cardLink(linktextOf(canvas), carriers[0], title.replace(/[\[\]|\n]+/g, " ").trim()), [SCHEMA_KEY]: { v: 1, linkSign: true, ...(from ? { page: from } : {}) } } as CanvasNodeData], edges: [] }, false);
				}
			});
			for (const id of carriers) ours.delete(id);
			ours.delete(signId);
			if (!ok) return null;
			decorate(canvas);
			return { page, carriers };
		};

		/** The card at the other end of a page link (shown, on its page), or null when `id` is no page link. */
		const follow = (canvas: CanvasLike, id: string): CanvasNodeLike | null => {
			const node = canvas.nodes.get(id);
			if (!node) return null;
			const l = pageLinkOf(canvas, node);
			const target = l.leadsTo ? l.leadsTo.root : l.rootOf ? l.rootOf.anchor : signTarget(canvas, node);
			if (!target || !canvas.nodes.get(target)) return null;
			goTo(canvas, target);
			return canvas.nodes.get(target) ?? null;
		};

		// ---------- page index cards ----------

		const indexCardsOf = (canvas: CanvasLike) => ctx.data.root(canvas).get().pageIndexCards ?? [];
		const indexText = (canvas: CanvasLike) => {
			const linktext = linktextOf(canvas);
			return indexMarkdown(ctx.t("pages.index"), pagesOf(canvas), (page) => plainTitle(pageTitle(canvas, page)), (root, title) => cardLink(linktext, root, title || ctx.t("pages.untitled")));
		};
		const indexTimers = new WeakMap<CanvasLike, number>();
		/** Index cards follow the pages (made, merged, renamed) a moment later; not a step of their own. */
		const refreshIndexCards = (canvas: CanvasLike) => {
			if (canvas.readonly || indexCardsOf(canvas).length === 0) return;
			window.clearTimeout(indexTimers.get(canvas));
			indexTimers.set(
				canvas,
				window.setTimeout(() => {
					if (replaying > 0 || !canvas.wrapperEl.isConnected) return;
					const ids = indexCardsOf(canvas);
					const alive = ids.filter((id) => canvas.nodes.get(id));
					const text = indexText(canvas);
					let changed = false;
					for (const id of alive) {
						const n = canvas.nodes.get(id)!;
						if (nodeType(n) !== "text" || n.text === text) continue;
						n.setData({ ...n.getData(), text });
						changed = true;
					}
					if (alive.length !== ids.length) {
						try {
							ctx.data.root(canvas).set({ pageIndexCards: alive.length ? alive : undefined }, { history: false });
						} catch (e) {
							logError("[overpowered-canvas] pages: index cards", e);
						}
					}
					if (changed) canvas.requestSave();
				}, 250),
			);
		};
		/** A card listing every page and subpage as links, centered on `at` (one undo step). */
		const insertIndexCard = (canvas: CanvasLike, at: { x: number; y: number }): CanvasNodeLike | null => {
			if (canvas.readonly) return null;
			const id = randomId();
			const text = indexText(canvas);
			const lines = text.split("\n").length;
			const width = 320;
			const height = Math.min(1200, 40 + lines * 28);
			let card: CanvasNodeLike | undefined;
			const ok = mutate(ctx, canvas, () => {
				canvas.importData({ nodes: [{ id, type: "text", text, x: Math.round(at.x - width / 2), y: Math.round(at.y - height / 2), width, height } as CanvasNodeData], edges: [] }, false);
				card = canvas.nodes.get(id);
				if (!card) throw new Error("the index card was not created");
				ctx.data.root(canvas).set({ pageIndexCards: [...indexCardsOf(canvas), id] });
			});
			return ok ? (card ?? null) : null;
		};

		// ---------- a copy with pages (templates) ----------

		const insertWithPages = (canvas: CanvasLike, data: CanvasFileData, center: { x: number; y: number }): CanvasNodeLike[] | null => {
			if (canvas.readonly) return null;
			const extra = (data[SCHEMA_KEY] ?? {}) as { pages?: PageInfo[]; mapLayouts?: Record<string, string> };
			const incoming = extra.pages ?? [];
			const known = new Set(incoming.map((p) => p.id));
			const pageOfData = (n: CanvasNodeData) => {
				const page = (n[SCHEMA_KEY] as { page?: string } | undefined)?.page ?? "";
				return known.has(page) ? page : "";
			};
			const nodes = data.nodes ?? [];
			const here = current(canvas);
			// The main page: centered where asked, on the page shown.
			const parts = new Map<string, CanvasNodeData[]>();
			for (const n of nodes) (parts.get(pageOfData(n)) ?? parts.set(pageOfData(n), []).get(pageOfData(n))!).push(n);
			const placed: CanvasNodeData[] = [];
			const occupied = planNodes(canvas).map((n) => ({ x: n.x, y: n.y, width: n.width, height: n.height }));
			for (const [page, list] of parts) {
				const box = boundsOf(list)!;
				const target = page ? freeRegion([...occupied, ...placed]) : { x: Math.round(center.x - (box.maxX - box.minX) / 2), y: Math.round(center.y - (box.maxY - box.minY) / 2) };
				const dx = target.x - box.minX;
				const dy = target.y - box.minY;
				for (const n of list) {
					const x = { ...((n[SCHEMA_KEY] as Record<string, unknown> | undefined) ?? { v: 1 }) };
					if (page) x.page = page;
					else if (here) x.page = here;
					else delete x.page;
					placed.push({ ...n, x: n.x + dx, y: n.y + dy, [SCHEMA_KEY]: x });
				}
			}
			const pages: PageInfo[] = incoming.map((p) => {
				const parent = p.parent && known.has(p.parent) ? p.parent : here;
				return { id: p.id, anchor: p.anchor, root: p.root, ...(parent ? { parent } : {}) };
			});
			for (const n of placed) ours.add(n.id);
			let added: Set<CanvasNodeLike> | undefined;
			const ok = mutate(ctx, canvas, () => {
				added = canvas.importData({ nodes: placed, edges: data.edges ?? [] }, false);
				const root = ctx.data.root(canvas);
				root.set({ pages: [...pagesOf(canvas), ...pages] });
				if (extra.mapLayouts && Object.keys(extra.mapLayouts).length) root.set({ mapLayouts: { ...(root.get().mapLayouts ?? {}), ...(extra.mapLayouts as Record<string, MapLayout>) } });
			});
			for (const n of placed) ours.delete(n.id);
			if (!ok) return null;
			decorate(canvas);
			return [...(added ?? [])];
		};

		// ---------- copies of a canvas: links point at the copy ----------

		/** Links between the cards of this canvas that still name the file it was copied from. */
		const relink = (canvas: CanvasLike) => {
			const file = canvas.view.file;
			if (!file || canvas.readonly) return;
			const linktext = linktextOf(canvas);
			const nodes = [...canvas.nodes.values()].map((n) => ({ id: n.id, type: nodeType(n), ...(nodeType(n) === "text" ? { text: n.text ?? "" } : {}), node: n }));
			const fixed = pointLinksAt(nodes, linktext, (path) => elsewhere(path, file));
			if (!fixed) return;
			for (const n of fixed) if (n.text !== undefined && n.text !== n.node.text) n.node.setData({ ...n.node.getData(), text: n.text });
			canvas.requestSave();
		};
		/** A link path that names a canvas other than `file`. */
		const elsewhere = (path: string, file: TFile) => {
			const dest = ctx.app.metadataCache.getFirstLinkpathDest(path, file.path);
			return !!dest && dest !== file && dest.extension === "canvas";
		};
		/** A canvas file just made (a copy, a template): fixed in the file, before it is opened. */
		const relinkFile = async (file: TFile) => {
			const text = await ctx.app.vault.read(file);
			let data: CanvasFileData;
			try {
				data = JSON.parse(text) as CanvasFileData;
			} catch {
				return;
			}
			const linktext = ctx.app.metadataCache.fileToLinktext(file, "", false);
			const fixed = pointLinksAt(data.nodes ?? [], linktext, (path) => elsewhere(path, file));
			if (!fixed) return;
			await ctx.app.vault.process(file, (current) => (current === text ? JSON.stringify({ ...data, nodes: fixed }, null, "	") : current));
		};
		ctx.app.workspace.onLayoutReady(() =>
			ctx.registerEvent(
				ctx.app.vault.on("create", (file) => {
					if (file instanceof TFile && file.extension === "canvas") void relinkFile(file).catch((e) => logError("[overpowered-canvas] pages: relink a copy", e));
				}),
			),
		);

		// ---------- placing a branch by hand ----------

		const stopPlacing = (canvas: CanvasLike) => {
			placing.get(canvas)?.cleanup();
			placing.delete(canvas);
		};
		const startPlacing = (canvas: CanvasLike, anchor: CanvasNodeLike) => {
			if (branchNodes(canvas, anchor).length === 0) {
				new Notice(ctx.t("pages.noBranch"));
				return;
			}
			stopPlacing(canvas);
			const banner = canvas.wrapperEl.createDiv({ cls: "opc-pages-placing" });
			banner.addEventListener("pointerdown", (evt) => evt.stopPropagation());
			banner.createSpan({ text: ctx.t("pages.placing.hint", { name: nodeLabel(anchor) || ctx.t("pages.untitled") }) });
			const put = banner.createEl("button", { cls: "mod-cta", text: ctx.t("pages.placing.put") });
			const cancel = banner.createEl("button", { text: ctx.t("pages.placing.cancel") });
			const id = anchor.id;
			put.addEventListener("click", () => void placeHere(canvas));
			cancel.addEventListener("click", () => stopPlacing(canvas));
			const onKey = (evt: KeyboardEvent) => {
				if (ctx.isShortcut("pages.cancelPlacing", evt) && ctx.activeCanvas() === canvas) stopPlacing(canvas);
			};
			const win = canvas.wrapperEl.win;
			win.addEventListener("keydown", onKey, true);
			placing.set(canvas, {
				anchor: id,
				cleanup: () => {
					banner.remove();
					win.removeEventListener("keydown", onKey, true);
				},
			});
		};
		const placeHere = async (canvas: CanvasLike) => {
			const p = placing.get(canvas);
			const anchor = p ? canvas.nodes.get(p.anchor) : undefined;
			stopPlacing(canvas);
			if (anchor) await moveBranch(canvas, anchor, { x: canvas.x, y: canvas.y });
		};

		// ---------- the core sees only the page shown ----------

		const patchedCanvas = new WeakSet<object>();
		ctx.onCanvas((canvas) => {
			const proto = Object.getPrototypeOf(canvas) as CanvasLike;
			if (patchedCanvas.has(proto)) return;
			patchedCanvas.add(proto);
			const guard =
				<A extends unknown[], R>(next: (...args: A) => R) =>
				function (this: CanvasLike, ...args: A): R {
					replaying++;
					try {
						return next.apply(this, args);
					} finally {
						replaying--;
					}
				};
			// Undo and redo too: they may load the whole canvas again without applyHistory (16 Dec 16:43).
			ctx.patch("canvas.setData/applyHistory/undo/redo (pages)", proto, { setData: guard, applyHistory: guard, undo: guard, redo: guard });
			const visible = (nodes: CanvasNodeLike[]) => nodes.filter((n) => !isHidden(n));
			ctx.patch("canvas hit testing (pages)", proto as HitTestingCanvas, {
				getIntersectingNodes: (next) =>
					function (this: HitTestingCanvas, bbox: BBoxLike) {
						return visible(next.call(this, bbox));
					},
				getContainingNodes: (next) =>
					function (this: HitTestingCanvas, bbox: BBoxLike) {
						return visible(next.call(this, bbox));
					},
				hitTestNode: (next) =>
					function (this: HitTestingCanvas, pos: { x: number; y: number }, margin = 0) {
						const hit = next.call(this, pos, margin);
						if (!hit || !isHidden(hit)) return hit;
						const hits = visible(this.nodeIndex.search({ minX: pos.x - margin, minY: pos.y - margin, maxX: pos.x + margin, maxY: pos.y + margin }));
						hits.sort((a, b) => renderedZ(b) - renderedZ(a));
						return hits[0] ?? null;
					},
				zoomToFit: (next) =>
					function (this: HitTestingCanvas) {
						if (!hiding(this)) return next.call(this);
						const box = pageBox(this, current(this));
						if (box) this.zoomToBbox(box);
					},
			});
		});

		ctx.decorateNodes({
			apply: (node) => {
				node.nodeEl.toggleClass(HIDDEN, offPage(node));
				node.nodeEl.toggleClass(SIGN, !!ctx.data.node(node).get().linkSign);
			},
			clear: (node) => node.nodeEl.removeClasses([HIDDEN, SIGN]),
		});
		ctx.onCanvas((canvas) => {
			decorate(canvas);
			// Opened from a link to a card on another page: that page (set by the link's reveal).
			return () => {
				stopPlacing(canvas);
				bars.get(canvas)?.remove();
				canvas.wrapperEl.removeClass("opc-has-pages");
				for (const e of canvas.edges.values()) {
					e.lineGroupEl.removeClass(HIDDEN);
					e.lineEndGroupEl.removeClass(HIDDEN);
					e.labelElement?.wrapperEl.removeClass(HIDDEN);
				}
			};
		});
		ctx.on("root-extra-change", decorate);
		ctx.on("data-load", (canvas) => {
			// A copy made while the plugin was off still links to the canvas it was copied from.
			relink(canvas);
			decorate(canvas);
			const path = canvas.view.file?.path;
			if (!path || !framing.delete(path)) return;
			const box = pageBox(canvas, current(canvas));
			if (box) canvas.zoomToBbox(box);
		});
		ctx.on("history-apply", (canvas) => decorate(canvas));
		ctx.on("node-extra-change", (node) => decorate(node.canvas));
		ctx.on("edge-added", (edge) => {
			const hidden = isHidden(edge.from.node) || isHidden(edge.to.node);
			edge.lineGroupEl.toggleClass(HIDDEN, hidden);
			edge.lineEndGroupEl.toggleClass(HIDDEN, hidden);
		});
		ctx.on("node-removed", (node) => refreshViews(node.canvas));
		// A page's title is its first card's first line: the index cards follow a rename.
		ctx.on("node-set-data", (node) => {
			if (indexCardsOf(node.canvas).length && pagesOf(node.canvas).some((p) => p.root === node.id)) refreshIndexCards(node.canvas);
		});
		ctx.onSettingsChange(() => {
			for (const c of ctx.canvases()) decorate(c);
		});

		// A selection made elsewhere (search, a link to a card, the walk) that lies wholly on another
		// page shows that page; otherwise cards of other pages are let go.
		ctx.on("selection-change", (canvas) => {
			const nodes = selectedNodes(canvas);
			const hidden = nodes.filter(isHidden);
			if (hidden.length === 0) return;
			// Handwriting of the grid pages is on no page that can be shown.
			if (nodes.some((n) => isPrivatePage(pageOf(n)))) return void prune(canvas);
			if (!hiding(canvas)) return;
			const pages = new Set(nodes.map(pageOf));
			if (hidden.length === nodes.length && pages.size === 1) show(canvas, [...pages][0]!, { keepView: true });
			else prune(canvas);
		});

		/**
		 * Cards this view has had: one that comes back with the same id (an undo, a reload, a tool that
		 * makes it again) keeps its own page. Only really new cards go to the page shown (16 Dec 16:43:
		 * cards and drawings of other pages ended up on the page shown).
		 */
		const known = new WeakMap<CanvasLike, Set<string>>();
		const knownOf = (canvas: CanvasLike, arriving?: string) => {
			let k = known.get(canvas);
			if (!k) {
				k = new Set([...canvas.nodes.keys()].filter((id) => id !== arriving));
				known.set(canvas, k);
			}
			return k;
		};
		ctx.on("data-load", (canvas) => {
			const k = knownOf(canvas);
			for (const id of canvas.nodes.keys()) k.add(id);
		});
		ctx.onCanvas((canvas) => void knownOf(canvas));

		// New cards go to the page shown (pasted ones too, whatever page they were copied from).
		ctx.on("node-added", (node) => {
			const canvas = node.canvas;
			const k = knownOf(canvas, node.id);
			const seen = k.has(node.id);
			k.add(node.id);
			if (replaying > 0 || ours.has(node.id) || isPrivatePage(pageOf(node))) return;
			if (seen && (pageOf(node) === "" || pagesOf(canvas).some((p) => p.id === pageOf(node)))) {
				logTrace("pages: card back with its own page", node.id, pageOf(node) || "main");
				return;
			}
			arriving.add(node);
			node.nodeEl.removeClass(HIDDEN);
			queueMicrotask(() => {
				arriving.delete(node);
				if (canvas.nodes.get(node.id) !== node || ours.has(node.id)) return;
				const page = hasPages(canvas) ? current(canvas) : "";
				if (pageOf(node) === page) return;
				try {
					ctx.data.node(node).set({ page: page || undefined }, { history: false });
				} catch (error) {
					logError("[overpowered-canvas] pages: could not put a new card on the page shown", error);
				}
			});
		});

		pagesHost.api = {
			pageOf,
			current: (canvas) => current(canvas),
			reveal: (canvas, node) => {
				if (hiding(canvas) && pageOf(node) !== current(canvas)) show(canvas, pageOf(node), { keepView: true });
			},
			links: (canvas) => pagesOf(canvas).map((p) => ({ anchor: p.anchor, root: p.root })),
			remember: (path, page) => {
				lastPage.set(path, page);
				framing.add(path);
			},
			openIndex: () => openIndex(),
			refreshIndex: () => refreshViews(),
			show: (canvas, page) => show(canvas, page),
			keepingPages: (fn) => {
				replaying++;
				try {
					return fn();
				} finally {
					replaying--;
				}
			},
			insertWithPages: (canvas, data, center) => insertWithPages(canvas, data, center),
			newLinkedPage: (canvas, at, title, scale) => newLinkedPage(canvas, at, title, scale),
			insertIndexCard: (canvas, at) => insertIndexCard(canvas, at),
			follow: (canvas, id) => follow(canvas, id),
			isLink: (canvas, id) => {
				if (pagesOf(canvas).some((p) => p.anchor === id || p.root === id)) return true;
				const node = canvas.nodes.get(id);
				return !!node && !!signTarget(canvas, node);
			},
			moveInk: (canvas, selection, target, at) => moveInk(canvas, selection, target, at),
			title: (canvas, page) => (page ? plainTitle(pageTitle(canvas, page)) : ""),
			pages: (canvas) => pagesOf(canvas),
		};
		ctx.register(() => (pagesHost.api = null));

		// ---------- the index ----------

		ctx.registerView(PAGES_VIEW, (leaf) => new PagesView(leaf, ctx, sourceOf));
		const openIndex = async () => {
			const existing = ctx.app.workspace.getLeavesOfType(PAGES_VIEW)[0];
			if (existing) await ctx.app.workspace.revealLeaf(existing);
			else {
				const leaf = ctx.app.workspace.getLeftLeaf(false);
				if (!leaf) return;
				await leaf.setViewState({ type: PAGES_VIEW, active: true });
				await ctx.app.workspace.revealLeaf(leaf);
			}
			if (debugMode()) {
				// Checked a moment later: on a tablet the side drawer can close right after opening.
				window.setTimeout(() => {
					const index = ctx.app.workspace.getLeavesOfType(PAGES_VIEW)[0];
					const shown = !!index && (index.getRoot() !== ctx.app.workspace.leftSplit || !ctx.app.workspace.leftSplit.collapsed);
					debugNotice(shown ? "debug.nav.indexOpen" : "debug.nav.indexClosed");
				}, 800);
			}
		};

		// ---------- commands and menus ----------

		const pageLinkOf = (canvas: CanvasLike, node: CanvasNodeLike) => {
			const pages = pagesOf(canvas);
			return { leadsTo: pages.find((p) => p.anchor === node.id), rootOf: pages.find((p) => p.root === node.id) };
		};
		const goTo = (canvas: CanvasLike, id: string) => {
			const node = canvas.nodes.get(id);
			if (!node) return;
			show(canvas, pageOf(node), { focus: node });
			canvas.selectOnly(node);
		};
		const oneCard = (canvas: CanvasLike | null) => {
			const nodes = canvas ? selectedNodes(canvas) : [];
			return canvas && nodes.length === 1 ? nodes[0]! : null;
		};
		const command = (id: string, name: string, icon: string, can: (canvas: CanvasLike) => boolean, run: (canvas: CanvasLike) => void) =>
			ctx.addCommand({
				id,
				name,
				icon,
				checkCallback: (checking) => {
					const canvas = ctx.activeCanvas();
					if (!canvas || !can(canvas)) return false;
					if (!checking) run(canvas);
					return true;
				},
			});
		command("move-branch", ctx.t("pages.moveBranch"), "file-plus-2", (c) => !c.readonly && !!oneCard(c), (c) => void moveBranch(c, oneCard(c)!, "page"));
		command("place-branch", ctx.t("pages.placeBranch"), "move", (c) => !c.readonly && !!oneCard(c), (c) => startPlacing(c, oneCard(c)!));
		command("put-branch-here", ctx.t("pages.placing.put"), "map-pin", (c) => placing.has(c), (c) => void placeHere(c));
		ctx.addCommand({ id: "open-index", name: ctx.t("pages.index.open"), icon: "list-tree", callback: () => void openIndex() });
		command("insert-index-card", ctx.t("pages.indexCard"), "list-tree", (c) => !c.readonly, (c) => {
			const card = insertIndexCard(c, { x: c.x, y: c.y });
			if (card) c.selectOnly(card);
		});
		command("main-page", ctx.t("pages.goMain"), "home", (c) => hasPages(c) && current(c) !== "", (c) => show(c, ""));
		command("parent-page", ctx.t("pages.goUp"), "arrow-up-left", (c) => hasPages(c) && current(c) !== "", (c) => {
			const info = pagesOf(c).find((p) => p.id === current(c));
			if (info) goTo(c, info.anchor);
		});
		/** The page a selected card opens, else the page shown ("" = the main page: nothing to merge). */
		const pageToMerge = (c: CanvasLike): string => {
			const n = oneCard(c);
			return (n && pageLinkOf(c, n).leadsTo?.id) || current(c);
		};
		command("merge-page", ctx.t("pages.merge"), "combine", (c) => !c.readonly && hasPages(c) && !!pageToMerge(c), (c) => void mergePage(c, pageToMerge(c)));
		// Every page back into the map, the deepest first (a page inside a page goes back into it first).
		const mergeAll = async (c: CanvasLike) => {
			for (let i = 0; i < 500; i++) {
				const pages = pagesOf(c);
				const leaf = pages.find((p) => !pages.some((q) => q.parent === p.id));
				if (!leaf) break;
				await mergePage(c, leaf.id);
				if (pagesOf(c).some((p) => p.id === leaf.id)) break;
			}
			show(c, "", { keepView: false });
		};
		command("merge-all-pages", ctx.t("pages.mergeAll"), "combine", (c) => !c.readonly && hasPages(c), (c) => void mergeAll(c));
		command("follow-link", ctx.t("pages.follow"), "arrow-right-left", (c) => {
			const n = oneCard(c);
			if (!n) return false;
			const l = pageLinkOf(c, n);
			return !!(l.leadsTo || l.rootOf);
		}, (c) => {
			const l = pageLinkOf(c, oneCard(c)!);
			if (l.leadsTo) goTo(c, l.leadsTo.root);
			else if (l.rootOf) goTo(c, l.rootOf.anchor);
		});

		const addItems = (menu: Menu, canvas: CanvasLike, node: CanvasNodeLike) => {
			const l = pageLinkOf(canvas, node);
			if (l.leadsTo) {
				const target = l.leadsTo.root;
				const page = l.leadsTo.id;
				menu.addItem((i) => i.setSection("opc-pages").setTitle(ctx.t("pages.openPage")).setIcon("arrow-right-from-line").onClick(() => goTo(canvas, target)));
				if (!canvas.readonly) menu.addItem((i) => i.setSection("opc-pages").setTitle(ctx.t("pages.merge")).setIcon("combine").onClick(() => void mergePage(canvas, page)));
			}
			if (l.rootOf) {
				const info = l.rootOf;
				menu.addItem((i) => i.setSection("opc-pages").setTitle(ctx.t("pages.back")).setIcon("arrow-left-from-line").onClick(() => goTo(canvas, info.anchor)));
				if (!canvas.readonly) menu.addItem((i) => i.setSection("opc-pages").setTitle(ctx.t("pages.merge")).setIcon("combine").onClick(() => void mergePage(canvas, info.id)));
			}
			if (canvas.readonly || canvas.selection.size > 1 || nodeType(node) === "group" && !canvas.getEdgesForNode(node).length) return;
			const hasBranch = canvas.getEdgesForNode(node).some((e) => e.from.node === node && e.to.node !== node);
			if (!hasBranch) return;
			menu.addItem((i) => i.setSection("opc-pages").setTitle(ctx.t("pages.moveBranch")).setIcon("file-plus-2").onClick(() => void moveBranch(canvas, node, "page")));
			menu.addItem((i) => i.setSection("opc-pages").setTitle(ctx.t("pages.placeBranch")).setIcon("move").onClick(() => startPlacing(canvas, node)));
		};
		ctx.onNodeMenu((menu, node) => addItems(menu, node.canvas, node));

		ctx.register(() => {
			for (const c of [...placing.keys()]) stopPlacing(c);
		});
	},

	renderSettings(el, ctx) {
		new Setting(el)
			.setName(ctx.t("pages.onePage.name"))
			.setDesc(ctx.t("pages.onePage.desc"))
			.addToggle((t) => t.setValue(ctx.settings.onePage).onChange((v) => ctx.updateSettings({ onePage: v })));
		new Setting(el)
			.setName(ctx.t("pages.linkLabel.name"))
			.setDesc(ctx.t("pages.linkLabel.desc"))
			.addText((t) => t.setPlaceholder(ctx.t("pages.link")).setValue(ctx.settings.linkLabel).onChange((v) => ctx.updateSettings({ linkLabel: v })));
	},
});

/** A card's title for lists: the first line of its text, a file's name, a group's label. */
function nodeLabel(node: CanvasNodeLike): string {
	const type = nodeType(node);
	if (type === "group") return node.label ?? "";
	if (type === "file") return (node.filePath ?? "").split("/").pop()?.replace(/\.md$/, "") ?? "";
	if (type === "link") return String((node.getData() as { url?: string }).url ?? "");
	return titleOf(node.text ?? "");
}

/** The pages of the canvas in front (on the board or as text), as a tree; a click shows that page. */
/** Where the index remembers the folded pages (per vault): file path → ids of the pages folded there. */
const FOLDED_KEY = "overpowered-canvas:pages-folded";
/** Files remembered at most (the oldest are forgotten). */
const FOLDED_FILES = 200;

function readFolded(app: App): Record<string, string[]> {
	try {
		const raw: unknown = app.loadLocalStorage(FOLDED_KEY);
		return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, string[]>) : {};
	} catch {
		return {};
	}
}

function writeFolded(app: App, all: Record<string, string[]>): void {
	try {
		const entries = Object.entries(all).filter(([, ids]) => Array.isArray(ids) && ids.length);
		app.saveLocalStorage(FOLDED_KEY, Object.fromEntries(entries.slice(-FOLDED_FILES)));
	} catch {
		// Storage blocked or full: the folds last for this session only.
	}
}

class PagesView extends ItemView {
	private source: PagesSource | null = null;
	private timer = 0;
	/** Pages whose pages are folded away, per file (and without a file, for this session). */
	private readonly folded = new Map<string, Set<string>>();
	/** The page shown at the last drawing: a page newly shown inside a folded one unfolds it. */
	private lastCurrent: string | null = null;

	constructor(
		leaf: WorkspaceLeaf,
		private readonly ctx: Ctx,
		private readonly sourceOf: (canvas: CanvasLike) => PagesSource,
	) {
		super(leaf);
	}

	getViewType(): string {
		return PAGES_VIEW;
	}

	getDisplayText(): string {
		return this.ctx.t("pages.index");
	}

	override getIcon(): string {
		return "list-tree";
	}

	protected override async onOpen(): Promise<void> {
		this.contentEl.addClass("opc-pages-view");
		this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.track()));
		this.track(true);
	}

	/** Follows the most recently active canvas. */
	track(force = false): void {
		const prev = this.source?.key;
		const leaf = this.app.workspace.getMostRecentLeaf();
		const view = leaf?.view as { getViewType(): string; canvas?: CanvasLike; pagesSource?(): PagesSource | null } | undefined;
		let own = view?.pagesSource?.() ?? null;
		for (const provider of pageSources) own ??= provider(view);
		if (own) this.source = own;
		else if (view?.getViewType() === "canvas" && view.canvas) this.source = this.sourceOf(view.canvas);
		else if (this.source && !this.source.alive()) this.source = null;
		if (force || this.source?.key !== prev) this.render();
	}

	refresh(canvas?: CanvasLike): void {
		if ((canvas && canvas !== this.source?.key) || this.timer) return;
		this.timer = window.setTimeout(() => {
			this.timer = 0;
			this.track(true);
		}, 80);
	}

	private foldsOf(source: PagesSource): Set<string> {
		const key = source.path ?? "";
		let set = this.folded.get(key);
		if (!set) {
			set = new Set(source.path ? (readFolded(this.app)[source.path] ?? []) : []);
			this.folded.set(key, set);
		}
		return set;
	}

	private saveFolds(source: PagesSource): void {
		if (!source.path) return;
		const all = readFolded(this.app);
		delete all[source.path];
		all[source.path] = [...(this.folded.get(source.path) ?? [])];
		writeFolded(this.app, all);
	}

	render(): void {
		const root = this.contentEl;
		root.empty();
		const source = this.source;
		root.createDiv({ cls: "opc-pages-heading", text: this.ctx.t("pages.index") });
		if (!source) {
			root.createDiv({ cls: "pane-empty", text: this.ctx.t("pages.index.noCanvas") });
			return;
		}
		const pages = source.pages();
		const children = pageChildren(pages);
		const current = source.current();
		const folded = this.foldsOf(source);
		// A page just shown inside a folded one: the pages above it open, so it can be seen.
		if (current !== this.lastCurrent) {
			const parents = new Map(pages.map((p) => [p.id, p.parent ?? ""]));
			let changed = false;
			for (let up = parents.get(current); up !== undefined; up = up ? parents.get(up) : undefined) {
				if (folded.delete(up)) changed = true;
				if (!up) break;
			}
			if (changed) this.saveFolds(source);
			this.lastCurrent = current;
		}
		const list = root.createDiv({ cls: "opc-pages-tree", attr: { role: "tree" } });
		const row = (id: string, depth: number) => {
			const kids = children.get(id) ?? [];
			const closed = kids.length > 0 && folded.has(id);
			const item = list.createDiv({ cls: "opc-pages-item", attr: { role: "treeitem", tabindex: "0" } });
			item.setCssProps({ "--opc-pages-depth": String(depth) });
			item.toggleClass("is-current", id === current);
			item.toggleClass("has-pages", kids.length > 0);
			item.toggleClass("is-folded", closed);
			if (kids.length) item.setAttr("aria-expanded", String(!closed));
			// The page's icon folds and unfolds its pages; its name shows it.
			const marker = item.createSpan({ cls: "opc-pages-icon" });
			if (kids.length) setIcon(marker.createSpan({ cls: "opc-pages-fold" }), "right-triangle");
			setIcon(marker.createSpan({ cls: "opc-pages-glyph" }), id ? "file-text" : "home");
			const fold = (to: boolean) => {
				if (!kids.length || to === folded.has(id)) return;
				if (to) folded.add(id);
				else folded.delete(id);
				this.saveFolds(source);
				this.render();
			};
			if (kids.length) {
				const label = this.ctx.t(closed ? "pages.index.unfold" : "pages.index.fold");
				marker.setAttrs({ role: "button", "aria-label": label });
				setTooltip(marker, label);
				marker.addEventListener("click", (evt) => {
					evt.stopPropagation();
					fold(!folded.has(id));
				});
			}
			renderTitle(this.ctx.app, item.createSpan({ cls: "opc-pages-title" }), source.title(id), source.path ?? "");
			item.createSpan({ cls: "opc-pages-count", text: String(source.count(id)) });
			if (id && source.merge) {
				const merge = item.createEl("button", { cls: "clickable-icon opc-pages-merge", attr: { "aria-label": this.ctx.t("pages.merge") } });
				setIcon(merge, "combine");
				setTooltip(merge, this.ctx.t("pages.merge"));
				merge.addEventListener("click", (evt) => {
					evt.stopPropagation();
					source.merge?.(id);
				});
			}
			const open = () => {
				source.show(id);
				this.render();
			};
			item.addEventListener("click", open);
			item.addEventListener("keydown", (evt) => {
				if (evt.key === "Enter") open();
				else if (evt.key === "ArrowLeft" || evt.key === "ArrowRight") {
					// Toward the end of the line opens, toward its start folds (as file trees do).
					const rtl = getComputedStyle(item).direction === "rtl";
					fold((evt.key === "ArrowLeft") !== rtl);
				}
			});
			if (!closed) for (const child of kids) row(child.id, depth + 1);
		};
		row("", 0);
		if (pages.length === 0) root.createDiv({ cls: "opc-pages-empty", text: this.ctx.t("pages.index.empty") });
	}
}

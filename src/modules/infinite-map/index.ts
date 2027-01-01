/**
 * Infinite mind map (Lyndilsaid Extension): a view of a canvas's mind map with a zoom that has no
 * limit, where every branch has its own size relative to the level above. It is a mode of the same
 * canvas, like the grid and the columns: everything it changes is written to the board.
 */
import { Menu, Setting, setIcon, setTooltip } from "obsidian";
import { canvasModes, textIn } from "../../core/canvas-modes";
import { inPanel } from "../../core/panel-leaf";
import { defineModule, type ModuleContext } from "../../core/module";
import { cardSpots } from "../../core/arrow-ends";
import { logError } from "../../core/log";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { INFINITE_MAP_DEFAULTS, MAP_EDGES, parseSteps, sanitizeInfiniteMap, type InfiniteMapSettings } from "./settings";
import { infiniteMapHost } from "./api";
import { autoResizeHost } from "../auto-resize/api";
import { relayoutMap } from "../auto-layout/arrange";
import { viewTargets } from "../note-blocks/api";
import { InfiniteMap, type MapView } from "./view";
import type { Camera } from "./camera";
import { MAP_SHAPES, MENU_SHAPES, shapeBase, type MapShape } from "./layout";
import { clampSplits, defaultSplits, isPaneLayout, moveSplit, paneCount, paneDividers, paneRects, showPanesMenu, type PaneLayout } from "../presentation/panes";


type Ctx = ModuleContext<InfiniteMapSettings>;

export const infiniteMapModule = defineModule<InfiniteMapSettings>({
	id: "infinite-map",
	name: "infiniteMap.name",
	description: "infiniteMap.desc",
	group: "extension",
	defaultEnabled: true,
	defaultSettings: INFINITE_MAP_DEFAULTS,
	dependsOn: ["presentation"],
	sanitizeSettings: (raw, defaults) => sanitizeInfiniteMap(raw, defaults),

	enable(ctx: Ctx) {
		/** The map open on a canvas, in one pane or several (same tab, each with its own view). */
		interface MapSet {
			maps: InfiniteMap[];
			layout: PaneLayout;
			splits: number[];
			active: number;
			lines: HTMLElement[];
			/** The map, the indented table or one card at a time. */
			view: MapView;
		}
		const sets = new Map<CanvasLike, MapSet>();
		const allMaps = () => [...sets.values()].flatMap((s) => s.maps);
		const activeOf = (canvas: CanvasLike) => {
			const set = sets.get(canvas);
			return set ? (set.maps[set.active] ?? set.maps[0] ?? null) : null;
		};

		/** The layout of the panes of a note is kept on this device, with each pane's view. */
		const paneKey = (canvas: CanvasLike) => `opc-imap-panes|${ctx.app.vault.getName()}|${canvas.view?.file?.path ?? ""}`;
		const storePanes = (canvas: CanvasLike) => {
			if (inPanel(canvas)) return;
			const set = sets.get(canvas);
			// One card at a time starts from the card in hand: there is no view to remember.
			if (!set || set.view === "cards") return;
			try {
				if (set.layout === "1") window.localStorage.removeItem(paneKey(canvas));
				else window.localStorage.setItem(paneKey(canvas), JSON.stringify({ layout: set.layout, splits: set.splits, cams: set.maps.map((m) => m.camera()) }));
			} catch {
				// Storage can be off (private mode): the panes just aren't remembered.
			}
		};
		const loadPanes = (canvas: CanvasLike): { layout: PaneLayout; splits: number[]; cams: Camera[] } | null => {
			if (inPanel(canvas)) return null;
			try {
				const raw = JSON.parse(window.localStorage.getItem(paneKey(canvas)) ?? "null") as { layout?: unknown; splits?: unknown; cams?: unknown } | null;
				if (!raw || !isPaneLayout(raw.layout) || raw.layout === "1") return null;
				const splits = Array.isArray(raw.splits) ? raw.splits.filter((v): v is number => typeof v === "number") : [];
				const cams = Array.isArray(raw.cams) ? (raw.cams as Camera[]) : [];
				return { layout: raw.layout, splits: clampSplits(raw.layout, splits), cams };
			} catch {
				return null;
			}
		};

		const placePanes = (canvas: CanvasLike) => {
			const set = sets.get(canvas);
			if (!set) return;
			for (const line of set.lines) line.remove();
			set.lines = [];
			if (set.layout === "1") {
				set.maps[0]?.place(null);
				return;
			}
			const rects = paneRects(set.layout, set.splits);
			set.maps.forEach((m, i) => m.place(rects[i] ?? null, i === set.active));
			const pct = (v: number) => `${(v * 100).toFixed(3)}%`;
			set.lines = paneDividers(set.layout, set.splits).map((div, index) => {
				const line = canvas.wrapperEl.createDiv({ cls: `opc-toc-pane-line opc-imap-pane-line is-${div.axis}` });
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
						set.splits = moveSplit(set.layout, set.splits, div.split, at);
						const next = paneRects(set.layout, set.splits);
						set.maps.forEach((m, i) => m.place(next[i] ?? null, i === set.active));
						const d = paneDividers(set.layout, set.splits)[index];
						if (d) line.setCssStyles({ left: pct(d.x), top: pct(d.y), width: d.axis === "x" ? "" : pct(d.w), height: d.axis === "y" ? "" : pct(d.h) });
					};
					const up = () => {
						line.removeEventListener("pointermove", move);
						line.removeEventListener("pointerup", up);
						line.removeEventListener("pointercancel", up);
						line.removeClass("is-dragging");
						placePanes(canvas);
						storePanes(canvas);
					};
					line.addEventListener("pointermove", move);
					line.addEventListener("pointerup", up);
					line.addEventListener("pointercancel", up);
				});
				return line;
			});
		};

		const close = (canvas: CanvasLike, relayout = true) => {
			const set = sets.get(canvas);
			if (!set) return;
			storePanes(canvas);
			// Cards changed in the map (new, written, sized, moved) may overlap on the board: maps with a
			// recorded layout arrange themselves again, once the map is closed (5 Dec).
			const roots = relayout ? [...new Set(set.maps.flatMap((m) => m.editedRoots()))] : [];
			if (roots.length)
				window.setTimeout(() => {
					void (async () => {
						for (const id of roots) {
							const node = canvas.nodes.get(id);
							if (node) await relayoutMap(ctx, canvas, node);
						}
					})().catch((e) => logError("infinite-map: board layout after closing", e));
				}, 50);
			sets.delete(canvas);
			for (const line of set.lines) line.remove();
			for (const m of set.maps) m.destroy();
			canvas.wrapperEl.removeClass("opc-imap-open");
			canvasModes.changed(canvas);
		};

		const makeMap = (canvas: CanvasLike, at: string | null = null): InfiniteMap => {
			const view = sets.get(canvas)?.view ?? "map";
			const map = new InfiniteMap(ctx.app, ctx as unknown as ModuleContext<object>, canvas, {
				settings: () => ctx.settings,
				updateSettings: (patch) => void ctx.updateSettings(patch),
				close: () => close(canvas),
				table: view === "table",
				cards: view === "cards",
				// The bar's button is still handling its click: the map goes away after it.
				show: (next, on) => void window.setTimeout(() => show(canvas, next, on), 0),
				panesMenu: (_from, at) => panesMenu(canvas, at),
				paneAt: (x, y, from) => {
					const set = sets.get(canvas);
					if (!set || set.maps.length < 2) return null;
					for (const m of set.maps) {
						if (m === from) continue;
						const r = m.el.getBoundingClientRect();
						if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return m;
					}
					return null;
				},
			});
			// The pane touched last is the one keys and commands act on.
			map.el.addEventListener(
				"pointerdown",
				() => {
					const set = sets.get(canvas);
					if (!set) return;
					const i = set.maps.indexOf(map);
					if (i < 0 || i === set.active) return;
					set.active = i;
					set.maps.forEach((m, k) => m.el.toggleClass("is-active-pane", set.layout !== "1" && k === i));
				},
				true,
			);
			if (at || view === "cards") map.startAt(at);
			return map;
		};

		/** Shows the map in `layout`: panes are added (each starting at the view of the one in use) or removed. */
		const setLayout = (canvas: CanvasLike, layout: PaneLayout, cams: Camera[] = [], splits?: number[]) => {
			const set = sets.get(canvas);
			if (!set) return;
			const n = paneCount(layout);
			const from = set.maps[set.active] ?? set.maps[0];
			while (set.maps.length > n) set.maps.pop()?.destroy();
			while (set.maps.length < n) {
				const m = makeMap(canvas, set.view === "cards" ? (from?.cardInHand() ?? null) : null);
				const cam = cams[set.maps.length] ?? from?.camera();
				if (cam && set.view !== "cards") m.showCamera(cam);
				set.maps.push(m);
			}
			cams.forEach((c, i) => c && set.maps[i]?.showCamera(c));
			set.splits = clampSplits(layout, splits ?? (layout === set.layout ? set.splits : defaultSplits(layout)));
			set.layout = layout;
			set.active = Math.min(set.active, n - 1);
			placePanes(canvas);
			storePanes(canvas);
		};

		const panesMenu = (canvas: CanvasLike, at: { x: number; y: number }) => {
			const set = sets.get(canvas);
			if (set) showPanesMenu((k) => ctx.t(k), set.layout, at, (layout) => setLayout(canvas, layout, [], defaultSplits(layout)));
		};

		const open = (canvas: CanvasLike, view: MapView, at: string | null = null) => {
			if (sets.has(canvas)) return;
			try {
				canvas.wrapperEl.addClass("opc-imap-open");
				const set: MapSet = { maps: [], layout: "1", splits: [], active: 0, lines: [], view };
				sets.set(canvas, set);
				set.maps.push(makeMap(canvas, at));
				const kept = view === "cards" ? null : loadPanes(canvas);
				if (kept) setLayout(canvas, kept.layout, kept.cams, kept.splits);
				canvasModes.changed(canvas);
			} catch (e) {
				close(canvas);
				canvas.wrapperEl.removeClass("opc-imap-open");
				logError("infinite-map: open", e);
			}
		};

		// The map, the table or one card at a time, with the card in hand and the place looked at.
		ctx.register(
			canvasModes.register({
				id: "map",
				rank: 1,
				state: (canvas) => {
					const m = activeOf(canvas);
					return m ? { view: sets.get(canvas)!.view, card: m.cardInHand() ?? "", cam: m.camera() } : null;
				},
				open: (canvas, s) => {
					const view: MapView = s.view === "table" || s.view === "cards" ? s.view : "map";
					const card = textIn(s.card);
					open(canvas, view, view === "cards" && card && canvas.nodes.has(card) ? card : null);
					const set = sets.get(canvas);
					const cam = s.cam as Partial<Camera> | undefined;
					if (set && set.layout === "1" && view !== "cards" && textIn(cam?.anchor)) set.maps[0]?.showCamera(cam as Camera);
				},
			}),
		);

		/** Another view of the canvas instead of the one open now. */
		const show = (canvas: CanvasLike, view: MapView, at: string | null = null) => {
			close(canvas, false);
			open(canvas, view, at);
		};
		/** The view opens, takes the place of another one (on the same card), or closes. */
		const toggle = (canvas: CanvasLike, view: MapView) => {
			const now = sets.get(canvas);
			if (!now) {
				const only = canvas.selection.size === 1 ? [...canvas.selection][0] : null;
				open(canvas, view, view === "cards" && only && canvas.nodes.has(only.id) ? only.id : null);
			} else if (now.view === view) close(canvas);
			else show(canvas, view, activeOf(canvas)?.cardInHand() ?? null);
		};

		// Board changes: the map is laid out again (on the next frame, once for many changes).
		const changed = (canvas: CanvasLike | undefined, id?: string) => {
			if (canvas) for (const m of sets.get(canvas)?.maps ?? []) m.boardChanged(id);
		};
		// A stroke is its own card on the board, drawn on the cards it lies on: those are drawn again.
		const isInk = (n: CanvasNodeLike) => ctx.data.node(n).get().kind === "ink";
		const node = (n: CanvasNodeLike, own: boolean) => {
			const list = n.canvas ? (sets.get(n.canvas)?.maps ?? []) : [];
			if (!list.length) return;
			const ink = isInk(n);
			for (const map of list) {
				if (ink) map.inkChanged({ x: n.x, y: n.y, width: n.width, height: n.height });
				map.boardChanged(own ? n.id : undefined);
			}
		};
		ctx.on("node-set-data", (n) => {
			node(n, true);
			// Words marked here may wrap to one more line (a theme can pad highlights): the card
			// takes its new size at once, as on the board, or the last words would be cut off.
			if (n.canvas && sets.get(n.canvas)?.maps.some((m) => m.isMarking())) void autoResizeHost.api?.settle(n.canvas, [n]);
		});
		ctx.on("node-extra-change", (n) => node(n, true));
		ctx.on("node-added", (n) => node(n, false));
		ctx.on("node-removed", (n) => node(n, false));
		ctx.on("node-moved", (n) => node(n, false));
		ctx.on("edge-added", (e) => changed(e.canvas));
		ctx.on("edge-removed", (e) => changed(e.canvas));
		ctx.on("data-load", (c) => changed(c));
		ctx.on("history-apply", (c) => changed(c));
		ctx.on("root-extra-change", (c) => changed(c));
		ctx.onSettingsChange(() => allMaps().forEach((m) => m.refreshAll()));

		ctx.register(() => [...sets.keys()].forEach((c) => close(c, false)));
		// Blocks dragged from a note or the drawer can land on an open map.
		const target = (x: number, y: number) => {
			for (const m of allMaps()) {
				const spot = m.spotAt(x, y);
				if (spot) return spot;
			}
			return null;
		};
		viewTargets.add(target);
		ctx.register(() => viewTargets.delete(target));
		const spot = (canvas: CanvasLike, hit: Element, x: number, y: number) => allMaps().find((m) => m.shows(canvas) && m.el.contains(hit))?.cardSpot(hit, x, y);
		cardSpots.add(spot);
		ctx.register(() => cardSpots.delete(spot));
		infiniteMapHost.map = (canvas) => activeOf(canvas);
		infiniteMapHost.setLayout = (canvas, layout) => setLayout(canvas, layout, [], defaultSplits(layout));
		ctx.register(() => {
			infiniteMapHost.map = null;
			infiniteMapHost.setLayout = null;
		});

		const VIEWS = [
			["toggle", "map", "infinity", "infiniteMap.toggle"],
			["indent-table", "table", "table-properties", "infiniteMap.table.toggle"],
			["one-card", "cards", "waypoints", "infiniteMap.walk.toggle"],
		] as const;
		for (const [id, view, icon, name] of VIEWS)
			ctx.addCommand({
				id,
				name: ctx.t(name),
				icon,
				checkCallback: (checking) => {
					const canvas = ctx.activeCanvas();
					if (!canvas) return false;
					if (!checking) toggle(canvas, view);
					return true;
				},
			});

		// A button in the canvas's side bar (touch). Registered last: it runs at once for open canvases.
		ctx.onCanvas((canvas) => {
			const controls = canvas.wrapperEl.querySelector(".canvas-controls");
			const group = controls?.createDiv({ cls: "canvas-control-group mod-raised opc-imap-control" });
			const add = (icon: string, label: string, view: MapView) => {
				const item = group?.createDiv({ cls: "canvas-control-item", attr: { "aria-label": label, "data-tooltip-position": "left", ...(view === "table" ? { "data-opc-table": "" } : view === "cards" ? { "data-opc-cards": "" } : {}) } });
				if (!item) return;
				setIcon(item, icon);
				setTooltip(item, label, { placement: "left" });
				item.addEventListener("click", () => toggle(canvas, view));
			};
			for (const [, view, icon, name] of VIEWS) add(icon, ctx.t(name), view);
			return () => {
				group?.remove();
				close(canvas, false);
			};
		});
	},

	renderSettings(el, ctx) {
		const t = ctx.t;
		new Setting(el)
			.setName(t("infiniteMap.steps.name"))
			.setDesc(t("infiniteMap.steps.desc"))
			.addText((x) =>
				x.setValue(ctx.settings.steps.join(", ")).onChange((v) => {
					const steps = parseSteps(v);
					if (steps) void ctx.updateSettings({ steps });
				}),
			);
		new Setting(el)
			.setName(t("infiniteMap.levelStep.name"))
			.setDesc(t("infiniteMap.levelStep.desc"))
			.addSlider((x) => x.setLimits(5, 95, 5).setValue(ctx.settings.levelStep).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ levelStep: v })));
		new Setting(el)
			.setName(t("infiniteMap.shape.name"))
			.setDesc(t("infiniteMap.shape.desc"))
			.addDropdown((d) => {
				for (const k of MENU_SHAPES) d.addOption(k, t(`infiniteMap.shape.${k}` as never));
				d.setValue(ctx.settings.shape).onChange((v) => {
					const shape = MAP_SHAPES.includes(v as MapShape) ? (v as MapShape) : "right";
					void ctx.updateSettings({ shape, dir: shapeBase(shape) });
				});
			});
		new Setting(el)
			.setName(t("infiniteMap.split.button"))
			.addToggle((x) => x.setValue(ctx.settings.split).onChange((v) => void ctx.updateSettings({ split: v })));
		new Setting(el)
			.setName(t("infiniteMap.splitFrom.name"))
			.setDesc(t("infiniteMap.splitFrom.desc"))
			.addSlider((x) => x.setLimits(0, 20, 1).setValue(ctx.settings.splitFrom).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ splitFrom: v })));
		new Setting(el)
			.setName(t("infiniteMap.splitPer.name"))
			.setDesc(t("infiniteMap.splitPer.desc"))
			.addSlider((x) => x.setLimits(2, 10, 1).setValue(ctx.settings.splitPer).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ splitPer: v })));
		new Setting(el)
			.setName(t("infiniteMap.solo.name"))
			.setDesc(t("infiniteMap.solo.desc"))
			.addDropdown((d) => {
				d.addOption("alone", t("superMd.zoom.alone"));
				d.addOption("hide", t("superMd.zoom.hide"));
				d.setValue(ctx.settings.soloMode).onChange((v) => void ctx.updateSettings({ soloMode: v === "hide" ? "hide" : "alone" }));
			});
		new Setting(el)
			.setName(t("infiniteMap.views.stop"))
			.setDesc(t("infiniteMap.views.stopDesc"))
			.addToggle((x) => x.setValue(ctx.settings.viewLinks).onChange((v) => void ctx.updateSettings({ viewLinks: v })));
		new Setting(el)
			.setName(t("infiniteMap.adoptSize.name"))
			.setDesc(t("infiniteMap.adoptSize.desc"))
			.addToggle((x) => x.setValue(ctx.settings.adoptSize).onChange((v) => void ctx.updateSettings({ adoptSize: v })));
		new Setting(el)
			.setName(t("infiniteMap.edges.name"))
			.setDesc(t("infiniteMap.edges.desc"))
			.addDropdown((d) => {
				for (const e of MAP_EDGES) d.addOption(e, t(`infiniteMap.edges.${e}`));
				d.setValue(ctx.settings.edges).onChange((v) => void ctx.updateSettings({ edges: MAP_EDGES.find((e) => e === v) ?? "board" }));
			});
		new Setting(el)
			.setName(t("infiniteMap.penSize.name"))
			.setDesc(t("infiniteMap.penSize.desc"))
			.addDropdown((d) =>
				d
					.addOption("card", t("infiniteMap.penSize.card"))
					.addOption("screen", t("infiniteMap.penSize.screen"))
					.setValue(ctx.settings.penSize)
					.onChange((v) => void ctx.updateSettings({ penSize: v === "screen" ? "screen" : "card" })),
			);
		new Setting(el)
			.setName(t("infiniteMap.gridSizes"))
			.setDesc(t("infiniteMap.gridSizesDesc"))
			.addToggle((x) => x.setValue(ctx.settings.gridSizes).onChange((v) => void ctx.updateSettings({ gridSizes: v })));
		new Setting(el)
			.setName(t("infiniteMap.gridRatio.name"))
			.setDesc(t("infiniteMap.gridRatio.desc"))
			.addSlider((x) => x.setLimits(5, 100, 5).setValue(ctx.settings.gridRatio).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ gridRatio: v })));
		new Setting(el)
			.setName(t("infiniteMap.minCard.name"))
			.setDesc(t("infiniteMap.minCard.desc"))
			.addSlider((x) => x.setLimits(4, 120, 2).setValue(ctx.settings.minCard).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ minCard: v })));
	},
});

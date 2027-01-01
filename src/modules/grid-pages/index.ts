import { Setting } from "obsidian";
import { canvasModes, textIn } from "../../core/canvas-modes";
import { defineModule, type ModuleContext } from "../../core/module";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { isPrivatePage } from "../pages/api";
import { sideButton } from "../../ui/side-button";
import { GRID_PAGES_DEFAULTS as DEFAULTS, readGridPages, type GridPagesOptions } from "./look";
import { GridPagesView } from "./view";

/**
 * Grid pages (23 Dec spec, session 14): the map as grids placed by hand on sheets or one endless
 * page, joined by connectors or page links; see view.ts.
 */
export const gridPagesModule = defineModule<GridPagesOptions>({
	id: "grid-pages",
	name: "gridPages.name",
	description: "gridPages.desc",
	group: "interaction",
	defaultEnabled: true,
	defaultSettings: DEFAULTS,
	dependsOn: ["presentation"],
	sanitizeSettings: (raw) => readGridPages(raw),

	enable(ctx) {
		const open = new Map<CanvasLike, GridPagesView>();
		const show = (canvas: CanvasLike, start: string | null, whole = false) => {
			open.get(canvas)?.destroy();
			const view = new GridPagesView(ctx.app, ctx as unknown as ModuleContext<object>, canvas, () => ctx.settings, () => {
				open.delete(canvas);
				canvasModes.changed(canvas);
			}, start, (patch) => void ctx.updateSettings(patch), whole);
			open.set(canvas, view);
			canvasModes.changed(canvas);
			return view;
		};
		ctx.register(
			canvasModes.register({
				id: "grid-pages",
				rank: 1,
				state: (canvas) => open.get(canvas)?.place() ?? null,
				open: (canvas, s) => show(canvas, textIn(s.start), s.whole === true).showPlace(s),
			}),
		);
		const selected = (canvas: CanvasLike): CanvasNodeLike | null => {
			const sel = [...canvas.selection];
			const n = sel.length === 1 ? sel[0] : undefined;
			return n && canvas.nodes.get(n.id) === n ? (n as CanvasNodeLike) : null;
		};
		ctx.addCommand({
			id: "open",
			name: ctx.t("gridPages.command"),
			icon: "book-open-text",
			checkCallback: (checking) => {
				const canvas = ctx.activeCanvas();
				if (!canvas) return false;
				if (!checking) {
					if (open.has(canvas)) open.get(canvas)!.close();
					else show(canvas, selected(canvas)?.id ?? null);
				}
				return true;
			},
		});
		// The whole map as grids on one endless page: its own icon on the canvas.
		const showMap = (canvas: CanvasLike) => {
			const view = open.get(canvas);
			if (view) view.showWhole(true);
			else show(canvas, null, true);
		};
		ctx.addCommand({
			id: "map",
			name: ctx.t("gridPages.mapCommand"),
			icon: "network",
			checkCallback: (checking) => {
				const canvas = ctx.activeCanvas();
				if (!canvas) return false;
				if (!checking) showMap(canvas);
				return true;
			},
		});
		ctx.addCommand({
			id: "split",
			name: ctx.t("gridPages.splitCommand"),
			icon: "scissors",
			checkCallback: (checking) => {
				const canvas = ctx.activeCanvas();
				if (!canvas || canvas.readonly) return false;
				if (!checking) (open.get(canvas) ?? show(canvas, null, true)).split();
				return true;
			},
		});
		ctx.onNodeMenu((menu, node) => {
			menu.addItem((item) => item.setSection("canvas").setTitle(ctx.t("gridPages.menu")).setIcon("book-open-text").onClick(() => show(node.canvas, node.id)));
		});
		// The map changed under the open pages: drawn again a moment later (ink: only the ink).
		const soon = (canvas: CanvasLike) => open.get(canvas)?.changed();
		const card = (n: CanvasNodeLike, data = false) => {
			const view = open.get(n.canvas);
			if (!view) return;
			const extra = ctx.data.node(n).get();
			if (extra.kind === "ink") view.inkChanged(extra.anchor, isPrivatePage(extra.page));
			else view.changed(data ? n.id : undefined);
		};
		ctx.on("node-set-data", (n) => card(n, true));
		ctx.on("node-added", (n) => card(n));
		ctx.on("node-removed", (n) => card(n));
		ctx.on("node-extra-change", (n) => card(n, true));
		ctx.on("node-moved", (n) => {
			if (ctx.data.node(n).get().kind === "ink") card(n);
		});
		// Handwriting on the sheets is never on the board (with the Pages module off, too).
		ctx.decorateNodes({
			apply: (n, extra) => {
				if (isPrivatePage(extra.page)) n.nodeEl.addClass("opc-page-hidden");
			},
			clear: (n) => {
				if (isPrivatePage(ctx.data.node(n).get().page)) n.nodeEl.removeClass("opc-page-hidden");
			},
		});
		ctx.on("edge-added", (e) => soon(e.canvas));
		ctx.on("edge-removed", (e) => soon(e.canvas));
		ctx.on("history-apply", (c) => soon(c));
		ctx.onCanvas((canvas) => {
			const remove = sideButton(canvas, { cls: "opc-gp-control", into: "opc-toc-control", icon: "network", label: ctx.t("gridPages.mapCommand"), run: () => showMap(canvas) });
			return () => {
				remove();
				open.get(canvas)?.destroy();
				open.delete(canvas);
			};
		});
		ctx.register(() => {
			for (const v of open.values()) v.destroy();
			open.clear();
		});
	},

	renderSettings(el, ctx) {
		new Setting(el).setName(ctx.t("gridPages.border")).setDesc(ctx.t("gridPages.border.desc")).addSlider((s) => s.setLimits(1, 12, 1).setDynamicTooltip().setValue(ctx.settings.border).onChange((v) => void ctx.updateSettings({ border: v })));
	},
});

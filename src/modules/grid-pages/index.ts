import { Setting } from "obsidian";
import { canvasModes, textIn } from "../../core/canvas-modes";
import { defineModule, type ModuleContext } from "../../core/module";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { mergeWithDefaults } from "../../settings/settings";
import { isPrivatePage, SHEET_INK_PAGE } from "../pages/api";
import { GridPagesView, type GridPagesOptions } from "./view";

const DEFAULTS: GridPagesOptions = { border: 2 };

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
	sanitizeSettings: (raw, defaults) => {
		const s = mergeWithDefaults(raw, defaults);
		const num = (v: unknown, min: number, max: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? Math.round(v) : fallback);
		return { border: num(s.border, 1, 12, defaults.border) };
	},

	enable(ctx) {
		const open = new Map<CanvasLike, GridPagesView>();
		const show = (canvas: CanvasLike, start: string | null) => {
			open.get(canvas)?.destroy();
			const view = new GridPagesView(ctx.app, ctx as unknown as ModuleContext<object>, canvas, () => ctx.settings, () => {
				open.delete(canvas);
				canvasModes.changed(canvas);
			}, start);
			open.set(canvas, view);
			canvasModes.changed(canvas);
			return view;
		};
		ctx.register(
			canvasModes.register({
				id: "grid-pages",
				rank: 1,
				state: (canvas) => open.get(canvas)?.place() ?? null,
				open: (canvas, s) => show(canvas, textIn(s.start)).showPlace(s),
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
		ctx.onNodeMenu((menu, node) => {
			menu.addItem((item) => item.setSection("canvas").setTitle(ctx.t("gridPages.menu")).setIcon("book-open-text").onClick(() => show(node.canvas, node.id)));
		});
		// The map changed under the open pages: drawn again a moment later (ink: only the ink).
		const soon = (canvas: CanvasLike) => open.get(canvas)?.changed();
		const card = (n: CanvasNodeLike) => {
			const view = open.get(n.canvas);
			if (!view) return;
			const extra = ctx.data.node(n).get();
			if (extra.kind === "ink") view.inkChanged(extra.anchor, isPrivatePage(extra.page));
			else view.changed();
		};
		ctx.on("node-set-data", card);
		ctx.on("node-added", card);
		ctx.on("node-removed", card);
		ctx.on("node-extra-change", card);
		ctx.on("node-moved", (n) => {
			if (ctx.data.node(n).get().kind === "ink") card(n);
		});
		// Handwriting on the sheets is never on the board (with the Pages module off, too).
		ctx.decorateNodes({
			apply: (n, extra) => {
				if (extra.page === SHEET_INK_PAGE) n.nodeEl.addClass("opc-page-hidden");
			},
			clear: (n) => {
				if (ctx.data.node(n).get().page === SHEET_INK_PAGE) n.nodeEl.removeClass("opc-page-hidden");
			},
		});
		ctx.on("edge-added", (e) => soon(e.canvas));
		ctx.on("edge-removed", (e) => soon(e.canvas));
		ctx.on("history-apply", (c) => soon(c));
		ctx.onCanvas((canvas) => () => {
			open.get(canvas)?.destroy();
			open.delete(canvas);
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

import { Setting, type EventRef } from "obsidian";
import { defineModule, type ModuleContext } from "../../core/module";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { mergeWithDefaults } from "../../settings/settings";
import { GridPagesView, type GridPagesOptions } from "./view";

const DEFAULTS: GridPagesOptions = { font: 14, border: 1, cellWidth: 150 };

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
		return { font: num(s.font, 6, 72, defaults.font), border: num(s.border, 0, 12, defaults.border), cellWidth: num(s.cellWidth, 60, 600, defaults.cellWidth) };
	},

	enable(ctx) {
		const open = new Map<CanvasLike, GridPagesView>();
		/** Back on the grid pages once the grid opened from them ("Arrange in the grid") closes. */
		const back = new Map<CanvasLike, string | null>();
		const show = (canvas: CanvasLike, start: string | null) => {
			open.get(canvas)?.destroy();
			const view = new GridPagesView(ctx.app, ctx as unknown as ModuleContext<object>, canvas, () => ctx.settings, (reopen) => {
				open.delete(canvas);
				if (reopen) back.set(canvas, start);
			}, start);
			open.set(canvas, view);
		};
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
		const workspace = ctx.app.workspace as unknown as { on(name: string, cb: (canvas: CanvasLike) => void): EventRef };
		ctx.registerEvent(
			workspace.on("overpowered-canvas:toc-closed", (canvas) => {
				if (!back.has(canvas)) return;
				const start = back.get(canvas) ?? null;
				back.delete(canvas);
				show(canvas, start);
			}),
		);
		// The map changed under the open pages: drawn again (a moment later, once).
		const timers = new Map<CanvasLike, number>();
		const soon = (canvas: CanvasLike) => {
			const v = open.get(canvas);
			if (!v || timers.has(canvas)) return;
			timers.set(canvas, window.setTimeout(() => {
				timers.delete(canvas);
				void open.get(canvas)?.render();
			}, 150));
		};
		ctx.on("node-set-data", (n) => soon(n.canvas));
		ctx.on("node-added", (n) => soon(n.canvas));
		ctx.on("node-removed", (n) => soon(n.canvas));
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
			for (const t of timers.values()) window.clearTimeout(t);
		});
	},

	renderSettings(el, ctx) {
		new Setting(el).setName(ctx.t("gridPages.font")).setDesc(ctx.t("gridPages.font.desc")).addSlider((s) => s.setLimits(8, 32, 1).setDynamicTooltip().setValue(ctx.settings.font).onChange((v) => void ctx.updateSettings({ font: v })));
		new Setting(el).setName(ctx.t("gridPages.border")).addSlider((s) => s.setLimits(0, 6, 1).setDynamicTooltip().setValue(ctx.settings.border).onChange((v) => void ctx.updateSettings({ border: v })));
		new Setting(el).setName(ctx.t("gridPages.cellWidth")).addSlider((s) => s.setLimits(80, 400, 10).setDynamicTooltip().setValue(ctx.settings.cellWidth).onChange((v) => void ctx.updateSettings({ cellWidth: v })));
	},
});

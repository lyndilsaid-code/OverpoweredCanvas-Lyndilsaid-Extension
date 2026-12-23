import { Setting } from "obsidian";
import { defineModule, type ModuleContext } from "../../core/module";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { mergeWithDefaults } from "../../settings/settings";
import { SPACE_LAYOUTS, type SpaceLayout } from "./layout";
import { RoomsView } from "./rooms-view";
import { SpaceView, type SpaceOptions } from "./view";

type SpaceSettings = SpaceOptions;

const DEFAULTS: SpaceSettings = { mode: "map", layout: "cone", autoSpin: false, cardWidth: 220, levelGap: 260 };

/**
 * 3D view (23 Dec spec, session 15): the map's cards in space, turned, zoomed and flown
 * through; see view.ts. Opened from a card (flies to it) or for the whole map.
 */
export const space3dModule = defineModule<SpaceSettings>({
	id: "space-3d",
	name: "space.name",
	description: "space.desc",
	group: "interaction",
	defaultEnabled: true,
	defaultSettings: DEFAULTS,
	dependsOn: ["presentation"],
	sanitizeSettings: (raw, defaults) => {
		const s = mergeWithDefaults(raw, defaults);
		const num = (v: unknown, min: number, max: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? Math.round(v) : fallback);
		return {
			mode: s.mode === "rooms" ? "rooms" : "map",
			layout: SPACE_LAYOUTS.includes(s.layout as SpaceLayout) ? s.layout : defaults.layout,
			autoSpin: typeof s.autoSpin === "boolean" ? s.autoSpin : defaults.autoSpin,
			cardWidth: num(s.cardWidth, 120, 480, defaults.cardWidth),
			levelGap: num(s.levelGap, 120, 800, defaults.levelGap),
		};
	},

	enable(ctx) {
		const open = new Map<CanvasLike, SpaceView | RoomsView>();
		const timers = new Map<CanvasLike, number>();
		/** Opens the view (the way last used, or `mode`), on `start` when given. */
		const show = (canvas: CanvasLike, start: string | null, mode = ctx.settings.mode) => {
			open.get(canvas)?.destroy();
			if (mode !== ctx.settings.mode) void ctx.updateSettings({ mode });
			const c = ctx as unknown as ModuleContext<object>;
			const closed = () => open.delete(canvas);
			const view =
				mode === "rooms"
					? new RoomsView(ctx.app, c, canvas, () => ctx.settings, closed, (focus) => show(canvas, focus, "map"), start)
					: new SpaceView(ctx.app, c, canvas, () => ctx.settings, (patch) => void ctx.updateSettings(patch), closed, start, (focus) => show(canvas, focus, "rooms"));
			open.set(canvas, view);
		};
		const selected = (canvas: CanvasLike): CanvasNodeLike | null => {
			const sel = [...canvas.selection];
			const n = sel.length === 1 ? sel[0] : undefined;
			return n && canvas.nodes.get(n.id) === n ? (n as CanvasNodeLike) : null;
		};
		ctx.addCommand({
			id: "open",
			name: ctx.t("space.command"),
			icon: "box",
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
			menu.addItem((item) => item.setSection("canvas").setTitle(ctx.t("space.menu")).setIcon("box").onClick(() => show(node.canvas, node.id)));
		});
		// The map changed under the open view: drawn again (a moment later, once).
		const soon = (canvas: CanvasLike) => {
			if (!open.has(canvas) || timers.has(canvas)) return;
			timers.set(canvas, window.setTimeout(() => {
				timers.delete(canvas);
				open.get(canvas)?.refresh();
			}, 200));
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
		new Setting(el).setName(ctx.t("space.mode")).addDropdown((d) => {
			d.addOption("map", ctx.t("space.mode.map")).addOption("rooms", ctx.t("space.mode.rooms"));
			d.setValue(ctx.settings.mode).onChange((v) => void ctx.updateSettings({ mode: v === "rooms" ? "rooms" : "map" }));
		});
		new Setting(el).setName(ctx.t("space.layout")).addDropdown((d) => {
			for (const l of SPACE_LAYOUTS) d.addOption(l, ctx.t(`space.layout.${l}`));
			d.setValue(ctx.settings.layout).onChange((v) => void ctx.updateSettings({ layout: v as SpaceLayout }));
		});
		new Setting(el).setName(ctx.t("space.spin")).addToggle((t) => t.setValue(ctx.settings.autoSpin).onChange((v) => void ctx.updateSettings({ autoSpin: v })));
		new Setting(el).setName(ctx.t("space.cardWidth")).addSlider((s) => s.setLimits(120, 480, 10).setValue(ctx.settings.cardWidth).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ cardWidth: v })));
		new Setting(el).setName(ctx.t("space.levelGap")).addSlider((s) => s.setLimits(120, 800, 10).setValue(ctx.settings.levelGap).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ levelGap: v })));
	},
});

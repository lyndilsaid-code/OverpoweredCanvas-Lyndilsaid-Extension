import { COLUMN_SPLITS, type ColumnSplit } from "./columns";
import { canvasModes } from "../../core/canvas-modes";
import { Setting } from "obsidian";
import { sideButton } from "../../ui/side-button";
import { defineModule, type ModuleContext } from "../../core/module";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { SPACE_LAYOUTS, type SpaceLayout } from "./layout";
import { RoomsView } from "./rooms-view";
import { SPACE_DEFAULTS, SPACE_LIMITS, SPACE_MODES, readSpace, type SpaceMode, type SpaceOptions } from "./options";
import { spaceHost } from "./host";
import { SpaceView } from "./view";

type SpaceSettings = SpaceOptions;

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
	defaultSettings: SPACE_DEFAULTS,
	dependsOn: ["presentation"],
	sanitizeSettings: (raw) => readSpace(raw),

	enable(ctx) {
		const open = new Map<CanvasLike, SpaceView | RoomsView>();
		const timers = new Map<CanvasLike, number>();
		/** Opens the view (the way last used, or `mode`), on `start` when given. */
		const show = (canvas: CanvasLike, start: string | null, mode = ctx.settings.mode) => {
			open.get(canvas)?.destroy();
			if (mode !== ctx.settings.mode) void ctx.updateSettings({ mode });
			const c = ctx as unknown as ModuleContext<object>;
			const closed = () => {
				open.delete(canvas);
				canvasModes.changed(canvas);
			};
			const go = (to: SpaceMode, focus: string | null) => show(canvas, focus, to);
			const view =
				mode === "rooms"
					? new RoomsView(ctx.app, c, canvas, () => ctx.settings, (patch) => void ctx.updateSettings(patch), closed, go, start)
					: new SpaceView(ctx.app, c, canvas, () => ctx.settings, (patch) => void ctx.updateSettings(patch), closed, start, go);
			open.set(canvas, view);
			canvasModes.changed(canvas);
			return view;
		};
		ctx.register(
			canvasModes.register({
				id: "space",
				rank: 1,
				state: (canvas) => {
					const v = open.get(canvas);
					return v ? { mode: v instanceof RoomsView ? "rooms" : ctx.settings.mode, at: v.place() } : null;
				},
				open: (canvas, s) => {
					const mode = SPACE_MODES.find((m) => m === s.mode) ?? ctx.settings.mode;
					show(canvas, null, mode).showPlace((s.at ?? {}) as Record<string, unknown>);
				},
			}),
		);
		spaceHost.open = (canvas, start, mode) => void show(canvas, start, mode);
		ctx.register(() => {
			spaceHost.open = null;
		});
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
		ctx.onCanvas((canvas) => {
			const remove = sideButton(canvas, { cls: "opc-3d-control", icon: "box", label: ctx.t("space.command"), run: () => show(canvas, selected(canvas)?.id ?? null) });
			return () => {
				remove();
				open.get(canvas)?.destroy();
				open.delete(canvas);
			};
		});
		ctx.register(() => {
			for (const v of open.values()) v.destroy();
			open.clear();
			for (const t of timers.values()) window.clearTimeout(t);
		});
	},

	renderSettings(el, ctx) {
		new Setting(el).setName(ctx.t("space.mode")).addDropdown((d) => {
			for (const m of SPACE_MODES) d.addOption(m, ctx.t(`space.mode.${m}`));
			d.setValue(ctx.settings.mode).onChange((v) => void ctx.updateSettings({ mode: v as SpaceMode }));
		});
		new Setting(el).setName(ctx.t("space.layout")).addDropdown((d) => {
			for (const l of SPACE_LAYOUTS) d.addOption(l, ctx.t(`space.layout.${l}`));
			d.setValue(ctx.settings.layout).onChange((v) => void ctx.updateSettings({ layout: v as SpaceLayout, ...(v === "tree" ? {} : { faces: false }) }));
		});
		new Setting(el).setName(ctx.t("space.faces.kids")).addToggle((t) => t.setValue(ctx.settings.faces).onChange((v) => void ctx.updateSettings({ faces: v, ...(v ? { layout: "tree" as const } : {}) })));
		new Setting(el).setName(ctx.t("space.texts")).setDesc(ctx.t("space.texts.info")).addDropdown((d) => {
			d.addOption("near", ctx.t("space.texts.near")).addOption("all", ctx.t("space.texts.all"));
			d.setValue(ctx.settings.texts).onChange((v) => void ctx.updateSettings({ texts: v === "all" ? "all" : "near" }));
		});
		new Setting(el).setName(ctx.t("space.reading.on")).addToggle((t) => t.setValue(ctx.settings.reading).onChange((v) => void ctx.updateSettings({ reading: v })));
		new Setting(el).setName(ctx.t("space.slide")).addToggle((t) => t.setValue(ctx.settings.slide).onChange((v) => void ctx.updateSettings({ slide: v })));
		new Setting(el).setName(ctx.t("space.columns.split")).setDesc(ctx.t("space.columns.split.info")).addDropdown((d) => {
			for (const s of COLUMN_SPLITS) d.addOption(s, ctx.t(`space.columns.split.${s}`));
			d.setValue(ctx.settings.columnsSplit).onChange((v) => void ctx.updateSettings({ columnsSplit: v as ColumnSplit }));
		});
		new Setting(el).setName(ctx.t("space.columns.perRow")).addSlider((s) => s.setLimits(...SPACE_LIMITS.perRow, 1).setValue(ctx.settings.perRow).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ perRow: v })));
		new Setting(el).setName(ctx.t("space.turnSpeed")).addSlider((s) => s.setLimits(...SPACE_LIMITS.turnSpeed, 10).setValue(ctx.settings.turnSpeed).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ turnSpeed: v })));
		new Setting(el).setName(ctx.t("space.walkSpeed")).addSlider((s) => s.setLimits(...SPACE_LIMITS.walkSpeed, 10).setValue(ctx.settings.walkSpeed).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ walkSpeed: v })));
		new Setting(el).setName(ctx.t("space.spin")).addToggle((t) => t.setValue(ctx.settings.autoSpin).onChange((v) => void ctx.updateSettings({ autoSpin: v })));
		new Setting(el).setName(ctx.t("space.cardWidth")).addSlider((s) => s.setLimits(...SPACE_LIMITS.cardWidth, 10).setValue(ctx.settings.cardWidth).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ cardWidth: v })));
		new Setting(el).setName(ctx.t("space.levelGap")).addSlider((s) => s.setLimits(...SPACE_LIMITS.levelGap, 10).setValue(ctx.settings.levelGap).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ levelGap: v })));
	},
});

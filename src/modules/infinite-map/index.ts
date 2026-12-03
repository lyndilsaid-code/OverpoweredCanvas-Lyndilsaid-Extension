/**
 * Infinite mind map (Lyndilsaid Extension): a view of a canvas's mind map with a zoom that has no
 * limit, where every branch has its own size relative to the level above. It is a mode of the same
 * canvas, like the grid and the columns: everything it changes is written to the board.
 */
import { Setting, setIcon, setTooltip } from "obsidian";
import { defineModule, type ModuleContext } from "../../core/module";
import { logError } from "../../core/log";
import type { CanvasLike } from "../../internals/types";
import { INFINITE_MAP_DEFAULTS, parseSteps, sanitizeInfiniteMap, type InfiniteMapSettings } from "./settings";
import { infiniteMapHost } from "./api";
import { InfiniteMap } from "./view";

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
		const maps = new Map<CanvasLike, InfiniteMap>();

		const close = (canvas: CanvasLike) => {
			const map = maps.get(canvas);
			if (!map) return;
			maps.delete(canvas);
			map.destroy();
			canvas.wrapperEl.removeClass("opc-imap-open");
		};

		const open = (canvas: CanvasLike) => {
			if (maps.has(canvas)) return;
			try {
				canvas.wrapperEl.addClass("opc-imap-open");
				const map = new InfiniteMap(ctx.app, ctx as unknown as ModuleContext<object>, canvas, {
					settings: () => ctx.settings,
					updateSettings: (patch) => void ctx.updateSettings(patch),
					close: () => close(canvas),
				});
				maps.set(canvas, map);
			} catch (e) {
				canvas.wrapperEl.removeClass("opc-imap-open");
				logError("infinite-map: open", e);
			}
		};

		const toggle = (canvas: CanvasLike) => (maps.has(canvas) ? close(canvas) : open(canvas));

		// Board changes: the map is laid out again (on the next frame, once for many changes).
		const changed = (canvas: CanvasLike | undefined, id?: string) => {
			if (canvas) maps.get(canvas)?.boardChanged(id);
		};
		ctx.on("node-set-data", (n) => changed(n.canvas, n.id));
		ctx.on("node-extra-change", (n) => changed(n.canvas, n.id));
		ctx.on("node-added", (n) => changed(n.canvas));
		ctx.on("node-removed", (n) => changed(n.canvas));
		ctx.on("node-moved", (n) => changed(n.canvas));
		ctx.on("edge-added", (e) => changed(e.canvas));
		ctx.on("edge-removed", (e) => changed(e.canvas));
		ctx.on("data-load", (c) => changed(c));
		ctx.on("history-apply", (c) => changed(c));
		ctx.on("root-extra-change", (c) => changed(c));
		ctx.onSettingsChange(() => maps.forEach((m) => m.refreshAll()));

		ctx.register(() => [...maps.keys()].forEach(close));
		infiniteMapHost.map = (canvas) => maps.get(canvas) ?? null;
		ctx.register(() => (infiniteMapHost.map = null));

		ctx.addCommand({
			id: "toggle",
			name: ctx.t("infiniteMap.toggle"),
			icon: "infinity",
			checkCallback: (checking) => {
				const canvas = ctx.activeCanvas();
				if (!canvas) return false;
				if (!checking) toggle(canvas);
				return true;
			},
		});

		// A button in the canvas's side bar (touch). Registered last: it runs at once for open canvases.
		ctx.onCanvas((canvas) => {
			const controls = canvas.wrapperEl.querySelector(".canvas-controls");
			const group = controls?.createDiv({ cls: "canvas-control-group mod-raised opc-imap-control" });
			const item = group?.createDiv({ cls: "canvas-control-item", attr: { "aria-label": ctx.t("infiniteMap.toggle"), "data-tooltip-position": "left" } });
			if (item) {
				setIcon(item, "infinity");
				setTooltip(item, ctx.t("infiniteMap.toggle"), { placement: "left" });
				item.addEventListener("click", () => toggle(canvas));
			}
			return () => {
				group?.remove();
				close(canvas);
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
			.setName(t("infiniteMap.dir.name"))
			.setDesc(t("infiniteMap.dir.desc"))
			.addDropdown((d) =>
				d
					.addOption("right", t("infiniteMap.dir.right"))
					.addOption("left", t("infiniteMap.dir.left"))
					.addOption("up", t("infiniteMap.dir.up"))
					.addOption("down", t("infiniteMap.dir.down"))
					.setValue(ctx.settings.dir)
					.onChange((v) => void ctx.updateSettings({ dir: v === "left" || v === "up" || v === "down" ? v : "right" })),
			);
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

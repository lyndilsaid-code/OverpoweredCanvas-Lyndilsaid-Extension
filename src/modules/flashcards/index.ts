import { Setting } from "obsidian";
import { canvasModes, textIn } from "../../core/canvas-modes";
import { sideButton } from "../../ui/side-button";
import { defineModule, type ModuleContext } from "../../core/module";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { mergeWithDefaults } from "../../settings/settings";
import { GROUPINGS, type Grouping } from "./decks";
import { cover } from "./cloze";
import { schedule, today } from "./schedule";
import { studyHost } from "../presentation/study-host";
import { AT_END, FlashView, type FlashOptions } from "./view";

type FlashSettings = FlashOptions;

const DEFAULTS: FlashSettings = { grouping: "family", order: "outline", layout: "stack", keepColors: true, minDeck: 4, perColumn: 4, cover: "auto", onlyDue: false, together: false, map: true, mapNear: false, atEnd: "ask" };

/**
 * Flash cards (23 Dec spec, session 13): a map's cards studied in decks, with spaced repetition.
 * Opened from a card (its branch) or for the whole map; see view.ts.
 */
export const flashcardsModule = defineModule<FlashSettings>({
	id: "flashcards",
	name: "flash.name",
	description: "flash.desc",
	group: "interaction",
	defaultEnabled: true,
	defaultSettings: DEFAULTS,
	dependsOn: ["presentation"],
	sanitizeSettings: (raw, defaults) => {
		const s = mergeWithDefaults(raw, defaults);
		const num = (v: unknown, min: number, max: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? Math.round(v) : fallback);
		return {
			grouping: GROUPINGS.includes(s.grouping as Grouping) ? s.grouping : defaults.grouping,
			order: s.order === "random" ? "random" : "outline",
			layout: s.layout === "columns" ? "columns" : "stack",
			keepColors: typeof s.keepColors === "boolean" ? s.keepColors : defaults.keepColors,
			minDeck: num(s.minDeck, 1, 20, defaults.minDeck),
			perColumn: num(s.perColumn, 1, 30, defaults.perColumn),
			cover: s.cover === "marks" || s.cover === "words" ? s.cover : "auto",
			onlyDue: typeof s.onlyDue === "boolean" ? s.onlyDue : defaults.onlyDue,
			together: typeof s.together === "boolean" ? s.together : defaults.together,
			map: typeof s.map === "boolean" ? s.map : defaults.map,
			atEnd: s.atEnd === "outline" || s.atEnd === "random" ? s.atEnd : "ask",
			mapNear: typeof s.mapNear === "boolean" ? s.mapNear : defaults.mapNear,
		};
	},

	enable(ctx) {
		const open = new Map<CanvasLike, FlashView>();
		// The column view asks its own cards, with the same cover and answers.
		const stateOf = (canvas: CanvasLike, id: string) => {
			const n = canvas.nodes.get(id);
			return n ? ctx.data.node(n).get().flash : undefined;
		};
		studyHost.api = {
			cover: (root, id, asked) => cover(root, id, asked ? ctx.settings.cover : "marks"),
			when: (canvas, id, g) => {
				const { ivl } = schedule(stateOf(canvas, id), g, today());
				return ivl === 0 ? ctx.t("flash.now") : ctx.t("flash.days", { n: String(ivl) });
			},
			answer: (canvas, id, g) => {
				const n = canvas.nodes.get(id);
				if (!n || canvas.readonly) return;
				try {
					ctx.data.node(n).set({ flash: schedule(stateOf(canvas, id), g, today()) }, { history: false });
				} catch {
					// A canvas written by a newer version is read only: the answer only counts this round.
				}
			},
		};
		ctx.register(() => (studyHost.api = null));
		const study = (canvas: CanvasLike, start: CanvasNodeLike | null) => {
			open.get(canvas)?.destroy();
			const view = new FlashView(ctx.app, ctx as unknown as ModuleContext<object>, canvas, () => ctx.settings, (patch) => void ctx.updateSettings(patch), () => {
				open.delete(canvas);
				canvasModes.changed(canvas);
			}, start?.id ?? null);
			open.set(canvas, view);
			canvasModes.changed(canvas);
			return view;
		};
		ctx.register(
			canvasModes.register({
				id: "flash",
				rank: 1,
				state: (canvas) => open.get(canvas)?.place() ?? null,
				open: (canvas, s) => study(canvas, canvas.nodes.get(textIn(s.start) ?? "") ?? null).showPlace(s),
			}),
		);
		const selectedCard = (canvas: CanvasLike): CanvasNodeLike | null => {
			const sel = [...canvas.selection];
			const n = sel.length === 1 ? sel[0] : undefined;
			return n && canvas.nodes.get(n.id) === n ? (n as CanvasNodeLike) : null;
		};
		ctx.addCommand({
			id: "study",
			name: ctx.t("flash.command"),
			icon: "gallery-vertical-end",
			checkCallback: (checking) => {
				const canvas = ctx.activeCanvas();
				if (!canvas) return false;
				if (!checking) study(canvas, selectedCard(canvas));
				return true;
			},
		});
		ctx.onNodeMenu((menu, node) => {
			menu.addItem((item) => item.setSection("canvas").setTitle(ctx.t("flash.menu")).setIcon("gallery-vertical-end").onClick(() => study(node.canvas, node)));
		});
		ctx.onCanvas((canvas) => {
			const remove = sideButton(canvas, { cls: "opc-fc-control", icon: "gallery-vertical-end", label: ctx.t("flash.command"), run: () => study(canvas, selectedCard(canvas)) });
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
		new Setting(el).setName(ctx.t("flash.grouping")).addDropdown((d) => {
			for (const g of GROUPINGS) d.addOption(g, ctx.t(`flash.group.${g}`));
			d.setValue(ctx.settings.grouping).onChange((v) => void ctx.updateSettings({ grouping: v as Grouping }));
		});
		new Setting(el)
			.setName(ctx.t("flash.minDeck"))
			.setDesc(ctx.t("flash.minDeck.desc"))
			.addSlider((s) => s.setLimits(1, 12, 1).setDynamicTooltip().setValue(ctx.settings.minDeck).onChange((v) => void ctx.updateSettings({ minDeck: v })));
		new Setting(el).setName(ctx.t("flash.order")).addDropdown((d) =>
			d
				.addOptions({ outline: ctx.t("flash.order.outline"), random: ctx.t("flash.order.random") })
				.setValue(ctx.settings.order)
				.onChange((v) => void ctx.updateSettings({ order: v === "random" ? "random" : "outline" })),
		);
		new Setting(el).setName(ctx.t("flash.atEnd")).addDropdown((d) => {
			for (const e of AT_END) d.addOption(e, ctx.t(`flash.atEnd.${e}`));
			d.setValue(ctx.settings.atEnd).onChange((v) => void ctx.updateSettings({ atEnd: v as FlashSettings["atEnd"] }));
		});
		new Setting(el).setName(ctx.t("flash.cover")).addDropdown((d) =>
			d
				.addOptions({ auto: ctx.t("flash.cover.auto"), marks: ctx.t("flash.cover.marks"), words: ctx.t("flash.cover.words") })
				.setValue(ctx.settings.cover)
				.onChange((v) => void ctx.updateSettings({ cover: v as FlashSettings["cover"] })),
		);
		new Setting(el).setName(ctx.t("flash.colors")).addToggle((t) => t.setValue(ctx.settings.keepColors).onChange((v) => void ctx.updateSettings({ keepColors: v })));
		new Setting(el).setName(ctx.t("flash.map")).addToggle((t) => t.setValue(ctx.settings.map).onChange((v) => void ctx.updateSettings({ map: v })));
		new Setting(el).setName(ctx.t("flash.perColumn")).addSlider((s) => s.setLimits(1, 12, 1).setDynamicTooltip().setValue(ctx.settings.perColumn).onChange((v) => void ctx.updateSettings({ perColumn: v })));
		new Setting(el).setName(ctx.t("flash.onlyDue")).addToggle((t) => t.setValue(ctx.settings.onlyDue).onChange((v) => void ctx.updateSettings({ onlyDue: v })));
	},
});

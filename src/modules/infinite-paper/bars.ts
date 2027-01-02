/**
 * The paper's bars, as on Obsidian's own canvas: a bar at the bottom and one on the side, each
 * button where the person put it (or hidden), in their order. Kept in the module's settings.
 */
import { Modal, Setting, type App } from "obsidian";
import type { ModuleContext } from "../../core/module";

export type BarPlace = "bottom" | "side" | "off";

/** Every button group's id, in its default order (new ones are added in their place here). */
export const DEFAULT_BAR_ORDER = ["back", "pen", "lasso", "pick", "schema", "handmap", "sheets", "format", "link", "note", "sound", "index", "words", "graph", "allPages", "parent", "pin", "close", "zoom", "speed", "fit", "marks", "windows", "arrows", "undo"];

export interface BarLayout {
	place: Record<string, BarPlace>;
	order: string[];
}

/** The layout chosen in the settings (missing values: the defaults). */
export function barLayout(settings: object): BarLayout {
	const s = settings as { barPlace?: Record<string, BarPlace>; barOrder?: string[] };
	return { place: s.barPlace ?? {}, order: s.barOrder ?? [] };
}

/** Settings sanitizing: only known places, ids as strings. */
export function readBarSettings(raw: { barPlace?: unknown; barOrder?: unknown }): BarLayout {
	const place: Record<string, BarPlace> = {};
	if (raw.barPlace && typeof raw.barPlace === "object")
		for (const [k, v] of Object.entries(raw.barPlace as Record<string, unknown>)) if (v === "bottom" || v === "side" || v === "off") place[k] = v;
	const order = Array.isArray(raw.barOrder) ? raw.barOrder.filter((v): v is string => typeof v === "string") : [];
	return { place, order };
}

/** "Customize the bars": for each button, its bar (bottom, side, hidden) and its place in the order. */
export class BarsModal extends Modal {
	constructor(
		app: App,
		private readonly ctx: ModuleContext<object>,
		private readonly items: readonly { id: string; side: boolean; label: string }[],
		private readonly changed: () => void,
	) {
		super(app);
	}

	override onOpen(): void {
		this.setTitle(this.ctx.t("infinitePaper.bars.customize"));
		this.draw();
	}

	private draw(): void {
		const t = this.ctx.t;
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createEl("p", { cls: "setting-item-description", text: t("infinitePaper.bars.hint") });
		const layout = barLayout(this.ctx.settings);
		const rank = (id: string) => {
			const i = layout.order.indexOf(id);
			return i < 0 ? DEFAULT_BAR_ORDER.indexOf(id) + 1000 : i;
		};
		const list = [...this.items].sort((a, b) => rank(a.id) - rank(b.id));
		const save = async (patch: Partial<BarLayout>) => {
			const next = { ...layout, ...patch };
			await (this.ctx as unknown as { updateSettings(p: object): Promise<void> }).updateSettings({ barPlace: next.place, barOrder: next.order });
			this.changed();
			this.draw();
		};
		const move = (i: number, by: number) => {
			const ids = list.map((it) => it.id);
			const j = i + by;
			if (j < 0 || j >= ids.length) return;
			[ids[i], ids[j]] = [ids[j]!, ids[i]!];
			void save({ order: ids });
		};
		list.forEach((it, i) => {
			const now = layout.place[it.id] ?? (it.side ? "side" : "bottom");
			new Setting(contentEl)
				.setName(it.label)
				.addDropdown((d) =>
					d
						.addOption("bottom", t("infinitePaper.bars.bottom"))
						.addOption("side", t("infinitePaper.bars.side"))
						.addOption("off", t("infinitePaper.bars.off"))
						.setValue(now)
						.onChange((v) => void save({ place: { ...layout.place, [it.id]: v as BarPlace } })),
				)
				.addExtraButton((b) => b.setIcon("arrow-up").setTooltip(t("infinitePaper.bars.up")).onClick(() => move(i, -1)))
				.addExtraButton((b) => b.setIcon("arrow-down").setTooltip(t("infinitePaper.bars.down")).onClick(() => move(i, 1)));
		});
		new Setting(contentEl).addButton((b) => b.setButtonText(t("infinitePaper.bars.reset")).onClick(() => void save({ place: {}, order: [] })));
	}
}

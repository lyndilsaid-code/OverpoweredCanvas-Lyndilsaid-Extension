/** How the grids of Grid pages look and take cards: the choices, and their panel (opened from the bar). */
import { setIcon } from "obsidian";
import type { ModuleContext } from "../../core/module";
import { optionsPanel } from "../../ui/options-panel";
import type { ColorChoice } from "../presentation/card-menu";

type T = ModuleContext<object>["t"];

export interface GridPagesOptions {
	/** Lines of grids with none of their own (px); higher grids have thicker ones. */
	border: number;
	/** A card dropped on another shares its cell without making a group; only the group sign makes one. */
	loose: boolean;
	/** The color behind the cards: each card's, one for all the cards of a grid (its lines too), or none. */
	cells: "card" | "grid" | "none";
	/** Groups: their outline, their outline and their color behind their cards, or the color alone. */
	groups: "line" | "both" | "fill";
	/** How strong those colors are (%). */
	strength: number;
	lineStyle: "solid" | "dashed" | "dotted";
	/** "#rrggbb", or "" for the text's color. */
	lineColor: string;
	/** The whole map: how big a child grid is drawn, in % of its mother's (100: as big). */
	shrink: number;
	/** The whole map: every grid, or only the way to the grid in hand (each grid on it with its child grids). */
	trail: "all" | "way";
	/** The whole map: all but the way to the grid in hand and its child grids is faded. */
	fade: boolean;
	/** The whole map: the connectors are drawn. */
	links: boolean;
}

export const GRID_PAGES_DEFAULTS: GridPagesOptions = { border: 2, loose: false, cells: "card", groups: "line", strength: 12, lineStyle: "solid", lineColor: "", shrink: 55, trail: "all", fade: false, links: true };
export const GRID_PAGES_LIMITS = { border: [1, 12], strength: [4, 50], shrink: [20, 100] } as const;

/** Options as kept in the settings, or anything else: always whole and in their limits. */
export function readGridPages(raw: unknown): GridPagesOptions {
	const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof GridPagesOptions, unknown>>;
	const d = GRID_PAGES_DEFAULTS;
	const one = <V extends string>(v: unknown, of: readonly V[], or: V): V => ((of as readonly unknown[]).includes(v) ? (v as V) : or);
	const num = (v: unknown, [min, max]: readonly [number, number], or: number) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? Math.round(v) : or);
	return {
		border: num(r.border, GRID_PAGES_LIMITS.border, d.border),
		loose: r.loose === true,
		cells: one(r.cells, ["card", "grid", "none"], d.cells),
		groups: one(r.groups, ["line", "both", "fill"], d.groups),
		strength: num(r.strength, GRID_PAGES_LIMITS.strength, d.strength),
		lineStyle: one(r.lineStyle, ["solid", "dashed", "dotted"], d.lineStyle),
		lineColor: typeof r.lineColor === "string" && /^#[0-9a-f]{6}$/i.test(r.lineColor) ? r.lineColor : "",
		shrink: num(r.shrink, GRID_PAGES_LIMITS.shrink, d.shrink),
		trail: one(r.trail, ["all", "way"], d.trail),
		fade: r.fade === true,
		links: r.links !== false,
	};
}

export function renderLookPanel(el: HTMLElement, host: { t: T; options(): GridPagesOptions; set(patch: Partial<GridPagesOptions>): void; colors: ColorChoice[]; pick(now: string, done: (hex: string) => void): void; close(): void }): void {
	const { t } = host;
	const o = host.options();
	const panel = optionsPanel(el, { title: t("gridPages.style"), closeLabel: t("gridPages.style.close"), close: () => host.close() });
	const pick = <K extends keyof GridPagesOptions>(key: K, items: [GridPagesOptions[K], string, string][]) =>
		panel.choices(items.map(([v, icon, label]) => ({ id: `${key}-${String(v)}`, icon, label, on: o[key] === v, run: () => host.set({ [key]: v }) })));

	panel.title(t("gridPages.style.cells"), t("gridPages.style.cells.info"));
	pick("cells", [["card", "square", t("gridPages.style.cells.card")], ["grid", "layout-grid", t("gridPages.style.cells.grid")], ["none", "ban", t("gridPages.style.cells.none")]]);
	panel.title(t("gridPages.style.groups"), t("gridPages.style.groups.info"));
	pick("groups", [["line", "square-dashed", t("gridPages.style.groups.line")], ["both", "palette", t("gridPages.style.groups.both")], ["fill", "paint-bucket", t("gridPages.style.groups.fill")]]);
	if (o.cells === "grid" || o.groups !== "line") panel.slider({ id: "strength", label: t("presentation.zoomGrid.strength"), min: 4, max: 50, step: 2, value: o.strength, show: (v) => `${v}%`, change: (strength) => host.set({ strength }) });
	panel.title(t("presentation.zoomGrid.lines"));
	panel.slider({ id: "border", label: t("presentation.zoomGrid.line"), min: 1, max: 12, step: 1, value: o.border, show: (v) => `${v} px`, change: (border) => host.set({ border }) });
	pick("lineStyle", [["solid", "minus", t("presentation.zoomGrid.line.solid")], ["dashed", "more-horizontal", t("presentation.zoomGrid.line.dashed")], ["dotted", "ellipsis", t("presentation.zoomGrid.line.dotted")]]);
	if (o.cells !== "grid") {
		const row = el.createDiv({ cls: "opc-zg-panel-colors" });
		const swatch = (name: string, css: string, value: string) => {
			const b = row.createEl("button", { cls: "opc-zg-swatch", attr: { "aria-label": name, "data-choice": `color-${value || "text"}` } });
			b.style.backgroundColor = css;
			b.toggleClass("is-active", o.lineColor === value);
			panel.press(b, () => host.set({ lineColor: value }));
		};
		swatch(t("presentation.zoomGrid.line.text"), "var(--text-normal)", "");
		const hexes = new Set(host.colors.map((c) => c.css ?? "").filter((c) => /^#[0-9a-f]{6}$/i.test(c)));
		if (o.lineColor) hexes.add(o.lineColor);
		for (const hex of hexes) swatch(hex, hex, hex);
		const other = row.createEl("button", { cls: "opc-zg-swatch is-pick", attr: { "aria-label": t("presentation.toc.style.pick") } });
		setIcon(other, "pipette");
		panel.press(other, () => host.pick(o.lineColor, (lineColor) => host.set({ lineColor })));
	}
	panel.title(t("presentation.zoomGrid.loose"), t("presentation.zoomGrid.loose.info"));
	pick("loose", [[false, "group", t("presentation.zoomGrid.loose.off")], [true, "square", t("presentation.zoomGrid.loose.on")]]);
	panel.done();
}

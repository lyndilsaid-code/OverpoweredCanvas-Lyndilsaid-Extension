/** Every option of the indented table in one panel, opened from its bar; the table behind it changes at once. */
import { setIcon } from "obsidian";
import type { ModuleContext } from "../../core/module";
import { optionsPanel } from "../../ui/options-panel";
import type { ColorChoice } from "../presentation/card-menu";
import { TABLE_LIMITS, TABLE_PALETTES, type TableOptions, type TablePalette } from "./indent-table";

type T = ModuleContext<object>["t"];
type Key = Parameters<T>[0];

export interface TablePanelHost {
	t: T;
	options(): TableOptions;
	set(patch: Partial<TableOptions>): void;
	colors(): ColorChoice[];
	pick(now: string, done: (hex: string) => void): void;
	close(): void;
}

export function renderTablePanel(el: HTMLElement, host: TablePanelHost): void {
	const { t } = host;
	const o = host.options();
	const panel = optionsPanel(el, { title: t("infiniteMap.table.options"), closeLabel: t("infiniteMap.table.closeOptions"), close: () => host.close() });
	const title = (key: Key) => panel.title(t(key), t(`${key}.info` as Key));
	const choices = <K extends keyof TableOptions>(key: K, items: [TableOptions[K], string][]) =>
		panel.choices(items.map(([v, icon]) => ({ id: `${key}-${String(v)}`, icon, label: t(`infiniteMap.table.${key}.${String(v)}` as Key), on: o[key] === v, run: () => host.set({ [key]: v }) })));
	const slider = (id: keyof typeof TABLE_LIMITS, unit: string, step = 1, also: Partial<TableOptions> = {}) => {
		const [min, max] = TABLE_LIMITS[id];
		panel.slider({ id, label: t(`infiniteMap.table.${id}` as Key), min, max, step, value: o[id], show: (v) => `${v}${unit}`, change: (v) => host.set({ [id]: v, ...also }) });
	};

	title("infiniteMap.table.flow");
	choices("flow", [["right", "arrow-right-to-line"], ["down", "arrow-down-to-line"]]);
	title("infiniteMap.table.kids");
	choices("kids", [["rows", "rows-3"], ["grid", "layout-grid"], ["both", "layout-panel-left"]]);
	title("infiniteMap.table.size");
	choices("size", [["fit", "minimize-2"], ["real", "scan"]]);
	title("infiniteMap.table.look");
	choices("look", [["inside", "square-square"], ["cell", "square"]]);
	if (o.look === "inside" && !o.compact) slider("pad", " px", 2);
	title("infiniteMap.table.compact");
	choices("compact", [[false, "unfold-vertical"], [true, "fold-vertical"]]);
	if (o.kids === "rows") {
		title("infiniteMap.table.names");
		choices("names", [[true, "heading"], [false, "ban"]]);
		title("infiniteMap.table.signs");
		choices("signs", [[true, "grid-2x2"], [false, "ban"]]);
		title("infiniteMap.table.align");
		choices("align", [[false, "align-left"], [true, "columns-3"]]);
	}
	title("infiniteMap.table.paint");
	choices("paint", [["mother", "git-fork"], ["card", "palette"], ["level", "layers"], ["none", "ban"]]);
	if (o.paint === "mother" || o.paint === "level") {
		const row = el.createDiv({ cls: "opc-imap-table-palettes" });
		for (const name of Object.keys(TABLE_PALETTES) as TablePalette[]) {
			const b = row.createEl("button", { cls: "opc-zg-choice", attr: { "data-choice": `palette-${name}`, "aria-label": t(`infiniteMap.table.palette.${name}` as Key), "aria-pressed": String(o.palette === name) } });
			b.toggleClass("is-active", o.palette === name);
			for (const c of TABLE_PALETTES[name]) b.createSpan().style.backgroundColor = c;
			panel.press(b, () => host.set({ palette: name }));
		}
	}
	if (o.paint !== "none" && o.look === "inside") {
		title("infiniteMap.table.tint");
		choices("tint", [[false, "square"], [true, "paint-bucket"]]);
	}
	// (Chosen while the background is off: it comes on, or nothing would be seen to change.)
	if (o.paint !== "none") slider("strength", "%", 2, o.look === "inside" && !o.tint ? { tint: true } : {});
	title("infiniteMap.table.borders");
	choices("over", [[true, "square-dashed-bottom"], [false, "square"]]);
	slider("family", " px");
	slider("gap", " px", 2);
	slider("group", " px");
	slider("line", " px", 0.5);
	const row = el.createDiv({ cls: "opc-zg-panel-colors" });
	const swatch = (name: string, css: string, value: string) => {
		const b = row.createEl("button", { cls: "opc-zg-swatch", attr: { "aria-label": name, "data-choice": `line-${value || "auto"}` } });
		b.style.backgroundColor = css;
		b.toggleClass("is-active", o.lineColor === value);
		panel.press(b, () => host.set({ lineColor: value }));
	};
	swatch(t("infiniteMap.table.color.auto"), "var(--text-faint)", "");
	for (const hex of ["#1e1e1e", "#ffffff", ...host.colors().map((c) => c.css ?? "").filter((c) => /^#[0-9a-f]{6}$/i.test(c))]) swatch(hex, hex, hex);
	if (o.lineColor) swatch(o.lineColor, o.lineColor, o.lineColor);
	const other = row.createEl("button", { cls: "opc-zg-swatch is-pick", attr: { "aria-label": t("presentation.toc.style.pick") } });
	setIcon(other, "pipette");
	panel.press(other, () => host.pick(o.lineColor, (hex) => host.set({ lineColor: hex })));
	panel.done();
}

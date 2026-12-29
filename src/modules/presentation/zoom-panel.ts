/**
 * Zoom grid (26 Dec): every option of this grid in one panel, opened by one button of its bar. It
 * stays open while options are tried (the grid behind it changes at once) and closes with its ×,
 * the button, or a tap on the grid.
 */
import { setIcon } from "obsidian";
import { optionsPanel } from "../../ui/options-panel";
import type { ModuleContext } from "../../core/module";
import type { ColorChoice } from "./card-menu";
import type { ZoomGridOptions } from "./toc";

type T = ModuleContext<object>["t"];
type Key = Parameters<T>[0];

export const ZG_LINE_STYLES = ["solid", "dashed", "dotted"] as const;
export const ZG_DEFAULTS: Required<ZoomGridOptions> = {
	actualSize: true,
	groupLook: "frames",
	paint: "fill",
	reveal: "zoom",
	tap: false,
	order: "rows",
	per: 4,
	when: "card",
	threshold: 1.5,
	subSize: "fit",
	line: 2,
	lineColor: "",
	lineStyle: "solid",
	groupLine: 3,
	clear: true,
	table: true,
	tapIn: true,
	loose: false,
	groupFill: false,
	strength: 12,
};
export const ZG_LIMITS = { line: [1, 12], groupLine: [1, 12], per: [1, 12], threshold: [0.4, 4], strength: [4, 50] } as const;

/** Options as kept in the settings, or anything else: always whole and in their limits. */
export function readZoomGrid(raw: Partial<Record<keyof ZoomGridOptions, unknown>> | undefined): Required<ZoomGridOptions> {
	const d = ZG_DEFAULTS;
	const r = raw ?? {};
	const one = <V extends string>(v: unknown, of: readonly V[], or: V): V => ((of as readonly unknown[]).includes(v) ? (v as V) : or);
	const num = (v: unknown, [min, max]: readonly [number, number], or: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : or);
	const yes = (v: unknown, or: boolean) => (typeof v === "boolean" ? v : or);
	return {
		actualSize: yes(r.actualSize, d.actualSize),
		groupLook: one(r.groupLook, ["frames", "colors"], d.groupLook),
		paint: one(r.paint, ["fill", "text"], d.paint),
		reveal: one(r.reveal, ["zoom", "icon", "inline"], d.reveal),
		tap: yes(r.tap, d.tap),
		order: one(r.order, ["rows", "columns"], d.order),
		per: Math.round(num(r.per, ZG_LIMITS.per, d.per)),
		when: one(r.when, ["card", "all"], d.when),
		threshold: num(r.threshold, ZG_LIMITS.threshold, d.threshold),
		subSize: one(r.subSize, ["fit", "real"], d.subSize),
		line: num(r.line, ZG_LIMITS.line, d.line),
		lineColor: typeof r.lineColor === "string" && /^(#[0-9a-f]{6}|)$/i.test(r.lineColor) ? r.lineColor : d.lineColor,
		lineStyle: one(r.lineStyle, ZG_LINE_STYLES, d.lineStyle),
		groupLine: num(r.groupLine, ZG_LIMITS.groupLine, d.groupLine),
		clear: yes(r.clear, d.clear),
		table: yes(r.table, d.table),
		tapIn: yes(r.tapIn, d.tapIn),
		loose: yes(r.loose, d.loose),
		groupFill: yes(r.groupFill, d.groupFill),
		strength: num(r.strength, ZG_LIMITS.strength, d.strength),
	};
}

export interface ZoomPanelHost {
	t: T;
	options(): Required<ZoomGridOptions>;
	set(patch: Partial<ZoomGridOptions>): void;
	/** The view's zoom now (offered as the general threshold). */
	zoom(): number;
	colors(): ColorChoice[];
	pick(current: string, done: (hex: string) => void): void;
	close(): void;
}

/** Builds (again) the panel's rows; the scroll place is kept. */
export function renderZoomPanel(el: HTMLElement, host: ZoomPanelHost): void {
	const { t } = host;
	const z = host.options();
	const change = (patch: Partial<ZoomGridOptions>) => host.set(patch);
	const panel = optionsPanel(el, { title: t("presentation.zoomGrid.options"), closeLabel: t("presentation.zoomGrid.close"), close: () => host.close() });
	const { press } = panel;
	const title = (key: Key, info?: Key) => panel.title(t(key), info && t(info));
	const choices = (items: { id: string; icon: string; key: Key; on: boolean; patch: Partial<ZoomGridOptions> }[]) => panel.choices(items.map((it) => ({ id: it.id, icon: it.icon, label: t(it.key), on: it.on, run: () => change(it.patch) })));
	const slider = (id: "line" | "groupLine" | "per" | "threshold" | "strength", key: Key, step: number, show: (v: number) => string) => {
		const [min, max] = ZG_LIMITS[id];
		panel.slider({ id, label: t(key), min, max, step, value: z[id], show, change: (v) => change({ [id]: v }) });
	};

	title("presentation.zoomGrid.mode", "presentation.zoomGrid.mode.info");
	choices([
		{ id: "reveal-zoom", icon: "zoom-in", key: "presentation.zoomGrid.reveal.zoom", on: z.reveal === "zoom", patch: { reveal: "zoom" } },
		{ id: "reveal-icon", icon: "layout-grid", key: "presentation.zoomGrid.reveal.icon", on: z.reveal === "icon", patch: { reveal: "icon" } },
		{ id: "reveal-inline", icon: "panel-bottom", key: "presentation.zoomGrid.reveal.inline", on: z.reveal === "inline", patch: { reveal: "inline" } },
		{ id: "tap", icon: "pointer", key: "presentation.zoomGrid.tapOn", on: z.tap && z.reveal === "icon", patch: z.tap && z.reveal === "icon" ? { tap: false } : { tap: true, reveal: "icon" } },
	]);
	if (z.reveal !== "icon") {
		title("presentation.zoomGrid.tapIn", "presentation.zoomGrid.tapIn.info");
		choices([
			{ id: "tap-in", icon: "pointer", key: "presentation.zoomGrid.tapIn.on", on: z.tapIn, patch: { tapIn: true } },
			{ id: "tap-in-off", icon: "ban", key: "presentation.zoomGrid.tapIn.off", on: !z.tapIn, patch: { tapIn: false } },
		]);
		title("presentation.zoomGrid.when", "presentation.zoomGrid.when.info");
		choices([
			{ id: "when-card", icon: "square", key: "presentation.zoomGrid.when.card", on: z.when === "card", patch: { when: "card" } },
			{ id: "when-all", icon: "grid-3x3", key: "presentation.zoomGrid.when.all", on: z.when === "all", patch: { when: "all" } },
		]);
		if (z.when === "all") {
			slider("threshold", "presentation.zoomGrid.threshold", 0.05, (v) => `${Math.round(v * 100)}%`);
			const now = el.createEl("button", { cls: "opc-zg-choice", text: t("presentation.zoomGrid.threshold.now", { n: String(Math.round(host.zoom() * 100)) }), attr: { "data-choice": "threshold-now" } });
			press(now, () => change({ threshold: Math.round(host.zoom() * 20) / 20 }));
		}
	}
	title("presentation.zoomGrid.subSize", "presentation.zoomGrid.subSize.info");
	choices([
		{ id: "sub-fit", icon: "minimize-2", key: "presentation.zoomGrid.subSize.fit", on: z.subSize === "fit", patch: { subSize: "fit" } },
		{ id: "sub-real", icon: "scan", key: "presentation.zoomGrid.subSize.real", on: z.subSize === "real", patch: { subSize: "real" } },
	]);
	title("presentation.zoomGrid.clear", "presentation.zoomGrid.clear.info");
	choices([
		{ id: "clear", icon: "focus", key: "presentation.zoomGrid.clear.on", on: z.clear, patch: { clear: true } },
		{ id: "clear-off", icon: "square", key: "presentation.zoomGrid.clear.off", on: !z.clear, patch: { clear: false } },
	]);
	title("presentation.zoomGrid.cards");
	choices([
		{ id: "actual", icon: "scan", key: "presentation.zoomGrid.real", on: z.actualSize, patch: { actualSize: true } },
		{ id: "fit", icon: "wrap-text", key: "presentation.zoomGrid.fit", on: !z.actualSize, patch: { actualSize: false } },
	]);
	title("presentation.zoomGrid.lines", "presentation.zoomGrid.table.info");
	choices([
		{ id: "table", icon: "table", key: "presentation.zoomGrid.table.on", on: z.table, patch: { table: true } },
		{ id: "table-off", icon: "square", key: "presentation.zoomGrid.table.off", on: !z.table, patch: { table: false } },
	]);
	slider("line", "presentation.zoomGrid.line", 1, (v) => `${v} px`);
	const styles = el.createDiv({ cls: "opc-zg-panel-styles" });
	for (const s of ZG_LINE_STYLES) {
		const b = styles.createEl("button", { cls: "opc-zg-choice", attr: { "data-choice": `line-${s}`, "aria-label": t(`presentation.zoomGrid.line.${s}`) } });
		b.toggleClass("is-active", z.lineStyle === s);
		b.createSpan({ cls: "opc-zg-line-sample" }).style.borderTopStyle = s;
		press(b, () => change({ lineStyle: s }));
	}
	const sw = el.createDiv({ cls: "opc-zg-panel-colors" });
	const hexOf = (css: string): string => {
		const m = css.match(/^rgba?\((\d+), (\d+), (\d+)/);
		return m ? `#${m.slice(1, 4).map((n) => Number(n).toString(16).padStart(2, "0")).join("")}` : "";
	};
	const known = new Set<string>();
	const swatch = (name: string, css: string, plain = false) => {
		const b = sw.createEl("button", { cls: "opc-zg-swatch", attr: { "aria-label": name } });
		b.style.backgroundColor = css;
		// The theme's slots come in any form: kept as the color they give.
		const hex = plain ? "" : hexOf(getComputedStyle(b).backgroundColor);
		if (!plain && (!hex || known.has(hex))) return b.remove();
		known.add(hex);
		b.dataset.choice = `color-${hex || "text"}`;
		b.toggleClass("is-active", z.lineColor.toLowerCase() === hex);
		press(b, () => change({ lineColor: hex }));
	};
	swatch(t("presentation.zoomGrid.line.text"), "var(--text-normal)", true);
	for (const c of host.colors()) if (c.css) swatch(c.title, c.css);
	if (z.lineColor) swatch(z.lineColor, z.lineColor);
	const other = sw.createEl("button", { cls: "opc-zg-swatch is-pick", attr: { "aria-label": t("presentation.toc.style.pick") } });
	setIcon(other, "pipette");
	press(other, () => host.pick(z.lineColor, (hex) => change({ lineColor: hex })));

	title("presentation.zoomGrid.look");
	choices([
		{ id: "frames", icon: "square-dashed", key: "presentation.zoomGrid.frames", on: z.groupLook === "frames" && !z.groupFill, patch: { groupLook: "frames", groupFill: false } },
		{ id: "both", icon: "palette", key: "presentation.zoomGrid.both", on: z.groupLook === "frames" && z.groupFill, patch: { groupLook: "frames", groupFill: true } },
		{ id: "fill", icon: "paint-bucket", key: "presentation.zoomGrid.fill", on: z.groupLook === "colors" && z.paint === "fill", patch: { groupLook: "colors", paint: "fill" } },
		{ id: "text", icon: "baseline", key: "presentation.zoomGrid.text", on: z.groupLook === "colors" && z.paint === "text", patch: { groupLook: "colors", paint: "text" } },
	]);
	// In the table look a group's line always follows the cells' (thinner than it).
	if (z.groupLook === "frames" && !z.table) slider("groupLine", "presentation.zoomGrid.groupLine", 1, (v) => `${v} px`);
	if (z.groupLook === "frames" && z.groupFill) slider("strength", "presentation.zoomGrid.strength", 2, (v) => `${v}%`);
	title("presentation.zoomGrid.loose", "presentation.zoomGrid.loose.info");
	choices([
		{ id: "loose-off", icon: "group", key: "presentation.zoomGrid.loose.off", on: !z.loose, patch: { loose: false } },
		{ id: "loose", icon: "square", key: "presentation.zoomGrid.loose.on", on: z.loose, patch: { loose: true } },
	]);
	title("presentation.zoomGrid.arrange", "presentation.zoomGrid.order.desc");
	choices([
		{ id: "rows", icon: "rows-3", key: "presentation.zoomGrid.order.rows", on: z.order === "rows", patch: { order: "rows" } },
		{ id: "columns", icon: "columns-3", key: "presentation.zoomGrid.order.columns", on: z.order === "columns", patch: { order: "columns" } },
	]);
	if (z.order === "columns") slider("per", "presentation.zoomGrid.perColumn", 1, String);
	panel.done();
}

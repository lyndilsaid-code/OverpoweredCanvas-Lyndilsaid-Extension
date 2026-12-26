/**
 * Zoom grid (26 Dec): every option of this grid in one panel, opened by one button of its bar. It
 * stays open while options are tried (the grid behind it changes at once) and closes with its ×,
 * the button, or a tap on the grid.
 */
import { setIcon } from "obsidian";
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
};
export const ZG_LIMITS = { line: [1, 12], groupLine: [1, 12], per: [1, 12], threshold: [0.4, 4] } as const;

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
	const top = el.scrollTop;
	el.empty();
	const press = (b: HTMLElement, run: () => void) => {
		b.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			run();
		});
	};
	const head = el.createDiv({ cls: "opc-zg-panel-head" });
	head.createSpan({ text: t("presentation.zoomGrid.options") });
	const x = head.createEl("button", { cls: "clickable-icon", attr: { "aria-label": t("presentation.zoomGrid.close") } });
	setIcon(x, "x");
	press(x, () => host.close());

	const title = (key: Key, info?: Key) => {
		el.createDiv({ cls: "opc-zg-panel-title", text: t(key) });
		if (info) el.createDiv({ cls: "opc-zg-panel-info", text: t(info) });
	};
	const change = (patch: Partial<ZoomGridOptions>) => host.set(patch);
	/** Choices one under another, each with its icon. */
	const choices = (items: { id: string; icon: string; key: Key; on: boolean; patch: Partial<ZoomGridOptions> }[]) => {
		const box = el.createDiv({ cls: "opc-zg-panel-choices" });
		for (const it of items) {
			const b = box.createEl("button", { cls: "opc-zg-choice", attr: { "data-choice": it.id, "aria-pressed": String(it.on) } });
			b.toggleClass("is-active", it.on);
			setIcon(b.createSpan({ cls: "opc-zg-choice-icon" }), it.icon);
			b.createSpan({ text: t(it.key) });
			press(b, () => change(it.patch));
		}
	};
	const slider = (id: "line" | "groupLine" | "per" | "threshold", key: Key, step: number, show: (v: number) => string) => {
		const [min, max] = ZG_LIMITS[id];
		const row = el.createDiv({ cls: "opc-zg-panel-slider" });
		const name = row.createDiv({ cls: "opc-zg-panel-label" });
		name.createSpan({ text: t(key) });
		const val = name.createSpan({ cls: "opc-zg-panel-value", text: show(z[id]) });
		const input = row.createEl("input", { type: "range", attr: { "data-choice": id, min: String(min), max: String(max), step: String(step), "aria-label": t(key) } });
		input.value = String(z[id]);
		input.addEventListener("input", () => val.setText(show(Number(input.value))));
		input.addEventListener("change", () => change({ [id]: Number(input.value) }));
	};

	title("presentation.zoomGrid.mode", "presentation.zoomGrid.mode.info");
	choices([
		{ id: "reveal-zoom", icon: "zoom-in", key: "presentation.zoomGrid.reveal.zoom", on: z.reveal === "zoom", patch: { reveal: "zoom" } },
		{ id: "reveal-icon", icon: "layout-grid", key: "presentation.zoomGrid.reveal.icon", on: z.reveal === "icon", patch: { reveal: "icon" } },
		{ id: "reveal-inline", icon: "panel-bottom", key: "presentation.zoomGrid.reveal.inline", on: z.reveal === "inline", patch: { reveal: "inline" } },
		{ id: "tap", icon: "pointer", key: "presentation.zoomGrid.tapOn", on: z.tap && z.reveal === "icon", patch: z.tap && z.reveal === "icon" ? { tap: false } : { tap: true, reveal: "icon" } },
	]);
	if (z.reveal !== "icon") {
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
	title("presentation.zoomGrid.cards");
	choices([
		{ id: "actual", icon: "scan", key: "presentation.zoomGrid.real", on: z.actualSize, patch: { actualSize: true } },
		{ id: "fit", icon: "wrap-text", key: "presentation.zoomGrid.fit", on: !z.actualSize, patch: { actualSize: false } },
	]);
	title("presentation.zoomGrid.lines");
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
		{ id: "frames", icon: "square-dashed", key: "presentation.zoomGrid.frames", on: z.groupLook === "frames", patch: { groupLook: "frames" } },
		{ id: "fill", icon: "paint-bucket", key: "presentation.zoomGrid.fill", on: z.groupLook === "colors" && z.paint === "fill", patch: { groupLook: "colors", paint: "fill" } },
		{ id: "text", icon: "baseline", key: "presentation.zoomGrid.text", on: z.groupLook === "colors" && z.paint === "text", patch: { groupLook: "colors", paint: "text" } },
	]);
	if (z.groupLook === "frames") slider("groupLine", "presentation.zoomGrid.groupLine", 1, (v) => `${v} px`);
	title("presentation.zoomGrid.arrange", "presentation.zoomGrid.order.desc");
	choices([
		{ id: "rows", icon: "rows-3", key: "presentation.zoomGrid.order.rows", on: z.order === "rows", patch: { order: "rows" } },
		{ id: "columns", icon: "columns-3", key: "presentation.zoomGrid.order.columns", on: z.order === "columns", patch: { order: "columns" } },
	]);
	if (z.order === "columns") slider("per", "presentation.zoomGrid.perColumn", 1, String);
	el.scrollTop = top;
}

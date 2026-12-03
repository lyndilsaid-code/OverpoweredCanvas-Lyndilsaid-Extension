import { defineModule } from "../../core/module";
import { BORDER_STYLES, type BorderStyle } from "../../data/schema";
import type { I18nKey } from "../../i18n";
import { showPicker } from "../../ui/picker";
import { common, mutate, onlyNodes } from "../shared";

const preview = (style: BorderStyle) => {
	const dash = style === "dotted" ? "1 3" : style === "dashed" ? "5 3" : "";
	const stroke = style === "none" ? "var(--text-faint)" : "currentColor";
	const opacity = style === "none" ? "0.4" : "1";
	return `<svg viewBox="0 0 22 16" width="22" height="16"><rect x="2" y="2" width="18" height="12" rx="2" fill="none" stroke="${stroke}" stroke-opacity="${opacity}" stroke-width="1.6" stroke-linecap="round" ${dash ? `stroke-dasharray="${dash}"` : ""}/></svg>`;
};

/** Border thicknesses offered (px). */
export const BORDER_WIDTHS = [1, 2, 3, 4, 6, 8, 10, 12, 16, 24];

/**
 * A stored border color as CSS: a canvas color slot or "#rrggbb". Themes give a slot either as an
 * "r, g, b" triple (Obsidian's own) or as a whole color: `rgb()` around a whole color is no color
 * at all (backgrounds showed nothing and text took the "light background" color), so the theme's
 * value decides.
 */
export function borderCss(color: string): string {
	if (!/^\d+$/.test(color)) return color;
	const value = getComputedStyle(activeDocument.body).getPropertyValue(`--canvas-color-${color}`).trim();
	return !value || /^\d+(\.\d+)?\s*,?\s+\d|^\d+(\.\d+)?\s*,/.test(value) ? `rgb(var(--canvas-color-${color}))` : `var(--canvas-color-${color})`;
}

/** A stored background ("fill") as CSS: a canvas color slot or "#rrggbb". */
export const fillCss = borderCss;

/**
 * Whether text on this background must be light: the color as the page resolves it (theme
 * variables included), by its luminance. Null when it can't be read.
 */
export function darkBackground(doc: Document, css: string): boolean | null {
	const probe = doc.body.createSpan();
	probe.style.color = css;
	probe.style.display = "none";
	const rgb = /rgba?\((\d+(?:\.\d+)?)[ ,]+(\d+(?:\.\d+)?)[ ,]+(\d+(?:\.\d+)?)/.exec(getComputedStyle(probe).color);
	probe.remove();
	if (!rgb) return null;
	const lin = (v: string) => {
		const c = Number(v) / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	};
	const l = 0.2126 * lin(rgb[1]!) + 0.7152 * lin(rgb[2]!) + 0.0722 * lin(rgb[3]!);
	return l < 0.4;
}

/** The picker of background colors: none, the six canvas colors, and the theme's extra ones. */
const FILL_SLOTS = ["1", "2", "3", "4", "5", "6"];
const swatch = (css: string) => `<svg viewBox="0 0 22 16" width="22" height="16"><rect x="2" y="2" width="18" height="12" rx="3" fill="${css}" stroke="currentColor" stroke-opacity="0.3"/></svg>`;

/** Solid / dotted / dashed / invisible borders on any node, groups included; and backgrounds. */
export const nodeBordersModule = defineModule({
	id: "node-borders",
	name: "nodeBorders.name",
	description: "nodeBorders.desc",
	group: "nodes",
	defaultEnabled: true,
	defaultSettings: {},
	overlapsWith: ["advanced-canvas"],

	enable(ctx) {
		ctx.decorateNodes({
			apply: (node, extra) => {
				if (extra.border) node.nodeEl.setAttribute("data-opc-border", extra.border);
				else node.nodeEl.removeAttribute("data-opc-border");
				// Its own thickness and color (the grid's lasso menu, the border picker).
				node.nodeEl.toggleClass("opc-has-border-width", extra.borderWidth !== undefined);
				node.nodeEl.toggleClass("opc-has-border-color", !!extra.borderColor);
				if (extra.borderWidth !== undefined) node.nodeEl.style.setProperty("--opc-border-width", `${extra.borderWidth}px`);
				else node.nodeEl.style.removeProperty("--opc-border-width");
				if (extra.borderColor) node.nodeEl.style.setProperty("--opc-border-color", borderCss(extra.borderColor));
				else node.nodeEl.style.removeProperty("--opc-border-color");
				// Its background, apart from its color (the border), with text that stays readable.
				node.nodeEl.toggleClass("opc-has-fill", !!extra.background);
				if (extra.background) {
					const css = fillCss(extra.background);
					node.nodeEl.style.setProperty("--opc-fill", css);
					const dark = darkBackground(node.nodeEl.doc, css);
					node.nodeEl.toggleClass("opc-fill-dark", dark === true);
					node.nodeEl.toggleClass("opc-fill-light", dark === false);
				} else {
					node.nodeEl.style.removeProperty("--opc-fill");
					node.nodeEl.removeClass("opc-fill-dark", "opc-fill-light");
				}
			},
			clear: (node) => {
				node.nodeEl.removeAttribute("data-opc-border");
				node.nodeEl.removeClass("opc-has-border-width", "opc-has-border-color", "opc-has-fill", "opc-fill-dark", "opc-fill-light");
				node.nodeEl.style.removeProperty("--opc-border-width");
				node.nodeEl.style.removeProperty("--opc-border-color");
				node.nodeEl.style.removeProperty("--opc-fill");
			},
		});

		ctx.addMenuButton({
			id: "border",
			icon: "square-dashed",
			tooltip: () => ctx.t("nodeBorders.button"),
			order: 11,
			isVisible: (selection) => !!onlyNodes(selection) && onlyNodes(selection)!.every((n) => !["guide", "ink"].includes(ctx.data.node(n).get().kind ?? "")),
			onClick: ({ canvas, selection, buttonEl }) => {
				const nodes = onlyNodes(selection) ?? [];
				const current = common(nodes, (n) => ctx.data.node(n).get().border ?? "solid");
				const width = common(nodes, (n) => ctx.data.node(n).get().borderWidth);
				const line = (px: number) => `<svg viewBox="0 0 22 16" width="22" height="16"><line x1="2" y1="8" x2="20" y2="8" stroke="currentColor" stroke-width="${Math.min(12, px)}"/></svg>`;
				showPicker(
					buttonEl,
					[
						{ items: BORDER_STYLES.map((style) => ({ id: style, label: ctx.t(`nodeBorders.${style}` as I18nKey), svg: preview(style), active: current === style })), columns: 4 },
						{
							items: [
								{ id: "w:", label: ctx.t("nodeBorders.widthDefault"), svg: line(1), active: width === undefined },
								...BORDER_WIDTHS.map((px) => ({ id: `w:${px}`, label: ctx.t("nodeBorders.width", { px }), svg: line(px), active: width === px })),
							],
							columns: 4,
						},
					],
					(id) =>
						mutate(ctx, canvas, () => {
							if (id.startsWith("w:")) {
								const px = id.slice(2) ? Number(id.slice(2)) : undefined;
								for (const node of nodes) ctx.data.node(node).set({ borderWidth: px });
							} else for (const node of nodes) ctx.data.node(node).set({ border: id as BorderStyle });
						}),
				);
			},
		});
	
		// The background of cards, apart from their color (which colors the border).
		ctx.addMenuButton({
			id: "fill",
			icon: "paint-bucket",
			tooltip: () => ctx.t("nodeBorders.fill"),
			order: 12,
			isVisible: (selection) => !!onlyNodes(selection) && onlyNodes(selection)!.every((n) => !["guide", "ink"].includes(ctx.data.node(n).get().kind ?? "")),
			onClick: ({ canvas, selection, buttonEl }) => {
				const nodes = onlyNodes(selection) ?? [];
				const current = common(nodes, (n) => ctx.data.node(n).get().background ?? "");
				showPicker(
					buttonEl,
					[
						{
							items: [
								{ id: "", label: ctx.t("nodeBorders.fillNone"), svg: swatch("transparent"), active: current === "" },
								...FILL_SLOTS.map((slot) => ({ id: slot, label: ctx.t("nodeBorders.fillColor", { n: slot }), svg: swatch(borderCss(slot)), active: current === slot })),
								{ id: "card", label: ctx.t("nodeBorders.fillFromColor"), svg: swatch("currentColor"), active: false },
							],
							columns: 4,
						},
					],
					(id) =>
						mutate(ctx, canvas, () => {
							for (const node of nodes) {
								const fill = id === "card" ? node.color || undefined : id || undefined;
								ctx.data.node(node).set({ background: fill });
							}
						}),
				);
			},
		});

		// Cards colored before backgrounds existed: their color also becomes their background.
		ctx.addCommand({
			id: "fill-from-color",
			name: ctx.t("nodeBorders.fillAll"),
			icon: "paint-bucket",
			checkCallback: (checking) => {
				const canvas = ctx.activeCanvas();
				if (!canvas || canvas.readonly) return false;
				const nodes = [...canvas.nodes.values()].filter((n) => n.color && !ctx.data.node(n).get().background);
				if (!nodes.length) return false;
				if (!checking)
					mutate(ctx, canvas, () => {
						for (const node of nodes) ctx.data.node(node).set({ background: node.color });
					});
				return true;
			},
		});
	},
});

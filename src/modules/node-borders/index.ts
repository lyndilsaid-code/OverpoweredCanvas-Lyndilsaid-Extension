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

/** A stored border color as CSS: a canvas color slot or "#rrggbb". */
export function borderCss(color: string): string {
	return /^\d+$/.test(color) ? `rgb(var(--canvas-color-${color}))` : color;
}

/** Solid / dotted / dashed / invisible borders on any node, groups included. */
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
			},
			clear: (node) => {
				node.nodeEl.removeAttribute("data-opc-border");
				node.nodeEl.removeClass("opc-has-border-width", "opc-has-border-color");
				node.nodeEl.style.removeProperty("--opc-border-width");
				node.nodeEl.style.removeProperty("--opc-border-color");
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
	},
});

import { levelBackgrounds } from "./level-colors";
import { nodeType } from "../shared";
import { autoResizeHost } from "../auto-resize/api";
import { Setting } from "obsidian";
import { defineModule } from "../../core/module";
import { BORDER_STYLES, type BorderStyle } from "../../data/schema";
import type { I18nKey } from "../../i18n";
import { showPicker } from "../../ui/picker";
import { isEdge, isNode } from "../../core/canvas-ui";
import type { CanvasItemLike, CanvasLike } from "../../internals/types";
import { common, mutate } from "../shared";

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
	// Measured on a stand-in card (a custom palette or a theme may give a slot only to a card that has
	// that color, not to the page): without it a border in such a color was invalid and showed white.
	const measured = measuredSlots.get(color);
	if (measured) return measured;
	const value = getComputedStyle(activeDocument.body).getPropertyValue(`--canvas-color-${color}`).trim();
	return !value || /^\d+(\.\d+)?\s*,?\s+\d|^\d+(\.\d+)?\s*,/.test(value) ? `rgb(var(--canvas-color-${color}))` : `var(--canvas-color-${color})`;
}

/** Each color slot as a concrete CSS color, measured on a stand-in card (see measureSlots). */
const measuredSlots = new Map<string, string>();

/** The color slots a card can have (Obsidian's 6 and the custom palette's). */
const MAX_COLOR_SLOT = 32;

/**
 * A color slot as a CSS color for a card's border: the card's `--canvas-color` (or the slot's own
 * variable), wrapped in `rgb()` only when it is an "r, g, b" triple. Null when the slot has no color.
 */
export function slotColor(cardValue: string, slotValue: string): string | null {
	const raw = cardValue || slotValue;
	if (!raw) return null;
	if (/[;{}<>]/.test(raw)) return null;
	return isTriple(raw) ? `rgb(${raw})` : raw;
}

/** A stored background ("fill") as CSS: a canvas color slot or "#rrggbb". */
export const fillCss = borderCss;

/** A value of a theme's color variable is an "r, g, b" triple (Obsidian's own), not a whole color. */
function isTriple(value: string): boolean {
	return /^\d+(\.\d+)?\s*,?\s+\d|^\d+(\.\d+)?\s*,/.test(value);
}

/**
 * A stored color as a concrete CSS color, read where the card is: a theme, a snippet or the canvas
 * itself can give the color slots other values there than on the page's body (a whole color on the
 * body but a triple on the board made the background "no color at all" while the text took the
 * color for a dark background).
 */
export function colorAt(el: Element | null | undefined, color: string): string {
	if (!/^\d+$/.test(color)) return color;
	const name = `--canvas-color-${color}`;
	const doc = el?.ownerDocument ?? activeDocument;
	const raw = (el?.isConnected ? getComputedStyle(el).getPropertyValue(name).trim() : "") || getComputedStyle(doc.body).getPropertyValue(name).trim();
	if (!raw) return `rgb(var(${name}))`;
	return isTriple(raw) ? `rgb(${raw})` : raw;
}

/**
 * Paints a card's background straight on its box (inline and important, so no theme or snippet
 * rule can cover it) and lets its content show it; `css` null takes it off.
 */
export function paintFill(nodeEl: HTMLElement, css: string | null): void {
	const box = nodeEl.querySelector<HTMLElement>(":scope > .canvas-node-container");
	if (!box) return;
	// A shaped card: its shape takes the color (styles.css), the box around it stays clear.
	if (nodeEl.hasAttribute("data-opc-shape")) css = null;
	// (The indented table, where the card is its cell, clears it with this variable: the cell has the color.)
	if (css) css = `var(--opc-cell-paint, ${css})`;
	if (css) box.style.setProperty("background-color", css, "important");
	else box.style.removeProperty("background-color");
	// The content gets the same color (a theme or snippet may paint that layer instead of the box),
	// the layers inside it none, so the color shows whichever layer a theme paints.
	const content = box.querySelector<HTMLElement>(":scope > .canvas-node-content");
	if (content) {
		if (css) content.style.setProperty("background-color", css, "important");
		else content.style.removeProperty("background-color");
	}
	for (const el of Array.from(box.querySelectorAll<HTMLElement>(":scope > .canvas-node-content > .markdown-embed-content, :scope > .canvas-node-content > .markdown-embed-content > .markdown-preview-view"))) {
		if (css) el.style.setProperty("background-color", "transparent", "important");
		else el.style.removeProperty("background-color");
	}
}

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

/**
 * What the backgrounds share with other modules: how opaque they are (settings, 10–100 %), and the
 * user's own colors (the Presentation module's "your colors", offered in every color menu).
 */
export const fillHost: { opacity: number; palette: () => readonly string[] } = { opacity: 100, palette: () => [] };

/** A background color at the opacity set for backgrounds. */
export function withFillOpacity(css: string): string {
	const pct = Math.round(fillHost.opacity);
	return pct >= 100 ? css : `color-mix(in srgb, ${css} ${pct}%, transparent)`;
}

/** Whether the text on a background must be light (null: the theme's text, also on a faint background). */
export function darkFill(doc: Document, css: string): boolean | null {
	return fillHost.opacity < 60 ? null : darkBackground(doc, css);
}

/** A card's background (or none), with text that stays readable on it. */
function paintNode(nodeEl: HTMLElement, fill: string | undefined, board: HTMLElement | undefined): void {
	nodeEl.toggleClass("opc-has-fill", !!fill);
	if (!fill) {
		nodeEl.style.removeProperty("--opc-bg-fill");
		nodeEl.removeClass("opc-fill-dark", "opc-fill-light");
		paintFill(nodeEl, null);
		return;
	}
	const solid = colorAt(nodeEl.isConnected ? nodeEl : board, fill);
	const css = withFillOpacity(solid);
	nodeEl.style.setProperty("--opc-bg-fill", css);
	paintFill(nodeEl, css);
	const dark = darkFill(nodeEl.doc, solid);
	nodeEl.toggleClass("opc-fill-dark", dark === true);
	nodeEl.toggleClass("opc-fill-light", dark === false);
}

interface NodeBordersSettings {
	/** How opaque backgrounds are, in percent (10–100). */
	fillOpacity: number;
	/** Card borders in the full color, the same tone as the arrows (Obsidian draws them a bit faded). */
	fullBorders: boolean;
	/** Backgrounds by hierarchy: off, the palette in turn, or a stable random pick. */
	levelColors: "off" | "order" | "random";
}

/** Solid / dotted / dashed / invisible borders on any node, groups included; and backgrounds. */
export const nodeBordersModule = defineModule({
	id: "node-borders",
	name: "nodeBorders.name",
	description: "nodeBorders.desc",
	group: "nodes",
	defaultEnabled: true,
	defaultSettings: { fillOpacity: 100, fullBorders: true, levelColors: "off" } as NodeBordersSettings,
	overlapsWith: ["advanced-canvas"],
	sanitizeSettings: (raw, defaults) => {
		const r = raw as Partial<NodeBordersSettings> | undefined;
		const v = Number(r?.fillOpacity);
		return {
			fillOpacity: Number.isFinite(v) ? Math.min(100, Math.max(10, Math.round(v))) : defaults.fillOpacity,
			fullBorders: typeof r?.fullBorders === "boolean" ? r.fullBorders : defaults.fullBorders,
			levelColors: (r?.levelColors === "order" || r?.levelColors === "random" ? r.levelColors : "off") as NodeBordersSettings["levelColors"],
		};
	},

	enable(ctx) {
		fillHost.opacity = ctx.settings.fillOpacity;
		ctx.register(() => (fillHost.opacity = 100));
		const body = activeDocument.body;
		body.toggleClass("opc-full-borders", ctx.settings.fullBorders);
		ctx.register(() => body.removeClass("opc-full-borders"));
		const repaint = () => {
			for (const canvas of ctx.canvases())
				for (const node of canvas.nodes.values()) {
					const fill = ctx.data.node(node).get().background;
					if (fill) paintNode(node.nodeEl, fill, canvas.wrapperEl);
				}
		};
		ctx.onSettingsChange((next, prev) => {
			body.toggleClass("opc-full-borders", next.fullBorders);
			if (next.fillOpacity === prev.fillOpacity) return;
			fillHost.opacity = next.fillOpacity;
			repaint();
		});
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
				// A color slot: measured again when the palette changes (and once at start, after this ran).
				if (extra.borderColor && /^\d+$/.test(extra.borderColor)) node.nodeEl.setAttribute("data-opc-border-slot", extra.borderColor);
				else node.nodeEl.removeAttribute("data-opc-border-slot");
				// Its background, apart from its color (the border), with text that stays readable.
				node.nodeEl.toggleClass("opc-has-fill", !!extra.background);
				paintNode(node.nodeEl, extra.background, node.canvas?.wrapperEl);
			},
			clear: (node) => {
				node.nodeEl.removeAttribute("data-opc-border");
				node.nodeEl.removeClass("opc-has-border-width", "opc-has-border-color", "opc-has-fill", "opc-fill-dark", "opc-fill-light");
				node.nodeEl.style.removeProperty("--opc-border-width");
				node.nodeEl.style.removeProperty("--opc-border-color");
				node.nodeEl.removeAttribute("data-opc-border-slot");
				node.nodeEl.style.removeProperty("--opc-bg-fill");
				paintFill(node.nodeEl, null);
			},
		});
		// Full-color borders: the color each color slot really has on a card, measured with a hidden
		// card, so a theme that gives the slots as whole colors (not "r, g, b") still gets them.
		const fullStyle = body.createEl("style", { attr: { id: "opc-full-borders-colors" } });
		ctx.register(() => fullStyle.remove());
		const measureSlots = () => {
			// A stand-in board (themes often set the colors on the board), outside every real one.
			const host = body.createDiv({ cls: "canvas-wrapper" });
			host.setCssStyles({ position: "absolute", visibility: "hidden", pointerEvents: "none", width: "0", height: "0", overflow: "hidden" });
			const probe = host.createDiv({ cls: "canvas canvas-node is-themed" });
			const rules: string[] = [];
			for (let i = 1; i <= MAX_COLOR_SLOT; i++) {
				probe.className = `canvas-node is-themed mod-canvas-color-${i}`;
				const css = slotColor(getComputedStyle(probe).getPropertyValue("--canvas-color").trim(), getComputedStyle(probe).getPropertyValue(`--canvas-color-${i}`).trim());
				if (css) measuredSlots.set(String(i), css);
				else measuredSlots.delete(String(i));
				if (css) rules.push(`body.opc-mod-node-borders.opc-full-borders .canvas-node.is-themed.mod-canvas-color-${i}:not(.opc-has-border-color) > .canvas-node-container { border-color: ${css}; }`);
			}
			host.remove();
			fullStyle.textContent = rules.join("\n");
			// Cards with a border in a color slot take the measured color.
			for (const el of Array.from(body.querySelectorAll<HTMLElement>(".canvas-node[data-opc-border-slot]"))) el.style.setProperty("--opc-border-color", borderCss(el.getAttribute("data-opc-border-slot") ?? ""));
		};
		measureSlots();
		ctx.app.workspace.onLayoutReady(measureSlots);
		ctx.onCanvas(() => {
			measureSlots();
		});
		// A theme or snippet that changes the colors: the backgrounds and the borders follow.
		ctx.registerEvent(
			ctx.app.workspace.on("css-change", () => {
				repaint();
				measureSlots();
			}),
		);

		// The cards a border or background applies to: with the lasso over everything, the arrows,
		// guides and ink picked with them are left out instead of hiding the buttons.
		// Groups only when nothing else is picked: "select all, thicker border" must not restyle the
		// group boxes (the grid's named groups lost their color and looked white).
		const styled = (selection: CanvasItemLike[]) => {
			const nodes = selection.filter(isNode).filter((n) => !["guide", "ink"].includes(ctx.data.node(n).get().kind ?? ""));
			const cards = nodes.filter((n) => nodeType(n) !== "group");
			return cards.length ? cards : nodes;
		};

		ctx.addMenuButton({
			id: "border",
			icon: "square-dashed",
			tooltip: () => ctx.t("nodeBorders.button"),
			order: 11,
			isVisible: (selection) => styled(selection).length > 0,
			onClick: ({ canvas, selection, buttonEl }) => {
				const nodes = styled(selection);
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
								// Picked together (the lasso over everything): the arrows take the same thickness.
								for (const edge of selection.filter(isEdge)) ctx.data.edge(edge).set({ width: px });
								// A thicker border leaves less room for the text: cards that fit their text fit again
								// (and the auto layout follows their new size).
								window.setTimeout(() => void autoResizeHost.api?.settle(canvas, nodes), 50);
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
			isVisible: (selection) => styled(selection).length > 0,
			onClick: ({ canvas, selection, buttonEl }) => {
				const nodes = styled(selection);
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
						// Your own colors (Presentations → your colors).
						...(fillHost.palette().length
							? [{ title: ctx.t("nodeBorders.fillOwn"), items: fillHost.palette().map((hex) => ({ id: hex, label: hex, svg: swatch(hex), active: current === hex })), columns: 6 }]
							: []),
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

		// Backgrounds by hierarchy: the children of a card share a background, each family its own.
		// A background picked by hand is never changed; the ones given here follow the map.
		const levelColor = (canvas: CanvasLike, mode: "order" | "random", history: boolean): number => {
			const cards = [...canvas.nodes.values()].filter((n) => nodeType(n) !== "group" && !["guide", "ink"].includes(ctx.data.node(n).get().kind ?? ""));
			const ids = new Set(cards.map((n) => n.id));
			const kidsOf = new Map<string, string[]>();
			const hasParent = new Set<string>();
			for (const e of canvas.edges.values()) {
				const a = e.from.node.id;
				const b = e.to.node.id;
				if (!ids.has(a) || !ids.has(b) || a === b) continue;
				kidsOf.set(a, [...(kidsOf.get(a) ?? []), b]);
				hasParent.add(b);
			}
			const at = (id: string) => {
				const n = canvas.nodes.get(id)!;
				return { id, x: n.x, y: n.y };
			};
			const roots = cards.filter((n) => !hasParent.has(n.id) && kidsOf.has(n.id)).map((n) => at(n.id));
			const palette = fillHost.palette().length ? [...fillHost.palette()] : ["1", "2", "3", "4", "5", "6"];
			const colors = levelBackgrounds(roots, (id) => (kidsOf.get(id) ?? []).map(at), palette, mode);
			let changed = 0;
			const write = () => {
				for (const n of cards) {
					const extra = ctx.data.node(n).get();
					const own = extra.background !== undefined && !extra.autoBackground;
					if (own) continue;
					const c = colors.get(n.id);
					if (c === extra.background) continue;
					ctx.data.node(n).set(c ? { background: c, autoBackground: true } : { background: undefined, autoBackground: undefined }, { history });
					changed++;
				}
			};
			if (history) mutate(ctx, canvas, write);
			else write();
			return changed;
		};
		ctx.addCommand({
			id: "level-backgrounds",
			name: ctx.t("nodeBorders.levelColors.cmd"),
			icon: "palette",
			checkCallback: (checking) => {
				const canvas = ctx.activeCanvas();
				if (!canvas || canvas.readonly) return false;
				if (!checking) levelColor(canvas, ctx.settings.levelColors === "random" ? "random" : "order", true);
				return true;
			},
		});
		// On: the map keeps its family colors as cards and connectors come and go.
		const timers = new WeakMap<CanvasLike, number>();
		const soon = (canvas: CanvasLike) => {
			const mode = ctx.settings.levelColors;
			if (mode === "off" || canvas.readonly) return;
			window.clearTimeout(timers.get(canvas));
			timers.set(
				canvas,
				window.setTimeout(() => levelColor(canvas, mode, false), 400),
			);
		};
		ctx.on("edge-added", (e) => soon(e.canvas));
		ctx.on("edge-removed", (e) => soon(e.canvas));
		ctx.on("data-load", (canvas) => soon(canvas));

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
	renderSettings(el, ctx) {
		new Setting(el)
			.setName(ctx.t("nodeBorders.fillOpacity.name"))
			.setDesc(ctx.t("nodeBorders.fillOpacity.desc"))
			.addSlider((s) => s.setLimits(10, 100, 5).setDynamicTooltip().setValue(ctx.settings.fillOpacity).onChange((v) => void ctx.updateSettings({ fillOpacity: v })));
		new Setting(el)
			.setName(ctx.t("nodeBorders.fullBorders.name"))
			.setDesc(ctx.t("nodeBorders.fullBorders.desc"))
			.addToggle((x) => x.setValue(ctx.settings.fullBorders).onChange((v) => void ctx.updateSettings({ fullBorders: v })));
		new Setting(el)
			.setName(ctx.t("nodeBorders.levelColors.name"))
			.setDesc(ctx.t("nodeBorders.levelColors.desc"))
			.addDropdown((d) =>
				d
					.addOption("off", ctx.t("nodeBorders.levelColors.off"))
					.addOption("order", ctx.t("nodeBorders.levelColors.order"))
					.addOption("random", ctx.t("nodeBorders.levelColors.random"))
					.setValue(ctx.settings.levelColors)
					.onChange((v) => void ctx.updateSettings({ levelColors: v as NodeBordersSettings["levelColors"] })),
			);
	},
});

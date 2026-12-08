/**
 * The menu of the cards picked in a view (grid or columns): cut, copy, paste next to a card or
 * inside it, background, border, text size, font, delete. One menu for both views, so they
 * behave the same (Lyndilsaid Extension).
 */
import { Menu, Notice } from "obsidian";
import type { ModuleContext } from "../../core/module";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { BORDER_STYLES, CARD_FONTS, TEXT_ALIGNS } from "../../data/schema";
import { FontPickerModal } from "../text-align/fonts";
import type { I18nKey } from "../../i18n";
import { FONT_ICONS } from "../text-align";
import { addSubmenu } from "../../ui/submenu";
import { BORDER_WIDTHS } from "../node-borders";
import { deleteCards, gridClip, pasteClip, styleCards, type CardLook } from "./grid-actions";
import { parentOf } from "../mindmap/tree";

export const COLOR_NAMES = { "1": "drawing.color.red", "2": "drawing.color.orange", "3": "drawing.color.yellow", "4": "drawing.color.green", "5": "drawing.color.blue", "6": "drawing.color.purple" } as const;
export const MAX_SLOT = 32;
export const TEXT_SIZES = [12, 14, 16, 20, 24, 32, 45, 60, 70];

/** Canvas colors 1–6 and a theme's extra colors 7–32, as CSS colors (read on each use: themes change). */
export function readPresets(doc: Document): Record<string, string> {
	const body = getComputedStyle(doc.body);
	const out: Record<string, string> = {};
	for (let i = 1; i <= MAX_SLOT; i++) {
		const v = body.getPropertyValue(`--canvas-color-${i}`).trim();
		if (v) out[String(i)] = /^\d+\s*,/.test(v) ? `rgb(${v})` : v;
	}
	return out;
}

export interface ColorChoice {
	value: string;
	title: string;
	css: string | null;
}

/** Every color offered: canvas colors, the theme's extra colors, your own colors. */
export function colorChoices(t: ModuleContext<object>["t"], presets: Record<string, string>, palette: readonly string[]): ColorChoice[] {
	const out: ColorChoice[] = (Object.keys(COLOR_NAMES) as (keyof typeof COLOR_NAMES)[]).map((slot) => ({ value: slot as string, title: t(COLOR_NAMES[slot]), css: presets[slot] ?? null }));
	for (let n = 7; n <= MAX_SLOT; n++) if (presets[String(n)]) out.push({ value: String(n), title: t("customColors.item", { n }), css: presets[String(n)]! });
	for (const hex of palette) out.push({ value: hex, title: hex, css: hex });
	return out;
}

/** A menu item showing its color as a dot. */
export function swatchItem(m: Menu, title: string, css: string | null, checked: boolean, run: () => void): void {
	m.addItem((i) => {
		i.setTitle(title).setIcon(css ? "circle" : "circle-dashed").setChecked(checked).onClick(run);
		const dom = (i as unknown as { dom?: HTMLElement }).dom;
		if (dom && css) {
			dom.addClass("opc-toc-swatch-item");
			dom.setCssProps({ "--opc-swatch": css });
		}
	});
}

/** The system's color picker; the color picked is kept among your own colors too (`keep`). */
export function pickColor(host: HTMLElement, current: string | undefined, keep: (hex: string) => void, done: (hex: string) => void): void {
	const input = host.createEl("input", { cls: "opc-toc-color-input", type: "color" });
	input.value = current && /^#[0-9a-f]{6}$/i.test(current) ? current : "#4dabf7";
	const finish = () => {
		input.remove();
		const hex = input.value.toLowerCase();
		if (!/^#[0-9a-f]{6}$/.test(hex)) return;
		keep(hex);
		done(hex);
	};
	input.addEventListener("change", finish, { once: true });
	input.addEventListener("blur", () => host.win.setTimeout(() => input.remove(), 1000), { once: true });
	input.click();
}

export interface CardMenuHost {
	ctx: ModuleContext<object>;
	canvas: CanvasLike;
	/** Where the color picker goes (the view). */
	el: HTMLElement;
	/** Your own colors. */
	palette(): readonly string[];
	/** Keeps a color picked among your own colors. */
	keepColor(hex: string): void;
	/** The card the pasted cards go next to belong to (null: the top of a page). */
	levelParent(target: CanvasNodeLike): CanvasNodeLike | null;
	/** Places pasted cards in the view, in the same undo step (the grid: in the target's group). */
	placePasted?(placed: CanvasNodeLike[], inside: boolean): void;
	/** The menu did something: drop the picks and draw again. */
	done(): void;
	/** Makes the picked cards a group where they are (the grid: a group, or a sub-group in theirs). */
	group?(ids: string[]): void;
	/** Items of the view's own, first in the menu (the infinite map: branch size, direction). */
	extra?(menu: Menu): void;
}

/** The menu of `target` and the cards `ids` picked with it. */
export function showCardMenu(host: CardMenuHost, ids: string[], target: CanvasNodeLike, x: number, y: number): void {
	const { ctx, canvas } = host;
	const t = ctx.t;
	if (!ids.length || canvas.readonly) return;
	const look = (patch: CardLook) => {
		if (!styleCards(ctx, canvas, ids, patch)) new Notice(t("presentation.columns.saveFailed"));
		host.done();
	};
	const choices = colorChoices(t, readPresets(host.el.doc), host.palette());
	const pick = (set: (hex: string) => void) => pickColor(host.el, undefined, (hex) => host.keepColor(hex), set);
	const menu = new Menu();
	const submenu = (title: string, icon: string, fill: (m: Menu) => void) => addSubmenu(menu, title, icon, fill, host.el.doc);
	const count = ids.length;
	if (host.extra) {
		host.extra(menu);
		menu.addSeparator();
	}
	menu.addItem((i) =>
		i
			.setTitle(t("presentation.toc.lasso.cut", { n: count }))
			.setIcon("scissors")
			.onClick(() => {
				gridClip.value = { canvas, ids, cut: true };
				host.done();
			}),
	);
	menu.addItem((i) =>
		i
			.setTitle(t("presentation.toc.lasso.copy", { n: count }))
			.setIcon("copy")
			.onClick(() => {
				gridClip.value = { canvas, ids, cut: false };
				host.done();
			}),
	);
	if (host.group && ids.length > 1)
		menu.addItem((i) =>
			i
				.setTitle(t("presentation.toc.lasso.group", { n: count }))
				.setIcon("group")
				.onClick(() => {
					host.group!(ids);
					host.done();
				}),
		);
	// Up one level: the cards leave the card above them and go next to it, after it (with their branches).
	const above = host.levelParent(target);
	if (above && !ids.includes(above.id)) {
		menu.addItem((i) =>
			i
				.setTitle(t("presentation.toc.lasso.levelUp", { n: count }))
				.setIcon("corner-left-up")
				.onClick(() => {
					const kept = gridClip.value;
					const edges = [...canvas.edges.values()].map((e) => ({ from: e.from.node.id, to: e.to.node.id }));
					const up = parentOf(edges, above.id);
					const upCard = up ? (canvas.nodes.get(up) ?? null) : null;
					const moved = pasteClip(ctx, canvas, { canvas, ids, cut: true }, above, false, upCard);
					gridClip.value = kept;
					if (!moved.length) new Notice(t("presentation.toc.lasso.cannotMove"));
					host.done();
				}),
		);
	}
	const clip = gridClip.value;
	if (clip && clip.canvas === canvas && clip.ids.some((id) => canvas.nodes.has(id))) {
		const paste = (inside: boolean) => {
			const place = host.placePasted ? (placed: CanvasNodeLike[]) => host.placePasted!(placed, inside) : undefined;
			if (!pasteClip(ctx, canvas, clip, target, inside, host.levelParent(target), place).length) new Notice(t("presentation.toc.lasso.cannotPaste"));
			host.done();
		};
		menu.addItem((i) => i.setTitle(t("presentation.toc.lasso.pasteNear")).setIcon("clipboard-paste").onClick(() => paste(false)));
		menu.addItem((i) => i.setTitle(t("presentation.toc.lasso.pasteInside")).setIcon("corner-down-right").onClick(() => paste(true)));
	}
	menu.addSeparator();
	submenu(t("presentation.toc.lasso.background"), "paint-bucket", (m) => {
		m.addItem((i) => i.setTitle(t("presentation.toc.lasso.none")).setIcon("circle-dashed").onClick(() => look({ background: null })));
		for (const c of choices) swatchItem(m, c.title, c.css, false, () => look({ background: c.value }));
		m.addItem((i) => i.setTitle(t("presentation.toc.style.pick")).setIcon("pipette").onClick(() => pick((hex) => look({ background: hex }))));
	});
	submenu(t("presentation.toc.lasso.border"), "square-dashed", (m) => {
		m.addItem((i) => i.setTitle(t("presentation.toc.lasso.default")).setIcon("square").onClick(() => look({ border: null })));
		for (const b of BORDER_STYLES) m.addItem((i) => i.setTitle(t(`presentation.toc.lasso.borderStyle.${b}`)).setIcon(b === "solid" ? "square" : b === "none" ? "square-dashed-bottom" : "square-dashed").onClick(() => look({ border: b })));
	});
	submenu(t("presentation.toc.lasso.borderWidth"), "minus", (m) => {
		m.addItem((i) => i.setTitle(t("presentation.toc.lasso.default")).setIcon("minus").onClick(() => look({ borderWidth: null })));
		for (const px of BORDER_WIDTHS) m.addItem((i) => i.setTitle(t("presentation.toc.style.width", { px })).setIcon("minus").onClick(() => look({ borderWidth: px })));
	});
	submenu(t("presentation.toc.lasso.borderColor"), "palette", (m) => {
		m.addItem((i) => i.setTitle(t("presentation.toc.lasso.default")).setIcon("circle-dashed").onClick(() => look({ borderColor: null })));
		for (const c of choices) swatchItem(m, c.title, c.css, false, () => look({ borderColor: c.value }));
		m.addItem((i) => i.setTitle(t("presentation.toc.style.pick")).setIcon("pipette").onClick(() => pick((hex) => look({ borderColor: hex }))));
	});
	submenu(t("presentation.toc.lasso.textSize"), "a-large-small", (m) => {
		m.addItem((i) => i.setTitle(t("presentation.toc.lasso.default")).setIcon("type").onClick(() => look({ fontSize: null })));
		for (const px of TEXT_SIZES) m.addItem((i) => i.setTitle(`${px} px`).setIcon("type").onClick(() => look({ fontSize: px })));
	});
	submenu(t("presentation.toc.lasso.font"), "pen-line", (m) => {
		m.addItem((i) => i.setTitle(t("presentation.toc.lasso.default")).setIcon("type").onClick(() => look({ font: null })));
		for (const f of CARD_FONTS) m.addItem((i) => i.setTitle(t(`textAlign.font.${f}` as I18nKey)).setIcon(FONT_ICONS[f]).onClick(() => look({ font: f })));
		m.addItem((i) =>
			i
				.setTitle(t("textAlign.font.other"))
				.setIcon("list")
				.onClick(() => new FontPickerModal(ctx.app, t, ctx.data.node(target).get().fontFamily, (fontFamily) => look({ fontFamily })).open()),
		);
	});
	submenu(t("textAlign.button"), "align-left", (m) => {
		for (const a of TEXT_ALIGNS) m.addItem((i) => i.setTitle(t(`textAlign.${a}` as I18nKey)).setIcon(a === "justify" ? "align-justify" : a === "center" ? "align-center" : a === "end" ? "align-right" : "align-left").onClick(() => look({ align: a === "start" ? null : a })));
	});
	menu.addSeparator();
	menu.addItem((i) => {
		i.setTitle(t("presentation.toc.lasso.delete", { n: count }))
			.setIcon("trash-2")
			.onClick(() => {
				if (!deleteCards(ctx, canvas, ids)) new Notice(t("presentation.columns.saveFailed"));
				host.done();
			});
		(i as unknown as { setWarning?(on: boolean): void }).setWarning?.(true);
	});
	menu.showAtPosition({ x, y }, host.el.doc);
}

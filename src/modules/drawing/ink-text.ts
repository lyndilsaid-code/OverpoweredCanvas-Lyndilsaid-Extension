/**
 * Handwriting stays on its words: a card written on remembers how wide its lines of text were, so a
 * border, a font or a style that changes later cannot break the lines elsewhere (29 Dec: circles and
 * underlines were left beside words that had moved to the next line). The width holds while the card
 * keeps its own width; "Text under the handwriting" in the card's menu puts older cards right.
 */
import type { Menu } from "obsidian";
import type { ModuleContext } from "../../core/module";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { addSubmenu } from "../../ui/submenu";
import { nodeType } from "../shared";
import { anchorOf } from "./anchors";
import type { DrawingSettings } from "./toolbar";

type Ctx = ModuleContext<DrawingSettings>;

export const inkTextHost: { menu: ((menu: Menu, canvas: CanvasLike, ids: string[], view: HTMLElement | null, done?: () => void) => void) | null } = { menu: null };

/** The card's width in its own content's units (a scaled card of the Infinite paper counts at its own size). */
const ownWidth = (ctx: Ctx, n: CanvasNodeLike) => n.width / (ctx.data.node(n).get().cardScale ?? 1);

const SIZER = ".markdown-embed-content > .markdown-preview-view > .markdown-preview-sizer";

/** The card's text as laid out where it shows: in `view` (a view over the board), else on the board. */
function sizerOf(node: CanvasNodeLike, view: HTMLElement | null): HTMLElement | null {
	const there = view?.querySelector<HTMLElement>(`[data-id="${CSS.escape(node.id)}"] ${SIZER}`);
	for (const el of [there, node.contentEl?.querySelector<HTMLElement>(SIZER)]) if (el && el.offsetWidth > 0 && el.textContent?.trim()) return el;
	return null;
}

/** Where the lines break: the same as long as every line holds the same words. */
function breaks(sizer: HTMLElement): string {
	const range = sizer.doc.createRange();
	range.selectNodeContents(sizer);
	const base = sizer.getBoundingClientRect();
	return Array.from(range.getClientRects(), (r) => `${Math.round(r.left - base.left)},${Math.round(r.top - base.top)},${Math.round(r.width)}`).join(" ");
}

/** The nearest text width, wider (1) or narrower (-1), at which the lines break elsewhere. */
export function nextBreak(sizer: HTMLElement, way: 1 | -1): number | null {
	const now = sizer.offsetWidth;
	const own = sizer.style.width;
	const was = breaks(sizer);
	try {
		for (let d = 2; d <= Math.max(60, now / 3); d += 2) {
			const w = now + way * d;
			if (w < 30) return null;
			sizer.style.width = `${w}px`;
			if (breaks(sizer) !== was) return w;
		}
		return null;
	} finally {
		sizer.style.width = own;
	}
}

export function enableInkText(ctx: Ctx): { drawnOn(canvas: CanvasLike, id: string, view: HTMLElement | null): void } {
	const apply = (node: CanvasNodeLike) => {
		const kept = ctx.data.node(node).get().inkText;
		const on = !!kept && Math.abs(kept.card - ownWidth(ctx, node)) < 1.5;
		node.nodeEl.toggleAttribute("data-opc-ink-text", on);
		if (on) node.nodeEl.style.setProperty("--opc-ink-text", `${kept.text}px`);
		else node.nodeEl.style.removeProperty("--opc-ink-text");
	};
	ctx.decorateNodes({
		apply,
		clear: (node) => {
			node.nodeEl.removeAttribute("data-opc-ink-text");
			node.nodeEl.style.removeProperty("--opc-ink-text");
		},
	});
	ctx.on("node-moved", (node) => {
		if (ctx.data.node(node).get().inkText) apply(node);
	});

	const change = (canvas: CanvasLike, ids: string[], view: HTMLElement | null, way: 1 | -1 | 0) => {
		let any = false;
		for (const id of ids) {
			const node = canvas.nodes.get(id);
			if (!node) continue;
			const sizer = way ? sizerOf(node, view) : null;
			const text = sizer ? nextBreak(sizer, way as 1 | -1) : null;
			if (way && text === null) continue;
			ctx.data.node(node).set({ inkText: text === null ? undefined : { card: ownWidth(ctx, node), text } });
			any = true;
		}
		if (any) canvas.requestSave();
	};
	const menu = (menu: Menu, canvas: CanvasLike, ids: string[], view: HTMLElement | null, done?: () => void) => {
		if (canvas.readonly) return;
		const inked = new Set([...canvas.nodes.values()].map((n) => anchorOf(ctx, n)).filter((a): a is string => !!a));
		const mine = ids.filter((id) => inked.has(id) && nodeType(canvas.nodes.get(id)!) === "text");
		if (!mine.length) return;
		addSubmenu(menu, ctx.t("drawing.inkText"), "wrap-text", (m) => {
			const item = (key: "wider" | "narrower" | "free", icon: string, way: 1 | -1 | 0) =>
				m.addItem((i) =>
					i
						.setTitle(ctx.t(`drawing.inkText.${key}`))
						.setIcon(icon)
						.onClick(() => {
							change(canvas, mine, view, way);
							done?.();
						}),
				);
			item("wider", "unfold-horizontal", 1);
			item("narrower", "fold-horizontal", -1);
			if (mine.some((id) => ctx.data.node(canvas.nodes.get(id)!).get().inkText)) item("free", "rotate-ccw", 0);
		}, (view ?? canvas.wrapperEl).doc);
	};
	inkTextHost.menu = menu;
	ctx.register(() => {
		if (inkTextHost.menu === menu) inkTextHost.menu = null;
	});
	return {
		drawnOn: (canvas, id, view) => {
			const node = canvas.nodes.get(id);
			if (!node || nodeType(node) !== "text") return;
			const card = ownWidth(ctx, node);
			const kept = ctx.data.node(node).get().inkText;
			if (kept && Math.abs(kept.card - card) < 1.5) return;
			const sizer = sizerOf(node, view);
			if (sizer) ctx.data.node(node).set({ inkText: { card, text: sizer.offsetWidth } });
		},
	};
}

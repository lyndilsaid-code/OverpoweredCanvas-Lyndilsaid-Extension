/**
 * A card that holds an infinite paper of its own (a page of the same canvas): a small picture of
 * that page, its cards, connectors and ink fitted into the card, drawn by the paper's own renderer.
 */
import type { ModuleContext } from "../../core/module";
import type { CanvasLike } from "../../internals/types";
import { carrierFrameIn } from "../drawing/carriers";
import { pagesHost } from "../pages/api";
import { nodeType } from "../shared";
import { canvasFont, drawPaper, type PaperCard, type PaperCarrier, type PaperEdge, type PaperTheme } from "./render";

/** Draws `page`'s paper into `el` (fitted, centred). */
export function drawPageThumb(ctx: ModuleContext<object>, canvas: CanvasLike, page: string, el: HTMLCanvasElement, w: number, h: number, theme: PaperTheme): void {
	const pages = pagesHost.api;
	if (!pages) return;
	const cards: PaperCard[] = [];
	const carriers: PaperCarrier[] = [];
	const shown = new Set<string>();
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const n of canvas.nodes.values()) {
		if (pages.pageOf(n) !== page) continue;
		const extra = ctx.data.node(n).get();
		const type = nodeType(n);
		if (extra.kind === "ink") {
			const strokes = extra.strokes ?? [];
			if (!strokes.length) continue;
			carriers.push({ id: n.id, frame: carrierFrameIn(n, extra, ""), strokes, box: { x: n.x, y: n.y, width: n.width, height: n.height }, zIndex: n.zIndex });
		} else {
			// The page's own way back (its first card, a link sign) is left out of the picture.
			if (extra.linkSign) continue;
			const text = type === "text" ? (n.text ?? "").replace(/[#>*_`~=[\]]+/g, "").trim() : "";
			cards.push({ id: n.id, x: n.x, y: n.y, w: n.width, h: n.height, fill: "", border: "", label: type === "file" ? (n.file?.basename ?? "") : "", group: type === "group", zIndex: n.zIndex, ...(text ? { text } : {}), ...(extra.cardScale ? { scale: extra.cardScale } : {}), ...(extra.fontSize ? { fontSize: extra.fontSize } : {}) });
			shown.add(n.id);
		}
		minX = Math.min(minX, n.x);
		minY = Math.min(minY, n.y);
		maxX = Math.max(maxX, n.x + n.width);
		maxY = Math.max(maxY, n.y + n.height);
	}
	const edges: PaperEdge[] = [];
	for (const e of canvas.edges.values()) {
		if (!shown.has(e.from.node.id) || !shown.has(e.to.node.id)) continue;
		edges.push({ from: e.from.node.id, to: e.to.node.id, fromSide: e.from.side, toSide: e.to.side, color: "", fromEnd: e.from.end === "arrow", toEnd: (e.to.end ?? "arrow") === "arrow", label: "" });
	}
	const g = el.getContext("2d");
	if (!g) return;
	const dpr = Math.min(2, window.devicePixelRatio || 1);
	el.width = Math.max(1, Math.round(w * dpr));
	el.height = Math.max(1, Math.round(h * dpr));
	const empty = !Number.isFinite(minX);
	const cw = empty ? 1 : Math.max(1, maxX - minX);
	const ch = empty ? 1 : Math.max(1, maxY - minY);
	const zoom = empty ? 1 : Math.min((w * 0.9) / cw, (h * 0.9) / ch, 4);
	drawPaper(g, w, h, dpr, { cx: empty ? 0 : minX + cw / 2, cy: empty ? 0 : minY + ch / 2, z: zoom }, cards, carriers, theme, [], undefined, {}, edges);
}

/** The paper's colors, read from the theme around `el`. */
export function themeOf(el: HTMLElement): PaperTheme {
	const s = getComputedStyle(el);
	const v = (name: string, fallback: string) => s.getPropertyValue(name).trim() || fallback;
	return {
		dark: el.doc.body.hasClass("theme-dark"),
		card: v("--background-primary-alt", "#f5f5f5"),
		border: v("--background-modifier-border", "#ccc"),
		text: v("--text-normal", "#222"),
		font: canvasFont(v("--font-text", "sans-serif"), el),
		page: v("--background-primary", "#fff"),
		accent: v("--interactive-accent", "#7c5cff"),
	};
}

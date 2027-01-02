import { isPrivatePage } from "../pages/api";
import { MarkdownRenderer, setIcon, type App, type Component } from "obsidian";
import type { ModuleContext } from "../../core/module";
import type { CropRect } from "../../data/schema";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { nodeText } from "../canvas-markdown/structure";
import { borderCss, colorAt, darkFill, withFillOpacity } from "../node-borders";
import { GrainSvg } from "../drawing/grain";
import { strokeD } from "../drawing/render";
import { typedSvg } from "../drawing/typed";
import { carrierFrame } from "../drawing/carriers";
import { familyCss } from "../text-align/fonts";
import { clampRect, isFull } from "../image-crop/crop";
import { IMAGE_EXTENSIONS, nodeType } from "../shared";

/** How a card is shown in a view of the map (the column view, the table of contents). */
export interface FaceOptions {
	/** At its size on the board, laid out exactly as there, with its ink. */
	actual: boolean;
	/** Text size of the view (px). */
	font: number;
	/** Text size of the board's cards (px): a card's own size scales from it. */
	canvasFont: number;
}

/**
 * Draws board cards in other views of the same map: text laid out by the board's own styles
 * (a replica of the card's elements), pictures and crops, the card's color and the ink drawn on
 * it, so a stroke shows on the same words in every view.
 */
/**
 * Pictures already shown in a view stay decoded in memory (the most recent ones), so the next
 * time a view draws them (every step through the columns draws the cards again) they show with
 * the cards instead of a moment later.
 */
const decoded = new Map<string, HTMLImageElement>();
const KEEP_DECODED = 60;
function keepDecoded(src: string): string {
	const known = decoded.get(src);
	if (known) {
		decoded.delete(src);
		decoded.set(src, known);
		return src;
	}
	const img = new Image();
	img.decoding = "async";
	img.src = src;
	void img.decode().catch(() => decoded.delete(src));
	decoded.set(src, img);
	while (decoded.size > KEEP_DECODED) decoded.delete(decoded.keys().next().value!);
	return src;
}

export class CardFaces {
	constructor(
		private readonly app: App,
		private readonly ctx: ModuleContext<object>,
		private readonly canvas: CanvasLike,
	) {}

	/**
	 * Fills `card` with `node`'s content. Returns what finishes rendering later (Markdown), if
	 * anything: heights are only known after it.
	 */
	fill(card: HTMLElement, node: CanvasNodeLike, opts: FaceOptions, component: Component): Promise<void> | null {
		const source = this.canvas.view.file?.path ?? "";
		// A group is its name: at its size on the board it would be a big empty box.
		const actual = opts.actual && nodeType(node) !== "group";
		card.toggleClass("is-actual", actual);
		this.colorCard(card, node);
		const text = nodeText(node.getData());
		const image = actual ? this.imageOf(node) : null;
		const cropped = actual ? null : this.croppedImageOf(node);
		let pending: Promise<void> | null = null;
		if (actual && nodeType(node) === "text") {
			// Laid out by the board's own styles, so handwriting lands on the same words.
			const sizer = this.textReplica(this.replica(card, node), node);
			pending = MarkdownRenderer.render(this.app, text, sizer, source, component).then(() => wrapBlocks(sizer));
		} else if (image) {
			const content = this.replica(card, node).createDiv({ cls: "canvas-node-content media-embed image-embed is-loaded" });
			content.createEl("img", { attr: { src: keepDecoded(image), draggable: "false", decoding: "sync" } });
		} else if (cropped) {
			// A cropped picture shows only its crop, at the view's width (like on the board).
			const view = card.createDiv({ cls: "opc-crop-view", attr: { "data-opc-crop": "" } });
			view.setCssProps({ "--opc-crop-x": String(cropped.crop.x), "--opc-crop-y": String(cropped.crop.y), "--opc-crop-w": String(cropped.crop.w), "--opc-crop-h": String(cropped.crop.h), "--opc-crop-ratio": String(node.width / Math.max(1, node.height)) });
			view.createEl("img", { attr: { src: keepDecoded(cropped.src), draggable: "false", decoding: "sync" } });
		} else if (!actual && this.isDrawing(node, text)) {
			// A card that is only a drawing: the drawing, at the view's width.
			card.addClass("is-drawing");
			this.drawInk(card, node, true);
		} else {
			const body = card.createDiv({ cls: "opc-columns-body markdown-preview-view markdown-rendered" });
			// The card's alignment and font, as on the board (see text-align/styles.css).
			const extra = this.ctx.data.node(node).get();
			if (extra.align) body.setAttribute("data-opc-align", extra.align);
			if (extra.fontFamily) {
				body.setAttribute("data-opc-font", "family");
				body.setCssProps({ "--opc-font-family": familyCss(extra.fontFamily) });
			} else if (extra.font) body.setAttribute("data-opc-font", extra.font);
			if (extra.fontWeight) {
				body.setAttribute("data-opc-weight", String(extra.fontWeight));
				body.setCssProps({ "--opc-font-weight": String(extra.fontWeight) });
			}
			pending = MarkdownRenderer.render(this.app, text, body, source, component);
		}
		if (actual) {
			const u = unscale(this.ctx, node);
			card.setCssProps({ "--opc-card-width": `${node.width * u}px`, "--opc-card-height": `${node.height * u}px` });
			this.drawInk(card, node);
		}
		// A card with its own text size keeps it, in proportion to the view's size.
		const own = this.ctx.data.node(node).get().fontSize;
		if (own && !actual) card.setCssStyles({ fontSize: `${Math.round((opts.font * own) / opts.canvasFont)}px` });
		return pending;
	}

	/** What a card's text looks like (font, size, alignment), as one text: the same as long as nothing of it changed. */
	looksOf(node: CanvasNodeLike): string {
		const { align, fontFamily, font, fontWeight, fontSize } = this.ctx.data.node(node).get();
		return JSON.stringify([align, fontFamily, font, fontWeight, fontSize]);
	}

	/** Text size of the canvas's cards, so a view reads like the board (its CSS classes too). */
	canvasFontSize(): number {
		const shown = [...this.canvas.nodes.values()].find((n) => n.nodeEl.isConnected && nodeType(n) === "text" && !n.nodeEl.hasAttribute("data-opc-font-size") && n.contentEl?.querySelector(".markdown-preview-view")?.isConnected);
		const el = shown?.contentEl?.querySelector<HTMLElement>(".markdown-preview-view");
		const read = (e: HTMLElement) => Number.parseFloat(getComputedStyle(e).fontSize);
		if (el) {
			const size = read(el);
			if (size > 0) return size;
		}
		// No card on screen: a hidden card-like element inside the board tells.
		const probe = this.canvas.canvasEl.createDiv({ cls: "canvas-node opc-columns-probe" });
		const view = probe.createDiv({ cls: "canvas-node-container" }).createDiv({ cls: "canvas-node-content markdown-embed" }).createDiv({ cls: "markdown-embed-content" }).createDiv({ cls: "markdown-preview-view markdown-rendered" });
		const size = read(view);
		probe.remove();
		return size > 0 ? size : 16;
	}

	/**
	 * A text card built like the board builds it (the same nested elements, classes, data
	 * attributes and color variables as its card there), so the board's styles, the theme's and
	 * other modules' (alignment, fonts, colors) lay its content out exactly as on the board.
	 * Returns its container, for the content.
	 */
	replica(card: HTMLElement, node: CanvasNodeLike): HTMLElement {
		card.addClass("is-replica");
		// Built from the board card's element: its decorations (own text size, font, alignment,
		// shape…) applied again first, in case the board has not drawn it yet or lost them (the
		// grid then showed small text and plain borders until it was drawn a few more times).
		this.ctx.redecorate(node);
		const src = node.nodeEl;
		const shell = card.createDiv({ cls: "opc-columns-replica" });
		for (const cls of Array.from(src.classList)) if (keepClass(cls)) shell.addClass(cls);
		shell.addClass("canvas-node");
		for (const attr of Array.from(src.attributes)) if (attr.name.startsWith("data-")) shell.setAttribute(attr.name, attr.value);
		const vars: Record<string, string> = {};
		for (let i = 0; i < src.style.length; i++) {
			const key = src.style.item(i);
			if (key.startsWith("--") && !key.startsWith("--canvas-node-")) vars[key] = src.style.getPropertyValue(key);
		}
		// Its color from the card itself, as the board marks it (a card the board has not drawn
		// yet has no color classes).
		const color = node.color ?? "";
		if (color) {
			shell.addClass("is-themed");
			if (/^\d+$/.test(color)) {
				for (const cls of Array.from(shell.classList)) if (cls.startsWith("mod-canvas-color-")) shell.removeClass(cls);
				shell.addClass(`mod-canvas-color-${color}`);
			} else if (!vars["--canvas-color"]) {
				const rgb = hexRgb(color);
				if (rgb) vars["--canvas-color"] = rgb;
			}
		}
		// A card made smaller or bigger in the Infinite paper (its scale): shown here at its own size,
		// text and border as written (11 Dec: scaled cards were narrow columns of big letters, and the
		// grid's frames looked thick around them).
		const u = unscale(this.ctx, node);
		if (u !== 1) {
			shell.removeClass("opc-card-scaled");
			delete vars["--opc-card-scale"];
		}
		shell.setCssProps({ ...vars, "--canvas-node-width": `${node.width * u}px`, "--canvas-node-height": `${node.height * u}px` });
		return shell.createDiv({ cls: "canvas-node-container" });
	}

	/** The reading view inside a replica's container; returns where the Markdown goes. */
	textReplica(container: HTMLElement, node: CanvasNodeLike): HTMLElement {
		const embed = container.createDiv({ cls: "canvas-node-content markdown-embed" }).createDiv({ cls: "markdown-embed-content" });
		const live = node.contentEl?.querySelector<HTMLElement>(".markdown-preview-view");
		const view = embed.createDiv({ cls: "markdown-preview-view markdown-rendered" });
		for (const cls of live ? Array.from(live.classList) : ["show-indentation-guide", "allow-fold-headings", "allow-fold-lists"]) if (cls !== "node-insert-event") view.addClass(cls);
		const sizer = view.createDiv({ cls: "markdown-preview-sizer markdown-preview-section" });
		sizer.createDiv({ cls: "markdown-preview-pusher" });
		return sizer;
	}

	/** The image of a cropped image card (Crop images is on), and its crop. */
	croppedImageOf(node: CanvasNodeLike): { src: string; crop: CropRect } | null {
		if (!this.ctx.inspect.activeModules().includes("image-crop")) return null;
		const crop = this.ctx.data.node(node).get().crop;
		if (!crop || isFull(crop)) return null;
		const src = this.imageOf(node);
		return src ? { src, crop: clampRect(crop) } : null;
	}

	/** The address of the image a file card shows, if it shows one. */
	imageOf(node: CanvasNodeLike): string | null {
		const data = node.getData();
		if (data.type !== "file" || typeof data.file !== "string" || data.subpath) return null;
		const file = this.app.vault.getFileByPath(data.file);
		return file && IMAGE_EXTENSIONS.has(file.extension.toLowerCase()) ? this.app.vault.getResourcePath(file) : null;
	}

	/** The card's canvas color (border and a tint of it behind the text), and its own border thickness and color. */
	colorCard(card: HTMLElement, node: CanvasNodeLike): void {
		const extra = this.ctx.data.node(node).get();
		if (extra.borderWidth !== undefined) card.setCssProps({ "--opc-card-border-width": `${extra.borderWidth}px` });
		if (extra.borderColor) card.setCssProps({ "--opc-card-border-color": borderCss(extra.borderColor) });
		card.toggleClass("has-border-width", extra.borderWidth !== undefined);
		card.toggleClass("has-border-color", !!extra.borderColor);
		// Its background, apart from its color (the border), with text that stays readable.
		card.toggleClass("has-fill", !!extra.background);
		if (extra.background) {
			// A concrete color, read where the card's own color slots are defined.
			const solid = colorAt(node.nodeEl?.isConnected ? node.nodeEl : card, extra.background);
			card.setCssProps({ "--opc-card-fill": withFillOpacity(solid) });
			const dark = darkFill(card.doc, solid);
			card.toggleClass("is-fill-dark", dark === true);
			card.toggleClass("is-fill-light", dark === false);
		}
		if (!node.color) return;
		// A card off screen on the board has no styles of its own: the theme's color for its slot.
		const slot = /^\d+$/.test(node.color) ? getComputedStyle(card.doc.body).getPropertyValue(`--canvas-color-${node.color}`).trim() : "";
		// The card's color itself first: the board updates its card's styles later, so right after a
		// change (the grid's Background) they still hold the old color.
		const color = slot || (node.color.startsWith("#") ? node.color : "") || getComputedStyle(node.nodeEl).getPropertyValue("--canvas-color").trim();
		if (!color) return;
		card.addClass("has-color");
		// A bare r, g, b triple (older themes) becomes a color.
		card.setCssProps({ "--opc-card-color": /^\d+\s*,\s*\d+\s*,\s*\d+$/.test(color) ? `rgb(${color})` : color });
	}

	/**
	 * The tint of a colored card behind its text, over any background a CSS snippet gives cards
	 * (a snippet's dark card background hid it, so a Background picked in the grid didn't show).
	 */
	tintBackground(card: HTMLElement): void {
		const fill = card.hasClass("has-fill");
		if (!fill && !card.hasClass("has-color")) return;
		// Its background when it has one; else a light tint of its color, as on the board.
		const tint = fill ? "var(--opc-card-fill)" : "color-mix(in srgb, var(--opc-card-color) 10%, var(--background-primary))";
		const container = card.querySelector<HTMLElement>(":scope > .opc-columns-replica > .canvas-node-container");
		(container ?? card).style.setProperty("background-color", `var(--opc-cell-paint, ${tint})`, "important");
		if (container) for (const el of Array.from(container.querySelectorAll<HTMLElement>(":scope > .canvas-node-content, :scope > .canvas-node-content > .markdown-embed-content"))) el.style.setProperty("background-color", "transparent", "important");
	}

	/** A text card with no text and ink on it (a card made for a drawing, or one only drawn on). */
	isDrawing(node: CanvasNodeLike, text: string): boolean {
		if (nodeType(node) !== "text" || text.trim()) return false;
		if (this.ctx.data.node(node).get().drawingCard) return true;
		return [...this.canvas.nodes.values()].some((n) => this.ctx.data.node(n).get().anchor === node.id);
	}

	/**
	 * Free ink lying mostly past a card's edge (a circle round its last word, 29 Dec): of no card by its
	 * middle, it was in no view but the board. It belongs to the card it covers most.
	 */
	private straysOver(ink: CanvasNodeLike, node: CanvasNodeLike): boolean {
		const over = (c: CanvasNodeLike) => Math.max(0, Math.min(c.x + c.width, ink.x + ink.width) - Math.max(c.x, ink.x)) * Math.max(0, Math.min(c.y + c.height, ink.y + ink.height) - Math.max(c.y, ink.y));
		const mine = over(node);
		if (mine < 0.1 * ink.width * ink.height) return false;
		const [cx, cy] = [ink.x + ink.width / 2, ink.y + ink.height / 2];
		for (const c of this.canvas.nodes.values()) {
			if (c === node || c === ink || nodeType(c) === "group" || this.ctx.data.node(c).get().kind === "ink") continue;
			if (cx >= c.x && cx <= c.x + c.width && cy >= c.y && cy <= c.y + c.height) return false;
			const other = over(c);
			if (other > mine || (other === mine && c.id < node.id)) return false;
		}
		return true;
	}

	/**
	 * Ink drawn on the card (stuck to it, or lying on it) at its place on the card. `fit`: the
	 * card's box scaled to the view's width instead (a drawing card shown smaller than on the board).
	 */
	drawInk(card: HTMLElement, node: CanvasNodeLike, fit = false): void {
		const carriers = [...this.canvas.nodes.values()].filter((n) => {
			if (nodeType(n) !== "text") return false;
			const extra = this.ctx.data.node(n).get();
			if (extra.kind !== "ink" || !extra.strokes?.length || isPrivatePage(extra.page)) return false;
			if (extra.anchor) return extra.anchor === node.id;
			const cx = n.x + n.width / 2;
			const cy = n.y + n.height / 2;
			if (cx >= node.x && cx <= node.x + node.width && cy >= node.y && cy <= node.y + node.height) return true;
			return this.straysOver(n, node);
		});
		if (!carriers.length) return;
		const frames = new Map(carriers.map((c) => [c, carrierFrame(c, this.ctx.data.node(c).get())]));
		// The card's own inner paper (drawn from inside it in the Infinite paper): seen only within the card.
		const inner = carriers.some((c) => this.ctx.data.node(c).get().innerOf === node.id);
		const out = inner ? [] : carriers;
		const minX = Math.min(node.x, ...out.map((c) => c.x));
		const minY = Math.min(node.y, ...out.map((c) => c.y));
		const maxX = Math.max(node.x + node.width, ...out.map((c) => c.x + c.width));
		const maxY = Math.max(node.y + node.height, ...out.map((c) => c.y + c.height));
		const svg = card.createSvg("svg", { cls: fit ? ["opc-columns-ink", "is-fit"] : "opc-columns-ink" });
		if (inner) svg.style.overflow = "hidden";
		// At the card's own size, as the card is shown (see unscale).
		const u = fit ? 1 : unscale(this.ctx, node);
		svg.setAttribute("viewBox", `0 0 ${maxX - minX} ${maxY - minY}`);
		svg.setAttribute("width", String((maxX - minX) * u));
		svg.setAttribute("height", String((maxY - minY) * u));
		svg.setCssProps({ "--opc-ink-left": `${(minX - node.x) * u}px`, "--opc-ink-top": `${(minY - node.y) * u}px` });
		for (const carrier of carriers) {
			const g = svg.createSvg("g");
			const f = frames.get(carrier)!;
			g.setAttribute("transform", `translate(${f.x - minX} ${f.y - minY})${f.s !== 1 ? ` scale(${f.s})` : ""}`);
			for (const s of this.ctx.data.node(carrier).get().strokes ?? []) {
				if (s.grain) {
					new GrainSvg(g).stroke(s);
					continue;
				}
				if (s.typed) {
					g.appendChild(typedSvg(g.ownerDocument, s));
					continue;
				}
				const path = g.createSvg("path");
				path.setAttribute("d", strokeD(s));
				path.setAttribute("fill", s.color);
				path.style.opacity = String(s.opacity ?? (s.tool === "highlighter" ? 0.35 : s.tool === "pencil" ? 0.85 : 1));
			}
		}
	}
}

/** How much bigger a card is shown than on the board: 1 / its Infinite paper scale (1 without one). */
export function unscale(ctx: { data: { node(n: CanvasNodeLike): { get(): { cardScale?: number } } } }, node: CanvasNodeLike): number {
	const k = ctx.data.node(node).get().cardScale;
	return k && k > 0 && Number.isFinite(k) ? 1 / k : 1;
}

/** Classes of a board card that describe it, not its state on the board (selected, hidden…). */
/** "#rrggbb" (or "#rgb") as the board's "r, g, b" color variable. */
function hexRgb(color: string): string | null {
	const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
	if (!m) return null;
	const hex = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join("") : m[1]!;
	return [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)).join(", ");
}

function keepClass(cls: string): boolean {
	if (cls === "canvas-node" || cls === "opc-walk-current" || cls === "opc-hl-open") return false;
	if (cls.startsWith("is-") && cls !== "is-themed") return false;
	return !/^opc-(hidden|page-hidden|layer-hidden)/.test(cls);
}

/**
 * Rendered Markdown made to look like the board's reading view of a card: each top-level block
 * in its own wrapper, list bullets and fold arrows as elements of their own (they take room).
 */
export function wrapBlocks(sizer: HTMLElement): void {
	const view = sizer.parentElement;
	const foldHeadings = !!view?.hasClass("allow-fold-headings");
	const foldLists = !!view?.hasClass("allow-fold-lists");
	for (const child of Array.from(sizer.children)) {
		if (child.hasClass("markdown-preview-pusher")) continue;
		const wrap = sizer.createDiv({ cls: `el-${child.tagName.toLowerCase()}` });
		sizer.insertBefore(wrap, child);
		wrap.appendChild(child);
		if (foldHeadings && /^H[1-6]$/.test(child.tagName)) child.prepend(foldArrow("heading-collapse-indicator"));
		// The reading view gives a table the direction of its first letter, and each cell its own.
		if (child.tagName === "TABLE") {
			wrap.setAttribute("dir", firstStrongDir(child.textContent ?? ""));
			for (const cell of Array.from(child.querySelectorAll("th, td"))) cell.setAttribute("dir", firstStrongDir(cell.textContent ?? ""));
		}
	}
	for (const ul of Array.from(sizer.querySelectorAll("ul"))) {
		ul.addClass("has-list-bullet");
		for (const li of Array.from(ul.children)) if (li.tagName === "LI" && !li.querySelector(":scope > .list-bullet")) li.prepend(createSpan({ cls: "list-bullet" }));
	}
	if (foldLists) for (const li of Array.from(sizer.querySelectorAll("li"))) if (li.querySelector(":scope > ul, :scope > ol")) li.prepend(foldArrow("list-collapse-indicator"));
}

const RTL_CHAR = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
const LETTER = /\p{L}/u;

/** The direction of the first letter in `text` (left-to-right when there is none). */
export function firstStrongDir(text: string): "ltr" | "rtl" {
	for (const ch of text) {
		if (RTL_CHAR.test(ch)) return "rtl";
		if (LETTER.test(ch)) return "ltr";
	}
	return "ltr";
}

function foldArrow(cls: string): HTMLElement {
	const span = createSpan({ cls: [cls, "collapse-indicator", "collapse-icon"] });
	setIcon(span, "right-triangle");
	return span;
}

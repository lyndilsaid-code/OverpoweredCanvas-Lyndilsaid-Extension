/**
 * Real cards in the Infinite paper: each card on screen is built like the board builds it (the
 * same elements, classes and color variables, so the board's, the theme's and other modules'
 * styles lay it out as there: formatted text, pictures, PDFs and notes shown inside), then placed
 * and scaled by the paper's camera. One engine at every zoom: the same card, however deep.
 *
 * A card is a real one while it is readable and the browser can still place it: from a few
 * pixels up to CARD_MAX_SCALE times its size. Smaller (or with too many on screen) and larger, the
 * paper's canvas draws it (render.ts): a box with its text, cut to the view.
 */
import type { ShownText } from "../auto-resize/api";
import { Component, MarkdownRenderer, type App } from "obsidian";
import type { ModuleContext } from "../../core/module";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { CardFaces, wrapBlocks } from "../presentation/card-face";
import { IMAGE_EXTENSIONS, nodeType } from "../shared";
import type { PaperCamera, PaperCard, TextLine } from "./render";
import { drawPageThumb, themeOf } from "./thumb";
import { pagesHost } from "../pages/api";

/** Screen px per card px past which the canvas draws the card instead (the text is then letters metres high). */
export const CARD_MAX_SCALE = 48;
/** Smallest card shown as a real card (screen px across). */
const CARD_MIN_PX = 28;
/** Text cards larger than this on screen (px) are drawn by the canvas (see sync). */
const CARD_MAX_PX = 2400;
/** Most real cards at once (the largest on screen first); the rest are drawn on the canvas. */
const CARD_MAX_COUNT = 160;
/** Real cards kept built while off screen, for coming back to them quickly. */
const KEEP_BUILT = 240;
/** Quiet time (no frame) before text lines are read, and the most time one reading slice takes. */
const READ_IDLE_MS = 160;
const READ_SLICE_MS = 12;

interface Item {
	el: HTMLElement;
	sig: string;
	/** The board's version its signature was checked at (checked again only after a change). */
	version: number;
	comp: Component;
	/** Last frame it was shown in. */
	seen: number;
	w: number;
	h: number;
	/** Its text's rendering is done (lines can be read). */
	ready?: boolean;
	/** Its text's lines as laid out (card px), and for which build and width. */
	lines?: TextLine[];
	linesKey?: string;
}

/** Where a card is on screen (view px) and its own size (card px: its content's layout size). */
export interface CardPlace {
	id: string;
	x: number;
	y: number;
	/** Screen px per card px. */
	k: number;
	w: number;
	h: number;
}

export class CardLayer {
	readonly el: HTMLElement;
	private readonly faces: CardFaces;
	private readonly items = new Map<string, Item>();
	private tick = 0;
	/** Cards shown as real cards in the last sync, and where. */
	places = new Map<string, CardPlace>();
	/** A card's text being edited: kept as it is until done. */
	frozen: string | null = null;
	/**
	 * Cards whose text lines are still to be read. Reading them makes the browser lay the page out
	 * and measure every word, so it is done when nothing moves, a few cards at a time, never in a
	 * pinch's frames (23 Dec: zooming a small map had frames of 50-100 ms on the iPad, one of 760 ms).
	 */
	private toRead = new Set<string>();
	private readTimer = 0;
	/** Lines were read: the paper is drawn again with them. */
	onLines: () => void = () => {};

	constructor(
		private readonly app: App,
		private readonly ctx: ModuleContext<object>,
		private readonly canvas: CanvasLike,
		parent: HTMLElement,
		before: Element | null,
	) {
		this.el = parent.createDiv({ cls: "opc-paper-cards" });
		if (before) parent.insertBefore(this.el, before);
		this.faces = new CardFaces(app, ctx, canvas);
	}

	/**
	 * Shows `cards` (in the camera's frame) on a view `w` × `h`; `board` gives each card's own
	 * size. Returns the cards shown as real cards (the canvas leaves them out).
	 */
	sync(cards: readonly PaperCard[], cam: PaperCamera, w: number, h: number, own: (id: string) => { w: number; h: number } | null, version: number): Set<string> {
		this.tick++;
		const z = cam.z;
		const want: { c: PaperCard; place: CardPlace; area: number; order: number }[] = [];
		const lookOnly: CardPlace[] = [];
		cards.forEach((c, order) => {
			if (c.group || c.link || c.bare) return;
			const x0 = (c.x - cam.cx) * z + w / 2;
			const y0 = (c.y - cam.cy) * z + h / 2;
			const sw = c.w * z;
			const sh = c.h * z;
			if (!(sw >= CARD_MIN_PX && sh >= CARD_MIN_PX / 2) || x0 > w || y0 > h || x0 + sw < 0 || y0 + sh < 0) return;
			const size = own(c.id);
			if (!size || size.w <= 0) return;
			const k = sw / size.w;
			if (!(k <= CARD_MAX_SCALE)) return;
			// A text card far bigger than the screen: the iPad stops painting a layer that large and the
			// text vanished (10 Dec). The canvas draws it at any size.
			if (c.text !== undefined && Math.max(sw, sh) > CARD_MAX_PX) {
				// Still built (hidden): the canvas reads the card's look from it.
				if (!this.items.has(c.id)) lookOnly.push({ id: c.id, x: x0, y: y0, k, w: size.w, h: size.h });
				return;
			}
			want.push({ c, place: { id: c.id, x: x0, y: y0, k, w: size.w, h: size.h }, area: Math.min(sw, w) * Math.min(sh, h), order });
		});
		if (want.length > CARD_MAX_COUNT) {
			want.sort((a, b) => b.area - a.area);
			want.length = CARD_MAX_COUNT;
			want.sort((a, b) => a.order - b.order);
		}
		const shown = new Set<string>();
		this.places = new Map();
		let prev: HTMLElement | null = null;
		for (const { c, place } of want) {
			const node = this.canvas.nodes.get(c.id);
			if (!node) continue;
			const item = this.item(node, place, version);
			item.seen = this.tick;
			const el = item.el;
			el.style.transform = `translate(${place.x}px, ${place.y}px) scale(${place.k})`;
			el.style.width = `${place.w}px`;
			el.style.height = `${place.h}px`;
			el.style.display = "";
			// The board's order (later cards over earlier ones).
			const next: Element | null = prev ? prev.nextElementSibling : this.el.firstElementChild;
			if (next !== el) this.el.insertBefore(el, next);
			prev = el;
			shown.add(c.id);
			this.places.set(c.id, place);
			if (item.linesKey !== `${item.sig}|${item.w}`) this.toRead.add(c.id);
		}
		for (const place of lookOnly.slice(0, 8)) {
			const node = this.canvas.nodes.get(place.id);
			if (!node) continue;
			const it = this.item(node, place, version);
			it.seen = this.tick - 1;
			it.el.style.display = "none";
			if (it.linesKey !== `${it.sig}|${it.w}`) this.toRead.add(place.id);
		}
		// Off screen: hidden, and the oldest let go.
		for (const item of this.items.values()) if (item.seen !== this.tick) item.el.style.display = "none";
		if (this.items.size > KEEP_BUILT) {
			const old = [...this.items].filter(([, it]) => it.seen !== this.tick).sort((a, b) => a[1].seen - b[1].seen);
			for (const [id] of old.slice(0, this.items.size - KEEP_BUILT)) this.drop(id);
		}
		this.readSoon();
		return shown;
	}

	/** Reads the waiting cards' lines once frames stop coming (each sync puts it off again). */
	private readSoon(): void {
		if (!this.toRead.size) return;
		window.clearTimeout(this.readTimer);
		this.readTimer = window.setTimeout(() => this.readWaiting(), READ_IDLE_MS);
	}

	/** Some waiting cards' lines, then the rest a moment later (the page stays free between). */
	readWaiting(all = false): void {
		this.readTimer = 0;
		const t0 = performance.now();
		let read = 0;
		for (const id of [...this.toRead]) {
			if (!all && read > 0 && performance.now() - t0 > READ_SLICE_MS) break;
			const it = this.items.get(id);
			if (!it) {
				this.toRead.delete(id);
				continue;
			}
			if (!it.ready) continue; // its text is still being rendered: read later
			this.toRead.delete(id);
			if (it.linesKey === `${it.sig}|${it.w}`) continue;
			const place = this.places.get(id);
			if (place && it.el.style.display !== "none") this.readLines(it, place.k);
			else {
				// Laid out unseen at its own size (not painted): its lines can be read from it.
				const keep = { t: it.el.style.transform, d: it.el.style.display };
				it.el.style.transform = "translate(-200000px, 0px) scale(1)";
				it.el.style.width = `${it.w}px`;
				it.el.style.height = `${it.h}px`;
				it.el.style.visibility = "hidden";
				it.el.style.display = "";
				this.readLines(it, 1);
				it.el.style.visibility = "";
				it.el.style.transform = keep.t;
				it.el.style.display = keep.d;
			}
			read++;
		}
		if (read) this.onLines();
		if ([...this.toRead].some((id) => this.items.get(id)?.ready)) this.readTimer = window.setTimeout(() => this.readWaiting(), 30);
		else if (this.toRead.size) this.readTimer = window.setTimeout(() => this.readWaiting(), READ_IDLE_MS);
	}

	/**
	 * The text of card `node` measured on its real card here, laid out at its own size `w` × `h`
	 * (as auto-resize measures the board's card), or null when it is not shown as a real card now.
	 */
	measure(node: CanvasNodeLike, w: number, h: number): ShownText | null {
		const it = this.items.get(node.id);
		if (!it?.ready || it.el.style.display === "none" || this.frozen === node.id) return null;
		this.syncAttrs(it.el, node);
		if (it.w !== w || it.h !== h) {
			it.w = w;
			it.h = h;
			it.el.style.width = `${w}px`;
			it.el.style.height = `${h}px`;
			this.sizeVars(it.el, { id: node.id, x: 0, y: 0, k: 1, w, h });
		}
		const view = it.el.querySelector<HTMLElement>(".markdown-embed-content > .markdown-preview-view");
		const sizer = view?.querySelector<HTMLElement>(":scope > .markdown-preview-sizer");
		const content = view?.closest<HTMLElement>(".canvas-node-content");
		if (!view || !sizer || !content || !sizer.textContent?.trim()) return null;
		const available = view.clientHeight;
		view.style.height = "1px";
		const needed = view.scrollHeight;
		view.style.height = "";
		const win = view.win;
		const outer = win.getComputedStyle(content);
		const inner = win.getComputedStyle(view);
		const room = content.clientWidth - parseFloat(outer.paddingLeft) - parseFloat(outer.paddingRight) - parseFloat(inner.paddingLeft) - parseFloat(inner.paddingRight);
		const wAvail = Math.min(sizer.offsetWidth, room);
		sizer.style.width = "max-content";
		const wNeed = sizer.offsetWidth;
		sizer.style.width = "";
		if (!(needed > 0) || !(wNeed > 0)) return null;
		return { height: { available, needed }, width: { available: wAvail, needed: wNeed } };
	}

	/** The board card's size-mode marks (grow sideways, wrap…) on the real card, as they are now. */
	private syncAttrs(el: HTMLElement, node: CanvasNodeLike): void {
		const shell = el.querySelector<HTMLElement>(":scope > .opc-columns-replica");
		if (!shell) return;
		for (const name of ["data-opc-auto-resize", "data-opc-auto-width", "data-opc-wrap"]) shell.toggleAttribute(name, node.nodeEl.hasAttribute(name));
	}

	/** A text card's lines as its real card lays them out (card px), once read. */
	linesOf(id: string): TextLine[] | undefined {
		return this.items.get(id)?.lines;
	}

	/**
	 * Reads where the card's text breaks into lines (each word's place on screen, `k` screen px per
	 * card px): the canvas then draws those same lines when the card is too big to be a real one.
	 */
	private readLines(it: Item, k: number): void {
		it.linesKey = `${it.sig}|${it.w}`;
		const root = it.el.querySelector<HTMLElement>(".markdown-preview-sizer, .markdown-rendered");
		if (!root || !(k > 0)) {
			it.lines = undefined;
			return;
		}
		const box = it.el.getBoundingClientRect();
		const doc = it.el.doc;
		const win = it.el.win;
		const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
		const range = doc.createRange();
		const lines: (TextLine & { bottom: number })[] = [];
		let words = 0;
		for (let n = walker.nextNode(); n && words < 4000; n = walker.nextNode()) {
			const text = n.nodeValue ?? "";
			const parent = n.parentElement;
			if (!parent || !text.trim()) continue;
			const cs = win.getComputedStyle(parent);
			if (cs.visibility === "hidden" || cs.display === "none") continue;
			const fs = parseFloat(cs.fontSize) || 16;
			const pre = `${cs.fontStyle === "normal" ? "" : cs.fontStyle} ${cs.fontWeight === "400" ? "" : cs.fontWeight}`.trim();
			const re = /\S+/g;
			for (let m = re.exec(text); m; m = re.exec(text)) {
				words++;
				range.setStart(n, m.index);
				range.setEnd(n, m.index + m[0].length);
				const r = range.getClientRects()[0];
				if (!r || !r.width) continue;
				const x = (r.left - box.left) / k;
				const y = (r.top - box.top) / k;
				const bottom = (r.bottom - box.top) / k;
				// Same line: overlapping the last line's height, to its right.
				const last = lines[lines.length - 1];
				if (last && y < last.bottom - 1 && x >= last.x) {
					const gap = n === undefined ? "" : " ";
					last.t += (last.t && !/\s$/.test(last.t) ? gap : "") + m[0];
					last.bottom = Math.max(last.bottom, bottom);
				} else lines.push({ t: m[0], x, y, bottom, fs, font: cs.fontFamily, pre, color: cs.color });
			}
		}
		it.lines = lines.length ? lines.map(({ bottom: _b, ...l }) => l) : undefined;
	}

	/** A card's box as last built here (its look can be read from it while the board has none). */
	boxOf(id: string): HTMLElement | null {
		return this.items.get(id)?.el.querySelector<HTMLElement>(".canvas-node-container") ?? null;
	}

	/** Builds a card again on its next showing (its text, file or look changed). */
	invalidate(id?: string): void {
		if (id === undefined) for (const it of this.items.values()) it.sig = "";
		else {
			const it = this.items.get(id);
			if (it) it.sig = "";
		}
	}

	/** The card element shown for `id`, if any. */
	elementOf(id: string): HTMLElement | null {
		const it = this.items.get(id);
		return it && it.el.style.display !== "none" ? it.el : null;
	}

	destroy(): void {
		window.clearTimeout(this.readTimer);
		for (const id of [...this.items.keys()]) this.drop(id);
		this.el.remove();
	}

	private drop(id: string): void {
		const it = this.items.get(id);
		if (!it) return;
		it.comp.unload();
		it.el.remove();
		this.items.delete(id);
	}

	private item(node: CanvasNodeLike, place: CardPlace, version: number): Item {
		let it = this.items.get(node.id);
		if (it && it.version === version && it.sig && it.w === place.w && it.h === place.h) return it;
		const sig = this.signature(node);
		if (it) {
			it.version = version;
			if (it.w !== place.w || it.h !== place.h) {
				// Resized: laid out again at the new size, not built again.
				it.w = place.w;
				it.h = place.h;
				this.sizeVars(it.el, place);
			}
		}
		if (it && (it.sig === sig || this.frozen === node.id)) {
			// Grow sideways / wrap marks change without the card changing: its lines wrap as on the board.
			this.syncAttrs(it.el, node);
			return it;
		}
		if (it) {
			it.comp.unload();
			it.el.empty();
		} else {
			const el = this.el.createDiv({ cls: "opc-paper-card", attr: { "data-id": node.id } });
			it = { el, sig, version, w: place.w, h: place.h, comp: new Component(), seen: this.tick };
			this.items.set(node.id, it);
		}
		it.sig = sig;
		it.comp = new Component();
		it.comp.load();
		this.build(it.el, node, place, it.comp);
		return it;
	}

	/** What the card shows: built again when it changes. */
	private signature(node: CanvasNodeLike): string {
		const data = node.getData() as { type?: string; text?: string; file?: string; subpath?: string; url?: string; color?: string };
		const extra = this.ctx.data.node(node).get();
		return [data.type, data.text ?? data.file ?? data.url ?? "", data.subpath ?? "", data.color ?? "", node.nodeEl.className, node.nodeEl.style.cssText.replace(/(?:transform|width|height|z-index)\s*:[^;]*;?/g, ""), JSON.stringify([extra.background, extra.borderWidth, extra.borderColor, extra.fontSize, extra.font, extra.fontFamily, extra.align, extra.crop])].join("\u0001");
	}

	private sizeVars(el: HTMLElement, place: CardPlace): void {
		el.setCssProps({ "--opc-card-width": `${place.w}px`, "--opc-card-height": `${place.h}px` });
		el.querySelector<HTMLElement>(":scope > .opc-columns-replica")?.setCssProps({ "--canvas-node-width": `${place.w}px`, "--canvas-node-height": `${place.h}px` });
	}

	/** The page a paper card opens ("" the main page), or null. */
	private innerPage(id: string): string | null {
		const pages = pagesHost.api;
		const link = pages?.links(this.canvas).find((l) => l.anchor === id);
		const root = link ? this.canvas.nodes.get(link.root) : undefined;
		return pages && root ? pages.pageOf(root) : null;
	}

	/** The card built like the board's (see CardFaces.replica), at its own size. */
	private build(el: HTMLElement, node: CanvasNodeLike, place: CardPlace, comp: Component): void {
		const source = this.canvas.view?.file?.path ?? "";
		const container = this.faces.replica(el, node);
		const shell = container.parentElement!;
		// Its own size: a card made deep in the zoom (cardScale) is laid out at its content's size here.
		shell.removeClass("opc-card-scaled");
		shell.style.removeProperty("--opc-card-scale");
		this.sizeVars(el, place);
		this.faces.colorCard(el, node);
		const data = node.getData() as { type?: string; text?: string; file?: string; subpath?: string; url?: string };
		const type = nodeType(node);
		// A card holding a paper of its own (a page of this canvas): a picture of that page.
		const inner = this.ctx.data.node(node).get().paperCard ? this.innerPage(node.id) : null;
		if (inner !== null) {
			shell.addClass("opc-paper-inner");
			const content = container.createDiv({ cls: "canvas-node-content opc-paper-inner-view" });
			const pic = content.createEl("canvas");
			drawPageThumb(this.ctx, this.canvas, inner, pic, place.w, place.h, themeOf(content));
			return;
		}
		if (type === "text") {
			const sizer = this.faces.textReplica(container, node);
			const item = this.items.get(node.id);
			if (item) item.ready = false;
			void MarkdownRenderer.render(this.app, data.text ?? "", sizer, source, comp).then(() => {
				wrapBlocks(sizer);
				const it = this.items.get(node.id);
				if (it && it.comp === comp) {
					it.ready = true;
					it.linesKey = undefined;
				}
			});
			return;
		}
		if (type === "file" && typeof data.file === "string") {
			const file = this.app.vault.getFileByPath(data.file);
			shell.createDiv({ cls: "canvas-node-label", text: file?.basename ?? data.file });
			if (file && IMAGE_EXTENSIONS.has(file.extension.toLowerCase()) && !data.subpath) {
				const content = container.createDiv({ cls: "canvas-node-content media-embed image-embed is-loaded" });
				content.createEl("img", { attr: { src: this.app.vault.getResourcePath(file), draggable: "false" } });
				return;
			}
			// Notes, PDFs and other files: Obsidian's own embed of the file.
			const view = container.createDiv({ cls: "canvas-node-content markdown-embed" }).createDiv({ cls: "markdown-embed-content" }).createDiv({ cls: "markdown-preview-view markdown-rendered" });
			void MarkdownRenderer.render(this.app, `![[${data.file}${data.subpath ?? ""}]]`, view, source, comp);
			return;
		}
		if (typeof data.url === "string") {
			const content = container.createDiv({ cls: "canvas-node-content opc-paper-card-link" });
			content.createEl("a", { cls: "external-link", text: data.url, attr: { href: data.url, target: "_blank", rel: "noopener" } });
		}
	}
}

import { logTrace } from "../../core/log";
/**
 * A PDF on screen (Lyndilsaid Extension), with Obsidian's own PDF.js: pages one below the other,
 * drawn when they come near the view, with a text layer for selecting words and a layer for the
 * highlights. Places are counted as PDF++ counts them (text items of the page and offsets in them;
 * areas in PDF units), so links work both ways with PDF++.
 */
import { loadPdfJs, type App, type TFile } from "obsidian";
import { pickNearSpan, snapToWords, textRects } from "./text-rects";
import { itemOf, type BookNote } from "./book-notes";
import { anchorPage, anchorRect, anchorRelay, anchorSelection, type Anchor } from "./links";
import { arrowColor, highlightFill, type SelectionPlace, type ShownHighlight, type Surface } from "./surface";
import { bodySize, titleKey, type FlowItem } from "./reflow";
import { tagsOf, type FlowTag, type MarkedItem, type TagNode } from "./reflow-order";
import { buildFlow, type FlowFigure, type FlowLook, type FlowLoss } from "./reflow-page";
import { arrowNear, makeArrowSvg, renderArrows, SQUARE, unionBox, type ArrowHit, type Box, type ShownArrow, type ShownSquare } from "./arrows";

interface PdfViewport {
	width: number;
	height: number;
	scale: number;
	transform: number[];
	convertToViewportPoint(x: number, y: number): [number, number];
	convertToPdfPoint(x: number, y: number): [number, number];
}
interface TextItem {
	str?: string;
	transform: number[];
	width: number;
	height: number;
	fontName: string;
	hasEOL?: boolean;
}
interface PdfPage {
	getViewport(opts: { scale: number }): PdfViewport;
	render(opts: { canvasContext: CanvasRenderingContext2D; viewport: PdfViewport; transform?: number[] }): { promise: Promise<void>; cancel(): void };
	commonObjs?: { has(id: string): boolean; get(id: string): { name?: string; bold?: boolean; black?: boolean; italic?: boolean } | null };
	getStructTree?(): Promise<TagNode | null>;
	getTextContent(opts?: { includeMarkedContent?: boolean }): Promise<{ items: TextItem[]; styles: Record<string, { fontFamily?: string; ascent?: number; descent?: number; vertical?: boolean }> }>;
}
interface OutlineNode {
	title: string;
	items?: OutlineNode[];
}
/** An open PDF (a window on a page shares the one of its book). */
export interface PdfDoc {
	numPages: number;
	getOutline?(): Promise<OutlineNode[] | null>;
	getPage(n: number): Promise<PdfPage>;
	destroy(): Promise<void>;
}

interface PageView {
	n: number;
	el: HTMLElement;
	textEl: HTMLElement;
	hlEl: HTMLElement;
	canvas: HTMLCanvasElement | null;
	/** Dark pages: the pictures of the page, copied over the inverted page as they are. */
	pictures: HTMLCanvasElement | null;
	viewport: PdfViewport | null;
	items: TextItem[] | null;
	spans: HTMLElement[];
	drawn: boolean;
	drawing: Promise<void> | null;
	/** Counts the times it was let go: a drawing begun before is not the one wanted any more. */
	turn: number;
	/** Its picture at the size before, stretched, until the new one is ready (never a white page). */
	old: HTMLCanvasElement | null;
	task: { cancel(): void } | null;
	/** Highlights drawn on it: key and box in page px. */
	boxes: { key: string; x: number; y: number; w: number; h: number }[];
	/** Notes between the lines that are on it now. */
	notes: HTMLElement[];
	/** Flowing: what of the printed page its text may not show. */
	loss?: FlowLoss;
	/** As flowing text: its figures, and how tall it was when last drawn. */
	figures: FlowFigure[];
	tall: number;
}

/** Names of slanted fonts (with the short endings TeX and older books use). */
/** A word kept in its place while the view changes: page, item, letter, and how far under the top. */
interface Held {
	n: number;
	i: number;
	c: number;
	dy: number;
}

const BOLD = /bold|black|heavy|demi|grass|[-,_ ](bd|hv|blk|b|bi)(it|ital|italic)?(mt|cn)?$|^([A-Z]{6}\+)?(CMBX|CMSSBX|SFBX|SFSX)/i;
const ITALIC = /Ital|ITAL|italic|[Oo]bliq|OBLIQ|[Ss]lant|[Kk]ursiv|[-,](It|IT|BI|BoldIt|Ita)\b|^([A-Z]{6}\+)?(CM(TI|BXTI|SL)\d|SFTI)/;

const mul = (a: number[], b: number[]) => [a[0]! * b[0]! + a[2]! * b[1]!, a[1]! * b[0]! + a[3]! * b[1]!, a[0]! * b[2]! + a[2]! * b[3]!, a[1]! * b[2]! + a[3]! * b[3]!, a[0]! * b[4]! + a[2]! * b[5]! + a[4]!, a[1]! * b[4]! + a[3]! * b[5]! + a[5]!];

/** Most pages kept drawn at once (an iPad has little memory for canvases). */
const KEEP_DRAWN = 10;
/**
 * Canvas memory: a page's picture never has more pixels than this (a page zoomed in is drawn a
 * little softer instead of failing), and the pages kept drawn share a budget. Ten sharp pages of
 * an iPad screen took ~300 MB, and the system slowed everything down to make room.
 */
const MAX_PAGE_PX = 12e6;
const DRAWN_BUDGET_PX = 40e6;
const GAP = 12;

/** Where PDF.js paints pictures on a page's canvas (its px), told as it draws. */
function watchPictures(ctx: CanvasRenderingContext2D): Box[] {
	const boxes: Box[] = [];
	const paint = ctx.drawImage;
	ctx.drawImage = function (this: CanvasRenderingContext2D, ...a: unknown[]) {
		try {
			const m = this.getTransform();
			const img = a[0] as { width: number; height: number };
			const [dx, dy, dw, dh] = (a.length >= 9 ? a.slice(5, 9) : a.length >= 5 ? a.slice(1, 5) : [a[1], a[2], img.width, img.height]) as number[];
			const pts = [[dx!, dy!], [dx! + dw!, dy!], [dx!, dy! + dh!], [dx! + dw!, dy! + dh!]].map(([x, y]) => [m.a * x! + m.c * y! + m.e, m.b * x! + m.d * y! + m.f] as const);
			const xs = pts.map((q) => q[0]);
			const ys = pts.map((q) => q[1]);
			const x = Math.floor(Math.min(...xs));
			const y = Math.floor(Math.min(...ys));
			boxes.push({ x, y, w: Math.ceil(Math.max(...xs)) - x, h: Math.ceil(Math.max(...ys)) - y });
		} catch {
			// A picture not found is taken for a part of the page.
		}
		return (paint as (...args: unknown[]) => void).apply(this, a);
	} as typeof ctx.drawImage;
	return boxes;
}

/** A place of the PDF: a point of a page, in PDF units. */
export interface PagePoint {
	page: number;
	x: number;
	y: number;
}

/**
 * A window on a part of the book (30 Dec) is a surface too, so words, highlights, arrows and tools
 * work in it as in the book. It holds a few pages only, at a scale of its own, and shares the
 * document that is open already.
 */
export interface WindowOptions {
	doc: PdfDoc;
	/** Its page; the ones beside it can be scrolled to. */
	page: number;
	/** Screen px per PDF unit. */
	scale: number;
	/** The sign of an arrow going out of sight, tapped. */
	jump(anchor: Anchor): void;
}

/** The PDF of a file, opened. */
export async function openPdf(app: App, file: TFile): Promise<PdfDoc> {
	const pdfjs = (await loadPdfJs()) as { getDocument(src: { data: Uint8Array }): { promise: Promise<PdfDoc> } };
	return pdfjs.getDocument({ data: new Uint8Array(await app.vault.readBinary(file)) }).promise;
}

export class PdfSurface implements Surface {
	readonly el: HTMLElement;
	private readonly pagesEl: HTMLElement;
	private doc: PdfDoc | null = null;
	private pages: PageView[] = [];
	/** The pages that can be scrolled to: all of them, but in a window. */
	private near: PageView[] = [];
	/** Counts the places asked of a window: only the last one is kept. */
	private placing = 0;
	private base = { width: 612, height: 792 };
	zoom = 1;
	/** Dark pages: light text on black, pictures as they are. */
	private dark = false;
	private scale = 1;
	/** Pages as flowing text, in this look (null: as they are printed). Places stay the same. */
	private flow: FlowLook | null = null;
	private flowBody = 0;
	private observer: IntersectionObserver | null = null;
	private shown: readonly ShownHighlight[] = [];
	private measure = document.createElement("canvas").getContext("2d");
	private destroyed = false;
	/** The highlighter is drawing (it sets the selection itself). */
	marking = false;
	private resizeObs: ResizeObserver;
	private lastWidth = 0;
	private sizeTimer = 0;
	/** Pages near the view, still to be drawn. */
	private readonly wanted = new Set<PageView>();
	private pumping = false;
	private cleanups: (() => void)[] = [];
	private lastRange: Range | null = null;
	/** Arrows between highlights (null while their button is off: nothing drawn, nothing done). */
	private arrows: readonly ShownArrow[] | null = null;
	private arrowSvg: SVGSVGElement | null = null;
	private arrowHits: ArrowHit[] = [];
	private arrowFrame = 0;
	/** First and last page whose arrows are drawn now. */
	private arrowRun: [number, number] = [0, 0];
	private squares: readonly ShownSquare[] = [];
	/** The squares drawn now, in the pages' px (to find one under the pen). */
	private squareBoxes: { key: string; box: Box }[] = [];
	onStatus: () => void = () => {};
	/** What to say on a flowing page that may not show everything (null: say nothing), and what its button does. */
	lossSign: { text: (l: FlowLoss) => string; button: string; press: () => void } | null = null;
	onAway: (book: string, anchor: Anchor) => void = () => {};

	constructor(
		private readonly app: App,
		private readonly file: TFile,
		parent: HTMLElement,
		private readonly win: WindowOptions | null = null,
	) {
		this.el = parent.createDiv({ cls: "opc-reader-scroll opc-pdf-scroll" });
		this.pagesEl = this.el.createDiv({ cls: "opc-pdf-pages" });
		// Once a frame at most: the place is worked out from the pages' positions.
		let statusFrame = 0;
		this.el.addEventListener(
			"scroll",
			() => {
				if (statusFrame) return;
				statusFrame = window.requestAnimationFrame(() => {
					statusFrame = 0;
					if (this.destroyed) return;
					if (this.arrows) {
						const n = this.currentPageNumber();
						if (n < this.arrowRun[0] || n > this.arrowRun[1]) this.arrowsSoon();
					}
					this.onStatus();
				});
			},
			{ passive: true },
		);
		for (const ev of ["wheel", "touchmove", "pointerdown"] as const) this.el.addEventListener(ev, () => (this.anchoring = null), { passive: true });
		this.watchTaps();
		// Selecting with the system: a point between the words stays near the last word instead of
		// running to the end of the page (the way PDF.js keeps its selections tidy).
		const onSelection = () => this.keepSelectionTidy();
		document.addEventListener("selectionchange", onSelection);
		this.cleanups.push(() => document.removeEventListener("selectionchange", onSelection));
		const up = () => this.endSelecting();
		window.addEventListener("pointerup", up);
		window.addEventListener("pointercancel", up);
		this.cleanups.push(() => {
			window.removeEventListener("pointerup", up);
			window.removeEventListener("pointercancel", up);
		});
		// Once the size is settled: full screen and the side bars change it in several steps, and each
		// one drew every page in sight again.
		this.resizeObs = new ResizeObserver(() => {
			window.clearTimeout(this.sizeTimer);
			this.sizeTimer = window.setTimeout(() => {
				const w = this.el.clientWidth;
				if (!this.destroyed && !this.win && this.doc && w && Math.abs(w - this.lastWidth) > 40) this.relayout();
			}, this.lastWidth ? 90 : 0);
		});
		this.resizeObs.observe(this.el);
	}

	async load(): Promise<void> {
		this.doc = this.win?.doc ?? (await openPdf(this.app, this.file));
		const at = this.win ? Math.min(this.doc.numPages, Math.max(1, this.win.page)) : 1;
		const first = await this.doc.getPage(at);
		if (this.destroyed) return;
		const vp = first.getViewport({ scale: 1 });
		this.base = { width: vp.width, height: vp.height };
		for (let n = 1; n <= this.doc.numPages; n++) {
			const el = createEl("div", { cls: "opc-pdf-page", attr: { "data-page": String(n) } });
			// A window has its page and the two beside it.
			if (!this.win || Math.abs(n - at) <= 1) this.pagesEl.appendChild(el);
			const textEl = el.createDiv({ cls: "opc-pdf-text" });
			textEl.addEventListener("pointerdown", () => textEl.addClass("is-selecting"));
			const hlEl = el.createDiv({ cls: "opc-reader-hl-layer" });
			this.pages.push({ n, el, textEl, hlEl, canvas: null, pictures: null, viewport: null, items: null, spans: [], drawn: false, drawing: null, turn: 0, old: null, task: null, boxes: [], notes: [], figures: [], tall: 0 });
		}
		this.near = this.win ? this.pages.slice(Math.max(0, at - 2), at + 1) : this.pages;
		this.observer = new IntersectionObserver((entries) => {
			for (const e of entries) {
				const p = this.pages[Number((e.target as HTMLElement).dataset.page) - 1]!;
				if (e.isIntersecting) this.wanted.add(p);
				else this.wanted.delete(p);
			}
			void this.pump();
		}, { root: this.el, rootMargin: this.win ? "0px" : "120% 0px" });
		for (const p of this.near) this.observer.observe(p.el);
		this.relayout();
	}

	/**
	 * Draws the pages near the view one at a time, the one being read first. (Pages passed over by a
	 * quick scroll are not drawn at all; all of them at once kept the screen waiting.)
	 */
	private async pump(): Promise<void> {
		if (this.pumping) return;
		this.pumping = true;
		try {
			while (this.wanted.size && !this.destroyed) {
				const at = this.currentPageNumber();
				let next: PageView | null = null;
				// The page at the top, the ones after it, then the ones before.
				const cost = (p: PageView) => (p.n >= at ? p.n - at : at - p.n + 0.5);
				for (const p of this.wanted) if (!next || cost(p) < cost(next)) next = p;
				if (!next) break;
				this.wanted.delete(next);
				await this.draw(next);
			}
		} finally {
			this.pumping = false;
		}
	}

	/** The page sizes for the view's width and the zoom; pages drawn again as they come in sight. */
	private relayout(keep = this.position()): void {
		this.lastWidth = this.el.clientWidth;
		const at = this.currentPageNumber();
		const fit = Math.max(0.2, (this.el.clientWidth - 2 * GAP) / this.base.width);
		this.scale = this.win ? this.win.scale : fit * this.zoom;
		if (this.flow) return this.relayoutFlow(at, keep);
		for (const p of this.near) {
			const ratio = p.viewport ? p.viewport.height / p.viewport.width : this.base.height / this.base.width;
			const w = (p.viewport ? p.viewport.width / p.viewport.scale : this.base.width) * this.scale;
			p.el.style.width = `${Math.round(w)}px`;
			p.el.style.height = `${Math.round(w * ratio)}px`;
			this.release(p, Math.abs(p.n - at) <= 1);
		}
		if (keep) void this.restore(keep);
		this.watch();
	}

	/** Pages in sight now are drawn again (the observer only tells changes). */
	private watch(): void {
		this.observer?.disconnect();
		for (const p of this.near) this.observer?.observe(p.el);
	}

	/** The open PDF (a window on a page is drawn from it). */
	get document(): PdfDoc | null {
		return this.doc;
	}

	/** Screen px per PDF unit of the printed pages. */
	get pxPerUnit(): number {
		return this.scale;
	}

	/** The point of the PDF at the top left corner of the view (null before its page is known). */
	corner(): PagePoint | null {
		const p = this.currentPage()?.p;
		if (!p?.viewport) return null;
		const [x, y] = p.viewport.convertToPdfPoint(this.el.scrollLeft - p.el.offsetLeft, this.el.scrollTop - p.el.offsetTop);
		return { page: p.n, x, y };
	}

	/** A window has its page and the two beside it: those of another page, when it goes far. */
	private around(page: number): void {
		const near = this.pages.slice(Math.max(0, page - 2), page + 1);
		if (near[0] === this.near[0] && near.length === this.near.length) return;
		for (const p of this.near) {
			if (near.includes(p)) continue;
			this.wanted.delete(p);
			this.release(p, false);
			p.el.remove();
		}
		this.near = near;
		this.pagesEl.append(...near.map((p) => p.el));
		this.relayout(null);
	}

	/** A window: that point at the top left corner, at this scale. */
	async place(at: PagePoint, scale = this.scale): Promise<void> {
		if (!this.doc || !this.win) return;
		const turn = ++this.placing;
		this.around(at.page);
		if (scale !== this.scale) {
			this.win.scale = scale;
			this.relayout(null);
		}
		// The real sizes first: the place does not wait for the drawing.
		for (const p of this.near) {
			const vp = (await this.doc.getPage(p.n)).getViewport({ scale: this.scale });
			if (this.destroyed || turn !== this.placing) return;
			p.viewport = vp;
			p.el.style.width = `${Math.round(vp.width)}px`;
			p.el.style.height = `${Math.round(vp.height)}px`;
		}
		const p = this.pages[at.page - 1];
		if (!p?.viewport) return;
		const [x, y] = p.viewport.convertToViewportPoint(at.x, at.y);
		this.el.scrollLeft = p.el.offsetLeft + x;
		this.el.scrollTop = p.el.offsetTop + y;
	}

	/** An area of a page: its top left point, and its size in PDF units (as the page is turned). */
	areaOn(anchor: Anchor): (PagePoint & { w: number; h: number }) | null {
		const page = anchorPage(anchor);
		const rect = anchorRect(anchor);
		const vp = page ? this.pages[page - 1]?.viewport : null;
		if (!page || !rect || !vp) return null;
		const [x1, y1] = vp.convertToViewportPoint(rect[0], rect[1]);
		const [x2, y2] = vp.convertToViewportPoint(rect[2], rect[3]);
		const [x, y] = vp.convertToPdfPoint(Math.min(x1, x2), Math.min(y1, y2));
		return { page, x, y, w: Math.abs(x2 - x1) / vp.scale, h: Math.abs(y2 - y1) / vp.scale };
	}

	/**
	 * Flowing text or the printed pages. The word selected or touched last, while it is in sight, stays
	 * where it is (else the first word in sight), and flashes when the view is another one.
	 */
	setFlow(look: FlowLook | null): void {
		if (JSON.stringify(look) === JSON.stringify(this.flow)) return;
		const at = this.wordAtHand() ?? this.topWord();
		const other = !!look !== !!this.flow;
		this.flow = look;
		this.el.toggleClass("is-flow", !!look);
		if (!this.doc) return;
		this.anchoring = null;
		this.pagesEl.querySelectorAll(".opc-reader-flash.is-here").forEach((e) => e.remove());
		for (const p of this.pages) {
			this.release(p);
			p.tall = 0;
			if (!look) for (const s of ["height", "width", "minHeight"] as const) p.el.style[s] = "";
		}
		this.relayout();
		if (at) void this.bringWord(at, other);
	}

	get flowing(): boolean {
		return !!this.flow;
	}

	/** The word touched last: its page, item and letter. */
	private touched: { n: number; i: number; c: number } | null = null;

	private watchTaps(): void {
		let down: { id: number; x: number; y: number } | null = null;
		this.el.addEventListener("pointerdown", (e) => (down = { id: e.pointerId, x: e.clientX, y: e.clientY }), { passive: true, capture: true });
		// Reading on: the word touched before counts no more, the first in sight does.
		for (const ev of ["wheel", "touchmove"] as const) this.el.addEventListener(ev, () => (this.touched = null), { passive: true });
		const up = (e: PointerEvent): void => {
			const d = down;
			if (!d || d.id !== e.pointerId) return;
			down = null;
			if (this.destroyed || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) return;
			const at = this.placeOf(this.caretNear(e.clientX, e.clientY));
			const box = at && this.wordBox(at);
			// (A tap on the empty margin is on no word.)
			if (box && e.clientX > box.left - 30 && e.clientX < box.right + 30 && e.clientY > box.top - 16 && e.clientY < box.bottom + 16) this.touched = at;
		};
		window.addEventListener("pointerup", up, { passive: true, capture: true });
		this.cleanups.push(() => window.removeEventListener("pointerup", up, { capture: true }));
	}

	private placeOf(caret: { node: Node; offset: number } | null): { n: number; i: number; c: number } | null {
		const span = caret?.node.parentElement?.closest<HTMLElement>("span[data-idx]");
		const p = span && this.pages.find((q) => q.el.contains(span));
		return p ? { n: p.n, i: Number(span.dataset.idx), c: caret!.offset } : null;
	}

	/** Where the whole word at a letter is on screen (its first line, when it is cut). */
	private wordBox(at: { n: number; i: number; c: number }): DOMRect | null {
		const p = this.pages[at.n - 1];
		const text = p?.spans[at.i]?.textContent ?? "";
		if (!p || !text.trim()) return null;
		let a = Math.min(at.c, text.length - 1);
		while (a > 0 && /\S/.test(text[a - 1]!)) a--;
		while (a < text.length - 1 && /\s/.test(text[a]!)) a++;
		let b = a + 1;
		while (b < text.length && /\S/.test(text[b]!)) b++;
		return this.selRects(p, [at.i, a, at.i, b])[0] ?? null;
	}

	/** The word selected, or else touched last, when it is in sight. */
	private wordAtHand(): Held | null {
		const sel = this.el.ownerDocument.getSelection();
		const node = sel && !sel.isCollapsed ? sel.getRangeAt(0).startContainer : null;
		const picked = node && this.el.contains(node) ? this.placeOf({ node, offset: sel!.getRangeAt(0).startOffset }) : null;
		const view = this.el.getBoundingClientRect();
		for (const at of [picked, this.touched]) {
			const box = at && this.wordBox(at);
			if (at && box && box.bottom > view.top && box.top < view.top + this.el.clientHeight) return { ...at, dy: box.top - view.top };
		}
		return null;
	}

	/** The first word in sight, and how far under the top of the view it is. */
	private topWord(): Held | null {
		const top = this.el.getBoundingClientRect().top;
		const c = this.currentPage();
		if (!c) return null;
		let best: Held | null = null;
		// (The page at the top may only have its empty foot in sight.)
		for (const p of this.pages.slice(c.p.n - 1, c.p.n + 2)) {
			if (p.drawn) for (const s of p.spans) {
				if (!s.textContent?.trim()) continue;
				const dy = s.getBoundingClientRect().top - top;
				if (dy > -4 && (!best || dy < best.dy - 1)) best = { n: p.n, i: Number(s.dataset.idx), c: 0, dy };
			}
			if (best) break;
		}
		if (!best || best.dy >= this.el.clientHeight) return null;
		const box = this.wordBox(best);
		return box ? { ...best, dy: box.top - top } : best;
	}

	/** Kept at the top until the reader moves, while the pages before it take their real height. */
	private anchoring: Held | null = null;

	private async bringWord(at: Held, flash: boolean): Promise<void> {
		const p = this.pages[at.n - 1];
		if (!p) return;
		this.anchoring = at;
		this.goToPage(at.n);
		await this.draw(p);
		if (this.anchoring !== at) return;
		this.holdWord();
		const r = flash ? this.wordBox(at) : null;
		if (!r) return;
		const box = p.el.getBoundingClientRect();
		const k = box.width / Math.max(1, p.el.offsetWidth);
		const m = p.el.createDiv({ cls: "opc-reader-flash is-here" });
		Object.assign(m.style, { left: `${(r.left - box.left) / k}px`, top: `${(r.top - box.top) / k}px`, width: `${r.width / k}px`, height: `${r.height / k}px` });
		window.setTimeout(() => m.remove(), 1800);
	}

	private holdWord(): void {
		const a = this.anchoring;
		const box = a && this.wordBox(a);
		if (!a || !box) return;
		this.el.scrollTop += box.top - this.el.getBoundingClientRect().top - Math.max(0, Math.min(a.dy, this.el.clientHeight - box.height - 4));
	}

	/** Flowing pages: as wide as a line, each as tall as its text (a guess until it is drawn). */
	private relayoutFlow(at: number, keep: string | null): void {
		const look = this.flow!;
		const view = this.el.clientWidth - 2 * GAP;
		const width = Math.max(200, Math.min(view, look.width ? look.width * look.size * 0.5 + 64 : view));
		this.pagesEl.style.setProperty("--opc-flow-size", `${look.size}px`);
		this.pagesEl.style.setProperty("--opc-flow-line", String(look.lineHeight || 1.5));
		this.pagesEl.style.setProperty("--opc-flow-font", look.font || "Georgia, 'Times New Roman', serif");
		this.pagesEl.style.setProperty("--opc-flow-align", look.justify ? "justify" : "start");
		for (const p of this.pages) {
			this.release(p, Math.abs(p.n - at) <= 1);
			p.el.style.width = `${Math.round(width)}px`;
			p.el.style.height = "";
			p.el.style.minHeight = `${Math.round(p.tall || width * 1.1)}px`;
		}
		if (keep) void this.restore(keep);
		this.watch();
	}

	/** One page as flowing text: read from the PDF, its picture only made to cut the figures from. */
	private async drawFlow(p: PageView, page: PdfPage, turn: number): Promise<void> {
		const gone = () => this.destroyed || p.turn !== turn;
		const one = page.getViewport({ scale: 1 });
		p.viewport = one;
		const dpr = Math.min(2, window.devicePixelRatio || 1);
		// (A figure is shown at least 1.6 px a point: with fewer dots than that it is not sharp.)
		const k = Math.min(3, Math.max(1.6 * dpr, (p.el.clientWidth * dpr) / one.width));
		const canvas = createEl("canvas");
		canvas.width = Math.floor(one.width * k);
		canvas.height = Math.floor(one.height * k);
		const ctx = canvas.getContext("2d");
		if (!ctx) return;
		const pictures = watchPictures(ctx);
		const task = page.render({ canvasContext: ctx, viewport: one, transform: [k, 0, 0, k, 0, 0] });
		p.task = task;
		await task.promise;
		if (gone()) return this.forget(canvas);
		p.task = null;
		const content = await page.getTextContent();
		if (gone()) return this.forget(canvas);
		p.items = content.items.filter((i) => typeof i.str === "string");
		const fonts = new Map<string, { bold: boolean; italic: boolean }>();
		const fontOf = (font: string): { bold: boolean; italic: boolean } => {
			let b = fonts.get(font);
			if (!b) {
				const f = page.commonObjs?.has(font) ? page.commonObjs.get(font) : null;
				const name = f?.name ?? "";
				b = { bold: !!f && (!!f.bold || !!f.black || BOLD.test(name)), italic: !!f && (!!f.italic || ITALIC.test(name)) };
				fonts.set(font, b);
			}
			return b;
		};
		const items = p.items.map((it, i): FlowItem => {
			const t = mul(one.transform, it.transform);
			const turned = Math.abs(Math.atan2(t[1]!, t[0]!)) > 0.2;
			// (Letters slanted by the page itself, without a slanted font, are italics too.)
			const slant = !turned && Math.abs(t[2]!) > Math.abs(t[3]!) * 0.12;
			return { i, str: it.str ?? "", italic: slant || fontOf(it.fontName).italic, x: t[4]!, y: t[5]!, w: it.width, size: Math.hypot(t[2]!, t[3]!) || it.height || 10, bold: fontOf(it.fontName).bold, turned };
		});
		const [tags, titles] = await Promise.all([this.readTags(page, items), this.readTitles()]);
		if (gone()) return this.forget(canvas);
		const letters = items.reduce((n, it) => n + it.str.trim().length, 0);
		if (!this.flowBody && letters > 500) this.flowBody = bodySize(items);
		// Pages above the view changing their height must not move what is read.
		const before = p.el.offsetHeight;
		const above = p.el.offsetTop + before <= this.el.scrollTop + 1;
		p.textEl.addClass("is-flow");
		const built = buildFlow(p.textEl, { items, page: { w: one.width, h: one.height }, canvas, k, pictures, tags, titles }, items.length, p.n, letters < 300 && this.flowBody ? this.flowBody : undefined);
		this.forget(canvas);
		p.spans = built.spans;
		p.figures = built.figures;
		p.loss = built.loss;
		p.el.style.minHeight = "";
		p.tall = p.el.offsetHeight;
		this.forget(p.old);
		p.old = null;
		p.drawn = true;
		this.putNotes(p);
		p.tall = p.el.offsetHeight;
		if (this.anchoring) this.holdWord();
		else if (above) this.el.scrollTop += p.tall - before;
		this.drawHighlights(p);
		if (this.signLoss(p)) {
			// (Its note moved the words down: they and their marks are put right again.)
			p.tall = p.el.offsetHeight;
			if (this.anchoring) this.holdWord();
			this.drawHighlights(p);
		}
		this.keepFew(p);
	}

	// ---------- notes between the lines (2 Jan) ----------

	/** Gives the notes of a page, each with its element, in the order of the text. */
	noteSource: ((page: number) => { note: BookNote; el: HTMLElement; open: boolean }[]) | null = null;
	private noteSizes: ResizeObserver | null = null;
	private grown = new Set<PageView>();
	private growFrame = 0;

	/** The notes of these pages (all those drawn) put where they belong, and the marks round them drawn again. */
	showNotes(only?: number): void {
		for (const p of this.pages) {
			if (!p.drawn || (only && p.n !== only)) continue;
			this.putNotes(p);
			this.noteGrew(p);
		}
	}

	private putNotes(p: PageView): void {
		const list = this.noteSource?.(p.n) ?? [];
		const now = new Set(list.map((n) => n.el));
		for (const el of p.notes) if (!now.has(el)) el.remove();
		p.notes = list.map((n) => n.el);
		if (!list.length) return;
		this.noteSizes ??= new ResizeObserver((seen) => {
			for (const s of seen) {
				const q = this.pages.find((x) => x.notes.includes(s.target as HTMLElement));
				if (q) this.noteGrew(q);
			}
		});
		const words = (p.items ?? []).map((it) => it.str ?? "");
		const last = new Map<Element, Element>();
		for (const { note, el, open } of list) {
			this.noteSizes.observe(el);
			const i = itemOf(words, note);
			el.toggleClass("is-printed", !this.flow);
			if (!this.flow) {
				const b = i >= 0 && p.viewport ? this.itemBox(p, i) : { x: 0, y: 0, w: 0, h: 20 };
				const k = p.el.offsetWidth / Math.max(1, p.viewport?.width ?? p.el.offsetWidth);
				const x = Math.max(2, Math.min(p.el.offsetWidth - 28, (b.x + b.w) * k + 4));
				el.style.left = `${open ? 8 : x}px`;
				el.style.top = `${Math.max(0, open ? (b.y + b.h) * k + 4 : (b.y + b.h / 2) * k - 12)}px`;
				if (el.parentElement !== p.el) p.el.appendChild(el);
				continue;
			}
			el.style.left = el.style.top = "";
			const span = i >= 0 ? p.spans[i] : undefined;
			const block = span?.closest(".opc-flow-text, .opc-flow-title, .opc-flow-figure, .opc-flow-edge") ?? null;
			if (!span || !block) {
				if (el.parentElement !== p.textEl) p.textEl.appendChild(el);
				continue;
			}
			// Beside: before the words, so that they go round it.
			const cut = !!note.cut && !block.hasClass("opc-flow-figure");
			if (note.place === "side" && !cut) {
				if (block.previousElementSibling !== el) block.before(el);
				continue;
			}
			const ref = cut ? span : block;
			const after = last.get(ref) ?? ref;
			if (after.nextElementSibling !== el || after.nextSibling !== el) after.after(el);
			last.set(ref, el);
		}
	}

	/** A note made the page longer or shorter: once a frame, its height and marks are put right. */
	private noteGrew(p: PageView): void {
		this.grown.add(p);
		this.growFrame ||= window.requestAnimationFrame(() => {
			this.growFrame = 0;
			if (this.destroyed) return;
			for (const q of this.grown) {
				if (!q.drawn) continue;
				if (this.flow) {
					const was = q.tall;
					q.tall = q.el.offsetHeight;
					if (q.el.offsetTop + was <= this.el.scrollTop + 1) this.el.scrollTop += q.tall - was;
				}
				this.drawHighlights(q);
			}
			this.grown.clear();
		});
	}

	/** Where a note put at a screen point goes: after the words there. */
	noteSpot(x: number, y: number): { page: number; item: number; words: string } | null {
		const at = this.placeOf(this.caretNear(x, y));
		if (at) return this.noteAfter(at.n, at.i);
		// A page without words (a scan): under the page.
		const p = this.pages.find((q) => {
			const r = q.el.getBoundingClientRect();
			return q.drawn && !q.spans.length && y >= r.top && y <= r.bottom;
		});
		return p ? { page: p.n, item: 0, words: "" } : null;
	}

	/** After the last word selected. */
	noteSpotOfSelection(): { page: number; item: number; words: string } | null {
		const sel = document.getSelection();
		if (!sel?.rangeCount) return null;
		const { endContainer: node, endOffset: offset } = sel.getRangeAt(0);
		const at = this.placeOf({ node, offset });
		return at ? this.noteAfter(at.n, at.c === 0 ? Math.max(0, at.i - 1) : at.i) : null;
	}

	/** After an item of a page. */
	noteAfter(page: number, item: number): { page: number; item: number; words: string } {
		return { page, item, words: this.pages[page - 1]?.items?.[item]?.str ?? "" };
	}

	/** Brings a note into sight, even on a page not drawn yet. */
	async goToNote(page: number, el: HTMLElement, near = false): Promise<void> {
		const p = this.pages[page - 1];
		if (!p) return;
		if (!el.isConnected) {
			this.goToPage(page);
			await this.draw(p);
		}
		// (Once its sheet has its height.)
		if (near) for (let i = 0; i < 2; i++) await new Promise((r) => window.requestAnimationFrame(r));
		el.scrollIntoView({ block: near ? "nearest" : "center" });
	}

	/** Says on the page what it may not show, with the way to the printed one (at the same word). */
	private signLoss(p: PageView): boolean {
		p.textEl.querySelector(":scope > .opc-flow-loss")?.remove();
		const l = p.loss;
		if (!this.flow || !l || !this.lossSign) return false;
		const drawn = new Set(p.boxes.map((b) => b.key));
		// (A mark whose words are in the text and that is drawn nowhere.)
		const marks = this.shown.filter((h) => anchorPage(h.anchor) === p.n && (anchorSelection(h.anchor) || anchorRect(h.anchor)) && !drawn.has(h.key) && this.textOf(h.anchor) !== "" && this.textOf(h.anchor) !== null).length;
		const loss = { ...l, marks };
		if (!loss.words && !loss.strange && !loss.pictures && !marks) return false;
		const el = createDiv({ cls: "opc-flow-loss" });
		p.textEl.querySelector(":scope > .opc-flow-number")?.after(el);
		el.createDiv({ text: this.lossSign.text(loss) });
		const b = el.createEl("button", { text: this.lossSign.button });
		b.addEventListener("pointerdown", (e) => e.stopPropagation());
		b.addEventListener("click", (e) => {
			e.stopPropagation();
			// To this page, not to the foot of the one before that may still be in sight.
			const i = p.spans.findIndex((x) => x.textContent?.trim());
			this.touched = i < 0 ? null : { n: p.n, i, c: 0 };
			this.lossSign?.press();
		});
		return true;
	}

	private titles: Promise<Map<string, number> | null> | null = null;

	/** The titles in the PDF's own contents, read once (null: it has none). */
	private readTitles(): Promise<Map<string, number> | null> {
		return (this.titles ??= (async () => {
			const out = new Map<string, number>();
			const walk = (list: readonly OutlineNode[], level: number): void => {
				for (const n of list) {
					const key = titleKey(n.title ?? "");
					if (key.length > 3 && !out.has(key)) out.set(key, level);
					if (n.items?.length) walk(n.items, level + 1);
				}
			};
			const top = (await this.doc?.getOutline?.()) ?? [];
			// (One entry over all the others is the book itself.)
			walk(top.length === 1 && top[0]!.items?.length ? top[0]!.items : top, 1);
			return out.size ? out : null;
		})().catch(() => null));
	}

	/** The PDF's own tags for a page's words (null: it has none, or this PDF.js does not read them). */
	private async readTags(page: PdfPage, items: readonly FlowItem[]): Promise<Map<number, FlowTag> | null> {
		try {
			const tree = await page.getStructTree?.();
			if (!tree?.children?.length) return null;
			return tagsOf(items, (await page.getTextContent({ includeMarkedContent: true })).items as MarkedItem[], tree);
		} catch {
			return null;
		}
	}

	/** Where an area of the PDF page is in the view of it now, in the page's px (flowing: round its words). */
	private areaBoxes(p: PageView, rect: readonly number[]): Box[] {
		const vp = p.viewport!;
		const [x1, y1] = vp.convertToViewportPoint(rect[0]!, rect[1]!);
		const [x2, y2] = vp.convertToViewportPoint(rect[2]!, rect[3]!);
		const r = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
		if (!this.flow) return [r];
		const page = p.el.getBoundingClientRect();
		const z = page.width / Math.max(1, p.el.offsetWidth);
		const out: Box[] = [];
		for (const f of p.figures) {
			const [x, y] = [Math.max(r.x, f.area.x), Math.max(r.y, f.area.y)];
			const [w, h] = [Math.min(r.x + r.w, f.area.x + f.area.w) - x, Math.min(r.y + r.h, f.area.y + f.area.h) - y];
			if (w <= 0 || h <= 0 || w * h < Math.min(r.w * r.h, f.area.w * f.area.h) * 0.2) continue;
			const b = f.el.getBoundingClientRect();
			const k = b.width / z / f.area.w;
			out.push({ x: (b.left - page.left) / z + (x - f.area.x) * k, y: (b.top - page.top) / z + (y - f.area.y) * k, w: w * k, h: h * k });
		}
		const words = this.wordsIn(p, r).filter((i) => !p.spans[i]?.closest(".opc-flow-figure"));
		let u: Box | null = null;
		for (const i of words) for (const q of Array.from(p.spans[i]!.getClientRects())) {
			const b = { x: (q.left - page.left) / z, y: (q.top - page.top) / z, w: q.width / z, h: q.height / z };
			u = u ? unionBox([u, b]) : b;
		}
		if (u) out.push(u);
		if (!out.length) {
			const at = this.pointOn(p, r.x + r.w / 2, r.y + r.h / 2);
			out.push({ x: at.x - 8, y: at.y - 8, w: 16, h: 16 });
		}
		return out;
	}

	/** An item's box on the PDF page (px of its viewport). */
	private itemBox(p: PageView, i: number): Box {
		const it = p.items![i]!;
		const t = mul(p.viewport!.transform, it.transform);
		const size = Math.hypot(t[2]!, t[3]!);
		return { x: t[4]!, y: t[5]! - size * 0.85, w: it.width * p.viewport!.scale, h: size * 1.1 };
	}

	private wordsIn(p: PageView, r: Box): number[] {
		const out: number[] = [];
		for (let i = 0; i < (p.items?.length ?? 0); i++) {
			if (!p.items![i]!.str?.trim()) continue;
			const b = this.itemBox(p, i);
			const [w, h] = [Math.min(r.x + r.w, b.x + b.w) - Math.max(r.x, b.x), Math.min(r.y + r.h, b.y + b.h) - Math.max(r.y, b.y)];
			if (w > 0 && h > b.h * 0.4) out.push(i);
		}
		return out;
	}

	/** Flowing: a point of the PDF page, in the page's px now (in a figure, or by the nearest word). */
	private pointOn(p: PageView, x: number, y: number): { x: number; y: number } {
		if (!this.flow) return { x, y };
		const page = p.el.getBoundingClientRect();
		const z = page.width / Math.max(1, p.el.offsetWidth);
		const f = p.figures.find((q) => x >= q.area.x && x <= q.area.x + q.area.w && y >= q.area.y && y <= q.area.y + q.area.h);
		if (f) {
			const b = f.el.getBoundingClientRect();
			const k = b.width / z / f.area.w;
			return { x: (b.left - page.left) / z + (x - f.area.x) * k, y: (b.top - page.top) / z + (y - f.area.y) * k };
		}
		let near: { d: number; b: Box; i: number } | null = null;
		for (let i = 0; i < (p.items?.length ?? 0); i++) {
			if (!p.items![i]!.str?.trim()) continue;
			const b = this.itemBox(p, i);
			const d = Math.hypot(Math.max(b.x - x, 0, x - b.x - b.w), 3 * Math.max(b.y - y, 0, y - b.y - b.h));
			if (!near || d < near.d) near = { d, b, i };
		}
		const rects = near ? Array.from(p.spans[near.i]?.getClientRects() ?? []) : [];
		if (!near || !rects.length) return { x: p.el.offsetWidth / 2, y: 20 };
		// Before the word, after it, or as far along it.
		const along = Math.max(0, Math.min(1, (x - near.b.x) / Math.max(1, near.b.w)));
		const q = rects[Math.min(rects.length - 1, Math.floor(along * rects.length))]!;
		const part = along * rects.length - Math.min(rects.length - 1, Math.floor(along * rects.length));
		const aside = x < near.b.x ? x - near.b.x : x > near.b.x + near.b.w ? x - near.b.x - near.b.w : 0;
		const left = (q.left - page.left + q.width * part) / z + Math.max(-60, Math.min(60, aside));
		const down = y > near.b.y + near.b.h ? Math.min(20, y - near.b.y - near.b.h) : y < near.b.y ? Math.max(-20, y - near.b.y) : 0;
		return { x: Math.max(6, Math.min(p.el.offsetWidth - 6, left)), y: (q.top - page.top + q.height / 2) / z + down };
	}

	/** Flowing: the point of the PDF page (its viewport's px) shown at a point of the page now. */
	private pointFrom(p: PageView, x: number, y: number): { x: number; y: number } {
		if (!this.flow) return { x, y };
		const page = p.el.getBoundingClientRect();
		const z = page.width / Math.max(1, p.el.offsetWidth);
		const [sx, sy] = [page.left + x * z, page.top + y * z];
		for (const f of p.figures) {
			const b = f.el.getBoundingClientRect();
			if (sx < b.left || sx > b.right || sy < b.top || sy > b.bottom) continue;
			const k = f.area.w / b.width;
			return { x: f.area.x + (sx - b.left) * k, y: f.area.y + (sy - b.top) * k };
		}
		let near: { d: number; i: number; along: number; dx: number; dy: number } | null = null;
		p.spans.forEach((s, i) => {
			if (!s.textContent?.trim()) return;
			const rects = Array.from(s.getClientRects());
			rects.forEach((q, n) => {
				const [dx, dy] = [sx < q.left ? sx - q.left : sx > q.right ? sx - q.right : 0, sy < q.top ? sy - q.top : sy > q.bottom ? sy - q.bottom : 0];
				const d = Math.hypot(dx, 3 * dy);
				if (near && d >= near.d) return;
				near = { d, i, along: (n + Math.max(0, Math.min(1, (sx - q.left) / Math.max(1, q.width)))) / rects.length, dx, dy };
			});
		});
		const at = near as { i: number; along: number; dx: number; dy: number } | null;
		if (!at) return { x: 20, y: 20 };
		const b = this.itemBox(p, at.i);
		const kind = (v: number, most: number) => Math.max(-most, Math.min(most, v / z));
		return { x: b.x + b.w * at.along + kind(at.dx, 60), y: b.y + b.h / 2 + (at.dy ? Math.sign(at.dy) * (b.h / 2) + kind(at.dy, 20) : 0) };
	}

	setZoom(zoom: number): void {
		this.zoom = Math.min(5, Math.max(0.4, zoom));
		this.relayout();
	}

	/** Is the paper dark (notes written on it show the same colors)? */
	isDark(): boolean {
		return this.dark || (this.flow !== null && document.body.hasClass("theme-dark"));
	}

	/** Dark pages on or off (pages are drawn again). */
	setDark(dark: boolean): void {
		if (dark === this.dark) return;
		this.dark = dark;
		this.el.toggleClass("is-dark", dark);
		if (this.doc) this.relayout();
	}

	/** Lets a page go. `keep`: its picture stays, stretched, until it is drawn again. */
	private release(p: PageView, keep = false): void {
		p.turn++;
		p.task?.cancel();
		p.task = null;
		if (keep && p.drawn && p.canvas) {
			this.forget(p.old);
			p.old = p.canvas;
			p.old.style.width = p.old.style.height = "100%";
			p.canvas = null;
		} else if (!keep) {
			this.forget(p.old);
			p.old = null;
		}
		this.forget(p.canvas);
		this.forget(p.pictures);
		p.canvas = null;
		p.pictures = null;
		for (const el of p.notes) el.remove();
		p.notes = [];
		p.textEl.empty();
		p.hlEl.empty();
		p.textEl.removeClass("is-flow");
		p.spans = [];
		p.figures = [];
		if (this.flow && p.drawn && p.tall) p.el.style.minHeight = `${p.tall}px`;
		p.boxes = [];
		p.drawn = false;
		if (this.arrows) this.arrowsSoon();
	}

	/** A canvas's memory is given back at once only when it is emptied first (iPad). */
	private forget(c: HTMLCanvasElement | null): void {
		if (!c) return;
		c.width = 0;
		c.height = 0;
		c.remove();
	}

	private async draw(p: PageView): Promise<void> {
		if (p.drawn || !this.doc || this.destroyed) return;
		if (p.drawing) {
			// Let go and wanted again meanwhile (the size changed): drawn once more, at the size now.
			const turn = p.turn;
			await p.drawing;
			return p.drawn || p.turn !== turn ? undefined : this.draw(p);
		}
		const turn = p.turn;
		p.drawing = (async () => {
			const page = await this.doc!.getPage(p.n);
			if (this.destroyed || p.turn !== turn) return;
			if (this.flow) return this.drawFlow(p, page, turn);
			const vp = page.getViewport({ scale: this.scale });
			p.viewport = vp;
			p.el.style.width = `${Math.round(vp.width)}px`;
			p.el.style.height = `${Math.round(vp.height)}px`;
			let dpr = Math.min(2, window.devicePixelRatio || 1);
			const area = Math.max(1, vp.width * vp.height);
			if (area * dpr * dpr > MAX_PAGE_PX) dpr = Math.sqrt(MAX_PAGE_PX / area);
			const canvas = createEl("canvas", { cls: "opc-pdf-canvas" });
			canvas.width = Math.floor(vp.width * dpr);
			canvas.height = Math.floor(vp.height * dpr);
			canvas.style.width = `${Math.round(vp.width)}px`;
			canvas.style.height = `${Math.round(vp.height)}px`;
			const ctx = canvas.getContext("2d");
			if (!ctx) return;
			p.el.prepend(canvas);
			p.canvas = canvas;
			// Where PDF.js paints pictures (dark pages show them as they are).
			const boxes: Box[] = this.dark ? watchPictures(ctx) : [];
			const task = page.render({ canvasContext: ctx, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
			p.task = task;
			await task.promise;
			if (p.turn !== turn) return;
			p.task = null;
			this.forget(p.old);
			p.old = null;
			if (this.dark && boxes.length && p.canvas === canvas) {
				const pics = createEl("canvas", { cls: "opc-pdf-pictures" });
				pics.width = canvas.width;
				pics.height = canvas.height;
				pics.style.width = canvas.style.width;
				pics.style.height = canvas.style.height;
				const pctx = pics.getContext("2d");
				if (pctx) {
					for (const b of boxes) {
						const x = Math.max(0, b.x);
						const y = Math.max(0, b.y);
						const w = Math.min(canvas.width, b.x + b.w) - x;
						const h = Math.min(canvas.height, b.y + b.h) - y;
						if (w > 0 && h > 0) pctx.drawImage(canvas, x, y, w, h, x, y, w, h);
					}
					canvas.after(pics);
					p.pictures = pics;
				}
			}
			const content = await page.getTextContent();
			if (this.destroyed || p.canvas !== canvas) return;
			p.items = content.items.filter((i) => typeof i.str === "string");
			this.buildText(p, content.styles);
			p.drawn = true;
			this.putNotes(p);
			this.drawHighlights(p);
			this.keepFew(p);
		})()
			.catch(() => undefined)
			.finally(() => (p.drawing = null));
		return p.drawing;
	}

	/** Only the pages near the one being read stay drawn (as many as the memory budget allows). */
	private keepFew(last: PageView): void {
		// Around the page being read: the one drawn last can be two pages further on.
		const near = this.pages[this.currentPageNumber() - 1] ?? last;
		const drawn = this.pages.filter((p) => p.drawn);
		const px = (p: PageView) => (p.canvas ? p.canvas.width * p.canvas.height : 0) + (p.pictures ? p.pictures.width * p.pictures.height : 0);
		const each = Math.max(1, px(last));
		const keep = Math.max(3, Math.min(KEEP_DRAWN, Math.floor(DRAWN_BUDGET_PX / each)));
		if (drawn.length <= keep) return;
		drawn.sort((a, b) => Math.abs(b.n - near.n) - Math.abs(a.n - near.n));
		for (const p of drawn.slice(0, drawn.length - keep)) this.release(p);
	}

	/** One span per text item, where PDF.js puts the text, stretched to the item's width (selection follows the words). */
	private buildText(p: PageView, styles: Record<string, { fontFamily?: string; ascent?: number; descent?: number; vertical?: boolean }>): void {
		const vp = p.viewport!;
		p.textEl.empty();
		p.spans = [];
		const ends = (): void => void p.textEl.createDiv({ cls: "opc-pdf-end" });
		for (const [i, item] of (p.items ?? []).entries()) {
			const span = p.textEl.createSpan({ attr: { "data-idx": String(i) } });
			span.appendChild(document.createTextNode(item.str ?? ""));
			p.spans.push(span);
			if (!item.str) continue;
			const tx = mul(vp.transform, item.transform);
			const angle = Math.atan2(tx[1]!, tx[0]!);
			const fontHeight = Math.hypot(tx[2]!, tx[3]!);
			const style = styles[item.fontName] ?? {};
			const family = style.fontFamily ?? "sans-serif";
			const ascent = style.ascent ? style.ascent : style.descent ? 1 + style.descent : 0.8;
			const fa = fontHeight * ascent;
			const left = angle === 0 ? tx[4]! : tx[4]! + fa * Math.sin(angle);
			const top = angle === 0 ? tx[5]! - fa : tx[5]! - fa * Math.cos(angle);
			span.style.left = `${left}px`;
			span.style.top = `${top}px`;
			span.style.fontSize = `${fontHeight}px`;
			span.style.fontFamily = family;
			let sx = 1;
			if (this.measure) {
				this.measure.font = `${fontHeight}px ${family}`;
				const w = this.measure.measureText(item.str).width;
				const target = (style.vertical ? item.height : item.width) * vp.scale;
				if (w > 0 && target > 0) sx = target / w;
			}
			span.style.transform = `rotate(${angle}rad) scaleX(${sx})`;
		}
		ends();
	}

	/**
	 * While the system selects, the page's "end" block (it can't be selected) follows the moving end
	 * of the selection: a finger between the words hits it there, so the selection stops at that
	 * word instead of taking everything up to the end of the page.
	 */
	private keepSelectionTidy(): void {
		// The highlighter sets the selection itself (by the pen's place): nothing to tidy, and moving
		// the page's "end" block while it draws could change what it covers.
		if (this.marking) return;
		const sel = document.getSelection();
		if (!sel || !sel.rangeCount) return;
		const range = sel.getRangeAt(0);
		const prev = this.lastRange;
		this.lastRange = range.cloneRange();
		if (!this.el.contains(range.commonAncestorContainer) && !this.el.contains(range.startContainer)) return;
		let startMoved = false;
		try {
			startMoved = !!prev && (range.compareBoundaryPoints(Range.END_TO_END, prev) === 0 || range.compareBoundaryPoints(Range.START_TO_END, prev) === 0);
		} catch {
			startMoved = false;
		}
		let anchor: Node | null = startMoved ? range.startContainer : range.endContainer;
		if (anchor?.nodeType === Node.TEXT_NODE) anchor = anchor.parentNode;
		const span = (anchor as HTMLElement | null)?.closest?.("span[data-idx]");
		const layer = span?.parentElement;
		if (!span || !layer?.hasClass("opc-pdf-text")) return;
		const end = layer.querySelector<HTMLElement>(":scope > .opc-pdf-end");
		if (!end) return;
		const at = startMoved ? span : span.nextSibling;
		if (end !== at && end.nextSibling !== at) layer.insertBefore(end, at);
	}

	/** The selection is over: each page's "end" goes back to the end of its words. */
	private endSelecting(): void {
		for (const p of this.pages) {
			if (!p.textEl.hasClass("is-selecting")) continue;
			p.textEl.removeClass("is-selecting");
			const end = p.textEl.querySelector<HTMLElement>(":scope > .opc-pdf-end");
			if (end && end !== p.textEl.lastElementChild) p.textEl.appendChild(end);
		}
	}

	/**
	 * The text position nearest a screen point on the page under it: the word on that line (or the
	 * nearest line), at the letter under the point. Null off the pages or on a page not drawn yet.
	 */
	caretNear(x: number, y: number): { node: Node; offset: number } | null {
		for (const p of this.pages) {
			if (!p.drawn || !p.spans.length) continue;
			const box = p.el.getBoundingClientRect();
			if (y < box.top - 4 || y > box.bottom + 4 || x < box.left - 40 || x > box.right + 40) continue;
			// The line first, then the word on it (23 Dec: a pen that underlines runs a little under the
			// words, and a taller blank span of the line beside it won on height alone: the end jumped
			// back to it and the underline was cut, or nothing was underlined).
			const boxes: { span: HTMLElement; r: DOMRect; dy: number; dx: number }[] = [];
			for (const span of p.spans) {
				const text = span.firstChild;
				if (!text?.textContent?.trim()) continue;
				// (Flowing text: an item can run over several lines, each a box of its own.)
				for (const r of this.flow ? Array.from(span.getClientRects()) : [span.getBoundingClientRect()]) {
					if (r.width < 0.5 || r.height < 0.5) continue;
					const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
					const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
					boxes.push({ span, r, dy, dx });
				}
			}
			const best = pickNearSpan(boxes);
			if (!best) return null;
			const text = best.span.firstChild!;
			const len = text.textContent?.length ?? 0;
			// The letter under the point, from the letters' own boxes (a span's letters are not all
			// as wide, and the span is stretched to the PDF's width): before or after its middle.
			const range = document.createRange();
			let offset = len;
			for (let i = 0; i < len; i++) {
				range.setStart(text, i);
				range.setEnd(text, i + 1);
				const r = range.getBoundingClientRect();
				if (r.width <= 0) continue;
				if (this.flow) {
					const mid = (r.top + r.bottom) / 2;
					if (mid < best.r.top || mid > best.r.bottom) continue;
					offset = i + 1;
				}
				if (x < r.left + r.width / 2) {
					offset = i;
					break;
				}
			}
			return { node: text, offset };
		}
		return null;
	}

	show(list: readonly ShownHighlight[]): void {
		this.shown = list;
		for (const p of this.pages) if (p.drawn) this.drawHighlights(p);
	}

	private drawHighlights(p: PageView): void {
		p.hlEl.empty();
		p.boxes = [];
		const vp = p.viewport;
		if (!vp) return;
		const pageBox = p.el.getBoundingClientRect();
		const k = pageBox.width / Math.max(1, p.el.offsetWidth);
		for (const h of this.shown) {
			if (anchorPage(h.anchor) !== p.n) continue;
			const boxes: { x: number; y: number; w: number; h: number }[] = [];
			const sel = anchorSelection(h.anchor);
			const rect = anchorRect(h.anchor);
			if (sel) {
				for (const r of this.selRects(p, sel)) {
					if (r.width < 0.5 || r.height < 0.5) continue;
					boxes.push({ x: (r.left - pageBox.left) / k, y: (r.top - pageBox.top) / k, w: r.width / k, h: r.height / k });
				}
			} else if (rect) {
				boxes.push(...this.areaBoxes(p, rect));
			}
			for (const b of boxes) {
				const div = p.hlEl.createDiv({ cls: `opc-reader-hl${rect ? " is-area" : ""}${h.linked ? " is-linked" : ""}${h.picked ? " is-picked" : ""}${h.underline ? " is-underline" : ""}${h.underline && h.arrowed ? " is-arrowed" : ""}`, attr: { "data-key": h.key } });
				div.style.left = `${b.x}px`;
				div.style.top = `${b.y}px`;
				div.style.width = `${b.w}px`;
				div.style.height = `${b.h}px`;
				div.style.setProperty("--opc-hl", highlightFill(h.color, rect ? 0.18 : 0.38));
				div.style.setProperty("--opc-hl-line", highlightFill(h.color, 0.9));
				if (h.underline) div.style.setProperty("--opc-ul", h.color);
				if (h.underline && h.width) div.style.setProperty("--opc-ul-w", `${h.width}px`);
				p.boxes.push({ key: h.key, ...b });
			}
		}
		if (this.arrows) this.arrowsSoon();
	}

	showArrows(list: readonly ShownArrow[] | null, squares: readonly ShownSquare[] = []): void {
		this.arrows = list;
		this.squares = list ? squares : [];
		if (list) return this.arrowsSoon();
		this.squareBoxes = [];
		if (this.arrowFrame) window.cancelAnimationFrame(this.arrowFrame);
		this.arrowFrame = 0;
		this.arrowSvg?.remove();
		this.arrowSvg = null;
		this.arrowHits = [];
	}

	/** Arrows drawn again at the next frame (pages drawn or let go together count once). */
	private arrowsSoon(): void {
		if (this.arrowFrame || this.destroyed) return;
		this.arrowFrame = window.requestAnimationFrame(() => {
			this.arrowFrame = 0;
			this.drawArrows();
		});
	}

	/**
	 * The arrows of the pages drawn now, in one SVG over them (only as tall as those pages): the
	 * pages and their highlights scroll and zoom with it, nothing is redrawn while reading.
	 */
	private drawArrows(): void {
		const list = this.arrows;
		if (!list || this.destroyed) return;
		const t0 = performance.now();
		// The pages drawn next to the one being read. (One far away may still be drawn: its arrows are
		// signs with the page number, not a line through all the pages between.)
		const at = this.currentPageNumber();
		let [first, last] = [at, at];
		while (this.pages[first - 2]?.drawn) first--;
		while (this.pages[last]?.drawn) last++;
		this.arrowRun = [first, last];
		const drawn = this.pages.slice(first - 1, last).filter((p) => p.drawn);
		const boxes = new Map<string, Box[]>();
		let top = Infinity;
		let bottom = -Infinity;
		for (const p of drawn) {
			const ox = p.el.offsetLeft;
			const oy = p.el.offsetTop;
			top = Math.min(top, oy);
			bottom = Math.max(bottom, oy + p.el.offsetHeight);
			for (const b of p.boxes) {
				const l = boxes.get(b.key) ?? [];
				l.push({ x: b.x + ox, y: b.y + oy, w: b.w, h: b.h });
				boxes.set(b.key, l);
			}
		}
		const svg = (this.arrowSvg ??= makeArrowSvg(this.pagesEl));
		if (!drawn.length) {
			this.arrowHits = [];
			while (svg.firstChild) svg.removeChild(svg.firstChild);
			return;
		}
		// Room above and below for the signs of arrows going to other pages.
		top -= 60;
		bottom += 60;
		svg.style.top = `${top}px`;
		svg.style.height = `${bottom - top}px`;
		svg.style.width = `${this.pagesEl.offsetWidth}px`;
		const union = new Map<string, Box | null>();
		// Squares: their place on a page drawn now.
		this.squareBoxes = [];
		for (const q of this.squares) {
			const p = this.pages[(anchorPage(q.anchor) ?? 0) - 1];
			if (p && (p.n < first || p.n > last)) continue;
			const pt = anchorRelay(q.anchor);
			if (!p?.drawn || !p.viewport || !pt) continue;
			const { x: vx, y: vy } = this.pointOn(p, ...p.viewport.convertToViewportPoint(pt[0], pt[1]));
			const box = { x: p.el.offsetLeft + vx - SQUARE, y: p.el.offsetTop + vy - SQUARE, w: SQUARE * 2, h: SQUARE * 2 };
			union.set(q.key, box);
			this.squareBoxes.push({ key: q.key, box });
		}
		const boxOf = (key: string) => {
			if (!union.has(key)) union.set(key, unionBox(boxes.get(key) ?? []));
			return union.get(key)!;
		};
		this.arrowHits = renderArrows(svg, list, boxOf, arrowColor, (anchor, book) => (book ? this.onAway(book, anchor) : this.win ? this.win.jump(anchor) : void this.goTo(anchor)), -top, this.squares);
		logTrace("reader: arrows drawn", `${this.arrowHits.length} of ${list.length}`, `${drawn.length} pages`, `${Math.round(performance.now() - t0)} ms`);
	}

	squareAt(x: number, y: number): string | null {
		if (!this.arrows || !this.squareBoxes.length) return null;
		const r = this.pagesEl.getBoundingClientRect();
		const k = r.width / Math.max(1, this.pagesEl.offsetWidth);
		const lx = (x - r.left) / k;
		const ly = (y - r.top) / k;
		const reach = 8 / k;
		return this.squareBoxes.find((q) => lx >= q.box.x - reach && lx <= q.box.x + q.box.w + reach && ly >= q.box.y - reach && ly <= q.box.y + q.box.h + reach)?.key ?? null;
	}

	pointAnchor(x: number, y: number): Anchor | null {
		for (const p of this.pages) {
			if (!p.drawn || !p.viewport) continue;
			const box = p.el.getBoundingClientRect();
			if (x < box.left || x > box.right || y < box.top || y > box.bottom) continue;
			const k = box.width / Math.max(1, p.el.offsetWidth);
			const at = this.pointFrom(p, (x - box.left) / k, (y - box.top) / k);
			const [px, py] = p.viewport.convertToPdfPoint(at.x, at.y);
			return `page=${p.n}&relay=${Math.round(px)},${Math.round(py)}`;
		}
		return null;
	}

	arrowAt(x: number, y: number): string | null {
		if (!this.arrows || !this.arrowHits.length) return null;
		const r = this.pagesEl.getBoundingClientRect();
		const k = r.width / Math.max(1, this.pagesEl.offsetWidth);
		return arrowNear(this.arrowHits, (x - r.left) / k, (y - r.top) / k, 12 / k);
	}

	/** The screen boxes of a selection's words. */
	private selRects(p: PageView, sel: [number, number, number, number]): DOMRect[] {
		if (!this.flow) {
			const range = this.rangeOf(p, sel);
			return range ? textRects(range) : [];
		}
		// Item by item: a figure's words may stand elsewhere than between those before and after.
		const out: DOMRect[] = [];
		for (let i = sel[0]; i <= Math.min(sel[2], p.spans.length - 1); i++) {
			const s = p.spans[i]!;
			const len = s.textContent?.length ?? 0;
			const range = this.rangeOf(p, [i, i === sel[0] ? sel[1] : 0, i, i === sel[2] ? sel[3] : len]);
			if (range && !range.collapsed) out.push(...textRects(range));
			const gap = s.nextElementSibling;
			if (i < sel[2] && gap?.hasClass("opc-flow-gap") && gap.nextElementSibling === p.spans[i + 1]) out.push(...Array.from(gap.getClientRects()));
		}
		return out;
	}

	private rangeOf(p: PageView, sel: [number, number, number, number]): Range | null {
		const [a, b, c, d] = sel;
		const start = p.spans[a]?.firstChild;
		const end = p.spans[Math.min(c, p.spans.length - 1)]?.firstChild;
		if (!start || !end) return null;
		const range = document.createRange();
		try {
			range.setStart(start, Math.min(b, start.textContent?.length ?? 0));
			range.setEnd(end, c >= p.spans.length ? (end.textContent?.length ?? 0) : Math.min(d, end.textContent?.length ?? 0));
		} catch {
			return null;
		}
		return range;
	}

	private pageOfNode(n: Node | null): PageView | null {
		const el = n instanceof HTMLElement ? n : n?.parentElement;
		const pageEl = el?.closest<HTMLElement>(".opc-pdf-page");
		return pageEl ? (this.pages[Number(pageEl.dataset.page) - 1] ?? null) : null;
	}

	/** The span and offset of a selection end: (node, offset) in the text layer. */
	private spanPoint(p: PageView, node: Node, offset: number, isEnd: boolean): [number, number] | null {
		let el: Node | null = node;
		if (node.nodeType === 3) {
			const span = node.parentElement?.closest<HTMLElement>("span[data-idx]");
			if (span) return [Number(span.dataset.idx), offset];
			// The space between two words of flowing text.
			const gap = node.parentElement?.hasClass("opc-flow-gap") ? node.parentElement : null;
			const by = (isEnd ? gap?.previousElementSibling : gap?.nextElementSibling) as HTMLElement | null | undefined;
			return by?.dataset.idx ? [Number(by.dataset.idx), isEnd ? (by.textContent?.length ?? 0) : 0] : null;
		}
		// An element: the nearest word before the offset (an end) or after it (a start); the page's
		// "end" block and other things in between are skipped.
		const kids = node.childNodes;
		const spanOf = (k: Node | undefined): HTMLElement | null => {
			const h = k instanceof HTMLElement ? k : null;
			if (this.flow && h && !h.matches("span[data-idx]")) {
				const own = h.querySelectorAll<HTMLElement>("span[data-idx]");
				return own[isEnd ? own.length - 1 : 0] ?? null;
			}
			return (h?.matches("span[data-idx]") ? h : (h?.closest("span[data-idx]") as HTMLElement | null)) ?? null;
		};
		if (isEnd) {
			for (let i = offset - 1; i >= 0; i--) {
				const span = spanOf(kids[i]);
				if (span) return [Number(span.dataset.idx), span.textContent?.length ?? 0];
			}
		} else {
			for (let i = offset; i < kids.length; i++) {
				const span = spanOf(kids[i]);
				if (span) return [Number(span.dataset.idx), 0];
			}
		}
		el = null;
		const own = (node as HTMLElement).closest?.("span[data-idx]") as HTMLElement | null;
		if (own) return [Number(own.dataset.idx), isEnd ? (own.textContent?.length ?? 0) : 0];
		return isEnd ? [p.spans.length - 1, p.spans[p.spans.length - 1]?.textContent?.length ?? 0] : [0, 0];
	}

	/** For the debug log: which word of which page a text position is in. */
	describe(c: { node: Node; offset: number } | null): string {
		if (!c) return "none";
		const span = (c.node.nodeType === Node.TEXT_NODE ? c.node.parentElement : (c.node as HTMLElement))?.closest?.("span[data-idx]");
		const p = this.pageOfNode(c.node);
		const t = c.node.textContent ?? "";
		return `page ${p?.n ?? "?"} span ${span?.getAttribute("data-idx") ?? "-"} at ${c.offset} "${t.slice(Math.max(0, c.offset - 8), c.offset)}|${t.slice(c.offset, c.offset + 8)}"`;
	}

	selection(): SelectionPlace | null {
		const sel = document.getSelection();
		if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
		return this.placeOfRange(sel.getRangeAt(0));
	}

	/** The words a range covers on the page it starts on, as a place of the book. */
	placeOfRange(range: Range): SelectionPlace | null {
		if (range.collapsed) return null;
		const p = this.pageOfNode(range.startContainer);
		if (!p || !p.items || !this.el.contains(range.startContainer)) return null;
		const start = this.spanPoint(p, range.startContainer, range.startOffset, false);
		// A selection running onto the next page stops at the end of this one.
		const end: [number, number] | null = this.pageOfNode(range.endContainer) === p ? this.spanPoint(p, range.endContainer, range.endOffset, true) : [p.spans.length - 1, p.spans[p.spans.length - 1]?.textContent?.length ?? 0];
		if (!start || !end) return null;
		if (end[0] < start[0] || (end[0] === start[0] && end[1] <= start[1])) return null;
		[start[1], end[1]] = snapToWords(p.items[start[0]]?.str ?? "", start[1], p.items[end[0]]?.str ?? "", end[1]);
		const parts: string[] = [];
		for (let i = start[0]; i <= end[0]; i++) {
			const item = p.items[i];
			if (!item) continue;
			const str = item.str ?? "";
			parts.push(str.slice(i === start[0] ? start[1] : 0, i === end[0] ? end[1] : str.length) + (item.hasEOL && i !== end[0] ? "\n" : ""));
		}
		const text = parts.join("").trim();
		if (!text) return null;
		return { anchor: `page=${p.n}&selection=${start[0]},${start[1]},${end[0]},${end[1]}`, text, rect: range.getBoundingClientRect() };
	}

	/** A place of these words on a page that is drawn now (null otherwise). */
	placeOfSelection(page: number, sel: [number, number, number, number]): SelectionPlace | null {
		const p = this.pages[page - 1];
		if (!p?.items) return null;
		const range = this.rangeOf(p, sel);
		const text = this.textOf(`page=${page}&selection=${sel.join(",")}`);
		if (!range || !text) return null;
		return { anchor: `page=${page}&selection=${sel.join(",")}`, text, rect: range.getBoundingClientRect() };
	}

	/** The words of a place on a page drawn now (null when the page is not drawn). */
	textOf(anchor: Anchor): string | null {
		const n = anchorPage(anchor);
		const sel = anchorSelection(anchor);
		const p = n ? this.pages[n - 1] : undefined;
		if (!p?.items) return anchorRect(anchor) ? "" : null;
		if (!sel) return "";
		const parts: string[] = [];
		for (let i = sel[0]; i <= Math.min(sel[2], p.items.length - 1); i++) {
			const str = p.items[i]?.str ?? "";
			parts.push(str.slice(i === sel[0] ? sel[1] : 0, i === sel[2] ? sel[3] : str.length) + (p.items[i]?.hasEOL && i !== sel[2] ? "\n" : ""));
		}
		return parts.join("").trim();
	}

	/** An area dragged on a page (screen rectangle) as a place, in PDF units. */
	areaAnchor(r: { left: number; top: number; right: number; bottom: number }): Anchor | null {
		const cx = (r.left + r.right) / 2;
		const cy = (r.top + r.bottom) / 2;
		for (const p of this.pages) {
			if (!p.viewport) continue;
			const box = p.el.getBoundingClientRect();
			if (cx < box.left || cx > box.right || cy < box.top || cy > box.bottom) continue;
			const k = box.width / Math.max(1, p.el.offsetWidth);
			const local = (x: number, y: number) => p.viewport!.convertToPdfPoint((x - box.left) / k, (y - box.top) / k);
			if (this.flow) return this.flowArea(p, r);
			const [x1, y1] = local(Math.max(r.left, box.left), Math.min(r.bottom, box.bottom));
			const [x2, y2] = local(Math.min(r.right, box.right), Math.max(r.top, box.top));
			const [l, rr] = [Math.min(x1, x2), Math.max(x1, x2)];
			const [b, t] = [Math.min(y1, y2), Math.max(y1, y2)];
			if (rr - l < 4 || t - b < 4) return null;
			return `page=${p.n}&rect=${Math.round(l)},${Math.round(b)},${Math.round(rr)},${Math.round(t)}`;
		}
		return null;
	}

	/** Flowing text: the area of the PDF page that the words and figures in a screen rectangle take there. */
	private flowArea(p: PageView, r: { left: number; top: number; right: number; bottom: number }): Anchor | null {
		let u: Box | null = null;
		const add = (b: Box) => (u = u ? unionBox([u, b]) : b);
		for (const f of p.figures) {
			const b = f.el.getBoundingClientRect();
			const [x, y] = [Math.max(r.left, b.left), Math.max(r.top, b.top)];
			const [w, h] = [Math.min(r.right, b.right) - x, Math.min(r.bottom, b.bottom) - y];
			if (w < 4 || h < 4) continue;
			const k = f.area.w / b.width;
			add({ x: f.area.x + (x - b.left) * k, y: f.area.y + (y - b.top) * k, w: w * k, h: h * k });
		}
		p.spans.forEach((s, i) => {
			if (!s.textContent?.trim() || s.closest(".opc-flow-figure")) return;
			for (const q of Array.from(s.getClientRects())) if (q.right > r.left && q.left < r.right && (q.top + q.bottom) / 2 > r.top && (q.top + q.bottom) / 2 < r.bottom) return void add(this.itemBox(p, i));
		});
		const box = u as Box | null;
		if (!box) return null;
		const [x1, y1] = p.viewport!.convertToPdfPoint(box.x, box.y + box.h);
		const [x2, y2] = p.viewport!.convertToPdfPoint(box.x + box.w, box.y);
		return `page=${p.n}&rect=${Math.round(Math.min(x1, x2))},${Math.round(Math.min(y1, y2))},${Math.round(Math.max(x1, x2))},${Math.round(Math.max(y1, y2))}`;
	}

	highlightAt(x: number, y: number): string | null {
		for (const p of this.pages) {
			if (!p.boxes.length) continue;
			const box = p.el.getBoundingClientRect();
			if (x < box.left || x > box.right || y < box.top || y > box.bottom) continue;
			const k = box.width / Math.max(1, p.el.offsetWidth);
			const lx = (x - box.left) / k;
			const ly = (y - box.top) / k;
			// Text before areas: a quote inside a picked area is the one meant.
			const hits = p.boxes.filter((b) => lx >= b.x - 2 && lx <= b.x + b.w + 2 && ly >= b.y - 2 && ly <= b.y + b.h + 2);
			const text = hits.find((b) => !this.shown.find((s) => s.key === b.key && anchorRect(s.anchor)));
			return (text ?? hits[0])?.key ?? null;
		}
		return null;
	}

	rectsOf(key: string): DOMRect[] {
		return Array.from(this.pagesEl.querySelectorAll<HTMLElement>(`.opc-reader-hl[data-key="${CSS.escape(key)}"]`)).map((e) => e.getBoundingClientRect());
	}

	/** The page at the top of the view (found by halves: a book can have a thousand pages). */
	private currentPage(): { p: PageView; frac: number } | null {
		const top = this.el.scrollTop;
		let lo = 0;
		let hi = this.near.length - 1;
		let found = -1;
		while (lo <= hi) {
			const mid = (lo + hi) >> 1;
			const el = this.near[mid]!.el;
			if (el.offsetTop + el.offsetHeight > top + 1) {
				found = mid;
				hi = mid - 1;
			} else lo = mid + 1;
		}
		const p = this.near[found];
		return p ? { p, frac: Math.max(0, (top - p.el.offsetTop) / Math.max(1, p.el.offsetHeight)) } : null;
	}

	/** The number of the page at the top of the view (1 when none). */
	currentPageNumber(): number {
		return this.currentPage()?.p.n ?? 1;
	}

	position(): string | null {
		const c = this.currentPage();
		return c ? `${c.p.n}:${c.frac.toFixed(4)}` : null;
	}

	async restore(position: string): Promise<void> {
		const [n, frac] = position.split(":").map(Number);
		const p = this.pages[(n ?? 1) - 1];
		if (!p) return;
		this.el.scrollTop = p.el.offsetTop + (frac ?? 0) * p.el.offsetHeight - 0;
	}

	async goTo(anchor: Anchor, flash = true): Promise<void> {
		const n = anchorPage(anchor);
		const p = n ? this.pages[n - 1] : undefined;
		if (!p) return;
		this.anchoring = null;
		this.el.scrollTop = p.el.offsetTop - GAP;
		await this.draw(p);
		if (!flash) return;
		// The place itself: in the middle of the view, flashing a moment.
		const sel = anchorSelection(anchor);
		const rect = anchorRect(anchor);
		let y: number | null = null;
		const marks: HTMLElement[] = [];
		const vp = p.viewport;
		if (sel && p.items) {
			const box = p.el.getBoundingClientRect();
			const k = box.width / Math.max(1, p.el.offsetWidth);
			for (const r of this.selRects(p, sel)) {
				const m = p.el.createDiv({ cls: "opc-reader-flash" });
				Object.assign(m.style, { left: `${(r.left - box.left) / k}px`, top: `${(r.top - box.top) / k}px`, width: `${r.width / k}px`, height: `${r.height / k}px` });
				marks.push(m);
				y ??= (r.top - box.top) / k;
			}
		} else if (rect && vp) {
			for (const b of this.areaBoxes(p, rect)) {
				const m = p.el.createDiv({ cls: "opc-reader-flash" });
				Object.assign(m.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });
				marks.push(m);
				y = y === null ? b.y : Math.min(y, b.y);
			}
		}
		if (y !== null) this.el.scrollTop = p.el.offsetTop + y - this.el.clientHeight / 3;
		window.setTimeout(() => marks.forEach((m) => m.remove()), 1800);
	}

	status(): string {
		const c = this.currentPage();
		return c ? `${c.p.n} / ${this.pages.length}` : "";
	}

	pageCount(): number {
		return this.pages.length;
	}

	goToPage(n: number): void {
		const p = this.pages[Math.min(this.pages.length, Math.max(1, n)) - 1];
		if (!p) return;
		if (this.anchoring?.n !== p.n) this.anchoring = null;
		this.el.scrollTop = p.el.offsetTop - GAP;
	}

	order(anchor: Anchor): number {
		const page = anchorPage(anchor) ?? 0;
		const sel = anchorSelection(anchor);
		const rect = anchorRect(anchor);
		return page * 1e7 + (sel ? sel[0] * 1000 + sel[1] : rect ? Math.max(0, 5000 - rect[3]) : 0);
	}

	destroy(): void {
		this.destroyed = true;
		window.clearTimeout(this.sizeTimer);
		this.wanted.clear();
		if (this.arrowFrame) window.cancelAnimationFrame(this.arrowFrame);
		for (const c of this.cleanups) c();
		this.cleanups = [];
		this.observer?.disconnect();
		this.resizeObs.disconnect();
		this.noteSizes?.disconnect();
		if (this.growFrame) window.cancelAnimationFrame(this.growFrame);
		for (const p of this.pages) this.release(p);
		if (!this.win) void this.doc?.destroy();
		this.el.remove();
	}
}


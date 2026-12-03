/**
 * A PDF on screen (Lyndilsaid Extension), with Obsidian's own PDF.js: pages one below the other,
 * drawn when they come near the view, with a text layer for selecting words and a layer for the
 * highlights. Places are counted as PDF++ counts them (text items of the page and offsets in them;
 * areas in PDF units), so links work both ways with PDF++.
 */
import { loadPdfJs, type App, type TFile } from "obsidian";
import { anchorPage, anchorRect, anchorSelection, type Anchor } from "./links";
import { highlightFill, type SelectionPlace, type ShownHighlight, type Surface } from "./surface";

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
	getTextContent(): Promise<{ items: TextItem[]; styles: Record<string, { fontFamily?: string; ascent?: number; descent?: number; vertical?: boolean }> }>;
}
interface PdfDoc {
	numPages: number;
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
	/** Highlights drawn on it: key and box in page px. */
	boxes: { key: string; x: number; y: number; w: number; h: number }[];
}

const mul = (a: number[], b: number[]) => [a[0]! * b[0]! + a[2]! * b[1]!, a[1]! * b[0]! + a[3]! * b[1]!, a[0]! * b[2]! + a[2]! * b[3]!, a[1]! * b[2]! + a[3]! * b[3]!, a[0]! * b[4]! + a[2]! * b[5]! + a[4]!, a[1]! * b[4]! + a[3]! * b[5]! + a[5]!];

/** Most pages kept drawn at once (an iPad has little memory for canvases). */
const KEEP_DRAWN = 10;
const GAP = 12;

export class PdfSurface implements Surface {
	readonly el: HTMLElement;
	private readonly pagesEl: HTMLElement;
	private doc: PdfDoc | null = null;
	private pages: PageView[] = [];
	private base = { width: 612, height: 792 };
	zoom = 1;
	/** Dark pages: light text on black, pictures as they are. */
	private dark = false;
	private scale = 1;
	private observer: IntersectionObserver | null = null;
	private shown: readonly ShownHighlight[] = [];
	private measure = document.createElement("canvas").getContext("2d");
	private destroyed = false;
	private resizeObs: ResizeObserver;
	private lastWidth = 0;
	onStatus: () => void = () => {};

	constructor(
		private readonly app: App,
		private readonly file: TFile,
		parent: HTMLElement,
	) {
		this.el = parent.createDiv({ cls: "opc-reader-scroll opc-pdf-scroll" });
		this.pagesEl = this.el.createDiv({ cls: "opc-pdf-pages" });
		this.el.addEventListener("scroll", () => this.onStatus(), { passive: true });
		this.resizeObs = new ResizeObserver(() => {
			const w = this.el.clientWidth;
			if (this.doc && w && Math.abs(w - this.lastWidth) > 40) this.relayout();
		});
		this.resizeObs.observe(this.el);
	}

	async load(): Promise<void> {
		const pdfjs = (await loadPdfJs()) as { getDocument(src: { data: Uint8Array }): { promise: Promise<PdfDoc> } };
		this.doc = await pdfjs.getDocument({ data: new Uint8Array(await this.app.vault.readBinary(this.file)) }).promise;
		const first = await this.doc.getPage(1);
		const vp = first.getViewport({ scale: 1 });
		this.base = { width: vp.width, height: vp.height };
		for (let n = 1; n <= this.doc.numPages; n++) {
			const el = this.pagesEl.createDiv({ cls: "opc-pdf-page", attr: { "data-page": String(n) } });
			const textEl = el.createDiv({ cls: "opc-pdf-text" });
			const hlEl = el.createDiv({ cls: "opc-reader-hl-layer" });
			this.pages.push({ n, el, textEl, hlEl, canvas: null, pictures: null, viewport: null, items: null, spans: [], drawn: false, drawing: null, boxes: [] });
		}
		this.observer = new IntersectionObserver((entries) => {
			for (const e of entries) if (e.isIntersecting) void this.draw(this.pages[Number((e.target as HTMLElement).dataset.page) - 1]!);
		}, { root: this.el, rootMargin: "120% 0px" });
		for (const p of this.pages) this.observer.observe(p.el);
		this.relayout();
	}

	/** The page sizes for the view's width and the zoom; pages drawn again as they come in sight. */
	private relayout(keep = this.position()): void {
		this.lastWidth = this.el.clientWidth;
		const fit = Math.max(0.2, (this.el.clientWidth - 2 * GAP) / this.base.width);
		this.scale = fit * this.zoom;
		for (const p of this.pages) {
			const ratio = p.viewport ? p.viewport.height / p.viewport.width : this.base.height / this.base.width;
			const w = (p.viewport ? p.viewport.width / p.viewport.scale : this.base.width) * this.scale;
			p.el.style.width = `${Math.round(w)}px`;
			p.el.style.height = `${Math.round(w * ratio)}px`;
			this.release(p);
		}
		if (keep) void this.restore(keep);
		// Pages in sight now are drawn again (the observer only tells changes).
		this.observer?.disconnect();
		for (const p of this.pages) this.observer?.observe(p.el);
	}

	setZoom(zoom: number): void {
		this.zoom = Math.min(5, Math.max(0.4, zoom));
		this.relayout();
	}

	/** Dark pages on or off (pages are drawn again). */
	setDark(dark: boolean): void {
		if (dark === this.dark) return;
		this.dark = dark;
		this.el.toggleClass("is-dark", dark);
		if (this.doc) this.relayout();
	}

	private release(p: PageView): void {
		p.canvas?.remove();
		p.canvas = null;
		p.pictures?.remove();
		p.pictures = null;
		p.textEl.empty();
		p.hlEl.empty();
		p.spans = [];
		p.boxes = [];
		p.drawn = false;
	}

	private async draw(p: PageView): Promise<void> {
		if (p.drawn || p.drawing || !this.doc) return p.drawing ?? undefined;
		p.drawing = (async () => {
			const page = await this.doc!.getPage(p.n);
			if (this.destroyed) return;
			const vp = page.getViewport({ scale: this.scale });
			p.viewport = vp;
			p.el.style.width = `${Math.round(vp.width)}px`;
			p.el.style.height = `${Math.round(vp.height)}px`;
			const dpr = Math.min(2, window.devicePixelRatio || 1);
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
			const boxes: { x: number; y: number; w: number; h: number }[] = [];
			if (this.dark) {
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
						// A picture not found is inverted with the page.
					}
					return (paint as (...args: unknown[]) => void).apply(this, a);
				} as typeof ctx.drawImage;
			}
			await page.render({ canvasContext: ctx, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined }).promise;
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
			this.drawHighlights(p);
			this.keepFew(p);
		})()
			.catch(() => undefined)
			.finally(() => (p.drawing = null));
		return p.drawing;
	}

	/** Only the pages near the one just drawn stay drawn. */
	private keepFew(near: PageView): void {
		const drawn = this.pages.filter((p) => p.drawn);
		if (drawn.length <= KEEP_DRAWN) return;
		drawn.sort((a, b) => Math.abs(b.n - near.n) - Math.abs(a.n - near.n));
		for (const p of drawn.slice(0, drawn.length - KEEP_DRAWN)) this.release(p);
	}

	/** One span per text item, where PDF.js puts the text, stretched to the item's width (selection follows the words). */
	private buildText(p: PageView, styles: Record<string, { fontFamily?: string; ascent?: number; descent?: number; vertical?: boolean }>): void {
		const vp = p.viewport!;
		p.textEl.empty();
		p.spans = [];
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
				const range = this.rangeOf(p, sel);
				if (!range) continue;
				for (const r of Array.from(range.getClientRects())) {
					if (r.width < 0.5 || r.height < 0.5) continue;
					boxes.push({ x: (r.left - pageBox.left) / k, y: (r.top - pageBox.top) / k, w: r.width / k, h: r.height / k });
				}
			} else if (rect) {
				const [x1, y1] = vp.convertToViewportPoint(rect[0], rect[1]);
				const [x2, y2] = vp.convertToViewportPoint(rect[2], rect[3]);
				boxes.push({ x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) });
			}
			for (const b of boxes) {
				const div = p.hlEl.createDiv({ cls: `opc-reader-hl${rect ? " is-area" : ""}${h.linked ? " is-linked" : ""}${h.picked ? " is-picked" : ""}`, attr: { "data-key": h.key } });
				div.style.left = `${b.x}px`;
				div.style.top = `${b.y}px`;
				div.style.width = `${b.w}px`;
				div.style.height = `${b.h}px`;
				div.style.setProperty("--opc-hl", highlightFill(h.color, rect ? 0.18 : 0.38));
				div.style.setProperty("--opc-hl-line", highlightFill(h.color, 0.9));
				p.boxes.push({ key: h.key, ...b });
			}
		}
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
			return span ? [Number(span.dataset.idx), offset] : null;
		}
		// An element: the child at the offset (or the one before, for an end).
		const kids = node.childNodes;
		if (isEnd) {
			el = kids[offset - 1] ?? null;
			const span = (el as HTMLElement | null)?.closest?.("span[data-idx]") as HTMLElement | null;
			if (span) return [Number(span.dataset.idx), span.textContent?.length ?? 0];
		} else {
			el = kids[offset] ?? null;
			const span = (el as HTMLElement | null)?.closest?.("span[data-idx]") as HTMLElement | null;
			if (span) return [Number(span.dataset.idx), 0];
		}
		const own = (node as HTMLElement).closest?.("span[data-idx]") as HTMLElement | null;
		if (own) return [Number(own.dataset.idx), isEnd ? (own.textContent?.length ?? 0) : 0];
		return isEnd ? [p.spans.length - 1, p.spans[p.spans.length - 1]?.textContent?.length ?? 0] : [0, 0];
	}

	selection(): SelectionPlace | null {
		const sel = document.getSelection();
		if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
		const range = sel.getRangeAt(0);
		const p = this.pageOfNode(range.startContainer);
		if (!p || !p.items || !this.el.contains(range.startContainer)) return null;
		const start = this.spanPoint(p, range.startContainer, range.startOffset, false);
		// A selection running onto the next page stops at the end of this one.
		const end: [number, number] | null = this.pageOfNode(range.endContainer) === p ? this.spanPoint(p, range.endContainer, range.endOffset, true) : [p.spans.length - 1, p.spans[p.spans.length - 1]?.textContent?.length ?? 0];
		if (!start || !end) return null;
		if (end[0] < start[0] || (end[0] === start[0] && end[1] <= start[1])) return null;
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
			const [x1, y1] = local(Math.max(r.left, box.left), Math.min(r.bottom, box.bottom));
			const [x2, y2] = local(Math.min(r.right, box.right), Math.max(r.top, box.top));
			const [l, rr] = [Math.min(x1, x2), Math.max(x1, x2)];
			const [b, t] = [Math.min(y1, y2), Math.max(y1, y2)];
			if (rr - l < 4 || t - b < 4) return null;
			return `page=${p.n}&rect=${Math.round(l)},${Math.round(b)},${Math.round(rr)},${Math.round(t)}`;
		}
		return null;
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

	private currentPage(): { p: PageView; frac: number } | null {
		const top = this.el.getBoundingClientRect().top;
		for (const p of this.pages) {
			const r = p.el.getBoundingClientRect();
			if (r.bottom > top + 1) return { p, frac: Math.max(0, (top - r.top) / Math.max(1, r.height)) };
		}
		return null;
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
			const range = this.rangeOf(p, sel);
			const box = p.el.getBoundingClientRect();
			const k = box.width / Math.max(1, p.el.offsetWidth);
			for (const r of Array.from(range?.getClientRects() ?? [])) {
				const m = p.el.createDiv({ cls: "opc-reader-flash" });
				Object.assign(m.style, { left: `${(r.left - box.left) / k}px`, top: `${(r.top - box.top) / k}px`, width: `${r.width / k}px`, height: `${r.height / k}px` });
				marks.push(m);
				y ??= (r.top - box.top) / k;
			}
		} else if (rect && vp) {
			const [x1, y1] = vp.convertToViewportPoint(rect[0], rect[1]);
			const [x2, y2] = vp.convertToViewportPoint(rect[2], rect[3]);
			const m = p.el.createDiv({ cls: "opc-reader-flash" });
			Object.assign(m.style, { left: `${Math.min(x1, x2)}px`, top: `${Math.min(y1, y2)}px`, width: `${Math.abs(x2 - x1)}px`, height: `${Math.abs(y2 - y1)}px` });
			marks.push(m);
			y = Math.min(y1, y2);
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
		if (p) this.el.scrollTop = p.el.offsetTop - GAP;
	}

	order(anchor: Anchor): number {
		const page = anchorPage(anchor) ?? 0;
		const sel = anchorSelection(anchor);
		const rect = anchorRect(anchor);
		return page * 1e7 + (sel ? sel[0] * 1000 + sel[1] : rect ? Math.max(0, 5000 - rect[3]) : 0);
	}

	destroy(): void {
		this.destroyed = true;
		this.observer?.disconnect();
		this.resizeObs.disconnect();
		for (const p of this.pages) this.release(p);
		void this.doc?.destroy();
		this.el.remove();
	}
}

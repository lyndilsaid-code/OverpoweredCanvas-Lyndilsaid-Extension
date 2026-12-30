/**
 * An EPUB on screen (Lyndilsaid Extension): one chapter at a time, scrolled, in the page of the
 * view (no frame), with the book's own styles kept inside it. Text size, font, line height, width
 * and colors are the reader's (settings), and highlights are CFIs: they stay on their words
 * whatever the look.
 */
import { type App, type TFile } from "obsidian";
import { cfiToRange, parseCfi, pointToCfi, rangeToCfi, type ParsedCfi } from "./cfi";
import { EpubBook, type Chapter } from "./epub-book";
import { anchorCfi, type Anchor } from "./links";
import { arrowColor, highlightFill, type SelectionPlace, type ShownHighlight, type Surface } from "./surface";
import { arrowNear, makeArrowSvg, renderArrows, unionBox, type ArrowHit, type Box, type ShownArrow } from "./arrows";

export interface EpubLook {
	/** Text size in percent of normal. */
	fontSize: number;
	/** A CSS font family, "" = the book's own. */
	font: string;
	/** Line height, 0 = the book's own. */
	lineHeight: number;
	/** Widest a line gets, in em (0 = the whole view). */
	width: number;
	theme: "auto" | "light" | "sepia" | "dark";
	justify: boolean;
	/** Pages turned sideways instead of a scrolled chapter. */
	paged: boolean;
	/** Empty room on each side of the text, in % of the view's width (whatever the text size). */
	margin: number;
}

const SCOPE = ".opc-epub-body";
const THEMES: Record<Exclude<EpubLook["theme"], "auto">, { bg: string; fg: string; link: string }> = {
	light: { bg: "#ffffff", fg: "#1f1f1f", link: "#1c6bd1" },
	sepia: { bg: "#f4ecd8", fg: "#4b3a2a", link: "#8a4b14" },
	dark: { bg: "#1b1b1d", fg: "#d8d8d8", link: "#7fb3ff" },
};

/** One selector of the book's CSS, made to apply only inside the reader's page. */
export function scopeSelector(sel: string): string {
	const s = sel.trim();
	if (!s) return s;
	if (/^(html|:root)\s*$/i.test(s)) return SCOPE;
	const rest = s.replace(/^(html|:root)\s+/i, "").replace(/^body\b/i, SCOPE);
	return rest.startsWith(SCOPE) ? rest : `${SCOPE} ${rest}`;
}

/** Font sizes in px or rem follow the reader's text size (they become relative to its "rem"). */
export function relativeSizes(css: string): string {
	return css.replace(/(font-size\s*:\s*)(-?[\d.]+)(px|rem)\b/gi, (_m, head: string, n: string, unit: string) => {
		const rem = unit.toLowerCase() === "px" ? Number(n) / 16 : Number(n);
		return `${head}calc(var(--opc-epub-rem) * ${Number(rem.toFixed(4))})`;
	});
}

function scopeRules(rules: CSSRuleList): string {
	const out: string[] = [];
	for (const rule of Array.from(rules)) {
		if (rule instanceof CSSStyleRule) out.push(`${rule.selectorText.split(",").map(scopeSelector).join(", ")} { ${relativeSizes(rule.style.cssText)} }`);
		else if (rule instanceof CSSMediaRule) out.push(`@media ${rule.conditionText} { ${scopeRules(rule.cssRules)} }`);
		else if (rule instanceof CSSFontFaceRule) out.push(rule.cssText);
		else if (typeof CSSSupportsRule !== "undefined" && rule instanceof CSSSupportsRule) out.push(`@supports ${rule.conditionText} { ${scopeRules(rule.cssRules)} }`);
	}
	return out.join("\n");
}

function scopeCss(css: string): string {
	try {
		const sheet = new CSSStyleSheet();
		sheet.replaceSync(css);
		return scopeRules(sheet.cssRules);
	} catch {
		return "";
	}
}

export class EpubSurface implements Surface {
	readonly el: HTMLElement;
	private readonly page: HTMLElement;
	private readonly bookStyle: HTMLStyleElement;
	private readonly lookStyle: HTMLStyleElement;
	private readonly body: HTMLElement;
	private readonly hlEl: HTMLElement;
	private readonly navEl: HTMLElement;
	book: EpubBook | null = null;
	index = -1;
	private chapter: Chapter | null = null;
	private shown: readonly ShownHighlight[] = [];
	private boxes: { key: string; x: number; y: number; w: number; h: number }[] = [];
	/** Arrows between highlights (null while their button is off). */
	private arrows: readonly ShownArrow[] | null = null;
	private arrowSvg: SVGSVGElement | null = null;
	private arrowHits: ArrowHit[] = [];
	private resizeObs: ResizeObserver;
	onStatus: () => void = () => {};
	onAway: (book: string, anchor: Anchor) => void = () => {};
	/** Pages: a tap at the sides or a swipe turns them (off while a tool of the view is on). */
	gestures = true;
	/** With a tool on: a finger's swipe still turns the page (the pen draws). */
	fingerSwipe = false;
	/** Pages mode: the column width and gap (px), and the page shown. */
	private cols = { w: 0, gap: 40 };
	private pageAt = 0;
	/** Labels of the chapter buttons (translated by the view). */
	labels = { previous: "Previous chapter", next: "Next chapter", page: "p." };

	constructor(
		private readonly app: App,
		private readonly file: TFile,
		parent: HTMLElement,
		private look: EpubLook,
	) {
		this.el = parent.createDiv({ cls: "opc-reader-scroll opc-epub-scroll" });
		this.page = this.el.createDiv({ cls: "opc-epub-page" });
		this.bookStyle = this.page.createEl("style");
		this.lookStyle = this.page.createEl("style");
		this.body = this.page.createDiv({ cls: "opc-epub-body" });
		this.hlEl = this.page.createDiv({ cls: "opc-reader-hl-layer" });
		this.navEl = this.el.createDiv({ cls: "opc-epub-nav" });
		this.el.addEventListener("scroll", () => this.onStatus(), { passive: true });
		this.body.addEventListener("click", (e) => this.onLink(e));
		this.applyLook();
		let width = 0;
		let height = 0;
		this.resizeObs = new ResizeObserver(() => {
			if (Math.abs(this.el.clientWidth - width) < 2 && (!this.paged() || Math.abs(this.el.clientHeight - height) < 2)) return;
			const keep = this.paged() && width ? this.position() : null;
			width = this.el.clientWidth;
			height = this.el.clientHeight;
			this.layoutPages();
			if (keep) void this.restore(keep);
			else this.redraw();
		});
		this.resizeObs.observe(this.el);
		this.attachPageGestures();
	}

	// ---------- pages mode ----------

	paged(): boolean {
		return this.look.paged;
	}

	/** Pages mode: the chapter in columns as wide as the view, one shown at a time. */
	private layoutPages(): void {
		const b = this.body.style;
		if (!this.paged()) {
			for (const k of ["width", "height", "column-width", "column-gap", "column-fill", "overflow", "padding", "margin", "max-width"]) b.removeProperty(k);
			this.body.scrollLeft = 0;
			return;
		}
		const cs = getComputedStyle(this.page);
		const px = (v: string) => parseFloat(v) || 0;
		const innerW = this.el.clientWidth - px(cs.paddingLeft) - px(cs.paddingRight);
		const innerH = this.el.clientHeight - px(cs.paddingTop) - px(cs.paddingBottom);
		const rem = (16 * this.look.fontSize) / 100;
		const w = Math.max(120, Math.floor(this.look.width ? Math.min(innerW, this.look.width * rem) : innerW));
		this.cols = { w, gap: 40 };
		const set = (k: string, v: string) => b.setProperty(k, v, "important");
		set("width", `${w}px`);
		set("max-width", "none");
		set("height", `${Math.max(80, Math.floor(innerH))}px`);
		set("column-width", `${w}px`);
		set("column-gap", `${this.cols.gap}px`);
		set("column-fill", "auto");
		set("overflow", "hidden");
		set("padding", "0");
		set("margin", "0 auto");
		this.body.style.setProperty("--opc-epub-h", `${Math.max(80, Math.floor(innerH))}px`);
		this.goPage(Math.min(this.pageAt, this.pageCount() - 1), false);
	}

	pageCount(): number {
		if (!this.paged()) return 1;
		const step = this.cols.w + this.cols.gap;
		return Math.max(1, Math.round((this.body.scrollWidth + this.cols.gap) / step));
	}

	private goPage(n: number, draw = true): void {
		this.pageAt = Math.max(0, Math.min(n, this.pageCount() - 1));
		this.body.scrollLeft = this.pageAt * (this.cols.w + this.cols.gap);
		if (draw) {
			this.redraw();
			this.onStatus();
		}
	}

	/** Pages mode: the page of the chapter shown (from 0). */
	pageIndex(): number {
		return this.pageAt;
	}

	/** Pages mode: shows page `n` of the chapter (from 0). */
	showPage(n: number): void {
		if (this.paged()) this.goPage(n);
	}

	/** The page of the chapter a box on screen is on. */
	private pageOfRect(r: DOMRect): number {
		const b = this.body.getBoundingClientRect();
		return Math.max(0, Math.floor((r.left + r.width / 2 - b.left + this.body.scrollLeft) / (this.cols.w + this.cols.gap)));
	}

	/** Shows the place of a box: its page (pages mode) or scrolled to it. */
	private bringIntoView(r: DOMRect, from: number): void {
		if (this.paged()) this.goPage(this.pageOfRect(r));
		else this.el.scrollTop += r.top - this.el.getBoundingClientRect().top - from;
	}

	async nextPage(): Promise<void> {
		if (this.pageAt < this.pageCount() - 1) return this.goPage(this.pageAt + 1);
		if (this.index < this.chapters() - 1) await this.showChapter(this.index + 1);
	}

	async previousPage(): Promise<void> {
		if (this.pageAt > 0) return this.goPage(this.pageAt - 1);
		if (this.index > 0 && (await this.showChapter(this.index - 1))) this.goPage(this.pageCount() - 1);
	}

	private attachPageGestures(): void {
		let start: { x: number; y: number; t: number } | null = null;
		const selected = () => {
			const sel = document.getSelection();
			return !!sel && !sel.isCollapsed;
		};
		this.el.addEventListener("touchstart", (e) => {
			start = e.touches.length === 1 ? { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY, t: Date.now() } : null;
		}, { passive: true });
		this.el.addEventListener("touchend", (e) => {
			const s = start;
			start = null;
			const t = e.changedTouches[0];
			const finger = !!t && (t as Touch & { touchType?: string }).touchType !== "stylus";
			if (!s || !t || !this.paged() || !(this.gestures || (this.fingerSwipe && finger)) || selected()) return;
			const dx = t.clientX - s.x;
			const dy = t.clientY - s.y;
			if (Math.abs(dx) > 50 && Math.abs(dx) > 1.5 * Math.abs(dy) && Date.now() - s.t < 800) {
				this.swiped = Date.now();
				void (dx < 0 ? this.nextPage() : this.previousPage());
			}
		});
		this.el.addEventListener("click", (e) => {
			if (!this.paged() || !this.gestures || Date.now() - this.swiped < 500 || selected()) return;
			if ((e.target as HTMLElement).closest("a[href], button")) return;
			if (this.highlightAt(e.clientX, e.clientY)) return;
			const r = this.el.getBoundingClientRect();
			const f = (e.clientX - r.left) / r.width;
			if (f < 0.3) void this.previousPage();
			else if (f > 0.7) void this.nextPage();
		});
		let wheelAt = 0;
		this.el.addEventListener("wheel", (e) => {
			if (!this.paged() || e.ctrlKey || e.metaKey) return;
			e.preventDefault();
			const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
			if (Math.abs(d) < 4 || Date.now() - wheelAt < 350) return;
			wheelAt = Date.now();
			void (d > 0 ? this.nextPage() : this.previousPage());
		}, { passive: false });
	}

	private swiped = 0;

	async load(): Promise<void> {
		this.book = await EpubBook.open(await this.app.vault.readBinary(this.file));
		await this.showChapter(0);
	}

	chapters(): number {
		return this.book?.spine.length ?? 0;
	}

	async showChapter(i: number): Promise<boolean> {
		const book = this.book;
		if (!book || i < 0 || i >= book.spine.length) return false;
		const chapter = await book.chapter(i);
		if (!chapter) return false;
		this.index = i;
		this.chapter = chapter;
		this.bookStyle.textContent = chapter.css.map(scopeCss).join("\n");
		this.body.empty();
		const src = chapter.doc.body ?? Array.from(chapter.doc.documentElement.children).find((c) => c.localName === "body");
		this.body.className = `opc-epub-body ${src?.getAttribute("class") ?? ""}`.trim();
		for (const node of Array.from(src?.childNodes ?? [])) this.body.appendChild(document.importNode(node, true));
		// Nothing of the book runs: scripts stay text, no event attributes (the structure stays for CFIs).
		for (const el of Array.from(this.body.querySelectorAll("*"))) {
			for (const attr of Array.from(el.attributes)) if (/^on/i.test(attr.name)) el.removeAttribute(attr.name);
			if (el.localName === "script") el.setAttribute("type", "text/plain");
		}
		this.renderNav();
		this.el.scrollTop = 0;
		this.pageAt = 0;
		await this.imagesLoaded();
		this.layoutPages();
		this.redraw();
		this.onStatus();
		return true;
	}

	private renderNav(): void {
		this.navEl.empty();
		const button = (text: string, to: number) => {
			const b = this.navEl.createEl("button", { text });
			b.addEventListener("click", () => void this.showChapter(to));
		};
		if (this.index > 0) button(`← ${this.labels.previous}`, this.index - 1);
		if (this.index < this.chapters() - 1) button(`${this.labels.next} →`, this.index + 1);
	}

	private async imagesLoaded(): Promise<void> {
		const imgs = Array.from(this.body.querySelectorAll("img")).filter((i) => !i.complete);
		if (!imgs.length) return;
		await Promise.race([Promise.all(imgs.map((img) => new Promise<void>((done) => ((img.onload = () => done()), (img.onerror = () => done()))))), new Promise<void>((done) => window.setTimeout(done, 1500))]);
	}

	private onLink(e: MouseEvent): void {
		const a = (e.target as HTMLElement).closest<HTMLAnchorElement>("a[href]");
		if (!a || !this.book) return;
		e.preventDefault();
		const href = a.getAttribute("href") ?? "";
		if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return void window.open(href, "_blank");
		const to = this.book.linkTarget(this.index, href);
		if (!to) return;
		void (async () => {
			if (to.spine !== this.index) await this.showChapter(to.spine);
			if (to.fragment) this.showElement(this.body.querySelector(`[id="${CSS.escape(to.fragment)}"]`));
		})();
	}

	private showElement(el: Element | null): void {
		if (!el) return;
		if (this.paged()) this.goPage(this.pageOfRect(el.getBoundingClientRect()));
		else el.scrollIntoView();
	}

	setLook(look: EpubLook): void {
		const keep = this.position();
		this.look = look;
		this.applyLook();
		if (keep) void this.restore(keep);
		else this.redraw();
	}

	private applyLook(): void {
		const l = this.look;
		const theme = l.theme === "auto" ? null : THEMES[l.theme];
		const rules = [
			`.opc-epub-page { --opc-epub-rem: ${(16 * l.fontSize) / 100}px; background: ${theme?.bg ?? "var(--background-primary)"}; color: ${theme?.fg ?? "var(--text-normal)"}; }`,
			`${SCOPE} { font-size: var(--opc-epub-rem) !important; ${l.width ? `max-width: ${l.width}em;` : ""} }`,
			`${SCOPE} :not(a) { color: inherit !important; }`,
			`${SCOPE} a { color: ${theme?.link ?? "var(--text-accent)"} !important; }`,
			`${SCOPE} img, ${SCOPE} svg { max-width: 100%; height: auto; }`,
		];
		if (l.font) rules.push(`${SCOPE}, ${SCOPE} *:not(code):not(pre) { font-family: ${l.font} !important; }`);
		if (l.lineHeight) rules.push(`${SCOPE}, ${SCOPE} :is(p, li, div, blockquote, span, dd, dt, td) { line-height: ${l.lineHeight} !important; }`);
		if (l.justify) rules.push(`${SCOPE} :is(p, li, blockquote, dd) { text-align: justify !important; hyphens: auto; }`);
		if (l.paged) rules.push(`${SCOPE} img, ${SCOPE} svg { max-height: var(--opc-epub-h); object-fit: contain; }`, `${SCOPE} * { break-inside: auto; }`);
		this.lookStyle.textContent = rules.join("\n");
		// Side margins: room on the page's sides (a share of the view, so a bigger text keeps them).
		const side = l.margin > 0 ? `calc(1.25em + ${l.margin}%)` : "";
		this.page.style.paddingLeft = side;
		this.page.style.paddingRight = side;
		this.el.toggleClass("is-paged", l.paged);
		this.layoutPages();
	}

	private spineCfi(): string {
		return this.book?.spine[this.index]?.cfi ?? "/6/2";
	}

	selection(): SelectionPlace | null {
		const sel = document.getSelection();
		if (!sel || !sel.rangeCount || sel.isCollapsed || !this.chapter) return null;
		const range = sel.getRangeAt(0);
		if (!this.body.contains(range.startContainer) || !this.body.contains(range.endContainer)) return null;
		const text = range.toString().trim();
		if (!text) return null;
		const cfi = rangeToCfi(this.spineCfi(), this.chapter.bodyStep, this.body, { node: range.startContainer, offset: range.startOffset }, { node: range.endContainer, offset: range.endOffset });
		return cfi ? { anchor: `cfi=${cfi}`, text, rect: range.getBoundingClientRect() } : null;
	}

	/** The picture of the book under (x, y): its file in the book and its place (a CFI around it). */
	imageAt(x: number, y: number): { path: string; anchor: Anchor; rect: DOMRect } | null {
		if (!this.chapter) return null;
		const hit = document.elementsFromPoint(x, y).find((e) => this.body.contains(e) && (e.localName === "img" || e.localName === "image" || e.localName === "svg"));
		const el = hit?.localName === "svg" ? hit.querySelector("image") : hit;
		const path = el?.getAttribute("data-opc-src");
		const parent = el?.parentNode;
		if (!el || !path || !parent) return null;
		const idx = Array.prototype.indexOf.call(parent.childNodes, el) as number;
		const cfi = rangeToCfi(this.spineCfi(), this.chapter.bodyStep, this.body, { node: parent, offset: idx }, { node: parent, offset: idx });
		return cfi ? { path, anchor: `cfi=${cfi}`, rect: (hit ?? el).getBoundingClientRect() } : null;
	}

	/** The bytes of a file of the book. */
	fileBytes(path: string): Promise<Uint8Array | null> {
		return this.book?.bytes(path) ?? Promise.resolve(null);
	}

	private rangeOf(cfi: ParsedCfi): Range | null {
		if (cfi.spineIndex !== this.index) return null;
		return cfiToRange(document, this.body, cfi);
	}

	show(list: readonly ShownHighlight[]): void {
		this.shown = list;
		this.redraw();
	}

	private redraw(): void {
		this.hlEl.empty();
		this.boxes = [];
		const box = this.page.getBoundingClientRect();
		// Pages mode: only what is on the page shown.
		const seen = this.paged() ? this.body.getBoundingClientRect() : null;
		for (const h of this.shown) {
			const raw = anchorCfi(h.anchor);
			const cfi = raw ? parseCfi(raw) : null;
			const range = cfi ? this.rangeOf(cfi) : null;
			if (!range) continue;
			for (const r of Array.from(range.getClientRects())) {
				if (r.width < 0.5 || r.height < 0.5) continue;
				if (seen && (r.left + r.width / 2 < seen.left || r.left + r.width / 2 > seen.right)) continue;
				const b = { x: r.left - box.left, y: r.top - box.top, w: r.width, h: r.height };
				const div = this.hlEl.createDiv({ cls: `opc-reader-hl${h.linked ? " is-linked" : ""}${h.picked ? " is-picked" : ""}${h.underline ? " is-underline" : ""}${h.underline && h.arrowed ? " is-arrowed" : ""}`, attr: { "data-key": h.key } });
				Object.assign(div.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });
				div.style.setProperty("--opc-hl", highlightFill(h.color, 0.38));
				div.style.setProperty("--opc-hl-line", highlightFill(h.color, 0.9));
				if (h.underline) div.style.setProperty("--opc-ul", h.color);
				if (h.underline && h.width) div.style.setProperty("--opc-ul-w", `${h.width}px`);
				this.boxes.push({ key: h.key, ...b });
			}
		}
		if (this.arrows) this.drawArrows();
	}

	showArrows(list: readonly ShownArrow[] | null): void {
		this.arrows = list;
		if (list) return this.drawArrows();
		this.arrowSvg?.remove();
		this.arrowSvg = null;
		this.arrowHits = [];
	}

	/** The arrows of the chapter (of the page, in pages mode), over its text. */
	private drawArrows(): void {
		const list = this.arrows;
		if (!list) return;
		const boxes = new Map<string, Box[]>();
		for (const b of this.boxes) {
			const l = boxes.get(b.key) ?? [];
			l.push(b);
			boxes.set(b.key, l);
		}
		const svg = (this.arrowSvg ??= makeArrowSvg(this.page));
		this.arrowHits = renderArrows(svg, list, (key) => unionBox(boxes.get(key) ?? []), arrowColor, (anchor, book) => (book ? this.onAway(book, anchor) : void this.goTo(anchor)));
	}

	/** Squares are on PDF pages only (an EPUB's text flows again): none here. */
	squareAt(): string | null {
		return null;
	}

	pointAnchor(): Anchor | null {
		return null;
	}

	arrowAt(x: number, y: number): string | null {
		if (!this.arrows || !this.arrowHits.length) return null;
		const box = this.page.getBoundingClientRect();
		return arrowNear(this.arrowHits, x - box.left, y - box.top, 12);
	}

	/** The words of a place in the chapter shown (null elsewhere). */
	textOf(anchor: Anchor): string | null {
		const raw = anchorCfi(anchor);
		const cfi = raw ? parseCfi(raw) : null;
		return cfi ? (this.rangeOf(cfi)?.toString().trim() ?? null) : null;
	}

	highlightAt(x: number, y: number): string | null {
		const box = this.page.getBoundingClientRect();
		const lx = x - box.left;
		const ly = y - box.top;
		return this.boxes.find((b) => lx >= b.x - 2 && lx <= b.x + b.w + 2 && ly >= b.y - 2 && ly <= b.y + b.h + 2)?.key ?? null;
	}

	rectsOf(key: string): DOMRect[] {
		return Array.from(this.hlEl.querySelectorAll<HTMLElement>(`.opc-reader-hl[data-key="${CSS.escape(key)}"]`)).map((e) => e.getBoundingClientRect());
	}

	/** The point of the text at the top of the view, as a CFI. */
	position(): string | null {
		if (!this.chapter) return null;
		const r = this.paged() ? this.body.getBoundingClientRect() : this.el.getBoundingClientRect();
		const b = this.body.getBoundingClientRect();
		const doc = document as Document & { caretRangeFromPoint?(x: number, y: number): Range | null; caretPositionFromPoint?(x: number, y: number): { offsetNode: Node; offset: number } | null };
		for (const dy of [12, 40, 80, 140]) {
			const x = Math.max(b.left + 8, r.left + 24);
			const y = r.top + dy;
			let node: Node | null = null;
			let offset = 0;
			const range = doc.caretRangeFromPoint?.(x, y);
			if (range) {
				node = range.startContainer;
				offset = range.startOffset;
			} else {
				const pos = doc.caretPositionFromPoint?.(x, y);
				if (pos) {
					node = pos.offsetNode;
					offset = pos.offset;
				}
			}
			if (node && this.body.contains(node)) {
				const cfi = pointToCfi(this.spineCfi(), this.chapter.bodyStep, this.body, { node, offset });
				if (cfi) return cfi;
			}
		}
		return `${this.spineCfi()}!/${this.chapter.bodyStep}`;
	}

	async restore(position: string): Promise<void> {
		const cfi = parseCfi(position);
		if (!cfi) return;
		if (cfi.spineIndex !== this.index && !(await this.showChapter(cfi.spineIndex))) return;
		const range = cfi.start ? this.rangeOf(cfi) : null;
		const rect = range?.getClientRects()[0] ?? range?.getBoundingClientRect();
		if (rect) this.bringIntoView(rect as DOMRect, 12);
		this.redraw();
		this.onStatus();
	}

	async goTo(anchor: Anchor, flash = true): Promise<void> {
		const raw = anchorCfi(anchor);
		const cfi = raw ? parseCfi(raw) : null;
		if (!cfi) return;
		if (cfi.spineIndex !== this.index && !(await this.showChapter(cfi.spineIndex))) return;
		const range = this.rangeOf(cfi);
		if (!range) return;
		const rects = Array.from(range.getClientRects());
		const first = rects[0];
		if (first) this.bringIntoView(first, this.el.clientHeight / 3);
		if (!flash) return;
		const box = this.page.getBoundingClientRect();
		const marks = Array.from(range.getClientRects()).map((r) => {
			const m = this.page.createDiv({ cls: "opc-reader-flash" });
			Object.assign(m.style, { left: `${r.left - box.left}px`, top: `${r.top - box.top}px`, width: `${r.width}px`, height: `${r.height}px` });
			return m;
		});
		window.setTimeout(() => marks.forEach((m) => m.remove()), 1800);
	}

	/** A chapter (and a place in it) from the table of contents. */
	async goToChapter(spine: number, fragment = ""): Promise<void> {
		if (spine !== this.index) await this.showChapter(spine);
		if (fragment) this.showElement(this.body.querySelector(`[id="${CSS.escape(fragment)}"]`));
	}

	/** The title of the chapter shown (from the table of contents). */
	chapterLabel(): string {
		let label = "";
		for (const e of this.book?.toc ?? []) if (e.spine <= this.index) label = e.label;
		return label;
	}

	status(): string {
		const n = this.chapters();
		if (!n) return "";
		if (this.paged()) return `${this.index + 1} / ${n} · ${this.labels.page} ${this.pageAt + 1} / ${this.pageCount()}`;
		const scrolled = this.el.scrollHeight > this.el.clientHeight ? Math.round((100 * this.el.scrollTop) / (this.el.scrollHeight - this.el.clientHeight)) : 100;
		return `${this.index + 1} / ${n} · ${scrolled}%`;
	}

	order(anchor: Anchor): number {
		const raw = anchorCfi(anchor);
		const cfi = raw ? parseCfi(raw) : null;
		if (!cfi) return 0;
		const steps = cfi.start.split(/[/:]/).filter(Boolean).map(Number);
		let k = 0;
		steps.slice(0, 5).forEach((s, i) => (k += s * Math.pow(200, 4 - i)));
		return cfi.spineIndex * 1e12 + k;
	}

	destroy(): void {
		this.resizeObs.disconnect();
		this.book?.close();
		this.el.remove();
	}
}

/**
 * A study book on screen: its pieces one under the other, to read, highlight and put in order, and
 * beside them any PDF of the vault, whose paragraphs are picked and added (Lyndilsaid Extension, 2 Jan).
 */
import { FuzzySuggestModal, ItemView, MarkdownRenderer, Menu, Notice, TFile, setIcon, type App, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import { logError } from "../../core/log";
import type { ModuleContext } from "../../core/module";
import type { I18nKey } from "../../i18n";
import type { Books } from "./books";
import type { Highlight, HighlightStore } from "./highlights";
import { anchorPage, anchorRect, type Anchor } from "./links";
import { FLOW_SIZES } from "./reflow-page";
import type { ReaderSettings } from "./settings";
import { inPiece, letters, nearest, pieceId, readStudy, spanOf, studyName, writeStudy, type Piece } from "./study";
import type { StudyBooks } from "./study-books";
import { StudySource } from "./study-source";
import { highlightFill } from "./surface";

export const STUDY_VIEW = "opc-study";
/** Colors for a whole paragraph: light, the words stay easy to read. */
const PAPERS = ["#fff3bf", "#d3f9d8", "#d0ebff", "#ffe3e3", "#f3d9fa", "#e9ecef"];
const SAVE_MS = 400;

export interface StudyHost {
	ctx: ModuleContext<ReaderSettings>;
	books: Books;
	study: StudyBooks;
	openPlace(book: TFile, subpath: string): void;
	openLibrary(leaf: WorkspaceLeaf, folder?: string): void;
}

export class PdfPicker extends FuzzySuggestModal<TFile> {
	constructor(app: App, placeholder: string, private readonly list: TFile[], private readonly pick: (f: TFile) => void) {
		super(app);
		this.setPlaceholder(placeholder);
	}
	getItems(): TFile[] {
		return this.list;
	}
	getItemText(f: TFile): string {
		return f.path;
	}
	onChooseItem(f: TFile): void {
		this.pick(f);
	}
}

interface Origin {
	file: TFile;
	source: StudySource;
	store: HighlightStore | null;
}

/** The text nodes of an element, as they are counted in its letters. */
function textNodes(el: HTMLElement): Text[] {
	const out: Text[] = [];
	const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
	for (let n = walk.nextNode(); n; n = walk.nextNode()) out.push(n as Text);
	return out;
}

export class StudyView extends ItemView {
	file: TFile | null = null;
	private pieces: readonly Piece[] = [];
	private readonly picked = new Set<string>();
	private cut: readonly Piece[] = [];
	private several = false;
	private marking = false;
	private editing: string | null = null;
	private past: (readonly Piece[])[] = [];
	private written = "";
	private timer = 0;
	private readonly els = new Map<string, { el: HTMLElement; piece: Piece; drawn: boolean }>();
	private readonly origins = new Map<string, Promise<Origin | null>>();
	private bar!: HTMLElement;
	private main!: HTMLElement;
	private list!: HTMLElement;
	private actions!: HTMLElement;
	private selBar!: HTMLElement;
	private side: SourcePane | null = null;
	private sideEl!: HTMLElement;
	private seen: IntersectionObserver | null = null;

	constructor(leaf: WorkspaceLeaf, private readonly host: StudyHost) {
		super(leaf);
		this.navigation = true;
	}

	private t = (key: I18nKey, vars?: Record<string, string | number>): string => this.host.ctx.t(key, vars);
	getViewType(): string {
		return STUDY_VIEW;
	}
	getDisplayText(): string {
		return this.file ? studyName(this.file.path) : this.t("reader.study");
	}
	override getIcon(): string {
		return "notebook-tabs";
	}
	override getState(): Record<string, unknown> {
		return { file: this.file?.path ?? null };
	}

	override async onOpen(): Promise<void> {
		const el = this.contentEl;
		el.empty();
		el.addClass("opc-study");
		this.bar = el.createDiv({ cls: "opc-reader-bar opc-study-bar" });
		const body = el.createDiv({ cls: "opc-study-body" });
		this.main = body.createDiv({ cls: "opc-study-main" });
		this.list = this.main.createDiv({ cls: "opc-study-list", attr: { dir: "auto" } });
		this.sideEl = body.createDiv({ cls: "opc-study-side" });
		this.actions = el.createDiv({ cls: "opc-study-actions" });
		this.selBar = el.createDiv({ cls: "opc-reader-selbar opc-study-selbar" });
		this.selBar.hide();
		this.seen = new IntersectionObserver((list) => {
			for (const e of list) if (e.isIntersecting) this.draw((e.target as HTMLElement).dataset.id!);
		}, { root: this.main, rootMargin: "900px" });
		this.registerDomEvent(this.list, "click", (e) => this.tapped(e));
		this.registerDomEvent(document, "selectionchange", () => this.selectionSoon());
		this.markWithPen();
		this.register(this.host.books.onChange((store) => this.booksChanged(store)));
		this.registerEvent(this.app.vault.on("modify", (f) => f === this.file && void this.changedOutside()));
		this.registerEvent(this.app.vault.on("rename", (f, was) => {
			if (!this.file) return;
			if (f === this.file) this.head();
			else void this.forgetOrigin(was);
		}));
		this.host.study.views.add(this);
		this.look();
		await Promise.resolve();
	}

	override async onClose(): Promise<void> {
		await this.leave();
		this.seen?.disconnect();
		this.host.study.views.delete(this);
	}

	override async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const path = (state as { file?: string } | null)?.file;
		const file = typeof path === "string" ? this.app.vault.getAbstractFileByPath(path) : null;
		if (file instanceof TFile && file !== this.file) {
			await this.leave();
			this.file = file;
			this.past = [];
			this.picked.clear();
			this.els.clear();
			this.list.empty();
			this.written = await this.app.vault.read(file);
			this.pieces = readStudy(this.written);
			this.render();
			const at = this.host.study.placeIn(file);
			if (at) this.els.get(at)?.el.scrollIntoView({ block: "center" });
		}
		await super.setState(state, result);
	}

	/** What is not written yet is written, and the PDFs are let go. */
	private async leave(): Promise<void> {
		this.side?.close();
		this.side = null;
		this.sideEl?.hide();
		await this.flush();
		for (const o of this.origins.values()) void o.then((x) => this.close(x));
		this.origins.clear();
	}
	private close(o: Origin | null): void {
		o?.source.close();
		if (o?.store) this.host.books.leave(o.store);
	}
	private async forgetOrigin(path: string): Promise<void> {
		const o = this.origins.get(path);
		this.origins.delete(path);
		if (o) this.close(await o);
	}

	settingsChanged(): void {
		this.look();
		this.head();
	}
	private look(): void {
		const { flow } = this.host.ctx.settings;
		const { style } = this.list;
		style.setProperty("--opc-flow-size", `${flow.size}px`);
		style.setProperty("--opc-flow-font", flow.font || "var(--font-text)");
		style.setProperty("--opc-flow-line", String(flow.lineHeight));
		style.setProperty("--opc-flow-align", flow.justify ? "justify" : "start");
		style.maxWidth = flow.width ? `${flow.width}ch` : "none";
	}

	// ---------- the file ----------

	private set(next: readonly Piece[]): void {
		this.past.push(this.pieces);
		if (this.past.length > 60) this.past.shift();
		this.pieces = next;
		this.render();
		this.saveSoon();
	}
	undo(): void {
		const was = this.past.pop();
		if (!was) return;
		this.pieces = was;
		this.render();
		this.saveSoon();
	}
	private saveSoon(): void {
		window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => void this.flush(), SAVE_MS);
	}
	private async flush(): Promise<void> {
		if (!this.timer) return;
		window.clearTimeout(this.timer);
		this.timer = 0;
		const { file } = this;
		const text = writeStudy(this.pieces);
		if (!file || text === this.written) return;
		this.written = text;
		await this.app.vault.modify(file, text).catch((e) => {
			logError("[overpowered-canvas] study book", e);
			new Notice(this.t("reader.study.notSaved"), 0);
		});
	}
	/** Written by someone else (Obsidian's editor, another device): shown as it is now. */
	private async changedOutside(): Promise<void> {
		if (!this.file || this.timer) return;
		const text = await this.app.vault.read(this.file);
		if (text === this.written || this.timer) return;
		this.written = text;
		this.past.push(this.pieces);
		this.pieces = readStudy(text);
		this.render();
	}

	/** Pieces after the ones picked (else where they went last, else at the end). */
	insert(made: readonly Piece[]): void {
		if (!made.length) return;
		const ids = this.pieces.filter((p) => this.picked.has(p.id));
		const after = ids.at(-1)?.id ?? (this.file && this.host.study.placeIn(this.file));
		const at = this.pieces.findIndex((p) => p.id === after);
		const next = [...this.pieces];
		next.splice(at < 0 ? next.length : at + 1, 0, ...made);
		this.picked.clear();
		this.picked.add(made.at(-1)!.id);
		this.keepPlace();
		this.set(next);
		this.els.get(made[0]!.id)?.el.scrollIntoView({ block: "nearest" });
	}
	private keepPlace(): void {
		const lastOne = this.pieces.filter((p) => this.picked.has(p.id)).at(-1)?.id ?? [...this.picked].at(-1);
		if (this.file && lastOne) this.host.study.setPlace(this.file, lastOne);
	}

	// ---------- the bar ----------

	private button(at: HTMLElement, icon: string, label: string, run: (e: MouseEvent) => void, on = false): HTMLElement {
		const b = at.createEl("button", { cls: "clickable-icon opc-reader-button", attr: { "aria-label": label } });
		setIcon(b, icon);
		b.toggleClass("is-active", on);
		b.addEventListener("click", run);
		return b;
	}

	private head(): void {
		const { bar, file } = this;
		if (!file) return;
		const { settings } = this.host.ctx;
		bar.empty();
		this.button(bar, "library", this.t("reader.library"), () => this.host.openLibrary(this.leaf, file.parent?.path));
		bar.createDiv({ cls: "opc-reader-title", text: studyName(file.path) });
		bar.createDiv({ cls: "opc-reader-status", text: this.t("reader.study.count", { n: this.pieces.length }) });
		this.named(bar, "book-plus", "reader.study.fromPdf", () => this.toggleSide(), !!this.side).addClass("opc-study-add");
		this.button(bar, "text-cursor-input", this.t("reader.study.own"), () => this.writeOwn()).addClass("opc-study-own");
		const size = (by: number) => void this.host.ctx.updateSettings({ flow: { ...settings.flow, size: Math.min(FLOW_SIZES[1], Math.max(FLOW_SIZES[0], settings.flow.size + by)) } });
		this.button(bar, "zoom-out", this.t("reader.zoomOut"), () => size(-2));
		this.button(bar, "zoom-in", this.t("reader.zoomIn"), () => size(2));
		this.button(bar, "highlighter", this.t("reader.highlighter"), () => {
			this.marking = !this.marking;
			this.head();
		}, this.marking).addClass("opc-study-marker");
		if (this.marking) {
			const dots = bar.createDiv({ cls: "opc-reader-bar-colors" });
			for (const color of settings.colors) {
				const b = dots.createEl("button", { cls: "opc-reader-color", attr: { "aria-label": this.t("reader.highlight") } });
				b.style.setProperty("--opc-color", color);
				b.toggleClass("is-active", color === settings.lastColor);
				b.addEventListener("click", () => void this.host.ctx.updateSettings({ lastColor: color }));
			}
		}
		this.button(bar, "undo-2", this.t("reader.study.undo"), () => this.undo()).toggleClass("is-disabled", !this.past.length);
		const out = this.named(bar, "file-output", "reader.study.md", () => void this.host.study.toMarkdown(file, this.pieces));
		out.addClass("opc-study-markdown");
		out.setAttribute("aria-label", this.t("reader.study.markdown"));
		this.contentEl.toggleClass("has-side", !!this.side);
		this.contentEl.toggleClass("is-marking", this.marking);
	}
	/** A button with its name beside it. */
	private named(at: HTMLElement, icon: string, key: I18nKey, run: (e: MouseEvent) => void, on = false): HTMLElement {
		const b = at.createEl("button", { cls: "opc-study-named" });
		setIcon(b.createSpan(), icon);
		b.createSpan({ text: this.t(key) });
		b.toggleClass("is-active", on);
		b.addEventListener("click", run);
		return b;
	}

	// ---------- the pieces ----------

	private render(): void {
		const there = new Set(this.pieces.map((p) => p.id));
		for (const [id, { el }] of this.els) if (!there.has(id)) {
			this.seen?.unobserve(el);
			el.remove();
			this.els.delete(id);
		}
		for (const id of this.picked) if (!there.has(id)) this.picked.delete(id);
		let next = this.list.firstElementChild;
		for (const p of this.pieces) {
			let e = this.els.get(p.id);
			if (!e || e.piece !== p) {
				const el = e?.el ?? createDiv({ attr: { "data-id": p.id } });
				el.className = `opc-study-piece${p.book ? "" : " is-own"}`;
				el.style.setProperty("--opc-flow-in", String(p.in ?? 0));
				el.style.background = p.color ?? "";
				el.toggleClass("has-color", !!p.color);
				// (Until it comes near the view: only its words.)
				if (!e) el.setText(p.md);
				this.els.set(p.id, (e = { el, piece: p, drawn: false }));
			}
			if (e.el !== next) this.list.insertBefore(e.el, next);
			else next = next.nextElementSibling;
			if (!e.drawn) {
				this.seen?.unobserve(e.el);
				this.seen?.observe(e.el);
			}
		}
		this.list.querySelector(".opc-study-empty")?.remove();
		if (!this.pieces.length) this.list.createDiv({ cls: "opc-study-empty", text: this.t("reader.study.empty") });
		this.showPicked();
		this.head();
	}

	private draw(id: string): void {
		const e = this.els.get(id);
		if (!e || e.drawn || this.editing === id) return;
		e.drawn = true;
		const { el, piece } = e;
		const at = piece.at?.[0];
		if (piece.book && at && anchorRect(at) && piece.md.startsWith("![[")) return void this.drawFigure(e, piece.book, at);
		const body = createDiv({ cls: "opc-study-words markdown-rendered" });
		void MarkdownRenderer.render(this.app, piece.md, body, this.file?.path ?? "", this).then(() => {
			if (this.els.get(id) !== e) return;
			el.replaceChildren(body);
			void this.drawMarks(e);
		});
	}

	private async drawFigure(e: { el: HTMLElement; piece: Piece }, book: string, at: Anchor): Promise<void> {
		const r = anchorRect(at)!;
		const box = createDiv({ cls: "opc-study-figure" });
		box.style.aspectRatio = `${r[2] - r[0]} / ${r[3] - r[1]}`;
		box.style.width = `${Math.round((r[2] - r[0]) * 1.6)}px`;
		e.el.replaceChildren(box);
		const o = await this.origin(book);
		const pic = o && (await o.source.figure(at, box.clientWidth * Math.min(2, window.devicePixelRatio || 1)).catch(() => null));
		if (pic) box.replaceChildren(pic);
		else box.setText(this.t("reader.study.gone", { name: book.replace(/^.*\//, "") }));
	}

	/** The PDF a piece comes from, open, with its highlights (null: it is not in the vault any more). */
	private origin(path: string): Promise<Origin | null> {
		let o = this.origins.get(path);
		if (!o) {
			o = (async () => {
				const file = this.host.study.pdf(path);
				if (!file) return null;
				return { file, source: new StudySource(this.app, file), store: await this.host.books.use(file).catch(() => null) };
			})();
			this.origins.set(path, o);
		}
		return o;
	}

	// ---------- highlights: one record, kept with the PDF they are in ----------

	private booksChanged(store: HighlightStore): void {
		for (const e of this.els.values()) if (e.drawn && e.piece.book && (e.piece.book === store.book.path || this.host.study.pdf(e.piece.book) === store.book)) void this.drawMarks(e);
	}

	/** Where the page's letters [a, b) of each of a piece's places are, and where they begin in the piece. */
	private async spans(p: Piece, o: Origin): Promise<{ page: number; text: string; from: [number, number][]; a: number; b: number; start: number }[]> {
		const out = [];
		let start = 0;
		for (const at of p.at ?? []) {
			const page = anchorPage(at)!;
			const said = await o.source.letters(page);
			const s = spanOf(said, at);
			if (!s) continue;
			out.push({ page, text: said.text, from: said.from, a: s[0], b: s[1], start });
			start += s[1] - s[0];
		}
		return out;
	}

	private async drawMarks(e: { el: HTMLElement; piece: Piece }): Promise<void> {
		const { el, piece } = e;
		const o = piece.book ? await this.origin(piece.book) : null;
		const pages = new Set((piece.at ?? []).map(anchorPage));
		const marks = o?.store?.all().filter((h) => !h.kind && pages.has(anchorPage(h.anchor)) && !anchorRect(h.anchor)) ?? [];
		const found: [number, number, Highlight][] = [];
		if (o && marks.length) {
			const spans = await this.spans(piece, o).catch(() => []);
			const nodes = textNodes(el);
			const own = letters(nodes.map((n) => n.data));
			for (const h of marks) for (const s of spans) {
				const hs = s.page === anchorPage(h.anchor) ? spanOf({ text: s.text, from: s.from }, h.anchor) : null;
				const r = hs && inPiece(own.text, s.text, s.a, s.b, hs[0], hs[1], s.start);
				if (r) found.push([...r, h]);
			}
		}
		if (this.els.get(piece.id)?.el !== el || this.editing === piece.id) return;
		// The marks before go, the words stay.
		for (const m of Array.from(el.querySelectorAll(".opc-study-mark"))) m.replaceWith(...Array.from(m.childNodes));
		el.normalize();
		for (const [a, b, h] of found.sort((x, y) => x[0] - y[0])) this.wrap(el, a, b, (m) => {
			m.dataset.mark = h.id;
			if (h.style === "underline") m.style.boxShadow = `inset 0 -${h.width ?? 5}px ${highlightFill(h.color, 0.7)}`;
			else m.style.background = highlightFill(h.color);
		});
	}
	private wrap(el: HTMLElement, a: number, b: number, dress: (m: HTMLElement) => void): void {
		const nodes = textNodes(el);
		const { from } = letters(nodes.map((n) => n.data));
		const [s, e] = [from[a], from[b - 1]];
		if (!s || !e) return;
		for (let n = s[0]; n <= e[0]; n++) {
			const node = nodes[n]!;
			const end = n === e[0] ? e[1] + 1 : node.data.length;
			const start = n === s[0] ? s[1] : 0;
			if (end <= start || !node.data.slice(start, end).trim()) continue;
			const part = start ? node.splitText(start) : node;
			if (end - start < part.data.length) part.splitText(end - start);
			const m = createSpan({ cls: "opc-study-mark" });
			part.replaceWith(m);
			m.appendChild(part);
			dress(m);
		}
	}

	/** Highlights the words selected: in the PDF they come from (own words: in the text itself). */
	private async mark(range: Range, color: string): Promise<void> {
		const ids = [...this.els.values()].filter((e) => range.intersectsNode(e.el));
		const todo = ids.map(({ el, piece }) => {
			const nodes = textNodes(el);
			const own = letters(nodes.map((n) => n.data));
			const point = (node: Node, offset: number, n: number) => nodes[n] === node ? offset : 0;
			const inside = own.from.map(([n, c], i) => {
				const node = nodes[n]!;
				return range.comparePoint(node, c) === 0 && !(range.endContainer === node && c >= point(range.endContainer, range.endOffset, n)) ? i : -1;
			}).filter((i) => i >= 0);
			if (!inside.length) return null;
			// Whole words, as in the reader.
			let [a, z] = [inside[0]!, inside.at(-1)!];
			const next = (i: number) => own.from[i]?.[0] === own.from[i + 1]?.[0] && own.from[i + 1]?.[1] === (own.from[i]?.[1] ?? 0) + 1;
			while (a > 0 && next(a - 1)) a--;
			while (next(z)) z++;
			return { piece, a, b: z + 1, text: own.text, words: this.wordsOf(nodes, own.from, a, z) };
		}).filter((x) => !!x);
		document.getSelection()?.removeAllRanges();
		this.selBar.hide();
		let missed = false;
		let own = this.pieces;
		for (const { piece, a, b, text, words } of todo) {
			const o = piece.book ? await this.origin(piece.book) : null;
			if (!o?.store) {
				const i = piece.md.indexOf(words);
				if (piece.book || i < 0 || words.includes("\n")) missed = true;
				else own = own.map((p) => (p.id === piece.id ? { ...p, md: `${p.md.slice(0, i)}==${words}==${p.md.slice(i + words.length)}` } : p));
				continue;
			}
			let made = false;
			for (const s of await this.spans(piece, o)) {
				const [f, t] = [Math.max(a, s.start), Math.min(b, s.start + s.b - s.a)];
				if (t <= f) continue;
				const part = text.slice(f, t);
				const i = nearest(s.text.slice(s.a, s.b), part, f - s.start);
				if (i < 0) continue;
				const [x, y] = [s.from[s.a + i]!, s.from[s.a + i + part.length - 1]!];
				o.store.add({ anchor: `page=${s.page}&selection=${x[0]},${x[1]},${y[0]},${y[1] + 1}`, text: words, color });
				made = true;
			}
			missed ||= !made;
		}
		if (own !== this.pieces) this.set(own);
		if (missed) new Notice(this.t("reader.study.notFound"));
	}
	private wordsOf(nodes: readonly Text[], from: readonly [number, number][], a: number, b: number): string {
		const [s, e] = [from[a]!, from[b]!];
		return nodes.slice(s[0], e[0] + 1).map((n, i, all) => n.data.slice(i ? 0 : s[1], i === all.length - 1 ? e[1] + 1 : undefined)).join("");
	}

	private selTimer = 0;
	private selectionSoon(): void {
		window.clearTimeout(this.selTimer);
		this.selTimer = window.setTimeout(() => this.showSelection(), 250);
	}
	private range(): Range | null {
		const sel = document.getSelection();
		const r = sel?.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null;
		return r && this.list.contains(r.commonAncestorContainer) && !(document.activeElement instanceof HTMLTextAreaElement) ? r : null;
	}
	private showSelection(): void {
		const r = this.marking ? null : this.range();
		const { selBar } = this;
		if (!r) return void selBar.hide();
		selBar.empty();
		const hold = (b: HTMLElement) => b.addEventListener("pointerdown", (e) => e.preventDefault());
		for (const color of this.host.ctx.settings.colors) {
			const b = selBar.createEl("button", { cls: "opc-reader-color", attr: { "aria-label": this.t("reader.highlight") } });
			b.style.setProperty("--opc-color", color);
			hold(b);
			b.addEventListener("click", () => void this.mark(this.range() ?? r, color));
		}
		hold(this.button(selBar, "copy", this.t("reader.study.copy"), () => {
			void navigator.clipboard.writeText((this.range() ?? r).toString());
			document.getSelection()?.removeAllRanges();
			selBar.hide();
		}));
		selBar.show();
		const [box, at] = [this.contentEl.getBoundingClientRect(), r.getBoundingClientRect()];
		selBar.style.left = `${Math.min(box.width - selBar.offsetWidth - 8, Math.max(8, at.left + at.width / 2 - box.left - selBar.offsetWidth / 2))}px`;
		const under = at.bottom - box.top + 10;
		selBar.style.top = `${under + selBar.offsetHeight > box.height - 8 ? Math.max(8, at.top - box.top - selBar.offsetHeight - 10) : under}px`;
	}

	/** The highlighter: the pen or the mouse goes over the words (a finger scrolls, unless the setting lets it draw). */
	private markWithPen(): void {
		let first: Range | null = null;
		let pointer = -1;
		const caret = (e: PointerEvent): Range | null => {
			const r = document.caretRangeFromPoint(e.clientX, e.clientY);
			return r && this.list.contains(r.startContainer) ? r : null;
		};
		const draws = (e: PointerEvent) => this.marking && (e.pointerType !== "touch" || this.host.ctx.settings.fingers === "draw");
		this.registerDomEvent(this.list, "pointerdown", (e) => {
			first = null;
			if (!draws(e) || e.button > 0 || (e.target as HTMLElement).closest("textarea, button")) return;
			first = caret(e);
			pointer = e.pointerId;
			if (first) e.preventDefault();
		});
		// (A pen scrolls too, if it is let.)
		this.list.addEventListener("touchmove", (e) => first && e.preventDefault(), { passive: false });
		const show = (e: PointerEvent) => {
			const now = first && e.pointerId === pointer ? caret(e) : null;
			if (now) document.getSelection()?.setBaseAndExtent(first!.startContainer, first!.startOffset, now.startContainer, now.startOffset);
		};
		this.registerDomEvent(this.list, "pointermove", show);
		this.registerDomEvent(this.list, "pointerup", (e) => {
			if (!first || e.pointerId !== pointer) return;
			show(e);
			first = null;
			const r = this.range();
			if (r) void this.mark(r, this.host.ctx.settings.lastColor);
		});
		this.registerDomEvent(this.list, "pointercancel", () => (first = null));
	}

	private markMenu(id: string, piece: Piece, e: MouseEvent): void {
		void this.origin(piece.book!).then((o) => {
			const h = o?.store?.get(id);
			if (!h || !o) return;
			const menu = new Menu();
			menu.addItem((i) => i.setTitle(this.t("reader.study.open")).setIcon("book-open").onClick(() => this.host.openPlace(o.file, `#${h.anchor}`)));
			menu.addItem((i) => i.setTitle(this.t("reader.study.unmark")).setIcon("eraser").onClick(() => o.store!.remove(id)));
			menu.showAtMouseEvent(e);
		});
	}

	// ---------- what is done with the pieces ----------

	private tapped(e: MouseEvent): void {
		const at = e.target as HTMLElement;
		if (this.range() || at.closest("textarea, button")) return;
		const link = at.closest<HTMLElement>("a.internal-link");
		if (link) {
			e.preventDefault();
			return void this.app.workspace.openLinkText(link.dataset.href ?? link.getAttribute("href") ?? "", this.file?.path ?? "");
		}
		const id = at.closest<HTMLElement>(".opc-study-piece")?.dataset.id;
		const mark = at.closest<HTMLElement>(".opc-study-mark")?.dataset.mark;
		if (id && mark) return this.markMenu(mark, this.els.get(id)!.piece, e);
		if (this.marking) return;
		if (!id) this.picked.clear();
		else if (this.picked.has(id)) this.picked.delete(id);
		else {
			if (!this.several) this.picked.clear();
			this.picked.add(id);
			this.keepPlace();
		}
		this.showPicked();
	}

	private showPicked(): void {
		for (const [id, { el }] of this.els) el.toggleClass("is-picked", this.picked.has(id));
		const { actions } = this;
		actions.empty();
		const chosen = this.pieces.filter((p) => this.picked.has(p.id));
		const n = chosen.length;
		if (!n && !this.cut.length) this.several = false;
		actions.toggle(!!n || !!this.cut.length);
		const act = (icon: string, key: I18nKey, run: (e: MouseEvent) => void, on = false) => this.named(actions, icon, key, run, on).addClass(`is-${icon}`);
		if (this.cut.length) act("clipboard-paste", "reader.study.paste", () => {
			const made = this.cut.map((p) => (this.pieces.some((q) => q.id === p.id) ? { ...p, id: pieceId() } : p));
			this.cut = [];
			this.insert(made);
		});
		if (!n) return;
		act("arrow-up", "reader.study.up", () => this.step(-1));
		act("arrow-down", "reader.study.down", () => this.step(1));
		act("scissors", "reader.study.cut", () => {
			this.cut = chosen;
			this.remove();
		});
		act("trash-2", "reader.study.delete", () => this.remove());
		if (n === 1 && !chosen[0]!.md.startsWith("![[")) act("pencil", "reader.study.edit", () => this.edit(chosen[0]!.id));
		act("palette", "reader.study.color", (e) => this.colorMenu(e));
		if (chosen[0]!.book) act("book-open", "reader.study.open", () => {
			const file = this.host.study.pdf(chosen[0]!.book!);
			if (file) this.host.openPlace(file, `#${chosen[0]!.at![0]!}`);
			else new Notice(this.t("reader.study.gone", { name: chosen[0]!.book!.replace(/^.*\//, "") }));
		});
		act("list-checks", "reader.study.several", () => {
			this.several = !this.several;
			this.showPicked();
		}, this.several);
		if (this.several && n > 1) act("between-horizontal-start", "reader.study.between", () => {
			const [a, b] = [this.pieces.indexOf(chosen[0]!), this.pieces.indexOf(chosen.at(-1)!)];
			for (const p of this.pieces.slice(a, b + 1)) this.picked.add(p.id);
			this.showPicked();
		});
		act("x", "reader.study.done", () => {
			this.picked.clear();
			this.several = false;
			this.showPicked();
		});
	}

	private remove(): void {
		const at = this.pieces.findIndex((p) => this.picked.has(p.id));
		const before = this.pieces[at - 1]?.id;
		if (this.file) this.host.study.setPlace(this.file, before ?? "");
		const next = this.pieces.filter((p) => !this.picked.has(p.id));
		this.picked.clear();
		this.set(next);
	}
	private step(by: 1 | -1): void {
		const next = [...this.pieces];
		const order = by < 0 ? next.map((_, i) => i) : next.map((_, i) => next.length - 1 - i);
		for (const i of order) if (this.picked.has(next[i]!.id) && next[i + by] && !this.picked.has(next[i + by]!.id)) [next[i], next[i + by]] = [next[i + by]!, next[i]!];
		this.set(next);
		this.list.querySelector(".is-picked")?.scrollIntoView({ block: "nearest" });
	}
	private colorMenu(e: MouseEvent): void {
		const menu = new Menu();
		const paint = (color?: string) => this.set(this.pieces.map((p) => {
			if (!this.picked.has(p.id)) return p;
			const { color: _old, ...rest } = p;
			return color ? { ...rest, color } : rest;
		}));
		PAPERS.forEach((color, n) =>
			menu.addItem((i) => {
				i.setTitle(createFragment((f) => void f.createSpan({ cls: "opc-study-dot", text: String(n + 1) }).style.setProperty("background", color))).onClick(() => paint(color));
			}),
		);
		menu.addItem((i) => i.setTitle(this.t("reader.study.noColor")).setIcon("ban").onClick(() => paint()));
		menu.showAtMouseEvent(e);
	}

	/** An empty piece of one's own, open to be written. */
	private writeOwn(): void {
		const made: Piece = { id: pieceId(), md: "" };
		this.insert([made]);
		this.edit(made.id);
	}
	private edit(id: string): void {
		const e = this.els.get(id);
		if (!e || this.editing) return;
		this.editing = id;
		const was = e.piece.md;
		const area = createEl("textarea", { cls: "opc-study-area", attr: { dir: "auto", placeholder: this.t("reader.study.hint") } });
		area.value = was;
		const row = createDiv({ cls: "opc-study-area-tools" });
		e.el.replaceChildren(area, row);
		const tall = () => {
			area.style.height = "auto";
			area.style.height = `${area.scrollHeight + 2}px`;
		};
		area.addEventListener("input", tall);
		const end = (keep: boolean) => {
			if (this.editing !== id) return;
			this.editing = null;
			const md = keep ? area.value.trim() : was;
			this.els.get(id)!.drawn = false;
			if (!md) this.set(this.pieces.filter((p) => p.id !== id));
			else if (md !== was) this.set(this.pieces.map((p) => (p.id === id ? { ...p, md } : p)));
			else this.draw(id);
		};
		const save = this.named(row, "check", "reader.study.keep", () => end(true));
		const drop = this.named(row, "x", "reader.study.leave", () => end(false));
		for (const b of [save, drop]) b.addEventListener("pointerdown", (ev) => ev.preventDefault());
		area.addEventListener("keydown", (ev) => ev.key === "Escape" && end(false));
		area.addEventListener("blur", () => window.setTimeout(() => document.activeElement !== area && end(true), 200));
		tall();
		area.focus({ preventScroll: true });
		area.scrollIntoView({ block: "nearest" });
	}

	// ---------- a PDF beside it ----------

	private toggleSide(): void {
		if (this.side) {
			this.side.close();
			this.side = null;
			this.sideEl.hide();
			return this.head();
		}
		this.choosePdf();
	}
	private choosePdf(): void {
		const list = this.host.study.pdfs();
		if (!list.length) return void new Notice(this.t("reader.study.noPdf"));
		new PdfPicker(this.app, this.t("reader.study.choose"), list, (f) => this.openSide(f)).open();
	}
	openSide(file: TFile, page = 1): void {
		this.side?.close();
		this.sideEl.show();
		this.side = new SourcePane(this.sideEl, this, file, page, {
			t: this.t,
			has: (at) => this.pieces.some((p) => p.book === file.path && p.at?.includes(at)),
			add: (pieces) => this.insert(pieces),
			choose: () => this.choosePdf(),
			close: () => this.toggleSide(),
			path: () => this.file?.path ?? "",
		});
		this.head();
	}
}

interface SideHost {
	t(key: I18nKey, vars?: Record<string, string | number>): string;
	has(at: Anchor): boolean;
	add(pieces: readonly Piece[]): void;
	choose(): void;
	close(): void;
	path(): string;
}

/** A PDF's page as paragraphs to pick. */
class SourcePane {
	private readonly source: StudySource;
	private total = 0;
	private turn = 0;
	private pieces: Piece[] = [];
	private readonly picked = new Set<Piece>();
	private readonly head: HTMLElement;
	private readonly list: HTMLElement;
	private addButton: HTMLElement | null = null;

	constructor(el: HTMLElement, private readonly view: StudyView, private readonly file: TFile, private page: number, private readonly host: SideHost) {
		this.source = new StudySource(view.app, file);
		el.empty();
		this.head = el.createDiv({ cls: "opc-study-side-head" });
		this.list = el.createDiv({ cls: "opc-study-side-list", attr: { dir: "auto" } });
		void this.source.pages().then(
			(n) => {
				this.total = n;
				void this.show(page);
			},
			(e) => {
				logError("[overpowered-canvas] study book: pdf", e);
				this.list.setText(host.t("reader.study.noRead"));
			},
		);
	}
	close(): void {
		this.turn++;
		this.source.close();
	}

	private async show(n: number): Promise<void> {
		const turn = ++this.turn;
		this.page = Math.min(this.total, Math.max(1, n));
		this.picked.clear();
		this.pieces = [];
		this.tools();
		this.list.setText("…");
		const pieces = await this.source.pieces(this.page).catch(() => []);
		if (turn !== this.turn) return;
		this.pieces = pieces;
		this.list.empty();
		this.list.scrollTop = 0;
		if (!pieces.length) this.list.setText(this.host.t("reader.study.noWords"));
		for (const p of pieces) {
			const el = this.list.createDiv({ cls: "opc-study-piece opc-study-choice" });
			el.toggleClass("is-there", p.at!.every((a) => this.host.has(a)));
			const at = p.at![0]!;
			if (p.md.startsWith("![[")) {
				void this.source.figure(at, 500).then((pic) => pic && turn === this.turn && el.appendChild(pic));
			} else void MarkdownRenderer.render(this.view.app, p.md, el, this.host.path(), this.view);
			el.addEventListener("click", () => {
				if (!this.picked.delete(p)) this.picked.add(p);
				el.toggleClass("is-picked", this.picked.has(p));
				this.count();
			});
		}
		this.tools();
	}

	private tools(): void {
		const { head, host } = this;
		head.empty();
		const button = (icon: string, label: string, run: () => void, cls = "clickable-icon opc-reader-button") => {
			const b = head.createEl("button", { cls, attr: { "aria-label": label } });
			setIcon(cls.includes("named") ? b.createSpan() : b, icon);
			if (cls.includes("named")) b.createSpan({ text: label });
			b.addEventListener("click", run);
			return b;
		};
		button("replace", this.file.basename, () => host.choose(), "opc-study-named opc-study-side-book");
		button("chevron-left", host.t("reader.study.before"), () => void this.show(this.page - 1));
		const at = head.createEl("input", { cls: "opc-study-page", attr: { type: "number", min: "1", max: String(this.total), "aria-label": host.t("reader.goToPage") } });
		at.value = String(this.page);
		at.addEventListener("change", () => void this.show(Number(at.value) || this.page));
		head.createSpan({ text: `/ ${this.total || "…"}` });
		button("chevron-right", host.t("reader.study.next"), () => void this.show(this.page + 1));
		button("check-check", host.t("reader.study.whole"), () => {
			const all = this.picked.size === this.pieces.length;
			this.picked.clear();
			if (!all) for (const p of this.pieces) this.picked.add(p);
			Array.from(this.list.children).forEach((el) => el.toggleClass("is-picked", !all));
			this.count();
		}, "opc-study-named opc-study-whole");
		this.addButton = button("plus", "", () => {
			const made = this.pieces.filter((p) => this.picked.has(p));
			if (!made.length) return void new Notice(host.t("reader.study.pickFirst"));
			host.add(made.map((p) => ({ ...p, id: pieceId() })));
			Array.from(this.list.children).forEach((el, i) => {
				if (this.picked.has(this.pieces[i]!)) el.addClass("is-there");
				el.removeClass("is-picked");
			});
			this.picked.clear();
			this.count();
		}, "opc-study-named opc-study-take");
		button("x", host.t("reader.study.closePdf"), () => host.close());
		this.count();
	}
	private count(): void {
		this.addButton?.lastElementChild?.setText(this.host.t("reader.study.add", { n: this.picked.size }));
		this.addButton?.toggleClass("is-active", this.picked.size > 0);
	}
}

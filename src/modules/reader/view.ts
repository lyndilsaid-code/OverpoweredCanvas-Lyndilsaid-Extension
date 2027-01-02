/**
 * The reader (Lyndilsaid Extension): a PDF or an EPUB in a tab of its own, with highlights in the
 * plugin's colors. A highlight is a place in the book; dragged (hold it a moment) into a canvas,
 * the grid, the columns, a note or the drawer it becomes its words with a 📖 link in front, the
 * same link PDF++ writes for a PDF. A tap on a highlight leads to the notes that link to it.
 */
import { highlightLink } from "./highlight-link";
import { linkArrowsHost, placeSpots, screenBox, type PlaceSpot } from "../../core/arrow-ends";
import { logError, logTrace } from "../../core/log";
import { parseOutline, type OutlineItem } from "../canvas-markdown/outline";
import { FileView, Menu, Notice, normalizePath, setIcon, TFile as TFileClass, type TFile, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import type { ModuleContext } from "../../core/module";
import { navSpeed, navSpeedHost } from "../nav-speed/layer";
import { fasterFactor } from "../nav-speed/gain";
import type { I18nKey } from "../../i18n";
import { inPolygon } from "../../geometry/ink";
import { addSubmenu } from "../../ui/submenu";
import { NumberPromptModal } from "../../ui/number-prompt";
import { drawerHost, noteBlocksHost, viewTargets, type DropItem, type ViewSpot } from "../note-blocks/api";
import { FontPickerModal, familyCss } from "../text-align/fonts";
import { EpubSurface, type EpubLook } from "./epub-surface";
import { SIDECAR_SUFFIX, type Highlight, type HighlightStore, type Reference, type References } from "./highlights";
import { anchorPage, anchorRect, anchorSelection, findPlaceLinks, placeLink, selectionUnion, selectionsOverlap, splitSubpath, type Anchor } from "./links";
import { ConfirmModal } from "./library";
import { openPdf, type PdfDoc } from "./pdf-page";
import { PdfSurface } from "./pdf-surface";
import type { StudyBooks } from "./study-books";
import type { BookNotes } from "./book-notes";
import { ReadWords } from "./ocr-layer";
import { engineOf } from "./ocr-read";
import { NoteLayer } from "./note-layer";
import type { Books } from "./books";
import { LeafSurface, openInTab, type SavedView } from "./leaf-surface";
import { PageWindows, sanitizeWindows, type PageWindow } from "./page-windows";
import { textRects } from "./text-rects";
import type { ReaderSettings } from "./settings";
import { FLOW_SIZES } from "./reflow-page";
import { ArrowBox, colorApart, type BoxLook } from "./arrow-box";
import { arrowColor, highlightFill, type SelectionPlace, type ShownHighlight, type Surface } from "./surface";
import { treeOutline, type ShownArrow, type ShownSquare } from "./arrows";
import { barButtonsHost } from "../bar-buttons/api";
import { AUTO_COLORS, UNDER_COLORS, pickAutoColor } from "./auto-color";

export const READER_VIEW = "opc-reader";

/** What a press on the book does: read (select, hold to drag), a window on a part of the page, an area or a picture, the lasso, the highlighter, arrows. */
type Mode = "read" | "window" | "area" | "scan" | "lasso" | "mark" | "under" | "arrow" | "note";

/** What Undo takes back: a highlight (or the color it had), arrows (with the mother each child had), or all as it was in some books. */
type Made = { store: HighlightStore; id: string; color?: string } | { store: HighlightStore; arrows: { id: string; parent: string | null }[] } | { back: { store: HighlightStore; list: Highlight[] }[]; nest?: { store: HighlightStore; id: string } };

/** A book on screen: the one open here, or that of a window kept from another PDF. */
interface Book {
	file: TFile;
	store: HighlightStore;
	/** The notes and cards that link to its places. */
	refs: Map<Anchor, Reference[]>;
}
interface Guest extends Book {
	doc: PdfDoc;
}

type Caret = { node: Node; offset: number };

/** A book's name from its path. */
const bookName = (path: string) => (path.split("/").pop() ?? path).replace(/\.[^.]+$/, "");
const short = (name: string) => (name.length > 16 ? `${name.slice(0, 15).trimEnd()}…` : name);

/** The text position under a point. */
function caretAt(x: number, y: number): Caret | null {
	const doc = document as Document & { caretRangeFromPoint?(x: number, y: number): Range | null; caretPositionFromPoint?(x: number, y: number): { offsetNode: Node; offset: number } | null };
	const r = doc.caretRangeFromPoint?.(x, y);
	if (r) return { node: r.startContainer, offset: r.startOffset };
	const p = doc.caretPositionFromPoint?.(x, y);
	return p ? { node: p.offsetNode, offset: p.offset } : null;
}

/** A press held still this long (ms, or a little more than the hold before a drag) opens a highlight's menu while a tool is on. */
const HOLD_MENU_MS = 500;
/** A press that moves this far (px) is a scroll or a drag, not a hold or a tap. */
const SLOP = 8;
const POS_KEY = "opc-reader-pos:";

export interface ReaderHost {
	ctx: ModuleContext<ReaderSettings>;
	refs: References;
	books: Books;
	notes: BookNotes;
	study: StudyBooks;
	/** A place in a book, in its own tab. */
	openPlace(book: TFile, subpath: string): void;
	openLibrary(leaf: WorkspaceLeaf, folder?: string): void;
	openReference(ref: Reference, from: WorkspaceLeaf): void;
}

const FONTS: { id: string; label: I18nKey; css: string }[] = [
	{ id: "", label: "reader.look.fontBook", css: "" },
	{ id: "serif", label: "reader.look.fontSerif", css: 'Georgia, "Iowan Old Style", "Times New Roman", serif' },
	{ id: "sans", label: "reader.look.fontSans", css: '-apple-system, "Helvetica Neue", "Segoe UI", Arial, sans-serif' },
	{ id: "mono", label: "reader.look.fontMono", css: '"SF Mono", Menlo, Consolas, monospace' },
];

interface Entry {
	key: string;
	book: Book;
	anchor: Anchor;
	color: string;
	own: Highlight | null;
	refs: Reference[];
}

interface Press {
	id: number;
	type: string;
	x: number;
	y: number;
	key: string | null;
	moved: boolean;
	timer: number;
	dragged: boolean;
	area?: HTMLElement;
	/** The highlighter: where the drag over the text started. */
	mark?: { start: { node: Node; offset: number } | null; range?: Range; on?: string | null };
	lasso?: { points: { x: number; y: number }[]; svg: SVGSVGElement; line: SVGPolylineElement };
	/** An arrow being drawn from a highlight: its start in the book's scrolled content, the pen's point. */
	arrow?: { from: string; sx: number; sy: number; at: { x: number; y: number }; svg: SVGSVGElement; line: SVGPathElement; head: SVGPathElement; scroll: number; frame: number };
	/** The arrows' eraser: the arrows touched so far. */
	erase?: { gone: Set<string>; svg: SVGSVGElement; dot: SVGCircleElement };
	/** A press on an arrow (its menu on release). */
	arrowTap?: string;
	/** A finger on a square: a tap or a hold shows its words (a finger still scrolls). */
	squareTap?: string;
	/** A finger on an arrow: a tap opens its menu (a finger still scrolls). */
	fingerArrow?: string;
	/** A tap here opens a window on this part of the page. */
	windowTap?: boolean;
}

export class ReaderView extends FileView {
	surface: Surface | null = null;
	private main: Book | null = null;
	/** The other books whose windows are open here, by path ("loading": being opened, null: could not be). */
	private guests = new Map<string, Guest | "loading" | null>();
	private guestOf = new WeakMap<Surface, Guest>();
	private sweepTimer = 0;
	private drawTimer = 0;
	/** The highlights as they were drawn last (the change count of each book). */
	private drawnAt = "";
	private picked = new Set<string>();
	private mode: Mode = "read";
	private pending: string | null = null;
	private loaded = false;
	private bar!: HTMLElement;
	private statusEl!: HTMLElement;
	private stage!: HTMLElement;
	private panel!: HTMLElement;
	private selBar!: HTMLElement;
	private pickBar!: HTMLElement;
	private box: ArrowBox | null = null;
	private windows: PageWindows | null = null;
	/** What the last press was on: the book or a window on a page (null: the book). */
	private pressed: Surface | null = null;
	private lookEl: HTMLElement | null = null;
	/** The highlighter's words shown while dragging (the system may not paint our selection). */
	private live: HTMLElement | null = null;
	/** The page bar: a slider over the pages (PDF, EPUB in pages mode). */
	private scrub!: HTMLElement;
	private scrubbing = false;
	/** Highlights made here, newest last, for Undo: the id, and the color it had if it existed. */
	private made: Made[] = [];
	/** The arrows' eraser is on (with the arrows button). */
	private arrowErase = false;
	private press: Press | null = null;
	private selTimer = 0;
	/** The highlighter's latest point, drawn at the next frame. */
	private markAt: { x: number; y: number } | null = null;
	private markFrame = 0;
	private posTimer = 0;
	private refsTimer = 0;
	private cleanups: (() => void)[] = [];
	override allowNoFile = false;

	constructor(
		leaf: WorkspaceLeaf,
		private readonly host: ReaderHost,
	) {
		super(leaf);
		this.navigation = true;
	}

	override onload(): void {
		super.onload();
		placeSpots.add(this.placeAt);
		this.registerDomEvent(activeWindow, "keydown", this.fullKey);
	}

	override onunload(): void {
		this.setFull(false);
		placeSpots.delete(this.placeAt);
		linkArrowsHost.reader(this, false);
		super.onunload();
	}

	/** The highlights of the book open here. */
	private get store(): HighlightStore | null {
		return this.main?.store ?? null;
	}

	private get ctx() {
		return this.host.ctx;
	}

	private t(key: I18nKey, vars?: Record<string, string | number>): string {
		return this.ctx.t(key, vars);
	}

	override getViewType(): string {
		return READER_VIEW;
	}

	override getIcon(): string {
		return "book-open";
	}

	override getDisplayText(): string {
		return this.file?.basename ?? this.t("reader.name");
	}

	override canAcceptExtension(extension: string): boolean {
		return extension === "epub" || extension === "pdf";
	}

	override async setEphemeralState(state: unknown): Promise<void> {
		const sub = (state as { subpath?: string } | null)?.subpath;
		if (sub) {
			if (this.loaded) await this.goToSubpath(sub);
			else this.pending = sub;
		}
		await super.setEphemeralState(state);
	}

	override async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const sub = (state as { subpath?: string } | null)?.subpath;
		if (typeof sub === "string" && sub) this.pending = sub;
		await super.setState(state, result);
	}

	private async goToSubpath(sub: string): Promise<void> {
		const parts = splitSubpath(sub);
		if (parts) return this.surface?.goTo(parts.anchor);
		const page = /(?:^#?|&)page=(\d+)/.exec(sub);
		if (page && this.surface instanceof PdfSurface) this.surface.goToPage(Number(page[1]));
	}

	override async onLoadFile(file: TFile): Promise<void> {
		this.loaded = false;
		this.contentEl.empty();
		this.contentEl.addClass("opc-reader");
		this.bar = this.contentEl.createDiv({ cls: "opc-reader-bar" });
		this.offBar?.();
		this.offBar = barButtonsHost.viewBar?.(this.bar, "reader", { edge: "right" });
		const main = this.contentEl.createDiv({ cls: "opc-reader-main" });
		this.stage = main.createDiv({ cls: "opc-reader-stage" });
		this.panel = main.createDiv({ cls: "opc-reader-panel" });
		this.selBar = this.contentEl.createDiv({ cls: "opc-reader-selbar" });
		this.selBar.hide();
		this.pickBar = this.contentEl.createDiv({ cls: "opc-reader-pickbar" });
		this.pickBar.hide();
		this.scrub = this.contentEl.createDiv({ cls: "opc-reader-scrub" });
		this.scrub.hide();
		this.mountBox();
		this.mountWindows();
		this.made = [];
		this.picked.clear();
		this.mode = "read";
		this.main = { file, store: await this.host.books.use(file), refs: new Map() };
		this.cleanups.push(this.host.books.onChange((store) => this.changedElsewhere(store)));
		const surface: Surface =
			file.extension === "pdf"
				? new PdfSurface(this.app, file, this.stage)
				: new EpubSurface(this.app, file, this.stage, this.ctx.settings.look);
		this.surface = surface;
		if (surface instanceof PdfSurface) {
			surface.zoom = this.ctx.settings.pdfZoom;
			surface.setDark(this.ctx.settings.pdfDark);
			surface.lossSign = {
				text: (l) => [this.t("reader.flow.loss"), ...(["words", "strange", "pictures", "marks"] as const).filter((k) => l[k]).map((k) => this.t(`reader.flow.loss.${k}`, { n: l[k] }))].join(" "),
				button: this.t("reader.flow.toPage"),
				press: () => void this.ctx.updateSettings({ flowOn: false }),
			};
			if (this.ctx.settings.flowOn) surface.setFlow(this.ctx.settings.flow);
		}
		if (surface instanceof EpubSurface) surface.labels = { previous: this.t("reader.chapter.previous"), next: this.t("reader.chapter.next"), page: this.t("reader.pageShort") };
		(surface as PdfSurface | EpubSurface).onStatus = () => {
			this.updateStatus();
			this.updateScrub();
			this.savePositionSoon();
		};
		surface.onAway = (book, anchor) => this.goPlace(book, anchor);
		this.renderBar();
		this.renderPanel();
		try {
			await surface.load();
		} catch (e) {
			this.stage.empty();
			this.stage.createDiv({ cls: "opc-reader-error", text: this.t("reader.error", { error: e instanceof Error ? e.message : String(e) }) });
			return;
		}
		if (this.surface !== surface) return;
		if (surface instanceof PdfSurface) {
			await this.openNotes(file, surface);
			this.contentEl.toggleClass("is-read-shown", this.ctx.settings.ocrShown);
			this.reading = new ReadWords({
				app: this.app,
				t: this.ctx.t,
				el: this.contentEl,
				draw: () => {
					this.setMode("scan");
					new Notice(this.t("reader.ocr.draw"), 6000);
				},
				shown: () => this.ctx.settings.ocrShown,
				show: (on) => {
					this.contentEl.toggleClass("is-read-shown", on);
					void this.ctx.updateSettings({ ocrShown: on });
				},
				corrected: (q, page) => this.wordsCorrected(q, page),
			}, file, surface);
		}
		if (this.surface !== surface) return;
		this.attachPointer(surface);
		this.attachDropTarget(surface, this.cleanups);
		const pos = this.loadPosition();
		if (pos) await surface.restore(pos);
		this.loaded = true;
		if (this.pending) {
			const sub = this.pending;
			this.pending = null;
			await this.goToSubpath(sub);
		}
		this.windows?.render();
		await this.refreshRefs();
		this.updateStatus();
		this.renderScrub();
		const onSel = () => {
			window.clearTimeout(this.selTimer);
			this.selTimer = window.setTimeout(() => this.showSelectionBar(), 250);
		};
		document.addEventListener("selectionchange", onSel);
		this.cleanups.push(() => document.removeEventListener("selectionchange", onSel));
	}

	/** Reads the words of its pictures. */
	private reading: ReadWords | null = null;
	/** Highlights on words just corrected say the new ones. */
	private wordsCorrected(s: PdfSurface, page: number): void {
		const store = this.main?.store;
		for (const h of store?.all() ?? []) {
			if (h.kind || anchorPage(h.anchor) !== page || !s.readWordsOf(h.anchor)) continue;
			const text = s.textOf(h.anchor);
			if (text && text !== h.text) store!.reanchor(h.id, h.anchor, text);
		}
		this.redrawHighlights();
	}

	/** The notes between its lines. */
	private notes: NoteLayer | null = null;
	private async openNotes(file: TFile, surface: PdfSurface): Promise<void> {
		const store = await this.host.notes.use(file);
		// Closed meanwhile.
		if (this.surface !== surface) return this.host.notes.leave(store);
		this.notes = new NoteLayer({ app: this.app, view: this, t: this.ctx.t, dark: () => surface.isDark() }, store, surface);
	}

	private offBar: (() => void) | undefined;

	override async onUnloadFile(_file: TFile): Promise<void> {
		this.setFull(false);
		this.savePosition();
		for (const c of this.cleanups) c();
		this.cleanups = [];
		this.box?.destroy();
		this.box = null;
		// Before the book: they are drawn from its PDF.
		this.windows?.destroy();
		this.windows = null;
		this.pressed = null;
		window.clearTimeout(this.selTimer);
		window.clearTimeout(this.posTimer);
		window.clearTimeout(this.refsTimer);
		this.reading?.stop();
		this.reading = null;
		if (this.notes) this.host.notes.leave((this.notes.destroy(), this.notes.store));
		this.notes = null;
		this.surface?.destroy();
		this.surface = null;
		window.clearTimeout(this.sweepTimer);
		window.clearTimeout(this.drawTimer);
		for (const path of [...this.guests.keys()]) this.dropGuest(path);
		this.guests.clear();
		if (this.main) this.host.books.leave(this.main.store);
		this.main = null;
		this.loaded = false;
		this.contentEl.empty();
	}

	// ---------- reading position (on this device) ----------

	private loadPosition(): string | null {
		try {
			return this.file ? window.localStorage.getItem(POS_KEY + this.file.path) : null;
		} catch {
			return null;
		}
	}

	private savePosition(): void {
		const pos = this.surface?.position();
		if (!pos || !this.file || !this.loaded) return;
		try {
			window.localStorage.setItem(POS_KEY + this.file.path, pos);
		} catch {
			// No room: the place is not remembered.
		}
	}

	private savePositionSoon(): void {
		window.clearTimeout(this.posTimer);
		this.posTimer = window.setTimeout(() => this.savePosition(), 800);
	}

	// ---------- the bar ----------

	private button(parent: HTMLElement, icon: string, label: string, run: (b: HTMLElement, e: MouseEvent) => void, active = false): HTMLElement {
		const b = parent.createEl("button", { cls: "clickable-icon opc-reader-button", attr: { "aria-label": label } });
		setIcon(b, icon);
		b.toggleClass("is-active", active);
		b.addEventListener("click", (e) => {
			e.preventDefault();
			run(b, e);
		});
		return b;
	}

	private renderBar(): void {
		const bar = this.bar;
		bar.empty();
		const s = this.surface;
		this.button(bar, "library", this.t("reader.library"), () => this.host.openLibrary(this.leaf, this.file?.parent?.path));
		this.button(bar, "list", this.t(s instanceof EpubSurface ? "reader.contents" : "reader.goToPage"), (b) => this.contents(b));
		// One's own books made of pieces of these (2 Jan).
		const study = this.button(bar, "notebook-tabs", this.t("reader.study.menu"), (b) => {
			const r = b.getBoundingClientRect();
			if (this.file) this.host.study.menu(this.file, this.surface instanceof PdfSurface ? this.surface.currentPageNumber() : 1, { x: r.left, y: r.bottom + 4 }, this.leaf);
		});
		study.addClass("opc-reader-study-button");
		bar.createDiv({ cls: "opc-reader-title", text: this.file?.basename ?? "" });
		this.statusEl = bar.createDiv({ cls: "opc-reader-status" });
		if (s instanceof PdfSurface) {
			// The text put in lines again for this screen (29 Dec); off again, the pages are as they were.
			const { flowOn } = this.ctx.settings;
			this.button(bar, "wrap-text", this.t("reader.flow"), () => void this.ctx.updateSettings({ flowOn: !flowOn }), flowOn).addClass("opc-reader-flow-button");
			if (flowOn) this.button(bar, "type", this.t("reader.look"), (b) => this.toggleLook(b));
			this.button(bar, "zoom-out", this.t("reader.zoomOut"), () => this.zoomPdf(fasterFactor(1 / 1.2, navSpeed.z)));
			this.button(bar, "zoom-in", this.t("reader.zoomIn"), () => this.zoomPdf(fasterFactor(1.2, navSpeed.z)));
			navSpeedHost.mountChip?.(bar, "clickable-icon opc-reader-button");
			this.button(bar, this.ctx.settings.pdfDark ? "sun" : "moon", this.t("reader.pdfDark"), () => void this.ctx.updateSettings({ pdfDark: !this.ctx.settings.pdfDark }), this.ctx.settings.pdfDark).dataset.bar = "dark";
			this.button(bar, "square-dashed", this.t("reader.area"), () => this.setMode(this.mode === "area" ? "read" : "area"), this.mode === "area");
		}
		if (s instanceof EpubSurface) {
			this.button(bar, "type", this.t("reader.look"), (b) => this.toggleLook(b));
			this.button(bar, "image", this.t("reader.picture"), () => this.setMode(this.mode === "area" ? "read" : "area"), this.mode === "area");
		}
		this.button(bar, "highlighter", this.t("reader.highlighter"), () => this.setMode(this.mode === "mark" ? "read" : "mark"), this.mode === "mark");
		// The underliner: a thick line under the words, colors taking turns, never two alike side by side.
		this.button(bar, "underline", this.t("reader.underline"), () => this.setMode(this.mode === "under" ? "read" : "under"), this.mode === "under").addClass("opc-reader-underline-button");
		if (this.mode === "under") {
			// How thick new underlines are (each keeps the thickness it was drawn with).
			const row = bar.createDiv({ cls: "opc-reader-bar-colors" });
			for (const w of [3, 5, 8, 11]) {
				const b = row.createEl("button", { cls: "opc-reader-under-width", attr: { "aria-label": this.t("reader.underWidth", { n: w }) } });
				b.style.setProperty("--opc-w", `${w}px`);
				b.toggleClass("is-active", this.ctx.settings.underWidth === w);
				b.addEventListener("click", () => void this.ctx.updateSettings({ underWidth: w }).then(() => this.renderBar()));
			}
		}
		if (this.mode === "mark") {
			const dots = bar.createDiv({ cls: "opc-reader-bar-colors" });
			// Automatic color: dark, see-through, unlike the highlights next to it.
			const auto = dots.createEl("button", { cls: "opc-reader-color opc-reader-color-auto", attr: { "aria-label": this.t("reader.autoColor") } });
			setIcon(auto, "wand-2");
			auto.toggleClass("is-active", this.ctx.settings.autoColor);
			auto.addEventListener("click", () => void this.ctx.updateSettings({ autoColor: !this.ctx.settings.autoColor }).then(() => this.renderBar()));
			for (const color of this.ctx.settings.colors) {
				const b = dots.createEl("button", { cls: "opc-reader-color", attr: { "aria-label": this.t("reader.highlight") } });
				b.style.setProperty("--opc-color", color);
				b.toggleClass("is-active", !this.ctx.settings.autoColor && color === this.ctx.settings.lastColor);
				b.addEventListener("click", () => void this.ctx.updateSettings({ lastColor: color, autoColor: false }).then(() => this.renderBar()));
			}
			// A new color, from the device's color picker (more can be removed in the settings).
			if (this.ctx.settings.colors.length < 16) {
				const add = dots.createEl("label", { cls: "opc-reader-color opc-reader-color-add", attr: { "aria-label": this.t("reader.colors.add") } });
				setIcon(add, "plus");
				const input = add.createEl("input", { attr: { type: "color", value: this.ctx.settings.lastColor } });
				input.addEventListener("change", () => {
					const v = input.value.toLowerCase();
					const colors = this.ctx.settings.colors.includes(v) ? this.ctx.settings.colors : [...this.ctx.settings.colors, v];
					void this.ctx.updateSettings({ colors, lastColor: v }).then(() => this.renderBar());
				});
			}
		}
		// Notes between the lines: a tap on the words opens one after them (2 Jan).
		if (s instanceof PdfSurface) this.button(bar, "message-square-plus", this.t("reader.note"), () => this.setMode(this.mode === "note" ? "read" : "note"), this.mode === "note").addClass("opc-reader-note-button");
		// The words inside pictures, tables and scanned pages (2 Jan).
		if (s instanceof PdfSurface && engineOf(this.app).available)
			this.button(bar, "scan-text", this.t("reader.ocr"), (b) => {
				if (this.mode === "scan") return this.setMode("read");
				const r = b.getBoundingClientRect();
				this.reading?.menu({ x: r.left, y: r.bottom + 4 });
			}, this.mode === "scan").addClass("opc-reader-ocr-button");
		const undo = this.button(bar, "undo-2", this.t("reader.undoHighlight"), () => this.undoHighlight());
		undo.addClass("opc-reader-undo");
		undo.toggleClass("is-disabled", !this.made.length);
		this.button(bar, "lasso", this.t("reader.lasso"), () => this.setMode(this.mode === "lasso" ? "read" : "lasso"), this.mode === "lasso");
		// Arrows between highlights: shown only while this is on, drawn with the pen (18 Dec).
		this.button(bar, "move-up-right", this.t("reader.arrows"), () => this.setMode(this.mode === "arrow" ? "read" : "arrow"), this.mode === "arrow").addClass("opc-reader-arrows-button");
		if (this.mode === "arrow")
			this.button(bar, "eraser", this.t("reader.arrows.erase"), () => {
				this.arrowErase = !this.arrowErase;
				this.renderBar();
			}, this.arrowErase).addClass("opc-reader-arrows-eraser");
		if (this.mode === "arrow") {
			const { arrowOrder } = this.ctx.settings;
			this.button(bar, "list-ordered", this.t("reader.arrowOrder"), () => void this.ctx.updateSettings({ arrowOrder: !arrowOrder }).then(() => (this.renderBar(), new Notice(this.t(arrowOrder ? "reader.arrowOrder.off" : "reader.arrowOrder.on")))), arrowOrder).addClass("opc-reader-arrows-order");
		}
		// The arrow box: arrows kept at hand, for mothers and children on distant pages (29 Dec).
		this.button(bar, "square-arrow-up-right", this.t("reader.box"), () => this.changeBox({ open: !this.ctx.settings.box.open }), this.ctx.settings.box.open).addClass("opc-reader-box-button");
		if (s instanceof PdfSurface) {
			// Windows on parts of the pages (30 Dec), and their list.
			this.button(bar, "picture-in-picture-2", this.t("reader.window"), () => this.setMode(this.mode === "window" ? "read" : "window"), this.mode === "window").addClass("opc-reader-window-button");
			const { open } = this.ctx.settings.windowList;
			this.button(bar, "app-window", this.t("reader.window.list"), () => this.changeWindowList({ open: !open }), open).addClass("opc-reader-window-list-button");
		}
		this.button(bar, "panel-right", this.t("reader.panel"), () => void this.ctx.updateSettings({ panel: !this.ctx.settings.panel }), this.ctx.settings.panel);
		if (drawerHost.available) this.button(bar, "archive", this.t("drawer.toggle"), () => drawerHost.toggle());
		this.button(bar, this.full ? "minimize" : "maximize", this.t(this.full ? "reader.fullExit" : "reader.full"), () => this.setFull(!this.full), this.full).addClass("opc-reader-full-button");
		this.updateStatus();
	}

	/** Reading mode: the book over the whole screen, only this bar left (Esc or the button ends it). */
	private full = false;
	private holders: HTMLElement[] = [];
	private setFull(on: boolean): void {
		if (this.full === on) return;
		this.full = on;
		this.containerEl.toggleClass("opc-reader-full", on);
		// What holds the view, up to the page: its transforms are lifted by a class. (29 Dec: a rule
		// ":has(.opc-reader-full)" did it, and the browser worked it out again for the whole app at
		// every word and highlight drawn: reading in full screen was slower than in the tab.)
		for (const el of this.holders) el.removeClass("opc-reader-full-holder");
		this.holders = [];
		if (on) for (let el = this.containerEl.parentElement; el && el !== activeDocument.body; el = el.parentElement) this.holders.push(el);
		for (const el of this.holders) el.addClass("opc-reader-full-holder");
		activeDocument.body.toggleClass("opc-reader-full-on", on);
		this.renderBar();
	}
	private fullKey = (e: KeyboardEvent) => {
		if (this.full && e.key === "Escape" && !activeDocument.querySelector(".modal, .menu")) {
			e.preventDefault();
			this.setFull(false);
		}
	};

	private updateStatus(): void {
		if (!this.statusEl || !this.surface) return;
		const s = this.surface;
		const label = s instanceof EpubSurface ? s.chapterLabel() : "";
		const text = label ? `${label} · ${s.status()}` : s.status();
		// Only when it says something else: this runs at every frame of a scroll.
		if (this.statusEl.textContent !== text) this.statusEl.setText(text);
	}

	private zoomPdf(factor: number): void {
		const s = this.surface;
		if (!(s instanceof PdfSurface)) return;
		if (s.flowing) return this.zoomFlow(this.ctx.settings.flow.size, factor);
		s.setZoom(s.zoom * factor);
		void this.ctx.updateSettings({ pdfZoom: s.zoom });
		window.setTimeout(() => this.redrawHighlights(), 300);
	}

	/** Flowing text: larger letters, not a larger page. */
	private zoomFlow(from: number, factor: number): void {
		const { flow } = this.ctx.settings;
		const size = Math.max(FLOW_SIZES[0], Math.min(FLOW_SIZES[1], Math.round(from * factor) || from));
		// One step at least.
		const next = size === from ? Math.max(FLOW_SIZES[0], Math.min(FLOW_SIZES[1], from + Math.sign(factor - 1))) : size;
		if (next !== flow.size) void this.ctx.updateSettings({ flow: { ...flow, size: next } });
	}

	private setMode(mode: Mode): void {
		this.mode = mode;
		this.contentEl.toggleClass("is-area", mode === "area" || mode === "window" || mode === "scan");
		this.contentEl.toggleClass("is-lasso", mode === "lasso");
		this.contentEl.toggleClass("is-mark", mode === "mark" || mode === "under");
		this.contentEl.toggleClass("is-arrow", mode === "arrow");
		if (mode !== "arrow") this.arrowErase = false;
		linkArrowsHost.reader(this, mode === "arrow");
		if (this.surface instanceof EpubSurface) {
			this.surface.gestures = mode === "read";
			this.surface.fingerSwipe = mode !== "read" && (this.ctx.settings.fingers === "scroll" || mode === "arrow");
		}
		// Arrows exist on screen only while their button is on: nothing is drawn or kept otherwise.
		for (const s of this.surfaces()) s.showArrows(mode === "arrow" ? this.arrowList(this.bookOf(s)) : null, mode === "arrow" ? this.squareList(this.bookOf(s)) : []);
		if (mode !== "read") {
			document.getSelection()?.removeAllRanges();
			this.selBar.hide();
		}
		if (mode !== "lasso" && this.picked.size) {
			this.picked.clear();
			this.redrawHighlights();
		}
		this.renderBar();
		this.renderPickBar();
	}

	private contents(anchorEl: HTMLElement): void {
		const s = this.surface;
		if (s instanceof EpubSurface) {
			const menu = new Menu();
			const toc = s.book?.toc ?? [];
			if (!toc.length) for (let i = 0; i < s.chapters(); i++) menu.addItem((it) => it.setTitle(`${i + 1}`).onClick(() => void s.goToChapter(i)));
			for (const e of toc.slice(0, 300)) menu.addItem((it) => it.setTitle(`${"  ".repeat(e.depth)}${e.label}`).setChecked(e.spine === s.index).onClick(() => void s.goToChapter(e.spine, e.fragment)));
			const r = anchorEl.getBoundingClientRect();
			menu.showAtPosition({ x: r.left, y: r.bottom });
			return;
		}
		if (s instanceof PdfSurface)
			new NumberPromptModal(this.app, this.ctx.t, { title: this.t("reader.goToPage"), min: 1, max: s.pageCount(), step: 1 }, (n) => {
				if (n) s.goToPage(n);
			}).open();
	}

	// ---------- the EPUB look ----------

	private toggleLook(anchorEl: HTMLElement): void {
		if (this.lookEl) {
			this.lookEl.remove();
			this.lookEl = null;
			return;
		}
		const el = this.contentEl.createDiv({ cls: "opc-reader-look" });
		this.lookEl = el;
		const r = anchorEl.getBoundingClientRect();
		const box = this.contentEl.getBoundingClientRect();
		el.style.top = `${r.bottom - box.top + 4}px`;
		el.style.right = `${Math.max(8, box.right - r.right)}px`;
		this.renderLook();
	}

	private renderLook(): void {
		const el = this.lookEl;
		if (!el) return;
		el.empty();
		// A PDF as flowing text has the same panel, with a look of its own.
		const flowing = this.surface instanceof PdfSurface;
		const { flow } = this.ctx.settings;
		const look: EpubLook = flowing ? { ...this.ctx.settings.look, ...flow, fontSize: flow.size, margin: 0 } : this.ctx.settings.look;
		const set = (patch: Partial<EpubLook>) => {
			const { font, lineHeight, width, justify } = { ...look, ...patch };
			const next = flowing ? { flow: { size: patch.fontSize ?? flow.size, font, lineHeight: Math.max(1, lineHeight), width, justify } } : { look: { ...this.ctx.settings.look, ...patch } };
			void this.ctx.updateSettings(next).then(() => this.renderLook());
		};
		const row = (label: I18nKey) => {
			const r = el.createDiv({ cls: "opc-reader-look-row" });
			r.createSpan({ cls: "opc-reader-look-label", text: this.t(label) });
			return r.createDiv({ cls: "opc-reader-look-controls" });
		};
		const stepper = (label: I18nKey, value: string, down: () => void, up: () => void) => {
			const c = row(label);
			this.button(c, "minus", this.t("reader.look.less"), down);
			c.createSpan({ cls: "opc-reader-look-value", text: value });
			this.button(c, "plus", this.t("reader.look.more"), up);
		};
		if (flowing) stepper("reader.look.size", `${flow.size}`, () => this.zoomFlow(flow.size, 0.95), () => this.zoomFlow(flow.size, 1.05));
		else stepper("reader.look.size", `${look.fontSize}%`, () => set({ fontSize: Math.max(50, look.fontSize - 10) }), () => set({ fontSize: Math.min(400, look.fontSize + 10) }));
		const fonts = row("reader.look.font");
		for (const f of FONTS) {
			const b = fonts.createEl("button", { cls: "opc-reader-chip", text: this.t(f.label) });
			b.toggleClass("is-active", look.font === f.css);
			b.addEventListener("click", () => set({ font: f.css }));
		}
		const other = fonts.createEl("button", { cls: "opc-reader-chip", text: this.t("textAlign.font.other") });
		other.toggleClass("is-active", !!look.font && !FONTS.some((f) => f.css === look.font));
		other.addEventListener("click", () => new FontPickerModal(this.app, this.ctx.t, undefined, (family) => set({ font: familyCss(family) })).open());
		const lh = look.lineHeight;
		stepper("reader.look.lineHeight", lh ? lh.toFixed(1) : this.t("reader.look.book"), () => set({ lineHeight: lh <= 1.05 ? 0 : Math.round((lh - 0.1) * 10) / 10 }), () => set({ lineHeight: lh ? Math.min(3, Math.round((lh + 0.1) * 10) / 10) : 1.2 }));
		const w = look.width;
		stepper("reader.look.width", w ? `${w}` : this.t("reader.look.full"), () => set({ width: w ? Math.max(20, w - 5) : 60 }), () => set({ width: !w || w >= 120 ? 0 : w + 5 }));
		const justify = () => {
			const jb = row("reader.look.justify").createEl("button", { cls: "opc-reader-chip", text: this.t(look.justify ? "reader.look.on" : "reader.look.off") });
			jb.toggleClass("is-active", look.justify);
			jb.addEventListener("click", () => set({ justify: !look.justify }));
		};
		if (flowing) return justify();
		const mg = look.margin ?? 0;
		stepper("reader.look.margin", mg ? `${mg}%` : this.t("reader.look.none"), () => set({ margin: Math.max(0, mg - 5) }), () => set({ margin: Math.min(35, mg + 5) }));
		const themes = row("reader.look.theme");
		for (const theme of ["auto", "light", "sepia", "dark"] as const) {
			const b = themes.createEl("button", { cls: `opc-reader-chip opc-reader-theme is-${theme}`, text: this.t(`reader.look.theme.${theme}`) });
			b.toggleClass("is-active", look.theme === theme);
			b.addEventListener("click", () => set({ theme }));
		}
		const pages = row("reader.look.pages");
		for (const paged of [false, true]) {
			const b = pages.createEl("button", { cls: "opc-reader-chip", text: this.t(paged ? "reader.look.pagesOn" : "reader.look.scroll") });
			b.toggleClass("is-active", look.paged === paged);
			b.addEventListener("click", () => set({ paged }));
		}
		justify();
	}

	/** Settings changed (from this view or another). */
	settingsChanged(next: Readonly<ReaderSettings>, prev: Readonly<ReaderSettings>): void {
		if (this.surface instanceof EpubSurface && JSON.stringify(next.look) !== JSON.stringify(prev.look)) {
			this.surface.setLook(next.look);
			window.setTimeout(() => {
				this.redrawHighlights();
				this.renderScrub();
			}, 50);
		}
		if (next.panel !== prev.panel) {
			this.renderPanel();
			this.renderBar();
		}
		if (next.box !== prev.box) {
			this.box?.render();
			if (next.box.open !== prev.box.open) this.renderBar();
		}
		if (next.windowEdge !== prev.windowEdge || next.windowsMany !== prev.windowsMany || next.windowList !== prev.windowList || next.windowTree !== prev.windowTree || next.windowsKept !== prev.windowsKept) {
			this.windows?.render();
			if (next.windowList.open !== prev.windowList.open) this.renderBar();
		}
		if (next.colors.join() !== prev.colors.join()) this.redrawHighlights();
		if (next.scrubber !== prev.scrubber) this.renderScrub();
		if ((next.flowOn !== prev.flowOn || (next.flowOn && JSON.stringify(next.flow) !== JSON.stringify(prev.flow))) && this.surface instanceof PdfSurface) {
			if (next.flowOn !== prev.flowOn) {
				this.lookEl?.remove();
				this.lookEl = null;
				this.renderBar();
			} else this.renderLook();
			this.surface.setFlow(next.flowOn ? next.flow : null);
			this.updateStatus();
		}
		if (next.pdfDark !== prev.pdfDark && this.surface instanceof PdfSurface) {
			for (const s of this.surfaces()) if (s instanceof PdfSurface) s.setDark(next.pdfDark);
			this.renderBar();
			this.notes?.redraw();
		}
	}

	// ---------- highlights ----------

	/** Links to this book in notes and canvases changed: read them again (soon). */
	refsChangedSoon(): void {
		window.clearTimeout(this.refsTimer);
		this.refsTimer = window.setTimeout(() => void this.refreshRefs(), 1200);
	}

	async refreshRefs(): Promise<void> {
		for (const b of this.books()) b.refs = await this.host.refs.of(b.file);
		this.redrawHighlights();
	}

	/** The book open here, then those of the windows from other books. */
	private books(): Book[] {
		return [...(this.main ? [this.main] : []), ...[...this.guests.values()].filter((g): g is Guest => !!g && g !== "loading")];
	}

	private bookOf(s: Surface | null): Book | null {
		return (s && this.guestOf.get(s)) ?? this.main;
	}

	/** The book with this highlight or square. */
	private holder(id: string): Book | null {
		return this.books().find((b) => b.store.get(id)) ?? null;
	}

	/** Changed in another tab, or by an arrow that goes from book to book: drawn again, once. */
	private changedElsewhere(store: HighlightStore): void {
		if (!this.books().some((b) => b.store === store)) return;
		window.clearTimeout(this.drawTimer);
		this.drawTimer = window.setTimeout(() => {
			if (this.loaded && this.drawnAt !== this.versions()) this.redrawHighlights();
		}, 40);
	}

	private versions(): string {
		return this.books().map((b) => `${b.file.path}:${b.store.version}`).join("|");
	}

	/** A place in a book: here when it is the one open, else in its own tab. */
	private goPlace(path: string, anchor: Anchor): void {
		if (path === this.file?.path) return void this.surface?.goTo(anchor);
		const book = this.app.vault.getAbstractFileByPath(path);
		if (book instanceof TFileClass) this.host.openPlace(book, `#${anchor}`);
		else new Notice(this.t("reader.window.bookGone", { name: bookName(path) }));
	}

	/** The place of a highlight of a store (a guest's is in another book). */
	private goHighlight(b: Book, h: Highlight): void {
		this.goPlace(h.book ?? b.file.path, h.anchor);
	}

	/** Every highlight on screen or in the list, of all the books here. */
	private allEntries(): Entry[] {
		return this.books().flatMap((b) => this.entries(b));
	}

	private entries(book = this.main): Entry[] {
		const out: Entry[] = [];
		if (!book) return out;
		const own = book.store.all();
		const seen = new Set<Anchor>();
		for (const h of own) {
			// Squares on an arrow's way are not highlights, and guests are highlights of another book.
			if (h.kind) continue;
			seen.add(h.anchor);
			out.push({ key: h.id, book, anchor: h.anchor, color: h.color, own: h, refs: book.refs.get(h.anchor) ?? [] });
		}
		for (const [anchor, refs] of book.refs) {
			if (seen.has(anchor)) continue;
			out.push({ key: book === this.main ? `ref:${anchor}` : `ref:${book.file.path}:${anchor}`, book, anchor, color: refs.find((r) => r.color)?.color ?? this.ctx.settings.colors[0] ?? "#ffd43b", own: null, refs });
		}
		const s = this.surface;
		return s ? out.sort((a, b) => s.order(a.anchor) - s.order(b.anchor)) : out;
	}

	private entry(key: string): Entry | undefined {
		return this.allEntries().find((e) => e.key === key);
	}

	/** The book, and the windows on its pages. */
	private surfaces(): Surface[] {
		return this.surface ? [this.surface, ...(this.windows?.surfaces() ?? [])] : [];
	}

	/** What the press going on is on. */
	private get act(): Surface | null {
		return this.pressed ?? this.surface;
	}

	/** The book or the window under a point of the screen (null on a window's bar). */
	private surfaceAt(x: number, y: number): Surface | null {
		const over = this.windows?.at(x, y) ?? null;
		return over === "bar" ? null : (over ?? this.surface);
	}

	private highlightUnder(x: number, y: number): string | null {
		return this.surfaceAt(x, y)?.highlightAt(x, y) ?? null;
	}

	/** Draws the highlights (and the arrows, while they are on) of one surface. */
	private paint(s: Surface, list?: ShownHighlight[]): void {
		const book = this.bookOf(s);
		if (this.mode === "arrow") s.showArrows(this.arrowList(book), this.squareList(book));
		s.show(list ?? this.shownList(book));
	}

	private shownList(book: Book | null): ShownHighlight[] {
		const store = book?.store;
		// An underline joined by an arrow (one that starts or ends at it) turns grey (19 Dec).
		const arrowed = new Set<string>();
		for (const h of store?.all() ?? []) if (h.parent && store?.get(h.parent)) arrowed.add(h.id).add(h.parent);
		return this.entries(book).map((e) => ({ key: e.key, anchor: e.anchor, color: e.color, linked: e.refs.length > 0, picked: this.picked.has(e.key), underline: e.own?.style === "underline", width: e.own?.width, arrowed: arrowed.has(e.key) }));
	}

	private redrawHighlights(): void {
		if (!this.surface) return;
		this.drawnAt = this.versions();
		const lists = new Map<Book | null, ShownHighlight[]>();
		for (const s of this.surfaces()) {
			const book = this.bookOf(s);
			if (!lists.has(book)) lists.set(book, this.shownList(book));
			this.paint(s, lists.get(book));
		}
		this.renderPanel();
		this.renderPickBar();
		this.box?.render();
	}

	private textOf(e: Entry): string {
		return e.own?.text ?? this.surfaces().find((s) => this.bookOf(s) === e.book)?.textOf(e.anchor) ?? "";
	}

	/** The link (with the words) a highlight becomes in a note or a card. */
	private linkOf(e: Entry): string {
		return highlightLink(this.app, this.ctx.settings, e.book.file, { anchor: e.anchor, text: this.textOf(e), color: e.color, image: e.own?.image });
	}

	private create(anchor: Anchor, text: string, color: string, image?: string, style?: "underline", width?: number): Entry | null {
		const store = this.bookOf(this.act)?.store;
		if (!store) return null;
		const before = store.byAnchor(anchor);
		const was = before ? before.color : undefined;
		const h = store.add({ anchor, text, color, ...(image ? { image } : {}), style, ...(width ? { width } : {}) });
		this.pushMade(before ? { store, id: h.id, color: was } : { store, id: h.id });
		// Saved only when it changes (each save writes all the settings).
		// An automatic color is never kept as the chosen one.
		const isAuto = (AUTO_COLORS as readonly string[]).includes(color) || (UNDER_COLORS as readonly string[]).includes(color);
		if (isAuto) this.lastAuto = color;
		else if (this.ctx.settings.lastColor !== color) void this.ctx.updateSettings({ lastColor: color });
		const t0 = performance.now();
		this.redrawHighlights();
		logTrace("reader: highlight made", `${store.all().length} in this book`, `drawn again in ${Math.round(performance.now() - t0)} ms`);
		const e = this.entry(h.id) ?? null;
		// While a drawer is open, new highlights go into it (setting).
		if (e && this.ctx.settings.toDrawer && drawerHost.available && drawerHost.isOpen()) drawerHost.add(this.linkOf(e));
		return e;
	}

	/**
	 * A highlight (or underline) drawn over one of the same kind on a PDF page grows that one to
	 * cover both, instead of a second one on top (23 Dec: underlines lay over each other). The one
	 * that keeps its place is the one with arrows (its arrows and color stay); others it swallows
	 * must have no arrows and no links from notes, or they stay as they are. True when it merged.
	 */
	private mergeInto(place: SelectionPlace, under: boolean): boolean {
		const s = this.act;
		const book = this.bookOf(s);
		const store = book?.store;
		const page = anchorPage(place.anchor);
		const sel = anchorSelection(place.anchor);
		if (!(s instanceof PdfSurface) || !store || !page || !sel) return false;
		const free = (h: Highlight) => !h.parent && !store.childrenOf(h.id).length;
		const over = store.all().filter((h) => {
			if (h.kind || (h.style === "underline") !== under || anchorPage(h.anchor) !== page) return false;
			const hs = anchorSelection(h.anchor);
			return !!hs && selectionsOverlap(hs, sel) && !(book.refs.get(h.anchor)?.length);
		});
		const keeper = over.find((h) => !free(h)) ?? over[0];
		if (!keeper) return false;
		const swallowed = over.filter((h) => h !== keeper && free(h));
		const union = selectionUnion(sel, [keeper, ...swallowed].map((h) => anchorSelection(h.anchor)!));
		const grown = s.placeOfSelection(page, union);
		if (!grown) return false;
		const before = store.snapshot();
		const old = [keeper, ...swallowed].map((h) => h.anchor);
		for (const h of swallowed) {
			store.remove(h.id);
			this.picked.delete(h.id);
		}
		store.reanchor(keeper.id, grown.anchor, grown.text);
		this.pushMade({ back: [{ store, list: before }] });
		logTrace("reader: highlight grown", `${swallowed.length + 1} joined`, grown.anchor);
		this.redrawHighlights();
		// The drawer's copies follow: the old places leave it, the grown one comes in (setting).
		void this.takeBackFromDrawer(book.file, old).then(() => {
			const e = this.entry(keeper.id);
			if (e && this.ctx.settings.toDrawer && drawerHost.available && drawerHost.isOpen()) drawerHost.add(this.linkOf(e));
		});
		return true;
	}

	/** The automatic color given last (the next one starts after it). */
	private lastAuto: string | null = null;

	/**
	 * The color of a new highlight at `anchor`: the chosen one, or (automatic color on) a dark one
	 * unlike the highlights just before and just after it in the book.
	 */
	private colorFor(anchor: Anchor, auto = this.ctx.settings.autoColor, palette: readonly string[] = AUTO_COLORS): string {
		if (!auto) return this.ctx.settings.lastColor;
		const s = this.act;
		if (!s) return pickAutoColor(null, null, this.lastAuto, palette);
		const at = s.order(anchor);
		let prev: { o: number; c: string } | null = null;
		let next: { o: number; c: string } | null = null;
		for (const e of this.entries(this.bookOf(s))) {
			if (e.anchor === anchor) continue;
			const o = s.order(e.anchor);
			if (o <= at && (!prev || o > prev.o)) prev = { o, c: e.color };
			if (o > at && (!next || o < next.o)) next = { o, c: e.color };
		}
		return pickAutoColor(prev?.c ?? null, next?.c ?? null, this.lastAuto, palette);
	}

	private pushMade(m: Made): void {
		this.made.push(m);
		if (this.made.length > 100) this.made.shift();
		this.bar.querySelector(".opc-reader-undo")?.removeClass("is-disabled");
	}

	/** Undo the last highlight made here (a color given to an old one goes back), or the last arrows drawn or erased. */
	private undoHighlight(): void {
		const last = this.made.pop();
		this.bar.querySelector(".opc-reader-undo")?.toggleClass("is-disabled", !this.made.length);
		if (!last) return;
		if ("back" in last) {
			for (const b of last.back) b.store.restore(b.list);
			if (last.nest) void this.nestInDrawer(last.nest.store, last.nest.id);
			this.redrawHighlights();
			return;
		}
		if ("arrows" in last) {
			const store = last.store;
			const back = last.arrows.filter((a) => store.get(a.id) && (!a.parent || store.get(a.parent)));
			if (!back.length) return this.undoHighlight();
			for (const a of back) {
				store.setParent(a.id, a.parent);
				void this.nestInDrawer(store, a.id);
			}
			this.redrawHighlights();
			return;
		}
		const h = last.store.get(last.id);
		if (!h) return this.undoHighlight();
		if (last.color !== undefined) last.store.update(h.id, { color: last.color });
		else {
			last.store.remove(h.id);
			this.picked.delete(h.id);
			// The drawer took it at once (setting): it leaves the drawer too, or its link keeps it marked.
			void this.takeBackFromDrawer(last.store.book, [h.anchor]);
		}
		this.redrawHighlights();
	}

	/**
	 * Removes the drawer entries that link to these places of this book. The drawer is a scratch
	 * list: a highlight taken back must not stay marked because the drawer got a copy of it.
	 */
	private async takeBackFromDrawer(file: TFile, anchors: readonly Anchor[]): Promise<number> {
		if (!anchors.length || !drawerHost.available) return 0;
		const n = await drawerHost.removeMatching((text) => findPlaceLinks(text).some((l) => anchors.includes(l.anchor) && this.app.metadataCache.getFirstLinkpathDest(l.target, file.path) === file));
		if (n) {
			// The notes' links are read again once the drawer note is saved.
			await new Promise((r) => window.setTimeout(r, 250));
			await this.refreshRefs();
		}
		return n;
	}

	/** Deletes highlights (own ones: those that only come from notes stay); says when some were linked. */
	private deleteHighlights(keys: readonly string[]): void {
		const list = keys.map((k) => this.entry(k)).filter((e): e is Entry => !!e?.own);
		for (const e of list) {
			e.book.store.remove(e.own!.id);
			this.picked.delete(e.key);
		}
		this.redrawHighlights();
		// Copies in the drawer go too; only links from other notes keep a place marked.
		void Promise.all([...new Set(list.map((e) => e.book))].map((b) => this.takeBackFromDrawer(b.file, list.filter((e) => e.book === b).map((e) => e.anchor)))).then(() => {
			const kept = list.filter((e) => this.entries(e.book).some((x) => x.anchor === e.anchor && x.refs.length));
			if (kept.length) new Notice(this.t("reader.deleteLinked"));
			else if (list.length > 1) new Notice(this.t("reader.deleted", { n: list.length }));
		});
	}

	/** Made here, linked from no note or canvas, and joined to no other highlight by an arrow. */
	private isUnused(e: Entry): boolean {
		const store = this.store;
		if (!e.own || e.refs.length || !store) return false;
		return !store.parentOf(e.own.id) && !store.childrenOf(e.own.id).length;
	}

	/**
	 * Removes this book's highlights that nothing uses: not linked from any note or canvas (the
	 * drawer is a note too) . Asks first.
	 */
	removeUnused(): void {
		const unused = this.entries().filter((e) => this.isUnused(e));
		if (!unused.length) return void new Notice(this.t("reader.unusedNone"));
		new ConfirmModal(this.app, this.t("reader.unusedAsk", { n: unused.length }), { ok: this.t("reader.deleteUnused"), cancel: this.t("common.cancel") }, () => {
			void this.refreshRefs().then(() => {
				// Read again just before: a link made meanwhile keeps its highlight.
				const still = this.entries().filter((e) => this.isUnused(e));
				for (const e of still) this.store?.remove(e.own!.id);
				this.picked.clear();
				new Notice(this.t("reader.deleted", { n: still.length }));
				this.redrawHighlights();
			});
		}).open();
	}

	// ---------- arrows between highlights ----------

	/** The arrows to draw: one from each mother to each of its children. */
	private arrowList(book: Book | null): ShownArrow[] {
		const store = book?.store;
		const s = this.surface;
		if (!store || !s) return [];
		const label = (h: Highlight) => {
			const page = anchorPage(h.anchor);
			const at = page ? this.t("reader.pageN", { n: page }) : "↗";
			return h.book ? `${short(bookName(h.book))} · ${at}` : at;
		};
		// (Another book is after the page of a mother here, before that of a child here.)
		const order = (h: Highlight, away: number) => (h.book ? away : s.order(h.anchor));
		const boxed = new Map(store.boxed().map((b) => [b.id, b.color]));
		const out: ShownArrow[] = [];
		for (const h of store.all()) {
			const m = h.parent ? store.get(h.parent) : undefined;
			if (!m) continue;
			// Arrows out of a square keep the color of the mother before it.
			const real = m.kind === "relay" ? store.get(store.motherOf(m.id) ?? "") ?? m : m;
			out.push({ key: h.id, from: m.id, to: h.id, color: boxed.get(real.id) ?? real.color, fromAnchor: m.anchor, toAnchor: h.anchor, fromLabel: label(m), toLabel: label(h), fromOrder: order(m, -Infinity), toOrder: order(h, Infinity), fromBook: m.book, toBook: h.book });
		}
		return out;
	}

	/** The squares on the arrows' way. */
	private squareList(book: Book | null): ShownSquare[] {
		const store = book?.store;
		if (!store) return [];
		const boxed = new Map(store.boxed().map((b) => [b.id, b.color]));
		return store.all().filter((h) => h.kind === "relay").map((h) => {
			const mother = store.motherOf(h.id) ?? "";
			return { key: h.id, anchor: h.anchor, color: boxed.get(mother) ?? store.get(mother)?.color ?? h.color };
		});
	}

	/** The highlight of a key as one of this book's own (a place only linked from a note becomes one). */
	private ownOf(key: string): Highlight | null {
		const e = this.entry(key);
		if (!e) return null;
		return e.own ?? e.book.store.add({ anchor: e.anchor, text: this.textOf(e), color: e.color });
	}

	/** An arrow from `fromKey` (the mother) to `toKey` (the child). A highlight has one mother: a new arrow replaces the old one. */
	private linkArrow(fromKey: string, toKey: string): void {
		const home = this.holder(fromKey) ?? this.entry(fromKey)?.book;
		const away = this.entry(toKey)?.book;
		const store = home?.store;
		// From a square: the square is the mother on the way (the real one is before it).
		const relay = store?.get(fromKey);
		const mother = relay?.kind === "relay" ? relay : this.ownOf(fromKey);
		const child = this.ownOf(toKey);
		if (!store || !mother || !child || !away || mother.id === child.id) return;
		if (away !== home) return this.linkBooks(store, mother.id, away.store, child);
		const before = store.parentOf(child.id) ?? null;
		if (before === mother.id) return;
		if (!store.setParent(child.id, mother.id)) return void new Notice(this.t("reader.arrows.loop"));
		this.pushMade({ store, arrows: [{ id: child.id, parent: before }] });
		if (before) new Notice(this.t("reader.arrows.replaced"));
		logTrace("reader: arrow drawn", `${store.all().filter((h) => h.parent).length} arrows in this book`, before ? "replaced the old mother" : "new");
		void this.nestInDrawer(store, child.id);
		this.redrawHighlights();
	}

	/**
	 * An arrow to a highlight of another book: made in the mother's book, with the child as a guest.
	 * The child's book gets its half by itself (see Books), and there the child has this mother only.
	 */
	private linkBooks(store: HighlightStore, mother: string, other: HighlightStore, child: Highlight): void {
		const back = [store, other].map((s) => ({ store: s, list: s.snapshot() }));
		const had = other.motherOf(child.id);
		const guest = store.addGuest({ book: other.book.path, anchor: child.anchor, text: child.text, color: child.color });
		if (store.parentOf(guest.id) === mother) return;
		if (!store.setParent(guest.id, mother)) {
			store.dropLoneGuests();
			return void new Notice(this.t("reader.arrows.loop"));
		}
		this.pushMade({ back, nest: { store: other, id: child.id } });
		if (had) new Notice(this.t("reader.arrows.replaced"));
		logTrace("reader: arrow drawn", "between two books", had ? "replaced the old mother" : "new");
		void this.nestInDrawer(store, guest.id);
		this.redrawHighlights();
	}

	/** Removes the arrows to these children (Undo puts them back). */
	private unlinkArrows(ids: readonly string[]): void {
		const store = this.holder(ids[0] ?? "")?.store;
		if (!store) return;
		// (A mother in another book leaves with its last arrow: all as it was comes back.)
		const list = store.snapshot();
		const gone = ids.map((id) => ({ id, parent: store.parentOf(id) ?? null })).filter((a) => a.parent);
		if (!gone.length) return;
		for (const a of gone) {
			store.setParent(a.id, null);
			void this.nestInDrawer(store, a.id);
		}
		this.pushMade(gone.some((a) => list.some((h) => h.id === a.parent && h.book)) ? { back: [{ store, list }], nest: { store, id: gone[0]!.id } } : { store, arrows: gone });
		logTrace("reader: arrows erased", `${gone.length}`);
		this.redrawHighlights();
	}

	/** A test for drawer entries that hold the link to this highlight. */
	private linksTo(store: HighlightStore, h: Highlight): (text: string) => boolean {
		const path = h.book ?? store.book.path;
		return (text) => findPlaceLinks(text).some((l) => l.anchor === h.anchor && this.app.metadataCache.getFirstLinkpathDest(l.target, path)?.path === path);
	}

	/**
	 * The drawer follows the arrows: a child's entry goes under its mother's entry (or back to the
	 * top level when it has none), when both are in a drawer.
	 */
	private async nestInDrawer(store: HighlightStore, childId: string): Promise<void> {
		const child = store.get(childId);
		if (!child || !drawerHost.available) return;
		if (child.kind === "relay") return;
		const motherId = store.motherOf(childId);
		const mother = motherId ? store.get(motherId) : undefined;
		const n = await drawerHost.nest(this.linksTo(store, child), mother ? this.linksTo(store, mother) : null);
		if (n) logTrace("reader: drawer follows arrow", mother ? "child under its mother" : "child back to the top");
	}

	/**
	 * What a highlight becomes when it leaves the book: its link, or (a mother) an outline with its
	 * children under it, each with its own link, so a map or a canvas gets them as branches.
	 */
	private blocksOf(list: readonly Entry[]): { texts: string[]; tree: boolean } {
		const all = new Map(this.allEntries().map((e) => [e.key, e]));
		// Highlights of other books at the end of an arrow: their links name their own book.
		for (const b of this.books())
			for (const h of b.store.all()) {
				const file = h.book ? this.app.vault.getAbstractFileByPath(h.book) : null;
				if (file instanceof TFileClass) all.set(h.id, { key: h.id, book: { ...b, file }, anchor: h.anchor, color: h.color, own: h, refs: [] });
			}
		const s = this.surface;
		// (As the arrows were drawn, when asked: those from before this was kept come first.)
		const drawn = this.ctx.settings.arrowOrder;
		const order = (h: Highlight) => (h.book ? Infinity : (s?.order(h.anchor) ?? 0));
		const kids = (id: string) => {
			const k = this.holder(id)?.store.kidsOf(id) ?? [];
			return [...k].sort((a, b) => (drawn && a.linkedAt !== b.linkedAt ? (a.linkedAt ?? 0) - (b.linkedAt ?? 0) : order(a) === order(b) ? 0 : order(a) - order(b))).map((h) => h.id).filter((x) => all.has(x));
		};
		// A child carried with its mother goes once, under her.
		const keys = new Set(list.map((e) => e.key));
		const under = (e: Entry) => {
			const store = e.book.store;
			let at = e.own ? store.motherOf(e.own.id) : undefined;
			for (let guard = 0; at && guard < 10_000; guard++) {
				if (keys.has(at)) return true;
				at = store.motherOf(at);
			}
			return false;
		};
		let tree = false;
		const texts = list
			.filter((e) => !under(e))
			.map((e) => {
				if (!e.own || !kids(e.own.id).length) return this.linkOf(e);
				tree = true;
				return treeOutline([e.own.id], kids, (id) => {
					const en = all.get(id);
					return en ? this.linkOf(en) : "";
				});
			});
		return { texts, tree };
	}

	/**
	 * A drawer entry (or a highlight) held over a highlight of the book: it lights up, and let go
	 * there the entry's highlight becomes its mother, an arrow made without going back pages.
	 */
	private attachDropTarget(s: Surface, cleanups: (() => void)[]): void {
		const at = (x: number, y: number): ViewSpot | null => {
			if (!this.surface || !this.loaded) return null;
			const r = s.el.getBoundingClientRect();
			if (x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
			const top = s.el.ownerDocument.elementFromPoint(x, y);
			if (!top || !s.el.contains(top)) return null;
			const key = s.highlightAt(x, y);
			if (!key) return null;
			return { show: () => this.lightArrowEnds([key]), hide: () => this.lightArrowEnds([]), drop: (items) => this.linkFromDrop(items, key), result: "link" };
		};
		viewTargets.add(at);
		cleanups.push(() => {
			viewTargets.delete(at);
			this.lightArrowEnds([]);
		});
	}

	/** The first dropped entry's place, in this book or another, becomes the mother of highlight `key`. */
	private linkFromDrop(items: readonly DropItem[], key: string): boolean {
		this.lightArrowEnds([]);
		const target = this.entry(key)?.book;
		if (!target) return false;
		const store = target.store;
		const text = items[0]?.text ?? "";
		// The highlight's own book first, then any other.
		const links = findPlaceLinks(text).map((l) => ({ ...l, file: this.app.metadataCache.getFirstLinkpathDest(l.target, target.file.path) }));
		const link = links.find((l) => l.file?.path === target.file.path) ?? links.find((l) => l.file && /^(pdf|epub)$/i.test(l.file.extension));
		if (!link?.file) {
			new Notice(this.t("reader.arrows.otherBook"));
			return false;
		}
		const path = link.file.path;
		const color = link.color ?? this.ctx.settings.lastColor;
		const child = this.ownOf(key);
		const before = child ? store.parentOf(child.id) : undefined;
		if (path !== target.file.path) {
			if (!child) return false;
			const words = (text.slice(0, link.index) + text.slice(link.index + link.length)).replace(/^\s*(?:[-*+]\s+)?/, "").trim();
			const list = store.snapshot();
			const mother = store.addGuest({ book: path, anchor: link.anchor, text: words, color });
			if (store.parentOf(child.id) === mother.id) return false;
			if (!store.setParent(child.id, mother.id)) {
				store.dropLoneGuests();
				new Notice(this.t("reader.arrows.loop"));
				return false;
			}
			this.pushMade({ back: [{ store, list }], nest: { store, id: child.id } });
			if (before) new Notice(this.t("reader.arrows.replaced"));
			void this.nestInDrawer(store, child.id);
			this.redrawHighlights();
		} else {
			const from = this.entries(target).find((e) => e.anchor === link.anchor) ?? this.entry(store.add({ anchor: link.anchor, text: this.surfaces().find((s) => this.bookOf(s) === target)?.textOf(link.anchor) ?? "", color }).id);
			if (!from || from.key === key) return false;
			this.linkArrow(from.key, key);
		}
		const now = child ? store.parentOf(child.id) : undefined;
		if (!now || now === before) return false;
		if (this.mode !== "arrow") new Notice(this.t("reader.arrows.made"));
		return true;
	}

	/** A tap on an arrow: go to either end, or remove it. */
	private arrowMenu(key: string, x: number, y: number): void {
		const book = this.holder(key);
		const store = book?.store;
		const child = store?.get(key);
		const mother = child?.parent ? store?.get(child.parent) : undefined;
		if (!book || !child || !mother) return;
		const menu = new Menu();
		menu.addItem((it) => it.setTitle(this.t("reader.arrows.goMother")).setIcon("arrow-up-left").onClick(() => this.goHighlight(book, mother)));
		menu.addItem((it) => it.setTitle(this.t("reader.arrows.goChild")).setIcon("arrow-down-right").onClick(() => this.goHighlight(book, child)));
		if (!mother.book) this.boxMenuItem(menu, mother.kind === "relay" ? (store?.motherOf(mother.id) ?? "") : mother.id);
		menu.addSeparator();
		menu.addItem((it) => it.setTitle(this.t("reader.arrows.remove")).setIcon("trash-2").onClick(() => this.eraseArrows([key])));
		menu.showAtPosition({ x, y });
	}

	// ---------- the page bar ----------

	/** Where the page bar is: pages of a PDF, or pages of the chapter (EPUB in pages mode). */
	private scrubState(): { at: number; count: number } | null {
		const s = this.surface;
		if (s instanceof PdfSurface) {
			const n = s.pageCount();
			return n > 1 ? { at: s.currentPageNumber() - 1, count: n } : null;
		}
		if (s instanceof EpubSurface && s.paged()) {
			const n = s.pageCount();
			return n > 1 ? { at: s.pageIndex(), count: n } : null;
		}
		return null;
	}

	private renderScrub(): void {
		const bar = this.scrub;
		if (!bar) return;
		bar.empty();
		const st = this.loaded ? this.scrubState() : null;
		const on = !!st && this.ctx.settings.scrubber;
		this.contentEl.toggleClass("has-scrub", on);
		if (!st || !on) return void bar.hide();
		bar.show();
		const input = bar.createEl("input", { cls: "opc-reader-scrub-range", attr: { type: "range", min: "0", max: String(st.count - 1), step: "1", "aria-label": this.t("reader.scrubber") } });
		input.value = String(st.at);
		const label = bar.createSpan({ cls: "opc-reader-scrub-label", text: `${st.at + 1} / ${st.count}` });
		const go = () => {
			const i = Number(input.value);
			label.setText(`${i + 1} / ${st.count}`);
			const s = this.surface;
			if (s instanceof PdfSurface) s.goToPage(i + 1);
			else if (s instanceof EpubSurface) s.showPage(i);
		};
		input.addEventListener("pointerdown", (e) => {
			e.stopPropagation();
			this.scrubbing = true;
		});
		input.addEventListener("input", go);
		input.addEventListener("change", () => {
			this.scrubbing = false;
			go();
			this.updateStatus();
		});
		input.addEventListener("pointerup", () => (this.scrubbing = false));
	}

	/** The page bar follows the reading (not while it is being dragged). */
	private updateScrub(): void {
		if (this.scrubbing || !this.scrub) return;
		const st = this.scrubState();
		const input = this.scrub.querySelector<HTMLInputElement>("input");
		const label = this.scrub.querySelector<HTMLElement>(".opc-reader-scrub-label");
		if (!st || !input || input.max !== String(st.count - 1)) return this.renderScrub();
		if (input.value === String(st.at)) return;
		input.value = String(st.at);
		label?.setText(`${st.at + 1} / ${st.count}`);
	}

	// ---------- the bar over a selection ----------

	private showSelectionBar(): void {
		// (In the book or in a window.)
		const s = this.surfaces().find((q) => q.selection()) ?? null;
		const bar = this.selBar;
		const place = s && this.mode === "read" ? s.selection() : null;
		if (!s || !place) return void bar.hide();
		bar.empty();
		const hold = (b: HTMLElement) => b.addEventListener("pointerdown", (e) => e.preventDefault());
		const auto = bar.createEl("button", { cls: "opc-reader-color opc-reader-color-auto", attr: { "aria-label": this.t("reader.autoColor") } });
		setIcon(auto, "wand-2");
		hold(auto);
		auto.addEventListener("click", () => {
			const now = s.selection() ?? place;
			this.create(now.anchor, now.text, this.colorFor(now.anchor, true));
			document.getSelection()?.removeAllRanges();
			bar.hide();
		});
		for (const color of this.ctx.settings.colors) {
			const b = bar.createEl("button", { cls: "opc-reader-color", attr: { "aria-label": this.t("reader.highlight") } });
			b.style.setProperty("--opc-color", color);
			hold(b);
			b.addEventListener("click", () => {
				const now = s.selection() ?? place;
				this.create(now.anchor, now.text, color);
				document.getSelection()?.removeAllRanges();
				bar.hide();
			});
		}
		const copy = this.button(bar, "link", this.t("reader.copyLink"), () => {
			const now = s.selection() ?? place;
			const e = this.create(now.anchor, now.text, this.colorFor(now.anchor));
			if (e) void navigator.clipboard.writeText(this.linkOf(e)).then(() => new Notice(this.t("reader.copied")));
			document.getSelection()?.removeAllRanges();
			bar.hide();
		});
		hold(copy);
		if (s === this.surface && s instanceof PdfSurface && this.notes) {
			const n = this.button(bar, "message-square-plus", this.t("reader.note.here"), () => {
				const spot = s.noteSpotOfSelection();
				document.getSelection()?.removeAllRanges();
				bar.hide();
				this.notes?.add(spot);
			});
			n.addClass("opc-reader-note-here");
			hold(n);
		}
		if (s === this.surface && s instanceof PdfSurface && s.readWordsOf(place.anchor)) {
			const b = this.button(bar, "spell-check", this.t("reader.ocr.correct"), () => {
				const now = s.selection() ?? place;
				document.getSelection()?.removeAllRanges();
				bar.hide();
				this.reading?.correct(now.anchor);
			});
			b.addClass("opc-reader-ocr-correct");
			hold(b);
		}
		if (s === this.surface && s instanceof PdfSurface) {
			const b = this.button(bar, "notebook-tabs", this.t("reader.study.addTo"), () => {
				const now = s.selection() ?? place;
				const r = b.getBoundingClientRect();
				document.getSelection()?.removeAllRanges();
				bar.hide();
				if (this.file) this.host.study.addPlace(this.file, now.anchor, { x: r.left, y: r.bottom });
			});
			b.addClass("opc-reader-study-here");
			hold(b);
		}
		if (drawerHost.available) {
			const d = this.button(bar, "archive", this.t("reader.toDrawer"), () => {
				const now = s.selection() ?? place;
				const before = this.ctx.settings.toDrawer && drawerHost.isOpen();
				const e = this.create(now.anchor, now.text, this.colorFor(now.anchor));
				if (e && !before) drawerHost.add(this.linkOf(e));
				document.getSelection()?.removeAllRanges();
				bar.hide();
			});
			hold(d);
		}
		bar.show();
		const box = this.contentEl.getBoundingClientRect();
		const w = bar.offsetWidth;
		const x = Math.min(box.width - w - 8, Math.max(8, place.rect.left + place.rect.width / 2 - box.left - w / 2));
		// Below the selection (the system's own menu shows above it on a tablet).
		let y = place.rect.bottom - box.top + 10;
		if (y + bar.offsetHeight > box.height - 8) y = Math.max(8, place.rect.top - box.top - bar.offsetHeight - 10);
		bar.style.left = `${x}px`;
		bar.style.top = `${y}px`;
	}

	// ---------- pressing on the book: hold to drag, tap for the menu, areas, the lasso ----------

	private attachPointer(s: Surface): void {
		const move = (e: PointerEvent) => this.onMove(e);
		const up = (e: PointerEvent) => this.onUp(e);
		const cancel = () => this.endPress();
		window.addEventListener("pointermove", move, { passive: false });
		window.addEventListener("pointerup", up);
		window.addEventListener("pointercancel", cancel);
		this.cleanups.push(() => {
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", up);
			window.removeEventListener("pointercancel", cancel);
		});
		this.attachBook(s, this.cleanups);
	}

	/** The presses and the fingers on the book, or on a window on one of its pages. */
	private attachBook(s: Surface, cleanups: (() => void)[]): void {
		const el = s.el;
		el.addEventListener("pointerdown", (e) => {
			if (this.press && this.pressed !== s) {
				// The palm on a window (or beside it) does not end what the pen is drawing elsewhere.
				if (this.press.type === "pen" && e.pointerType === "touch") return;
				this.endPress();
			}
			this.pressed = s;
			this.onDown(e);
			this.armHold(e);
		});
		// Ctrl/Cmd + wheel or a trackpad pinch: zoom a PDF.
		const wheel = (e: WheelEvent) => {
			if (!(e.ctrlKey || e.metaKey) || !(s instanceof PdfSurface)) return;
			e.preventDefault();
			const factor = Math.exp(-e.deltaY / 300);
			if (s === this.surface) this.zoomPdf(factor);
			else this.windows?.magnify(s, factor);
		};
		el.addEventListener("wheel", wheel, { passive: false });
		// Navigation speed: the wheel only (the fingers are sped up below, the pages scroll natively).
		const detachSpeed = navSpeedHost.attach?.(el, { pointers: false });
		if (detachSpeed) cleanups.push(detachSpeed);
		this.attachPinch(s, cleanups);
	}

	/**
	 * Fingers on the book. With a tool on (area, lasso, highlighter) the pen draws; one finger
	 * scrolls (setting "fingers": scroll) or draws too ("draw"). Two fingers scroll (and pinch a
	 * PDF) whatever the tool. The page itself never scrolls by the browser with a tool on (the
	 * Pencil would move it), so a finger's scroll is done here.
	 */
	private attachPinch(on: Surface, cleanups: (() => void)[]): void {
		const el = on.el;
		let pinch: { d: number; zoom: number; x: number; y: number } | null = null;
		let factor = 1;
		const dist = (t: TouchList) => Math.hypot(t[0]!.clientX - t[1]!.clientX, t[0]!.clientY - t[1]!.clientY);
		const mid = (t: TouchList) => ({ x: (t[0]!.clientX + t[1]!.clientX) / 2, y: (t[0]!.clientY + t[1]!.clientY) / 2 });
		const pdf = () => on instanceof PdfSurface;
		let finger: { x: number; y: number; t: number; vx: number; vy: number } | null = null;
		let glide = 0;
		const stopGlide = () => {
			if (glide) window.cancelAnimationFrame(glide);
			glide = 0;
		};
		// A finger's scroll goes on a moment after it lifts, slowing down (as the system's own).
		const startGlide = (vx: number, vy: number) => {
			stopGlide();
			let last = performance.now();
			const step = (now: number) => {
				const dt = Math.min(50, now - last);
				last = now;
				el.scrollTop -= vy * dt;
				el.scrollLeft -= vx * dt;
				const k = Math.pow(0.995, dt);
				vx *= k;
				vy *= k;
				glide = Math.hypot(vx, vy) > 0.02 ? window.requestAnimationFrame(step) : 0;
			};
			glide = window.requestAnimationFrame(step);
		};
		const isFinger = (t: Touch) => (t as Touch & { touchType?: string }).touchType !== "stylus";
		el.addEventListener("touchstart", (e) => {
			const t = e.touches[0];
			stopGlide();
			finger = e.touches.length === 1 && t && isFinger(t) && (this.ctx.settings.fingers === "scroll" || this.mode === "arrow") ? { x: t.clientX, y: t.clientY, t: performance.now(), vx: 0, vy: 0 } : null;
			if (e.touches.length === 2) {
				const m = mid(e.touches);
				pinch = { d: Math.max(1, dist(e.touches)), zoom: on instanceof PdfSurface ? on.zoom : 1, x: m.x, y: m.y };
				factor = 1;
				// A second finger ends what the first one started (no line, no highlight).
				if (this.press?.mark) document.getSelection()?.removeAllRanges();
				this.endPress();
			}
		}, { passive: true });
		el.addEventListener("touchmove", (e) => {
			if (pinch && e.touches.length === 2) {
				e.preventDefault();
				const m = mid(e.touches);
				// The pages follow the fingers (scroll by hand: with a tool on, the browser does not).
				el.scrollTop -= (m.y - pinch.y) * navSpeed.k;
				el.scrollLeft -= (m.x - pinch.x) * navSpeed.k;
				pinch.x = m.x;
				pinch.y = m.y;
				if (!pdf()) return;
				factor = fasterFactor(dist(e.touches) / pinch.d, navSpeed.z);
				const pages = el.querySelector<HTMLElement>(".opc-pdf-pages");
				if (pages) {
					pages.style.transformOrigin = `${on === this.surface ? "50%" : `${el.scrollLeft + el.clientWidth / 2}px`} ${el.scrollTop + el.clientHeight / 2}px`;
					pages.style.transform = `scale(${factor})`;
				}
				return;
			}
			if (this.mode === "read" || e.touches.length !== 1) return;
			// With a tool on the browser does not scroll: a finger scrolls by hand, the pen draws.
			e.preventDefault();
			const t = e.touches[0]!;
			if (finger && isFinger(t)) {
				const dx = t.clientX - finger.x;
				const dy = t.clientY - finger.y;
				el.scrollTop -= dy * navSpeed.k;
				el.scrollLeft -= dx * navSpeed.k;
				const now = performance.now();
				const dt = Math.max(1, now - finger.t);
				// Speed in px per ms, smoothed over the last moves.
				finger = { x: t.clientX, y: t.clientY, t: now, vx: 0.7 * (dx / dt) + 0.3 * finger.vx, vy: 0.7 * (dy / dt) + 0.3 * finger.vy };
			}
		}, { passive: false });
		const end = (e: TouchEvent) => {
			const f = finger;
			if (f && e.touches.length === 0) {
				finger = null;
				if (this.mode !== "read" && performance.now() - f.t < 80 && Math.hypot(f.vx, f.vy) > 0.15) startGlide(f.vx, f.vy);
			}
			if (!pinch || e.touches.length >= 2) return;
			const pages = el.querySelector<HTMLElement>(".opc-pdf-pages");
			if (pages) pages.style.transform = "";
			const s = on;
			if (s instanceof PdfSurface && s !== this.surface) {
				if (Math.abs(factor - 1) > 0.02) this.windows?.magnify(s, factor);
			} else if (s instanceof PdfSurface && s.flowing) {
				if (Math.abs(factor - 1) > 0.02) this.zoomFlow(this.ctx.settings.flow.size, factor);
			} else if (s instanceof PdfSurface && Math.abs(factor - 1) > 0.02) {
				s.setZoom(pinch.zoom * factor);
				void this.ctx.updateSettings({ pdfZoom: s.zoom });
			}
			pinch = null;
		};
		el.addEventListener("touchend", end);
		el.addEventListener("touchcancel", end);
		cleanups.push(stopGlide);
	}

	/** A press held still with a tool on: the menu of the highlight (or arrow) under it. */
	private hold: { id: number; x: number; y: number; timer: number } | null = null;

	/**
	 * 30 Dec: an arrow is not always easy to catch, so with any tool on a highlight, linked or not,
	 * opens its menu when held (pen, finger, mouse). With the arrows on, one close by is enough.
	 * While reading, a hold picks the highlight up to drag it: let go without moving it, the menu opens too.
	 */
	private armHold(e: PointerEvent): void {
		this.dropHold();
		const s = this.act;
		if (!s || !e.isPrimary || (e.pointerType === "mouse" && e.button !== 0) || this.mode === "read" || this.press?.dragged) return;
		if (this.mode === "arrow" && this.arrowErase && e.pointerType !== "touch") return;
		const { clientX: x, clientY: y } = e;
		const near = () => {
			for (const r of [7, 14]) for (let i = 0; i < 8; i++) {
				const key = s.highlightAt(x + r * Math.cos((i * Math.PI) / 4), y + r * Math.sin((i * Math.PI) / 4));
				if (key) return key;
			}
			return null;
		};
		const arrows = this.mode === "arrow";
		const on = s.highlightAt(x, y);
		const arrow = on || !arrows ? null : (s.squareAt(x, y) ?? s.arrowAt(x, y));
		const key = on ?? arrow ?? (arrows ? near() : null);
		// A finger's hold on a square shows its words, as before.
		if (!key || (e.pointerType === "touch" && this.press?.squareTap !== undefined)) return;
		if (this.mode === "lasso" && this.picked.has(key)) return;
		const hold = {
			id: e.pointerId,
			x,
			y,
			timer: window.setTimeout(() => {
				if (this.hold !== hold) return;
				this.endPress();
				document.getSelection()?.removeAllRanges();
				if (key === arrow) this.arrowMenu(key, x, y);
				else this.highlightMenu(key, x, y, true);
			}, Math.max(HOLD_MENU_MS, this.ctx.settings.holdMs + 150)),
		};
		this.hold = hold;
	}

	private dropHold(): void {
		if (this.hold) window.clearTimeout(this.hold.timer);
		this.hold = null;
	}

	private onDown(e: PointerEvent): void {
		const s = this.act;
		if (!s || !e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
		if (this.mode === "arrow") return this.arrowDown(s, e);
		// A finger with a tool on scrolls (attachPinch); only the pen and the mouse draw.
		if (this.mode !== "read" && e.pointerType === "touch" && this.ctx.settings.fingers === "scroll") {
			// (A tap opens a window there.)
			if ((this.mode === "window" || this.mode === "note" || this.mode === "scan") && !this.press) this.press = { id: e.pointerId, type: e.pointerType, x: e.clientX, y: e.clientY, key: null, moved: false, timer: 0, dragged: false, windowTap: true };
			return;
		}
		this.endPress();
		const key = s.highlightAt(e.clientX, e.clientY);
		const base = { id: e.pointerId, type: e.pointerType, x: e.clientX, y: e.clientY, key, moved: false, timer: 0, dragged: false };
		if (this.mode === "area" && s instanceof EpubSurface) {
			// A picture of the book: a tap on it keeps it.
			e.preventDefault();
			this.press = { ...base, key: null };
			return;
		}
		// With the pen, a stroke that starts on a highlight still marks (23 Dec: underlining over an
		// underline did nothing, the press took the old one instead); a tap there opens its menu.
		if ((this.mode === "mark" || this.mode === "under") && (!key || e.pointerType === "pen")) {
			e.preventDefault();
			document.getSelection()?.removeAllRanges();
			if (s instanceof PdfSurface) s.marking = true;
			const start = this.caretIn(e.clientX, e.clientY);
			logTrace("reader: highlighter down", e.pointerType, `${Math.round(e.clientX)},${Math.round(e.clientY)}`, s instanceof PdfSurface ? s.describe(start) : start ? "text" : "none");
			this.press = { ...base, key: null, mark: { start, on: key } };
			return;
		}
		if (this.mode === "note") {
			e.preventDefault();
			this.press = { ...base, key: null, windowTap: true };
			return;
		}
		if (this.mode === "area" || this.mode === "window" || this.mode === "scan") {
			e.preventDefault();
			const area = this.contentEl.createDiv({ cls: "opc-reader-area" });
			this.press = { ...base, key: null, area, windowTap: this.mode === "window" || this.mode === "scan" };
			this.placeArea(e.clientX, e.clientY);
			return;
		}
		if (this.mode === "lasso" && !(key && this.picked.has(key))) {
			e.preventDefault();
			const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
			svg.addClass("opc-reader-lasso");
			const line = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
			svg.appendChild(line);
			this.contentEl.appendChild(svg);
			this.press = { ...base, lasso: { points: [{ x: e.clientX, y: e.clientY }], svg, line } };
			return;
		}
		if (!key) return;
		this.press = base;
		this.contentEl.addClass("is-holding");
		if (e.pointerType === "mouse") {
			// A mouse drags at once (it would select text otherwise).
			e.preventDefault();
			return;
		}
		const press = this.press;
		press.timer = window.setTimeout(() => {
			if (this.press === press && !press.moved) this.startDrag(press, press.x, press.y);
		}, this.ctx.settings.holdMs);
	}

	private onMove(e: PointerEvent): void {
		if (this.hold?.id === e.pointerId && Math.hypot(e.clientX - this.hold.x, e.clientY - this.hold.y) > SLOP) this.dropHold();
		const p = this.press;
		if (!p || p.id !== e.pointerId || p.dragged) return;
		const far = Math.hypot(e.clientX - p.x, e.clientY - p.y) > SLOP;
		if (p.arrow || p.erase || p.arrowTap) {
			e.preventDefault();
			p.moved ||= far;
			return this.arrowMove(p, e.clientX, e.clientY);
		}
		if (p.area) {
			e.preventDefault();
			p.moved ||= far;
			return this.placeArea(e.clientX, e.clientY);
		}
		if (p.mark) {
			e.preventDefault();
			p.moved ||= far;
			// Once a frame: the pen reports far more moves than the screen shows (each one measured the page's words).
			this.markAt = { x: e.clientX, y: e.clientY };
			if (!this.markFrame)
				this.markFrame = window.requestAnimationFrame(() => {
					this.markFrame = 0;
					const at = this.markAt;
					if (at && this.press === p) this.markTo(p, at.x, at.y);
				});
			return;
		}
		if (p.lasso) {
			e.preventDefault();
			p.moved ||= far;
			p.lasso.points.push({ x: e.clientX, y: e.clientY });
			const box = this.contentEl.getBoundingClientRect();
			p.lasso.line.setAttribute("points", p.lasso.points.map((q) => `${q.x - box.left},${q.y - box.top}`).join(" "));
			return;
		}
		if (!far) return;
		p.moved = true;
		window.clearTimeout(p.timer);
		if (p.type === "mouse" && p.key) return this.startDrag(p, e.clientX, e.clientY);
		// A finger that moves before the hold scrolls the book.
		this.endPress();
	}

	private onUp(e: PointerEvent): void {
		if (this.hold?.id === e.pointerId) this.dropHold();
		const p = this.press;
		if (!p || p.id !== e.pointerId) return;
		if (p.dragged) return void (this.press = null);
		if (p.arrow || p.erase || p.arrowTap) return this.arrowUp(p, e.clientX, e.clientY);
		if (p.squareTap !== undefined || (p.type === "touch" && this.mode === "arrow")) {
			const square = p.squareTap;
			const moved = p.moved;
			this.endPress();
			if (p.fingerArrow && !moved) return this.arrowMenu(p.fingerArrow, e.clientX, e.clientY);
			if (square && !moved) this.squareTip(square, e.clientX, e.clientY);
			return;
		}
		if (p.mark) {
			if (p.mark.on && !p.moved) {
				const on = p.mark.on;
				this.endPress();
				if (this.act instanceof PdfSurface) this.act.marking = false;
				this.drawLive(null);
				return this.highlightMenu(on, e.clientX, e.clientY);
			}
			this.markTo(p, e.clientX, e.clientY);
			this.endPress();
			const s = this.act;
			const place = s instanceof PdfSurface ? (p.mark.range ? s.placeOfRange(p.mark.range) : null) : s?.selection();
			if (s instanceof PdfSurface) {
				s.marking = false;
				const at = this.caretIn(e.clientX, e.clientY);
				const txt = place?.text ?? "";
				logTrace("reader: highlighter up", `start ${s.describe(p.mark.start)}`, `end ${s.describe(at)}`, place ? `${place.anchor} ${txt.length} chars "${txt.slice(0, 30)}…${txt.slice(-30)}"` : "nothing selected");
			}
			document.getSelection()?.removeAllRanges();
			const under = this.mode === "under";
			if (place && this.mergeInto(place, under)) return;
			if (place && under) this.create(place.anchor, place.text, this.colorFor(place.anchor, true, UNDER_COLORS), undefined, "underline", this.ctx.settings.underWidth);
			else if (place) this.create(place.anchor, place.text, this.colorFor(place.anchor));
			return;
		}
		if (this.mode === "area" && this.act instanceof EpubSurface && !p.area && !p.lasso) {
			const moved = p.moved;
			this.endPress();
			if (!moved) void this.keepPicture(this.act, e.clientX, e.clientY);
			return;
		}
		if (p.windowTap) {
			const r = p.area?.getBoundingClientRect();
			this.endPress();
			const { clientX: x, clientY: y } = e;
			if (this.mode === "note") {
				const spot = this.act === this.surface && this.surface instanceof PdfSurface ? this.surface.noteSpot(x, y) : null;
				if (spot) this.setMode("read");
				return this.notes?.add(spot);
			}
			if (this.mode === "scan") {
				const s = this.act;
				if (!(s instanceof PdfSurface) || s !== this.surface) return;
				this.setMode("read");
				// A part drawn round; a tap reads the figure there, or else the page.
				const place = r && r.width > 8 && r.height > 8 ? s.areaAnchor(r) : s.figureAt(x, y);
				const n = s.pageAt(x, y);
				if (place) void this.reading?.part(place);
				else if (n) void this.reading?.page(n);
				return;
			}
			if (r && r.width > 20 && r.height > 20) this.openWindow(r);
			else this.openWindow({ left: x - 170, right: x + 170, top: y - 90, bottom: y + 90 });
			return;
		}
		if (p.area) {
			const r = p.area.getBoundingClientRect();
			this.endPress();
			const s = this.act;
			if (s instanceof PdfSurface && r.width > 6 && r.height > 6) {
				const anchor = s.areaAnchor({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
				if (anchor) this.create(anchor, "", this.colorFor(anchor));
			}
			return;
		}
		if (p.lasso) {
			const poly = p.lasso.points;
			const tap = !p.moved;
			this.endPress();
			if (tap) {
				const key = this.act?.highlightAt(e.clientX, e.clientY);
				if (key) this.togglePick(key);
				return;
			}
			for (const en of this.entries(this.bookOf(this.act))) {
				const hit = (this.act?.rectsOf(en.key) ?? []).some((r) => inPolygon({ x: r.left + r.width / 2, y: r.top + r.height / 2 }, poly));
				if (hit) this.picked.add(en.key);
			}
			this.redrawHighlights();
			return;
		}
		const key = p.key;
		const moved = p.moved;
		this.endPress();
		if (key && !moved) {
			if (this.mode === "lasso") this.togglePick(key);
			else this.highlightMenu(key, e.clientX, e.clientY);
		}
	}

	/**
	 * A text position of the book under a point (null outside its text). On a PDF a point between
	 * the words (or beside them) is taken to the nearest word of the page: the browser would answer
	 * with the page's own box, and the highlight would run to the end of the page.
	 */
	private caretIn(x: number, y: number): Caret | null {
		const s = this.act;
		// On a PDF always by the page's words and lines (15 Dec: the browser's own answer under a pen
		// often fell in another, stretched span, and the highlight took everything after or before).
		if (s instanceof PdfSurface) return s.caretNear(x, y);
		const c = caretAt(x, y);
		return c && s?.el.contains(c.node) ? c : null;
	}

	/** The highlighter: the words from where the press started to (x, y) are selected. */
	private markTo(p: Press, x: number, y: number): void {
		const m = p.mark;
		if (!m) return;
		// In a window, no further than what it shows.
		if (this.act !== this.surface && this.act) {
			const r = this.act.el.getBoundingClientRect();
			x = Math.max(r.left + 1, Math.min(r.right - 1, x));
			y = Math.max(r.top + 1, Math.min(r.bottom - 1, y));
		}
		const at = this.caretIn(x, y);
		if (!m.start) m.start = at;
		if (!m.start || !at) return;
		const range = document.createRange();
		try {
			range.setStart(m.start.node, m.start.offset);
			if (range.comparePoint(at.node, at.offset) < 0) {
				range.setStart(at.node, at.offset);
				range.setEnd(m.start.node, m.start.offset);
			} else range.setEnd(at.node, at.offset);
		} catch {
			return;
		}
		// On a PDF the highlighter keeps its own range (the system's selection is off there, so the
		// iPad's own text selection under the pen can't take over); in a book, the selection shows it.
		if (this.act instanceof PdfSurface) m.range = range;
		else {
			const sel = document.getSelection();
			sel?.removeAllRanges();
			sel?.addRange(range);
		}
		this.drawLive(range);
	}

	/** The words the highlighter covers so far, in its color, while the pen moves. */
	private drawLive(range: Range | null): void {
		if (!range) {
			this.live?.remove();
			this.live = null;
			return;
		}
		const box = this.contentEl.getBoundingClientRect();
		const live = this.live ?? this.contentEl.createDiv({ cls: "opc-reader-live" });
		this.live = live;
		live.empty();
		// The underliner too shows the words as highlighted while the pen moves (23 Dec: easier to
		// see what it takes); the line comes when the pen lifts.
		const tone = this.mode === "under" ? UNDER_COLORS[0] : this.ctx.settings.autoColor ? AUTO_COLORS[0] : this.ctx.settings.lastColor;
		live.style.setProperty("--opc-hl", highlightFill(tone, 0.42));
		const view = this.act?.el.getBoundingClientRect();
		for (const r of textRects(range)) {
			const win = this.act !== this.surface;
			if (r.width < 1 || r.height < 1 || (!win && r.width > (view?.width ?? Infinity) * 0.98)) continue;
			if (view && (r.bottom < view.top || r.top > view.bottom || (win && (r.right < view.left || r.left > view.right)))) continue;
			const d = live.createDiv({ cls: "opc-reader-live-box" });
			// (A window shows a part of the line only.)
			const [left, right] = win && view ? [Math.max(r.left, view.left), Math.min(r.right, view.right)] : [r.left, r.right];
			const [top, bottom] = win && view ? [Math.max(r.top, view.top), Math.min(r.bottom, view.bottom)] : [r.top, r.bottom];
			Object.assign(d.style, { left: `${left - box.left}px`, top: `${top - box.top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
		}
	}

	/** An EPUB picture: a copy goes into the vault (next to the book), and it becomes a highlight. */
	private async keepPicture(s: EpubSurface, x: number, y: number): Promise<void> {
		const pic = s.imageAt(x, y);
		const book = this.file;
		if (!pic || !book) return void new Notice(this.t("reader.noPicture"));
		try {
			const name = (pic.path.split("/").pop() ?? "picture").replace(/[\\/:*?"<>|#^[\]]/g, "-");
			const folder = normalizePath(`${book.parent?.path ?? ""}/${book.basename} - pictures`);
			if (!this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
			const path = normalizePath(`${folder}/${name}`);
			if (!this.app.vault.getAbstractFileByPath(path)) {
				const bytes = await s.fileBytes(pic.path);
				if (!bytes) return void new Notice(this.t("reader.noPicture"));
				await this.app.vault.createBinary(path, bytes.slice().buffer as ArrayBuffer);
			}
			this.create(pic.anchor, "", this.colorFor(pic.anchor), path);
		} catch (e) {
			new Notice(this.t("reader.pictureFailed", { error: e instanceof Error ? e.message : String(e) }));
		}
	}

	private endPress(): void {
		this.dropHold();
		const p = this.press;
		if (!p) return;
		window.clearTimeout(p.timer);
		p.area?.remove();
		p.lasso?.svg.remove();
		if (p.arrow) {
			this.lightArrowEnds([]);
			p.arrow.svg.remove();
			if (p.arrow.frame) window.cancelAnimationFrame(p.arrow.frame);
		}
		if (p.erase) {
			p.erase.svg.remove();
			for (const g of Array.from(this.act?.el.querySelectorAll(".opc-reader-arrow.is-erasing") ?? [])) g.removeClass("is-erasing");
		}
		if (p.mark) {
			this.drawLive(null);
			if (this.act instanceof PdfSurface) this.act.marking = false;
		}
		this.press = null;
		this.contentEl.removeClass("is-holding");
	}

	// ---------- the arrows' pen ----------

	/**
	 * Arrows are drawn with the pen (the mouse on a computer); a finger always scrolls. From a
	 * highlight to another: an arrow. On an arrow: its menu. With the eraser: every arrow touched goes.
	 */
	private arrowDown(s: Surface, e: PointerEvent): void {
		if (e.pointerType === "touch") {
			// A finger only scrolls, but a tap or a hold on a square shows its words (23 Dec).
			const square = s.squareAt(e.clientX, e.clientY);
			if (!square) {
				const on = s.highlightAt(e.clientX, e.clientY) ? null : s.arrowAt(e.clientX, e.clientY);
				if (!on) return;
				this.endPress();
				this.press = { id: e.pointerId, type: e.pointerType, x: e.clientX, y: e.clientY, key: null, moved: false, timer: 0, dragged: false, fingerArrow: on };
				return;
			}
			this.endPress();
			const press: Press = { id: e.pointerId, type: e.pointerType, x: e.clientX, y: e.clientY, key: null, moved: false, timer: 0, dragged: false, squareTap: square };
			press.timer = window.setTimeout(() => {
				if (this.press !== press || press.moved) return;
				this.squareTip(square, press.x, press.y);
				press.squareTap = undefined;
			}, this.ctx.settings.holdMs);
			this.press = press;
			return;
		}
		this.endPress();
		e.preventDefault();
		const base = { id: e.pointerId, type: e.pointerType, x: e.clientX, y: e.clientY, key: null, moved: false, timer: 0, dragged: false };
		const svgEl = (cls: string) => {
			const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
			svg.setAttribute("class", cls);
			this.contentEl.appendChild(svg);
			return svg;
		};
		if (this.arrowErase) {
			const svg = svgEl("opc-reader-arrow-live");
			const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
			dot.setAttribute("class", "opc-reader-arrow-erase");
			dot.setAttribute("r", "12");
			svg.appendChild(dot);
			this.press = { ...base, erase: { gone: new Set(), svg, dot } };
			return this.arrowMove(this.press, e.clientX, e.clientY);
		}
		const key = s.highlightAt(e.clientX, e.clientY);
		if (key) {
			const rects = s.rectsOf(key);
			const r = rects.length ? rects.reduce((a, b) => ({ left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) }), { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }) : { left: e.clientX, top: e.clientY, right: e.clientX, bottom: e.clientY };
			this.press = { ...base, key };
			const [cx, cy] = [(r.left + r.right) / 2, (r.top + r.bottom) / 2];
			// From its middle; in a window that may be out of sight: from the pen then.
			const seen = this.surfaceAt(cx, cy) === s;
			this.startLiveArrow(this.press, key, seen ? cx : e.clientX, seen ? cy : e.clientY);
			return this.arrowMove(this.press, e.clientX, e.clientY);
		}
		// A square: arrows go on from it (a tap shows the mother's words).
		const square = s.squareAt(e.clientX, e.clientY);
		if (square) {
			this.press = { ...base };
			this.startLiveArrow(this.press, square, e.clientX, e.clientY);
			return this.arrowMove(this.press, e.clientX, e.clientY);
		}
		// An arrow: a tap opens its menu; a stroke from it goes on from its mother (22 Dec).
		const arrow = s.arrowAt(e.clientX, e.clientY);
		if (arrow) this.press = { ...base, arrowTap: arrow };
	}

	/** An arrow starts being drawn from `from` (a highlight or a square), its start at (x, y) on screen. */
	private startLiveArrow(p: Press, from: string, x: number, y: number): void {
		const s = this.act;
		if (!s) return;
		const sr = s.el.getBoundingClientRect();
		const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
		svg.setAttribute("class", "opc-reader-arrow-live");
		this.contentEl.appendChild(svg);
		const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
		const head = document.createElementNS("http://www.w3.org/2000/svg", "path");
		head.setAttribute("class", "is-head");
		svg.append(line, head);
		p.arrow = { from, sx: x - sr.left + s.el.scrollLeft, sy: y - sr.top + s.el.scrollTop, at: { x, y }, svg, line, head, scroll: 0, frame: 0 };
	}

	private arrowMove(p: Press, x: number, y: number): void {
		const s = this.act;
		if (!s) return;
		const box = this.contentEl.getBoundingClientRect();
		if (p.erase) {
			p.erase.dot.setAttribute("cx", String(x - box.left));
			p.erase.dot.setAttribute("cy", String(y - box.top));
			const hit = s.squareAt(x, y) ?? s.arrowAt(x, y);
			if (hit && !p.erase.gone.has(hit)) {
				p.erase.gone.add(hit);
				s.el.querySelector(`.opc-reader-arrow[data-key="${CSS.escape(hit)}"], .opc-reader-square[data-key="${CSS.escape(hit)}"]`)?.addClass("is-erasing");
			}
			return;
		}
		// A stroke that starts on an arrow goes on from the arrow's mother (or the square before it).
		if (p.arrowTap && p.moved && !p.arrow) {
			const from = this.store?.parentOf(p.arrowTap);
			if (!from) return;
			p.arrowTap = undefined;
			this.startLiveArrow(p, from, p.x, p.y);
		}
		const a = p.arrow;
		if (!a) return;
		a.at = { x, y };
		this.drawLiveArrow(p);
		// Near the top or the bottom of the book, it scrolls: an arrow can reach another page.
		// (Not over a window: it is where the pen goes, and the book behind it stays.)
		const under = this.surface;
		if (!under) return;
		const sr = under.el.getBoundingClientRect();
		const edge = this.surfaceAt(x, y) === under && x >= sr.left && x <= sr.right ? 56 : -Infinity;
		a.scroll = y < sr.top + edge ? -Math.min(24, (sr.top + edge - y) / 2) : y > sr.bottom - edge ? Math.min(24, (y - (sr.bottom - edge)) / 2) : 0;
		if (a.scroll && !a.frame) {
			const step = () => {
				a.frame = 0;
				if (this.press !== p || !a.scroll) return;
				under.el.scrollTop += a.scroll;
				this.drawLiveArrow(p);
				a.frame = window.requestAnimationFrame(step);
			};
			a.frame = window.requestAnimationFrame(step);
		}
	}

	/** The highlights lit while an arrow is drawn (or a drawer entry is held over one): where it starts and where it lands. */
	private lit: string[] = [];
	private lightArrowEnds(keys: readonly (string | null)[]): void {
		const want = keys.filter((k): k is string => !!k);
		const els = this.surfaces().map((s) => s.el);
		// Pages drawn meanwhile (scrolling) draw their highlights again: set every time, it is two lookups.
		if (!want.length && !this.lit.length) return;
		for (const el of els) for (const d of Array.from(el.querySelectorAll(".opc-reader-hl.is-arrow-end"))) d.removeClass("is-arrow-end");
		for (const el of els) for (const k of want) for (const d of Array.from(el.querySelectorAll(`.opc-reader-hl[data-key="${CSS.escape(k)}"]`))) d.addClass("is-arrow-end");
		this.lit = want;
	}

	/** The arrow being drawn: from its highlight (which scrolls with the book) to the pen. */
	private drawLiveArrow(p: Press): void {
		const a = p.arrow;
		const s = this.act;
		if (!a || !s) return;
		const box = this.contentEl.getBoundingClientRect();
		const sr = s.el.getBoundingClientRect();
		const from = { x: sr.left + a.sx - s.el.scrollLeft - box.left, y: sr.top + a.sy - s.el.scrollTop - box.top };
		const to = { x: a.at.x - box.left, y: a.at.y - box.top };
		const target = this.highlightUnder(a.at.x, a.at.y);
		const landing = target && target !== a.from ? target : null;
		a.svg.toggleClass("is-on", !!landing || linkArrowsHost.overCard(a.at.x, a.at.y));
		this.lightArrowEnds([a.from, landing]);
		a.line.setAttribute("d", `M${from.x.toFixed(1)},${from.y.toFixed(1)} L${to.x.toFixed(1)},${to.y.toFixed(1)}`);
		const ang = Math.atan2(to.y - from.y, to.x - from.x);
		const pt = (da: number) => `${(to.x - 11 * Math.cos(ang + da)).toFixed(1)},${(to.y - 11 * Math.sin(ang + da)).toFixed(1)}`;
		a.head.setAttribute("d", `M${to.x.toFixed(1)},${to.y.toFixed(1)} L${pt(0.45)} L${pt(-0.45)} Z`);
	}

	/** A highlight as the end of an arrow to a card: its link, with its children under it. */
	private placeOf(key: string, s: Surface): PlaceSpot {
		return {
			key,
			name: this.entry(key) ? this.textOf(this.entry(key)!) : "",
			boxes: s.rectsOf(key).map(screenBox),
			item: () => {
				const e = this.entry(key);
				if (!e) return null;
				const { texts, tree } = this.blocksOf([e]);
				const text = texts[0] ?? "";
				if (!tree) return text ? { text, children: [] } : null;
				const conv = (i: OutlineItem): DropItem => ({ text: i.text, children: i.children.map(conv) });
				const top = parseOutline(text)[0];
				return top ? conv(top) : null;
			},
		};
	}

	/** For arrows drawn from a card, here or in a panel: the highlight under a point. */
	private readonly placeAt = (hit: Element, x: number, y: number): PlaceSpot | null => {
		if (!this.loaded || !this.contentEl.contains(hit)) return null;
		const s = this.surfaceAt(x, y);
		const key = s?.el.contains(hit) ? s.highlightAt(x, y) : null;
		return s && key ? this.placeOf(key, s) : null;
	};

	private arrowUp(p: Press, x: number, y: number): void {
		// Let go in the book or in a window: an arrow goes from one to the other.
		const s = this.surfaceAt(x, y);
		const moved = p.moved;
		if (p.erase) {
			const gone = [...p.erase.gone];
			this.endPress();
			if (gone.length) this.eraseArrows(gone);
			return;
		}
		if (p.arrowTap) {
			const key = p.arrowTap;
			this.endPress();
			if (!moved) this.arrowMenu(key, x, y);
			return;
		}
		const a = p.arrow;
		const own = this.act;
		this.endPress();
		// On a card of a panel (or of a view beside the reader): the highlight goes under that card.
		if (a && moved && own && linkArrowsHost.land(this.placeOf(a.from, own), x, y)) return;
		if (!a || !s) return;
		const target = s.highlightAt(x, y);
		if (target && target !== a.from) return this.linkArrow(a.from, target);
		const fromSquare = this.holder(a.from)?.store.get(a.from)?.kind === "relay";
		// A pen held on its square wobbles a little: still a tap there, not a new square.
		if (fromSquare && s.squareAt(x, y) === a.from) return this.squareTip(a.from, x, y);
		if (!moved) {
			// A tap on a square: the words of its mother, a moment; on a highlight: its menu.
			if (fromSquare) return this.squareTip(a.from, x, y);
			return this.highlightMenu(a.from, x, y);
		}
		// Let go in the empty page: a small square, to go on from (another page, other children).
		if (!target && !s.squareAt(x, y)) this.makeSquare(a.from, x, y);
	}

	/** A square where an arrow from `from` was let go: arrows from it give children to the same mother. */
	private makeSquare(from: string, x: number, y: number): void {
		const on = this.surfaceAt(x, y);
		const book = this.holder(from) ?? this.entry(from)?.book;
		const store = book?.store;
		const anchor = on?.pointAnchor(x, y);
		// (On the empty page of another book there is nothing to go on from.)
		if (!store || !anchor || this.bookOf(on) !== book) return;
		const before = store.snapshot();
		// The square hangs from a highlight of this book (a place only linked from a note becomes one).
		const mother = store.get(from) ?? this.ownOf(from);
		if (!mother) return;
		const color = store.get(store.motherOf(mother.id) ?? "")?.color ?? mother.color;
		const sq = store.add({ anchor, text: "", color, kind: "relay" });
		if (!store.setParent(sq.id, mother.id)) {
			store.restore(before);
			return;
		}
		this.pushMade({ back: [{ store, list: before }] });
		logTrace("reader: arrow square made", anchor, `${store.all().filter((h) => h.kind === "relay").length} squares in this book`);
		this.redrawHighlights();
	}

	/** Erased arrows and squares (a square's arrows go on from the one before it). Undo puts them back. */
	private eraseArrows(keys: readonly string[]): void {
		const store = this.holder(keys[0] ?? "")?.store;
		if (!store) return;
		const before = store.snapshot();
		const squares = keys.filter((k) => store.get(k)?.kind === "relay");
		const arrows = keys.filter((k) => !squares.includes(k));
		for (const id of arrows) {
			// An arrow into a square: the square goes (what came after it hangs from the one before).
			if (store.get(id)?.kind === "relay") store.remove(id);
			else if (store.parentOf(id)) store.setParent(id, null);
		}
		for (const id of squares) store.remove(id);
		this.pushMade({ back: [{ store, list: before }] });
		for (const id of arrows) if (store.get(id)) void this.nestInDrawer(store, id);
		logTrace("reader: arrows erased", `${arrows.length} arrows`, `${squares.length} squares`);
		this.redrawHighlights();
	}

	// ---------- the arrow box ----------

	private changeBox(patch: Partial<BoxLook>): void {
		void this.ctx.updateSettings({ box: { ...this.ctx.settings.box, ...patch } });
	}

	private mountBox(): void {
		this.box?.destroy();
		this.box = new ArrowBox(this.contentEl, {
			t: (key, vars) => this.t(key, vars),
			paint: arrowColor,
			look: () => this.ctx.settings.box,
			change: (patch) => this.changeBox(patch),
			items: () => {
				const all = new Map(this.allEntries().map((e) => [e.key, e]));
				// (With a window of another book open, the arrows kept there too.)
				return this.books().flatMap((book) => book.store.boxed()).flatMap((b) => {
					const e = all.get(b.id);
					return e ? [{ id: b.id, color: b.color, text: this.textOf(e) || this.t("reader.areaItem"), page: this.pageLabel(e) }] : [];
				});
			},
			show: (id, x, y) => this.boxTip(id, x, y),
			over: (id, x, y) => {
				const key = x < 0 ? null : this.highlightUnder(x, y);
				this.lightArrowEnds(key && key !== id ? [key] : []);
			},
			drop: (id, x, y) => this.dropFromBox(id, x, y),
			holdMs: () => this.ctx.settings.holdMs,
		});
		const obs = new ResizeObserver(() => {
			this.box?.refit();
			this.windows?.refit();
		});
		obs.observe(this.contentEl);
		this.cleanups.push(() => obs.disconnect());
	}

	// ---------- windows on parts of the pages ----------

	private changeWindowList(patch: Partial<ReaderSettings["windowList"]>): void {
		void this.ctx.updateSettings({ windowList: { ...this.ctx.settings.windowList, ...patch } });
	}

	toggleWindowList(): void {
		this.changeWindowList({ open: !this.ctx.settings.windowList.open });
	}

	private mountWindows(): void {
		this.windows?.destroy();
		this.windows = new PageWindows(this.contentEl, {
			app: this.app,
			tree: () => this.ctx.settings.windowTree,
			setTree: (windowTree) => void this.ctx.updateSettings({ windowTree }),
			t: (key, vars) => this.t(key, vars),
			all: () => (this.surface instanceof PdfSurface ? [...(this.store?.windows() ?? []), ...this.ctx.settings.windowsKept] : []),
			save: (list) => this.saveWindows(list),
			name: (w) => {
				const page = this.t("reader.pageN", { n: w.page });
				return w.book && w.book !== this.file?.path ? `${bookName(w.book)} · ${page}` : page;
			},
			foreign: (w) => !!w.book && w.book !== this.file?.path,
			pin: (w) => void this.pinWindow(w),
			others: (e) => void this.otherWindows(e),
			edge: () => this.ctx.settings.windowEdge,
			setEdge: (windowEdge) => void this.ctx.updateSettings({ windowEdge }),
			many: () => this.ctx.settings.windowsMany,
			setMany: (windowsMany) => void this.ctx.updateSettings({ windowsMany }),
			spot: () => this.ctx.settings.windowSpot,
			setSpot: (windowSpot) => void this.ctx.updateSettings({ windowSpot }),
			list: () => (this.surface instanceof PdfSurface ? this.ctx.settings.windowList : { ...this.ctx.settings.windowList, open: false }),
			changeList: (patch) => this.changeWindowList(patch),
			surface: (parent, w) => {
				if (w.view) return new LeafSurface(this.app, parent, () => new Notice(this.t("reader.window.noView", { name: bookName(w.view!.file) })));
				const guest = w.book && w.book !== this.file?.path ? this.guest(w.book) : null;
				if (guest === undefined) return null;
				const doc = guest?.doc ?? (this.surface instanceof PdfSurface ? this.surface.document : null);
				const file = guest?.file ?? this.file;
				if (!doc || !file) return null;
				const s = new PdfSurface(this.app, file, parent, { doc, page: w.page, scale: w.scale, jump: (anchor) => this.goPlace(file.path, anchor) });
				if (guest) this.guestOf.set(s, guest);
				s.onAway = (book, anchor) => this.goPlace(book, anchor);
				s.setDark(this.ctx.settings.pdfDark);
				return s;
			},
			ready: (s, clean) => {
				this.attachBook(s, clean);
				this.attachDropTarget(s, clean);
				clean.push(() => {
					if (this.pressed !== s) return;
					this.endPress();
					this.pressed = null;
				});
				this.paint(s);
			},
			goTo: (w) => {
				if (w.view) void openInTab(this.app, w.view).catch((e) => this.cannotOpen(w.view!, e));
				else if (w.book && w.book !== this.file?.path) this.goPlace(w.book, `page=${w.page}`);
				else if (this.surface instanceof PdfSurface) this.surface.goToPage(w.page);
			},
		});
	}

	private cannotOpen(v: SavedView, e: unknown): void {
		logError("[overpowered-canvas] panel: opening in a tab", e);
		new Notice(this.t("reader.window.noView", { name: bookName(v.file) }));
	}

	private saveWindows(list: readonly PageWindow[]): void {
		const [own, kept] = [list.filter((w) => !w.book && !w.view), list.filter((w) => w.book || w.view)];
		const same = (a: readonly PageWindow[], b: readonly PageWindow[]) => a.length === b.length && a.every((w, i) => w === b[i]);
		if (this.store && !same(own, this.store.windows())) this.store.setWindows(own);
		if (!same(kept, this.ctx.settings.windowsKept)) void this.ctx.updateSettings({ windowsKept: kept });
		this.sweepSoon();
	}

	/** Kept in every PDF from now on, or back in its own book only. */
	private async pinWindow(w: PageWindow): Promise<void> {
		const here = this.file?.path;
		if (!here) return;
		const { book, ...bare } = w;
		if (!book) this.changeWindow(w.id, { ...bare, book: here });
		else if (book === here) this.changeWindow(w.id, bare);
		else {
			const file = this.app.vault.getAbstractFileByPath(book);
			if (!(file instanceof TFileClass)) return void new Notice(this.t("reader.window.bookGone", { name: bookName(book) }));
			const store = await this.host.books.use(file);
			store.setWindows([...store.windows(), bare]);
			this.host.books.leave(store);
			this.saveWindows(this.windowList().filter((q) => q.id !== w.id));
		}
		new Notice(book ? this.t("reader.window.unpinned", { name: bookName(book) }) : this.t("reader.window.pinned"));
		this.windows?.render();
	}

	private windowList(): PageWindow[] {
		return [...(this.store?.windows() ?? []), ...this.ctx.settings.windowsKept];
	}

	private changeWindow(id: string, to: PageWindow): void {
		this.saveWindows(this.windowList().map((w) => (w.id === id ? to : w)));
	}

	/** The windows saved in other PDFs: the one chosen opens here, and is kept in every PDF. */
	private async otherWindows(e: MouseEvent): Promise<void> {
		const at = { x: e.clientX, y: e.clientY };
		const found: { book: TFile; w: PageWindow }[] = [];
		for (const side of this.app.vault.getFiles()) {
			if (!side.path.toLowerCase().endsWith(`.pdf${SIDECAR_SUFFIX}`)) continue;
			const book = this.app.vault.getAbstractFileByPath(side.path.slice(0, -SIDECAR_SUFFIX.length));
			if (!(book instanceof TFileClass) || book.path === this.file?.path) continue;
			const text = await this.app.vault.cachedRead(side);
			if (!text.includes('"windows"')) continue;
			try {
				for (const w of sanitizeWindows((JSON.parse(text) as { windows?: unknown }).windows)) found.push({ book, w });
			} catch {
				// Not readable: none from there.
			}
		}
		if (!found.length) return void new Notice(this.t("reader.window.noOthers"));
		found.sort((a, b) => a.book.basename.localeCompare(b.book.basename) || a.w.page - b.w.page);
		const menu = new Menu();
		for (const { book, w } of found)
			menu.addItem((it) => it.setTitle(`${book.basename} · ${this.t("reader.pageN", { n: w.page })}`).setIcon("app-window").onClick(() => void this.bringWindow(book, w.id)));
		menu.showAtPosition(at);
	}

	private async bringWindow(book: TFile, id: string): Promise<void> {
		const store = await this.host.books.use(book);
		const w = store.windows().find((q) => q.id === id);
		if (w) store.setWindows(store.windows().filter((q) => q.id !== id));
		this.host.books.leave(store);
		if (!w) return;
		this.saveWindows([...this.windowList(), { ...w, open: true, book: book.path }]);
		this.windows?.render();
	}

	/** The book of a window from elsewhere (undefined: not open yet, the windows are drawn again when it is). */
	private guest(path: string): Guest | undefined {
		const known = this.guests.get(path);
		if (known !== undefined) return known === "loading" || !known ? undefined : known;
		const file = this.app.vault.getAbstractFileByPath(path);
		const main = this.main;
		if (!(file instanceof TFileClass)) return void this.guests.set(path, null);
		this.guests.set(path, "loading");
		void (async () => {
			const store = await this.host.books.use(file);
			let doc: PdfDoc | null = null;
			try {
				doc = await openPdf(this.app, file);
				const refs = await this.host.refs.of(file);
				// Closed meanwhile (or another book is open here now).
				if (this.main !== main || this.guests.get(path) !== "loading") throw null;
				this.guests.set(path, { file, store, refs, doc });
				this.windows?.render();
				this.box?.render();
			} catch (e) {
				void doc?.destroy();
				this.host.books.leave(store);
				if (e === null || this.main !== main) return;
				this.guests.set(path, null);
				new Notice(this.t("reader.error", { error: `${file.basename}: ${e instanceof Error ? e.message : String(e)}` }));
			}
		})();
		return undefined;
	}

	private dropGuest(path: string): void {
		const g = this.guests.get(path);
		this.guests.delete(path);
		if (!g || g === "loading") return;
		void g.doc.destroy();
		this.host.books.leave(g.store);
	}

	/** Books none of whose windows is open any more are closed (soon: a window is often opened again). */
	private sweepSoon(): void {
		window.clearTimeout(this.sweepTimer);
		this.sweepTimer = window.setTimeout(() => {
			const open = new Set(this.ctx.settings.windowsKept.filter((w) => w.open).map((w) => w.book));
			const gone = [...this.guests].filter(([path, g]) => g !== "loading" && !open.has(path));
			for (const [path] of gone) this.dropGuest(path);
			if (gone.length) this.redrawHighlights();
		}, 3000);
	}

	/** Its page, after the name of its book when that is not the one open here. */
	private pageLabel(e: Entry): string {
		const n = anchorPage(e.anchor);
		const page = n ? this.t("reader.pageN", { n }) : "";
		return e.book === this.main ? page : [short(e.book.file.basename), page].filter(Boolean).join(" · ");
	}

	/** A window on the part of the page in a rectangle of the screen, beside it. */
	private openWindow(r: { left: number; top: number; right: number; bottom: number }): void {
		const s = this.act;
		const anchor = s instanceof PdfSurface ? s.areaAnchor(r) : null;
		const area = anchor && s instanceof PdfSurface ? s.areaOn(anchor) : null;
		if (!area || !(s instanceof PdfSurface)) return;
		const box = this.contentEl.getBoundingClientRect();
		// As large as on the page (flowing text has no size of the page: as wide as what was drawn).
		const scale = s.flowing ? Math.max(0.5, (r.right - r.left) / Math.max(20, area.w)) : s.pxPerUnit;
		const w = area.w * scale;
		const left = (r.left + r.right) / 2 < box.left + box.width / 2 ? box.width - w - 16 : 16;
		const { page, x, y } = area;
		const top = r.top - box.top;
		const other = this.guestOf.get(s)?.file.path;
		this.windows?.add({ page, x, y, scale, left, top, w, h: area.h * scale, ...(other ? { book: other } : {}) } satisfies Omit<PageWindow, "id" | "open">);
		this.setMode("read");
	}

	/** An arrow's mother goes into the box (and the box opens), or leaves it: the book is not changed. */
	private keepInBox(key: string, keep: boolean): void {
		const store = (this.holder(key) ?? this.entry(key)?.book)?.store;
		const h = store?.get(key) ?? (keep ? this.ownOf(key) : null);
		if (!store || !h) return;
		const rest = store.boxed().filter((b) => b.id !== h.id);
		store.setBoxed(keep ? [...rest, { id: h.id, color: colorApart(h.color, rest.map((b) => b.color)) }] : rest);
		this.redrawHighlights();
		if (keep && !this.ctx.settings.box.open) this.changeBox({ open: true });
	}

	private boxMenuItem(menu: Menu, key: string): void {
		if (!key) return;
		const kept = !!this.holder(key)?.store.boxed().some((b) => b.id === key);
		menu.addItem((it) => it.setTitle(this.t(kept ? "reader.box.remove" : "reader.box.keep")).setIcon("square-arrow-up-right").onClick(() => this.keepInBox(key, !kept)));
	}

	/** A highlight's own arrow, and that of its mother when it is linked already. */
	private boxItems(menu: Menu, key: string): void {
		this.boxMenuItem(menu, key);
		const e = this.entry(key);
		const store = e?.book.store;
		const mother = e?.own ? store?.motherOf(e.own.id) : undefined;
		if (mother && !store?.get(mother)?.book && !store?.boxed().some((b) => b.id === mother)) menu.addItem((it) => it.setTitle(this.t("reader.box.keepMother")).setIcon("arrow-up-left").onClick(() => this.keepInBox(mother, true)));
	}

	/** An arrow of the box let go over the book: on a highlight it becomes the child, on the page a square is made. */
	private dropFromBox(id: string, x: number, y: number): void {
		const s = this.surfaceAt(x, y);
		if (!s) return;
		const r = s.el.getBoundingClientRect();
		if (x < r.left || x > r.right || y < r.top || y > r.bottom) return;
		// Arrows and squares are drawn only while their button is on.
		if (this.mode !== "arrow") this.setMode("arrow");
		const target = s.highlightAt(x, y);
		if (target && target !== id) return this.linkArrow(id, target);
		if (s.pointAnchor(x, y)) this.makeSquare(id, x, y);
		else if (s instanceof EpubSurface) new Notice(this.t("reader.box.onHighlight"));
	}

	/** The whole text of an arrow of the box, with where to go and what to do with it. */
	private boxTip(id: string, x: number, y: number): void {
		const e = this.entry(id);
		const kept = e?.book.store.boxed().find((b) => b.id === id);
		if (!e || !kept) return;
		const page = this.pageLabel(e);
		const tip = this.tip(this.textOf(e) || this.t("reader.areaItem"), arrowColor(kept.color), x, y);
		const row = tip.createDiv({ cls: "opc-reader-tip-row" });
		if (page) row.createSpan({ text: page });
		this.button(row, "arrow-up-left", this.t("reader.arrows.goMother"), () => {
			tip.remove();
			this.goPlace(e.book.file.path, e.anchor);
		});
		this.button(row, "trash-2", this.t("reader.box.remove"), () => {
			tip.remove();
			this.keepInBox(id, false);
		});
	}

	/** The words of the mother a square stands for, beside it for a few seconds. */
	private squareTip(square: string, x: number, y: number): void {
		const store = this.holder(square)?.store;
		const mother = store?.get(store.motherOf(square) ?? "");
		if (!mother) return void this.contentEl.querySelector(".opc-reader-square-tip")?.remove();
		this.tip(mother.text || this.t("reader.areaItem"), mother.color, x, y);
	}

	/** Words in a small window: gone at a tap outside, or after the time to read them. */
	private tip(text: string, color: string, x: number, y: number): HTMLElement {
		this.contentEl.querySelector(".opc-reader-square-tip")?.remove();
		const box = this.contentEl.getBoundingClientRect();
		const tip = this.contentEl.createDiv({ cls: "opc-reader-square-tip" });
		tip.createDiv({ text });
		tip.style.setProperty("--opc-tip-color", color);
		tip.style.left = `${Math.max(8, Math.min(box.width - 300, x - box.left + 14))}px`;
		tip.style.top = `${Math.max(8, y - box.top + 14)}px`;
		// Low on the screen: above the point, so that it is whole.
		const over = y - box.top + 14 + tip.offsetHeight - box.height + 8;
		if (over > 0) tip.style.top = `${Math.max(8, y - box.top - 14 - tip.offsetHeight)}px`;
		const read = Math.min(20_000, Math.max(4000, text.length * 45));
		const close = () => {
			window.clearTimeout(fade);
			window.clearTimeout(gone);
			window.removeEventListener("pointerdown", away, true);
			tip.remove();
		};
		const away = (e: Event) => {
			// Its own buttons work; a tap anywhere else closes it.
			if (!(e.target as HTMLElement | null)?.closest?.(".opc-reader-tip-row") || !tip.contains(e.target as Node)) close();
		};
		const fade = window.setTimeout(() => tip.addClass("is-fading"), read);
		const gone = window.setTimeout(close, read + 500);
		window.addEventListener("pointerdown", away, true);
		return tip;
	}

	private placeArea(x: number, y: number): void {
		const p = this.press;
		if (!p?.area) return;
		const box = this.contentEl.getBoundingClientRect();
		Object.assign(p.area.style, { left: `${Math.min(p.x, x) - box.left}px`, top: `${Math.min(p.y, y) - box.top}px`, width: `${Math.abs(x - p.x)}px`, height: `${Math.abs(y - p.y)}px` });
	}

	private togglePick(key: string): void {
		if (this.picked.has(key)) this.picked.delete(key);
		else this.picked.add(key);
		this.redrawHighlights();
	}

	/** The highlights a drag of `key` carries: the picked ones (in reading order) when it is one of them. */
	private carried(key: string): Entry[] {
		const all = this.allEntries();
		if (this.picked.has(key) && this.picked.size > 1) return all.filter((e) => this.picked.has(e.key));
		const one = all.find((e) => e.key === key);
		return one ? [one] : [];
	}

	private startDrag(p: Press, x: number, y: number): void {
		const drag = noteBlocksHost.drag;
		if (!drag) {
			this.endPress();
			return void new Notice(this.t("reader.needsNoteBlocks"));
		}
		const carried = p.key ? this.carried(p.key) : [];
		if (!carried.length) return this.endPress();
		p.dragged = true;
		window.clearTimeout(p.timer);
		document.getSelection()?.removeAllRanges();
		this.selBar.hide();
		const out = this.blocksOf(carried);
		// Picked up and let go where it was: the menu (the drag may go on by touch events alone).
		let still = p.type !== "mouse";
		const moved = (e: PointerEvent | TouchEvent) => {
			const at = "touches" in e ? e.touches[0] : e;
			if (at && Math.hypot(at.clientX - p.x, at.clientY - p.y) > SLOP) still = false;
		};
		window.addEventListener("pointermove", moved, true);
		window.addEventListener("touchmove", moved, true);
		drag(out.texts, x, y, p.type === "mouse" ? null : p.id, (where) => {
			window.removeEventListener("pointermove", moved, true);
			window.removeEventListener("touchmove", moved, true);
			this.contentEl.removeClass("is-holding");
			if (!where && still && p.key) return this.highlightMenu(p.key, p.x, p.y, true);
			if (where && this.picked.size) {
				this.picked.clear();
				this.redrawHighlights();
			}
			if (where) this.refsChangedSoon();
		}, { drawer: true, tree: out.tree });
	}

	// ---------- the menu of a highlight ----------

	/** `held`: opened by a long press, with the arrow box first. */
	private highlightMenu(key: string, x: number, y: number, held = false): void {
		const e = this.entry(key);
		if (!e) return;
		const menu = new Menu();
		if (held) {
			this.boxItems(menu, key);
			menu.addSeparator();
		}
		for (const ref of e.refs.slice(0, 10)) {
			menu.addItem((it) =>
				it
					.setTitle(this.t("reader.openNote", { name: ref.file.basename }))
					.setIcon(ref.file.extension === "canvas" ? "layout-dashboard" : "file-text")
					.onClick(() => this.host.openReference(ref, this.leaf)),
			);
		}
		if (e.refs.length) menu.addSeparator();
		menu.addItem((it) => it.setTitle(this.t("reader.copyLink")).setIcon("link").onClick(() => void navigator.clipboard.writeText(this.linkOf(e)).then(() => new Notice(this.t("reader.copied")))));
		if (e.book.file.extension.toLowerCase() === "pdf") menu.addItem((it) => it.setTitle(this.t("reader.study.addTo")).setIcon("notebook-tabs").onClick(() => this.host.study.addPlace(e.book.file, e.anchor, { x, y })));
		if (this.surface instanceof PdfSurface && e.book === this.main) {
			if (this.surface.readWordsOf(e.anchor)) menu.addItem((it) => it.setTitle(this.t("reader.ocr.correct")).setIcon("spell-check").onClick(() => this.reading?.correct(e.anchor)));
			else if (anchorRect(e.anchor) && engineOf(this.app).available) menu.addItem((it) => it.setTitle(this.t("reader.ocr.inArea")).setIcon("scan-text").onClick(() => void this.reading?.part(e.anchor)));
		}
		if (drawerHost.available) menu.addItem((it) => it.setTitle(this.t("reader.toDrawer")).setIcon("archive").onClick(() => this.blocksOf([e]).texts.forEach((text) => drawerHost.add(text))));
		// Arrows: where its mother is, and taking the arrow away (pen or not).
		const store = e.book.store;
		const mother = e.own ? store.get(store.motherOf(e.own.id) ?? "") : undefined;
		if (mother) {
			menu.addItem((it) => it.setTitle(this.t("reader.arrows.goMother")).setIcon("arrow-up-left").onClick(() => this.goHighlight(e.book, mother)));
			menu.addItem((it) => it.setTitle(this.t("reader.arrows.removeMother")).setIcon("unlink").onClick(() => this.unlinkArrows([e.own!.id])));
		}
		if (!held) this.boxItems(menu, key);
		addSubmenu(menu, this.t("reader.color"), "palette", (m) => {
			for (const color of this.ctx.settings.colors)
				m.addItem((it) => {
					it.setTitle(color).setIcon("circle").setChecked(color === e.color).onClick(() => {
						if (e.own) store.update(e.own.id, { color });
						else store.add({ anchor: e.anchor, text: this.textOf(e), color });
						void this.ctx.updateSettings({ lastColor: color });
						this.redrawHighlights();
					});
					const dom = (it as unknown as { dom?: HTMLElement }).dom;
					dom?.addClass("opc-reader-swatch-item");
					dom?.style.setProperty("--opc-color", color);
				});
		});
		menu.addItem((it) => it.setTitle(this.t(this.picked.has(key) ? "reader.unpick" : "reader.pick")).setIcon("lasso").onClick(() => this.togglePick(key)));
		if (e.own)
			menu.addItem((it) =>
				it
					.setTitle(this.t("reader.delete"))
					.setIcon("trash-2")
					.onClick(() => this.deleteHighlights([key])),
			);
		menu.showAtPosition({ x, y });
	}

	// ---------- picked highlights ----------

	private renderPickBar(): void {
		const bar = this.pickBar;
		bar.empty();
		if (this.mode !== "lasso") return void bar.hide();
		bar.show();
		const picked = this.allEntries().filter((e) => this.picked.has(e.key));
		bar.createSpan({ cls: "opc-reader-pick-count", text: picked.length ? this.t("reader.picked", { n: picked.length }) : this.t("reader.lassoHelp") });
		if (!picked.length) return;
		if (drawerHost.available) this.button(bar, "archive", this.t("reader.toDrawer"), () => {
			for (const text of this.blocksOf(picked).texts) drawerHost.add(text);
			new Notice(this.t("reader.addedToDrawer", { n: picked.length }));
		});
		this.button(bar, "link", this.t("reader.copyLinks"), () => void navigator.clipboard.writeText(this.blocksOf(picked).texts.join("\n")).then(() => new Notice(this.t("reader.copied"))));
		if (picked.some((e) => e.own)) this.button(bar, "trash-2", this.t("reader.deletePicked"), () => this.deleteHighlights(picked.map((e) => e.key)));
		this.button(bar, "x", this.t("reader.clearPicks"), () => {
			this.picked.clear();
			this.redrawHighlights();
		});
	}

	// ---------- the highlights panel ----------

	private renderPanel(): void {
		const panel = this.panel;
		if (!panel) return;
		panel.empty();
		panel.toggle(this.ctx.settings.panel);
		if (!this.ctx.settings.panel) return;
		const head = panel.createDiv({ cls: "opc-reader-panel-head" });
		head.createSpan({ text: this.t("reader.panel") });
		if (this.entries().some((e) => this.isUnused(e))) this.button(head, "eraser", this.t("reader.removeUnused"), () => this.removeUnused());
		// All colors together, in the order they were made (default), or in the book's order.
		const taken = this.ctx.settings.panelOrder === "taken";
		this.button(head, taken ? "history" : "book-open", this.t(taken ? "reader.orderTaken" : "reader.orderBook"), () => void this.ctx.updateSettings({ panelOrder: taken ? "book" : "taken" }).then(() => this.renderPanel()));
		const list = panel.createDiv({ cls: "opc-reader-panel-list" });
		const entries = taken ? [...this.entries()].sort((a, b) => (a.own?.at ?? Infinity) - (b.own?.at ?? Infinity)) : this.entries();
		if (!entries.length) list.createDiv({ cls: "opc-reader-panel-empty", text: this.t("reader.panelEmpty") });
		for (const e of entries) {
			const row = list.createDiv({ cls: "opc-reader-panel-item", attr: { "data-key": e.key } });
			row.toggleClass("is-picked", this.picked.has(e.key));
			const dot = row.createSpan({ cls: "opc-reader-dot" });
			dot.style.setProperty("--opc-color", e.color);
			const page = anchorPage(e.anchor);
			const text = this.textOf(e) || (e.own?.image ? this.t("reader.pictureItem") : anchorRect(e.anchor) ? this.t("reader.areaItem") : "…");
			const body = row.createDiv({ cls: "opc-reader-panel-text" });
			body.createSpan({ text: text.length > 220 ? `${text.slice(0, 220)}…` : text });
			const meta = body.createDiv({ cls: "opc-reader-panel-meta" });
			if (page) meta.createSpan({ text: this.t("reader.pageN", { n: page }) });
			if (e.refs.length) {
				const l = meta.createSpan({ cls: "opc-reader-linked" });
				setIcon(l, "link");
				l.createSpan({ text: String(e.refs.length) });
			}
			this.attachRowPress(row, e.key);
		}
	}

	/** A row of the panel: a tap goes there (with the lasso: picks it), a hold drags it. */
	private attachRowPress(row: HTMLElement, key: string): void {
		let p: { id: number; x: number; y: number; type: string; timer: number; moved: boolean; dragged: boolean } | null = null;
		row.addEventListener("pointerdown", (e) => {
			if (!e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
			const press = { id: e.pointerId, x: e.clientX, y: e.clientY, type: e.pointerType, timer: 0, moved: false, dragged: false };
			p = press;
			if (e.pointerType === "mouse") return;
			press.timer = window.setTimeout(() => {
				if (p !== press || press.moved) return;
				press.dragged = true;
				this.dragFromRow(key, press.x, press.y, press.id);
			}, this.ctx.settings.holdMs);
		});
		row.addEventListener("pointermove", (e) => {
			if (!p || p.id !== e.pointerId || p.dragged) return;
			if (Math.hypot(e.clientX - p.x, e.clientY - p.y) <= SLOP) return;
			p.moved = true;
			window.clearTimeout(p.timer);
			if (p.type === "mouse") {
				p.dragged = true;
				this.dragFromRow(key, e.clientX, e.clientY, null);
			}
		});
		row.addEventListener("pointerup", (e) => {
			if (!p || p.id !== e.pointerId) return;
			window.clearTimeout(p.timer);
			const tap = !p.moved && !p.dragged;
			p = null;
			if (!tap) return;
			if (this.mode === "lasso") return this.togglePick(key);
			const en = this.entry(key);
			if (en) void this.surface?.goTo(en.anchor);
		});
		row.addEventListener("pointercancel", () => {
			if (p) window.clearTimeout(p.timer);
			p = null;
		});
	}

	private dragFromRow(key: string, x: number, y: number, pointerId: number | null): void {
		const drag = noteBlocksHost.drag;
		if (!drag) return void new Notice(this.t("reader.needsNoteBlocks"));
		const carried = this.carried(key);
		if (!carried.length) return;
		const out = this.blocksOf(carried);
		drag(out.texts, x, y, pointerId, (where) => {
			if (where && this.picked.size) {
				this.picked.clear();
				this.redrawHighlights();
			}
			if (where) this.refsChangedSoon();
		}, { drawer: true, tree: out.tree });
	}
}

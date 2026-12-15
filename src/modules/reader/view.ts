/**
 * The reader (Lyndilsaid Extension): a PDF or an EPUB in a tab of its own, with highlights in the
 * plugin's colors. A highlight is a place in the book; dragged (hold it a moment) into a canvas,
 * the grid, the columns, a note or the drawer it becomes its words with a 📖 link in front, the
 * same link PDF++ writes for a PDF. A tap on a highlight leads to the notes that link to it.
 */
import { logTrace } from "../../core/log";
import { FileView, Menu, Notice, normalizePath, setIcon, TFile as TFileClass, type TFile, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import type { ModuleContext } from "../../core/module";
import { navSpeed, navSpeedHost } from "../nav-speed/layer";
import { fasterFactor } from "../nav-speed/gain";
import type { I18nKey } from "../../i18n";
import { inPolygon } from "../../geometry/ink";
import { addSubmenu } from "../../ui/submenu";
import { NumberPromptModal } from "../../ui/number-prompt";
import { drawerHost, noteBlocksHost } from "../note-blocks/api";
import { FontPickerModal, familyCss } from "../text-align/fonts";
import { EpubSurface, type EpubLook } from "./epub-surface";
import { HighlightStore, type Highlight, type Reference, type References } from "./highlights";
import { anchorPage, anchorRect, findPlaceLinks, placeLink, splitSubpath, type Anchor } from "./links";
import { ConfirmModal } from "./library";
import { PdfSurface } from "./pdf-surface";
import { textRects } from "./text-rects";
import type { ReaderSettings } from "./settings";
import { highlightFill, type ShownHighlight, type Surface } from "./surface";

export const READER_VIEW = "opc-reader";

/** What a press on the book does: read (select, hold to drag), an area or a picture, the lasso, the highlighter. */
type Mode = "read" | "area" | "lasso" | "mark";

type Caret = { node: Node; offset: number };

/** The text position under a point. */
function caretAt(x: number, y: number): Caret | null {
	const doc = document as Document & { caretRangeFromPoint?(x: number, y: number): Range | null; caretPositionFromPoint?(x: number, y: number): { offsetNode: Node; offset: number } | null };
	const r = doc.caretRangeFromPoint?.(x, y);
	if (r) return { node: r.startContainer, offset: r.startOffset };
	const p = doc.caretPositionFromPoint?.(x, y);
	return p ? { node: p.offsetNode, offset: p.offset } : null;
}

/** A press that moves this far (px) is a scroll or a drag, not a hold or a tap. */
const SLOP = 8;
const POS_KEY = "opc-reader-pos:";

export interface ReaderHost {
	ctx: ModuleContext<ReaderSettings>;
	refs: References;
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
	mark?: { start: { node: Node; offset: number } | null; range?: Range };
	lasso?: { points: { x: number; y: number }[]; svg: SVGSVGElement; line: SVGPolylineElement };
}

export class ReaderView extends FileView {
	surface: Surface | null = null;
	private store: HighlightStore | null = null;
	private refs = new Map<Anchor, Reference[]>();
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
	private lookEl: HTMLElement | null = null;
	/** The highlighter's words shown while dragging (the system may not paint our selection). */
	private live: HTMLElement | null = null;
	/** The page bar: a slider over the pages (PDF, EPUB in pages mode). */
	private scrub!: HTMLElement;
	private scrubbing = false;
	/** Highlights made here, newest last, for Undo: the id, and the color it had if it existed. */
	private made: { id: string; color?: string }[] = [];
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
		this.registerDomEvent(activeWindow, "keydown", this.fullKey);
	}

	override onunload(): void {
		this.setFull(false);
		super.onunload();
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
		const main = this.contentEl.createDiv({ cls: "opc-reader-main" });
		this.stage = main.createDiv({ cls: "opc-reader-stage" });
		this.panel = main.createDiv({ cls: "opc-reader-panel" });
		this.selBar = this.contentEl.createDiv({ cls: "opc-reader-selbar" });
		this.selBar.hide();
		this.pickBar = this.contentEl.createDiv({ cls: "opc-reader-pickbar" });
		this.pickBar.hide();
		this.scrub = this.contentEl.createDiv({ cls: "opc-reader-scrub" });
		this.scrub.hide();
		this.made = [];
		this.picked.clear();
		this.mode = "read";
		this.store = new HighlightStore(this.app, file);
		await this.store.load();
		const surface: Surface =
			file.extension === "pdf"
				? new PdfSurface(this.app, file, this.stage)
				: new EpubSurface(this.app, file, this.stage, this.ctx.settings.look);
		this.surface = surface;
		if (surface instanceof PdfSurface) {
			surface.zoom = this.ctx.settings.pdfZoom;
			surface.setDark(this.ctx.settings.pdfDark);
		}
		if (surface instanceof EpubSurface) surface.labels = { previous: this.t("reader.chapter.previous"), next: this.t("reader.chapter.next"), page: this.t("reader.pageShort") };
		(surface as PdfSurface | EpubSurface).onStatus = () => {
			this.updateStatus();
			this.updateScrub();
			this.savePositionSoon();
		};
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
		this.attachPointer(surface.el);
		const pos = this.loadPosition();
		if (pos) await surface.restore(pos);
		this.loaded = true;
		if (this.pending) {
			const sub = this.pending;
			this.pending = null;
			await this.goToSubpath(sub);
		}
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

	override async onUnloadFile(_file: TFile): Promise<void> {
		this.setFull(false);
		this.savePosition();
		for (const c of this.cleanups) c();
		this.cleanups = [];
		window.clearTimeout(this.selTimer);
		window.clearTimeout(this.posTimer);
		window.clearTimeout(this.refsTimer);
		this.surface?.destroy();
		this.surface = null;
		this.store = null;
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
		bar.createDiv({ cls: "opc-reader-title", text: this.file?.basename ?? "" });
		this.statusEl = bar.createDiv({ cls: "opc-reader-status" });
		if (s instanceof PdfSurface) {
			this.button(bar, "zoom-out", this.t("reader.zoomOut"), () => this.zoomPdf(fasterFactor(1 / 1.2, navSpeed.z)));
			this.button(bar, "zoom-in", this.t("reader.zoomIn"), () => this.zoomPdf(fasterFactor(1.2, navSpeed.z)));
			navSpeedHost.mountChip?.(bar, "clickable-icon opc-reader-button");
			this.button(bar, this.ctx.settings.pdfDark ? "sun" : "moon", this.t("reader.pdfDark"), () => void this.ctx.updateSettings({ pdfDark: !this.ctx.settings.pdfDark }), this.ctx.settings.pdfDark);
			this.button(bar, "square-dashed", this.t("reader.area"), () => this.setMode(this.mode === "area" ? "read" : "area"), this.mode === "area");
		}
		if (s instanceof EpubSurface) {
			this.button(bar, "type", this.t("reader.look"), (b) => this.toggleLook(b));
			this.button(bar, "image", this.t("reader.picture"), () => this.setMode(this.mode === "area" ? "read" : "area"), this.mode === "area");
		}
		this.button(bar, "highlighter", this.t("reader.highlighter"), () => this.setMode(this.mode === "mark" ? "read" : "mark"), this.mode === "mark");
		if (this.mode === "mark") {
			const dots = bar.createDiv({ cls: "opc-reader-bar-colors" });
			for (const color of this.ctx.settings.colors) {
				const b = dots.createEl("button", { cls: "opc-reader-color", attr: { "aria-label": this.t("reader.highlight") } });
				b.style.setProperty("--opc-color", color);
				b.toggleClass("is-active", color === this.ctx.settings.lastColor);
				b.addEventListener("click", () => void this.ctx.updateSettings({ lastColor: color }).then(() => this.renderBar()));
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
		const undo = this.button(bar, "undo-2", this.t("reader.undoHighlight"), () => this.undoHighlight());
		undo.addClass("opc-reader-undo");
		undo.toggleClass("is-disabled", !this.made.length);
		this.button(bar, "lasso", this.t("reader.lasso"), () => this.setMode(this.mode === "lasso" ? "read" : "lasso"), this.mode === "lasso");
		this.button(bar, "panel-right", this.t("reader.panel"), () => void this.ctx.updateSettings({ panel: !this.ctx.settings.panel }), this.ctx.settings.panel);
		if (drawerHost.available) this.button(bar, "archive", this.t("drawer.toggle"), () => drawerHost.toggle());
		this.button(bar, this.full ? "minimize" : "maximize", this.t(this.full ? "reader.fullExit" : "reader.full"), () => this.setFull(!this.full), this.full).addClass("opc-reader-full-button");
		this.updateStatus();
	}

	/** Reading mode: the book over the whole screen, only this bar left (Esc or the button ends it). */
	private full = false;
	private setFull(on: boolean): void {
		if (this.full === on) return;
		this.full = on;
		this.containerEl.toggleClass("opc-reader-full", on);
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
		this.statusEl.setText(label ? `${label} · ${s.status()}` : s.status());
	}

	private zoomPdf(factor: number): void {
		const s = this.surface;
		if (!(s instanceof PdfSurface)) return;
		s.setZoom(s.zoom * factor);
		void this.ctx.updateSettings({ pdfZoom: s.zoom });
		window.setTimeout(() => this.redrawHighlights(), 300);
	}

	private setMode(mode: Mode): void {
		this.mode = mode;
		this.contentEl.toggleClass("is-area", mode === "area");
		this.contentEl.toggleClass("is-lasso", mode === "lasso");
		this.contentEl.toggleClass("is-mark", mode === "mark");
		if (this.surface instanceof EpubSurface) {
			this.surface.gestures = mode === "read";
			this.surface.fingerSwipe = mode !== "read" && this.ctx.settings.fingers === "scroll";
		}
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
		const look = this.ctx.settings.look;
		const set = (patch: Partial<EpubLook>) => {
			void this.ctx.updateSettings({ look: { ...this.ctx.settings.look, ...patch } }).then(() => this.renderLook());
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
		stepper("reader.look.size", `${look.fontSize}%`, () => set({ fontSize: Math.max(50, look.fontSize - 10) }), () => set({ fontSize: Math.min(400, look.fontSize + 10) }));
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
		const just = row("reader.look.justify");
		const jb = just.createEl("button", { cls: "opc-reader-chip", text: this.t(look.justify ? "reader.look.on" : "reader.look.off") });
		jb.toggleClass("is-active", look.justify);
		jb.addEventListener("click", () => set({ justify: !look.justify }));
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
		if (next.colors.join() !== prev.colors.join()) this.redrawHighlights();
		if (next.scrubber !== prev.scrubber) this.renderScrub();
		if (next.pdfDark !== prev.pdfDark && this.surface instanceof PdfSurface) {
			this.surface.setDark(next.pdfDark);
			this.renderBar();
		}
	}

	// ---------- highlights ----------

	/** Links to this book in notes and canvases changed: read them again (soon). */
	refsChangedSoon(): void {
		window.clearTimeout(this.refsTimer);
		this.refsTimer = window.setTimeout(() => void this.refreshRefs(), 1200);
	}

	async refreshRefs(): Promise<void> {
		if (!this.file) return;
		this.refs = await this.host.refs.of(this.file);
		this.redrawHighlights();
	}

	private entries(): Entry[] {
		const out: Entry[] = [];
		const own = this.store?.all() ?? [];
		const seen = new Set<Anchor>();
		for (const h of own) {
			seen.add(h.anchor);
			out.push({ key: h.id, anchor: h.anchor, color: h.color, own: h, refs: this.refs.get(h.anchor) ?? [] });
		}
		for (const [anchor, refs] of this.refs) {
			if (seen.has(anchor)) continue;
			out.push({ key: `ref:${anchor}`, anchor, color: refs.find((r) => r.color)?.color ?? this.ctx.settings.colors[0] ?? "#ffd43b", own: null, refs });
		}
		const s = this.surface;
		return s ? out.sort((a, b) => s.order(a.anchor) - s.order(b.anchor)) : out;
	}

	private entry(key: string): Entry | undefined {
		return this.entries().find((e) => e.key === key);
	}

	private redrawHighlights(): void {
		const s = this.surface;
		if (!s) return;
		const list: ShownHighlight[] = this.entries().map((e) => ({ key: e.key, anchor: e.anchor, color: e.color, linked: e.refs.length > 0, picked: this.picked.has(e.key) }));
		s.show(list);
		this.renderPanel();
		this.renderPickBar();
	}

	private textOf(e: Entry): string {
		return e.own?.text ?? this.surface?.textOf(e.anchor) ?? "";
	}

	/** The link (with the words) a highlight becomes in a note or a card. */
	private linkOf(e: Entry): string {
		const file = this.file!;
		const linktext = this.app.metadataCache.fileToLinktext(file, "", false);
		const s = this.ctx.settings;
		const link = placeLink(linktext, e.anchor, this.textOf(e), e.color, { icon: s.icon, position: s.position, withColor: s.withColor });
		const image = e.own?.image ? this.app.vault.getAbstractFileByPath(e.own.image) : null;
		if (image instanceof TFileClass) return `![[${this.app.metadataCache.fileToLinktext(image, "", false)}]] ${link}`;
		return link;
	}

	private create(anchor: Anchor, text: string, color: string, image?: string): Entry | null {
		const store = this.store;
		if (!store) return null;
		const before = store.byAnchor(anchor);
		const was = before ? before.color : undefined;
		const h = store.add(image ? { anchor, text, color, image } : { anchor, text, color });
		this.made.push(before ? { id: h.id, color: was } : { id: h.id });
		if (this.made.length > 100) this.made.shift();
		this.bar.querySelector(".opc-reader-undo")?.removeClass("is-disabled");
		// Saved only when it changes (each save writes all the settings).
		if (this.ctx.settings.lastColor !== color) void this.ctx.updateSettings({ lastColor: color });
		const t0 = performance.now();
		this.redrawHighlights();
		logTrace("reader: highlight made", `${this.store?.all().length ?? 0} in this book`, `drawn again in ${Math.round(performance.now() - t0)} ms`);
		const e = this.entry(h.id) ?? null;
		// While a drawer is open, new highlights go into it (setting).
		if (e && this.ctx.settings.toDrawer && drawerHost.available && drawerHost.isOpen()) drawerHost.add(this.linkOf(e));
		return e;
	}

	/** Undo the last highlight made here (a color given to an old one goes back). */
	private undoHighlight(): void {
		const last = this.made.pop();
		this.bar.querySelector(".opc-reader-undo")?.toggleClass("is-disabled", !this.made.length);
		if (!last || !this.store) return;
		const h = this.store.get(last.id);
		if (!h) return this.undoHighlight();
		if (last.color !== undefined) this.store.update(h.id, { color: last.color });
		else {
			this.store.remove(h.id);
			this.picked.delete(h.id);
			// The drawer took it at once (setting): it leaves the drawer too, or its link keeps it marked.
			void this.takeBackFromDrawer([h.anchor]);
		}
		this.redrawHighlights();
	}

	/**
	 * Removes the drawer entries that link to these places of this book. The drawer is a scratch
	 * list: a highlight taken back must not stay marked because the drawer got a copy of it.
	 */
	private async takeBackFromDrawer(anchors: readonly Anchor[]): Promise<number> {
		const file = this.file;
		if (!file || !anchors.length || !drawerHost.available) return 0;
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
			this.store?.remove(e.own!.id);
			this.picked.delete(e.key);
		}
		this.redrawHighlights();
		// Copies in the drawer go too; only links from other notes keep a place marked.
		void this.takeBackFromDrawer(list.map((e) => e.anchor)).then(() => {
			const kept = list.filter((e) => this.entries().some((x) => x.anchor === e.anchor && x.refs.length));
			if (kept.length) new Notice(this.t("reader.deleteLinked"));
			else if (list.length > 1) new Notice(this.t("reader.deleted", { n: list.length }));
		});
	}

	/**
	 * Removes this book's highlights that nothing uses: not linked from any note or canvas (the
	 * drawer is a note too) . Asks first.
	 */
	removeUnused(): void {
		const unused = this.entries().filter((e) => e.own && !e.refs.length);
		if (!unused.length) return void new Notice(this.t("reader.unusedNone"));
		new ConfirmModal(this.app, this.t("reader.unusedAsk", { n: unused.length }), { ok: this.t("reader.deleteUnused"), cancel: this.t("common.cancel") }, () => {
			void this.refreshRefs().then(() => {
				// Read again just before: a link made meanwhile keeps its highlight.
				const still = this.entries().filter((e) => e.own && !e.refs.length);
				for (const e of still) this.store?.remove(e.own!.id);
				this.picked.clear();
				new Notice(this.t("reader.deleted", { n: still.length }));
				this.redrawHighlights();
			});
		}).open();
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
		input.value = String(st.at);
		label?.setText(`${st.at + 1} / ${st.count}`);
	}

	// ---------- the bar over a selection ----------

	private showSelectionBar(): void {
		const s = this.surface;
		const bar = this.selBar;
		const place = s && this.mode === "read" ? s.selection() : null;
		if (!s || !place) return void bar.hide();
		bar.empty();
		const hold = (b: HTMLElement) => b.addEventListener("pointerdown", (e) => e.preventDefault());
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
			const e = this.create(now.anchor, now.text, this.ctx.settings.lastColor);
			if (e) void navigator.clipboard.writeText(this.linkOf(e)).then(() => new Notice(this.t("reader.copied")));
			document.getSelection()?.removeAllRanges();
			bar.hide();
		});
		hold(copy);
		if (drawerHost.available) {
			const d = this.button(bar, "archive", this.t("reader.toDrawer"), () => {
				const now = s.selection() ?? place;
				const before = this.ctx.settings.toDrawer && drawerHost.isOpen();
				const e = this.create(now.anchor, now.text, this.ctx.settings.lastColor);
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

	private attachPointer(el: HTMLElement): void {
		const down = (e: PointerEvent) => this.onDown(e);
		const move = (e: PointerEvent) => this.onMove(e);
		const up = (e: PointerEvent) => this.onUp(e);
		const cancel = () => this.endPress();
		el.addEventListener("pointerdown", down);
		window.addEventListener("pointermove", move, { passive: false });
		window.addEventListener("pointerup", up);
		window.addEventListener("pointercancel", cancel);
		// Ctrl/Cmd + wheel or a trackpad pinch: zoom a PDF.
		const wheel = (e: WheelEvent) => {
			if (!(e.ctrlKey || e.metaKey) || !(this.surface instanceof PdfSurface)) return;
			e.preventDefault();
			this.zoomPdf(Math.exp(-e.deltaY / 300));
		};
		el.addEventListener("wheel", wheel, { passive: false });
		// Navigation speed: the wheel only (the fingers are sped up below, the pages scroll natively).
		const detachSpeed = navSpeedHost.attach?.(el, { pointers: false });
		if (detachSpeed) this.cleanups.push(detachSpeed);
		this.attachPinch(el);
		this.cleanups.push(() => {
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", up);
			window.removeEventListener("pointercancel", cancel);
		});
	}

	/**
	 * Fingers on the book. With a tool on (area, lasso, highlighter) the pen draws; one finger
	 * scrolls (setting "fingers": scroll) or draws too ("draw"). Two fingers scroll (and pinch a
	 * PDF) whatever the tool. The page itself never scrolls by the browser with a tool on (the
	 * Pencil would move it), so a finger's scroll is done here.
	 */
	private attachPinch(el: HTMLElement): void {
		let pinch: { d: number; zoom: number; x: number; y: number } | null = null;
		let factor = 1;
		const dist = (t: TouchList) => Math.hypot(t[0]!.clientX - t[1]!.clientX, t[0]!.clientY - t[1]!.clientY);
		const mid = (t: TouchList) => ({ x: (t[0]!.clientX + t[1]!.clientX) / 2, y: (t[0]!.clientY + t[1]!.clientY) / 2 });
		const pdf = () => this.surface instanceof PdfSurface;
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
			finger = e.touches.length === 1 && t && isFinger(t) && this.ctx.settings.fingers === "scroll" ? { x: t.clientX, y: t.clientY, t: performance.now(), vx: 0, vy: 0 } : null;
			if (e.touches.length === 2) {
				const m = mid(e.touches);
				pinch = { d: Math.max(1, dist(e.touches)), zoom: this.surface instanceof PdfSurface ? this.surface.zoom : 1, x: m.x, y: m.y };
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
					pages.style.transformOrigin = `50% ${el.scrollTop + el.clientHeight / 2}px`;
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
			const s = this.surface;
			if (s instanceof PdfSurface && Math.abs(factor - 1) > 0.02) {
				s.setZoom(pinch.zoom * factor);
				void this.ctx.updateSettings({ pdfZoom: s.zoom });
			}
			pinch = null;
		};
		el.addEventListener("touchend", end);
		el.addEventListener("touchcancel", end);
		this.cleanups.push(stopGlide);
	}

	private onDown(e: PointerEvent): void {
		const s = this.surface;
		if (!s || !e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
		// A finger with a tool on scrolls (attachPinch); only the pen and the mouse draw.
		if (this.mode !== "read" && e.pointerType === "touch" && this.ctx.settings.fingers === "scroll") return;
		this.endPress();
		const key = s.highlightAt(e.clientX, e.clientY);
		const base = { id: e.pointerId, type: e.pointerType, x: e.clientX, y: e.clientY, key, moved: false, timer: 0, dragged: false };
		if (this.mode === "area" && s instanceof EpubSurface) {
			// A picture of the book: a tap on it keeps it.
			e.preventDefault();
			this.press = { ...base, key: null };
			return;
		}
		if (this.mode === "mark" && !key) {
			e.preventDefault();
			document.getSelection()?.removeAllRanges();
			if (s instanceof PdfSurface) s.marking = true;
			const start = this.caretIn(e.clientX, e.clientY);
			logTrace("reader: highlighter down", e.pointerType, `${Math.round(e.clientX)},${Math.round(e.clientY)}`, s instanceof PdfSurface ? s.describe(start) : start ? "text" : "none");
			this.press = { ...base, key: null, mark: { start } };
			return;
		}
		if (this.mode === "area") {
			e.preventDefault();
			const area = this.contentEl.createDiv({ cls: "opc-reader-area" });
			this.press = { ...base, key: null, area };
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
		const p = this.press;
		if (!p || p.id !== e.pointerId || p.dragged) return;
		const far = Math.hypot(e.clientX - p.x, e.clientY - p.y) > SLOP;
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
		const p = this.press;
		if (!p || p.id !== e.pointerId) return;
		if (p.dragged) return void (this.press = null);
		if (p.mark) {
			this.markTo(p, e.clientX, e.clientY);
			this.endPress();
			const s = this.surface;
			const place = s instanceof PdfSurface ? (p.mark.range ? s.placeOfRange(p.mark.range) : null) : s?.selection();
			if (s instanceof PdfSurface) {
				s.marking = false;
				const at = this.caretIn(e.clientX, e.clientY);
				const txt = place?.text ?? "";
				logTrace("reader: highlighter up", `start ${s.describe(p.mark.start)}`, `end ${s.describe(at)}`, place ? `${place.anchor} ${txt.length} chars "${txt.slice(0, 30)}…${txt.slice(-30)}"` : "nothing selected");
			}
			document.getSelection()?.removeAllRanges();
			if (place) this.create(place.anchor, place.text, this.ctx.settings.lastColor);
			return;
		}
		if (this.mode === "area" && this.surface instanceof EpubSurface && !p.area && !p.lasso) {
			const moved = p.moved;
			this.endPress();
			if (!moved) void this.keepPicture(this.surface, e.clientX, e.clientY);
			return;
		}
		if (p.area) {
			const r = p.area.getBoundingClientRect();
			this.endPress();
			const s = this.surface;
			if (s instanceof PdfSurface && r.width > 6 && r.height > 6) {
				const anchor = s.areaAnchor({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
				if (anchor) this.create(anchor, "", this.ctx.settings.lastColor);
			}
			return;
		}
		if (p.lasso) {
			const poly = p.lasso.points;
			const tap = !p.moved;
			this.endPress();
			if (tap) {
				const key = this.surface?.highlightAt(e.clientX, e.clientY);
				if (key) this.togglePick(key);
				return;
			}
			for (const en of this.entries()) {
				const hit = (this.surface?.rectsOf(en.key) ?? []).some((r) => inPolygon({ x: r.left + r.width / 2, y: r.top + r.height / 2 }, poly));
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
		const s = this.surface;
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
		if (this.surface instanceof PdfSurface) m.range = range;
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
		live.style.setProperty("--opc-hl", highlightFill(this.ctx.settings.lastColor, 0.42));
		const view = this.surface?.el.getBoundingClientRect();
		for (const r of textRects(range)) {
			if (r.width < 1 || r.height < 1 || r.width > (view?.width ?? Infinity) * 0.98) continue;
			if (view && (r.bottom < view.top || r.top > view.bottom)) continue;
			const d = live.createDiv({ cls: "opc-reader-live-box" });
			Object.assign(d.style, { left: `${r.left - box.left}px`, top: `${r.top - box.top}px`, width: `${r.width}px`, height: `${r.height}px` });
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
			this.create(pic.anchor, "", this.ctx.settings.lastColor, path);
		} catch (e) {
			new Notice(this.t("reader.pictureFailed", { error: e instanceof Error ? e.message : String(e) }));
		}
	}

	private endPress(): void {
		const p = this.press;
		if (!p) return;
		window.clearTimeout(p.timer);
		p.area?.remove();
		p.lasso?.svg.remove();
		if (p.mark) {
			this.drawLive(null);
			if (this.surface instanceof PdfSurface) this.surface.marking = false;
		}
		this.press = null;
		this.contentEl.removeClass("is-holding");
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
		const all = this.entries();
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
		drag(carried.map((e) => this.linkOf(e)), x, y, p.type === "mouse" ? null : p.id, (where) => {
			this.contentEl.removeClass("is-holding");
			if (where && this.picked.size) {
				this.picked.clear();
				this.redrawHighlights();
			}
			if (where) this.refsChangedSoon();
		}, { drawer: true });
	}

	// ---------- the menu of a highlight ----------

	private highlightMenu(key: string, x: number, y: number): void {
		const e = this.entry(key);
		if (!e) return;
		const menu = new Menu();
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
		if (drawerHost.available) menu.addItem((it) => it.setTitle(this.t("reader.toDrawer")).setIcon("archive").onClick(() => drawerHost.add(this.linkOf(e))));
		addSubmenu(menu, this.t("reader.color"), "palette", (m) => {
			for (const color of this.ctx.settings.colors)
				m.addItem((it) => {
					it.setTitle(color).setIcon("circle").setChecked(color === e.color).onClick(() => {
						if (e.own) this.store?.update(e.own.id, { color });
						else this.store?.add({ anchor: e.anchor, text: this.textOf(e), color });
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
		const picked = this.entries().filter((e) => this.picked.has(e.key));
		bar.createSpan({ cls: "opc-reader-pick-count", text: picked.length ? this.t("reader.picked", { n: picked.length }) : this.t("reader.lassoHelp") });
		if (!picked.length) return;
		if (drawerHost.available) this.button(bar, "archive", this.t("reader.toDrawer"), () => {
			for (const e of picked) drawerHost.add(this.linkOf(e));
			new Notice(this.t("reader.addedToDrawer", { n: picked.length }));
		});
		this.button(bar, "link", this.t("reader.copyLinks"), () => void navigator.clipboard.writeText(picked.map((e) => this.linkOf(e)).join("\n")).then(() => new Notice(this.t("reader.copied"))));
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
		if (this.entries().some((e) => e.own && !e.refs.length)) this.button(head, "eraser", this.t("reader.removeUnused"), () => this.removeUnused());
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
		drag(carried.map((e) => this.linkOf(e)), x, y, pointerId, (where) => {
			if (where && this.picked.size) {
				this.picked.clear();
				this.redrawHighlights();
			}
			if (where) this.refsChangedSoon();
		}, { drawer: true });
	}
}

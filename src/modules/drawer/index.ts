/**
 * The drawer (Lyndilsaid Extension): floating panels over any view that hold phrases, references
 * and quotes to place later. A drawer shows a note of the vault: one of its named sections (notes
 * in the drawer folder), or any note put in it (one that collects PDF++ quotes, say). Each heading,
 * bullet and paragraph is an entry; dragging one (or several picked ones) puts it on a canvas, in
 * the grid or the columns, or into a note, without its highlight marks and with its links. Used
 * entries stay, marked, and the next one is shown. Blocks dragged from a note onto a drawer are
 * added to it, and while a drawer is open what PDF++ copies from a PDF goes into it.
 * Several drawers can be open, each with its own section or note.
 */
import { Component, FuzzySuggestModal, Keymap, MarkdownRenderer, Menu, Modal, Notice, Setting, TFile, normalizePath, setIcon, setTooltip, type App } from "obsidian";
import { defineModule, type ModuleContext } from "../../core/module";
import { logError, logTrace } from "../../core/log";
import { DEFAULT_FILES_FOLDER } from "../../settings/settings";
import { TextPromptModal } from "../../ui/text-prompt";
import { drawerHost, noteBlocksHost } from "../note-blocks/api";
import { WINDOWS_CONTROL } from "../reader/api";
import { briefText, childCounts, isNestedQuote, cssColor, drawerEntries, entryBlock, entryColor, entryKey, isPdfCopy, withEntryAfter, withGapAfter, withNested, withoutBlock, withoutGap, withoutHighlights, withoutOwn, withUnnested, type DrawerEntry } from "./items";

interface DrawerSettings {
	/** What each drawer shows (one per drawer; "" = the first section). */
	notes: string[];
	/** Entries already placed somewhere, by note: keys of their text. */
	used: Record<string, string[]>;
	/** While a drawer is open, what PDF++ copies goes into it (and not into a note). */
	capture: boolean;
	/** The first drawer floats over the views, or is a column at the left or right that narrows them. */
	dock: "float" | "left" | "right";
	/** Width of that column, in pixels. */
	dockWidth: number;
	/** Size of the entries' text, in percent. */
	textSize: number;
	/** The list scrolls by itself to the next entry to place and to new entries (off: it stays where it is). */
	follow: boolean;
	/** Entries side by side, left to right, wrapping into rows (off: one under the other). */
	horizontal: boolean;
	/** Width of an entry side by side, in pixels. */
	entryWidth: number;
	/** Entries taken out of the drawer, by note, newest last: they can be put back (16 Dec). */
	trash: Record<string, string[]>;
	/** Short text: each entry shows only its first words; a button beside it opens the whole text (22 Dec). */
	brief: boolean;
}

type Ctx = ModuleContext<DrawerSettings>;

/** PDF++ copies that follow each other within this time are one selection: the last one counts. */
const CAPTURE_SETTLE_MS = 700;
/** The same quote again within this time is not added a second time. */
const CAPTURE_REPEAT_MS = 60_000;
const DEFAULTS: DrawerSettings = { notes: [""], used: {}, capture: true, dock: "float", dockWidth: 340, textSize: 100, follow: true, horizontal: false, entryWidth: 220, trash: {}, brief: false };
const DOCK_MIN = 220;
/** An entry that is a quote from a book (a PDF++ or reader link). */
const QUOTE = /#(page=\d+&|cfi=)/;
const DOCK_MAX = 900;
const TEXT_MIN = 60;
const TEXT_MAX = 160;
const ENTRY_W_MIN = 100;
const ENTRY_W_MAX = 700;
const SECTIONS = "Drawer";
const FIRST_SECTION = "Drawer";
/** Where the drawer's note was before sections (moved into the sections folder once). */
const LEGACY_NOTE = "Drawer.md";
/** A finger held this long (ms) on an entry picks it up; moving earlier scrolls the list. */
const HOLD_MS = 250;
/** A mouse press that moves this far (px) is a drag. */
const SLOP = 6;
/** How many removed entries each note keeps to put back. */
const TRASH_MAX = 300;

/** Asks once before a step that removes entries (the used ones), so a stray tap loses nothing. */
class ConfirmModal extends Modal {
	constructor(
		app: App,
		private readonly title: string,
		private readonly text: string,
		private readonly go: string,
		private readonly cancel: string,
		private readonly run: () => void,
	) {
		super(app);
	}
	override onOpen(): void {
		this.titleEl.setText(this.title);
		this.contentEl.createEl("p", { text: this.text });
		const row = new Setting(this.contentEl);
		row.addButton((b) => b.setButtonText(this.cancel).onClick(() => this.close()));
		row.addButton((b) =>
			b
				.setButtonText(this.go)
				.setWarning()
				.onClick(() => {
					this.close();
					this.run();
				}),
		);
	}
	override onClose(): void {
		this.contentEl.empty();
	}
}

/** The entries taken out of a drawer, each with a button that puts it back at the end. */
class RestoreModal extends Modal {
	constructor(
		app: App,
		private readonly t: Ctx["t"],
		private readonly texts: () => string[],
		private readonly restore: (indexes: number[]) => Promise<void>,
	) {
		super(app);
	}
	override onOpen(): void {
		this.titleEl.setText(this.t("drawer.trash.title"));
		this.draw();
	}
	private draw(): void {
		const { contentEl, t } = this;
		contentEl.empty();
		const texts = this.texts();
		if (!texts.length) {
			contentEl.createEl("p", { text: t("drawer.trash.none") });
			return;
		}
		contentEl.createEl("p", { text: t("drawer.trash.desc") });
		new Setting(contentEl).addButton((b) =>
			b
				.setButtonText(t("drawer.trash.all", { count: texts.length }))
				.setCta()
				.onClick(() => void this.restore(texts.map((_, i) => i)).then(() => this.draw())),
		);
		const list = contentEl.createDiv({ cls: "opc-drawer-trash" });
		// Newest first.
		for (let i = texts.length - 1; i >= 0; i--) {
			const text = texts[i]!;
			const row = new Setting(list).setDesc(text.length > 300 ? `${text.slice(0, 300)}…` : text);
			row.addButton((b) => b.setButtonText(t("drawer.trash.one")).onClick(() => void this.restore([i]).then(() => this.draw())));
		}
	}
	override onClose(): void {
		this.contentEl.empty();
	}
}
const PLACE_KEY = "opc-drawer-place";
const MAX_DRAWERS = 6;

interface Place {
	x: number;
	y: number;
	w: number;
	h: number;
	open: boolean;
	collapsed: boolean;
}

const placeKey = (i: number) => (i === 0 ? PLACE_KEY : `${PLACE_KEY}-${i}`);

function loadPlace(i: number): Place | null {
	try {
		const raw = window.localStorage.getItem(placeKey(i));
		const p = raw ? (JSON.parse(raw) as Partial<Place>) : null;
		if (!p || [p.x, p.y, p.w, p.h].some((v) => typeof v !== "number" || !Number.isFinite(v))) return null;
		return { x: p.x!, y: p.y!, w: p.w!, h: p.h!, open: !!p.open, collapsed: !!p.collapsed };
	} catch {
		return null;
	}
}

function savePlace(i: number, p: Place | null): void {
	try {
		if (p) window.localStorage.setItem(placeKey(i), JSON.stringify(p));
		else window.localStorage.removeItem(placeKey(i));
	} catch {
		// Private mode or blocked storage: the drawer opens at its default place next time.
	}
}

/** Asks before emptying a drawer; a section or a note put in it can be deleted with it. */
class EmptyModal extends Modal {
	constructor(
		app: App,
		private readonly t: Ctx["t"],
		private readonly section: boolean,
		private readonly name: string,
		private readonly run: (deleteNote: boolean) => void,
	) {
		super(app);
	}
	override onOpen(): void {
		const { contentEl, t } = this;
		this.titleEl.setText(t("drawer.empty.title"));
		contentEl.createEl("p", { text: this.section ? t("drawer.empty.section", { name: this.name }) : t("drawer.empty.note", { name: this.name }) });
		const row = new Setting(contentEl);
		row.addButton((b) => b.setButtonText(t("drawer.empty.cancel")).onClick(() => this.close()));
		row.addButton((b) =>
			b
				.setButtonText(t("drawer.empty.go"))
				.setCta()
				.onClick(() => {
					this.close();
					this.run(false);
				}),
		);
		row.addButton((b) =>
			b
				.setButtonText(this.section ? t("drawer.empty.deleteSection") : t("drawer.empty.delete"))
				.setWarning()
				.onClick(() => {
					this.close();
					this.run(true);
				}),
		);
	}
	override onClose(): void {
		this.contentEl.empty();
	}
}

/** Finds a note to show in a drawer. */
class NoteSuggest extends FuzzySuggestModal<TFile> {
	constructor(
		app: App,
		placeholder: string,
		private readonly onPick: (file: TFile) => void,
	) {
		super(app);
		this.setPlaceholder(placeholder);
	}
	getItems(): TFile[] {
		return this.app.vault.getMarkdownFiles();
	}
	getItemText(file: TFile): string {
		return file.path.replace(/\.md$/, "");
	}
	onChooseItem(file: TFile): void {
		this.onPick(file);
	}
}

/** What all drawers share: the settings, the sections, which drawer was used last. */
interface Shared {
	ctx: Ctx;
	sectionsFolder: () => string;
	sectionPath: (name: string) => string;
	sections: () => TFile[];
	isSection: (path: string) => boolean;
	firstSection: () => string;
	usedSet: (path: string) => Set<string>;
	markUsed: (path: string, texts: readonly string[]) => void;
	setNote: (index: number, path: string) => Promise<void>;
	touched: (panel: DrawerPanel) => void;
	openDrawer: (index: number) => void;
	newDrawer: () => void;
	removeDrawer: (index: number) => void;
	colors: () => Record<string, string> | undefined;
	/** Every drawer takes its place again (after a change of the docking or text settings). */
	placeAll: () => void;
}

class DrawerPanel {
	panel: HTMLElement | null = null;
	private tab: HTMLElement | null = null;
	private list: HTMLElement | null = null;
	private titleEl: HTMLElement | null = null;
	private chips: HTMLElement | null = null;
	private actions: HTMLElement | null = null;
	private pickBtn: HTMLElement | null = null;
	private component: Component | null = null;
	/**
	 * Entry texts already drawn, kept between renders: a new quote draws only itself. (15 Dec: every
	 * quote drew the whole list again, twice: with hundreds of quotes the app slowed down more and
	 * more, the tablet got hot, and the list emptied and refilled, jumping up and down.)
	 */
	/** A quote was added at the end: the list shows it after its next drawing. */
	private revealEnd = false;
	private railStop: (() => void) | null = null;
	private scrollRail(wrap: HTMLElement, list: HTMLElement): void {
		this.railStop?.();
		const rail = wrap.createDiv({ cls: "opc-drawer-rail", attr: { "aria-label": this.ctx.t("drawer.scrollBar") } });
		const thumb = rail.createDiv({ cls: "opc-drawer-rail-thumb" });
		const sizes = () => {
			const railH = rail.clientHeight;
			const thumbH = Math.max(44, Math.min(railH, (list.clientHeight / Math.max(1, list.scrollHeight)) * railH));
			return { railH, thumbH, room: Math.max(0, list.scrollHeight - list.clientHeight) };
		};
		const update = () => {
			const { railH, thumbH, room } = sizes();
			rail.toggleClass("is-idle", room < 1);
			thumb.style.height = `${thumbH}px`;
			thumb.style.transform = `translateY(${room ? (list.scrollTop / room) * (railH - thumbH) : 0}px)`;
		};
		list.addEventListener("scroll", update, { passive: true });
		const ro = new ResizeObserver(update);
		ro.observe(list);
		ro.observe(rail);
		const mo = new MutationObserver(() => list.win.requestAnimationFrame(update));
		mo.observe(list, { childList: true, subtree: true });
		this.railStop = () => {
			ro.disconnect();
			mo.disconnect();
		};
		rail.addEventListener("pointerdown", (e) => {
			e.preventDefault();
			e.stopPropagation();
			const { thumbH } = sizes();
			const tr = thumb.getBoundingClientRect();
			// On the thumb: it keeps where it was taken; elsewhere: its middle jumps under the press.
			const grab = e.clientY >= tr.top && e.clientY <= tr.bottom ? e.clientY - tr.top : thumbH / 2;
			const go = (y: number) => {
				const { railH, thumbH: h, room } = sizes();
				const top = rail.getBoundingClientRect().top;
				const f = railH - h > 0 ? (y - top - grab) / (railH - h) : 0;
				list.scrollTop = Math.max(0, Math.min(1, f)) * room;
			};
			go(e.clientY);
			rail.addClass("is-held");
			try {
				rail.setPointerCapture(e.pointerId);
			} catch {
				/* capture is a nicety */
			}
			const move = (ev: PointerEvent) => {
				if (ev.pointerId !== e.pointerId) return;
				ev.preventDefault();
				go(ev.clientY);
			};
			const end = (ev: PointerEvent) => {
				if (ev.pointerId !== e.pointerId) return;
				rail.removeClass("is-held");
				rail.removeEventListener("pointermove", move);
				rail.win.removeEventListener("pointerup", end, true);
				rail.win.removeEventListener("pointercancel", end, true);
			};
			rail.addEventListener("pointermove", move);
			rail.win.addEventListener("pointerup", end, true);
			rail.win.addEventListener("pointercancel", end, true);
		});
		// A stylus touch on the bar must not scroll the page or start anything under it.
		rail.addEventListener("touchstart", (e) => e.preventDefault(), { passive: false });
		update();
	}

	private bodies = new Map<string, { el: HTMLElement; comp: Component; ready: Promise<void> }[]>();
	private query = "";
	private color: string | null = null;
	private picking = false;
	private readonly picked = new Set<number>();
	private lines: string[] = [];
	private entries: DrawerEntry[] = [];
	/** The entry to place next (after the last one dragged out). */
	private next: number | null = null;
	/**
	 * The insertion point: what comes in (PDF++ quotes, drops, the inbox) goes right below this
	 * entry instead of at the end, and the new entry becomes the point, so several quotes keep
	 * their order. Kept by the entry's text (its line moves as the note changes).
	 */
	private anchor: string | null = null;
	/** The entry placed last: it stays marked, so the place in the list is not lost. */
	private last: number | null = null;
	/** The line of the entry just added below the insertion point, to move the point onto it. */
	private anchorNext: number | null = null;
	/**
	 * Entries shown with or without what is under them, by their own text. A quote from a book with
	 * quotes under it (the reader's arrows) starts closed: only the first level shows (18 Dec).
	 */
	private readonly folds = new Map<string, boolean>();
	place: Place;

	constructor(
		private readonly s: Shared,
		public index: number,
	) {
		const W = window.innerWidth;
		this.place = loadPlace(index) ?? { x: Math.max(16, W - 360 - index * 40), y: 80 + index * 40, w: 340, h: Math.round(window.innerHeight * 0.6), open: false, collapsed: false };
	}

	private get ctx(): Ctx {
		return this.s.ctx;
	}

	/** The note this drawer shows. */
	notePath(): string {
		return this.ctx.settings.notes[this.index] || this.s.firstSection();
	}
	private noteFile(): TFile | null {
		return this.ctx.app.vault.getFileByPath(this.notePath());
	}
	private isSection(): boolean {
		return this.s.isSection(this.notePath());
	}
	isShown(): boolean {
		return this.place.open && !!this.panel;
	}

	/** The drawer's note, made when first needed (a section only). */
	async ensureNote(): Promise<TFile | null> {
		const file = this.noteFile();
		if (file) return file;
		if (!this.isSection()) return null;
		const { vault } = this.ctx.app;
		const path = this.notePath();
		const folder = path.slice(0, path.lastIndexOf("/"));
		if (folder && !vault.getFolderByPath(folder)) await vault.createFolder(folder);
		return vault.create(path, "");
	}

	// ---- Place ------------------------------------------------------------------------------

	private keepOnScreen(): void {
		const p = this.place;
		const W = window.innerWidth;
		const H = window.innerHeight;
		p.w = Math.min(Math.max(220, p.w), W - 16);
		p.h = Math.min(Math.max(160, p.h), H - 16);
		p.x = Math.min(Math.max(8, p.x), W - p.w - 8);
		p.y = Math.min(Math.max(8, p.y), H - p.h - 8);
	}

	/** Only the first drawer can be a column (two columns on one side would cover each other). */
	docked(): "left" | "right" | null {
		const d = this.ctx.settings.dock;
		return this.index === 0 && d !== "float" ? d : null;
	}

	applyPlace(): void {
		this.keepOnScreen();
		const p = this.place;
		const dock = this.docked();
		const body = activeDocument.body;
		const shown = p.open && !p.collapsed && !!this.panel;
		if (this.index === 0) {
			body.toggleClass("opc-drawer-docked-left", shown && dock === "left");
			body.toggleClass("opc-drawer-docked-right", shown && dock === "right");
			body.style.setProperty("--opc-drawer-dock-w", `${Math.min(this.ctx.settings.dockWidth, Math.round(window.innerWidth * 0.7))}px`);
		}
		this.panel?.toggleClass("is-docked", !!dock);
		this.panel?.toggleClass("is-left", dock === "left");
		this.panel?.style.setProperty("--opc-drawer-text", `${this.ctx.settings.textSize / 100}`);
		this.panel?.toggleClass("is-row", this.ctx.settings.horizontal);
		this.panel?.style.setProperty("--opc-drawer-entry-w", `${this.ctx.settings.entryWidth}px`);
		this.panel?.setCssProps({ "--opc-drawer-x": `${p.x}px`, "--opc-drawer-y": `${p.y}px`, "--opc-drawer-w": `${p.w}px`, "--opc-drawer-h": `${p.h}px` });
		this.panel?.toggle(p.open && !p.collapsed);
		this.tab?.toggle(p.open && p.collapsed);
		this.tab?.setCssProps({ "--opc-drawer-y": `${p.y}px` });
		savePlace(this.index, p);
	}

	/** Follows a pointer from a press until its release (pointer and touch events: iPad). */
	/** The drawer was moved by its bar since the press (the title's tap then opens nothing). */
	private gripMoved = false;

	private follow(e: PointerEvent, onMove: (dx: number, dy: number) => void): void {
		const x0 = e.clientX;
		const y0 = e.clientY;
		const id = e.pointerId;
		const win = activeWindow;
		const move = (ev: PointerEvent) => {
			if (ev.pointerId !== id) return;
			ev.preventDefault();
			onMove(ev.clientX - x0, ev.clientY - y0);
		};
		const up = (ev: PointerEvent) => {
			if (ev.pointerId !== id) return;
			win.removeEventListener("pointermove", move, true);
			win.removeEventListener("pointerup", up, true);
			win.removeEventListener("pointercancel", up, true);
		};
		win.addEventListener("pointermove", move, { capture: true, passive: false });
		win.addEventListener("pointerup", up, true);
		win.addEventListener("pointercancel", up, true);
	}

	// ---- Entries ----------------------------------------------------------------------------

	private blockText(e: DrawerEntry): string {
		return entryBlock(this.lines, e)?.text ?? e.text;
	}
	private isUsed(e: DrawerEntry, used: Set<string>): boolean {
		return (e.kind === "item" || e.kind === "para") && used.has(entryKey(withoutHighlights(this.blockText(e))));
	}

	private visible(): DrawerEntry[] {
		const q = this.query.trim().toLowerCase();
		const filtered = !!q || !!this.color;
		return this.entries.filter((e) => (e.kind === "gap" ? !filtered : (!q || e.text.toLowerCase().includes(q)) && (!this.color || entryColor(this.blockText(e)) === this.color)));
	}

	private renderChips(): void {
		const chips = this.chips;
		if (!chips) return;
		chips.empty();
		const colors = [...new Set(this.entries.map((e) => entryColor(this.blockText(e))).filter((c): c is string => !!c))];
		chips.toggle(colors.length > 0);
		// Every color together, in the order they were taken (what the drawer shows with no color chosen).
		const all = chips.createEl("button", { cls: "opc-drawer-chip is-all", text: this.ctx.t("drawer.allColors"), attr: { "aria-pressed": String(this.color === null) } });
		all.toggleClass("is-on", this.color === null);
		all.addEventListener("click", () => {
			this.color = null;
			void this.renderList();
		});
		for (const c of colors) {
			const chip = chips.createEl("button", { cls: "opc-drawer-chip", attr: { "aria-label": c, "aria-pressed": String(this.color === c) } });
			chip.setCssProps({ "--opc-chip": cssColor(c, this.s.colors()) });
			chip.toggleClass("is-on", this.color === c);
			chip.addEventListener("click", () => {
				this.color = this.color === c ? null : c;
				void this.renderList();
			});
		}
	}

	/** Draws the entries; resolves once their text is laid out (heights known). */
	renderList(): Promise<void> {
		const list = this.list;
		if (!list) return Promise.resolve();
		const { app, t } = this.ctx;
		const scroll = list.scrollTop;
		const started = performance.now();
		// The drawn texts of the last render, reused where the text is the same.
		const pool = this.bodies;
		this.bodies = new Map();
		const take = (text: string): { el: HTMLElement; comp: Component; ready: Promise<void> } | null => {
			const list = pool.get(text);
			const got = list?.shift() ?? null;
			if (got) {
				const kept = this.bodies.get(text) ?? [];
				kept.push(got);
				this.bodies.set(text, kept);
			}
			return got;
		};
		const dropPool = () => {
			for (const l of pool.values()) for (const b of l) b.comp.unload();
			pool.clear();
		};
		let reused = 0;
		let drawn = 0;
		// Rows are built aside and put in at once, so the list never empties (its scroll holds).
		const out = list.doc.createDocumentFragment();
		const rows = out as unknown as HTMLElement;
		this.renderChips();
		this.renderActions();
		const used = this.s.usedSet(this.notePath());
		const shown = this.visible();
		if (!shown.some((e) => e.kind !== "gap")) {
			dropPool();
			list.empty();
			list.createDiv({ cls: "opc-drawer-empty", text: this.entries.length ? t("drawer.noMatch") : t("drawer.nothing") });
			return Promise.resolve();
		}
		const rendering: Promise<void>[] = [];
		const palette = this.s.colors();
		const anchorLine = this.anchor ? (this.entries.find((e) => e.kind !== "gap" && this.keyOf(e) === this.anchor)?.line ?? null) : null;
		// Closed entries hide what is under them (not while searching or showing one color).
		const counts = childCounts(this.entries);
		const filtering = !!this.query.trim() || !!this.color;
		let hideBelow: number | null = null;
		for (const entry of shown) {
			if (!filtering) {
				if (hideBelow !== null && entry.kind === "item" && entry.depth > hideBelow) continue;
				hideBelow = null;
				if (counts.has(entry.line) && this.isFolded(entry)) hideBelow = entry.depth;
			}
			if (entry.kind === "gap") {
				const gap = rows.createDiv({ cls: "opc-drawer-gap" });
				gap.dataset.line = String(entry.line);
				gap.addEventListener("contextmenu", (e) => {
					e.preventDefault();
					this.gapMenu(entry, e);
				});
				gap.addEventListener("click", () => this.picking && this.togglePick(entry, gap));
				gap.toggleClass("is-picked", this.picked.has(entry.line));
				continue;
			}
			const row = rows.createDiv({ cls: `opc-drawer-entry is-${entry.kind}` });
			row.dataset.line = String(entry.line);
			// Quotes joined by the reader's arrows go in one step only, however deep: no long stairs (22 Dec).
			row.setCssProps({ "--opc-depth": String(entry.depth > 1 && QUOTE.test(entry.text) ? 1 : entry.depth) });
			const under = filtering ? 0 : (counts.get(entry.line) ?? 0);
			if (under) {
				const folded = this.isFolded(entry);
				const fold = row.createEl("button", { cls: "opc-drawer-fold clickable-icon", attr: { "aria-label": t(folded ? "drawer.fold.open" : "drawer.fold.close") } });
				setIcon(fold, folded ? "chevron-right" : "chevron-down");
				if (folded) fold.createSpan({ cls: "opc-drawer-fold-count", text: `+${under}` });
				fold.addEventListener("pointerdown", (ev) => ev.stopPropagation());
				fold.addEventListener("click", (ev) => {
					ev.stopPropagation();
					this.folds.set(entryKey(entry.text), !folded);
					void this.renderList();
				});
				row.addClass("has-fold");
			}
			// A PDF++ quote shows in its highlight color, as in the PDF.
			const c = entry.kind === "heading" ? null : entryColor(this.blockText(entry));
			if (c) {
				row.addClass("has-color");
				row.setCssProps({ "--opc-entry-color": cssColor(c, palette) });
			}
			const done = this.isUsed(entry, used);
			row.toggleClass("is-used", done);
			if (done) setIcon(row.createSpan({ cls: "opc-drawer-done", attr: { "aria-label": t("drawer.usedMark") } }), "check");
			row.toggleClass("is-picked", this.picked.has(entry.line));
			row.toggleClass("is-next", this.next === entry.line);
			row.toggleClass("is-last", this.last === entry.line);
			if (anchorLine === entry.line) {
				row.addClass("is-anchor");
				setIcon(row.createSpan({ cls: "opc-drawer-anchor", attr: { "aria-label": t("drawer.anchorMark") } }), "corner-down-right");
			}
			// Short: every entry with "short entries" on; a quote nested under its mother (an arrow's
			// child) always, with the button that shows all its words (23 Dec: the panel he asked for
			// on 22 Dec was there only with the setting on, so he never saw it).
			const short = entry.kind !== "heading" && (this.ctx.settings.brief || isNestedQuote(entry));
			const old = short ? null : take(entry.text);
			if (short) {
				row.addClass("is-brief");
				const body = row.createDiv({ cls: "opc-drawer-text is-brief" });
				if (/#(page=\d+&|cfi=)/.test(entry.text)) body.createSpan({ cls: "opc-drawer-brief-book", text: "📖 " });
				body.createSpan({ text: briefText(entry.text) || "…" });
				const peek = row.createEl("button", { cls: "opc-drawer-peek-button clickable-icon", attr: { "aria-label": t("drawer.peek") } });
				setIcon(peek, "maximize-2");
				peek.addEventListener("pointerdown", (ev) => ev.stopPropagation());
				peek.addEventListener("click", (ev) => {
					ev.stopPropagation();
					this.peek(entry, row);
				});
			} else if (old) {
				row.appendChild(old.el);
				rendering.push(old.ready);
				reused++;
			} else {
				const body = row.createDiv({ cls: "opc-drawer-text markdown-rendered" });
				const comp = new Component();
				comp.load();
				const ready = MarkdownRenderer.render(app, entry.text, body, this.notePath(), comp)
					.then(() => {
						// Pictures are dragged with their entry: no system menu, no native drag of the image.
						for (const img of Array.from(body.querySelectorAll("img"))) img.setAttribute("draggable", "false");
					})
					.catch((err) => logError("[overpowered-canvas] drawer: render", err));
				const kept = this.bodies.get(entry.text) ?? [];
				kept.push({ el: body, comp, ready });
				this.bodies.set(entry.text, kept);
				rendering.push(ready);
				drawn++;
			}
			this.wireEntry(row, entry);
		}
		dropPool();
		list.replaceChildren(out);
		// New entries' text is drawn a moment later (only theirs): the scroll is set again once it is there.
		list.scrollTop = scroll;
		logTrace("drawer: list drawn", `${shown.length} entries`, `${drawn} drawn, ${reused} kept`, `${Math.round(performance.now() - started)} ms`, `scroll ${Math.round(scroll)}`);
		return Promise.all(rendering).then(() => {
			if (this.list === list) list.scrollTop = scroll;
		});
	}

	async load(): Promise<void> {
		const file = this.noteFile();
		const { t, app } = this.ctx;
		const name = file?.basename ?? this.notePath().replace(/^.*\//, "").replace(/\.md$/, "");
		this.titleEl?.setText(this.isSection() ? name : `${name} ·`);
		if (this.titleEl) setTooltip(this.titleEl, this.isSection() ? t("drawer.sectionTip", { name }) : t("drawer.noteTip", { name }));
		this.panel?.toggleClass("is-note", !this.isSection());
		this.lines = file ? (await app.vault.cachedRead(file)).split("\n") : [];
		this.entries = drawerEntries(this.lines);
		for (const line of [...this.picked]) if (!this.entries.some((e) => e.line === line)) this.picked.delete(line);
		if (this.next !== null && !this.entries.some((e) => e.line === this.next)) this.next = null;
		// An entry just added below the insertion point becomes the point, and shows.
		const added = this.anchorNext === null ? null : this.entries.find((e) => e.line === this.anchorNext);
		this.anchorNext = null;
		if (added) this.anchor = this.keyOf(added);
		else if (this.anchor && !this.entries.some((e) => e.kind !== "gap" && this.keyOf(e) === this.anchor)) this.anchor = null;
		await this.renderList();
		const list = this.list;
		const row = added ? list?.querySelector<HTMLElement>(`.opc-drawer-entry[data-line="${added.line}"]`) : this.revealEnd ? ([...(list?.querySelectorAll<HTMLElement>(".opc-drawer-entry") ?? [])].pop() ?? null) : null;
		this.revealEnd = false;
		if (row && list && this.ctx.settings.follow) {
			// Only as far as needed to show it, without moving the page around the drawer.
			const lr = list.getBoundingClientRect();
			const rr = row.getBoundingClientRect();
			const before = list.scrollTop;
			if (rr.bottom > lr.bottom) list.scrollTop += rr.bottom - lr.bottom + 8;
			else if (rr.top < lr.top) list.scrollTop -= lr.top - rr.top + 8;
			logTrace("drawer: new entry shown", `scroll ${Math.round(before)} -> ${Math.round(list.scrollTop)}`);
		}
	}

	/** What a press on an entry drags: the picked entries (in their order) when it is one of them, else itself. */
	private dragged(entry: DrawerEntry): DrawerEntry[] {
		return this.picking && this.picked.has(entry.line) ? this.entries.filter((e) => e.kind !== "gap" && e.kind !== "heading" && this.picked.has(e.line)) : [entry];
	}

	private startDrag(entry: DrawerEntry, x: number, y: number, pointerId: number): void {
		const drag = noteBlocksHost.drag;
		if (!drag) return void new Notice(this.ctx.t("drawer.needsNoteBlocks"));
		const moving = this.dragged(entry);
		const texts = moving.map((e) => withoutHighlights(this.blockText(e)));
		// A quote with quotes under it (the reader's arrows) lands as a branch with its children.
		const counts = childCounts(this.entries);
		const tree = moving.some((e) => counts.has(e.line) && /#(page=\d+&|cfi=)/.test(e.text));
		drag(texts, x, y, pointerId, (where) => {
			if (where !== "canvas" && where !== "note" && where !== "view") return;
			this.s.markUsed(this.notePath(), texts);
			this.picked.clear();
			this.showNext(moving[moving.length - 1]!);
		}, { tree });
	}

	/**
	 * After an entry is placed: the next one not used yet stands out, and the list scrolls up only
	 * when it is out of sight (the entry dragged was at the bottom of a small drawer).
	 */
	private showNext(last: DrawerEntry): void {
		const used = this.s.usedSet(this.notePath());
		const after = this.entries.filter((e) => e.line > last.line && (e.kind === "item" || e.kind === "para") && !this.isUsed(e, used));
		this.next = after[0]?.line ?? null;
		this.last = last.line;
		void this.renderList().then(() => {
			if (this.next === null || !this.ctx.settings.follow) return;
			const row = this.list?.querySelector<HTMLElement>(`.opc-drawer-entry[data-line="${this.next}"]`);
			row?.scrollIntoView({ block: "nearest", behavior: "smooth" });
		});
	}

	private togglePick(entry: DrawerEntry, row: HTMLElement): void {
		if (this.picked.has(entry.line)) this.picked.delete(entry.line);
		else this.picked.add(entry.line);
		row.toggleClass("is-picked", this.picked.has(entry.line));
		this.renderActions();
	}

	private wireEntry(row: HTMLElement, entry: DrawerEntry): void {
		row.addEventListener("pointerdown", (e) => {
			this.s.touched(this);
			if (e.pointerType === "mouse" && e.button !== 0) return;
			// Links in an entry open as usual.
			if ((e.target as HTMLElement).closest("a")) return;
			const x0 = e.clientX;
			const y0 = e.clientY;
			// A finger holds a moment first (a finger that moves scrolls the list); the pen, like the
			// mouse, drags as soon as it moves (15 Dec 19:58).
			const touch = e.pointerType === "touch";
			let started = false;
			let timer = 0;
			const begin = (x: number, y: number) => {
				if (started || entry.kind === "heading") return;
				started = true;
				window.clearTimeout(timer);
				cleanup();
				this.startDrag(entry, x, y, e.pointerId);
			};
			const onMove = (ev: PointerEvent) => {
				if (ev.pointerId !== e.pointerId) return;
				const far = Math.hypot(ev.clientX - x0, ev.clientY - y0) > SLOP;
				// A finger that moves before the hold scrolls the list.
				if (far && touch) return cleanup();
				if (far) begin(ev.clientX, ev.clientY);
			};
			const onUp = (ev: PointerEvent) => {
				if (ev.pointerId !== e.pointerId) return;
				cleanup();
				if (started) return;
				if (this.picking) this.togglePick(entry, row);
				else if (Math.hypot(ev.clientX - x0, ev.clientY - y0) <= SLOP) this.toggleAnchor(entry);
			};
			const cleanup = () => {
				window.clearTimeout(timer);
				row.removeEventListener("pointermove", onMove);
				row.removeEventListener("pointerup", onUp);
				row.removeEventListener("pointercancel", cleanup);
			};
			row.addEventListener("pointermove", onMove);
			row.addEventListener("pointerup", onUp);
			row.addEventListener("pointercancel", cleanup);
			if (touch) timer = window.setTimeout(() => begin(x0, y0), HOLD_MS);
		});
		row.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			this.entryMenu(entry, e);
		});
		// The Apple Pencil on an entry must not scroll the list (it would take the drag away).
		row.addEventListener(
			"touchstart",
			(e) => {
				if (Array.from(e.touches).some((t) => (t as Touch & { touchType?: string }).touchType === "stylus")) e.preventDefault();
			},
			{ passive: false },
		);
	}

	private entryMenu(entry: DrawerEntry, e: MouseEvent): void {
		const { t } = this.ctx;
		const menu = new Menu();
		const gone = this.picking && this.picked.has(entry.line) ? this.entries.filter((x) => this.picked.has(x.line)) : [entry];
		menu.addItem((i) =>
			i
				.setTitle(t("drawer.spaceBelow"))
				.setIcon("between-horizontal-start")
				.onClick(() => void this.addSpace(gone)),
		);
		menu.addItem((i) =>
			i
				.setTitle(t("drawer.toggleUsed"))
				.setIcon("check")
				.onClick(() => this.toggleUsed(gone)),
		);
		menu.addItem((i) =>
			i
				.setTitle(t("drawer.remove"))
				.setIcon("trash-2")
				.onClick(() => void this.removeEntries(gone)),
		);
		menu.showAtMouseEvent(e);
	}

	private gapMenu(entry: DrawerEntry, e: MouseEvent): void {
		const menu = new Menu();
		menu.addItem((i) =>
			i
				.setTitle(this.ctx.t("drawer.removeSpace"))
				.setIcon("trash-2")
				.onClick(() => void this.removeEntries([entry])),
		);
		menu.showAtMouseEvent(e);
	}

	// ---- Changing the note ------------------------------------------------------------------

	private async edit(fn: (lines: string[]) => string[]): Promise<void> {
		const file = this.noteFile();
		if (!file) return;
		await this.ctx.app.vault.process(file, (data) => fn(data.split("\n")).join("\n"));
		this.picked.clear();
	}

	/** The whole text of an entry (short text mode), in a bigger panel beside the drawer; a tap anywhere else closes it. */
	private peek(entry: DrawerEntry, row: HTMLElement): void {
		const doc = row.doc;
		doc.querySelector(".opc-drawer-peek")?.remove();
		const box = doc.body.createDiv({ cls: "opc-drawer-peek" });
		const comp = new Component();
		comp.load();
		const body = box.createDiv({ cls: "opc-drawer-peek-text markdown-rendered" });
		void MarkdownRenderer.render(this.ctx.app, this.blockText(entry), body, this.notePath(), comp);
		const r = row.getBoundingClientRect();
		const w = Math.min(460, doc.win.innerWidth - 24);
		const left = r.left - w - 12 >= 8 ? r.left - w - 12 : Math.min(doc.win.innerWidth - w - 8, r.right + 12);
		box.setCssProps({ "--opc-peek-x": `${Math.max(8, left)}px`, "--opc-peek-y": `${Math.max(8, Math.min(r.top, doc.win.innerHeight - 240))}px`, "--opc-peek-w": `${w}px` });
		const close = () => {
			comp.unload();
			box.remove();
			doc.win.removeEventListener("pointerdown", outside, true);
		};
		const outside = (e: PointerEvent) => {
			if (!box.contains(e.target as Node)) close();
		};
		window.setTimeout(() => doc.win.addEventListener("pointerdown", outside, true), 0);
	}

	/** Closed: what is under it is hidden. Quotes from a book start closed, other entries open. */
	private isFolded(entry: DrawerEntry): boolean {
		return this.folds.get(entryKey(entry.text)) ?? /#(page=\d+&|cfi=)/.test(entry.text);
	}

	/**
	 * Removes the entries whose own text passes `test` (the reader takes back a highlight); returns
	 * how many. Only the entry's own lines go: the quotes under it move up a level and stay.
	 */
	async removeMatching(test: (text: string) => boolean): Promise<number> {
		const file = this.noteFile();
		if (!file) return 0;
		let n = 0;
		const taken: string[] = [];
		await this.ctx.app.vault.process(file, (data) => {
			let lines = data.split("\n");
			const gone = drawerEntries(lines).filter((e) => (e.kind === "item" || e.kind === "para") && test(e.kind === "item" ? e.text : (entryBlock(lines, e)?.text ?? e.text)));
			if (!gone.length) return data;
			for (const e of gone.sort((x, y) => y.line - x.line)) {
				const block = entryBlock(lines, e);
				if (!block) continue;
				const own = e.kind === "item" ? withoutOwn(lines, e) : null;
				if (own) {
					taken.unshift(lines[e.line]!);
					lines = own;
				} else {
					taken.unshift(lines.slice(block.from, block.to + 1).join("\n"));
					lines = withoutBlock(lines, block.from, block.to);
				}
				n++;
			}
			return lines.join("\n");
		});
		await this.keepRemoved(file.path, taken, "highlight taken back");
		return n;
	}

	/**
	 * The reader's arrows: the entry whose own line passes `child` goes under the one that passes
	 * `mother` (null: back to the top level). Returns 1 when it moved.
	 */
	async nest(child: (text: string) => boolean, mother: ((text: string) => boolean) | null): Promise<number> {
		const file = this.noteFile();
		if (!file) return 0;
		let n = 0;
		await this.ctx.app.vault.process(file, (data) => {
			const lines = data.split("\n");
			const entries = drawerEntries(lines);
			const c = entries.find((e) => e.kind === "item" && child(e.text));
			if (!c) return data;
			let out: string[] | null;
			if (mother) {
				const m = entries.find((e) => e.kind === "item" && e.line !== c.line && mother(e.text));
				out = m ? withNested(lines, c, m) : null;
			} else out = withUnnested(lines, c);
			if (!out) return data;
			n = 1;
			return out.join("\n");
		});
		if (n) logTrace("drawer: entry moved by an arrow", mother ? "under its mother" : "to the top level");
		return n;
	}

	/**
	 * Every entry that leaves the drawer is kept, so it can be put back (16 Dec: entries he had
	 * placed were gone). Placing an entry never removes it: it is only marked as used.
	 */
	private async keepRemoved(path: string, blocks: readonly string[], why: string): Promise<void> {
		if (!blocks.length) return;
		const trash = { ...this.ctx.settings.trash, [path]: [...(this.ctx.settings.trash[path] ?? []), ...blocks].slice(-TRASH_MAX) };
		await this.ctx.updateSettings({ trash });
		logTrace("drawer: entries removed", `${blocks.length}`, why, "kept to put back");
	}

	/** Puts removed entries back at the end of the drawer's note. */
	private async restoreRemoved(indexes: readonly number[]): Promise<void> {
		const file = await this.ensureNote();
		if (!file) return;
		const kept = this.ctx.settings.trash[file.path] ?? [];
		const back = [...new Set(indexes)].sort((a, b) => a - b).map((i) => kept[i]).filter((x): x is string => typeof x === "string");
		if (!back.length) return;
		await this.ctx.app.vault.process(file, (data) => {
			const body = data.replace(/\s+$/, "");
			// Each block was a whole entry: back at the top level, as it was written.
			const blocks = back.map((b) => {
				const lines = b.split("\n");
				const indent = /^[ \t]*/.exec(lines[0] ?? "")![0].length;
				return lines.map((l) => l.slice(Math.min(indent, /^[ \t]*/.exec(l)![0].length))).join("\n");
			});
			return `${body ? `${body}\n` : ""}${blocks.join("\n")}\n`;
		});
		const left = kept.filter((_, i) => !indexes.includes(i));
		await this.ctx.updateSettings({ trash: { ...this.ctx.settings.trash, [file.path]: left } });
		logTrace("drawer: entries put back", `${back.length}`);
		new Notice(this.ctx.t("drawer.trash.done", { count: back.length }));
	}

	private openRestore(): void {
		new RestoreModal(this.ctx.app, this.ctx.t, () => this.ctx.settings.trash[this.notePath()] ?? [], (indexes) => this.restoreRemoved(indexes)).open();
	}

	private removeEntries(gone: DrawerEntry[], why = "removed by hand"): Promise<void> {
		if (!gone.length) return Promise.resolve();
		const taken: string[] = [];
		const path = this.notePath();
		return this.edit((lines) => {
			let out = lines;
			// From the bottom up, so earlier lines keep their numbers.
			for (const e of [...gone].sort((a, b) => b.line - a.line)) {
				if (e.kind === "gap") {
					out = withoutGap(out, e.line);
					continue;
				}
				const block = entryBlock(out, e);
				if (!block) continue;
				taken.unshift(out.slice(block.from, block.to + 1).join("\n"));
				out = withoutBlock(out, block.from, block.to);
			}
			return out;
		}).then(() => this.keepRemoved(path, taken, why));
	}

	/** A space below each entry (two blank lines), to keep groups of quotes apart. */
	private addSpace(after: DrawerEntry[]): Promise<void> {
		return this.edit((lines) => {
			let out = lines;
			for (const e of [...after].sort((a, b) => b.line - a.line)) {
				if (e.kind === "gap") continue;
				const block = entryBlock(out, e);
				out = withGapAfter(out, block ? block.to : e.line);
			}
			return out;
		});
	}

	private toggleUsed(entries: DrawerEntry[]): void {
		const path = this.notePath();
		const used = this.s.usedSet(path);
		const keys = entries.filter((e) => e.kind === "item" || e.kind === "para").map((e) => entryKey(withoutHighlights(this.blockText(e))));
		const all = keys.every((k) => used.has(k));
		for (const k of keys) {
			if (all) used.delete(k);
			else used.add(k);
		}
		void this.ctx.updateSettings({ used: { ...this.ctx.settings.used, [path]: [...used] } }).then(() => {
			this.picked.clear();
			void this.renderList();
		});
	}

	/** Removes the used entries, after asking: placing an entry only marks it, it never removes it. */
	private removeUsed(): void {
		const { t } = this.ctx;
		const used = this.s.usedSet(this.notePath());
		const gone = this.entries.filter((e) => this.isUsed(e, used));
		if (!gone.length) return void new Notice(t("drawer.removeUsed.none"));
		new ConfirmModal(this.ctx.app, t("drawer.removeUsed"), t("drawer.removeUsed.ask", { count: gone.length }), t("drawer.removeUsed.go"), t("drawer.empty.cancel"), () => void this.removeEntries(gone, "used entries removed")).open();
	}

	/** Adds a block at the end of the note (as a bullet: a list keeps its own bullets). */
	/** `once`: not when the note already ends with this text (PDF++'s own paste got there first). */
	add(text: string, once = false): void {
		void (async () => {
			const file = await this.ensureNote();
			if (!file) return void new Notice(this.ctx.t("drawer.noNote"));
			const own = text.replace(/\s+$/, "").split("\n");
			const bullet = /^[ \t]*([-+*]|\d{1,9}[.)])[ \t]/.test(own[0] ?? "") ? own.join("\n") : own.map((l, i) => (i === 0 ? `- ${l}` : `  ${l}`)).join("\n");
			const quote = own.join("\n").trim();
			let below = false;
			let where: "end" | "below" | "skipped" = "below";
			await this.ctx.app.vault.process(file, (data) => {
				let body = data.replace(/\s+$/, "");
				const pasted = once && !!quote && body.endsWith(quote);
				const lines = body ? body.split("\n") : [];
				const at = this.anchor ? this.anchorBlock(lines) : null;
				if (!at) {
					where = pasted ? "skipped" : "end";
					if (pasted) return data;
					return body ? `${body}\n${bullet}\n` : `${bullet}\n`;
				}
				// Below the insertion point. PDF++'s own paste at the end (if it got there) moves here.
				if (pasted) {
					const cut = lines.length - quote.split("\n").length;
					const last = lines[cut] ?? "";
					if (cut > at.to && last.includes(quote.split("\n")[0]!)) body = lines.slice(0, cut).join("\n").replace(/\s+$/, "");
				}
				const out = withEntryAfter(body ? body.split("\n") : [], at.from, at.to, own.join("\n"));
				this.anchorNext = out.line;
				below = true;
				return `${out.lines.join("\n").replace(/\s+$/, "")}\n`;
			});
			this.ctx.events.emit("drawer-entry-added", once ? "pdf" : "drop", where);
			if (!this.isShown() || this.place.collapsed) new Notice(this.ctx.t("drawer.added"));
			// The new entry at the bottom shows once the list is drawn again (load, on the note's change):
			// the list only scrolls down to it when it is out of sight, never up and down.
			else if (!below) this.revealEnd = true;
		})().catch((e) => logError("[overpowered-canvas] drawer: add", e));
	}

	/** The lines of the entry that is the insertion point (a heading: its own line), if it is still there. */
	private anchorBlock(lines: readonly string[]): { from: number; to: number } | null {
		const entry = drawerEntries(lines).find((e) => e.kind !== "gap" && this.keyOf(e, lines) === this.anchor);
		if (!entry) return null;
		if (entry.kind === "heading") return { from: entry.line, to: entry.line };
		const block = entryBlock(lines, entry);
		return block ? { from: block.from, to: block.to } : null;
	}

	private keyOf(entry: DrawerEntry, lines: readonly string[] = this.lines): string {
		return entryKey(withoutHighlights(entry.kind === "heading" ? entry.text : (entryBlock(lines, entry)?.text ?? entry.text)));
	}

	/** A tap on an entry: what comes in goes below it from now on; a tap on it again: back to the end. */
	private toggleAnchor(entry: DrawerEntry): void {
		const key = this.keyOf(entry);
		this.anchor = this.anchor === key ? null : key;
		new Notice(this.ctx.t(this.anchor ? "drawer.anchorOn" : "drawer.anchorOff"));
		void this.renderList();
	}

	show(path: string): void {
		void this.s.setNote(this.index, path).then(() => {
			this.open();
			this.next = null;
			this.anchor = null;
			void this.load();
		});
	}

	empty(): void {
		const { app, t, settings } = this.ctx;
		const file = this.noteFile();
		const section = this.isSection();
		const path = this.notePath();
		new EmptyModal(app, t, section, file?.basename ?? "", (deleteNote) => {
			void (async () => {
				const used = { ...settings.used };
				delete used[path];
				await this.ctx.updateSettings({ used });
				if (deleteNote) {
					// Into the system or Obsidian trash, as set in Obsidian: never gone for good here.
					await this.s.setNote(this.index, "");
					if (file) await app.fileManager.trashFile(file);
				} else if (section && file) {
					// Every entry stays in "Removed entries", to put back.
					const lines = (await app.vault.read(file)).split("\n");
					const blocks = drawerEntries(lines)
						.filter((e) => e.kind === "item" || e.kind === "para")
						.map((e) => entryBlock(lines, e))
						.filter((b): b is NonNullable<typeof b> => !!b)
						.map((b) => lines.slice(b.from, b.to + 1).join("\n"));
					await app.vault.modify(file, "");
					await this.keepRemoved(path, blocks, "drawer emptied");
				} else await this.s.setNote(this.index, "");
				this.picked.clear();
				this.next = null;
				await this.load();
			})().catch((e) => logError("[overpowered-canvas] drawer: empty", e));
		}).open();
	}

	private newSection(): void {
		const { app, t } = this.ctx;
		new TextPromptModal(app, t, { title: t("drawer.newSection"), placeholder: t("drawer.sectionName") }, (name) => {
			const clean = name.replace(/[\\/:*?"<>|#^[\]]/g, " ").trim();
			if (!clean) return;
			const path = this.s.sectionPath(clean);
			void (async () => {
				if (!app.vault.getFileByPath(path)) {
					const folder = this.s.sectionsFolder();
					if (!app.vault.getFolderByPath(folder)) await app.vault.createFolder(folder);
					await app.vault.create(path, "");
				}
				this.show(path);
			})().catch((e) => logError("[overpowered-canvas] drawer: new section", e));
		}).open();
	}

	/** The sections, and what else the drawer can show. */
	private sectionMenu(e: MouseEvent): void {
		const { app, t } = this.ctx;
		const menu = new Menu();
		const current = this.notePath();
		const sections = this.s.sections();
		if (!sections.some((f) => f.path === this.s.firstSection())) sections.unshift({ path: this.s.firstSection(), basename: FIRST_SECTION } as TFile);
		for (const f of sections)
			menu.addItem((i) =>
				i
					.setTitle(f.basename)
					.setIcon("archive")
					.setChecked(f.path === current)
					.onClick(() => this.show(f.path)),
			);
		menu.addItem((i) =>
			i
				.setTitle(t("drawer.newSection"))
				.setIcon("plus")
				.onClick(() => this.newSection()),
		);
		menu.addSeparator();
		menu.addItem((i) =>
			i
				.setTitle(t("drawer.findNote"))
				.setIcon("file-search")
				.onClick(() => new NoteSuggest(app, t("drawer.findNote"), (f) => this.show(f.path)).open()),
		);
		const active = app.workspace.getActiveFile();
		if (active && active.extension === "md" && active.path !== current)
			menu.addItem((i) =>
				i
					.setTitle(t("drawer.putNote", { name: active.basename }))
					.setIcon("file-input")
					.onClick(() => this.show(active.path)),
			);
		menu.addItem((i) =>
			i
				.setTitle(t("drawer.openNote"))
				.setIcon("file-text")
				.onClick(() => {
					void this.ensureNote().then((f) => f && app.workspace.getLeaf("split").openFile(f));
				}),
		);
		menu.showAtMouseEvent(e);
	}

	private renderActions(): void {
		const bar = this.actions;
		if (!bar) return;
		bar.empty();
		bar.toggle(this.picking);
		if (!this.picking) return;
		const { t } = this.ctx;
		const gone = () => this.entries.filter((x) => this.picked.has(x.line));
		bar.createSpan({ cls: "opc-drawer-count", text: t("drawer.pickedCount", { count: this.picked.size }) });
		const act = (icon: string, label: string, run: () => void) => {
			const b = this.button(bar, icon, label, run);
			b.toggleClass("is-disabled", !this.picked.size);
		};
		act("between-horizontal-start", t("drawer.spaceBelow"), () => void this.addSpace(gone()));
		act("check", t("drawer.toggleUsed"), () => this.toggleUsed(gone()));
		act("trash-2", t("drawer.removePicked", { count: this.picked.size }), () => void this.removeEntries(gone()));
	}

	// ---- The panel --------------------------------------------------------------------------

	private button(parent: HTMLElement, icon: string, label: string, onClick: (e: MouseEvent) => void): HTMLElement {
		const b = parent.createEl("button", { cls: "clickable-icon opc-drawer-button", attr: { "aria-label": label } });
		setIcon(b, icon);
		setTooltip(b, label);
		b.addEventListener("click", (e) => {
			e.stopPropagation();
			this.s.touched(this);
			onClick(e);
		});
		return b;
	}

	private build(): void {
		const { t, app } = this.ctx;
		const doc = activeDocument;
		const panel = doc.body.createDiv({ cls: "opc-drawer" });
		this.panel = panel;
		panel.addEventListener("pointerdown", () => this.s.touched(this), true);
		const head = panel.createDiv({ cls: "opc-drawer-head" });
		const grip = head.createDiv({ cls: "opc-drawer-grip" });
		setIcon(grip.createSpan({ cls: "opc-drawer-icon" }), "archive");
		// The title is the section menu: tap it to switch section or note.
		const title = grip.createEl("button", { cls: "opc-drawer-title" });
		this.titleEl = title;
		// Pressed and dragged, the title moves the drawer like the rest of its bar (11 Dec: it is most
		// of the bar, so the drawer could hardly be moved); only a tap opens the section menu.
		title.addEventListener("click", (e) => {
			e.stopPropagation();
			if (this.gripMoved) {
				this.gripMoved = false;
				return;
			}
			this.sectionMenu(e);
		});
		setIcon(grip.createSpan({ cls: "opc-drawer-caret" }), "chevron-down");
		this.button(head, "panel-right-close", t("drawer.collapse"), () => {
			this.place.collapsed = true;
			this.applyPlace();
		});
		if (this.index === 0)
			this.button(head, "panel-right", t("drawer.dock.button"), (e) => {
				const menu = new Menu();
				const pick = (dock: DrawerSettings["dock"], label: string, icon: string) =>
					menu.addItem((i) =>
						i
							.setTitle(label)
							.setIcon(icon)
							.setChecked(this.ctx.settings.dock === dock)
							.onClick(() => void this.ctx.updateSettings({ dock }).then(() => this.s.placeAll())),
					);
				pick("float", t("drawer.dock.float"), "picture-in-picture-2");
				pick("left", t("drawer.dock.left"), "panel-left");
				pick("right", t("drawer.dock.right"), "panel-right");
				menu.showAtMouseEvent(e);
			});
		this.button(head, "x", t("drawer.close"), () => this.close());
		// Everything the drawer does, on buttons (no menus to look for).
		const tools = panel.createDiv({ cls: "opc-drawer-tools" });
		this.button(tools, "plus", t("drawer.newSection"), () => this.newSection());
		this.button(tools, "file-search", t("drawer.findNote"), () => new NoteSuggest(app, t("drawer.findNote"), (f) => this.show(f.path)).open());
		this.pickBtn = this.button(tools, "list-checks", t("drawer.pick"), () => {
			this.picking = !this.picking;
			if (!this.picking) this.picked.clear();
			this.pickBtn?.toggleClass("is-active", this.picking);
			panel.toggleClass("is-picking", this.picking);
			void this.renderList();
		});
		const follow = this.button(tools, "locate-fixed", t("drawer.follow"), () => {
			void this.ctx.updateSettings({ follow: !this.ctx.settings.follow }).then(() => {
				follow.toggleClass("is-active", this.ctx.settings.follow);
				new Notice(this.ctx.settings.follow ? t("drawer.followOn") : t("drawer.followOff"));
			});
		});
		follow.toggleClass("is-active", this.ctx.settings.follow);
		const brief = this.button(tools, "align-left", t("drawer.brief"), () => {
			void this.ctx.updateSettings({ brief: !this.ctx.settings.brief }).then(() => {
				brief.toggleClass("is-active", this.ctx.settings.brief);
				void this.renderList();
			});
		});
		brief.toggleClass("is-active", this.ctx.settings.brief);
		this.button(tools, "eraser", t("drawer.removeUsed"), () => this.removeUsed());
		this.button(tools, "archive-restore", t("drawer.trash.title"), () => this.openRestore());
		this.button(tools, "archive-x", t("drawer.empty.title"), () => this.empty());
		const capture = this.button(tools, "highlighter", t("drawer.capture"), () => {
			void this.ctx.updateSettings({ capture: !this.ctx.settings.capture }).then(() => {
				capture.toggleClass("is-active", this.ctx.settings.capture);
				new Notice(this.ctx.settings.capture ? t("drawer.captureOn") : t("drawer.captureOff"));
			});
		});
		capture.toggleClass("is-active", this.ctx.settings.capture);
		const textBy = (d: number) => {
			const v = Math.min(TEXT_MAX, Math.max(TEXT_MIN, this.ctx.settings.textSize + d));
			void this.ctx.updateSettings({ textSize: v }).then(() => this.s.placeAll());
		};
		const row = this.button(tools, "arrow-right-left", t("drawer.horizontal"), () => {
			void this.ctx.updateSettings({ horizontal: !this.ctx.settings.horizontal }).then(() => {
				row.toggleClass("is-active", this.ctx.settings.horizontal);
				this.s.placeAll();
			});
		});
		row.toggleClass("is-active", this.ctx.settings.horizontal);
		this.button(tools, "a-arrow-down", t("drawer.textSmaller"), () => textBy(-10));
		this.button(tools, "a-arrow-up", t("drawer.textBigger"), () => textBy(10));
		tools.createDiv({ cls: "opc-drawer-spacer" });
		this.button(tools, "copy-plus", t("drawer.newDrawer"), () => this.s.newDrawer());
		this.actions = panel.createDiv({ cls: "opc-drawer-actions" });
		this.actions.hide();
		const search = panel.createDiv({ cls: "opc-drawer-search" });
		const input = search.createEl("input", { attr: { type: "search", placeholder: t("drawer.search"), dir: "auto" } });
		input.addEventListener("input", () => {
			this.query = input.value;
			void this.renderList();
		});
		this.chips = panel.createDiv({ cls: "opc-drawer-chips" });
		const listWrap = panel.createDiv({ cls: "opc-drawer-listwrap" });
		this.list = listWrap.createDiv({ cls: "opc-drawer-list" });
		// A plain scroll bar beside the list: with the pen an entry is taken at once, so the list
		// scrolls from here without taking any entry (15 Dec).
		this.scrollRail(listWrap, this.list);
		// Links in entries (a PDF++ quote's page link) open like in a note.
		this.list.addEventListener("click", (e) => {
			const a = (e.target as HTMLElement).closest<HTMLAnchorElement>("a.internal-link");
			if (!a) return;
			e.preventDefault();
			const href = a.dataset.href ?? a.getAttribute("href") ?? "";
			if (href) void app.workspace.openLinkText(href, this.notePath(), Keymap.isModEvent(e));
		});
		const resize = panel.createDiv({ cls: "opc-drawer-resize", attr: { "aria-label": t("drawer.resize") } });
		// Move by the title bar, resize by the corner.
		// A column's inner edge sets its width.
		const edge = panel.createDiv({ cls: "opc-drawer-dock-edge", attr: { "aria-label": t("drawer.resize") } });
		edge.addEventListener("pointerdown", (e) => {
			const dock = this.docked();
			if (!dock) return;
			e.preventDefault();
			e.stopPropagation();
			const start = this.ctx.settings.dockWidth;
			let w = start;
			this.follow(e, (dx) => {
				w = Math.min(DOCK_MAX, Math.max(DOCK_MIN, start + (dock === "right" ? -dx : dx)));
				activeDocument.body.style.setProperty("--opc-drawer-dock-w", `${w}px`);
			});
			const done = () => {
				activeDocument.removeEventListener("pointerup", done, true);
				activeDocument.removeEventListener("pointercancel", done, true);
				if (w !== start) void this.ctx.updateSettings({ dockWidth: w }).then(() => this.s.placeAll());
			};
			activeDocument.addEventListener("pointerup", done, true);
			activeDocument.addEventListener("pointercancel", done, true);
		});
		grip.addEventListener("pointerdown", (e) => {
			this.gripMoved = false;
			if (this.docked()) return;
			const start = { ...this.place };
			e.preventDefault();
			this.follow(e, (dx, dy) => {
				if (!this.gripMoved && Math.hypot(dx, dy) < 5) return;
				this.gripMoved = true;
				this.place.x = start.x + dx;
				this.place.y = start.y + dy;
				this.applyPlace();
			});
		});
		resize.addEventListener("pointerdown", (e) => {
			const start = { ...this.place };
			e.preventDefault();
			e.stopPropagation();
			this.follow(e, (dx, dy) => {
				this.place.w = start.w + dx;
				this.place.h = start.h + dy;
				this.applyPlace();
			});
		});
		const tab = doc.body.createDiv({ cls: "opc-drawer-tab", attr: { "aria-label": t("drawer.expand") } });
		this.tab = tab;
		setIcon(tab, "archive");
		if (this.index) tab.createSpan({ cls: "opc-drawer-tab-n", text: String(this.index + 1) });
		tab.addEventListener("click", () => {
			this.place.collapsed = false;
			this.applyPlace();
		});
	}

	open(): void {
		if (!this.panel) this.build();
		this.place.open = true;
		this.place.collapsed = false;
		this.applyPlace();
		this.s.touched(this);
		void this.load();
	}

	close(): void {
		if (this.index > 0) return this.s.removeDrawer(this.index);
		this.place.open = false;
		this.applyPlace();
		this.s.touched(this);
	}

	/** Takes the panel away (an extra drawer closed, or the module turned off). */
	destroy(forget: boolean): void {
		if (this.index === 0) activeDocument.body.removeClass("opc-drawer-docked-left", "opc-drawer-docked-right");
		this.component?.unload();
		this.railStop?.();
		this.railStop = null;
		for (const l of this.bodies.values()) for (const b of l) b.comp.unload();
		this.bodies.clear();
		this.panel?.remove();
		this.tab?.remove();
		this.panel = null;
		this.tab = null;
		if (forget) savePlace(this.index, null);
	}

	isOver(x: number, y: number): boolean {
		for (const el of [this.panel, this.tab]) {
			if (!el || !el.isShown()) continue;
			const r = el.getBoundingClientRect();
			if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return true;
		}
		return false;
	}
}

/** PDF++'s settings, when it is installed and on (its in-memory settings object). */
interface PdfPlus {
	settings?: { autoPaste?: boolean; colors?: Record<string, string> };
}

export const drawerModule = defineModule<DrawerSettings>({
	id: "drawer",
	name: "drawer.name",
	description: "drawer.desc",
	group: "extension",
	defaultEnabled: true,
	defaultSettings: DEFAULTS,
	sanitizeSettings: (raw) => {
		const r = (raw ?? {}) as Partial<DrawerSettings> & { note?: unknown };
		const used: Record<string, string[]> = {};
		if (r.used && typeof r.used === "object")
			for (const [k, v] of Object.entries(r.used)) if (Array.isArray(v)) used[k] = v.filter((x): x is string => typeof x === "string").slice(-2000);
		// Before several drawers there was one note.
		const notes = Array.isArray(r.notes) ? r.notes.map((n) => (typeof n === "string" ? n : "")).slice(0, MAX_DRAWERS) : [typeof r.note === "string" ? r.note : ""];
		const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.round(Math.min(hi, Math.max(lo, v))) : d);
		return {
			notes: notes.length ? notes : [""],
			used,
			capture: r.capture !== false,
			dock: r.dock === "left" || r.dock === "right" ? r.dock : "float",
			dockWidth: num(r.dockWidth, DOCK_MIN, DOCK_MAX, DEFAULTS.dockWidth),
			textSize: num(r.textSize, TEXT_MIN, TEXT_MAX, DEFAULTS.textSize),
			follow: r.follow !== false,
			horizontal: r.horizontal === true,
			brief: r.brief === true,
			entryWidth: num(r.entryWidth, ENTRY_W_MIN, ENTRY_W_MAX, DEFAULTS.entryWidth),
			trash: Object.fromEntries(
				Object.entries((r.trash && typeof r.trash === "object" ? r.trash : {}) as Record<string, unknown>)
					.filter((e): e is [string, unknown[]] => Array.isArray(e[1]))
					.map(([k, v]) => [k, v.filter((x): x is string => typeof x === "string").slice(-TRASH_MAX)]),
			),
		};
	},


	renderSettings(el, ctx) {
		const t = ctx.t;
		new Setting(el)
			.setName(t("drawer.dock.name"))
			.setDesc(t("drawer.dock.desc"))
			.addDropdown((d) =>
				d
					.addOption("float", t("drawer.dock.float"))
					.addOption("left", t("drawer.dock.left"))
					.addOption("right", t("drawer.dock.right"))
					.setValue(ctx.settings.dock)
					.onChange((v) => void ctx.updateSettings({ dock: v === "left" || v === "right" ? v : "float" })),
			);
		new Setting(el)
			.setName(t("drawer.dockWidth.name"))
			.setDesc(t("drawer.dockWidth.desc"))
			.addSlider((x) => x.setLimits(DOCK_MIN, DOCK_MAX, 10).setValue(ctx.settings.dockWidth).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ dockWidth: v })));
		new Setting(el)
			.setName(t("drawer.horizontal"))
			.setDesc(t("drawer.horizontal.desc"))
			.addToggle((x) => x.setValue(ctx.settings.horizontal).onChange((v) => void ctx.updateSettings({ horizontal: v })));
		new Setting(el)
			.setName(t("drawer.entryWidth.name"))
			.setDesc(t("drawer.entryWidth.desc"))
			.addSlider((x) => x.setLimits(ENTRY_W_MIN, ENTRY_W_MAX, 10).setValue(ctx.settings.entryWidth).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ entryWidth: v })));
		new Setting(el)
			.setName(t("drawer.textSize.name"))
			.setDesc(t("drawer.textSize.desc"))
			.addSlider((x) => x.setLimits(TEXT_MIN, TEXT_MAX, 10).setValue(ctx.settings.textSize).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ textSize: v })));
	},
	enable(ctx) {
		const { app, t } = ctx;
		const panels: DrawerPanel[] = [];
		let last: DrawerPanel | null = null;

		const dataFolder = () => normalizePath(ctx.filesFolder() || DEFAULT_FILES_FOLDER);
		const sectionsFolder = () => normalizePath(`${dataFolder()}/${SECTIONS}`);
		const sectionPath = (name: string) => normalizePath(`${sectionsFolder()}/${name}.md`);
		const pdfPlus = (): PdfPlus | null => ((app as unknown as { plugins?: { plugins?: Record<string, PdfPlus> } }).plugins?.plugins?.["pdf-plus"] ?? null);

		ctx.onSettingsChange((next, prev) => {
			if (next.dock !== prev.dock || next.dockWidth !== prev.dockWidth || next.textSize !== prev.textSize || next.horizontal !== prev.horizontal || next.entryWidth !== prev.entryWidth) for (const p of panels) p.applyPlace();
		});
		const shared: Shared = {
			ctx,
			placeAll: () => {
				for (const p of panels) p.applyPlace();
			},
			sectionsFolder,
			sectionPath,
			sections: () => {
				const folder = app.vault.getFolderByPath(sectionsFolder());
				return (folder?.children ?? []).filter((f): f is TFile => f instanceof TFile && f.extension === "md").sort((a, b) => a.basename.localeCompare(b.basename));
			},
			isSection: (path) => path.startsWith(`${sectionsFolder()}/`),
			firstSection: () => sectionPath(FIRST_SECTION),
			usedSet: (path) => new Set(ctx.settings.used[path] ?? []),
			markUsed: (path, texts) => {
				const next = new Set(ctx.settings.used[path] ?? []);
				for (const text of texts) next.add(entryKey(text));
				void ctx.updateSettings({ used: { ...ctx.settings.used, [path]: [...next] } }).then(() => {
					for (const p of panels) if (p.notePath() === path) p.renderList();
				});
			},
			setNote: async (index, path) => {
				const notes = [...ctx.settings.notes];
				notes[index] = path === shared.firstSection() ? "" : path;
				await ctx.updateSettings({ notes });
			},
			touched: (panel) => {
				last = panel;
				syncCapture();
			},
			openDrawer: (index) => panels[index]?.open(),
			newDrawer: () => {
				if (panels.length >= MAX_DRAWERS) return void new Notice(t("drawer.tooMany", { count: MAX_DRAWERS }));
				const notes = [...ctx.settings.notes, ""];
				void ctx.updateSettings({ notes }).then(() => {
					const panel = new DrawerPanel(shared, panels.length);
					panels.push(panel);
					panel.open();
				});
			},
			removeDrawer: (index) => {
				const gone = panels[index];
				if (!gone || index === 0) return;
				gone.destroy(true);
				panels.splice(index, 1);
				// The drawers after it move up one place (their places and notes with them).
				for (let i = index; i < panels.length; i++) {
					savePlace(i + 1, null);
					panels[i]!.index = i;
					panels[i]!.applyPlace();
				}
				const notes = ctx.settings.notes.filter((_, i) => i !== index);
				if (last === gone) last = panels[0] ?? null;
				void ctx.updateSettings({ notes }).then(syncCapture);
			},
			colors: () => pdfPlus()?.settings?.colors,
		};

		/** The drawer that takes what arrives: the one under the point, else the one used last, else the first open one. */
		const target = (x?: number, y?: number): DrawerPanel | null => {
			if (x !== undefined && y !== undefined) {
				const over = panels.find((p) => p.isOver(x, y));
				if (over) return over;
			}
			if (last?.isShown()) return last;
			return panels.find((p) => p.isShown()) ?? null;
		};

		// ---- PDF++: what is copied from a PDF goes into the drawer while one is open --------------
		// PDF++ copies a link to the selection (its "auto copy" or a copy command). While a drawer
		// is open, that copy is added to the drawer, and PDF++'s own auto-paste into a note pauses,
		// so the quote lands once; it comes back as soon as no drawer is open.
		let pausedAutoPaste = false;
		const syncCapture = () => {
			const settings = pdfPlus()?.settings;
			if (!settings) return;
			const capturing = ctx.settings.capture && panels.some((p) => p.isShown());
			if (capturing && settings.autoPaste) {
				settings.autoPaste = false;
				pausedAutoPaste = true;
			} else if (!capturing && pausedAutoPaste) {
				settings.autoPaste = true;
				pausedAutoPaste = false;
			}
		};
		const clipboard = navigator.clipboard as Clipboard | undefined;
		const writeText = clipboard?.writeText?.bind(clipboard);
		if (clipboard && writeText) {
			// PDF++ can copy the same selection several times in a row (on a tablet, while the
			// selection's handles move it copies again and again): entries came in two or three
			// times. Only the last copy of a burst goes in, and never the same quote twice in a row.
			let burst = 0;
			let lastQuote = { text: "", at: 0 };
			const commit = (text: string) => {
				burst = 0;
				const now = Date.now();
				if (text === lastQuote.text && now - lastQuote.at < CAPTURE_REPEAT_MS) return;
				const into = target();
				if (!into) return;
				lastQuote = { text, at: now };
				syncCapture();
				into.add(text, true);
			};
			const wrapped = (text: string): Promise<void> => {
				const result = writeText(text);
				try {
					if (ctx.settings.capture && pdfPlus() && isPdfCopy(text) && target()) {
						syncCapture();
						const quote = text.replace(/\s+$/, "");
						if (burst) window.clearTimeout(burst);
						burst = window.setTimeout(() => commit(quote), CAPTURE_SETTLE_MS);
					}
				} catch (e) {
					logError("[overpowered-canvas] drawer: capture", e);
				}
				return result;
			};
			clipboard.writeText = wrapped;
			ctx.register(() => {
				if (burst) window.clearTimeout(burst);
				if (clipboard.writeText === wrapped) clipboard.writeText = writeText;
			});
		}

		// ---- Hosting --------------------------------------------------------------------------

		const toggle = () => {
			const main = panels[0]!;
			if (main.isShown() && !main.place.collapsed) main.close();
			else main.open();
		};
		drawerHost.available = true;
		drawerHost.isOpen = () => panels.some((p) => p.isShown());
		drawerHost.isOver = (x, y) => panels.some((p) => p.isOver(x, y));
		drawerHost.add = (text, x, y) => (target(x, y) ?? panels[0]!).add(text);
		drawerHost.toggle = toggle;
		drawerHost.removeMatching = async (test) => {
			let n = 0;
			const seen = new Set<string>();
			for (const p of panels) {
				const path = p.notePath();
				if (seen.has(path)) continue;
				seen.add(path);
				n += await p.removeMatching(test);
			}
			return n;
		};
		drawerHost.nest = async (child, mother) => {
			let n = 0;
			const seen = new Set<string>();
			for (const p of panels) {
				const path = p.notePath();
				if (seen.has(path)) continue;
				seen.add(path);
				n += await p.nest(child, mother);
			}
			return n;
		};
		ctx.register(() => {
			drawerHost.available = false;
			drawerHost.isOpen = () => false;
			drawerHost.isOver = () => false;
			drawerHost.add = () => {};
			drawerHost.toggle = () => {};
			drawerHost.removeMatching = async () => 0;
			drawerHost.nest = async () => 0;
			if (pausedAutoPaste) {
				const settings = pdfPlus()?.settings;
				if (settings) settings.autoPaste = true;
			}
			for (const p of panels) p.destroy(false);
		});

		const reloadFor = (path: string) => {
			for (const p of panels) if (p.panel && p.notePath() === path) void p.load();
		};
		// A note changed (here, in another pane, by sync): show it again.
		ctx.registerEvent(app.vault.on("modify", (f) => reloadFor(f.path)));
		ctx.registerEvent(
			app.vault.on("rename", (f, old) => {
				const notes = ctx.settings.notes.map((n) => (n === old ? f.path : n));
				const used = { ...ctx.settings.used };
				if (used[old]) {
					used[f.path] = used[old]!;
					delete used[old];
				}
				void ctx.updateSettings({ notes, used }).then(() => reloadFor(f.path));
			}),
		);
		ctx.registerEvent(
			app.vault.on("delete", (f) => {
				if (!ctx.settings.notes.includes(f.path)) return;
				void ctx.updateSettings({ notes: ctx.settings.notes.map((n) => (n === f.path ? "" : n)) }).then(() => {
					for (const p of panels) if (p.panel) void p.load();
				});
			}),
		);
		ctx.registerEvent(
			app.workspace.on("file-menu", (menu, file) => {
				if (!(file instanceof TFile) || file.extension !== "md") return;
				menu.addItem((i) =>
					i
						.setTitle(t("drawer.putInDrawer"))
						.setIcon("archive")
						.onClick(() => (target() ?? panels[0]!).show(file.path)),
				);
			}),
		);
		ctx.registerDomEvent(window, "resize", () => {
			for (const p of panels) if (p.panel) p.applyPlace();
		});

		// A button in each canvas's side controls.
		ctx.onCanvas((canvas) => {
			const group = canvas.wrapperEl.querySelector(".canvas-controls")?.createDiv({ cls: "canvas-control-group mod-raised opc-drawer-control" });
			if (!group) return;
			// Turned on after the reader: still above its button for the saved windows.
			group.parentElement?.querySelector(`:scope > .${WINDOWS_CONTROL}`)?.before(group);
			const item = group.createDiv({ cls: "canvas-control-item", attr: { "aria-label": t("drawer.toggle") } });
			setIcon(item, "archive");
			setTooltip(item, t("drawer.toggle"), { placement: "left" });
			item.addEventListener("click", toggle);
			return () => group.remove();
		});

		ctx.addRibbonIcon("archive", t("drawer.toggle"), toggle);
		ctx.addCommand({ id: "toggle", name: t("drawer.toggle"), icon: "archive", callback: toggle });
		ctx.addCommand({ id: "new", name: t("drawer.newDrawer"), icon: "copy-plus", callback: () => shared.newDrawer() });
		ctx.addCommand({
			id: "put-note",
			name: t("drawer.putInDrawer"),
			icon: "file-input",
			checkCallback: (checking) => {
				const file = app.workspace.getActiveFile();
				if (!file || file.extension !== "md") return false;
				if (!checking) (target() ?? panels[0]!).show(file.path);
				return true;
			},
		});
		ctx.addCommand({
			id: "empty",
			name: t("drawer.empty.title"),
			icon: "archive-x",
			callback: () => {
				const panel = target() ?? panels[0]!;
				panel.open();
				panel.empty();
			},
		});
		ctx.addCommand({
			id: "capture",
			name: t("drawer.capture"),
			icon: "highlighter",
			callback: () => void ctx.updateSettings({ capture: !ctx.settings.capture }).then(syncCapture),
		});

		for (let i = 0; i < ctx.settings.notes.length; i++) panels.push(new DrawerPanel(shared, i));

		app.workspace.onLayoutReady(() => {
			void (async () => {
				// The one note of the first version becomes the first section.
				const legacy = app.vault.getFileByPath(normalizePath(`${dataFolder()}/${LEGACY_NOTE}`));
				const first = shared.firstSection();
				if (legacy && !app.vault.getFileByPath(first)) {
					if (!app.vault.getFolderByPath(sectionsFolder())) await app.vault.createFolder(sectionsFolder());
					const used = { ...ctx.settings.used };
					if (used[legacy.path]) {
						used[first] = used[legacy.path]!;
						delete used[legacy.path];
					}
					await app.fileManager.renameFile(legacy, first);
					await ctx.updateSettings({ used, notes: ctx.settings.notes.map((n) => (n === legacy.path ? "" : n)) });
				}
			})()
				.catch((e) => logError("[overpowered-canvas] drawer: sections", e))
				.finally(() => {
					for (const p of panels) if (p.place.open) p.open();
				});
		});
	},
});

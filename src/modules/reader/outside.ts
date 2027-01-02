/**
 * The windows on PDF pages outside the reader (30 Dec): the list of every saved one, of all books,
 * and the windows themselves, over whatever is open (the infinite paper, the A4 sheets, a map, a
 * note), to write with the book in sight. They are the reader's own windows: a part scrolled to, a
 * zoom or a size changed here is changed there too. Which are open, and where, is this layer's own.
 */
import { Notice, TFile, type App } from "obsidian";
import type { ModuleContext } from "../../core/module";
import { placeSpots, screenBox, type PlaceSpot } from "../../core/arrow-ends";
import { logError } from "../../core/log";
import { mainLeaf } from "../../core/panel-leaf";
import { fasterFactor } from "../nav-speed/gain";
import { navSpeed } from "../nav-speed/layer";
import type { Books } from "./books";
import { SIDECAR_SUFFIX, type Highlight, type HighlightStore } from "./highlights";
import { LeafSurface, openInTab, readView } from "./leaf-surface";
import { PageWindows, sanitizeWindows, viewWindow, type PageWindow } from "./page-windows";
import { openPdf, type PdfDoc } from "./pdf-page";
import { PdfSurface } from "./pdf-surface";
import type { ReaderSettings } from "./settings";
import type { DropItem } from "../note-blocks/api";
import { highlightLink } from "./highlight-link";

interface OpenBook {
	file: TFile;
	doc: PdfDoc;
	store: HighlightStore;
}

export interface OutsideHost {
	ctx: ModuleContext<ReaderSettings>;
	books: Books;
	/** The place in the reader. */
	openPlace(book: TFile, subpath: string): void;
	/** The reader is in front: it has its own list and windows. */
	readerInFront(): boolean;
}

const bookName = (path: string) => (path.split("/").pop() ?? path).replace(/\.[^.]+$/, "");
const SAVED = ["page", "x", "y", "scale", "w", "h", "view"] as const;

/** What is written back for a book: views changed, made or deleted outside; the rest of each stays the reader's. */
export function mergeWindows(stored: readonly PageWindow[], before: ReadonlyMap<string, PageWindow>, now: ReadonlyMap<string, PageWindow>, kept: boolean): PageWindow[] {
	const out = stored.flatMap((s): PageWindow[] => {
		const [was, is] = [before.get(s.id), now.get(s.id)];
		if (was && !is) return [];
		return [was && is && SAVED.some((k) => was[k] !== is[k]) ? { ...s, page: is.page, x: is.x, y: is.y, scale: is.scale, w: is.w, h: is.h, ...(is.view ? { view: is.view } : {}) } : s];
	});
	for (const [id, w] of now) {
		if (before.has(id) || out.some((s) => s.id === id)) continue;
		const { book, ...bare } = w;
		out.push({ ...bare, open: false, ...(kept && book ? { book } : {}) });
	}
	return out;
}

export class OutsideWindows {
	private readonly app: App;
	private el: HTMLElement | null = null;
	private windows: PageWindows | null = null;
	private views: PageWindow[] = [];
	/** Views kept in every PDF: they are in the settings, not in their book's file. */
	private kept = new Set<string>();
	private listOpen = false;
	private readonly open = new Map<string, OpenBook | "loading" | null>();
	private chain: Promise<void> = Promise.resolve();
	private sweepTimer = 0;
	private loadTimer = 0;
	private readonly offBooks: () => void;

	constructor(private readonly host: OutsideHost) {
		this.app = host.ctx.app;
		placeSpots.add(this.placeAt);
		this.offBooks = host.books.onChange((store) => {
			if (!this.el) return;
			for (const s of this.windows?.surfaces() ?? []) if (this.bookOf.get(s)?.store === store) this.paint(s);
			window.clearTimeout(this.loadTimer);
			this.loadTimer = window.setTimeout(() => void this.load(), 400);
		});
	}

	destroy(): void {
		this.offBooks();
		placeSpots.delete(this.placeAt);
		window.clearTimeout(this.sweepTimer);
		window.clearTimeout(this.loadTimer);
		this.unmount();
		for (const path of [...this.open.keys()]) this.drop(path);
	}

	isOpen(): boolean {
		return this.listOpen;
	}

	toggle(): void {
		this.listOpen = !this.listOpen;
		if (this.listOpen) {
			this.mount();
			void this.load();
		}
		this.windows?.render();
		this.endWhenEmpty();
	}

	/** Saves what the tab shows (its file, view, place and zoom), and opens it in a panel. */
	async keepView(): Promise<void> {
		const leaf = mainLeaf(this.app);
		const view = leaf && readView(leaf);
		if (!view) return void new Notice(this.host.ctx.t("reader.window.noFile"));
		if (!this.listOpen) {
			this.listOpen = true;
			this.mount();
			await this.load();
		}
		if (!this.windows) return;
		const w = viewWindow(view, this.windows.size());
		// As much of the board as the tab shows, not as large: the panel is smaller.
		const tab = leaf.view.containerEl.getBoundingClientRect();
		if (view.spot && !view.spot.modes?.length && tab.width) view.spot.zoom += Math.log2(Math.min(1, w.w / tab.width, w.h / tab.height));
		this.windows.add(w);
	}

	private cannotOpen(w: PageWindow): void {
		new Notice(this.host.ctx.t("reader.window.noView", { name: bookName(w.view?.file ?? "") }));
	}

	/** A file the views are on was renamed or moved. */
	renamed(from: string, to: string): void {
		this.views = this.views.map((w) => (w.view?.file === from ? { ...w, view: { ...w.view, file: to } } : w));
		this.windows?.render();
	}

	/** Another tab came in front. */
	placeChanged(): void {
		if (!this.el) return;
		this.el.toggle(!this.host.readerInFront());
		this.windows?.refit();
	}

	settingsChanged(): void {
		for (const s of this.windows?.surfaces() ?? []) s.setDark(this.host.ctx.settings.pdfDark);
		this.windows?.render();
	}

	private mount(): void {
		if (this.el) return;
		const { ctx } = this.host;
		const el = (this.el = activeDocument.body.createDiv({ cls: "opc-reader-outside" }));
		// What is under it (a paper, a canvas) must not take these presses for its own.
		for (const ev of ["pointerdown", "mousedown", "touchstart", "dblclick", "contextmenu"]) el.addEventListener(ev, (e) => e.stopPropagation());
		el.win.addEventListener("resize", this.onResize);
		this.windows = new PageWindows(el, {
			app: this.app,
			tree: () => ctx.settings.windowTree,
			setTree: (windowTree) => void ctx.updateSettings({ windowTree }),
			keep: () => void this.keepView(),
			t: (key, vars) => ctx.t(key, vars),
			all: () => this.views,
			save: (list) => this.save(list),
			name: (w) => `${bookName(w.book ?? "")} · ${ctx.t("reader.pageN", { n: w.page })}`,
			foreign: () => true,
			edge: () => ctx.settings.windowEdge,
			setEdge: (windowEdge) => void ctx.updateSettings({ windowEdge }),
			many: () => ctx.settings.windowsMany,
			setMany: (windowsMany) => void ctx.updateSettings({ windowsMany }),
			spot: () => ctx.settings.outsideSpot,
			setSpot: (outsideSpot) => void ctx.updateSettings({ outsideSpot }),
			list: () => ({ ...ctx.settings.outsideList, open: this.listOpen }),
			changeList: ({ open, x, y }) => {
				if (x !== undefined && y !== undefined) void ctx.updateSettings({ outsideList: { open: false, x, y } });
				if (open === false && this.listOpen) this.toggle();
			},
			empty: "reader.window.emptyOutside",
			surface: (parent, w) => {
				if (w.view) return new LeafSurface(this.app, parent, () => this.cannotOpen(w));
				const book = this.book(w.book!);
				if (!book) return null;
				const jump = (path: string, anchor: string) => {
					const file = this.app.vault.getAbstractFileByPath(path);
					if (file instanceof TFile) this.host.openPlace(file, `#${anchor}`);
				};
				const s = new PdfSurface(this.app, book.file, parent, { doc: book.doc, page: w.page, scale: w.scale, jump: (anchor) => jump(book.file.path, anchor) });
				this.bookOf.set(s, book);
				s.onAway = jump;
				s.setDark(ctx.settings.pdfDark);
				return s;
			},
			ready: (s, clean) => {
				this.attachZoom(s, clean);
				this.paint(s);
			},
			goTo: (w) => {
				if (w.view)
					return void openInTab(this.app, w.view).catch((e) => {
						logError("[overpowered-canvas] panel: opening in a tab", e);
						this.cannotOpen(w);
					});
				const file = this.app.vault.getAbstractFileByPath(w.book!);
				if (file instanceof TFile) this.host.openPlace(file, `#page=${w.page}`);
			},
		});
		this.placeChanged();
	}

	/** The highlight of a window under a point, for an arrow to a card. */
	private readonly placeAt = (hit: Element, x: number, y: number): PlaceSpot | null => {
		if (!this.el?.contains(hit)) return null;
		const s = this.windows?.surfaces().find((w) => w.el.contains(hit));
		const book = s && this.bookOf.get(s);
		const key = book && s.highlightAt(x, y);
		const h = key ? book.store.get(key) : undefined;
		if (!s || !book || !h) return null;
		return { key: h.id, name: h.text, boxes: s.rectsOf(h.id).map(screenBox), item: () => this.itemOf(book, h, (k) => s.order(k.anchor)) };
	};

	/** Its link, with the links of the highlights its arrows lead to under it. */
	private itemOf(book: OpenBook, h: Highlight, order: (h: Highlight) => number, seen = new Set<string>()): DropItem | null {
		seen.add(h.id);
		const file = h.book ? this.app.vault.getAbstractFileByPath(h.book) : book.file;
		if (!(file instanceof TFile)) return null;
		const kids = book.store.kidsOf(h.id).filter((k) => !seen.has(k.id));
		const at = (k: Highlight) => (k.book ? Infinity : order(k));
		kids.sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)));
		return { text: highlightLink(this.app, this.host.ctx.settings, file, h), children: kids.map((k) => this.itemOf(book, k, order, seen)).filter((i): i is DropItem => !!i) };
	}

	private onResize = () => this.windows?.refit();

	private unmount(): void {
		this.windows?.destroy();
		this.windows = null;
		this.el?.win.removeEventListener("resize", this.onResize);
		this.el?.remove();
		this.el = null;
	}

	/** Nothing left on screen: the layer goes. */
	private endWhenEmpty(): void {
		if (!this.listOpen && !this.views.some((w) => w.open)) this.unmount();
	}

	/** Every saved view, of all books: those open here stay so. */
	private async load(): Promise<void> {
		// (What was changed here is written first, or it would come back as it was.)
		await this.chain;
		const found: PageWindow[] = [];
		const { vault } = this.app;
		for (const side of vault.getFiles()) {
			if (!side.path.toLowerCase().endsWith(`.pdf${SIDECAR_SUFFIX}`)) continue;
			const book = side.path.slice(0, -SIDECAR_SUFFIX.length);
			if (!(vault.getAbstractFileByPath(book) instanceof TFile)) continue;
			try {
				const text = await vault.cachedRead(side);
				if (text.includes('"windows"')) for (const w of sanitizeWindows((JSON.parse(text) as { windows?: unknown }).windows)) found.push({ ...w, book });
			} catch {
				// Not readable: none from there.
			}
		}
		const pinned = this.host.ctx.settings.windowsKept.filter((w) => vault.getAbstractFileByPath(w.view?.file ?? w.book!) instanceof TFile);
		this.kept = new Set(pinned.map((w) => w.id));
		if (!this.el) return;
		const here = new Map(this.views.map((w) => [w.id, w]));
		// One changed here since the file was read is newer than the file.
		this.views = [...found.filter((w) => !this.kept.has(w.id)), ...pinned].map((w) => (here.get(w.id)?.open ? here.get(w.id)! : { ...w, open: false }));
		this.windows?.render();
	}

	private save(list: readonly PageWindow[]): void {
		const before = new Map(this.views.map((w) => [w.id, w]));
		const now = new Map(list.map((w) => [w.id, w]));
		this.views = [...list];
		// A view made from one kept in every PDF is of its book only, as any new one.
		const touched = new Set<string>();
		let settings = false;
		for (const id of new Set([...before.keys(), ...now.keys()])) {
			const [was, is] = [before.get(id), now.get(id)];
			if (was && is && SAVED.every((k) => was[k] === is[k])) continue;
			if (this.kept.has(id) || (is ?? was)!.view) settings = true;
			else touched.add((is ?? was)!.book!);
		}
		const only = (of: ReadonlyMap<string, PageWindow>, test: (w: PageWindow) => boolean) => new Map([...of].filter(([, w]) => test(w)));
		if (settings) {
			const mine = (w: PageWindow) => this.kept.has(w.id) || !!w.view;
			void this.host.ctx.updateSettings({ windowsKept: mergeWindows(this.host.ctx.settings.windowsKept, only(before, mine), only(now, mine), true) });
		}
		for (const path of touched) {
			const mine = (w: PageWindow) => w.book === path && !this.kept.has(w.id);
			const [was, is] = [only(before, mine), only(now, mine)];
			this.chain = this.chain
				.then(async () => {
					const file = this.app.vault.getAbstractFileByPath(path);
					if (!(file instanceof TFile)) return;
					const store = await this.host.books.use(file);
					store.setWindows(mergeWindows(store.windows(), was, is, false));
					await store.settled();
					this.host.books.leave(store);
				})
				.catch((e) => logError("[overpowered-canvas] reader: windows outside", e));
		}
		window.clearTimeout(this.sweepTimer);
		this.sweepTimer = window.setTimeout(() => this.sweep(), 3000);
		window.setTimeout(() => this.endWhenEmpty(), 0);
	}

	private readonly bookOf = new WeakMap<PdfSurface, OpenBook>();

	/** The book of a window (null: not open yet, or it cannot be; the windows are drawn again when it is). */
	private book(path: string): OpenBook | null {
		const known = this.open.get(path);
		if (known !== undefined) return known === "loading" ? null : known;
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) return null;
		this.open.set(path, "loading");
		void (async () => {
			const store = await this.host.books.use(file);
			let doc: PdfDoc | null = null;
			try {
				doc = await openPdf(this.app, file);
				if (this.open.get(path) !== "loading") throw new Error("closed meanwhile");
				this.open.set(path, { file, doc, store });
				this.windows?.render();
			} catch (e) {
				void doc?.destroy();
				this.host.books.leave(store);
				if (this.open.get(path) === "loading") {
					this.open.set(path, null);
					logError("[overpowered-canvas] reader: window's book", e);
				}
			}
		})();
		return null;
	}

	private drop(path: string): void {
		const b = this.open.get(path);
		this.open.delete(path);
		if (!b || b === "loading") return;
		void b.doc.destroy();
		this.host.books.leave(b.store);
	}

	/** Books with no window open any more are closed (soon: a window is often opened again). */
	private sweep(): void {
		const used = new Set(this.views.filter((w) => w.open).map((w) => w.book));
		for (const [path, b] of [...this.open]) if (b !== "loading" && !used.has(path)) this.drop(path);
	}

	/** Its highlights, to see (they are made and linked in the reader). */
	private paint(s: PdfSurface): void {
		const store = this.bookOf.get(s)?.store;
		s.show((store?.all() ?? []).filter((h) => h.kind !== "relay" && !h.book).map((h) => ({ key: h.id, anchor: h.anchor, color: h.color, linked: false, picked: false, underline: h.style === "underline", width: h.width })));
	}

	/** Two fingers, or Ctrl/Cmd and the wheel: larger or smaller around the middle of the window. */
	private attachZoom(s: PdfSurface, clean: (() => void)[]): void {
		const el = s.el;
		const dist = (t: TouchList) => Math.hypot(t[0]!.clientX - t[1]!.clientX, t[0]!.clientY - t[1]!.clientY);
		let from = 0;
		let factor = 1;
		const pages = () => el.querySelector<HTMLElement>(".opc-pdf-pages");
		const wheel = (e: WheelEvent) => {
			if (!(e.ctrlKey || e.metaKey)) return;
			e.preventDefault();
			this.windows?.magnify(s, Math.exp(-e.deltaY / 300));
		};
		const start = (e: TouchEvent) => {
			if (e.touches.length !== 2) return;
			from = Math.max(1, dist(e.touches));
			factor = 1;
		};
		const move = (e: TouchEvent) => {
			if (!from || e.touches.length !== 2) return;
			e.preventDefault();
			factor = fasterFactor(dist(e.touches) / from, navSpeed.z);
			const p = pages();
			if (p) Object.assign(p.style, { transformOrigin: `${el.scrollLeft + el.clientWidth / 2}px ${el.scrollTop + el.clientHeight / 2}px`, transform: `scale(${factor})` });
		};
		const end = (e: TouchEvent) => {
			if (!from || e.touches.length >= 2) return;
			from = 0;
			const p = pages();
			if (p) p.style.transform = "";
			if (Math.abs(factor - 1) > 0.02) this.windows?.magnify(s, factor);
		};
		el.addEventListener("wheel", wheel, { passive: false });
		el.addEventListener("touchstart", start, { passive: true });
		el.addEventListener("touchmove", move, { passive: false });
		el.addEventListener("touchend", end);
		el.addEventListener("touchcancel", end);
		clean.push(() => {
			el.removeEventListener("wheel", wheel);
			el.removeEventListener("touchstart", start);
			el.removeEventListener("touchmove", move);
			el.removeEventListener("touchend", end);
			el.removeEventListener("touchcancel", end);
		});
	}
}

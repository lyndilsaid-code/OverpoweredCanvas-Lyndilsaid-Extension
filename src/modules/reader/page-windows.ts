/**
 * Windows on the page (30 Dec): small panels over the book, each on a part of a page. They stay
 * where they are put while the book scrolls, so a figure or a definition is at hand, and an arrow
 * can go from an underline in one to an underline of any other page.
 *
 * What a window shows is a PdfSurface of its own (see WindowOptions). An edge dragged shows more or
 * less of the page, or makes all of it larger or smaller. A window closed stays in the list, by its
 * page number, until it is deleted there. They are saved with the book's highlights. One kept in
 * every PDF (the pin) names its book and is in the settings: a page of one book beside another.
 *
 * One panel (30 Dec, the default): the saved views take turns in it. Each has its own part of the
 * page, zoom and size; where the panel stands is one place for all, the last it was moved to.
 *
 * A window can also show any other file in any of its views (31 Dec): a map in the columns, a note…
 * (leaf-surface.ts). The list keeps all of them in folders (panel-tree.ts).
 */
import { Menu, setIcon, type App } from "obsidian";
import { CARRY_ICONS, CARRY_MODES, carryModeHost } from "../../core/carry-modes";
import type { I18nKey } from "../../i18n";
import { TextPromptModal } from "../../ui/text-prompt";
import { sanitizeView, viewName, type LeafSurface, type SavedView } from "./leaf-surface";
import { dropFolder, folderAndBelow, forgetView, nameView, placeFolder, placeView, treeRows, type PanelFolder, type PanelTree } from "./panel-tree";
import type { PagePoint, PdfSurface } from "./pdf-surface";

export interface PageWindow extends PagePoint {
	id: string;
	/** Screen px per PDF unit. */
	scale: number;
	/** Where it stands in the reader, and the size of what it shows (its bar is above). */
	left: number;
	top: number;
	w: number;
	h: number;
	open: boolean;
	/** Put away at this side of the screen: only a small sign of it shows there, at the height of its top. */
	tuck?: "left" | "right";
	/** Kept in every PDF: the path of the book it shows. */
	book?: string;
	/** Not a page of a PDF: this file in this view (page, x, y and scale mean nothing then). */
	view?: SavedView;
}

/** A new window on a view of a tab, about as large as fits beside what is being done. */
export const viewWindow = (view: SavedView, room: { w: number; h: number }): Omit<PageWindow, "id" | "open"> => ({ page: 1, x: 0, y: 0, scale: 1, w: Math.max(280, Math.round(room.w * 0.45)), h: Math.max(240, Math.round(room.h * 0.55)), left: Math.max(8, room.w * 0.55 - 330), top: 60, view });

/** The list of the windows: a small panel too. */
export interface WindowList {
	open: boolean;
	x: number;
	y: number;
}

export const WINDOW_LIST: WindowList = { open: false, x: 5000, y: 70 };
export const WINDOW_MIN = { w: 130, h: 70 };
export const WINDOW_BAR = 34;
const SCALE = { min: 0.2, max: 8 };

const real = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function sanitizeWindowList(raw: unknown): WindowList {
	const s = (raw && typeof raw === "object" ? raw : {}) as Partial<WindowList>;
	const at = (v: unknown, d: number) => (real(v) ? Math.min(5000, Math.max(0, Math.round(v))) : d);
	return { open: s.open === true, x: at(s.x, WINDOW_LIST.x), y: at(s.y, WINDOW_LIST.y) };
}

export function sanitizeWindows(raw: unknown): PageWindow[] {
	if (!Array.isArray(raw)) return [];
	return (raw as Partial<PageWindow>[]).flatMap((w) => {
		const view = sanitizeView(w?.view);
		if (!w || typeof w.id !== "string" || ![w.page, w.x, w.y, w.scale, w.left, w.top, w.w, w.h].every(real) || w.page! < 1) return [];
		return [{ id: w.id, page: Math.round(w.page!), x: w.x!, y: w.y!, scale: Math.min(SCALE.max, Math.max(SCALE.min, w.scale!)), left: w.left!, top: w.top!, w: Math.max(WINDOW_MIN.w, w.w!), h: Math.max(WINDOW_MIN.h, w.h!), open: w.open !== false, ...(w.tuck === "left" || w.tuck === "right" ? { tuck: w.tuck } : {}), ...(typeof w.book === "string" && w.book ? { book: w.book } : {}), ...(view ? { view } : {}) }];
	});
}

/** The panel's top left corner, when the views take turns in one. */
export type PanelSpot = { left: number; top: number };

export function sanitizeSpot(raw: unknown): PanelSpot | null {
	const s = (raw && typeof raw === "object" ? raw : {}) as Partial<PanelSpot>;
	return real(s.left) && real(s.top) ? { left: s.left, top: s.top } : null;
}

type Room = { w: number; h: number };
type Place = Pick<PageWindow, "left" | "top" | "w" | "h">;

/** Whole inside a reader of this size (a window made on a larger screen shows less, never cut off). */
export function fitWindow(at: Place, room: Room): Place {
	const w = Math.max(WINDOW_MIN.w, Math.min(at.w, room.w - 8));
	const h = Math.max(WINDOW_MIN.h, Math.min(at.h, room.h - WINDOW_BAR - 8));
	return { w, h, left: Math.max(4, Math.min(at.left, room.w - w - 4)), top: Math.max(4, Math.min(at.top, room.h - h - WINDOW_BAR - 4)) };
}

/**
 * An edge or a corner dragged by (dx, dy): `side` -1 the left edge, 1 the right one, `foot` the
 * bottom one. "scale" keeps the proportions: `k` is how much larger all of it gets.
 */
export function dragEdge(from: Place & { scale: number }, d: { x: number; y: number }, edge: { side: -1 | 0 | 1; foot: boolean }, how: "more" | "scale", room: Room): Place & { k: number } {
	const wide = edge.side < 0 ? from.left + from.w - 4 : room.w - from.left - 4;
	const tall = room.h - from.top - WINDOW_BAR - 4;
	let w = from.w + edge.side * d.x;
	let h = from.h + (edge.foot ? d.y : 0);
	let k = 1;
	if (how === "scale") {
		const ks = [...(edge.side ? [w / from.w] : []), ...(edge.foot ? [h / from.h] : [])];
		const least = Math.max(WINDOW_MIN.w / from.w, WINDOW_MIN.h / from.h, SCALE.min / from.scale);
		const most = Math.min(wide / from.w, tall / from.h, SCALE.max / from.scale);
		k = Math.max(least, Math.min(most, Math.max(...ks)));
		w = from.w * k;
		h = from.h * k;
	} else {
		w = Math.max(WINDOW_MIN.w, Math.min(wide, w));
		h = Math.max(WINDOW_MIN.h, Math.min(tall, h));
	}
	return { w, h, k, top: from.top, left: edge.side < 0 ? from.left + from.w - w : from.left };
}

/** Names by page number (and book); a second window on the same page gets a number of its own. */
export function windowNames<W extends Pick<PageWindow, "id">>(list: readonly W[], name: (w: W) => string): Map<string, string> {
	const seen = new Map<string, number>();
	return new Map(
		list.map((w) => {
			const own = name(w);
			const n = (seen.get(own) ?? 0) + 1;
			seen.set(own, n);
			return [w.id, n > 1 ? `${own} (${n})` : own];
		}),
	);
}

/** Drags a handle: `start` (null: not now) gives what each move and the end do. */
function draggable(handle: HTMLElement, start: () => { move(dx: number, dy: number): void; end(): void }): void {
	handle.addEventListener("pointerdown", (e) => {
		if (!e.isPrimary || (e.pointerType === "mouse" && e.button !== 0) || (e.target as HTMLElement).closest("button")) return;
		e.preventDefault();
		const run = start();
		let moved = false;
		const move = (m: PointerEvent) => {
			if (m.pointerId !== e.pointerId) return;
			moved = true;
			run.move(m.clientX - e.clientX, m.clientY - e.clientY);
		};
		const end = (m: PointerEvent) => {
			// (A press whose release never came ends with the next one.)
			if (m.type !== "pointerdown" && m.pointerId !== e.pointerId) return;
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", end);
			window.removeEventListener("pointercancel", end);
			window.removeEventListener("pointerdown", end, true);
			if (moved) run.end();
		};
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", end);
		window.addEventListener("pointercancel", end);
		window.addEventListener("pointerdown", end, true);
	});
}

type Surface = PdfSurface | LeafSurface;
const isLeaf = (s: Surface): s is LeafSurface => "view" in s;

export interface WindowsHost {
	app: App;
	t(key: I18nKey, vars?: Record<string, string | number>): string;
	all(): readonly PageWindow[];
	save(list: readonly PageWindow[]): void;
	edge(): "more" | "scale";
	setEdge(edge: "more" | "scale"): void;
	/** Several panels at once, or one in which the views take turns. */
	many(): boolean;
	setMany(many: boolean): void;
	spot(): PanelSpot | null;
	setSpot(spot: PanelSpot): void;
	list(): WindowList;
	changeList(patch: Partial<WindowList>): void;
	/** What it is called (its page, and its book when it is another one). */
	name(w: PageWindow): string;
	/** Of another book than the one open. */
	foreign(w: PageWindow): boolean;
	/** Kept in every PDF, or in its own book only. */
	pin?(w: PageWindow): void;
	/** The windows saved in other books, to choose one. */
	others?(e: MouseEvent): void;
	/** What the list says when there are none. */
	empty?: I18nKey;
	/** Folders, order and names of the views. */
	tree(): PanelTree;
	setTree(tree: PanelTree): void;
	/** Saves the view of the tab under the panels, as a new one. */
	keep?(): void;
	/** What a window shows (null: its book is not open yet; the windows are drawn again when it is). */
	surface(parent: HTMLElement, w: PageWindow): Surface | null;
	/** It can be used now: highlights, arrows, the tools. `clean` runs when it closes. */
	ready(s: PdfSurface, clean: (() => void)[]): void;
	/** The page in the book itself. */
	goTo(w: PageWindow): void;
}

interface Shown {
	id: string;
	el: HTMLElement;
	body: HTMLElement;
	title: HTMLElement;
	edgeButton: HTMLElement;
	pin: HTMLElement;
	/** What letting cards go in another map does. */
	drop: HTMLElement;
	/** The sign of a panel put away. */
	tab: HTMLElement | null;
	surface: Surface;
	clean: (() => void)[];
	timer: number;
	/** False until it shows its place: its scroll means nothing before. */
	placed: boolean;
	loaded: boolean;
	/** The view as it was when it was opened. */
	first: PageWindow;
}

export class PageWindows {
	private readonly layer: HTMLElement;
	private readonly shown = new Map<string, Shown>();
	private listEl: HTMLElement | null = null;
	private front = 1;

	constructor(
		private readonly parent: HTMLElement,
		private readonly host: WindowsHost,
	) {
		this.layer = parent.createDiv({ cls: "opc-reader-windows" });
		carryModeHost.watch.add(this.showDrop);
	}

	destroy(): void {
		carryModeHost.watch.delete(this.showDrop);
		for (const id of [...this.shown.keys()]) this.drop(id);
		this.layer.remove();
		this.listEl?.remove();
	}

	surfaces(): PdfSurface[] {
		return [...this.shown.values()].flatMap((s) => (isLeaf(s.surface) ? [] : [s.surface]));
	}

	/** The window under a point of the screen: what it shows, or "bar" on the rest of it. */
	at(x: number, y: number): PdfSurface | "bar" | null {
		const over = [...this.shown.values()].filter((s) => inside(s.el, x, y)).sort((a, b) => Number(b.el.style.zIndex) - Number(a.el.style.zIndex))[0];
		if (!over) return this.listEl && inside(this.listEl, x, y) ? "bar" : null;
		return inside(over.body, x, y) && !isLeaf(over.surface) ? over.surface : "bar";
	}

	private room(): Room {
		return { w: this.parent.clientWidth, h: this.parent.clientHeight };
	}

	private get(id: string): PageWindow | undefined {
		return this.host.all().find((w) => w.id === id);
	}

	private change(id: string, patch: Partial<PageWindow>): void {
		this.host.save(this.host.all().map((w) => (w.id === id ? { ...w, ...patch } : w)));
	}

	/** The room there is for windows. */
	size(): Room {
		return this.room();
	}

	/** A new window, open. */
	add(w: Omit<PageWindow, "id" | "open">): void {
		const scale = Math.min(SCALE.max, Math.max(SCALE.min, w.scale));
		const made = { ...w, scale, ...fitWindow({ ...w, ...this.corner() }, this.room()), id: Math.random().toString(36).slice(2, 10), open: true };
		this.host.save([...this.alone(), made]);
		this.turn(made);
		this.render();
	}

	/** One panel: where it stands (nowhere yet: where the first view was put). */
	private corner(): Partial<PanelSpot> {
		return this.host.many() ? {} : (this.host.spot() ?? {});
	}

	/** One panel: the views with none open, for the next to take its turn. */
	private alone(): PageWindow[] {
		// (A scroll not kept yet belongs to the view that is leaving.)
		for (const s of this.shown.values()) this.keepCorner(s);
		return this.host.all().map((w) => (w.open && !this.host.many() ? { ...w, open: false } : w));
	}

	/** Opens a saved view, or closes it. */
	private toggle(id: string): void {
		const was = this.get(id);
		if (was?.open && was.tuck) this.change(id, { tuck: undefined });
		else if (was?.open) this.change(id, { open: false });
		else {
			this.host.save(this.alone().map((w) => (w.id === id ? { ...w, open: true, tuck: undefined, ...this.corner() } : w)));
			const w = this.get(id);
			if (w) this.turn(w);
		}
		this.render();
	}

	/** One panel: the one on screen turns to view `w`, when it is of the same book (another book's is made anew in its place). */
	private turn(w: PageWindow): void {
		if (this.host.many()) return;
		const s = [...this.shown.values()][0];
		// (Another file or view of the vault: made anew too.)
		if (!s || s.id === w.id || w.view || s.first.view || s.first.book !== w.book) return;
		window.clearTimeout(s.timer);
		this.shown.delete(s.id);
		s.id = w.id;
		s.first = w;
		s.el.dataset.id = w.id;
		this.shown.set(w.id, s);
		this.stand(s, fitWindow(w, this.room()));
		if (s.loaded) void this.put(s, w, w.scale);
	}

	/** What the panel shows now becomes a view of its own; the one it started from stays as it was. */
	private keepAsNew(s: Shown): void {
		this.keepCorner(s);
		const now = this.get(s.id);
		if (!now) return;
		const many = this.host.many();
		const view = isLeaf(s.surface) ? (s.surface.view() ?? now.view) : undefined;
		const made = { ...now, ...(view ? { view } : {}), id: Math.random().toString(36).slice(2, 10), ...(many ? { left: now.left + 24, top: now.top + 24 } : {}) };
		const { page, x, y, scale, w, h } = s.first;
		this.host.save([...this.host.all().map((q) => (q.id === now.id && !many ? { ...q, page, x, y, scale, w, h, ...(s.first.view ? { view: s.first.view } : {}), open: false } : q)), made]);
		// In the same folder, after the one it came from.
		const folder = this.host.tree().places.find((p) => p.id === now.id)?.folder;
		if (folder) this.host.setTree(placeView(this.host.tree(), [], made.id, folder));
		this.turn(made);
		this.render();
	}

	/** Open windows on screen, the others not; the list. */
	render(): void {
		const open = this.host.all().filter((w) => w.open);
		if (open.length > 1 && !this.host.many()) {
			// Several were open when they began to take turns: the last one on screen stays.
			const top = [...this.shown.values()].sort((a, b) => Number(b.el.style.zIndex) - Number(a.el.style.zIndex))[0]?.id;
			const stays = open.find((w) => w.id === top) ?? open[open.length - 1]!;
			this.host.save(this.host.all().map((w) => (w.open && w.id !== stays.id ? { ...w, open: false } : w)));
		}
		const all = this.host.all();
		for (const id of [...this.shown.keys()]) if (!all.find((w) => w.id === id)?.open) this.drop(id);
		for (const w of all) if (w.open && !this.shown.has(w.id)) this.show(w);
		const own = this.host.tree().names;
		const names = windowNames(all, (w) => own[w.id] ?? (w.view ? viewName((k) => this.host.t(k), w.view) : this.host.name(w)));
		for (const s of this.shown.values()) {
			s.title.setText(names.get(s.id) ?? "");
			const scale = this.host.edge() === "scale";
			const pinned = !!all.find((w) => w.id === s.id)?.book;
			s.pin.setAttribute("aria-label", this.host.t(pinned ? "reader.window.unpin" : "reader.window.pin"));
			s.pin.toggleClass("is-active", pinned);
			s.edgeButton.empty();
			setIcon(s.edgeButton, scale ? "scaling" : "crop");
			s.edgeButton.setAttribute("aria-label", this.host.t(scale ? "reader.window.edgeScale" : "reader.window.edgeMore"));
			s.edgeButton.toggleClass("is-active", scale);
			s.el.toggleClass("is-scale", scale);
			this.showTuck(s, names.get(s.id) ?? "");
		}
		this.renderList(all, names);
	}

	/** The reader changed its size. */
	refit(): void {
		for (const s of this.shown.values()) {
			const w = this.get(s.id);
			if (w) this.stand(s, fitWindow(w, this.room()));
		}
		this.standList();
	}

	/** The panel put away at a side, or back; what it shows stays as it is. */
	private tuck(id: string, side: "left" | "right" | undefined): void {
		this.change(id, { tuck: side });
		this.render();
	}

	private showTuck(s: Shown, name: string): void {
		const w = this.get(s.id);
		const side = w?.tuck;
		s.el.toggleClass("is-tucked", !!side);
		if (!w || !side) {
			s.tab?.remove();
			s.tab = null;
			return;
		}
		const tall = () => this.room().h - 64;
		if (!s.tab) {
			const tab = (s.tab = this.layer.createDiv({ cls: "opc-reader-window-tab", attr: { role: "button", tabindex: "0" } }));
			setIcon(tab.createSpan(), w.view ? "app-window" : "book-open");
			tab.createSpan({ cls: "opc-reader-window-tab-name", attr: { dir: "auto" } });
			let dragged = 0;
			tab.addEventListener("click", () => performance.now() - dragged > 300 && this.tuck(s.id, undefined));
			// Along the side, off what it covers: the panel comes back at that height.
			draggable(tab, () => {
				const from = tab.offsetTop;
				let top = from;
				return {
					move: (_dx, dy) => (tab.style.top = `${(top = Math.max(4, Math.min(from + dy, tall())))}px`),
					end: () => {
						if (Math.abs(top - from) < 6) return;
						dragged = performance.now();
						this.change(s.id, { top });
						const now = this.get(s.id);
						if (now) this.stand(s, fitWindow(now, this.room()));
						if (!this.host.many() && now) this.host.setSpot({ left: now.left, top });
					},
				};
			});
		}
		s.tab.toggleClass("is-right", side === "right");
		s.tab.style.top = `${Math.max(4, Math.min(w.top, tall()))}px`;
		s.tab.setAttribute("aria-label", this.host.t("reader.window.untuck", { name }));
		s.tab.querySelector(".opc-reader-window-tab-name")!.setText(name);
	}

	/** What cards let go in another map do: for every panel and map. */
	private readonly showDrop = (): void => {
		const mode = carryModeHost.get?.();
		for (const s of this.shown.values()) {
			s.drop.toggle(!!mode && isLeaf(s.surface));
			if (!mode) continue;
			s.drop.empty();
			setIcon(s.drop, CARRY_ICONS[mode]);
			s.drop.setAttribute("aria-label", this.host.t("cardCarry.mode.now", { mode: this.host.t(`cardCarry.mode.${mode}`) }));
		}
	};

	private dropMenu(from: HTMLElement): void {
		const menu = new Menu();
		for (const m of CARRY_MODES) menu.addItem((i) => i.setTitle(this.host.t(`cardCarry.mode.${m}`)).setIcon(CARRY_ICONS[m]).setChecked(carryModeHost.get?.() === m).onClick(() => carryModeHost.set(m)));
		const r = from.getBoundingClientRect();
		menu.showAtPosition({ x: r.left, y: r.bottom + 4 });
	}

	/** Two fingers in a window: what it shows, larger or smaller around its middle. */
	magnify(surface: PdfSurface, factor: number): void {
		const s = [...this.shown.values()].find((q) => q.surface === surface);
		const c = surface.corner();
		if (!s || !c) return;
		const from = surface.pxPerUnit;
		const scale = Math.min(SCALE.max, Math.max(SCALE.min, from * factor));
		// The middle stays: the corner moves toward it by what no longer fits.
		const off = (px: number) => (px / 2) * (1 / from - 1 / scale);
		const at = { page: c.page, x: c.x + off(s.body.clientWidth), y: c.y - off(s.body.clientHeight) };
		void this.put(s, at, scale);
	}

	private async put(s: Shown, at: PagePoint, scale: number): Promise<void> {
		const id = s.id;
		if (isLeaf(s.surface)) return;
		s.placed = false;
		await s.surface.place(at, scale);
		// (Gone, or another view's turn meanwhile.)
		if (this.shown.get(id) !== s) return;
		s.placed = true;
		this.change(id, { page: at.page, x: at.x, y: at.y, scale });
		this.render();
	}

	private drop(id: string): void {
		const s = this.shown.get(id);
		if (!s) return;
		window.clearTimeout(s.timer);
		for (const c of s.clean) c();
		s.surface.destroy();
		s.tab?.remove();
		s.el.remove();
		this.shown.delete(id);
	}

	private stand(s: Shown, at: Place): void {
		Object.assign(s.el.style, { left: `${at.left}px`, top: `${at.top}px`, width: `${at.w}px` });
		s.body.style.height = `${at.h}px`;
	}

	private show(w: PageWindow): void {
		const { t } = this.host;
		const el = createEl("div", { cls: "opc-reader-window", attr: { "data-id": w.id } });
		const bar = el.createDiv({ cls: "opc-reader-window-bar" });
		const body = el.createDiv({ cls: "opc-reader-window-body" });
		const surface = this.host.surface(body, w);
		if (!surface) return;
		this.layer.appendChild(el);
		setIcon(bar.createSpan({ cls: "opc-reader-box-grip", attr: { "aria-label": t("reader.window.move") } }), "grip-vertical");
		const title = bar.createSpan({ cls: "opc-reader-box-title" });
		const button = (icon: string, label: I18nKey, run: () => void) => {
			const b = bar.createEl("button", { cls: "clickable-icon", attr: { "aria-label": t(label) } });
			setIcon(b, icon);
			b.addEventListener("click", run);
			return b;
		};
		const edgeButton = button("crop", "reader.window.edgeMore", () => this.host.setEdge(this.host.edge() === "scale" ? "more" : "scale"));
		edgeButton.dataset.window = "edge";
		const pin = button("pin", "reader.window.pin", () => {
			const now = this.get(s.id);
			if (now) this.host.pin?.(now);
		});
		pin.dataset.window = "pin";
		pin.toggle(!!this.host.pin && !w.view);
		// (Its edges always show more or less: how large it is drawn is a matter of the view itself.)
		edgeButton.toggle(!w.view);
		const drop = button("scissors", "cardCarry.mode", () => this.dropMenu(drop));
		drop.dataset.window = "drop";
		button("copy-plus", "reader.window.keepNew", () => this.keepAsNew(s)).dataset.window = "new";
		button(w.view ? "square-arrow-out-up-right" : "book-open", w.view ? "reader.window.inTab" : "reader.window.goTo", () => {
			this.keepCorner(s);
			const now = this.get(s.id);
			if (now) this.host.goTo(now);
		}).dataset.window = "go";
		button("minus", "reader.window.tuck", () => this.tuck(s.id, s.el.offsetLeft + s.el.offsetWidth / 2 < this.room().w / 2 ? "left" : "right")).dataset.window = "tuck";
		button("x", "reader.window.close", () => {
			this.change(s.id, { open: false });
			this.render();
		}).dataset.window = "close";
		const s: Shown = { id: w.id, el, body, title, edgeButton, pin, drop, tab: null, surface, clean: [], timer: 0, placed: false, loaded: false, first: w };
		this.shown.set(w.id, s);
		this.showDrop();
		el.style.zIndex = String(++this.front);
		el.addEventListener("pointerdown", () => {
			if (Number(el.style.zIndex) !== this.front) el.style.zIndex = String(++this.front);
		}, true);
		this.stand(s, fitWindow(w, this.room()));
		draggable(bar, () => {
			const from = this.standing(s);
			let at: Place = from;
			return {
				move: (dx, dy) => this.stand(s, (at = fitWindow({ ...from, left: from.left + dx, top: from.top + dy }, this.room()))),
				end: () => {
					this.change(s.id, at);
					this.host.setSpot({ left: at.left, top: at.top });
				},
			};
		});
		for (const [cls, side, foot] of [["is-left", -1, false], ["is-right", 1, false], ["is-foot", 0, true], ["is-foot-left", -1, true], ["is-foot-right", 1, true]] as const) this.edge(s, el.createDiv({ cls: `opc-reader-window-edge ${cls}` }), { side, foot });
		// Scrolled inside: that part from now on.
		surface.onStatus = () => {
			if (!s.placed) return;
			window.clearTimeout(s.timer);
			s.timer = window.setTimeout(() => this.keepCorner(s), 500);
		};
		if (isLeaf(surface)) {
			el.addClass("is-leaf");
			void surface.open(w.view!).then(
				() => this.shown.get(s.id) === s && (s.loaded = s.placed = true),
				() => {
					if (this.shown.get(s.id) !== s) return;
					this.change(s.id, { open: false });
					this.render();
				},
			);
			return;
		}
		void surface
			.load()
			.then(() => {
				if (this.shown.get(s.id) !== s) return;
				this.host.ready(surface, s.clean);
				s.loaded = true;
				const now = s.first;
				return this.put(s, now, now.scale);
			})
			.catch(() => this.shown.get(s.id) === s && this.drop(s.id));
	}

	private standing(s: Shown): Place {
		return { left: s.el.offsetLeft, top: s.el.offsetTop, w: s.el.offsetWidth, h: s.body.offsetHeight };
	}

	private keepCorner(s: Shown): void {
		const w = this.get(s.id);
		if (isLeaf(s.surface)) {
			const now = s.placed ? s.surface.view() : null;
			// Moved on to another file, or out of the view it was saved in: the saved one stays as it was.
			const kind = (v: SavedView) => [v.file, v.type, ...(v.spot?.modes ?? []).map((m) => m.id)].join("|");
			if (now && w?.view && kind(now) === kind(w.view) && JSON.stringify(now) !== JSON.stringify(w.view)) this.change(s.id, { view: now });
			return;
		}
		const c = s.surface.corner();
		if (!c || !w || !s.placed || (c.page === w.page && Math.hypot(c.x - w.x, c.y - w.y) < 1)) return;
		this.change(s.id, c);
		if (c.page !== w.page) this.render();
	}

	private edge(s: Shown, handle: HTMLElement, edge: { side: -1 | 0 | 1; foot: boolean }): void {
		draggable(handle, () => {
			const pdf = isLeaf(s.surface) ? null : s.surface;
			const how = pdf ? this.host.edge() : "more";
			const inner = s.surface.el;
			const from = { ...this.standing(s), scale: pdf?.pxPerUnit ?? 1 };
			const corner = pdf?.corner();
			const scrolled = inner.scrollLeft;
			let at = { ...from, k: 1 };
			// Larger or smaller: a picture of it while the edge moves, drawn sharp at the end.
			if (how === "scale") Object.assign(inner.style, { flex: "none", width: `${from.w}px`, height: `${from.h}px`, transformOrigin: "0 0" });
			return {
				move: (dx, dy) => {
					at = { ...from, ...dragEdge(from, { x: dx, y: dy }, edge, how, this.room()) };
					this.stand(s, at);
					if (how === "scale") inner.style.transform = `scale(${at.k})`;
					// The left edge uncovers what is on the left; the rest does not move.
					else if (pdf && edge.side < 0) inner.scrollLeft = scrolled - (at.w - from.w);
				},
				end: () => {
					Object.assign(inner.style, { flex: "", width: "", height: "", transformOrigin: "", transform: "" });
					this.change(s.id, { left: at.left, top: at.top, w: at.w, h: at.h });
					if (edge.side < 0) this.host.setSpot({ left: at.left, top: at.top });
					if (how === "scale" && corner) void this.put(s, corner, from.scale * at.k);
					else this.keepCorner(s);
				},
			};
		});
	}

	// ---------- the list ----------

	private standList(): void {
		if (!this.listEl) return;
		const { x, y } = this.host.list();
		const room = this.room();
		this.listEl.style.left = `${Math.max(4, Math.min(x, room.w - this.listEl.offsetWidth - 4))}px`;
		this.listEl.style.top = `${Math.max(4, Math.min(y, room.h - this.listEl.offsetHeight - 4))}px`;
	}

	private reorder(tree: PanelTree): void {
		if (tree !== this.host.tree()) this.host.setTree(tree);
		this.render();
	}

	private ask(title: string, value: string, done: (name: string) => void): void {
		new TextPromptModal(this.host.app, (k, v) => this.host.t(k, v), { title, value, placeholder: this.host.t("reader.window.name") }, done).open();
	}

	/** A new folder in another ("" = the top), and what goes into it at once. */
	private newFolder(parent: string, then?: (tree: PanelTree, id: string) => PanelTree): void {
		this.ask(this.host.t("reader.window.newFolder"), "", (name) => {
			const id = Math.random().toString(36).slice(2, 10);
			const tree = this.host.tree();
			// (One opened to put something in it is seen.)
			const made = { ...tree, folders: [...tree.folders.map((f) => (f.id === parent ? { ...f, shut: false } : f)), { id, name, parent }] };
			this.reorder(then ? then(made, id) : made);
		});
	}

	/** "Move to": the top, every folder by its path, a new one. */
	private moveItems(menu: Menu, from: string, skip: ReadonlySet<string>, to: (tree: PanelTree, folder: string) => PanelTree): void {
		const { t } = this.host;
		const tree = this.host.tree();
		const path = (f: PanelFolder): string => {
			const up = tree.folders.find((q) => q.id === f.parent);
			return up ? `${path(up)} / ${f.name}` : f.name;
		};
		menu.addSeparator();
		if (from) menu.addItem((it) => it.setTitle(t("reader.window.toTop")).setIcon("corner-left-up").onClick(() => this.reorder(to(this.host.tree(), ""))));
		for (const f of tree.folders.filter((q) => q.id !== from && !skip.has(q.id)).sort((a, b) => path(a).localeCompare(path(b))))
			menu.addItem((it) => it.setTitle(t("reader.window.moveTo", { name: path(f) })).setIcon("folder-input").onClick(() => this.reorder(to(this.host.tree(), f.id))));
		menu.addItem((it) => it.setTitle(t("reader.window.toNew")).setIcon("folder-plus").onClick(() => this.newFolder("", to)));
	}

	private viewMenu(w: PageWindow, name: string, order: readonly string[], e: MouseEvent): void {
		const { t } = this.host;
		const menu = new Menu();
		const own = this.host.tree().names[w.id];
		menu.addItem((it) => it.setTitle(t("reader.window.rename")).setIcon("pencil").onClick(() => this.ask(t("reader.window.rename"), own ?? name, (to) => this.reorder(nameView(this.host.tree(), w.id, to)))));
		if (own) menu.addItem((it) => it.setTitle(t("reader.window.usualName")).setIcon("rotate-ccw").onClick(() => this.reorder(nameView(this.host.tree(), w.id, ""))));
		const from = this.host.tree().places.find((p) => p.id === w.id)?.folder ?? "";
		this.moveItems(menu, from, new Set(), (tree, folder) => placeView(tree, order, w.id, folder));
		menu.showAtPosition({ x: e.clientX, y: e.clientY });
	}

	private folderMenu(f: PanelFolder, e: MouseEvent): void {
		const { t } = this.host;
		const menu = new Menu();
		menu.addItem((it) => it.setTitle(t("reader.window.rename")).setIcon("pencil").onClick(() => this.ask(t("reader.window.rename"), f.name, (name) => this.reorder({ ...this.host.tree(), folders: this.host.tree().folders.map((q) => (q.id === f.id ? { ...q, name } : q)) }))));
		menu.addItem((it) => it.setTitle(t("reader.window.newInside")).setIcon("folder-plus").onClick(() => this.newFolder(f.id)));
		this.moveItems(menu, f.parent, folderAndBelow(this.host.tree(), f.id), (tree, to) => placeFolder(tree, f.id, to));
		menu.addSeparator();
		menu.addItem((it) => it.setTitle(t("reader.window.dropFolder")).setIcon("trash-2").onClick(() => this.reorder(dropFolder(this.host.tree(), f.id))));
		menu.showAtPosition({ x: e.clientX, y: e.clientY });
	}

	/** A row dragged by its grip: into a folder, or between two rows. */
	private dragRow(row: HTMLElement, grip: HTMLElement, rows: HTMLElement, what: { view: string } | { folder: string }, order: readonly string[]): void {
		const marks = ["is-into", "is-before", "is-after"];
		draggable(grip, () => {
			const box = grip.getBoundingClientRect();
			const from = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
			let run: ((tree: PanelTree) => PanelTree) | null = null;
			const clear = () => rows.querySelectorAll<HTMLElement>(".opc-reader-window-row").forEach((el) => el.classList.remove(...marks));
			const aim = (x: number, y: number): void => {
				clear();
				run = null;
				const view = rows.getBoundingClientRect();
				if (x < view.left || x > view.right || y < view.top - 30 || y > view.bottom + 30) return;
				if (y < view.top + 20) rows.scrollTop -= 10;
				if (y > view.bottom - 20) rows.scrollTop += 10;
				const all = [...rows.querySelectorAll<HTMLElement>(".opc-reader-window-row")];
				const over = all.find((el) => y < el.getBoundingClientRect().bottom) ?? all[all.length - 1]!;
				if (over === row) return;
				const r = over.getBoundingClientRect();
				const at = (y - r.top) / r.height;
				const tree = this.host.tree();
				const [folder, view_] = [over.dataset.folder, over.dataset.id];
				if (folder) {
					const f = tree.folders.find((q) => q.id === folder);
					if (!f || ("folder" in what && folderAndBelow(tree, what.folder).has(folder))) return;
					if ("folder" in what && at < 0.3) {
						over.addClass("is-before");
						run = (t) => placeFolder(t, what.folder, f.parent, f.id);
					} else {
						over.addClass("is-into");
						run = (t) => ("folder" in what ? placeFolder(t, what.folder, f.id) : placeView(t, order, what.view, f.id));
					}
					return;
				}
				if (!view_) return;
				const parent = tree.places.find((p) => p.id === view_)?.folder ?? "";
				if ("folder" in what) {
					// Folders stand before the views: beside one means in the same place.
					if (folderAndBelow(tree, what.folder).has(parent)) return;
					over.addClass("is-before");
					run = (t) => placeFolder(t, what.folder, parent);
					return;
				}
				over.addClass(at < 0.5 ? "is-before" : "is-after");
				const next = at < 0.5 ? view_ : (order.slice(order.indexOf(view_) + 1).find((id) => id !== what.view && (tree.places.find((p) => p.id === id)?.folder ?? "") === parent) ?? "last");
				run = (t) => placeView(t, order, what.view, parent, next);
			};
			return {
				move: (dx, dy) => {
					row.addClass("is-dragged");
					aim(from.x + dx, from.y + dy);
				},
				end: () => {
					clear();
					row.removeClass("is-dragged");
					if (run) this.reorder(run(this.host.tree()));
				},
			};
		});
	}

	private renderList(all: readonly PageWindow[], names: ReadonlyMap<string, string>): void {
		const { t } = this.host;
		if (!this.host.list().open) {
			this.listEl?.remove();
			this.listEl = null;
			return;
		}
		const el = (this.listEl ??= this.parent.createDiv({ cls: "opc-reader-box opc-reader-window-list" }));
		const kept = el.querySelector(".opc-reader-window-rows")?.scrollTop ?? 0;
		el.empty();
		const head = el.createDiv({ cls: "opc-reader-box-head" });
		setIcon(head.createSpan({ cls: "opc-reader-box-grip" }), "grip-vertical");
		head.createSpan({ cls: "opc-reader-box-title", text: t("reader.window.listTitle", { n: all.length }) });
		const button = (parent: HTMLElement, icon: string, label: string, run: (e: MouseEvent) => void) => {
			const b = parent.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
			setIcon(b, icon);
			b.addEventListener("click", (e) => {
				e.stopPropagation();
				run(e);
			});
			return b;
		};
		const many = this.host.many();
		const both = button(head, "layers", t(many ? "reader.window.manyOn" : "reader.window.manyOff"), () => {
			this.host.setMany(!many);
			this.render();
		});
		both.dataset.window = "many";
		both.toggleClass("is-active", many);
		if (this.host.keep) button(head, "bookmark-plus", t("reader.window.keepView"), () => this.host.keep?.()).dataset.window = "keep";
		button(head, "folder-plus", t("reader.window.newFolder"), () => this.newFolder("")).dataset.window = "folder";
		if (this.host.others) button(head, "library", t("reader.window.others"), (e) => this.host.others?.(e)).dataset.window = "others";
		button(head, "x", t("reader.window.closeList"), () => this.host.changeList({ open: false }));
		draggable(head, () => {
			const from = { x: el.offsetLeft, y: el.offsetTop };
			const room = this.room();
			let at = from;
			return {
				move: (dx, dy) => {
					at = { x: Math.max(4, Math.min(from.x + dx, room.w - el.offsetWidth - 4)), y: Math.max(4, Math.min(from.y + dy, room.h - el.offsetHeight - 4)) };
					Object.assign(el.style, { left: `${at.x}px`, top: `${at.y}px` });
				},
				end: () => this.host.changeList(at),
			};
		});
		const rows = el.createDiv({ cls: "opc-reader-window-rows" });
		// Those in no folder: this book's by page, then those of others.
		const of = (w: PageWindow) => w.view?.file ?? (this.host.foreign(w) ? (w.book ?? "") : "");
		const tree = this.host.tree();
		if (!all.length && !tree.folders.length) rows.createDiv({ cls: "opc-reader-box-empty", text: t(this.host.empty ?? "reader.window.empty") });
		const shown = treeRows(tree, [...all].sort((a, b) => of(a).localeCompare(of(b)) || a.page - b.page));
		const order = shown.flatMap((r) => ("view" in r ? [r.view.id] : []));
		for (const r of shown) {
			const row = rows.createDiv({ cls: "opc-reader-window-row", attr: { role: "button" } });
			row.style.setProperty("--depth", String(r.depth));
			const grip = row.createSpan({ cls: "opc-reader-window-grip", attr: { "aria-label": t("reader.window.drag") } });
			setIcon(grip, "grip-vertical");
			grip.addEventListener("click", (e) => e.stopPropagation());
			if ("folder" in r) {
				const f = r.folder;
				row.addClass("is-folder");
				Object.assign(row.dataset, { folder: f.id });
				row.setAttribute("aria-expanded", String(!f.shut));
				setIcon(row.createSpan({ cls: "opc-reader-window-eye" }), f.shut ? "folder" : "folder-open");
				row.createSpan({ cls: "opc-reader-box-text", text: f.name });
				row.createSpan({ cls: "opc-reader-window-count", text: String(r.count) });
				button(row, "more-horizontal", t("reader.window.more"), (e) => this.folderMenu(f, e));
				row.addEventListener("click", () => this.reorder({ ...this.host.tree(), folders: this.host.tree().folders.map((q) => (q.id === f.id ? { ...q, shut: !f.shut } : q)) }));
				this.dragRow(row, grip, rows, { folder: f.id }, order);
				continue;
			}
			const w = r.view;
			row.dataset.id = w.id;
			row.setAttribute("aria-label", t(w.open ? "reader.window.close" : "reader.window.open"));
			row.toggleClass("is-open", w.open);
			setIcon(row.createSpan({ cls: "opc-reader-window-eye" }), w.open ? "eye" : "eye-off");
			row.createSpan({ cls: "opc-reader-box-text", text: names.get(w.id) ?? "" });
			if (w.book && this.host.pin) setIcon(row.createSpan({ cls: "opc-reader-window-pin", attr: { "aria-label": t("reader.window.pinned") } }), "pin");
			button(row, "more-horizontal", t("reader.window.more"), (e) => this.viewMenu(w, names.get(w.id) ?? "", order, e));
			button(row, "trash-2", t("reader.window.delete"), () => {
				this.host.setTree(forgetView(this.host.tree(), w.id));
				this.host.save(this.host.all().filter((q) => q.id !== w.id));
				this.render();
			});
			row.addEventListener("click", () => {
				this.toggle(w.id);
			});
			this.dragRow(row, grip, rows, { view: w.id }, order);
		}
		rows.scrollTop = kept;
		this.standList();
	}
}

function inside(el: HTMLElement, x: number, y: number): boolean {
	const r = el.getBoundingClientRect();
	return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}

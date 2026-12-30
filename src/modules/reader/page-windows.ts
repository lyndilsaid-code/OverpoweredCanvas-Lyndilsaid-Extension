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
 */
import { setIcon } from "obsidian";
import type { I18nKey } from "../../i18n";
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
	/** Kept in every PDF: the path of the book it shows. */
	book?: string;
}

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
		if (!w || typeof w.id !== "string" || ![w.page, w.x, w.y, w.scale, w.left, w.top, w.w, w.h].every(real) || w.page! < 1) return [];
		return [{ id: w.id, page: Math.round(w.page!), x: w.x!, y: w.y!, scale: Math.min(SCALE.max, Math.max(SCALE.min, w.scale!)), left: w.left!, top: w.top!, w: Math.max(WINDOW_MIN.w, w.w!), h: Math.max(WINDOW_MIN.h, w.h!), open: w.open !== false, ...(typeof w.book === "string" && w.book ? { book: w.book } : {}) }];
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

export interface WindowsHost {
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
	/** What a window shows (null: its book is not open yet; the windows are drawn again when it is). */
	surface(parent: HTMLElement, w: PageWindow): PdfSurface | null;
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
	surface: PdfSurface;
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
	}

	destroy(): void {
		for (const id of [...this.shown.keys()]) this.drop(id);
		this.layer.remove();
		this.listEl?.remove();
	}

	surfaces(): PdfSurface[] {
		return [...this.shown.values()].map((s) => s.surface);
	}

	/** The window under a point of the screen: what it shows, or "bar" on the rest of it. */
	at(x: number, y: number): PdfSurface | "bar" | null {
		const over = [...this.shown.values()].filter((s) => inside(s.el, x, y)).sort((a, b) => Number(b.el.style.zIndex) - Number(a.el.style.zIndex))[0];
		if (!over) return this.listEl && inside(this.listEl, x, y) ? "bar" : null;
		return inside(over.body, x, y) ? over.surface : "bar";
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
		if (this.get(id)?.open) this.change(id, { open: false });
		else {
			this.host.save(this.alone().map((w) => (w.id === id ? { ...w, open: true, ...this.corner() } : w)));
			const w = this.get(id);
			if (w) this.turn(w);
		}
		this.render();
	}

	/** One panel: the one on screen turns to view `w`, when it is of the same book (another book's is made anew in its place). */
	private turn(w: PageWindow): void {
		if (this.host.many()) return;
		const s = [...this.shown.values()][0];
		if (!s || s.id === w.id || s.first.book !== w.book) return;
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
		const made = { ...now, id: Math.random().toString(36).slice(2, 10), ...(many ? { left: now.left + 24, top: now.top + 24 } : {}) };
		const { page, x, y, scale, w, h } = s.first;
		this.host.save([...this.host.all().map((q) => (q.id === now.id && !many ? { ...q, page, x, y, scale, w, h, open: false } : q)), made]);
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
		const names = windowNames(all, (w) => this.host.name(w));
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
		pin.toggle(!!this.host.pin);
		button("copy-plus", "reader.window.keepNew", () => this.keepAsNew(s)).dataset.window = "new";
		button("book-open", "reader.window.goTo", () => {
			const now = this.get(s.id);
			if (now) this.host.goTo(now);
		}).dataset.window = "go";
		button("x", "reader.window.close", () => {
			this.change(s.id, { open: false });
			this.render();
		}).dataset.window = "close";
		const s: Shown = { id: w.id, el, body, title, edgeButton, pin, surface, clean: [], timer: 0, placed: false, loaded: false, first: w };
		this.shown.set(w.id, s);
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
		const c = s.surface.corner();
		const w = this.get(s.id);
		if (!c || !w || !s.placed || (c.page === w.page && Math.hypot(c.x - w.x, c.y - w.y) < 1)) return;
		this.change(s.id, c);
		if (c.page !== w.page) this.render();
	}

	private edge(s: Shown, handle: HTMLElement, edge: { side: -1 | 0 | 1; foot: boolean }): void {
		draggable(handle, () => {
			const how = this.host.edge();
			const inner = s.surface.el;
			const from = { ...this.standing(s), scale: s.surface.pxPerUnit };
			const corner = s.surface.corner();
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
					else if (edge.side < 0) inner.scrollLeft = scrolled - (at.w - from.w);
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
		// This book's by page, then those of others.
		const of = (w: PageWindow) => (this.host.foreign(w) ? (w.book ?? "") : "");
		if (!all.length) rows.createDiv({ cls: "opc-reader-box-empty", text: t(this.host.empty ?? "reader.window.empty") });
		for (const w of [...all].sort((a, b) => of(a).localeCompare(of(b)) || a.page - b.page)) {
			const row = rows.createDiv({ cls: "opc-reader-window-row", attr: { "data-id": w.id, role: "button", "aria-label": t(w.open ? "reader.window.close" : "reader.window.open") } });
			row.toggleClass("is-open", w.open);
			setIcon(row.createSpan({ cls: "opc-reader-window-eye" }), w.open ? "eye" : "eye-off");
			row.createSpan({ cls: "opc-reader-box-text", text: names.get(w.id) ?? "" });
			if (w.book && this.host.pin) setIcon(row.createSpan({ cls: "opc-reader-window-pin", attr: { "aria-label": t("reader.window.pinned") } }), "pin");
			button(row, "trash-2", t("reader.window.delete"), () => {
				this.host.save(this.host.all().filter((q) => q.id !== w.id));
				this.render();
			});
			row.addEventListener("click", () => {
				this.toggle(w.id);
			});
		}
		rows.scrollTop = kept;
		this.standList();
	}
}

function inside(el: HTMLElement, x: number, y: number): boolean {
	const r = el.getBoundingClientRect();
	return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}

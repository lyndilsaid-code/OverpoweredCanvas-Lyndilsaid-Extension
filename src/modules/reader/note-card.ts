/** A note between the lines on screen: read, or open to be written (by hand or with the keyboard). */
import { MarkdownRenderer, Menu, setIcon, type App, type Component } from "obsidian";
import type { I18nKey, Translate } from "../../i18n";
import { inkHost } from "../drawing/api";
import { emptyNote, NOTE_PLACES, type BookNote } from "./book-notes";
import { NotePad, PAD_HEIGHT } from "./note-pad";

export interface NoteCardHost {
	app: App;
	view: Component;
	t: Translate;
	dark(): boolean;
	path(): string;
	save(note: BookNote): void;
	remove(note: BookNote): void;
	/** It opened or closed, or stands elsewhere now. */
	moved(card: NoteCard): void;
}

const PEN_ICONS: Record<string, string> = { pen: "pen", fountain: "pen-tool", ballpoint: "pen-line", pencil: "pencil", marker: "brush", highlighter: "highlighter" };
const SIZES = [1, 2, 3, 4.5, 7, 12];

export class NoteCard {
	readonly el = createDiv({ cls: "opc-book-note" });
	open = false;
	private way: "pen" | "text" = "pen";
	private pad: NotePad | null = null;
	private head: HTMLElement | null = null;
	private area: HTMLTextAreaElement | null = null;

	constructor(private readonly host: NoteCardHost, public note: BookNote) {
		// What is done in the note is not done to the book under it.
		for (const type of ["pointerdown", "click", "dblclick", "keydown", "keyup", "paste", "copy", "cut", "contextmenu", "touchstart"]) this.el.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
		this.el.addEventListener("click", (e) => {
			if (!this.open && !(e.target as HTMLElement).closest("a")) this.setOpen(true);
		});
		this.render();
	}

	private label(b: HTMLElement, key: I18nKey): void {
		b.setAttribute("aria-label", this.host.t(key));
	}

	/** The note changed in another view. */
	update(note: BookNote): void {
		if (note === this.note) return;
		this.note = note;
		if (this.open) return;
		this.render();
	}

	setOpen(on: boolean, way?: "pen" | "text"): void {
		if (on === this.open && !way) return;
		this.open = on;
		if (on) this.way = way ?? (this.note.text && !this.note.ink?.strokes.length ? "text" : inkHost.api?.pens ? "pen" : "text");
		if (!on && emptyNote(this.note)) {
			this.host.remove(this.note);
			return;
		}
		this.render();
		this.host.moved(this);
	}

	private change(patch: Partial<BookNote>): void {
		this.note = { ...this.note, ...patch };
		this.host.save(this.note);
	}

	private render(): void {
		const { el, note } = this;
		this.pad?.destroy();
		this.pad = null;
		this.area = null;
		el.empty();
		el.dataset.place = note.place;
		el.toggleClass("is-open", this.open);
		// Only a sign: in the text, or for a note on the printed page.
		const sign = el.createEl("button", { cls: "opc-book-note-sign" });
		setIcon(sign, "sticky-note");
		this.label(sign, "reader.note.open");
		this.head = this.open ? el.createDiv({ cls: "opc-book-note-head" }) : null;
		const body = el.createDiv({ cls: "opc-book-note-body" });
		if (this.open && this.way === "text") this.write(body);
		else if (note.text?.trim()) {
			const shown = body.createDiv({ cls: "opc-book-note-text markdown-rendered", attr: { dir: "auto" } });
			void MarkdownRenderer.render(this.host.app, note.text, shown, this.host.path(), this.host.view);
			if (this.open) shown.addEventListener("click", () => this.setOpen(true, "text"));
		}
		const writes = this.open && this.way === "pen";
		if (writes || note.ink?.strokes.length) {
			this.pad = new NotePad(body, note.ink ?? { w: Math.max(40, body.clientWidth || 600), h: PAD_HEIGHT, strokes: [] }, {
				dark: () => this.host.dark(),
				changed: (ink) => this.change({ ink }),
				drawn: () => this.tools(),
			});
			this.pad.setEditable(writes);
		}
		this.tools();
	}

	private write(body: HTMLElement): void {
		const area = (this.area = body.createEl("textarea", { cls: "opc-book-note-area", attr: { dir: "auto", placeholder: this.host.t("reader.note.hint"), rows: "2" } }));
		area.value = this.note.text ?? "";
		const tall = () => {
			area.style.height = "auto";
			area.style.height = `${area.scrollHeight + 2}px`;
		};
		area.addEventListener("input", () => {
			this.change({ text: area.value });
			tall();
		});
		area.addEventListener("keydown", (e) => e.key === "Escape" && this.setOpen(false));
		window.setTimeout(() => {
			if (this.area !== area) return;
			tall();
			area.focus({ preventScroll: true });
		}, 30);
	}

	private tools(): void {
		const row = this.head;
		if (!row) return;
		row.empty();
		const button = (icon: string, key: I18nKey, run: (e: MouseEvent) => void, on = false) => {
			const b = row.createEl("button", { cls: "clickable-icon opc-book-note-button" });
			setIcon(b, icon);
			this.label(b, key);
			b.toggleClass("is-active", on);
			b.addEventListener("mousedown", (e) => e.preventDefault());
			b.addEventListener("click", run);
			return b;
		};
		const pad = this.pad;
		const pens = inkHost.api?.pens?.();
		if (pens) button("pen-line", "reader.note.pen", () => this.setOpen(true, "pen"), this.way === "pen");
		button("type", "reader.note.type", () => this.setOpen(true, "text"), this.way === "text");
		if (this.way === "pen" && pad && pens) {
			const rack = row.createDiv({ cls: "opc-book-note-pens" });
			pens.list.forEach((p, i) => {
				const b = rack.createEl("button", { cls: "clickable-icon opc-book-note-pen" });
				setIcon(b, PEN_ICONS[p.tool] ?? "pen");
				b.style.setProperty("--opc-color", p.color);
				b.setAttribute("aria-label", `${this.host.t(`drawing.tool.${p.tool}` as I18nKey)} ${p.size}`);
				const on = !pad.erasing && i === pens.at;
				b.toggleClass("is-active", on);
				b.addEventListener("click", (e) => {
					pad.erasing = false;
					if (on) return this.sizes(e, i, p.size);
					inkHost.api?.usePen?.(i);
					window.setTimeout(() => this.tools(), 0);
				});
			});
			button("eraser", "reader.note.erase", () => {
				pad.erasing = !pad.erasing;
				this.tools();
			}, pad.erasing);
			button("undo-2", "reader.note.undo", () => {
				pad.undo();
				this.tools();
			}).toggleClass("is-disabled", !pad.canUndo());
		}
		row.createDiv({ cls: "opc-book-note-gap" });
		button("more-vertical", "reader.note.more", (e) => this.menu(e)).addClass("opc-book-note-more");
		button("check", "reader.note.done", (e) => {
			// (Not also a tap on the closed note, which would open it again.)
			e.stopPropagation();
			this.setOpen(false);
		}).addClass("opc-book-note-done");
	}

	private sizes(e: MouseEvent, at: number, now: number): void {
		const menu = new Menu();
		for (const n of SIZES) menu.addItem((i) => i.setTitle(`${n} px`).setChecked(n === now).onClick(() => {
			inkHost.api?.usePen?.(at, n);
			window.setTimeout(() => this.tools(), 0);
		}));
		menu.showAtMouseEvent(e);
	}

	private menu(e: MouseEvent): void {
		const t = this.host.t;
		const menu = new Menu();
		for (const place of NOTE_PLACES) menu.addItem((i) => i.setTitle(t(`reader.note.place.${place}`)).setIcon({ text: "rows-3", side: "panel-right", icon: "sticky-note" }[place]).setChecked(this.note.place === place).onClick(() => {
			this.change({ place });
			this.el.dataset.place = place;
			this.host.moved(this);
		}));
		menu.addSeparator();
		for (const cut of [false, true]) menu.addItem((i) => i.setTitle(t(cut ? "reader.note.cut" : "reader.note.under")).setChecked(!!this.note.cut === cut).onClick(() => {
			this.change({ cut: cut || undefined });
			this.host.moved(this);
		}));
		menu.addSeparator();
		menu.addItem((i) => i.setTitle(t("reader.note.delete")).setIcon("trash-2").setWarning(true).onClick(() => this.host.remove(this.note)));
		menu.showAtMouseEvent(e);
	}

	repaint(): void {
		this.pad?.paint();
	}

	destroy(): void {
		this.pad?.destroy();
		this.pad = null;
		this.el.remove();
	}
}

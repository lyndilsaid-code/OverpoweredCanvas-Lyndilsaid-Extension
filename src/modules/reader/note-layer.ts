/** The notes between the lines of the book on screen: their cards, kept while the pages come and go. */
import { Notice, type App, type Component } from "obsidian";
import type { Translate } from "../../i18n";
import { randomId } from "../shared";
import { emptyNote, type BookNote, type NoteStore } from "./book-notes";
import { ConfirmModal } from "./library";
import { NoteCard } from "./note-card";
import type { PdfSurface } from "./pdf-surface";

export interface NoteLayerHost {
	app: App;
	view: Component;
	t: Translate;
	dark(): boolean;
}

export class NoteLayer {
	private readonly cards = new Map<string, NoteCard>();
	private readonly off: () => void;

	constructor(private readonly host: NoteLayerHost, readonly store: NoteStore, private readonly surface: PdfSurface) {
		surface.noteSource = (page) => store.on(page).map((note) => {
			const card = this.card(note);
			return { note, el: card.el, open: card.open };
		});
		this.off = store.onChange((by) => by !== this && this.fromElsewhere());
		surface.showNotes();
	}

	private card(note: BookNote): NoteCard {
		let card = this.cards.get(note.id);
		if (!card) {
			card = new NoteCard({
				...this.host,
				path: () => this.store.book.path,
				save: (n) => this.store.put(n, this),
				remove: (n) => this.remove(n),
				moved: (c) => this.moved(c),
			}, note);
			this.cards.set(note.id, card);
		}
		return card;
	}

	private moved(card: NoteCard): void {
		// One open at a time: the fast ink of a screen that has it is for one sheet.
		if (card.open) for (const c of [...this.cards.values()]) if (c !== card && c.open) c.setOpen(false);
		this.surface.showNotes(card.note.page);
	}

	private fromElsewhere(): void {
		for (const [id, card] of [...this.cards]) {
			const note = this.store.get(id);
			if (note) card.update(note);
			else this.drop(id);
		}
		this.surface.showNotes();
	}

	private drop(id: string): void {
		this.cards.get(id)?.destroy();
		this.cards.delete(id);
	}

	private remove(note: BookNote): void {
		const go = () => {
			this.store.remove(note.id, this);
			this.drop(note.id);
			this.surface.showNotes(note.page);
		};
		if (emptyNote(note)) return go();
		const t = this.host.t;
		new ConfirmModal(this.host.app, t("reader.note.deleteAsk"), { ok: t("reader.note.delete"), cancel: t("common.cancel") }, go).open();
	}

	/** A new note, open to be written. */
	add(spot: { page: number; item: number; words: string } | null): void {
		if (!spot) return void new Notice(this.host.t("reader.note.noText"));
		const note: BookNote = { id: randomId(10), ...spot, place: "text", at: Date.now() };
		this.store.put(note, this);
		const card = this.card(note);
		card.setOpen(true);
		void this.surface.goToNote(note.page, card.el, true);
	}

	/** The look of the page changed (dark pages): the handwriting is drawn again. */
	redraw(): void {
		for (const c of this.cards.values()) c.repaint();
	}

	destroy(): void {
		this.off();
		this.surface.noteSource = null;
		for (const id of [...this.cards.keys()]) {
			const note = this.store.get(id);
			if (note && emptyNote(note)) this.store.remove(id, this);
			this.drop(id);
		}
	}
}

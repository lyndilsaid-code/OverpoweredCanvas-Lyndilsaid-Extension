/**
 * Notes between the lines of a book (Lyndilsaid Extension, 2 Jan): words and handwriting of one's own
 * in a PDF's flowing text, which makes room for them. They are tied to the words they follow, not to
 * a place on the page, and live beside the book ("Book.pdf.notes.json"): a file of their own, so a
 * version of the plugin that does not know them never writes over them. The PDF is never changed.
 */
import { TFile, normalizePath, type App } from "obsidian";
import type { Stroke } from "../../data/schema";
import { SIDECAR_SUFFIX } from "./highlights";
import { WORDS_SUFFIX } from "./ocr-words";

export const NOTES_SUFFIX = ".notes.json";
/** What the reader keeps beside a book: not shown among the files. */
export const isSideFile = (path: string): boolean => path.endsWith(SIDECAR_SUFFIX) || path.endsWith(NOTES_SUFFIX) || path.endsWith(WORDS_SUFFIX);
export const notesPath = (book: string): string => `${book}${NOTES_SUFFIX}`;

/** In the text (it makes room), beside it (the text goes round it), or only a small sign. */
export const NOTE_PLACES = ["text", "side", "icon"] as const;
export type NotePlace = (typeof NOTE_PLACES)[number];

export interface BookNote {
	id: string;
	/** The page and its text item the note comes after. */
	page: number;
	item: number;
	/** That item's words, to find it again if the file changes. */
	words: string;
	/** Right after those words, not under their paragraph. */
	cut?: boolean;
	place: NotePlace;
	/** Markdown. */
	text?: string;
	/** Handwriting, and the size of the sheet it was written on (px). */
	ink?: { w: number; h: number; strokes: Stroke[] };
	at: number;
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** What can be used of the notes in a file. */
export function readNotes(raw: unknown): BookNote[] {
	const list = (raw as { notes?: unknown } | null)?.notes;
	if (!Array.isArray(list)) return [];
	const seen = new Set<string>();
	return (list as Partial<BookNote>[]).flatMap((n) => {
		if (!n || typeof n.id !== "string" || seen.has(n.id) || !num(n.page) || n.page < 1 || !num(n.item) || n.item < 0) return [];
		seen.add(n.id);
		const ink = n.ink && num(n.ink.w) && num(n.ink.h) && n.ink.w > 0 && n.ink.h > 0 && Array.isArray(n.ink.strokes) ? { w: n.ink.w, h: n.ink.h, strokes: n.ink.strokes.filter((s) => s && typeof s.id === "string" && typeof s.color === "string" && num(s.size) && Array.isArray(s.pts) && s.pts.length >= 3 && s.pts.every(num)) } : undefined;
		return [{ id: n.id, page: n.page, item: n.item, words: typeof n.words === "string" ? n.words : "", ...(n.cut === true ? { cut: true } : {}), place: NOTE_PLACES.includes(n.place as NotePlace) ? n.place! : "text", ...(typeof n.text === "string" && n.text ? { text: n.text } : {}), ...(ink ? { ink } : {}), at: num(n.at) ? n.at : 0 }];
	});
}

export const emptyNote = (n: BookNote): boolean => !n.text?.trim() && !n.ink?.strokes.length;

/** The item a note comes after among the page's words: its own, else the nearest with the same words (-1: none). */
export function itemOf(words: readonly string[], n: Pick<BookNote, "item" | "words">): number {
	if (words[n.item] !== undefined && (!n.words || words[n.item] === n.words)) return n.item;
	let best = -1;
	words.forEach((w, i) => {
		if (w === n.words && (best < 0 || Math.abs(i - n.item) < Math.abs(best - n.item))) best = i;
	});
	return best >= 0 ? best : Math.min(n.item, words.length - 1);
}

const SAVE_MS = 700;

/** The notes of one book, shared by every view of it. */
export class NoteStore {
	private list: BookNote[] = [];
	private timer = 0;
	private writing: Promise<void> = Promise.resolve();
	private last = "";
	private readonly listeners = new Set<(by: unknown) => void>();

	constructor(private readonly app: App, readonly book: TFile) {}

	private file(): TFile | null {
		const f = this.app.vault.getAbstractFileByPath(normalizePath(notesPath(this.book.path)));
		return f instanceof TFile ? f : null;
	}

	async load(): Promise<void> {
		const file = this.file();
		if (!file) return;
		const text = await this.app.vault.read(file);
		if (text === this.last) return;
		try {
			this.list = readNotes(JSON.parse(text));
			this.last = text;
		} catch {
			// Cut short by a sync: what is here stays, the whole file comes with the next change.
		}
	}

	/** The file changed on the disk (another device): its notes are shown, unless some here still wait to be written. */
	async reload(): Promise<void> {
		if (this.timer) return;
		await this.writing.catch(() => undefined);
		const was = this.last;
		await this.load();
		if (this.last !== was) this.tell(null);
	}

	all(): readonly BookNote[] {
		return this.list;
	}

	on(page: number): BookNote[] {
		return this.list.filter((n) => n.page === page).sort((a, b) => a.item - b.item || a.at - b.at);
	}

	get(id: string): BookNote | undefined {
		return this.list.find((n) => n.id === id);
	}

	/** `by`: who changes it, and need not be told. */
	put(note: BookNote, by: unknown): void {
		const i = this.list.findIndex((n) => n.id === note.id);
		if (i < 0) this.list.push(note);
		else this.list[i] = note;
		this.saveSoon();
		this.tell(by);
	}

	remove(id: string, by: unknown): void {
		this.list = this.list.filter((n) => n.id !== id);
		this.saveSoon();
		this.tell(by);
	}

	onChange(run: (by: unknown) => void): () => void {
		this.listeners.add(run);
		return () => this.listeners.delete(run);
	}

	private tell(by: unknown): void {
		for (const l of [...this.listeners]) l(by);
	}

	private saveSoon(): void {
		window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => void this.flush(), SAVE_MS);
	}

	flush(): Promise<void> {
		if (this.timer) {
			window.clearTimeout(this.timer);
			this.timer = 0;
			this.writing = this.writing.catch(() => undefined).then(async () => {
				// (A note just opened and still empty is not kept.)
				const notes = this.list.filter((n) => !emptyNote(n));
				const text = JSON.stringify({ version: 1, notes });
				const file = this.file();
				if (text === this.last || (!file && !notes.length)) return;
				this.last = text;
				if (file) await this.app.vault.modify(file, text);
				else await this.app.vault.create(normalizePath(notesPath(this.book.path)), text);
			});
		}
		return this.writing;
	}
}

/** The books whose notes are open now. */
export class BookNotes {
	private readonly open = new Map<string, { store: NoteStore; ready: Promise<void>; users: number }>();

	constructor(private readonly app: App) {}

	async use(book: TFile): Promise<NoteStore> {
		let o = this.open.get(book.path);
		if (!o) {
			const store = new NoteStore(this.app, book);
			this.open.set(book.path, (o = { store, ready: store.load(), users: 0 }));
		}
		o.users++;
		await o.ready;
		return o.store;
	}

	leave(store: NoteStore): void {
		const o = this.open.get(store.book.path);
		if (!o || o.store !== store) return;
		o.users--;
		void store.flush().finally(() => {
			if (o.users <= 0 && this.open.get(store.book.path) === o) this.open.delete(store.book.path);
		});
	}

	renamed(from: string, to: string): void {
		const o = this.open.get(from);
		if (!o) return;
		this.open.delete(from);
		this.open.set(to, o);
	}

	modified(path: string): void {
		if (path.endsWith(NOTES_SUFFIX)) void this.open.get(path.slice(0, -NOTES_SUFFIX.length))?.store.reload();
	}
}

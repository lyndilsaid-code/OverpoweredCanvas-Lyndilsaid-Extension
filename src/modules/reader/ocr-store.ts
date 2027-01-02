/** The words read from the pictures of a book, kept beside it; every view of the book shares them. */
import { TFile, normalizePath, type App } from "obsidian";
import { logError } from "../../core/log";
import { WORDS_SUFFIX, readWords, wordsPath, type OcrWord } from "./ocr-words";

const SAVE_MS = 400;

export class WordStore {
	private pages = new Map<number, OcrWord[]>();
	private timer = 0;
	private writing: Promise<void> = Promise.resolve();
	private last = "";
	private by = "";
	private readonly listeners = new Set<(page: number) => void>();

	constructor(private readonly app: App, readonly book: TFile) {}

	private file(): TFile | null {
		const f = this.app.vault.getAbstractFileByPath(normalizePath(wordsPath(this.book.path)));
		return f instanceof TFile ? f : null;
	}

	async load(): Promise<void> {
		const file = this.file();
		if (!file) return;
		const text = await this.app.vault.read(file);
		if (text === this.last) return;
		try {
			const raw = JSON.parse(text) as { by?: unknown };
			this.pages = readWords(raw);
			this.by = typeof raw.by === "string" ? raw.by : "";
			this.last = text;
		} catch {
			// Cut short by a sync: what is here stays, the whole file comes with the next change.
		}
	}

	/** The file changed on the disk (another device). */
	async reload(): Promise<void> {
		if (this.timer) return;
		await this.writing.catch(() => undefined);
		const [was, before] = [this.last, this.pages];
		await this.load();
		if (this.last === was) return;
		for (const n of new Set([...before.keys(), ...this.pages.keys()])) if (JSON.stringify(before.get(n)) !== JSON.stringify(this.pages.get(n))) this.tell(n);
	}

	on(page: number): readonly OcrWord[] {
		return this.pages.get(page) ?? [];
	}

	/** Was this page read already (even if nothing was found on it)? */
	has(page: number): boolean {
		return this.pages.has(page);
	}

	/** New words go after those the page has: the numbers of the old ones stay. */
	add(page: number, words: readonly OcrWord[], by: string): void {
		if (this.pages.has(page) && !words.length) return;
		this.pages.set(page, [...this.on(page), ...words]);
		this.by = by;
		this.saveSoon();
		if (words.length) this.tell(page);
	}

	/** Other letters for some of its words (places made before still cover the whole words). */
	correct(page: number, texts: ReadonlyMap<number, string>): void {
		const list = this.pages.get(page);
		if (!list || !texts.size) return;
		this.pages.set(page, list.map((w, i) => {
			const text = texts.get(i);
			return text === undefined || text === w.text ? w : { ...w, text, was: w.was ?? w.text.length };
		}));
		this.saveSoon();
		this.tell(page);
	}

	onChange(run: (page: number) => void): () => void {
		this.listeners.add(run);
		return () => this.listeners.delete(run);
	}

	private tell(page: number): void {
		for (const l of [...this.listeners]) l(page);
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
				const text = JSON.stringify({ version: 1, by: this.by, pages: Object.fromEntries([...this.pages].sort((a, b) => a[0] - b[0])) });
				if (text === this.last) return;
				const file = this.file();
				this.last = text;
				if (file) await this.app.vault.modify(file, text);
				else await this.app.vault.create(normalizePath(wordsPath(this.book.path)), text);
			}).catch((e) => logError("[overpowered-canvas] reader: keep the words read", e));
		}
		return this.writing;
	}
}

const stores = new WeakMap<App, Map<string, { store: WordStore; ready: Promise<void> }>>();

/** The words read in a book, once loaded. */
export async function bookWords(app: App, book: TFile): Promise<WordStore> {
	let all = stores.get(app);
	if (!all) stores.set(app, (all = new Map()));
	let o = all.get(book.path);
	if (!o) {
		const store = new WordStore(app, book);
		all.set(book.path, (o = { store, ready: store.load().catch(() => undefined) }));
	}
	await o.ready;
	return o.store;
}

export const wordFiles = {
	renamed(app: App, from: string, to: string): void {
		const all = stores.get(app);
		const o = all?.get(from);
		if (!all || !o) return;
		all.delete(from);
		all.set(to, o);
	},
	modified(app: App, path: string): void {
		if (path.endsWith(WORDS_SUFFIX)) void stores.get(app)?.get(path.slice(0, -WORDS_SUFFIX.length))?.store.reload();
	},
	deleted(app: App, book: string): void {
		stores.get(app)?.delete(book);
	},
};

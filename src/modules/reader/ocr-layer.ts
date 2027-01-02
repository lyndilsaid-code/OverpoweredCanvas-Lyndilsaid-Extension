/** Reading the words of pictures from the reader: its menu, what it says while it works, and corrections. */
import { Menu, Notice, type App, type TFile } from "obsidian";
import { logError } from "../../core/log";
import type { Translate } from "../../i18n";
import { TextPromptModal } from "../../ui/text-prompt";
import { anchorPage, anchorRect, type Anchor } from "./links";
import type { PdfSurface } from "./pdf-surface";
import { ENGINE_SIZE } from "./ocr-engine";
import { engineOf, ownLetters, readPage } from "./ocr-read";
import { bookWords } from "./ocr-store";
import { spreadWords } from "./ocr-words";

export interface ReadWordsHost {
	app: App;
	t: Translate;
	el: HTMLElement;
	/** The tool that draws round the part to read. */
	draw(): void;
	shown(): boolean;
	show(on: boolean): void;
	/** Words of a page were corrected: what is kept of them elsewhere is put right. */
	corrected(surface: PdfSurface, page: number): void;
}

export class ReadWords {
	/** Counts the work asked for: a new one, or Stop, ends the one before. */
	private run = 0;
	private busy = false;
	private sign: HTMLElement | null = null;

	constructor(private readonly host: ReadWordsHost, private readonly book: TFile, private readonly surface: PdfSurface) {}

	menu(at: { x: number; y: number }): void {
		const { t } = this.host;
		const menu = new Menu();
		const n = this.surface.currentPageNumber();
		if (this.busy) menu.addItem((i) => i.setTitle(t("reader.ocr.stop")).setIcon("square").onClick(() => this.stop()));
		else {
			menu.addItem((i) => i.setTitle(t("reader.ocr.part")).setIcon("square-dashed").onClick(() => this.host.draw()));
			menu.addItem((i) => i.setTitle(t("reader.ocr.page", { n })).setIcon("file-text").onClick(() => void this.page(n)));
			menu.addItem((i) => i.setTitle(t("reader.ocr.all")).setIcon("book-open").onClick(() => void this.all()));
		}
		menu.addSeparator();
		const on = this.host.shown();
		menu.addItem((i) => i.setTitle(t("reader.ocr.show")).setIcon("eye").setChecked(on).onClick(() => this.host.show(!on)));
		menu.showAtPosition(at);
	}

	page(n: number): Promise<void> {
		return this.work(async (on) => this.said(await this.one(n, undefined, on)));
	}

	/** A part of a page, by its place. */
	part(anchor: Anchor | null): Promise<void> {
		const [n, rect] = [anchor && anchorPage(anchor), anchor && anchorRect(anchor)];
		if (!n || !rect) return Promise.resolve();
		return this.work(async (on) => this.said(await this.one(n, rect as [number, number, number, number], on)));
	}

	/** Every page that has no words of its own, from the one being read on, then those before. */
	all(): Promise<void> {
		return this.work(async (on) => {
			const doc = this.surface.document;
			if (!doc) return;
			const store = await bookWords(this.host.app, this.book);
			const from = this.surface.currentPageNumber();
			const pages: number[] = [];
			for (let k = 0; k < doc.numPages; k++) {
				const n = ((from - 1 + k) % doc.numPages) + 1;
				if (k % 20 === 0) this.say(this.host.t("reader.ocr.looking", { n: k + 1, all: doc.numPages }));
				if (store.has(n)) continue;
				const letters = (await ownLetters(await doc.getPage(n))).reduce((s, i) => s + i.str!.trim().length, 0);
				if (!on()) return;
				if (letters < 20) pages.push(n);
			}
			if (!pages.length) return void new Notice(this.host.t("reader.ocr.allHave"));
			let words = 0;
			for (const [i, n] of pages.entries()) {
				this.say(this.host.t("reader.ocr.readingOf", { n: i + 1, all: pages.length }));
				words += await readPage(this.host.app, doc, n, store);
				if (!on()) return;
			}
			this.said(words);
		});
	}

	private async one(n: number, rect: [number, number, number, number] | undefined, on: () => boolean): Promise<number | null> {
		const doc = this.surface.document;
		if (!doc) return null;
		const store = await bookWords(this.host.app, this.book);
		this.say(this.host.t("reader.ocr.reading"));
		const found = await readPage(this.host.app, doc, n, store, rect);
		return on() ? found : null;
	}

	private said(words: number | null): void {
		if (words === null) return;
		new Notice(this.host.t(words ? "reader.ocr.found" : "reader.ocr.none", { n: words }), 6000);
		if (words) this.surface.flashRead();
	}

	private async work(run: (on: () => boolean) => Promise<void>): Promise<void> {
		const { app, t } = this.host;
		if (this.busy) return void new Notice(t("reader.ocr.busy"));
		this.busy = true;
		const mine = ++this.run;
		const on = () => this.run === mine;
		try {
			const engine = engineOf(app);
			const mb = Math.round(ENGINE_SIZE / 1e6);
			const here = await engine.here();
			this.say(here ? t("reader.ocr.starting") : t("reader.ocr.getting", { mb, done: 0 }));
			try {
				await engine.ready((done) => on() && this.say(t("reader.ocr.getting", { mb, done: Math.round(done * 100) })));
			} catch (e) {
				logError("[overpowered-canvas] reader: word reader", e);
				if (on()) new Notice(t(here ? "reader.ocr.noStart" : "reader.ocr.noNet", { error: e instanceof Error ? e.message : String(e) }), 12_000);
				return;
			}
			if (on()) await run(on);
		} catch (e) {
			logError("[overpowered-canvas] reader: read words", e);
			if (on()) new Notice(t("reader.ocr.failed", { error: e instanceof Error ? e.message : String(e) }), 12_000);
		} finally {
			if (on()) {
				this.busy = false;
				this.sign?.remove();
				this.sign = null;
			}
		}
	}

	private say(text: string): void {
		if (!this.sign) {
			this.sign = this.host.el.createDiv({ cls: "opc-reader-ocr-sign", attr: { role: "status" } });
			this.sign.createSpan();
			const b = this.sign.createEl("button", { text: this.host.t("reader.ocr.stop") });
			b.addEventListener("click", () => this.stop());
		}
		this.sign.querySelector("span")!.textContent = text;
	}

	/** Ends the reading (the pages read so far stay). */
	stop(): void {
		this.run++;
		this.busy = false;
		this.sign?.remove();
		this.sign = null;
	}

	/** Asks for the right letters of the words of a place. */
	correct(anchor: Anchor): void {
		const { app, t } = this.host;
		const at = this.surface.readWordsOf(anchor);
		if (!at) return;
		const was = at.words.map((w) => w.text).join(" ");
		new TextPromptModal(app, t, { title: t("reader.ocr.correct"), help: t("reader.ocr.correctHelp"), value: was }, (text) => {
			if (text === was) return;
			void bookWords(app, this.book).then(async (store) => {
				store.correct(at.page, spreadWords(at.words, text));
				await this.surface.settled(at.page);
				this.host.corrected(this.surface, at.page);
			});
		}).open();
	}
}

/** The windows of ink-words: the search of the notes, a note's words, and how the handwriting is read. */
import { Modal, Notice, Setting, setIcon, type App } from "obsidian";
import type { InkWords } from "../../data/schema";
import type { Translate } from "../../i18n";
import { around, find, type Found, type Searched } from "./find";
import { countTags, readTags } from "./tags";

const WAIT = 180;

export class SearchModal extends Modal {
	private list!: HTMLElement;
	private notes: Searched[] | null = null;
	private timer = 0;
	private chips!: HTMLElement;
	private field!: HTMLInputElement;

	constructor(
		app: App,
		private readonly t: Translate,
		private readonly load: () => Promise<Searched[]>,
		private query: string,
		private readonly open2: (found: Found) => void,
		/** More buttons under the field: this note's words, reading the handwriting. */
		private readonly extra: { icon: string; label: string; act: () => void }[],
	) {
		super(app);
	}

	override onOpen(): void {
		this.modalEl.addClass("opc-words");
		this.setTitle(this.t("inkWords.search"));
		const field = this.contentEl.createEl("input", { type: "search", cls: "opc-words-field", attr: { placeholder: this.t("inkWords.search.hint"), "aria-label": this.t("inkWords.search") } });
		this.field = field;
		field.value = this.query;
		field.addEventListener("input", () => {
			this.query = field.value;
			window.clearTimeout(this.timer);
			this.timer = window.setTimeout(() => this.draw(), WAIT);
		});
		const row = this.contentEl.createDiv({ cls: "opc-words-row" });
		for (const e of this.extra) {
			const b = row.createEl("button");
			setIcon(b.createSpan(), e.icon);
			b.createSpan({ text: e.label });
			b.addEventListener("click", () => {
				this.close();
				e.act();
			});
		}
		this.chips = this.contentEl.createDiv({ cls: "opc-words-row opc-words-tags" });
		this.list = this.contentEl.createDiv({ cls: "opc-words-list", attr: { "aria-live": "polite" } });
		window.setTimeout(() => field.focus(), 0);
		void this.load().then((n) => {
			this.notes = n;
			this.draw();
		});
	}

	override onClose(): void {
		window.clearTimeout(this.timer);
		this.contentEl.empty();
	}

	/** The tags of the notes, to tap: shown until words are asked. */
	private drawTags(): void {
		this.chips.empty();
		const asked = this.query.split(/\s+/).filter((w) => w.startsWith("#")).map((w) => w.slice(1).toLowerCase());
		if (this.query.trim() && !asked.length) return;
		for (const [tag, n] of countTags(this.notes ?? []).slice(0, 60)) {
			const on = asked.includes(tag.toLowerCase());
			const b = this.chips.createEl("button", { cls: "opc-words-tag", attr: { "aria-pressed": String(on) } });
			b.createSpan({ text: `#${tag}` });
			b.createSpan({ cls: "opc-words-count", text: String(n) });
			b.addEventListener("click", () => {
				// A word still being typed after "#" gives way to the tag tapped.
				const rest = this.query.split(/\s+/).filter((w) => w && w.toLowerCase() !== `#${tag.toLowerCase()}` && !(w.startsWith("#") && !countTags(this.notes ?? []).some(([g]) => `#${g.toLowerCase()}` === w.toLowerCase())));
				this.query = [...rest, ...(on ? [] : [`#${tag}`])].join(" ");
				this.field.value = this.query;
				this.draw();
			});
		}
	}

	private draw(): void {
		if (!this.notes || !this.list.isConnected) return;
		this.drawTags();
		this.list.empty();
		const found = find(this.notes, this.query);
		if (!found.length) {
			if (this.query.trim()) this.list.setText(this.t("inkWords.search.none"));
			return;
		}
		for (const f of found) {
			const b = this.list.createEl("button", { cls: "opc-words-found" });
			b.createEl("strong", { text: f.title });
			if (f.said) {
				const line = b.createDiv();
				if (f.said.ids) setIcon(line.createSpan(), "pen-line");
				line.createSpan({ text: around(f.said.text || f.said.alt || "", this.query) });
			}
			b.addEventListener("click", () => {
				this.close();
				this.open2(f);
			});
		}
	}
}

/** The tags of a note or of some handwriting: the ones in use to tap, and new ones to write. */
export class TagModal extends Modal {
	constructor(
		app: App,
		private readonly t: Translate,
		private readonly title: string,
		private readonly now: readonly string[],
		/** Tags used anywhere, the most used first. */
		private readonly known: () => Promise<string[]>,
		private readonly done: (tags: string[]) => void,
	) {
		super(app);
	}

	override onOpen(): void {
		const { t, contentEl } = this;
		this.modalEl.addClass("opc-words");
		this.setTitle(this.title);
		let tags = [...this.now];
		let known: string[] = [];
		const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
		const field = contentEl.createEl("input", { type: "text", cls: "opc-words-field", attr: { placeholder: t("inkWords.tags.hint"), "aria-label": t("inkWords.tags.new") } });
		const chips = contentEl.createDiv({ cls: "opc-words-row opc-words-tags" });
		const draw = () => {
			chips.empty();
			for (const tag of [...tags, ...known.filter((k) => !tags.some((o) => same(o, k)))]) {
				const on = tags.includes(tag);
				const b = chips.createEl("button", { cls: "opc-words-tag", text: `#${tag}`, attr: { "aria-pressed": String(on) } });
				b.addEventListener("click", () => {
					tags = on ? tags.filter((o) => o !== tag) : [...tags, tag];
					if (on && !known.some((k) => same(k, tag))) known = [tag, ...known];
					draw();
				});
			}
		};
		const take = () => {
			for (const tag of readTags(field.value)) if (!tags.some((o) => same(o, tag))) tags.push(known.find((k) => same(k, tag)) ?? tag);
			field.value = "";
		};
		field.addEventListener("keydown", (e) => {
			if (e.key !== "Enter" || e.isComposing) return;
			e.preventDefault();
			if (!field.value.trim()) return save();
			take();
			draw();
		});
		const save = () => {
			take();
			this.close();
			this.done(tags);
		};
		draw();
		new Setting(contentEl).addButton((b) => b.setButtonText(t("infinitePaper.marks.ok")).setCta().onClick(save));
		void this.known().then((k) => {
			known = k.slice(0, 60);
			if (chips.isConnected) draw();
		});
		window.setTimeout(() => field.focus(), 0);
	}

	override onClose(): void {
		this.contentEl.empty();
	}
}

/** One field for words: typed, dictated or written with the keyboard. */
export class WriteModal extends Modal {
	constructor(
		app: App,
		private readonly t: Translate,
		private readonly start: string,
		private readonly done: (text: string) => void,
	) {
		super(app);
	}

	override onOpen(): void {
		this.setTitle(this.t("inkWords.write"));
		this.contentEl.createEl("p", { text: this.t("inkWords.write.hint") });
		const area = this.contentEl.createEl("textarea", { cls: "opc-words-area", attr: { rows: "2", "aria-label": this.t("inkWords.write") } });
		area.value = this.start;
		const save = () => {
			this.close();
			this.done(area.value);
		};
		area.addEventListener("keydown", (e) => {
			if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
			e.preventDefault();
			save();
		});
		new Setting(this.contentEl).addButton((b) => b.setButtonText(this.t("infinitePaper.marks.ok")).setCta().onClick(save));
		window.setTimeout(() => {
			area.focus();
			area.select();
		}, 0);
	}

	override onClose(): void {
		this.contentEl.empty();
	}
}

/** What a note says: the free words, and each line read, which can be put right. */
export class DataModal extends Modal {
	constructor(
		app: App,
		private readonly t: Translate,
		private readonly get: () => { free: string; words: InkWords[]; waiting: number },
		private readonly setFree: (text: string) => void,
		private readonly fix: (words: InkWords, text: string) => void,
		private readonly show: (words: InkWords) => void,
		/** Null: nothing can read handwriting on this device. */
		private readonly readNow: ((again: boolean) => Promise<void>) | null,
	) {
		super(app);
	}

	override onOpen(): void {
		this.modalEl.addClass("opc-words");
		this.setTitle(this.t("inkWords.data"));
		this.draw();
	}

	override onClose(): void {
		const area = this.contentEl.querySelector<HTMLTextAreaElement>(".opc-words-free");
		if (area && area.value !== this.get().free) this.setFree(area.value);
		this.contentEl.empty();
	}

	private draw(): void {
		const { t, contentEl } = this;
		const typed = contentEl.querySelector<HTMLTextAreaElement>(".opc-words-free")?.value;
		const { free, words, waiting } = this.get();
		contentEl.empty();
		contentEl.createEl("h4", { text: t("inkWords.data.free") });
		const area = contentEl.createEl("textarea", { cls: "opc-words-area opc-words-free", attr: { rows: "4", placeholder: t("inkWords.data.free.hint"), "aria-label": t("inkWords.data.free") } });
		area.value = typed ?? free;
		contentEl.createEl("h4", { text: t("inkWords.data.read") });
		contentEl.createEl("p", { text: this.readNow ? t("inkWords.data.waiting", { n: waiting }) : t("inkWords.data.noReader") });
		if (this.readNow) {
			const row = contentEl.createDiv({ cls: "opc-words-row" });
			for (const again of [false, true]) {
				const b = row.createEl("button", { text: t(again ? "inkWords.data.again" : "inkWords.data.now") });
				if (!again) b.addClass("mod-cta");
				b.addEventListener("click", () => {
					for (const o of Array.from(row.querySelectorAll("button"))) o.disabled = true;
					b.setText(t("inkWords.reading"));
					void this.readNow!(again).finally(() => this.contentEl.isConnected && this.draw());
				});
			}
		}
		const list = contentEl.createDiv({ cls: "opc-words-list" });
		for (const w of words) {
			if (!w.text && !w.alt) continue;
			const line = list.createDiv({ cls: "opc-words-line" });
			const text = line.createEl("input", { type: "text", attr: { "aria-label": t("inkWords.data.fix") } });
			text.value = w.text || w.alt || "";
			const was = text.value;
			text.addEventListener("change", () => {
				if (text.value.trim() === was.trim()) return;
				this.fix(w, text.value);
				this.draw();
			});
			const go = line.createEl("button", { cls: "clickable-icon", attr: { "aria-label": t("inkWords.data.show") } });
			setIcon(go, "locate");
			go.addEventListener("click", () => {
				this.close();
				this.show(w);
			});
		}
	}
}

export interface ReadSettings {
	/** Languages to read, the first one first (tags as "it"). */
	langs: string[];
	onClose: boolean;
	idle: boolean;
	/** "HH:MM", "" = never. */
	hour: string;
}

export const LANGS = ["it", "en", "fr", "de", "es", "pt"];

/** When and in which languages the handwriting is read, and a full reading now. */
export class ReadModal extends Modal {
	constructor(
		app: App,
		private readonly t: Translate,
		private readonly settings: () => ReadSettings,
		private readonly save: (patch: Partial<ReadSettings>) => Promise<void>,
		private readonly ready: (lang: string) => Promise<boolean>,
		private readonly prepare: (lang: string) => Promise<void>,
		private readonly all: (tell: (text: string) => void, again: boolean, stop: () => boolean) => Promise<void>,
	) {
		super(app);
	}

	override onOpen(): void {
		this.modalEl.addClass("opc-words");
		this.setTitle(this.t("inkWords.settings"));
		void this.draw();
	}

	override onClose(): void {
		this.contentEl.empty();
	}

	private async draw(): Promise<void> {
		const { t } = this;
		const s = this.settings();
		const state = await Promise.all([0, 1].map((i) => (s.langs[i] ? this.ready(s.langs[i]!).catch(() => false) : Promise.resolve(true))));
		const el = this.contentEl;
		el.empty();
		for (const i of [0, 1]) {
			const lang = s.langs[i] ?? "";
			const row = new Setting(el).setName(t(i ? "inkWords.settings.second" : "inkWords.settings.first")).setDesc(lang ? t(state[i] ? "inkWords.settings.ready" : "inkWords.settings.missing") : "");
			row.addDropdown((d) => {
				if (i) d.addOption("", t("inkWords.settings.none"));
				for (const l of LANGS) d.addOption(l, nameOf(l));
				d.setValue(lang).onChange(async (v) => {
					const next = i ? [s.langs[0]!, v] : [v, s.langs[1] ?? ""];
					await this.save({ langs: [...new Set(next.filter(Boolean))] });
					void this.draw();
				});
			});
			if (lang && !state[i])
				row.addButton((b) =>
					b.setButtonText(t("inkWords.settings.get")).setCta().onClick(async () => {
						b.setDisabled(true).setButtonText(t("inkWords.settings.getting"));
						try {
							await this.prepare(lang);
						} catch {
							new Notice(t("inkWords.settings.failed"), 8000);
						}
						if (el.isConnected) void this.draw();
					}),
				);
		}
		new Setting(el).setName(t("inkWords.settings.onClose")).addToggle((v) => v.setValue(s.onClose).onChange((on) => void this.save({ onClose: on })));
		new Setting(el).setName(t("inkWords.settings.idle")).setDesc(t("inkWords.settings.idle.desc")).addToggle((v) => v.setValue(s.idle).onChange((on) => void this.save({ idle: on })));
		new Setting(el).setName(t("inkWords.settings.hour")).setDesc(t("inkWords.settings.hour.desc")).addDropdown((d) => {
			d.addOption("", t("inkWords.settings.never"));
			for (let h = 0; h < 24; h++) d.addOption(`${String(h).padStart(2, "0")}:00`, `${String(h).padStart(2, "0")}:00`);
			d.setValue(s.hour).onChange((v) => void this.save({ hour: v }));
		});
		const tell = el.createEl("p", { attr: { "aria-live": "polite" } });
		const row = el.createDiv({ cls: "opc-words-row" });
		let running = false;
		let stop = false;
		const go = (again: boolean) => async () => {
			if (running) return void (stop = true);
			running = true;
			stop = false;
			const [a, b] = Array.from(row.querySelectorAll("button"));
			a!.setText(t("inkWords.stop"));
			b!.hide();
			try {
				await this.all((text) => tell.setText(text), again, () => stop || !el.isConnected);
			} finally {
				running = false;
				a!.setText(t("inkWords.all"));
				b!.show();
			}
		};
		row.createEl("button", { text: t("inkWords.all"), cls: "mod-cta" }).addEventListener("click", () => void go(false)());
		row.createEl("button", { text: t("inkWords.all.again") }).addEventListener("click", () => void go(true)());
	}
}

/** A language's own name. */
function nameOf(tag: string): string {
	try {
		const name = new Intl.DisplayNames([tag], { type: "language" }).of(tag) ?? tag;
		return name[0]!.toUpperCase() + name.slice(1);
	} catch {
		return tag;
	}
}

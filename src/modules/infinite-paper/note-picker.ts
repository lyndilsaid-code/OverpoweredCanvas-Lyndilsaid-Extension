/** Chooses the note a link leads to: one of the vault's, or a new one with the name typed. */
import { SuggestModal, TFile, setIcon, type App } from "obsidian";
import type { Translate } from "../../i18n";
import { plain } from "../note-graph/logic";

type Choice = TFile | { create: string };

export class NotePicker extends SuggestModal<Choice> {
	constructor(
		app: App,
		private readonly t: Translate,
		/** The note the link is in: not offered. */
		private readonly own: string,
		private readonly done: (file: TFile) => void,
	) {
		super(app);
		this.setPlaceholder(t("infinitePaper.noteLink.find"));
		this.limit = 60;
	}

	override getSuggestions(query: string): Choice[] {
		const words = plain(query).split(" ").filter(Boolean);
		const files = this.app.vault
			.getFiles()
			.filter((f) => (f.extension === "canvas" || f.extension === "md") && f.path !== this.own && words.every((w) => plain(f.path).includes(w)))
			.sort((a, b) => b.stat.mtime - a.stat.mtime);
		const name = query.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim();
		const there = files.some((f) => f.basename.toLowerCase() === name.toLowerCase());
		return [...files.slice(0, 50), ...(name && !there ? [{ create: name }] : [])];
	}

	override renderSuggestion(item: Choice, el: HTMLElement): void {
		el.addClass("opc-note-choice");
		setIcon(el.createSpan(), item instanceof TFile ? (item.extension === "canvas" ? "layout-dashboard" : "file-text") : "file-plus-2");
		const text = el.createDiv();
		text.createDiv({ text: item instanceof TFile ? item.basename : this.t("infinitePaper.noteLink.new", { name: item.create }) });
		const folder = item instanceof TFile ? item.parent?.path : "";
		if (folder && folder !== "/") text.createEl("small", { text: folder });
	}

	override onChooseSuggestion(item: Choice): void {
		if (item instanceof TFile) return this.done(item);
		const folder = this.own.includes("/") ? this.own.replace(/\/[^/]*$/, "/") : "";
		void this.app.vault.create(`${folder}${item.create}.canvas`, JSON.stringify({ nodes: [], edges: [], "x-opc": { v: 1, paperView: true } })).then(this.done);
	}
}

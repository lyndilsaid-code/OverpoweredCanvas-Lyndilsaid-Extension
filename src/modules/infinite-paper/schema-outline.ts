/**
 * Schema mode: the outline the drawing gives, in a panel. Copy it as Markdown, make a note of it,
 * or make a mind map from that note (the canvas ⇄ Markdown module's "note to canvas").
 */
import { Modal, Notice, normalizePath, type App, type TFile } from "obsidian";
import type { ModuleContext } from "../../core/module";
import { outlineToMarkdown, type DeepHeadings } from "../schema/markdown";
import type { SchemaItem } from "../schema/model";

export class SchemaOutlineModal extends Modal {
	constructor(
		app: App,
		private readonly ctx: ModuleContext<object>,
		private readonly items: SchemaItem[],
		private readonly name: string,
		/** A card's text as it is in the card (links and marks untouched). */
		private readonly textOf: (item: SchemaItem) => string = (i) => i.text,
		private readonly deep: DeepHeadings = "callout",
	) {
		super(app);
	}

	override onOpen(): void {
		const t = this.ctx.t;
		this.titleEl.setText(t("schema.outline"));
		this.modalEl.addClass("opc-schema-outline-modal");
		const body = this.contentEl.createDiv({ cls: "opc-schema-outline" });
		if (!this.items.length) body.createEl("p", { text: t("schema.outline.empty"), cls: "opc-muted" });
		const list = (items: SchemaItem[], el: HTMLElement) => {
			const ul = el.createEl("ul");
			for (const item of items) {
				const li = ul.createEl("li");
				const line = li.createSpan({ text: item.text.replace(/\s*\n\s*/g, " ") });
				if (item.heading !== undefined) {
					li.addClass("is-heading");
					li.dataset.level = String(item.heading);
					line.prepend(createSpan({ cls: "opc-schema-h", text: `H${item.heading}` }));
				}
				if (item.marker) li.addClass("is-marker");
				if (item.children.length) list(item.children, li);
			}
		};
		list(this.items, body);
		const md = outlineToMarkdown(this.items, this.textOf, this.deep);
		const row = this.contentEl.createDiv({ cls: "modal-button-container" });
		const add = (label: string, run: () => void | Promise<void>, cta = false) => {
			const b = row.createEl("button", { text: label, cls: cta ? "mod-cta" : "" });
			b.addEventListener("click", () => void run());
		};
		add(t("schema.outline.copy"), async () => {
			await navigator.clipboard.writeText(md);
			new Notice(t("schema.outline.copied"));
		});
		add(t("schema.outline.map"), async () => {
			const file = await this.makeNote(md);
			if (!file) return;
			await this.app.workspace.getLeaf(true).openFile(file);
			// The canvas ⇄ Markdown module makes the map from the note open now.
			const cmd = Object.keys((this.app as unknown as { commands: { commands: Record<string, unknown> } }).commands.commands).find((id) => id.endsWith(":note-to-canvas"));
			if (cmd) (this.app as unknown as { commands: { executeCommandById(id: string): boolean } }).commands.executeCommandById(cmd);
			this.close();
		});
		add(
			t("schema.outline.note"),
			async () => {
				const file = await this.makeNote(md);
				if (!file) return;
				await this.app.workspace.getLeaf(true).openFile(file);
				this.close();
			},
			true,
		);
	}

	/** A new note beside the canvas with the outline (a free name). */
	private async makeNote(md: string): Promise<TFile | null> {
		if (!this.items.length) {
			new Notice(this.ctx.t("schema.outline.empty"));
			return null;
		}
		const active = this.app.workspace.getActiveFile();
		const dir = active?.parent?.path && active.parent.path !== "/" ? `${active.parent.path}/` : "";
		const base = `${this.name || "Schema"} – ${this.ctx.t("schema.outline")}`.replace(/[\\/:*?"<>|#^[\]]/g, " ").trim();
		let path = normalizePath(`${dir}${base}.md`);
		for (let n = 2; this.app.vault.getAbstractFileByPath(path); n++) path = normalizePath(`${dir}${base} ${n}.md`);
		try {
			return await this.app.vault.create(path, md);
		} catch (err) {
			new Notice(String(err));
			return null;
		}
	}

	override onClose(): void {
		this.contentEl.empty();
	}
}

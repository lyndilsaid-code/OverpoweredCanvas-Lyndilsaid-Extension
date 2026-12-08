/**
 * Bookmarks of the Infinite paper (as in endless-zoom drawing apps): a named place and zoom, kept
 * in the canvas (root `paperMarks`), listed in a panel over the paper, in folders and subfolders.
 * Tap one to fly there; rename, move to a folder, delete, sort.
 */
import { Modal, Setting, setIcon, type App } from "obsidian";
import type { PaperMark } from "../../data/schema";

type T = (key: string, vars?: Record<string, string>) => string;

/** Asks one short text (a name, a folder), prefilled. */
export class NameModal extends Modal {
	constructor(
		app: App,
		private readonly title: string,
		private readonly label: string,
		private readonly initial: string,
		private readonly ok: string,
		private readonly done: (name: string) => void,
	) {
		super(app);
	}

	override onOpen(): void {
		this.setTitle(this.title);
		let name = this.initial;
		const submit = () => {
			this.close();
			this.done(name.trim());
		};
		new Setting(this.contentEl).setName(this.label).addText((tx) => {
			tx.setValue(name).onChange((v) => (name = v));
			tx.inputEl.addEventListener("keydown", (e) => {
				if (e.key === "Enter") {
					e.preventDefault();
					submit();
				}
			});
			window.setTimeout(() => tx.inputEl.select(), 0);
		});
		new Setting(this.contentEl).addButton((b) => b.setButtonText(this.ok).setCta().onClick(submit));
	}

	override onClose(): void {
		this.contentEl.empty();
	}
}

/** A folder path cleaned: "a / b/" → "a/b" ("" = top). */
export function cleanFolder(path: string): string {
	return path
		.split("/")
		.map((p) => p.trim())
		.filter(Boolean)
		.join("/");
}

/** The folders that hold marks, each with its parents, sorted (a parent before its children). */
export function folderTree(marks: PaperMark[]): string[] {
	const all = new Set<string>();
	for (const m of marks) {
		const parts = cleanFolder(m.folder ?? "").split("/").filter(Boolean);
		for (let i = 1; i <= parts.length; i++) all.add(parts.slice(0, i).join("/"));
	}
	return [...all].sort((a, b) => a.localeCompare(b));
}

/** Renames a folder (and its subfolders) in every mark. */
export function renameFolder(marks: PaperMark[], from: string, to: string): PaperMark[] {
	const target = cleanFolder(to);
	return marks.map((m) => {
		const f = m.folder ?? "";
		if (f !== from && !f.startsWith(`${from}/`)) return m;
		const next = cleanFolder(target + f.slice(from.length));
		const { folder: _drop, ...rest } = m;
		return next ? { ...rest, folder: next } : rest;
	});
}

export interface MarksHost {
	app: App;
	t: T;
	readonly: boolean;
	list(): PaperMark[];
	save(list: PaperMark[]): void;
	/** The view now, to keep as a new mark. */
	here(): Omit<PaperMark, "id" | "name">;
	go(mark: PaperMark): void;
	newId(): string;
}

export class MarksPanel {
	readonly el: HTMLElement;
	private folded = new Set<string>();

	constructor(
		parent: HTMLElement,
		private readonly host: MarksHost,
		private readonly onClose: () => void,
	) {
		this.el = parent.createDiv({ cls: "opc-paper-marks" });
		this.el.addEventListener("pointerdown", (e) => e.stopPropagation());
		this.el.addEventListener("wheel", (e) => e.stopPropagation());
		this.render();
	}

	destroy(): void {
		this.el.remove();
	}

	private ask(title: string, label: string, initial: string, done: (v: string) => void): void {
		new NameModal(this.host.app, title, label, initial, this.host.t("infinitePaper.marks.ok"), done).open();
	}

	render(): void {
		const { t } = this.host;
		const el = this.el;
		el.empty();
		const head = el.createDiv({ cls: "opc-paper-marks-head" });
		head.createSpan({ cls: "opc-paper-marks-title", text: t("infinitePaper.marks") });
		const icon = (box: HTMLElement, name: string, label: string, run: () => void) => {
			const b = box.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
			setIcon(b, name);
			b.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				run();
			});
			return b;
		};
		const list = this.host.list();
		if (!this.host.readonly) {
			icon(head, "plus", t("infinitePaper.marks.add"), () =>
				this.ask(t("infinitePaper.marks.add"), t("infinitePaper.marks.name"), t("infinitePaper.marks.default", { n: String(list.length + 1) }), (name) => {
					if (!name) return;
					this.host.save([...this.host.list(), { id: this.host.newId(), name, ...this.host.here() }]);
					this.render();
				}),
			);
			icon(head, "arrow-down-a-z", t("infinitePaper.marks.sort"), () => {
				this.host.save([...this.host.list()].sort((a, b) => a.name.localeCompare(b.name)));
				this.render();
			});
		}
		icon(head, "x", t("infinitePaper.close"), () => this.onClose());
		const body = el.createDiv({ cls: "opc-paper-marks-list" });
		if (!list.length) {
			body.createDiv({ cls: "opc-paper-marks-empty", text: t("infinitePaper.marks.empty") });
			return;
		}
		const row = (m: PaperMark, depth: number) => {
			const r = body.createDiv({ cls: "opc-paper-mark" });
			r.style.setProperty("--opc-depth", String(depth));
			const go = r.createEl("button", { cls: "opc-paper-mark-go", text: m.name || "…" });
			go.addEventListener("click", (e) => {
				e.preventDefault();
				this.host.go(m);
			});
			if (this.host.readonly) return;
			const update = (patch: (m: PaperMark) => PaperMark) => {
				this.host.save(this.host.list().map((x) => (x.id === m.id ? patch(x) : x)));
				this.render();
			};
			icon(r, "pencil", t("infinitePaper.marks.rename"), () => this.ask(t("infinitePaper.marks.rename"), t("infinitePaper.marks.name"), m.name, (name) => name && update((x) => ({ ...x, name }))));
			icon(r, "folder-input", t("infinitePaper.marks.move"), () =>
				this.ask(t("infinitePaper.marks.move"), t("infinitePaper.marks.folder"), m.folder ?? "", (f) =>
					update((x) => {
						const { folder: _drop, ...rest } = x;
						const folder = cleanFolder(f);
						return folder ? { ...rest, folder } : rest;
					}),
				),
			);
			icon(r, "refresh-cw", t("infinitePaper.marks.update"), () => update((x) => ({ ...x, ...this.host.here(), ...(x.folder ? { folder: x.folder } : {}) })));
			icon(r, "trash-2", t("infinitePaper.marks.delete"), () => {
				this.host.save(this.host.list().filter((x) => x.id !== m.id));
				this.render();
			});
		};
		const inFolder = (f: string) => list.filter((m) => cleanFolder(m.folder ?? "") === f);
		const hidden = (f: string) => [...this.folded].some((x) => f !== x && f.startsWith(`${x}/`));
		for (const f of folderTree(list)) {
			if (hidden(f)) continue;
			const depth = f.split("/").length - 1;
			const h = body.createDiv({ cls: "opc-paper-mark-folder" });
			h.style.setProperty("--opc-depth", String(depth));
			const fold = h.createEl("button", { cls: "opc-paper-mark-go" });
			setIcon(fold.createSpan(), this.folded.has(f) ? "folder-closed" : "folder-open");
			fold.createSpan({ text: f.split("/").pop() ?? f });
			fold.addEventListener("click", (e) => {
				e.preventDefault();
				if (this.folded.has(f)) this.folded.delete(f);
				else this.folded.add(f);
				this.render();
			});
			if (!this.host.readonly)
				icon(h, "pencil", t("infinitePaper.marks.renameFolder"), () =>
					this.ask(t("infinitePaper.marks.renameFolder"), t("infinitePaper.marks.folder"), f, (to) => {
						if (!to) return;
						this.host.save(renameFolder(this.host.list(), f, to));
						this.render();
					}),
				);
			if (!this.folded.has(f)) for (const m of inFolder(f)) row(m, depth + 1);
		}
		for (const m of inFolder("")) row(m, 0);
	}
}

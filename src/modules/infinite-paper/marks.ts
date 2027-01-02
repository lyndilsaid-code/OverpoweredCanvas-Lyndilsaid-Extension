/**
 * Bookmarks of the Infinite paper (as in endless-zoom drawing apps): a named place and zoom, kept
 * in the canvas (root `paperMarks`), listed in a panel over the paper, in folders and subfolders.
 * Tap one to fly there; rename, move to a folder, delete, sort.
 */
import { Menu, Modal, Setting, setIcon, type App } from "obsidian";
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

/** Moves a line of the contents up or down past the next line (the bookmarks between them stay). */
export function shiftLine(list: PaperMark[], id: string, by: 1 | -1): PaperMark[] {
	const lines = list.filter((m) => m.level);
	const other = lines[lines.findIndex((m) => m.id === id) + by];
	const one = lines.find((m) => m.id === id);
	return one && other ? list.map((m) => (m === one ? other : m === other ? one : m)) : list;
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
	/** The folder shown: only what is inside it (its marks and subfolders), as in a file browser. */
	private dir = "";
	/** Shows the contents, not the bookmarks: kept while the app is open. */
	static contents = false;
	/** Folders made here that hold nothing yet (a folder is kept by what is in it). */
	private made = new Set<string>();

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
		const tabs = el.createDiv({ cls: "opc-paper-marks-tabs", attr: { role: "tablist" }, prepend: true });
		for (const contents of [false, true]) {
			const b = tabs.createEl("button", { text: t(contents ? "infinitePaper.contents" : "infinitePaper.marks"), attr: { role: "tab", "aria-selected": String(contents === MarksPanel.contents) } });
			b.addEventListener("click", () => {
				MarksPanel.contents = contents;
				this.render();
			});
		}
		if (MarksPanel.contents) return this.contents(head, icon);
		const list = this.host.list().filter((m) => !m.level);
		// The folder shown may have gone (renamed, emptied): back to the nearest one still there.
		const tree = folderTree([...list, ...[...this.made].map((folder) => ({ id: "", name: "", cx: 0, cy: 0, z: 1, folder }))]);
		while (this.dir && !tree.includes(this.dir)) this.dir = this.dir.includes("/") ? this.dir.slice(0, this.dir.lastIndexOf("/")) : "";
		const dir = this.dir;
		if (dir) icon(head, "arrow-left", t("infinitePaper.marks.back"), () => {
			this.dir = dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : "";
			this.render();
		});
		const title = head.createSpan({ cls: "opc-paper-marks-title", text: dir ? (dir.split("/").pop() ?? dir) : "" });
		if (dir) title.setAttr("title", dir);
		if (!this.host.readonly) {
			icon(head, "plus", t("infinitePaper.marks.add"), () =>
				this.ask(t("infinitePaper.marks.add"), t("infinitePaper.marks.name"), t("infinitePaper.marks.default", { n: String(list.length + 1) }), (name) => {
					if (!name) return;
					// A new mark goes into the folder shown.
					this.host.save([...this.host.list(), { id: this.host.newId(), name, ...this.host.here(), ...(this.dir ? { folder: this.dir } : {}) }]);
					this.render();
				}),
			);
			icon(head, "folder-plus", t("infinitePaper.marks.newFolder"), () =>
				this.ask(t("infinitePaper.marks.newFolder"), t("infinitePaper.marks.folder"), "", (name) => {
					const f = cleanFolder(name);
					if (!f) return;
					// It opens empty; a mark added or moved there keeps it.
					this.dir = cleanFolder(this.dir ? `${this.dir}/${f}` : f);
					this.made.add(this.dir);
					this.render();
				}),
			);
			icon(head, "arrow-down-a-z", t("infinitePaper.marks.sort"), () => {
				this.host.save([...list.sort((a, b) => a.name.localeCompare(b.name)), ...this.host.list().filter((m) => m.level)]);
				this.render();
			});
		}
		icon(head, "x", t("infinitePaper.close"), () => this.onClose());
		const body = el.createDiv({ cls: "opc-paper-marks-list" });
		const row = (m: PaperMark) => {
			const r = body.createDiv({ cls: "opc-paper-mark" });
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
		// Only what is right inside the folder shown: its subfolders, then its marks.
		const subs = tree.filter((f) => (dir ? f.startsWith(`${dir}/`) && !f.slice(dir.length + 1).includes("/") : !f.includes("/")));
		const marks = list.filter((m) => cleanFolder(m.folder ?? "") === dir);
		if (!subs.length && !marks.length) {
			body.createDiv({ cls: "opc-paper-marks-empty", text: t(dir ? "infinitePaper.marks.emptyFolder" : "infinitePaper.marks.empty") });
			return;
		}
		for (const f of subs) {
			const h = body.createDiv({ cls: "opc-paper-mark-folder" });
			const open = h.createEl("button", { cls: "opc-paper-mark-go" });
			setIcon(open.createSpan(), "folder");
			open.createSpan({ text: f.split("/").pop() ?? f });
			const count = list.filter((m) => { const mf = cleanFolder(m.folder ?? ""); return mf === f || mf.startsWith(`${f}/`); }).length;
			open.createSpan({ cls: "opc-paper-mark-count", text: String(count) });
			open.addEventListener("click", (e) => {
				e.preventDefault();
				this.dir = f;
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
		}
		for (const m of marks) row(m);
	}

	/** The note's contents: its chapters and what is in them, in the order chosen. */
	private contents(head: HTMLElement, icon: (box: HTMLElement, name: string, label: string, run: () => void) => HTMLElement): void {
		const { t } = this.host;
		const lines = this.host.list().filter((m) => m.level);
		head.createSpan({ cls: "opc-paper-marks-title" });
		if (!this.host.readonly)
			icon(head, "plus", t("infinitePaper.contents.add"), () =>
				this.ask(t("infinitePaper.contents.add"), t("infinitePaper.marks.name"), "", (name) => {
					if (!name) return;
					this.host.save([...this.host.list(), { id: this.host.newId(), name, ...this.host.here(), level: lines[lines.length - 1]?.level ?? 1 }]);
					this.render();
				}),
			);
		icon(head, "x", t("infinitePaper.close"), () => this.onClose());
		const body = this.el.createDiv({ cls: "opc-paper-marks-list" });
		if (!lines.length) body.createDiv({ cls: "opc-paper-marks-empty", text: t("infinitePaper.contents.empty") });
		lines.forEach((m, i) => {
			const level = m.level!;
			const r = body.createDiv({ cls: "opc-paper-mark", attr: { "data-level": String(level) } });
			r.style.setProperty("--opc-depth", String(level - 1));
			r.createEl("button", { cls: "opc-paper-mark-go", text: m.name || "…" }).addEventListener("click", (e) => {
				e.preventDefault();
				this.host.go(m);
			});
			if (this.host.readonly) return;
			const keep = (list: PaperMark[]) => {
				this.host.save(list);
				this.render();
			};
			const update = (patch: Partial<PaperMark>) => keep(this.host.list().map((x) => (x.id === m.id ? { ...x, ...patch } : x)));
			if (level > 1) icon(r, "indent-decrease", t("infinitePaper.contents.out"), () => update({ level: level - 1 }));
			if (level < 3 && i && level <= lines[i - 1]!.level!) icon(r, "indent-increase", t("infinitePaper.contents.in"), () => update({ level: level + 1 }));
			const more = icon(r, "ellipsis-vertical", t("infinitePaper.contents.more"), () => {
				const menu = new Menu();
				const item = (title: string, name: string, run: () => void) => menu.addItem((x) => x.setTitle(title).setIcon(name).onClick(run));
				item(t("infinitePaper.marks.rename"), "pencil", () => this.ask(t("infinitePaper.marks.rename"), t("infinitePaper.marks.name"), m.name, (name) => name && update({ name })));
				if (i) item(t("infinitePaper.contents.up"), "arrow-up", () => keep(shiftLine(this.host.list(), m.id, -1)));
				if (i < lines.length - 1) item(t("infinitePaper.contents.down"), "arrow-down", () => keep(shiftLine(this.host.list(), m.id, 1)));
				item(t("infinitePaper.marks.update"), "refresh-cw", () =>
					keep(this.host.list().map((x) => (x.id === m.id ? { id: x.id, name: x.name, level, ...this.host.here() } : x))),
				);
				item(t("infinitePaper.marks.delete"), "trash-2", () => keep(this.host.list().filter((x) => x.id !== m.id)));
				const box = more.getBoundingClientRect();
				menu.showAtPosition({ x: box.left, y: box.bottom + 4 });
			});
		});
	}
}

/** A card's text, typed in a box of several lines (new cards and editing them from the paper). */
export class CardTextModal extends Modal {
	constructor(
		app: App,
		private readonly title: string,
		private readonly initial: string,
		private readonly ok: string,
		private readonly done: (text: string | null) => void,
	) {
		super(app);
	}

	private answered = false;

	override onOpen(): void {
		this.setTitle(this.title);
		const area = this.contentEl.createEl("textarea", { cls: "opc-paper-card-text" });
		area.value = this.initial;
		area.rows = 8;
		area.style.width = "100%";
		const submit = () => {
			this.answered = true;
			this.close();
			this.done(area.value);
		};
		area.addEventListener("keydown", (e) => {
			// Ctrl/Cmd + Enter saves (Enter alone is a new line).
			if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
				e.preventDefault();
				submit();
			}
		});
		window.setTimeout(() => area.focus(), 0);
		new Setting(this.contentEl).addButton((b) => b.setButtonText(this.ok).setCta().onClick(submit));
	}

	override onClose(): void {
		if (!this.answered) this.done(null);
		this.contentEl.empty();
	}
}

/**
 * The panel beside the sheet: a book in the plugin's reader, the library, or another sheet. It is
 * what a split is in Obsidian: the plugin's code opens things there with `getLeaf("split" | "tab")`.
 * On a tall screen it lies under the sheet, on a wide one beside it; it can take the whole screen.
 */
import { Menu, Notice, setIcon, SuggestModal, WorkspaceLeaf, type App } from "./obsidian";
import { AppFile, files } from "./files";
import { isStudy, studyName } from "../../../src/modules/reader/study";

interface Host {
	say(key: "close" | "swap" | "whole" | "turn" | "books" | "besideFind" | "beside" | "shareMarks" | "shareNotes" | "shareBook" | "shareNone" | "shareStudy", vars?: Record<string, string>): string;
	/** The sheet on screen. */
	sheet(): AppFile | null;
	closed(): void;
	library(): void;
}
interface Shape {
	/** The panel under the sheet (true), beside it (false), or by the screen's shape (null). */
	under: boolean | null;
	/** Its part of the room. */
	part: number;
}
const SHAPE = "side";
const isOwnBook = (f: AppFile) => isStudy(f.path);
const isBook = (f: AppFile) => /^(pdf|epub)$/i.test(f.extension);

class Picker extends SuggestModal<AppFile | "library"> {
	constructor(
		app: App,
		private readonly host: Host,
		private readonly done: (what: AppFile | "library") => void,
	) {
		super(app);
		this.setTitle(host.say("beside"));
		this.setPlaceholder(host.say("besideFind"));
	}
	getSuggestions(query: string): (AppFile | "library")[] {
		const words = query.toLowerCase().split(/\s+/).filter(Boolean);
		const found = files.every().filter((f) => (f.extension === "canvas" || isBook(f) || isOwnBook(f)) && words.every((w) => f.basename.toLowerCase().includes(w)));
		return [...(words.length ? [] : ["library" as const]), ...found];
	}
	renderSuggestion(what: AppFile | "library", el: HTMLElement): void {
		el.addClass("app-choice");
		setIcon(el.createSpan(), what === "library" ? "library" : isOwnBook(what) ? "notebook-tabs" : isBook(what) ? "book-open" : "layout-dashboard");
		el.createSpan({ text: what === "library" ? this.host.say("books") : isOwnBook(what) ? studyName(what.path) : what.basename });
	}
	onChooseSuggestion(what: AppFile | "library"): void {
		this.done(what);
	}
}

export class SidePanel {
	readonly leaf: WorkspaceLeaf;
	shown = false;
	private readonly el: HTMLElement;
	private readonly grip: HTMLElement;
	private readonly bar: HTMLElement;
	private whole = false;
	private shape: Shape;

	constructor(
		private readonly app: App,
		private readonly work: HTMLElement,
		private readonly host: Host,
	) {
		const kept = app.loadLocalStorage(SHAPE) as Partial<Shape> | null;
		this.shape = { under: typeof kept?.under === "boolean" ? kept.under : null, part: Math.min(0.8, Math.max(0.2, Number(kept?.part) || 0.5)) };
		this.grip = work.createDiv({ cls: "app-side-grip" });
		this.el = work.createDiv({ cls: "app-side" });
		this.bar = this.el.createDiv({ cls: "app-bar" });
		this.leaf = new WorkspaceLeaf(app, this.el.createDiv({ cls: "app-leaf" }));
		app.workspace.side = this.leaf;
		app.workspace.showSide = () => this.show();
		app.workspace.on("layout-change", () => this.shown && this.draw());
		app.vault.on("delete", (f) => f === (this.leaf.view as { file?: unknown } | null)?.file && this.close());
		window.addEventListener("resize", () => this.fit());
		this.grip.addEventListener("pointerdown", (e) => this.drag(e));
	}

	choose(): void {
		new Picker(this.app, this.host, (what) => (what === "library" ? this.openLibrary() : this.open(what))).open();
	}
	openLibrary(): void {
		// The one command that opens it looks for a tab with it first: the panel.
		this.host.library();
	}
	open(file: AppFile): void {
		void this.leaf.openFile(file).catch((e) => console.error(e));
	}
	/** Lets go of a book (its highlights are about to be replaced). */
	leaveBook(book: AppFile): void {
		if ((this.leaf.view as { file?: unknown } | null)?.file === book) this.close();
	}

	private show(): void {
		if (!this.shown) {
			this.shown = true;
			this.whole = !this.host.sheet();
		}
		this.fit();
		this.draw();
	}
	close(): void {
		if (!this.shown) return;
		this.shown = false;
		this.leaf.detach();
		this.fit();
		this.host.closed();
	}

	private under(): boolean {
		return this.shape.under ?? window.innerHeight > window.innerWidth;
	}
	private fit(): void {
		const alone = !this.host.sheet();
		const { classList } = document.body;
		classList.toggle("is-side", this.shown);
		classList.toggle("is-side-whole", this.shown && (this.whole || alone));
		classList.toggle("is-side-under", this.under());
		this.work.style.setProperty("--side", `${Math.round(this.shape.part * 1000) / 10}%`);
	}
	private keep(change: Partial<Shape>): void {
		this.shape = { ...this.shape, ...change };
		this.app.saveLocalStorage(SHAPE, this.shape);
		this.fit();
	}

	private draw(): void {
		const { bar, host } = this;
		bar.empty();
		const button = (icon: string, label: string, act: (e: MouseEvent) => void) => {
			const b = bar.createEl("button", { cls: "clickable-icon app-icon", attr: { "aria-label": label } });
			setIcon(b.createSpan(), icon);
			b.addEventListener("click", act);
		};
		button("x", host.say("close"), () => this.close());
		const file = (this.leaf.view as { file?: AppFile | null } | null)?.file;
		bar.createDiv({ cls: "app-name", text: this.leaf.view?.getDisplayText() ?? "" });
		// Its highlights, and the notes between its lines: a file each, as in Obsidian.
		const kept = (end: string) => (file && isBook(file) ? files.get(`${file.path}${end}`) : null);
		const share = (end: string) => files.shareText(`${file!.name}${end}`, files.read(kept(end)!));
		if (file && isBook(file))
			button("share-2", host.say("shareBook"), (e) => {
				const [marks, notes] = [".highlights.json", ".notes.json"];
				if (!kept(marks) && !kept(notes)) return void new Notice(host.say("shareNone"));
				const menu = new Menu();
				if (kept(marks)) menu.addItem((i) => i.setTitle(host.say("shareMarks")).setIcon("highlighter").onClick(() => share(marks)));
				if (kept(notes)) menu.addItem((i) => i.setTitle(host.say("shareNotes")).setIcon("message-square-plus").onClick(() => share(notes)));
				menu.showAtMouseEvent(e);
			});
		if (file && isOwnBook(file)) button("share-2", host.say("shareStudy"), () => files.shareText(file.name, files.read(file)));
		button("replace", host.say("swap"), () => this.choose());
		if (!host.sheet()) return;
		button(this.under() ? "columns-2" : "rows-2", host.say("turn"), () => {
			this.keep({ under: !this.under() });
			this.draw();
		});
		button(this.whole ? "minimize-2" : "maximize-2", host.say("whole"), () => {
			this.whole = !this.whole;
			this.fit();
			this.draw();
		});
	}

	/** The line between the two: the sheets take their new size once, when it is let go (an e-ink screen). */
	private drag(e: PointerEvent): void {
		e.preventDefault();
		const box = this.work.getBoundingClientRect();
		const under = this.under();
		const line = this.work.createDiv({ cls: "app-side-line" });
		let part = this.shape.part;
		const move = (m: PointerEvent) => {
			if (m.pointerId !== e.pointerId) return;
			const at = under ? (m.clientY - box.top) / box.height : (m.clientX - box.left) / box.width;
			part = 1 - Math.min(0.8, Math.max(0.2, at));
			line.style[under ? "top" : "left"] = `${(1 - part) * 100}%`;
		};
		const end = (m: PointerEvent) => {
			if (m.pointerId !== e.pointerId) return;
			window.removeEventListener("pointermove", move, true);
			window.removeEventListener("pointerup", end, true);
			window.removeEventListener("pointercancel", end, true);
			line.remove();
			if (m.type === "pointerup") this.keep({ part });
		};
		window.addEventListener("pointermove", move, true);
		window.addEventListener("pointerup", end, true);
		window.addEventListener("pointercancel", end, true);
		move(e);
	}
}

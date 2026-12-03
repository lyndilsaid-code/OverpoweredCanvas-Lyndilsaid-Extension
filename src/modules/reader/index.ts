/**
 * Reader (Lyndilsaid Extension): a library of books (PDF, EPUB) in a folder of the vault, and a
 * reader for them with highlights in the plugin's colors. Highlights become links to their exact
 * words when dragged into a canvas, the grid, the columns, a note or the drawer (the same links as
 * PDF++ for a PDF), and a tap on a highlight leads back to the notes that link to it.
 */
import { MarkdownView, Setting, TFile, type WorkspaceLeaf } from "obsidian";
import { defineModule, type ModuleContext } from "../../core/module";
import { logError } from "../../core/log";
import type { CanvasViewLike } from "../../internals/types";
import { cardRevealHost } from "../presentation/api";
import { References, SIDECAR_SUFFIX, sidecarPath, type Reference } from "./highlights";
import { LIBRARY_VIEW, LibraryView } from "./library";
import { READER_DEFAULTS, sanitizeReader, type ReaderSettings } from "./settings";
import { READER_VIEW, ReaderView } from "./view";

type Ctx = ModuleContext<ReaderSettings>;

interface ViewRegistry {
	getTypeByExtension(ext: string): string | undefined;
	registerExtensions(exts: string[], type: string): void;
	unregisterExtensions(exts: string[]): void;
}

const isBook = (f: unknown): f is TFile => f instanceof TFile && /^(pdf|epub)$/i.test(f.extension);

export const readerModule = defineModule<ReaderSettings>({
	id: "reader",
	name: "reader.name",
	description: "reader.desc",
	group: "extension",
	defaultEnabled: true,
	defaultSettings: READER_DEFAULTS,
	sanitizeSettings: (raw, defaults) => sanitizeReader(raw, defaults),

	enable(ctx: Ctx) {
		const app = ctx.app;
		const refs = new References(app);
		const registry = (app as unknown as { viewRegistry: ViewRegistry }).viewRegistry;

		const readers = () => app.workspace.getLeavesOfType(READER_VIEW).map((l) => l.view).filter((v): v is ReaderView => v instanceof ReaderView);
		const libraries = () => app.workspace.getLeavesOfType(LIBRARY_VIEW).map((l) => l.view).filter((v): v is LibraryView => v instanceof LibraryView);

		const openBook = (file: TFile, leaf: WorkspaceLeaf | null, newTab: boolean) => {
			const target = newTab || !leaf ? app.workspace.getLeaf("tab") : leaf;
			void target.setViewState({ type: READER_VIEW, state: { file: file.path }, active: true });
		};

		const openLibrary = (leaf?: WorkspaceLeaf, folder?: string) => {
			const open = app.workspace.getLeavesOfType(LIBRARY_VIEW)[0];
			const target = leaf ?? open ?? app.workspace.getLeaf("tab");
			const root = ctx.settings.folder;
			const inside = folder && (folder === root || folder.startsWith(`${root}/`)) ? folder : undefined;
			void target.setViewState({ type: LIBRARY_VIEW, state: inside ? { folder: inside } : {}, active: true });
			void app.workspace.revealLeaf(target);
		};

		/** A note or a card linking to a highlight, shown where it is (the grid when it is open). */
		const openReference = (ref: Reference, from: WorkspaceLeaf) => {
			let found: WorkspaceLeaf | null = null;
			app.workspace.iterateAllLeaves((l) => {
				if (!found && l !== from && (l.view as { file?: TFile | null }).file?.path === ref.file.path && l.view.getViewType() !== READER_VIEW) found = l;
			});
			const leaf: WorkspaceLeaf = found ?? app.workspace.getLeaf("split", "vertical");
			void (async () => {
				if (!found) await leaf.openFile(ref.file, { active: true });
				else await app.workspace.revealLeaf(leaf);
				app.workspace.setActiveLeaf(leaf, { focus: true });
				const view = leaf.view;
				if (ref.line !== undefined && view instanceof MarkdownView) {
					const line = ref.line;
					view.setEphemeralState({ line });
					window.setTimeout(() => {
						try {
							view.editor.setCursor({ line, ch: 0 });
							view.editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
						} catch {
							// Reading view: the scroll above is enough.
						}
					}, 150);
					return;
				}
				if (ref.node) {
					const reveal = (tries: number) => {
						const canvas = (leaf.view as Partial<CanvasViewLike>).canvas;
						const node = canvas?.nodes.get(ref.node!);
						if (!canvas || !node) {
							if (tries > 0) window.setTimeout(() => reveal(tries - 1), 150);
							return;
						}
						if (cardRevealHost.reveal?.(canvas, node.id)) return;
						canvas.selectOnly(node);
						const b = node.getBBox();
						const pad = 120;
						canvas.zoomToBbox({ minX: b.minX - pad, minY: b.minY - pad, maxX: b.maxX + pad, maxY: b.maxY + pad });
					};
					reveal(20);
				}
			})().catch((e) => logError("[overpowered-canvas] reader: open note", e));
		};

		ctx.registerView(READER_VIEW, (leaf) => new ReaderView(leaf, { ctx, refs, openLibrary: (l, f) => openLibrary(l, f), openReference }));
		ctx.registerView(LIBRARY_VIEW, (leaf) => new LibraryView(leaf, ctx, openBook));

		// EPUB files open in the reader (unless another plugin reads them already).
		let ownEpub = false;
		try {
			if (!registry.getTypeByExtension("epub")) {
				registry.registerExtensions(["epub"], READER_VIEW);
				ownEpub = true;
			}
		} catch (e) {
			logError("[overpowered-canvas] reader: epub", e);
		}
		ctx.register(() => {
			if (ownEpub && registry.getTypeByExtension("epub") === READER_VIEW) registry.unregisterExtensions(["epub"]);
		});

		// PDFs open in the reader when the setting says so; otherwise as before (Obsidian, PDF++).
		let pdfBefore: string | null = null;
		const applyPdf = (on: boolean) => {
			try {
				const now = registry.getTypeByExtension("pdf");
				if (on && now !== READER_VIEW) {
					pdfBefore = now ?? "pdf";
					if (now) registry.unregisterExtensions(["pdf"]);
					registry.registerExtensions(["pdf"], READER_VIEW);
				} else if (!on && now === READER_VIEW) {
					registry.unregisterExtensions(["pdf"]);
					registry.registerExtensions(["pdf"], pdfBefore ?? "pdf");
				}
			} catch (e) {
				logError("[overpowered-canvas] reader: pdf", e);
			}
		};
		app.workspace.onLayoutReady(() => applyPdf(ctx.settings.pdfDefault));
		ctx.register(() => applyPdf(false));

		ctx.onSettingsChange((next, prev) => {
			if (next.pdfDefault !== prev.pdfDefault) applyPdf(next.pdfDefault);
			for (const v of readers()) v.settingsChanged(next, prev);
			if (next.folder !== prev.folder) for (const l of libraries()) void l.render();
		});

		ctx.addRibbonIcon("library", ctx.t("reader.library"), () => openLibrary());
		ctx.addCommand({ id: "library", name: ctx.t("reader.openLibrary"), icon: "library", callback: () => openLibrary() });
		ctx.addCommand({
			id: "open-in-reader",
			name: ctx.t("reader.openInReader"),
			icon: "book-open",
			checkCallback: (checking) => {
				const file = app.workspace.getActiveFile();
				if (!isBook(file) || app.workspace.getActiveViewOfType(ReaderView)) return false;
				if (!checking) openBook(file, app.workspace.getLeaf(false), false);
				return true;
			},
		});
		ctx.registerEvent(
			app.workspace.on("file-menu", (menu, file) => {
				if (!isBook(file)) return;
				menu.addItem((i) => i.setTitle(ctx.t("reader.openInReader")).setIcon("book-open").onClick(() => openBook(file, null, true)));
			}),
		);

		// Highlights follow their book; notes and canvases that change may link to books.
		ctx.registerEvent(
			app.vault.on("rename", (file, oldPath) => {
				if (isBook(file)) {
					const side = app.vault.getAbstractFileByPath(sidecarPath(oldPath));
					if (side instanceof TFile) void app.fileManager.renameFile(side, sidecarPath(file.path)).catch((e) => logError("[overpowered-canvas] reader: move highlights", e));
				}
				refs.forget(oldPath);
				for (const l of libraries()) {
					l.refreshIfUnder(file.path);
					l.refreshIfUnder(oldPath);
				}
			}),
		);
		ctx.registerEvent(
			app.vault.on("delete", (file) => {
				if (isBook(file)) {
					const side = app.vault.getAbstractFileByPath(sidecarPath(file.path));
					if (side instanceof TFile) void app.fileManager.trashFile(side);
				}
				refs.forget(file.path);
				for (const l of libraries()) l.refreshIfUnder(file.path);
			}),
		);
		ctx.registerEvent(
			app.vault.on("create", (file) => {
				if (file.path.endsWith(SIDECAR_SUFFIX)) return;
				for (const l of libraries()) l.refreshIfUnder(file.path);
			}),
		);
		ctx.registerEvent(
			app.vault.on("modify", (file) => {
				if (!(file instanceof TFile) || (file.extension !== "md" && file.extension !== "canvas")) return;
				refs.forget(file.path);
				for (const v of readers()) v.refsChangedSoon();
			}),
		);
	},

	renderSettings(el, ctx) {
		const t = ctx.t;
		new Setting(el)
			.setName(t("reader.folder.name"))
			.setDesc(t("reader.folder.desc"))
			.addText((x) => x.setValue(ctx.settings.folder).onChange((v) => v.trim() && void ctx.updateSettings({ folder: v.trim() })));
		new Setting(el)
			.setName(t("reader.pdfDefault.name"))
			.setDesc(t("reader.pdfDefault.desc"))
			.addToggle((x) => x.setValue(ctx.settings.pdfDefault).onChange((v) => void ctx.updateSettings({ pdfDefault: v })));
		new Setting(el)
			.setName(t("reader.holdMs.name"))
			.setDesc(t("reader.holdMs.desc"))
			.addSlider((x) => x.setLimits(100, 1500, 50).setValue(ctx.settings.holdMs).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ holdMs: v })));
		new Setting(el)
			.setName(t("reader.icon.name"))
			.setDesc(t("reader.icon.desc"))
			.addText((x) => x.setValue(ctx.settings.icon).onChange((v) => v.trim() && !/[[\]|]/.test(v) && void ctx.updateSettings({ icon: v.trim() })));
		new Setting(el)
			.setName(t("reader.position.name"))
			.setDesc(t("reader.position.desc"))
			.addDropdown((d) =>
				d
					.addOption("start", t("reader.position.start"))
					.addOption("end", t("reader.position.end"))
					.setValue(ctx.settings.position)
					.onChange((v) => void ctx.updateSettings({ position: v === "end" ? "end" : "start" })),
			);
		new Setting(el)
			.setName(t("reader.withColor.name"))
			.setDesc(t("reader.withColor.desc"))
			.addToggle((x) => x.setValue(ctx.settings.withColor).onChange((v) => void ctx.updateSettings({ withColor: v })));
		new Setting(el)
			.setName(t("reader.toDrawerSetting.name"))
			.setDesc(t("reader.toDrawerSetting.desc"))
			.addToggle((x) => x.setValue(ctx.settings.toDrawer).onChange((v) => void ctx.updateSettings({ toDrawer: v })));
		const colors = new Setting(el).setName(t("reader.colors.name")).setDesc(t("reader.colors.desc"));
		const draw = () => {
			colors.controlEl.empty();
			const wrap = colors.controlEl.createDiv({ cls: "opc-reader-colors" });
			for (const c of ctx.settings.colors) {
				const b = wrap.createEl("button", { cls: "opc-reader-color", attr: { "aria-label": t("reader.colors.remove") } });
				b.style.setProperty("--opc-color", c);
				b.addEventListener("click", () => {
					if (ctx.settings.colors.length <= 1) return;
					void ctx.updateSettings({ colors: ctx.settings.colors.filter((x) => x !== c) }).then(draw);
				});
			}
			const input = wrap.createEl("input", { attr: { type: "color", "aria-label": t("reader.colors.add") } });
			input.addEventListener("change", () => {
				const v = input.value.toLowerCase();
				if (!ctx.settings.colors.includes(v)) void ctx.updateSettings({ colors: [...ctx.settings.colors, v] }).then(draw);
			});
		};
		draw();
	},
});

/**
 * Enhanced Markdown: the view (a tab showing one note on the surface). The note's file is the
 * only truth: it is read when it changes (here or anywhere else) and only the edited lines are
 * written back. The pen's ink is kept in a file of its own (ink.ts).
 */
import { liveBox } from "./edit-box";
import { Component, FileView, MarkdownRenderer, Notice, TFile, normalizePath, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import type { ModuleContext } from "../../core/module";
import { logError } from "../../core/log";
import { viewMemory } from "../../core/view-memory";
import { isPanelLeaf } from "../../core/panel-leaf";
import { packedHost } from "../canvas-markdown/packed-view";
import { looksPacked } from "./blocks";
import { FontPickerModal } from "../text-align/fonts";
import { importedFonts } from "../text-align";
import { inkPath, readInk, type InkFile } from "./ink";
import { MdSurface, type SmdCamera, type SurfaceSettings } from "./surface";
import type { LinkName } from "./autolinks";

export const SMD_VIEW = "opc-super-md";

export interface SuperMdSettings extends SurfaceSettings {
	/** Every note opens in the enhanced view (else only the notes switched to it, `notes`). */
	openAll: boolean;
	/** Notes last shown in the enhanced view: they open in it again. */
	notes: string[];
	/** Where the pen's ink of each note is kept ("" = the plugin's files folder, then "Markdown ink"). */
	inkFolder: string;
	/** Book mode was redone (23 Dec): every heading starts a section; set once the old level was moved on. */
	bookV2: boolean;
	/** Portals were turned off by default (23 Dec); set once an older "on" was moved on. */
	portalsV2: boolean;
}

export type SmdCtx = ModuleContext<SuperMdSettings>;

export function inkFolderOf(ctx: SmdCtx, ownSetting = true): string {
	return normalizePath((ownSetting && ctx.settings.inkFolder) || `${ctx.filesFolder() || "Overpowered Canvas data"}/Markdown ink`);
}

export class SuperMdView extends FileView {
	override navigation = true;
	surface: MdSurface | null = null;
	private placeOf = "";
	private startCam: Partial<SmdCamera> | null = null;

	constructor(
		leaf: WorkspaceLeaf,
		private readonly ctx: SmdCtx,
		private readonly toNormal: (view: SuperMdView) => void,
	) {
		super(leaf);
	}

	getViewType(): string {
		return SMD_VIEW;
	}

	override getIcon(): string {
		return "notebook-pen";
	}

	override getDisplayText(): string {
		return this.file?.basename ?? this.ctx.t("superMd.name");
	}

	override canAcceptExtension(extension: string): boolean {
		return extension === "md";
	}

	protected override async onOpen(): Promise<void> {
		await super.onOpen();
		this.contentEl.addClass("opc-smd-view");
		this.addAction("file-text", this.ctx.t("superMd.toNormal"), () => this.toNormal(this)).addClass("opc-smd-normal-button");
		this.registerEvent(
			this.app.vault.on("modify", (file) => {
				if (file === this.file) void this.reload();
				else if (file instanceof TFile && file.extension === "canvas" && this.surface?.ranges.some((r) => r.conv.canvas === file.path)) this.partChanged(file);
			}),
		);
		// Notes made, renamed or deleted (or their aliases changed): automatic links are found again.
		const names = () => {
			this.names = null;
			window.clearTimeout(this.namesTimer);
			this.namesTimer = window.setTimeout(() => this.surface?.refreshLinks(), 600);
		};
		for (const type of ["create", "delete", "rename"] as const)
			this.registerEvent(
				this.app.vault.on(type as "create", (file) => {
					if (file instanceof TFile && file.extension === "md") names();
				}),
			);
		this.registerEvent(
			this.app.metadataCache.on("changed", (file, _data, cache) => {
				const aliases = JSON.stringify(cache.frontmatter?.aliases ?? cache.frontmatter?.alias ?? null);
				if (this.aliasSeen.get(file.path) !== aliases) {
					const had = this.aliasSeen.has(file.path);
					this.aliasSeen.set(file.path, aliases);
					if (had) names();
				}
			}),
		);
	}

	protected override async onClose(): Promise<void> {
		this.surface?.destroy();
		this.surface = null;
		await super.onClose();
	}

	override getState(): Record<string, unknown> {
		const cam = this.surface?.cam;
		this.keepPlace();
		return { ...super.getState(), ...(cam ? { cam: { x: cam.x, y: cam.y, z: cam.z } } : {}) };
	}

	override async setState(state: { cam?: Partial<SmdCamera> } & Record<string, unknown>, result: ViewStateResult): Promise<void> {
		if (state.cam && typeof state.cam === "object") this.startCam = state.cam;
		await super.setState(state, result);
	}

	override async onLoadFile(file: TFile): Promise<void> {
		this.surface?.destroy();
		this.names = null;
		const surface = new MdSurface(this.contentEl, this.surfaceHost(), this.startCam ?? viewMemory.note(file.path)?.cam ?? null);
		this.startCam = null;
		this.surface = surface;
		try {
			const text = await this.app.vault.read(file);
			surface.packed = await this.isPacked(file, text);
			await surface.setText(text);
			surface.setInk(await this.readInk(file));
			this.placeOf = file.path;
		} catch (error) {
			logError("[overpowered-canvas] enhanced Markdown: could not open the note", error);
		}
	}

	/** Where the sheets are, for the next time this note opens (also after closing its tab). */
	private keepPlace(): void {
		const cam = this.surface?.cam;
		if (cam && this.file && this.placeOf === this.file.path && !isPanelLeaf(this.leaf)) viewMemory.setNote(this.file.path, { cam: { x: cam.x, y: cam.y, z: cam.z } });
	}

	override async onUnloadFile(): Promise<void> {
		this.keepPlace();
		this.placeOf = "";
		this.surface?.destroy();
		this.surface = null;
		this.contentEl.empty();
	}

	/** The file changed: show it again (blocks that did not change keep what they drew). */
	private async reload(): Promise<void> {
		const file = this.file;
		const surface = this.surface;
		if (!file || !surface) return;
		const text = await this.app.vault.read(file);
		if (text === surface.text) return;
		// A block being edited keeps its editor; the rest follows once it is done.
		if (surface.isEditing()) {
			window.setTimeout(() => void this.reload(), 800);
			return;
		}
		surface.packed = await this.isPacked(file, text);
		await surface.setText(text);
	}

	/** A note made from a canvas with its first level as plain lines is read as the outline it is. */
	private async isPacked(file: TFile, text: string): Promise<boolean> {
		try {
			const known = await packedHost.isPacked?.(file, text);
			if (typeof known === "boolean") return known;
		} catch (error) {
			logError("[overpowered-canvas] enhanced Markdown: could not read the note's canvas data", error);
		}
		return looksPacked(text);
	}

	private partTimers = new Map<string, number>();
	private names: LinkName[] | null = null;
	private namesTimer = 0;
	private aliasSeen = new Map<string, string>();

	/** Every note's name and aliases (this note left out), as automatic links look for them. */
	private noteNames(): LinkName[] {
		if (this.names) return this.names;
		const self = this.file;
		const out: LinkName[] = [];
		for (const f of this.app.vault.getMarkdownFiles()) {
			if (f === self) continue;
			const target = this.app.metadataCache.fileToLinktext(f, self?.path ?? "", true);
			out.push({ name: f.basename, target });
			const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
			const raw: unknown = fm?.aliases ?? fm?.alias;
			const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",") : [];
			for (const a of list) if (typeof a === "string" && a.trim()) out.push({ name: a.trim(), target });
		}
		// Longer names first: a name inside another never takes its place.
		out.sort((a, b) => b.name.length - a.name.length);
		this.names = out;
		return out;
	}

	/** A converted part's canvas changed (on the Infinite paper): its cards go back into the note. */
	private partChanged(file: TFile): void {
		window.clearTimeout(this.partTimers.get(file.path));
		this.partTimers.set(
			file.path,
			window.setTimeout(() => {
				this.partTimers.delete(file.path);
				void this.app.vault
					.read(file)
					.then((raw) => {
						if (this.surface?.isEditing()) return;
						this.surface?.syncFromCanvas(file.path, JSON.parse(raw));
					})
					.catch((error) => logError("[overpowered-canvas] enhanced Markdown: could not read a part's canvas", error));
			}, 500),
		);
	}

	/** Settings changed: lay the sheets out again. */
	refresh(): void {
		this.surface?.refresh();
	}

	private async readInk(file: TFile): Promise<InkFile> {
		const path = inkPath(inkFolderOf(this.ctx), file.path);
		try {
			if (!(await this.app.vault.adapter.exists(path))) return { v: 1, strokes: [] };
			return readInk(JSON.parse(await this.app.vault.adapter.read(path)));
		} catch (error) {
			logError("[overpowered-canvas] enhanced Markdown: could not read the ink", error);
			return { v: 1, strokes: [] };
		}
	}

	private async writeInk(file: TFile, ink: InkFile): Promise<void> {
		const path = inkPath(inkFolderOf(this.ctx), file.path);
		const existing = this.app.vault.getAbstractFileByPath(path);
		if (!ink.strokes.length && !ink.layout && !ink.convs?.length && !ink.marks?.length && !ink.breaks?.length && !ink.notes?.length && !ink.fonts?.length && !existing) return;
		const json = JSON.stringify(ink);
		try {
			if (existing instanceof TFile) await this.app.vault.modify(existing, json);
			else {
				await ensureFolder(this.app.vault, path.slice(0, path.lastIndexOf("/")));
				await this.app.vault.create(path, json);
			}
		} catch (error) {
			logError("[overpowered-canvas] enhanced Markdown: could not save the ink", error);
		}
	}

	private surfaceHost(): ConstructorParameters<typeof MdSurface>[1] {
		const ctx = this.ctx;
		return {
			t: ctx.t,
			settings: () => ctx.settings,
			saveTool: (patch) => void ctx.updateSettings(patch),
			pickFont: (current, choose) => new FontPickerModal(this.app, ctx.t, current || undefined, choose, importedFonts(ctx.t)).open(),
			makeEditBox: () => liveBox(this.app, () => this.file),
			render: (markdown, el, owner) => MarkdownRenderer.render(this.app, markdown, el, this.file?.path ?? "", owner),
			component: () => new Component(),
			write: (before, after) => {
				const file = this.file;
				if (!file) return;
				void this.app.vault
					.process(file, (now) => {
						if (now !== before) {
							new Notice(ctx.t("superMd.edit.changed"));
							return now;
						}
						return after;
					})
					.catch((error) => logError("[overpowered-canvas] enhanced Markdown: could not save the note", error));
			},
			saveInk: (ink) => {
				if (this.file) void this.writeInk(this.file, ink);
			},
			saveAttachment: async (name, data) => {
				const path = await this.app.fileManager.getAvailablePathForAttachment(name, this.file?.path ?? "");
				const file = await this.app.vault.createBinary(path, data);
				return this.app.metadataCache.fileToLinktext(file, this.file?.path ?? "", true);
			},
			createDrawing: async () => {
				const d = new Date();
				const two = (n: number) => String(n).padStart(2, "0");
				const name = `${ctx.t("superMd.drawing.name")} ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}.canvas`;
				const path = await this.app.fileManager.getAvailablePathForAttachment(name, this.file?.path ?? "");
				// It opens straight in the Infinite paper.
				const file = await this.app.vault.create(path, JSON.stringify({ nodes: [], edges: [], "x-opc": { v: 1, paperView: true } }, null, "\t"));
				return this.app.metadataCache.fileToLinktext(file, this.file?.path ?? "", true);
			},
			pictureDrawing: async (src) => {
				const notePath = this.file?.path ?? "";
				const picture = this.app.metadataCache.getFirstLinkpathDest(src.split("#")[0]!.split("|")[0]!, notePath);
				if (!picture) throw new Error("picture not found");
				const name = `${picture.basename} ${ctx.t("superMd.drawing.name")}.canvas`;
				const path = await this.app.fileManager.getAvailablePathForAttachment(name, notePath);
				// The picture as the drawing's first card, at its own proportions where they are known.
				const img = this.contentEl.querySelector<HTMLImageElement>(`.internal-embed[src="${CSS.escape(src)}"] img`);
				const w = 800;
				const h = img?.naturalWidth ? Math.round((w * img.naturalHeight) / img.naturalWidth) : 600;
				const canvas = { nodes: [{ id: "picture", type: "file", file: picture.path, x: 0, y: 0, width: w, height: h }], edges: [], "x-opc": { v: 1, paperView: true } };
				const file = await this.app.vault.create(path, JSON.stringify(canvas, null, "\t"));
				return this.app.metadataCache.fileToLinktext(file, notePath, true);
			},
			openPartCanvas: async (path, canvas, name, fresh) => {
				const json = JSON.stringify(canvas, null, "\t");
				let file = path ? this.app.vault.getAbstractFileByPath(path) : null;
				if (!(file instanceof TFile)) {
					const folder = `${inkFolderOf(ctx)}/${ctx.t("superMd.conv.folder")}`;
					await ensureFolder(this.app.vault, folder);
					const base = `${folder}/${(this.file?.basename ?? "Note").replace(/[\\/:*?"<>|#^[\]]/g, " ")} - ${name}`;
					let target = `${base}.canvas`;
					for (let n = 2; this.app.vault.getAbstractFileByPath(target); n++) target = `${base} ${n}.canvas`;
					file = await this.app.vault.create(target, json);
				} else if (fresh) await this.app.vault.modify(file, json);
				await this.app.workspace.getLeaf("split").openFile(file as TFile);
				return file.path;
			},
			createNote: async (name, text, backTo) => {
				const self = this.file;
				if (!self) throw new Error("no note open");
				const folder = self.parent && self.parent.path !== "/" ? `${self.parent.path}/` : "";
				const base = name.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").replace(/^[.\s]+/, "").trim().slice(0, 80).trim() || ctx.t("superMd.toPage.name");
				let path = `${folder}${base}.md`;
				for (let n = 2; this.app.vault.getAbstractFileByPath(path); n++) path = `${folder}${base} ${n}.md`;
				const back = this.app.metadataCache.fileToLinktext(self, path, true);
				const file = await this.app.vault.create(path, text(`[[${back}${backTo}|↩ ${self.basename}]]`));
				return this.app.metadataCache.fileToLinktext(file, self.path, true);
			},
			noteNames: () => this.noteNames(),
			isSelf: (path) => !path || this.app.metadataCache.getFirstLinkpathDest(path, this.file?.path ?? "") === this.file,
			copyText: (text) => void navigator.clipboard?.writeText(text).catch(() => {}),
			openDrawing: (link) => void this.app.workspace.openLinkText(link, this.file?.path ?? "", "split"),
			openLink: (href, newTab) => void this.app.workspace.openLinkText(href, this.file?.path ?? "", newTab),
			hoverLink: (event, targetEl, linktext) => this.app.workspace.trigger("hover-link", { event, source: "preview", hoverParent: this, targetEl, linktext, sourcePath: this.file?.path ?? "" }),
			notice: (text) => new Notice(text),
			isDark: () => activeDocument.body.hasClass("theme-dark"),
		};
	}
}

/** Makes every missing folder of a path. */
export async function ensureFolder(vault: { getAbstractFileByPath(p: string): unknown; createFolder(p: string): Promise<unknown> }, folder: string): Promise<void> {
	const parts = folder.split("/").filter(Boolean);
	let path = "";
	for (const part of parts) {
		path = path ? `${path}/${part}` : part;
		if (!vault.getAbstractFileByPath(path)) await vault.createFolder(path).catch(() => {});
	}
}

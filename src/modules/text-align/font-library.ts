/**
 * The fonts folder (Lyndilsaid Extension): every font file in it is loaded into Obsidian (each
 * window, popouts included) while the plugin runs, and loaded again when a file is added, changed
 * or removed there. Fonts reach the folder through "Import fonts" (a file picker, which on the
 * iPad opens the Files app) or by being moved there with any file manager or sync.
 */
import { Notice, TFile, normalizePath, type App } from "obsidian";
import { logError, logTrace } from "../../core/log";
import { FONT_ACCEPT, fontsInZip, isFontFile, readFontInfo, type FontInfo } from "./font-files";

interface Loaded {
	info: FontInfo;
	bytes: ArrayBuffer;
	/** The face added to each window's fonts. */
	faces: Map<Document, FontFace>;
}

export class FontLibrary {
	private loaded = new Map<string, Loaded>();
	private docs = new Set<Document>();

	constructor(
		private readonly app: App,
		private readonly folder: () => string,
		private readonly changed: () => void,
	) {}

	/** Folder path in the vault, normalized. */
	path(): string {
		return normalizePath(this.folder());
	}

	private inFolder(path: string): boolean {
		const folder = this.path();
		return path.startsWith(`${folder}/`);
	}

	/** Families loaded, with their weights, sorted by name. */
	families(): { family: string; weights: number[] }[] {
		const by = new Map<string, Set<number>>();
		for (const { info } of this.loaded.values()) (by.get(info.family) ?? by.set(info.family, new Set()).get(info.family)!).add(info.weight);
		return [...by].map(([family, w]) => ({ family, weights: [...w].sort((a, b) => a - b) })).sort((a, b) => a.family.localeCompare(b.family));
	}

	/** Files loaded and what each holds, for the settings list. */
	files(): { path: string; info: FontInfo }[] {
		return [...this.loaded].map(([path, l]) => ({ path, info: l.info })).sort((a, b) => a.path.localeCompare(b.path));
	}

	/** A window whose fonts get every loaded face (main window and popouts). */
	addDocument(doc: Document): void {
		if (this.docs.has(doc)) return;
		this.docs.add(doc);
		for (const l of this.loaded.values()) this.addFace(l, doc);
	}

	/** Loads every font file in the folder. */
	async loadAll(): Promise<void> {
		const files = this.app.vault.getFiles().filter((f) => this.inFolder(f.path) && isFontFile(f.name));
		for (const f of files) await this.loadFile(f);
		if (files.length) logTrace("fonts: loaded from the fonts folder", files.length, this.families().map((f) => `${f.family} ${f.weights.join("/")}`).join(", "));
		this.changed();
	}

	/** A vault change: a font file in the folder added, changed, removed or renamed. */
	async fileChanged(file: unknown, oldPath?: string): Promise<void> {
		if (oldPath && this.loaded.has(oldPath)) this.unload(oldPath);
		if (!(file instanceof TFile)) return;
		if (!this.inFolder(file.path) || !isFontFile(file.name)) return;
		await this.loadFile(file);
		this.changed();
	}

	fileRemoved(path: string): void {
		if (!this.loaded.has(path)) return;
		this.unload(path);
		this.changed();
	}

	private async loadFile(file: TFile): Promise<void> {
		try {
			const bytes = await this.app.vault.readBinary(file);
			const info = await readFontInfo(bytes, file.name);
			this.unload(file.path);
			const l: Loaded = { info, bytes, faces: new Map() };
			this.loaded.set(file.path, l);
			for (const doc of this.docs) this.addFace(l, doc);
		} catch (error) {
			logError(`[overpowered-canvas] fonts: ${file.path} could not be loaded`, error);
		}
	}

	private addFace(l: Loaded, doc: Document): void {
		const win = doc.defaultView as (Window & { FontFace?: typeof FontFace }) | null;
		const Face = win?.FontFace ?? FontFace;
		try {
			const face = new Face(l.info.family, l.bytes, { weight: String(l.info.weight), style: l.info.style });
			l.faces.set(doc, face);
			doc.fonts.add(face);
			void face.load().catch((error) => logError(`[overpowered-canvas] fonts: ${l.info.family} ${l.info.weight} is not a font the system can read`, error));
		} catch (error) {
			logError("[overpowered-canvas] fonts: adding a font failed", error);
		}
	}

	private unload(path: string): void {
		const l = this.loaded.get(path);
		if (!l) return;
		for (const [doc, face] of l.faces) doc.fonts.delete(face);
		this.loaded.delete(path);
	}

	/** Removes every loaded font, keeping the windows (another folder is about to be loaded). */
	clear(): void {
		for (const path of [...this.loaded.keys()]) this.unload(path);
	}

	/** Removes every face (the plugin or the module stops). */
	destroy(): void {
		this.clear();
		this.docs.clear();
	}

	/**
	 * Asks for font files (or zip archives of them) and copies them into the folder. On the iPad
	 * the picker is the Files app, so downloaded fonts can be taken straight from Downloads.
	 */
	pick(doc: Document, t: (key: "textAlign.fonts.imported" | "textAlign.fonts.none", vars?: Record<string, string | number>) => string): void {
		const input = doc.body.createEl("input", { attr: { type: "file", accept: FONT_ACCEPT, multiple: "" } });
		input.style.display = "none";
		input.addEventListener("change", () => {
			const files = [...(input.files ?? [])];
			input.remove();
			void this.importFiles(files).then((names) => {
				if (!names.length) new Notice(t("textAlign.fonts.none"));
				else new Notice(t("textAlign.fonts.imported", { count: names.length, names: [...new Set(names)].join(", ") }));
			});
		});
		input.click();
	}

	/** Copies font files (zips unpacked) into the folder; the families they hold. */
	async importFiles(files: File[]): Promise<string[]> {
		const folder = this.path();
		if (!this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder).catch(() => undefined);
		const families: string[] = [];
		for (const file of files) {
			try {
				const bytes = await file.arrayBuffer();
				const items = /\.zip$/i.test(file.name) ? await fontsInZip(bytes) : isFontFile(file.name) ? [{ name: file.name, data: bytes }] : [];
				for (const item of items) {
					const path = normalizePath(`${folder}/${item.name.replace(/[\\/:*?"<>|#^[\]]/g, "-")}`);
					const existing = this.app.vault.getAbstractFileByPath(path);
					if (existing instanceof TFile) await this.app.vault.modifyBinary(existing, item.data);
					else await this.app.vault.createBinary(path, item.data);
					families.push((await readFontInfo(item.data, item.name)).family);
				}
				logTrace("fonts: imported", file.name, `${items.length} font file(s)`);
			} catch (error) {
				logError(`[overpowered-canvas] fonts: importing ${file.name} failed`, error);
			}
		}
		return families;
	}
}

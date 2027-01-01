/**
 * The app's own notes: `.canvas` files as Obsidian writes them. On the tablet they are kept by the
 * Android side (`window.Native`); in a browser, for the checks, in localStorage.
 */
export interface NoteMeta {
	/** Its name in the list, without ".canvas". */
	name: string;
	changed: number;
	/** Not a sheet: a book, or what goes with one (its highlights, a picture of it), and the shelf it is on. */
	ext?: string;
	folder?: string;
	/** A sheet's own tags, as its file says them: the list shows them without opening every file. */
	tags?: string[];
	/** The note in Obsidian's vault it goes with: where it is, and what was there at the last exchange. */
	/** The note of Obsidian it goes with. base: both at the last exchange; words: ours since, when only the words read from it were added. */
	link?: { uri: string; name: string; base: string; words?: string };
}

export interface NativeFiles {
	list(): string;
	read(id: string): string;
	write(id: string, text: string): boolean;
	remove(id: string): void;
	/** A file that is no text, from base64. */
	writeBytes(id: string, base64: string): boolean;
	/** Lets the user choose books on the tablet and copies them in; the answer comes through `window.appHost.books`. */
	pickBooks(folder: string): void;
	/** Opens Android's file chooser; the answer comes through `window.appHost.picked`. */
	pick(): void;
	/** Asks where to save a new file, and writes it there; the answer comes through `window.appHost.saved`. */
	saveAs(name: string, text: string): void;
	/** A linked file as it is now; "" when it cannot be read. */
	readLink(uri: string): string;
	writeLink(uri: string, text: string): boolean;
	/** The app's version. */
	version(): string;
	/** Hands a file to another app. */
	share(name: string, base64: string, mime: string): void;
}

/** The tags of a whole sheet (`x-opc.inkTags`). */
function tagsOf(text: string): string[] {
	const m = /"inkTags"\s*:\s*(\[[^\]]*\])/.exec(text);
	try {
		return m ? (JSON.parse(m[1]!) as unknown[]).filter((t): t is string => typeof t === "string") : [];
	} catch {
		return [];
	}
}

const META = "meta.json";
const FOLDERS = "folders.json";
/** Where the page reads the app's own files as bytes: the Android side answers, nothing goes to the network. */
/** Where recordings go: no folder of sheets. */
export const SOUNDS = "Recordings";
export const FILE_URL = "https://app.files/";

const browser: NativeFiles = {
	list: () => JSON.stringify(Object.keys(localStorage).filter((k) => k.startsWith("file|")).map((k) => k.slice(5))),
	read: (id) => localStorage.getItem(`file|${id}`) ?? "",
	write: (id, text) => {
		localStorage.setItem(`file|${id}`, text);
		return true;
	},
	remove: (id) => localStorage.removeItem(`file|${id}`),
	writeBytes: () => false,
	pickBooks() {},
	pick() {},
	saveAs() {},
	readLink: () => "",
	writeLink: () => false,
	version: () => "",
	share() {},
};
export const native: NativeFiles = (window as unknown as { Native?: NativeFiles }).Native ?? browser;

/** A note as the plugin's code sees a file of the vault. */
export class AppFile {
	readonly stat: { mtime: number; ctime: number; size: number };
	constructor(
		readonly id: string,
		public basename: string,
		public extension = "canvas",
		public folder = "",
		changed = 0,
	) {
		this.stat = { mtime: changed, ctime: changed, size: 0 };
	}
	get parent(): AppFolder {
		return files.folder(this.folder)!;
	}
	get path(): string {
		return this.folder ? `${this.folder}/${this.name}` : this.name;
	}
	get name(): string {
		return `${this.basename}.${this.extension}`;
	}
}

/** A folder: a shelf of the library, or one of sheets ("" is the top). */
export class AppFolder {
	constructor(readonly at: string) {}
	get path(): string {
		return this.at || "/";
	}
	get name(): string {
		return this.at.replace(/^.*\//, "");
	}
	get parent(): AppFolder | null {
		return this.at ? files.folder(up(this.at)) : null;
	}
	get children(): (AppFile | AppFolder)[] {
		return [...files.folders().filter((f) => f && up(f) === this.at).map((f) => files.folder(f)!), ...files.every().filter((f) => f.folder === this.at)];
	}
}
const up = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
const inside = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);
/** "a/b.pdf" → a, b, pdf */
function parts(path: string): { folder: string; name: string; ext: string } {
	const file = path.slice(up(path).length).replace(/^\//, "");
	const dot = file.lastIndexOf(".");
	return { folder: up(path), name: dot > 0 ? file.slice(0, dot) : file, ext: dot > 0 ? file.slice(dot + 1) : "" };
}
const newId = (ext: string) => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.${ext}`;

class Files {
	private meta: Record<string, NoteMeta> = {};
	private readonly known = new Map<string, AppFile>();
	private shelves = new Set<string>();

	load(): void {
		try {
			this.meta = JSON.parse(native.read(META) || "{}") as Record<string, NoteMeta>;
		} catch {
			this.meta = {};
		}
		try {
			this.shelves = new Set(JSON.parse(native.read(FOLDERS) || "[]") as string[]);
		} catch {
			this.shelves = new Set();
		}
		const there = new Set(JSON.parse(native.list()) as string[]);
		// The list of names lost or broken: the notes themselves still show.
		for (const id of there) if (id.endsWith(".canvas")) this.meta[id] ??= { name: id.replace(/\.canvas$/, ""), changed: 0 };
		for (const id of there) if (/\.(pdf|epub)$/.test(id)) this.meta[id] ??= { name: id.replace(/\.\w+$/, ""), changed: 0, ext: id.replace(/^.*\./, ""), folder: "Library" };
		for (const id of Object.keys(this.meta)) {
			const m = this.meta[id]!;
			if (there.has(id)) this.known.set(id, new AppFile(id, m.name, m.ext, m.folder, m.changed));
			else delete this.meta[id];
		}
		for (const f of this.known.values()) this.shelve(f.folder);
	}
	/** The sheets, the last one changed first. */
	all(): AppFile[] {
		return this.every().filter((f) => f.extension === "canvas");
	}
	/** The books too, and what goes with them. */
	every(): AppFile[] {
		return [...this.known.values()].sort((a, b) => this.info(b).changed - this.info(a).changed);
	}
	/** Every shelf, the top ("") first. */
	folders(): string[] {
		return ["", ...[...this.shelves].sort()];
	}
	folder(path: string): AppFolder | null {
		const at = path === "/" ? "" : path;
		return !at || this.shelves.has(at) ? new AppFolder(at) : null;
	}
	/** Makes a shelf, and those it is in. */
	shelve(path: string): void {
		const before = this.shelves.size;
		for (let p = path; p; p = up(p)) this.shelves.add(p);
		if (this.shelves.size !== before) this.keepShelves();
	}
	private keepShelves(): void {
		native.write(FOLDERS, JSON.stringify([...this.shelves]));
	}
	info(file: AppFile): NoteMeta {
		return this.meta[file.id]!;
	}
	get(path: string): AppFile | null {
		return [...this.known.values()].find((f) => f.path === path || (f.extension === "canvas" && f.basename === path)) ?? null;
	}
	read(file: AppFile): string {
		return native.read(file.id);
	}
	async bytes(file: AppFile): Promise<ArrayBuffer> {
		const r = await fetch(FILE_URL + file.id);
		if (!r.ok) throw new Error(`${file.name}: ${r.status}`);
		return r.arrayBuffer();
	}
	/** Throws when the tablet did not take it: the caller says so. */
	write(file: AppFile, text: string): void {
		if (!native.write(file.id, text)) throw new Error("not saved");
		const tags = file.extension === "canvas" ? tagsOf(text) : [];
		this.change(file, { changed: Date.now(), ...(tags.length || this.info(file).tags ? { tags: tags.length ? tags : undefined } : {}) });
	}
	change(file: AppFile, patch: Partial<NoteMeta>): void {
		this.meta[file.id] = { ...this.info(file), ...patch };
		const now = this.info(file);
		file.basename = now.name;
		file.folder = now.folder ?? "";
		file.stat.mtime = now.changed;
		native.write(META, JSON.stringify(this.meta));
	}
	/** A name no other note has. */
	free(name: string): string {
		const clean = name.replace(/[\\/:*?"<>|#^[\]]/g, " ").trim() || "Note";
		let out = clean;
		for (let i = 2; this.get(out); i++) out = `${clean} ${i}`;
		return out;
	}
	create(name: string, text: string, folder = ""): AppFile {
		const id = newId("canvas");
		const file = new AppFile(id, this.free(name), "canvas", folder);
		if (!native.write(id, text)) throw new Error("not saved");
		this.known.set(id, file);
		const tags = tagsOf(text);
		this.meta[id] = { name: file.basename, changed: Date.now(), ...(folder ? { folder } : {}), ...(tags.length ? { tags } : {}) };
		this.shelve(folder);
		native.write(META, JSON.stringify(this.meta));
		return file;
	}
	/** Takes in a file that is no sheet; its bytes or text are there already, under `id`. */
	adopt(id: string, path: string): AppFile {
		const { folder, name, ext } = parts(path);
		const file = new AppFile(id, name, ext, folder, Date.now());
		this.known.set(id, file);
		this.meta[id] = { name, changed: file.stat.mtime, ext, ...(folder ? { folder } : {}) };
		this.shelve(folder);
		native.write(META, JSON.stringify(this.meta));
		return file;
	}
	/** Any file that is no sheet, from its text or from base64. */
	put(path: string, text: string | null, base64 = ""): AppFile {
		const id = newId(text === null ? "bin" : "json");
		if (!(text === null ? native.writeBytes(id, base64) : native.write(id, text))) throw new Error("not saved");
		return this.adopt(id, path);
	}
	/** A path no other file has. */
	freePath(path: string): string {
		const { folder, name, ext } = parts(path);
		let out = path;
		for (let i = 2; this.get(out); i++) out = `${folder ? `${folder}/` : ""}${name} ${i}.${ext}`;
		return out;
	}
	/** Another name or shelf. Returns what moved, with its old path. */
	move(item: AppFile | AppFolder, path: string): [AppFile, string][] {
		if (item instanceof AppFile) {
			const was = item.path;
			const { folder, name } = parts(path);
			this.shelve(folder);
			this.change(item, { name, ...(folder || item.folder ? { folder } : {}) });
			return [[item, was]];
		}
		const from = item.at;
		const to = (at: string) => path + at.slice(from.length);
		const moved = this.every().filter((f) => inside(f.folder, from)).map((f): [AppFile, string] => [f, f.path]);
		this.shelves = new Set([...this.shelves].map((s) => (inside(s, from) ? to(s) : s)));
		this.shelve(path);
		this.keepShelves();
		for (const [f] of moved) this.change(f, { folder: to(f.folder) });
		return moved;
	}
	/** A folder goes, what is in it goes one step up. */
	dissolve(at: string): void {
		const to = up(at);
		for (const f of this.every()) if (inside(f.folder, at)) this.change(f, { folder: f.folder === at ? to : (to ? `${to}/` : "") + f.folder.slice(at.length + 1) });
		this.shelves = new Set([...this.shelves].map((s) => (inside(s, at) ? (s === at ? to : (to ? `${to}/` : "") + s.slice(at.length + 1)) : s)).filter(Boolean));
		this.keepShelves();
	}
	/** A shelf goes with all that is on it. Returns the files gone. */
	removeFolder(folder: AppFolder): AppFile[] {
		const gone = this.every().filter((f) => inside(f.folder, folder.at));
		for (const f of gone) this.remove(f);
		this.shelves = new Set([...this.shelves].filter((s) => !inside(s, folder.at)));
		this.keepShelves();
		return gone;
	}
	remove(file: AppFile): void {
		native.remove(file.id);
		this.known.delete(file.id);
		delete this.meta[file.id];
		native.write(META, JSON.stringify(this.meta));
	}
	shareText(name: string, text: string): void {
		let bytes = "";
		for (const b of new TextEncoder().encode(text)) bytes += String.fromCharCode(b);
		this.share(name, btoa(bytes));
	}
	share(name: string, base64: string): void {
		const mime = name.endsWith(".pdf") ? "application/pdf" : name.endsWith(".png") ? "image/png" : /\.(m4a|webm|ogg)$/.test(name) ? `audio/${name.endsWith(".m4a") ? "mp4" : name.replace(/^.*\./, "")}` : name.endsWith(".svg") ? "image/svg+xml" : "application/octet-stream";
		native.share(name, base64, mime);
	}
}
export const files = new Files();

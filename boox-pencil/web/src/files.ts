/**
 * The app's own notes: `.canvas` files as Obsidian writes them. On the tablet they are kept by the
 * Android side (`window.Native`); in a browser, for the checks, in localStorage.
 */
export interface NoteMeta {
	/** Its name in the list, without ".canvas". */
	name: string;
	changed: number;
	/** The note in Obsidian's vault it goes with: where it is, and what was there at the last exchange. */
	/** The note of Obsidian it goes with. base: both at the last exchange; words: ours since, when only the words read from it were added. */
	link?: { uri: string; name: string; base: string; words?: string };
}

export interface NativeFiles {
	list(): string;
	read(id: string): string;
	write(id: string, text: string): boolean;
	remove(id: string): void;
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

const META = "meta.json";

const browser: NativeFiles = {
	list: () => JSON.stringify(Object.keys(localStorage).filter((k) => k.startsWith("file|")).map((k) => k.slice(5))),
	read: (id) => localStorage.getItem(`file|${id}`) ?? "",
	write: (id, text) => {
		localStorage.setItem(`file|${id}`, text);
		return true;
	},
	remove: (id) => localStorage.removeItem(`file|${id}`),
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
	extension = "canvas";
	parent = { path: "/" };
	stat = { mtime: 0, ctime: 0, size: 0 };
	constructor(
		readonly id: string,
		public basename: string,
	) {}
	get path(): string {
		return `${this.basename}.canvas`;
	}
	get name(): string {
		return this.path;
	}
}

class Files {
	private meta: Record<string, NoteMeta> = {};
	private readonly known = new Map<string, AppFile>();

	load(): void {
		try {
			this.meta = JSON.parse(native.read(META) || "{}") as Record<string, NoteMeta>;
		} catch {
			this.meta = {};
		}
		const there = new Set(JSON.parse(native.list()) as string[]);
		// The list of names lost or broken: the notes themselves still show.
		for (const id of there) if (id.endsWith(".canvas")) this.meta[id] ??= { name: id.replace(/\.canvas$/, ""), changed: 0 };
		for (const id of Object.keys(this.meta)) {
			if (there.has(id)) this.known.set(id, new AppFile(id, this.meta[id]!.name));
			else delete this.meta[id];
		}
	}
	all(): AppFile[] {
		return [...this.known.values()].sort((a, b) => this.info(b).changed - this.info(a).changed);
	}
	info(file: AppFile): NoteMeta {
		return this.meta[file.id]!;
	}
	get(path: string): AppFile | null {
		return [...this.known.values()].find((f) => f.path === path || f.basename === path) ?? null;
	}
	read(file: AppFile): string {
		return native.read(file.id);
	}
	/** Throws when the tablet did not take it: the caller says so. */
	write(file: AppFile, text: string): void {
		if (!native.write(file.id, text)) throw new Error("not saved");
		this.change(file, { changed: Date.now() });
	}
	change(file: AppFile, patch: Partial<NoteMeta>): void {
		this.meta[file.id] = { ...this.info(file), ...patch };
		file.basename = this.info(file).name;
		native.write(META, JSON.stringify(this.meta));
	}
	/** A name no other note has. */
	free(name: string): string {
		const clean = name.replace(/[\\/:*?"<>|#^[\]]/g, " ").trim() || "Note";
		let out = clean;
		for (let i = 2; this.get(out); i++) out = `${clean} ${i}`;
		return out;
	}
	create(name: string, text: string): AppFile {
		const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.canvas`;
		const file = new AppFile(id, this.free(name));
		if (!native.write(id, text)) throw new Error("not saved");
		this.known.set(id, file);
		this.meta[id] = { name: file.basename, changed: Date.now() };
		native.write(META, JSON.stringify(this.meta));
		return file;
	}
	remove(file: AppFile): void {
		native.remove(file.id);
		this.known.delete(file.id);
		delete this.meta[file.id];
		native.write(META, JSON.stringify(this.meta));
	}
	share(name: string, base64: string): void {
		const mime = name.endsWith(".pdf") ? "application/pdf" : name.endsWith(".png") ? "image/png" : name.endsWith(".svg") ? "image/svg+xml" : "application/octet-stream";
		native.share(name, base64, mime);
	}
}
export const files = new Files();

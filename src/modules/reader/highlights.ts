/**
 * Highlights of a book (Lyndilsaid Extension) and the notes that link to them.
 *
 * - Highlights made in the reader live in a small file next to the book
 *   ("Book.pdf.highlights.json"), so they sync with the vault and follow the book.
 * - Every link to a place in the book found in a note or a canvas (ours and PDF++'s) is shown as a
 *   highlight too, and a tap on a highlight leads back to those notes (both ways, as PDF++).
 */
import { TFile, normalizePath, type App } from "obsidian";
import { findPlaceLinks, type Anchor } from "./links";

export interface Highlight {
	id: string;
	anchor: Anchor;
	color: string;
	/** The quoted text ("" for an area). */
	text: string;
	/** A picture of an EPUB: its copy in the vault (shown in notes as an embed). */
	image?: string;
	at: number;
}

interface StoreFile {
	version: 1;
	highlights: Highlight[];
}

export const SIDECAR_SUFFIX = ".highlights.json";

export function sidecarPath(bookPath: string): string {
	return `${bookPath}${SIDECAR_SUFFIX}`;
}

/** The highlights made in the reader for one book. */
export class HighlightStore {
	private list: Highlight[] = [];
	private writing: Promise<void> = Promise.resolve();

	constructor(
		private readonly app: App,
		readonly book: TFile,
	) {}

	async load(): Promise<void> {
		const file = this.app.vault.getAbstractFileByPath(sidecarPath(this.book.path));
		if (!(file instanceof TFile)) return;
		try {
			const data = JSON.parse(await this.app.vault.read(file)) as Partial<StoreFile>;
			this.list = Array.isArray(data.highlights) ? data.highlights.filter((h) => h && typeof h.anchor === "string" && typeof h.id === "string") : [];
		} catch {
			this.list = [];
		}
	}

	all(): readonly Highlight[] {
		return this.list;
	}

	get(id: string): Highlight | undefined {
		return this.list.find((h) => h.id === id);
	}

	byAnchor(anchor: Anchor): Highlight | undefined {
		return this.list.find((h) => h.anchor === anchor);
	}

	add(h: Omit<Highlight, "id" | "at">): Highlight {
		const known = this.byAnchor(h.anchor);
		if (known) {
			known.color = h.color;
			void this.save();
			return known;
		}
		const made = { ...h, id: Math.random().toString(36).slice(2, 10), at: Date.now() };
		this.list.push(made);
		void this.save();
		return made;
	}

	update(id: string, patch: Partial<Pick<Highlight, "color">>): void {
		const h = this.get(id);
		if (!h) return;
		Object.assign(h, patch);
		void this.save();
	}

	remove(id: string): void {
		this.list = this.list.filter((h) => h.id !== id);
		void this.save();
	}

	private save(): Promise<void> {
		const text = JSON.stringify({ version: 1, highlights: this.list } satisfies StoreFile, null, "\t");
		this.writing = this.writing.then(async () => {
			const path = normalizePath(sidecarPath(this.book.path));
			const file = this.app.vault.getAbstractFileByPath(path);
			if (file instanceof TFile) await this.app.vault.modify(file, text);
			else await this.app.vault.create(path, text);
		});
		return this.writing.catch(() => undefined);
	}
}

/** A note or a canvas card that links to a place in a book. */
export interface Reference {
	file: TFile;
	/** The line in a note (0-based). */
	line?: number;
	/** The card on a canvas. */
	node?: string;
	color: string | null;
}

interface Scanned {
	mtime: number;
	links: { book: string; anchor: Anchor; ref: Reference }[];
}

/** Where every place in every book is linked from, read once and kept up to date per file. */
export class References {
	private readonly scanned = new Map<string, Scanned>();

	constructor(private readonly app: App) {}

	forget(path: string): void {
		this.scanned.delete(path);
	}

	private async scan(file: TFile): Promise<Scanned> {
		const known = this.scanned.get(file.path);
		if (known && known.mtime === file.stat.mtime) return known;
		const text = await this.app.vault.cachedRead(file);
		const links: Scanned["links"] = [];
		const add = (body: string, make: (index: number) => Omit<Reference, "file" | "color">) => {
			if (!/\[\[[^\]]*#(page=\d+&(selection|rect)=|cfi=)/.test(body)) return;
			for (const f of findPlaceLinks(body)) {
				const dest = this.app.metadataCache.getFirstLinkpathDest(f.target, file.path);
				if (dest) links.push({ book: dest.path, anchor: f.anchor, ref: { file, color: f.color, ...make(f.index) } });
			}
		};
		if (file.extension === "canvas") {
			try {
				const data = JSON.parse(text) as { nodes?: { id?: string; text?: string }[] };
				for (const n of data.nodes ?? []) if (typeof n.text === "string" && n.id) add(n.text, () => ({ node: n.id }));
			} catch {
				// Not a readable canvas: nothing linked from it.
			}
		} else add(text, (index) => ({ line: text.slice(0, index).split("\n").length - 1 }));
		const result = { mtime: file.stat.mtime, links };
		this.scanned.set(file.path, result);
		return result;
	}

	/** The places of `book` linked from notes and canvases, each with where it is linked from. */
	async of(book: TFile): Promise<Map<Anchor, Reference[]>> {
		const out = new Map<Anchor, Reference[]>();
		const name = book.basename;
		const files = this.app.vault.getFiles().filter((f) => {
			if (f.extension === "md") return !!this.app.metadataCache.resolvedLinks[f.path]?.[book.path];
			return f.extension === "canvas";
		});
		for (const f of files) {
			if (f.extension === "canvas" && f.stat.size > 20_000_000) continue;
			const s = await this.scan(f);
			for (const l of s.links) {
				if (l.book !== book.path) continue;
				const list = out.get(l.anchor) ?? [];
				list.push(l.ref);
				out.set(l.anchor, list);
			}
			// Cheap check for canvases: the book's name must appear in it (done by the scan's regex already).
			void name;
		}
		return out;
	}
}

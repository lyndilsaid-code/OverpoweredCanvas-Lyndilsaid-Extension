/**
 * Highlights of a book (Lyndilsaid Extension) and the notes that link to them.
 *
 * - Highlights made in the reader live in a small file next to the book
 *   ("Book.pdf.highlights.json"), so they sync with the vault and follow the book.
 * - Every link to a place in the book found in a note or a canvas (ours and PDF++'s) is shown as a
 *   highlight too, and a tap on a highlight leads back to those notes (both ways, as PDF++).
 */
import { TFile, normalizePath, type App } from "obsidian";
import { isStudy } from "./study";
import { findPlaceLinks, type Anchor } from "./links";
import { wouldLoop } from "./arrows";
import { sanitizeWindows, type PageWindow } from "./page-windows";

export interface Highlight {
	id: string;
	anchor: Anchor;
	color: string;
	/** The quoted text ("" for an area). */
	text: string;
	/** A picture of an EPUB: its copy in the vault (shown in notes as an embed). */
	image?: string;
	at: number;
	/** Its mother (an arrow drawn from it to this one): the hierarchy of the arrows. */
	parent?: string;
	/** When that arrow was drawn. */
	linkedAt?: number;
	/** Drawn as a thick underline instead of a fill (the underliner, 19 Dec). */
	style?: "underline";
	/** An underline's thickness, px (the setting when it was drawn). */
	width?: number;
	/**
	 * A small square where an arrow was let go in the empty page (22 Dec): not a highlight, a stop
	 * on the way. Arrows go on from it, and what they reach is a child of the mother before it.
	 * Its anchor is "page=N&relay=x,y" (PDF units).
	 * A "guest" is a highlight of another book (`book`, its path) at the other end of an arrow.
	 */
	kind?: "relay" | "guest";
	book?: string;
}

interface StoreFile {
	version: 1;
	highlights: Highlight[];
	/** The arrow box: mothers kept at hand, each with its color there. */
	box?: Boxed[];
	/** Windows on parts of its pages. */
	windows?: PageWindow[];
}

export interface Boxed {
	id: string;
	color: string;
}

export const SIDECAR_SUFFIX = ".highlights.json";

export function sidecarPath(bookPath: string): string {
	return `${bookPath}${SIDECAR_SUFFIX}`;
}

/** The highlights made in the reader for one book. */
export class HighlightStore {
	private list: Highlight[] = [];
	private box: Boxed[] = [];
	private wins: PageWindow[] = [];
	private writing: Promise<void> = Promise.resolve();

	constructor(
		private readonly app: App,
		readonly book: TFile,
		private readonly changed: () => void = () => {},
	) {}

	/** Counts the changes to the highlights and the arrows. */
	version = 0;

	async load(): Promise<void> {
		const file = this.app.vault.getAbstractFileByPath(sidecarPath(this.book.path));
		if (!(file instanceof TFile)) return;
		try {
			const data = JSON.parse(await this.app.vault.read(file)) as Partial<StoreFile>;
			this.list = Array.isArray(data.highlights) ? data.highlights.filter((h) => h && typeof h.anchor === "string" && typeof h.id === "string") : [];
			this.list = this.list.filter((h) => h.kind !== "guest" || typeof h.book === "string");
			for (const h of this.list) {
				if (h.parent !== undefined && typeof h.parent !== "string") delete h.parent;
				if (h.style !== undefined && h.style !== "underline") delete h.style;
				if (h.width !== undefined && !(typeof h.width === "number" && h.width >= 1 && h.width <= 20)) delete h.width;
				if (h.kind !== undefined && h.kind !== "relay" && h.kind !== "guest") delete h.kind;
				if (h.kind !== "guest") delete h.book;
			}
			this.box = Array.isArray(data.box) ? data.box.filter((b) => b && typeof b.color === "string" && !!this.get(b.id)).map((b) => ({ id: b.id, color: b.color })) : [];
			this.wins = sanitizeWindows(data.windows).map(({ book: _book, ...w }) => w);
		} catch {
			this.list = [];
		}
	}

	/** The windows on parts of the pages, open or put away. */
	windows(): readonly PageWindow[] {
		return this.wins;
	}

	setWindows(list: readonly PageWindow[]): void {
		this.wins = [...list];
		void this.write();
	}

	/** The arrows kept in the box, in the order they came (those of a highlight deleted since are left out). */
	boxed(): Boxed[] {
		return this.box.filter((b) => !!this.get(b.id));
	}

	setBoxed(box: readonly Boxed[]): void {
		this.box = [...box];
		void this.save();
	}

	all(): readonly Highlight[] {
		return this.list;
	}

	get(id: string): Highlight | undefined {
		return this.list.find((h) => h.id === id);
	}

	/** The highlight of this book at a place (a guest's place is in another book). */
	byAnchor(anchor: Anchor): Highlight | undefined {
		return this.list.find((h) => h.anchor === anchor && h.kind !== "guest");
	}

	guest(book: string, anchor: Anchor): Highlight | undefined {
		return this.list.find((h) => h.kind === "guest" && h.book === book && h.anchor === anchor);
	}

	/** A highlight of another book, to join with an arrow. */
	addGuest(p: { book: string; anchor: Anchor; text: string; color: string }): Highlight {
		const known = this.guest(p.book, p.anchor);
		if (known) return known;
		const made: Highlight = { id: Math.random().toString(36).slice(2, 10), kind: "guest", book: p.book, anchor: p.anchor, text: p.text, color: p.color, at: Date.now() };
		this.list.push(made);
		void this.save();
		return made;
	}

	/** Guests no arrow joins any more go. */
	dropLoneGuests(): void {
		const kept = this.list.filter((h) => h.kind !== "guest" || this.parentOf(h.id) || this.list.some((q) => q.parent === h.id));
		if (kept.length === this.list.length) return;
		this.list = kept;
		void this.save();
	}

	renameGuests(from: string, to: string): void {
		let n = 0;
		for (const h of this.list) if (h.book === from) (h.book = to), n++;
		if (n) void this.save();
	}

	/** Everything changed so far is in the file. */
	settled(): Promise<void> {
		return this.writing.catch(() => undefined);
	}

	add(h: Omit<Highlight, "id" | "at">): Highlight {
		const known = this.byAnchor(h.anchor);
		if (known) {
			known.color = h.color;
			if (h.style) known.style = h.style;
			else if ("style" in h) delete known.style;
			if (h.width) known.width = h.width;
			else if ("style" in h) delete known.width;
			void this.save();
			return known;
		}
		const made = { ...h, id: Math.random().toString(36).slice(2, 10), at: Date.now() };
		this.list.push(made);
		void this.save();
		return made;
	}

	/** A highlight now covers other words (its id, color, arrows stay). */
	reanchor(id: string, anchor: Anchor, text: string): void {
		const h = this.get(id);
		if (!h) return;
		h.anchor = anchor;
		h.text = text;
		void this.save();
	}

	update(id: string, patch: Partial<Pick<Highlight, "color">>): void {
		const h = this.get(id);
		if (!h) return;
		Object.assign(h, patch);
		void this.save();
	}

	remove(id: string): void {
		const gone = this.get(id);
		this.list = this.list.filter((h) => h.id !== id);
		// Its children go to its own mother (or stand alone): the rest of the hierarchy stays.
		for (const h of this.list) {
			if (h.parent !== id) continue;
			if (gone?.parent && gone.parent !== h.id) h.parent = gone.parent;
			else delete h.parent;
		}
		void this.save();
	}

	/** The mother of a highlight, when it still exists. */
	parentOf(id: string): string | undefined {
		const p = this.get(id)?.parent;
		return p && this.get(p) ? p : undefined;
	}

	/** The real mother: the first one up that is a highlight (squares on the way are skipped). */
	motherOf(id: string): string | undefined {
		let at = this.parentOf(id);
		for (let guard = 0; at && guard < 10_000; guard++) {
			if (this.get(at)?.kind !== "relay") return at;
			at = this.parentOf(at);
		}
		return undefined;
	}

	/** The highlights whose real mother is `id` (through the squares under it), in the order made. */
	kidsOf(id: string): Highlight[] {
		const out: Highlight[] = [];
		const walk = (from: string, depth: number) => {
			for (const h of this.childrenOf(from)) {
				if (h.kind === "relay") {
					if (depth < 1000) walk(h.id, depth + 1);
				} else out.push(h);
			}
		};
		walk(id, 0);
		return out;
	}

	/** A copy of every highlight (for Undo). */
	snapshot(): Highlight[] {
		return this.list.map((h) => ({ ...h }));
	}

	/** Puts back a snapshot. */
	restore(list: readonly Highlight[]): void {
		this.list = list.map((h) => ({ ...h }));
		void this.save();
	}

	/** Its children, in the order they were linked (made). */
	childrenOf(id: string): Highlight[] {
		return this.list.filter((h) => h.parent === id);
	}

	/** Gives `child` a mother (null: none). False when it would close a loop. */
	setParent(child: string, mother: string | null): boolean {
		const h = this.get(child);
		if (!h) return false;
		if (mother && wouldLoop((id) => this.parentOf(id), child, mother)) return false;
		if (mother) {
			if (h.parent !== mother) h.linkedAt = Date.now();
			h.parent = mother;
		} else {
			delete h.parent;
			delete h.linkedAt;
		}
		void this.save();
		return true;
	}

	private save(): Promise<void> {
		this.version++;
		this.changed();
		return this.write();
	}

	private write(): Promise<void> {
		const text = JSON.stringify({ version: 1, highlights: this.list, ...(this.box.length ? { box: this.box } : {}), ...(this.wins.length ? { windows: this.wins } : {}) } satisfies StoreFile, null, "\t");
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
			// (The pieces of a study book are no notes on the book.)
			if (isStudy(f.path)) return false;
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

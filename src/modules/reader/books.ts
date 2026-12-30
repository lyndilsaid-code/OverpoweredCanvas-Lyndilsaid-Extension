/**
 * The books open now and the arrows between them (30 Dec).
 *
 * Every view of a book works on the same highlights (two tabs no longer write over each other).
 * An arrow between two books is kept in both files, each with its half: the end that is in the
 * other book is a "guest" (its book, its place, its words). A change in one book is carried to the
 * other: only what changed, so a file that syncs late never takes arrows away.
 */
import { TFile, type App } from "obsidian";
import { logError } from "../../core/log";
import { HighlightStore, SIDECAR_SUFFIX, type Highlight } from "./highlights";
import type { Anchor } from "./links";

/** A highlight of some book, named from outside it. */
export interface PlaceOf {
	book: string;
	anchor: Anchor;
	text: string;
	color: string;
}

/** An arrow between two books. */
export interface CrossArrow {
	mother: PlaceOf;
	child: PlaceOf;
}

const placeOf = (store: HighlightStore, h: Highlight): PlaceOf => ({ book: h.book ?? store.book.path, anchor: h.anchor, text: h.text, color: h.color });

/** The arrows of a book that go to another one or come from it (squares on the way are skipped). */
export function crossArrows(store: HighlightStore): Map<string, CrossArrow> {
	const out = new Map<string, CrossArrow>();
	for (const h of store.all()) {
		if (h.kind === "relay" || !h.parent) continue;
		const m = store.get(store.motherOf(h.id) ?? "");
		if (!m || !m.book === !h.book) continue;
		const [mother, child] = [placeOf(store, m), placeOf(store, h)];
		out.set([mother.book, mother.anchor, child.book, child.anchor].join("\n"), { mother, child });
	}
	return out;
}

const find = (store: HighlightStore, p: PlaceOf) => (p.book === store.book.path ? store.byAnchor(p.anchor) : store.guest(p.book, p.anchor));

/** The other half of an arrow made in another book. */
export function addHalf(store: HighlightStore, a: CrossArrow): void {
	const node = (p: PlaceOf) => find(store, p) ?? (p.book === store.book.path ? store.add({ anchor: p.anchor, text: p.text, color: p.color }) : store.addGuest(p));
	const [mother, child] = [node(a.mother), node(a.child)];
	if (store.motherOf(child.id) !== mother.id) store.setParent(child.id, mother.id);
}

/** The other half of an arrow removed in another book. */
export function removeHalf(store: HighlightStore, a: CrossArrow): void {
	const [mother, child] = [find(store, a.mother), find(store, a.child)];
	if (mother && child && store.motherOf(child.id) === mother.id) store.setParent(child.id, null);
	store.dropLoneGuests();
}

interface Open {
	store: HighlightStore;
	ready: Promise<void>;
	users: number;
	/** Its arrows to other books when they were last carried over. */
	arrows: Map<string, CrossArrow>;
	timer: number;
}

export class Books {
	private readonly open = new Map<string, Open>();
	private readonly listeners = new Set<(store: HighlightStore) => void>();

	constructor(private readonly app: App) {}

	/** The highlights of a book, shared by all who use them. Each `use` ends with a `leave`. */
	async use(file: TFile): Promise<HighlightStore> {
		let o = this.open.get(file.path);
		if (!o) {
			const store = new HighlightStore(this.app, file, () => this.changed(file.path));
			const made: Open = { store, ready: Promise.resolve(), users: 0, arrows: new Map(), timer: 0 };
			made.ready = store.load().then(() => void (made.arrows = crossArrows(store)));
			this.open.set(file.path, (o = made));
		}
		o.users++;
		await o.ready;
		return o.store;
	}

	leave(store: HighlightStore): void {
		const o = this.open.get(store.book.path);
		if (!o || o.store !== store) return;
		o.users--;
		// (What it still has to write or to carry over is finished first.)
		void this.settle(o).then(() => {
			if (o.users <= 0 && this.open.get(store.book.path) === o) this.open.delete(store.book.path);
		});
	}

	/** Tells when a book's highlights changed, whoever changed them. */
	onChange(run: (store: HighlightStore) => void): () => void {
		this.listeners.add(run);
		return () => this.listeners.delete(run);
	}

	private changed(path: string): void {
		const o = this.open.get(path);
		if (!o) return;
		for (const l of this.listeners) l(o.store);
		if (!o.timer) o.timer = window.setTimeout(() => void this.carry(o), 0);
	}

	private async settle(o: Open): Promise<void> {
		if (o.timer) await this.carry(o);
		await o.store.settled();
	}

	/** The other halves of the arrows made or removed since the last time. */
	private async carry(o: Open): Promise<void> {
		window.clearTimeout(o.timer);
		o.timer = 0;
		const [before, now] = [o.arrows, crossArrows(o.store)];
		o.arrows = now;
		const own = o.store.book.path;
		const gone = [...before].filter(([k]) => !now.has(k)).map(([, a]) => a);
		const made = [...now].filter(([k]) => !before.has(k)).map(([, a]) => a);
		if (!gone.length && !made.length) return;
		o.store.dropLoneGuests();
		const other = (a: CrossArrow) => (a.mother.book === own ? a.child.book : a.mother.book);
		for (const path of new Set([...gone, ...made].map(other))) {
			const file = this.app.vault.getAbstractFileByPath(path);
			if (!(file instanceof TFile)) continue;
			try {
				const store = await this.use(file);
				for (const a of gone) if (other(a) === path) removeHalf(store, a);
				for (const a of made) if (other(a) === path) addHalf(store, a);
				this.leave(store);
			} catch (e) {
				logError("[overpowered-canvas] reader: arrow between books", e);
			}
		}
	}

	/** A book got another name: the halves kept in other books follow it. */
	async renamed(from: string, file: TFile): Promise<void> {
		const o = this.open.get(from);
		if (o) {
			this.open.delete(from);
			this.open.set(file.path, o);
		}
		const quoted = JSON.stringify(from);
		for (const side of this.app.vault.getFiles()) {
			if (!side.path.endsWith(SIDECAR_SUFFIX) || !(await this.app.vault.cachedRead(side)).includes(quoted)) continue;
			const book = this.app.vault.getAbstractFileByPath(side.path.slice(0, -SIDECAR_SUFFIX.length));
			if (!(book instanceof TFile)) continue;
			const store = await this.use(book);
			store.renameGuests(from, file.path);
			const kept = this.open.get(book.path);
			if (kept) kept.arrows = crossArrows(store);
			this.leave(store);
		}
	}
}

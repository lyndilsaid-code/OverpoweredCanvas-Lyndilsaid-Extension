/**
 * Notes on the Infinite paper: a note attached to lassoed handwriting (a thin ring may stay round
 * the words) or set at a point (a sticky note), shown as a small cloud. A tap on the cloud opens the
 * note in a window over the paper: an infinite paper of its own, and a page of plain text. Closing
 * it gives the paper back exactly where it was.
 *
 * A note is a page link (Pages): its card on the paper carries `inkNote`, its paper is the page the
 * link leads to. The window is the paper itself made smaller, over a still picture of the page below:
 * pens, lasso, zoom and bars work in it as everywhere.
 */
import { MarkdownRenderer, Menu, Notice, setIcon, TFile, type App, type Component } from "obsidian";
import type { InkNote, PaperPattern, PaperPlace, Stroke } from "../../data/schema";
import type { I18nKey } from "../../i18n";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import type { ModuleContext } from "../../core/module";
import { capturePointer, mutate, randomId } from "../shared";
import { pagesHost } from "../pages/api";
import { NameModal } from "./marks";
import { NotePicker } from "./note-picker";
import { copiedPlace, renamed, signName, signNode, withSign, type SignSpot } from "./place-links";
import { playSound, recordSound, soundLook } from "./sound";
import { clock, heardAt } from "./sound-marks";
import { noteRing, windowBox, wrapLines, type Box } from "./note-shapes";

/** What the notes need of the paper that shows them. */
export interface NotesHost {
	app: App;
	ctx: ModuleContext<object>;
	canvas: CanvasLike;
	/** The paper's element (the window is this element made smaller). */
	el: HTMLElement;
	page(): string;
	locked(): boolean;
	/** A box round strokes of a drawing, on screen (view px). */
	strokeBox(carrier: string, strokes: Stroke[]): Box | null;
	/** A card's box on screen (view px). */
	cardBox(node: CanvasNodeLike): Box;
	drawings(): { id: string; strokes: Stroke[] }[];
	/** The page shown changed: the paper goes there. */
	pageShown(): void;
	/** The view a page opens at when it was never opened. */
	startView(page: string, at: { x: number; y: number }): void;
	/** Moves a sticky note's card by a distance on screen. */
	moveBy(node: CanvasNodeLike, dx: number, dy: number): void;
	changed(): void;
	/** Turns the pen on or off; whether it was on. */
	ink(on: boolean): boolean;
	/** Board units per screen pixel where the view is, for a new note's size. */
	unit(): number;
	/** Goes to a place of this canvas; `keep`: at the zoom of now. */
	goPlace(place: PaperPlace, keep: boolean, twin?: string): void;
	/** Goes to a place of another note: opens it there. */
	goElsewhere(link: string, place: PaperPlace, keep: boolean, twin?: string): void;
	/** The canvas of a note that is open somewhere. */
	canvasOf(path: string): CanvasLike | null;
}

interface Entry {
	node: CanvasNodeLike;
	note: InkNote;
}

const KEEP = "opc-note-window";
const SAVE_MS = 2500;
/** The head of the window (px). */
const HEAD = 46;
/** A cloud on screen: its size follows the zoom between these (px). */
const CLOUD = { made: 28, min: 20, max: 40 };

export class PaperNotes {
	private clouds = new Map<string, HTMLElement>();
	private head: HTMLElement | null = null;
	private behind: HTMLElement | null = null;
	private grip: HTMLElement | null = null;
	private textEl: HTMLElement | null = null;
	/** The note whose window is open: its card. */
	private openId: string | null = null;
	private full = false;
	private size = { w: 0.88, h: 0.78 };
	private part: "paper" | "text" = "paper";
	private area: HTMLTextAreaElement | null = null;
	private timer = 0;
	/** Which strokes of a drawing each note is on, kept while the drawing and the notes stay the same. */
	private hits = new WeakMap<Stroke[], { sig: string; of: [string, Stroke[]][] }>();
	private resizer: ResizeObserver;

	constructor(private readonly host: NotesHost) {
		try {
			const kept = JSON.parse(window.localStorage.getItem(KEEP) ?? "{}") as { full?: unknown; w?: unknown; h?: unknown };
			this.full = kept.full === true;
			const ok = (v: unknown, d: number) => (typeof v === "number" && v >= 0.3 && v <= 1 ? v : d);
			this.size = { w: ok(kept.w, 0.88), h: ok(kept.h, 0.78) };
		} catch {
			// Storage can be off: the window opens at its usual size.
		}
		this.resizer = new ResizeObserver(() => this.openId && this.place());
		this.resizer.observe(host.canvas.wrapperEl);
	}

	private t = (key: I18nKey, vars?: Record<string, string | number>) => this.host.ctx.t(key, vars);

	private noteOf(node: CanvasNodeLike | undefined): InkNote | undefined {
		return node ? this.host.ctx.data.node(node).get().inkNote : undefined;
	}

	/** The page a note's paper is on. */
	private pageOf(id: string): { page: string; root: CanvasNodeLike } | null {
		const pages = pagesHost.api;
		const link = pages?.links(this.host.canvas).find((l) => l.anchor === id);
		const root = link ? this.host.canvas.nodes.get(link.root) : undefined;
		return pages && root ? { page: pages.pageOf(root), root } : null;
	}

	/** The note whose paper `page` is, if it is one. */
	noteOfPage(page: string): Entry | null {
		const pages = pagesHost.api;
		if (!pages || !page) return null;
		for (const l of pages.links(this.host.canvas)) {
			const node = this.host.canvas.nodes.get(l.anchor);
			const note = this.noteOf(node);
			const root = note && this.host.canvas.nodes.get(l.root);
			if (node && note && root && pages.pageOf(root) === page) return { node, note };
		}
		return null;
	}

	// ---------- making one ----------

	/** A note on these strokes (any drawing's), its window open. `mid`: their middle on the board. */
	annotate(strokes: Set<string>, mid: { x: number; y: number }): CanvasNodeLike | null {
		return strokes.size ? this.make(mid, { ink: [...strokes] }) : null;
	}

	/** A sticky note at a point of the board, its window open. */
	stick(at: { x: number; y: number }, pin?: (n: CanvasNodeLike) => void): CanvasNodeLike | null {
		return this.make(at, {}, pin);
	}

	private make(at: { x: number; y: number }, note: InkNote, pin?: (n: CanvasNodeLike) => void): CanvasNodeLike | null {
		const pages = pagesHost.api;
		const { canvas, ctx } = this.host;
		if (!pages || this.host.locked()) {
			new Notice(this.t("infinitePaper.noPages"));
			return null;
		}
		const count = [...canvas.nodes.values()].filter((n) => this.noteOf(n)).length;
		let made: CanvasNodeLike | undefined;
		// One undo step: the page, its link and what makes the link a note.
		mutate(ctx, canvas, () => {
			const page = pages.newLinkedPage(canvas, at, this.t("infinitePaper.note.name", { n: String(count + 1) }), this.host.unit());
			const link = page && pages.links(canvas).find((l) => l.root === page.root.id);
			made = link ? canvas.nodes.get(link.anchor) : undefined;
			if (!made) return;
			ctx.data.node(made).set({ inkNote: note });
			pin?.(made);
		});
		if (!made) return null;
		this.host.changed();
		this.open(made.id);
		return made;
	}

	/** A link to another note of the vault, on these strokes or at a point: asks which one (or makes it). */
	linkTo(at: { x: number; y: number }, ink?: Set<string>, pin?: (n: CanvasNodeLike) => void): void {
		const { canvas, ctx } = this.host;
		this.choose((text, name) => {
			const id = randomId();
			const k = this.host.unit();
			const [width, height] = [200 * k, 44 * k];
			const page = this.host.page();
			const note: InkNote = { link: true, ...(ink?.size ? { ink: [...ink] } : {}) };
			mutate(ctx, canvas, () => {
				// Its round icon, 0.64 of the height, is centered on the point.
				canvas.importData({ nodes: [{ id, type: "text", x: at.x - height * 0.32, y: at.y - height / 2, width, height, text, "x-opc": { v: 1, inkNote: note, ...(page ? { page } : {}) } } as never], edges: [] }, false);
				const made = canvas.nodes.get(id);
				if (made) pin?.(made);
			});
			this.host.changed();
			new Notice(this.t("infinitePaper.noteLink.made", { name }));
		});
	}

	/**
	 * A link to the place copied last, at a spot of this paper (or on lassoed strokes). `here`: this spot
	 * as a place, for the way back, which is made too unless `both` is false.
	 */
	async pastePlace(spot: SignSpot, here: PaperPlace, both: boolean, ink?: Set<string>): Promise<void> {
		const { app, canvas, ctx } = this.host;
		const from = copiedPlace.now;
		const own = canvas.view.file;
		if (!from || !own || this.host.locked()) return;
		const same = from.path === own.path;
		const [id, back] = [randomId(), randomId()];
		const file = app.vault.getAbstractFileByPath(from.path);
		if (!same && !(file instanceof TFile)) return void new Notice(this.t("infinitePaper.place.gone"));
		const linkTo = (to: TFile, in_: string) => `[[${app.metadataCache.fileToLinktext(to, in_, true)}]]`;
		const label = this.t("infinitePaper.place.name");
		const sign = signNode(id, spot, same ? label : linkTo(file as TFile, own.path), { link: true, place: from.place, ...(both ? { twin: back } : {}), ...(ink?.size ? { ink: [...ink] } : {}) });
		const other = both ? signNode(back, from.spot, same ? label : linkTo(own, from.path), { link: true, place: here, twin: id }, from.used) : null;
		// The far end first: when its note cannot be written, nothing is made.
		const open = same ? null : this.host.canvasOf(from.path);
		if (other && !same) {
			if (open) {
				if (open.readonly) return void new Notice(this.t("infinitePaper.place.gone"));
				mutate(ctx, open, () => open.importData({ nodes: [other as never], edges: [] }, false));
			} else {
				let ok = true;
				try {
					await app.vault.process(file as TFile, (text) => {
						const next = withSign(text, other);
						ok = next !== null;
						return next ?? text;
					});
				} catch {
					ok = false;
				}
				if (!ok) return void new Notice(this.t("infinitePaper.place.gone"));
			}
		}
		if (both) from.used++;
		mutate(ctx, canvas, () => canvas.importData({ nodes: [sign, ...(other && same ? [other] : [])] as never[], edges: [] }, false));
		this.host.changed();
		new Notice(this.t(both ? "infinitePaper.place.both" : "infinitePaper.place.one"));
	}

	/** Records, or stops: the sign of the sound goes at `spot` when it ends, whatever is shown then. */
	record(spot: SignSpot): void {
		const { app, canvas, el, ctx } = this.host;
		const own = canvas.view.file;
		if (!own) return;
		const path = own.path;
		const page = this.host.page();
		void recordSound(app, this.t, el.win, path, async (file, sound) => {
			const sign = signNode(randomId(), spot, `[[${app.metadataCache.fileToLinktext(file, path, false)}]]`, { link: true, sound });
			const open = this.host.canvasOf(path);
			if (open && !open.readonly) {
				mutate(ctx, open, () => open.importData({ nodes: [sign as never], edges: [] }, false));
				this.host.changed();
			} else {
				const note = app.vault.getAbstractFileByPath(path);
				if (!(note instanceof TFile)) throw new Error("its note is gone");
				await app.vault.process(note, (text) => {
					const next = withSign(text, sign);
					if (next === null) throw new Error("its note cannot be read");
					return next;
				});
			}
			new Notice(this.t("infinitePaper.sound.kept", { time: clock(sound.len) }));
		}, () => this.host.changed());
		soundLook(path, page, () => this.host.drawings());
	}

	private soundFile(node: CanvasNodeLike): TFile | null {
		const link = this.target(node)?.link ?? "";
		return link ? this.host.app.metadataCache.getFirstLinkpathDest(link, this.host.canvas.view.file?.path ?? "") : null;
	}

	/** The recording some strokes were written during, and the moment; null when there is none. */
	heard(strokes: Set<string>): (() => void) | null {
		if (![...this.host.canvas.nodes.values()].some((n) => this.noteOf(n)?.sound?.said)) return null;
		// Words made neat since were written as other strokes.
		const ids = new Set(strokes);
		for (const d of this.host.drawings()) for (const s of d.strokes) if (s.typed && strokes.has(s.id)) for (const w of s.typed.was) ids.add(w.id);
		for (const node of this.host.canvas.nodes.values()) {
			const note = this.noteOf(node);
			const at = heardAt(note?.sound, ids);
			if (note && at !== null) return () => void playSound(this.host.app, this.t, this.host.el.win, this.soundFile(node), note, at);
		}
		return null;
	}

	private choose(done: (text: string, name: string) => void): void {
		const { app, canvas } = this.host;
		const own = canvas.view.file;
		if (this.host.locked()) return;
		new NotePicker(app, this.t, own?.path ?? "", (file) => done(`[[${app.metadataCache.fileToLinktext(file, own?.path ?? "", true)}]]`, file.basename)).open();
	}

	/** The note a link cloud leads to, as its card writes it. */
	private target(node: CanvasNodeLike | undefined): { link: string; name: string } | null {
		const link = /\[\[([^\]|#]+)/.exec(node?.text ?? "")?.[1]?.trim();
		const name = signName(node?.text ?? "");
		if (link) return { link, name };
		return this.noteOf(node)?.place ? { link: "", name: name || this.t("infinitePaper.place.name") } : null;
	}

	// ---------- the clouds and the rings ----------

	/** Draws the rings on `g` and puts each cloud in its place (`w`, `h`: the view). */
	draw(g: CanvasRenderingContext2D, w: number, h: number, dpr: number, color: string, hidden: boolean): void {
		soundLook(this.host.canvas.view.file?.path, this.host.page(), () => this.host.drawings());
		const seen = new Set<string>();
		const notes: Entry[] = [];
		if (!hidden) {
			const page = this.host.page();
			for (const node of this.host.canvas.nodes.values()) {
				const note = this.noteOf(node);
				if (note && (pagesHost.api?.pageOf(node) ?? "") === page) notes.push({ node, note });
			}
		}
		const boxes = this.inkBoxes(notes);
		for (const { node, note } of notes) {
			const ink = boxes.get(node.id);
			const card = this.host.cardBox(node);
			// The sign's round icon is 0.64 of its card: as big as it was made, at this zoom.
			const natural = card.h * 0.64;
			// Too far out to read what it is on: out of the way.
			if (natural < 7 || (ink && Math.max(ink.w, ink.h) < 12)) continue;
			const size = Math.min(CLOUD.max, Math.max(CLOUD.min, natural));
			let x = card.x + natural / 2;
			let y = card.y + card.h / 2;
			if (ink) {
				const ring = noteRing(ink);
				if (note.ring !== false && ring.x < w && ring.y < h && ring.x + ring.w > 0 && ring.y + ring.h > 0) {
					g.save();
					g.setTransform(dpr, 0, 0, dpr, 0, 0);
					g.strokeStyle = color;
					g.lineWidth = 1.5;
					g.beginPath();
					if (typeof g.roundRect === "function") g.roundRect(ring.x, ring.y, ring.w, ring.h, ring.r);
					else g.rect(ring.x, ring.y, ring.w, ring.h);
					g.stroke();
					g.restore();
				}
				// On the ring's corner, outside the words.
				x = ring.x + ring.w + size * 0.3;
				y = ring.y - size * 0.3;
			}
			if (x < -size || y < -size || x > w + size || y > h + size) continue;
			seen.add(node.id);
			const el = this.clouds.get(node.id) ?? this.cloud(node.id);
			el.toggleClass("has-text", !!note.text?.trim());
			if (note.link) this.nameLink(el, node, !ink);
			el.setCssStyles({ width: `${size}px`, height: `${size}px`, transform: `translate(${Math.round(x - size / 2)}px, ${Math.round(y - size / 2)}px)` });
		}
		for (const [id, el] of this.clouds)
			if (!seen.has(id)) {
				el.remove();
				this.clouds.delete(id);
			}
	}

	/** Where each note's strokes are on screen now (they may have been moved, split or rubbed out since). */
	private inkBoxes(notes: Entry[]): Map<string, Box> {
		const out = new Map<string, Box>();
		const want = new Map<string, string>();
		for (const { node, note } of notes) for (const id of note.ink ?? []) want.set(id, node.id);
		if (!want.size) return out;
		const sig = [...want].join();
		for (const d of this.host.drawings()) {
			let hit = this.hits.get(d.strokes);
			if (hit?.sig !== sig) {
				const of = new Map<string, Stroke[]>();
				for (const s of d.strokes) {
					const note = want.get(s.id) ?? s.typed?.was.map((w) => want.get(w.id)).find((v) => v);
					if (note) (of.get(note) ?? of.set(note, []).get(note)!).push(s);
				}
				hit = { sig, of: [...of] };
				this.hits.set(d.strokes, hit);
			}
			for (const [note, strokes] of hit.of) {
				const b = this.host.strokeBox(d.id, strokes);
				const was = out.get(note);
				if (!b) continue;
				if (!was) out.set(note, b);
				else {
					const x = Math.min(was.x, b.x);
					const y = Math.min(was.y, b.y);
					out.set(note, { x, y, w: Math.max(was.x + was.w, b.x + b.w) - x, h: Math.max(was.y + was.h, b.y + b.h) - y });
				}
			}
		}
		return out;
	}

	/** A link's cloud says where it leads: in its label, and beside it when no handwriting does. */
	private nameLink(el: HTMLElement, node: CanvasNodeLike, shown: boolean): void {
		const sound = this.noteOf(node)?.sound;
		const name = sound ? clock(sound.len) : (this.target(node)?.name ?? "");
		const sig = `${shown ? "+" : ""}${name}`;
		if (el.dataset.name === sig) return;
		el.dataset.name = sig;
		el.setAttribute("aria-label", sound ? this.t("infinitePaper.sound.listen") : this.t("infinitePaper.noteLink.open", { name }));
		el.addClass("is-link");
		setIcon(el, sound ? "mic" : this.noteOf(node)?.place ? "map-pin" : "file-symlink");
		if (shown) el.createSpan({ cls: "opc-note-name", text: name });
	}

	private cloud(id: string): HTMLElement {
		const el = this.host.el.createEl("button", { cls: "opc-note-cloud", attr: { "aria-label": this.t("infinitePaper.note.open"), "data-note": id } });
		setIcon(el, "message-circle");
		type Press = { x: number; y: number; id: number; moved: boolean; held: boolean; timer: number };
		let press: Press | null = null;
		const end = () => {
			window.clearTimeout(press?.timer);
			press = null;
		};
		el.addEventListener("pointerdown", (e) => {
			e.stopPropagation();
			if (e.button !== 0) return;
			capturePointer(el, e.pointerId);
			const p: Press = { x: e.clientX, y: e.clientY, id: e.pointerId, moved: false, held: false, timer: 0 };
			press = p;
			p.timer = window.setTimeout(() => {
				if (press !== p || p.moved) return;
				p.held = true;
				this.menu(id, e.clientX, e.clientY);
			}, 550);
		});
		el.addEventListener("pointermove", (e) => {
			if (!press || press.id !== e.pointerId || press.held) return;
			if (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 12) return;
			press.moved = true;
			window.clearTimeout(press.timer);
			// A note on words stays by them; a sticky note goes where it is taken.
			const node = this.host.canvas.nodes.get(id);
			if (!this.noteOf(node)?.ink && !this.host.locked()) el.setCssStyles({ translate: `${e.clientX - press.x}px ${e.clientY - press.y}px` });
		});
		el.addEventListener("pointerup", (e) => {
			const p = press;
			end();
			el.setCssStyles({ translate: "" });
			const node = this.host.canvas.nodes.get(id);
			if (p?.moved && node && !this.noteOf(node)?.ink && !this.host.locked()) this.host.moveBy(node, e.clientX - p.x, e.clientY - p.y);
			// The click that follows a drag or the menu opens nothing.
			if (p && (p.moved || p.held)) this.quiet = performance.now() + 400;
		});
		el.addEventListener("pointercancel", () => {
			end();
			el.setCssStyles({ translate: "" });
		});
		el.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			e.stopPropagation();
			if (press?.held) return;
			end();
			this.quiet = performance.now() + 400;
			this.menu(id, e.clientX, e.clientY);
		});
		el.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			if (performance.now() > this.quiet) this.open(id);
		});
		this.clouds.set(id, el);
		return el;
	}
	private quiet = 0;
	/** The pen was in hand before the text: taken up again after it. */
	private penWas = false;

	private menu(id: string, x: number, y: number): void {
		const note = this.noteOf(this.host.canvas.nodes.get(id));
		if (!note) return;
		const menu = new Menu();
		if (note.sound) {
			menu.addItem((i) => i.setTitle(this.t("infinitePaper.sound.listen")).setIcon("play").onClick(() => this.open(id)));
			if (!this.host.locked())
				menu.addItem((i) => i.setTitle(this.t("infinitePaper.sound.delete")).setIcon("trash-2").setWarning(true).onClick(() => {
					const node = this.host.canvas.nodes.get(id);
					const file = node && this.soundFile(node);
					this.remove(id);
					if (file) void this.host.app.fileManager.trashFile(file);
				}));
			return void menu.showAtPosition({ x, y });
		}
		const to = note.link ? this.target(this.host.canvas.nodes.get(id)) : null;
		menu.addItem((i) => i.setTitle(to ? this.t("infinitePaper.noteLink.open", { name: to.name }) : this.t("infinitePaper.note.open")).setIcon(to ? "file-symlink" : "message-circle").onClick(() => this.open(id)));
		if (!this.host.locked()) this.settingsItems(menu, id, note);
		menu.showAtPosition({ x, y });
	}

	/** The ring, the name, delete: in the cloud's menu and the window's settings. */
	private settingsItems(menu: Menu, id: string, note: InkNote): void {
		if (note.ink) menu.addItem((i) => i.setTitle(this.t("infinitePaper.note.ring")).setIcon("circle-dashed").setChecked(note.ring !== false).onClick(() => this.change(id, { ring: note.ring === false ? undefined : false })));
		if (note.place) {
			menu.addItem((i) => i.setTitle(this.t("infinitePaper.place.keepZoom")).setIcon("zoom-in").setChecked(!!note.keepZoom).onClick(() => this.change(id, { keepZoom: note.keepZoom ? undefined : true })));
			menu.addItem((i) => i.setTitle(this.t("infinitePaper.place.rename")).setIcon("pencil").onClick(() => {
				const node = this.host.canvas.nodes.get(id);
				new NameModal(this.host.app, this.t("infinitePaper.place.rename"), this.t("infinitePaper.marks.name"), signName(node?.text ?? ""), this.t("infinitePaper.marks.ok"), (name) => {
					if (!node) return;
					mutate(this.host.ctx, this.host.canvas, () => node.setData({ ...node.getData(), text: renamed(node.text ?? "", name) } as never));
					this.host.changed();
				}).open();
			}));
		} else if (note.link) menu.addItem((i) => i.setTitle(this.t("infinitePaper.noteLink.change")).setIcon("pencil").onClick(() => this.choose((text) => {
			const node = this.host.canvas.nodes.get(id);
			if (!node) return;
			mutate(this.host.ctx, this.host.canvas, () => node.setData({ ...node.getData(), text } as never));
			this.host.changed();
		})));
		else menu.addItem((i) => i.setTitle(this.t("infinitePaper.note.rename")).setIcon("pencil").onClick(() => this.rename(id)));
		menu.addSeparator();
		menu.addItem((i) => i.setTitle(this.t(note.link ? "infinitePaper.noteLink.delete" : "infinitePaper.note.delete")).setIcon("trash-2").setWarning(true).onClick(() => this.remove(id)));
	}

	private change(id: string, patch: Partial<InkNote>): void {
		const node = this.host.canvas.nodes.get(id);
		const note = this.noteOf(node);
		if (!node || !note) return;
		const next = { ...note, ...patch };
		for (const k of Object.keys(next) as (keyof InkNote)[]) if (next[k] === undefined) delete next[k];
		mutate(this.host.ctx, this.host.canvas, () => this.host.ctx.data.node(node).set({ inkNote: next }));
		this.host.changed();
	}

	private title(id: string): string {
		const at = this.pageOf(id);
		return (at && pagesHost.api?.title(this.host.canvas, at.page)) || this.t("infinitePaper.note.open");
	}

	private rename(id: string): void {
		new NameModal(this.host.app, this.t("infinitePaper.note.rename"), this.t("infinitePaper.newPage.name"), this.title(id), this.t("infinitePaper.marks.ok"), (name) => {
			const clean = name.replace(/[[\]|\n]+/g, " ").trim();
			const at = this.pageOf(id);
			const node = this.host.canvas.nodes.get(id);
			if (!clean || !at || !node) return;
			// Both ends of the link carry the page's name.
			mutate(this.host.ctx, this.host.canvas, () => {
				for (const n of [node, at.root]) n.setData({ ...n.getData(), text: (n.text ?? "").replace(/\|[^\]]*\]\]/, () => `|${clean}]]`) } as never);
			});
			this.host.changed();
			this.drawHead();
		}).open();
	}

	/** Takes the note away with its paper (and the notes made on that paper). One undo step. */
	private remove(id: string): void {
		const { canvas, ctx } = this.host;
		const at = this.pageOf(id);
		const was = this.noteOf(canvas.nodes.get(id));
		if (this.openId === id) this.close(true);
		mutate(ctx, canvas, () => {
			const root = ctx.data.root(canvas);
			const all = root.get().pages ?? [];
			const gone = new Set(at ? [at.page] : []);
			for (let n = -1; n !== gone.size; ) {
				n = gone.size;
				for (const p of all) if (p.parent && gone.has(p.parent)) gone.add(p.id);
			}
			for (const n of [...canvas.nodes.values()]) if (n.id === id || gone.has(ctx.data.node(n).get().page ?? "")) canvas.removeNode(n);
			if (gone.size) root.set({ pages: all.filter((p) => !gone.has(p.id)) });
		});
		this.host.changed();
		new Notice(this.t(was?.sound ? "infinitePaper.sound.deleted" : was?.link ? "infinitePaper.noteLink.deleted" : "infinitePaper.note.deleted"));
	}

	// ---------- the window ----------

	isOpen(): boolean {
		return !!this.openId;
	}

	/** The paper kind of the note shown. */
	pattern(): PaperPattern | undefined {
		return this.noteOfPage(this.host.page())?.note.paper;
	}

	/** Opens a note: its paper in a window over a picture of the page it is on. */
	open(id: string): void {
		const node = this.host.canvas.nodes.get(id);
		const note = this.noteOf(node);
		if (node && note?.sound) return void playSound(this.host.app, this.t, this.host.el.win, this.soundFile(node), note);
		if (note?.link) {
			const to = this.target(node);
			const { place, keepZoom, twin } = this.noteOf(node)!;
			if (to && place) {
				if (to.link) this.host.goElsewhere(to.link, place, !!keepZoom, twin);
				else this.host.goPlace(place, !!keepZoom, twin);
			} else if (to) void this.host.app.workspace.openLinkText(to.link, this.host.canvas.view.file?.path ?? "", "tab");
			return;
		}
		const pages = pagesHost.api;
		const at = this.pageOf(id);
		if (!pages || !at) return;
		this.finishText();
		this.takePicture();
		this.host.startView(at.page, { x: at.root.x, y: at.root.y });
		this.part = "paper";
		pages.follow(this.host.canvas, id);
		this.host.pageShown();
	}

	/** Back to the page the note is on, at the same zoom and place. */
	close(gone = false): void {
		const id = this.openId;
		const at = id ? this.pageOf(id) : null;
		if (!gone) this.finishText();
		this.unframe();
		if (!at) return;
		pagesHost.api?.follow(this.host.canvas, at.root.id);
		this.host.pageShown();
		this.penBack();
	}

	/** The page shown changed (by any way): the window follows it. */
	sync(): void {
		const entry = this.noteOfPage(this.host.page());
		if (!entry) return this.unframe();
		if (this.openId !== entry.node.id) this.finishText();
		this.openId = entry.node.id;
		this.place();
		this.drawHead();
		this.drawPart();
	}

	private takePicture(): void {
		const { el, canvas } = this.host;
		const old = this.behind;
		const box = el.getBoundingClientRect();
		const outer = canvas.wrapperEl.getBoundingClientRect();
		const behind = createDiv({ cls: "opc-note-behind" });
		const view = behind.createDiv({ cls: "opc-note-picture" });
		view.setCssStyles({ left: `${box.left - outer.left}px`, top: `${box.top - outer.top}px`, width: `${box.width}px`, height: `${box.height}px` });
		for (const child of Array.from(el.children)) {
			if (child.instanceOf(HTMLCanvasElement)) {
				if (!child.width || !child.height) continue;
				const copy = view.createEl("canvas");
				copy.width = child.width;
				copy.height = child.height;
				copy.getContext("2d")?.drawImage(child, 0, 0);
			} else if (child.hasClass("opc-paper-cards")) view.appendChild(child.cloneNode(true));
		}
		behind.addEventListener("pointerdown", (e) => e.stopPropagation());
		// A tap outside the window closes it.
		behind.addEventListener("click", (e) => {
			e.stopPropagation();
			this.close();
		});
		canvas.wrapperEl.insertBefore(behind, el);
		old?.remove();
		this.behind = behind;
	}

	private place(): void {
		const { el, canvas } = this.host;
		// Opened straight on a note's page (the canvas was left there): nothing below to show.
		const full = this.full || !this.behind;
		const r = canvas.wrapperEl.getBoundingClientRect();
		const box = windowBox(r.width, r.height, full ? null : this.size, HEAD);
		el.addClass("is-note");
		canvas.wrapperEl.addClass("opc-note-open");
		el.setCssStyles({ left: `${box.x}px`, top: `${box.y + HEAD}px`, right: "auto", bottom: "auto", width: `${box.w}px`, height: `${box.h - HEAD}px` });
		this.head ??= canvas.wrapperEl.createDiv({ cls: "opc-note-head", attr: { role: "toolbar" } });
		this.head.setCssStyles({ left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${HEAD}px` });
		// Clear of the side bar, which stays over it.
		const side = canvas.canvasControlsEl?.getBoundingClientRect();
		const right = r.left + box.x + box.w;
		const under = side && side.width > 0 && side.left < right && side.top < r.top + box.y + HEAD;
		this.head.setCssStyles({ paddingRight: under ? `${right - side.left + 6}px` : "" });
		this.grip ??= this.makeGrip();
		this.grip.toggleClass("is-hidden", full);
		this.grip.setCssStyles({ left: `${box.x + box.w - 30}px`, top: `${box.y + box.h - 30}px` });
		this.textEl?.setCssStyles({ left: `${box.x}px`, top: `${box.y + HEAD}px`, width: `${box.w}px`, height: `${box.h - HEAD}px` });
	}

	/** The corner that makes the window bigger or smaller (it stays in the middle). */
	private makeGrip(): HTMLElement {
		const wrap = this.host.canvas.wrapperEl;
		const el = wrap.createEl("button", { cls: "opc-note-grip", attr: { "aria-label": this.t("infinitePaper.note.resize") } });
		setIcon(el, "move-diagonal-2");
		let id = -1;
		const go = (e: PointerEvent) => {
			const r = wrap.getBoundingClientRect();
			const part = (v: number, all: number) => Math.min(1, Math.max(0.4, (2 * Math.abs(v - all / 2)) / all));
			this.size = { w: part(e.clientX - r.left, r.width), h: part(e.clientY - r.top, r.height) };
			this.place();
		};
		el.addEventListener("pointerdown", (e) => {
			e.preventDefault();
			e.stopPropagation();
			id = e.pointerId;
			capturePointer(el, id);
		});
		el.addEventListener("pointermove", (e) => e.pointerId === id && go(e));
		const stop = (e: PointerEvent) => {
			if (e.pointerId !== id) return;
			id = -1;
			this.keep();
			this.host.changed();
		};
		el.addEventListener("pointerup", stop);
		el.addEventListener("pointercancel", stop);
		return el;
	}

	private keep(): void {
		try {
			window.localStorage.setItem(KEEP, JSON.stringify({ full: this.full, ...this.size }));
		} catch {
			// Not kept: the next window opens at its usual size.
		}
	}

	private unframe(): void {
		if (!this.openId && !this.head) return;
		this.finishText();
		this.openId = null;
		for (const el of [this.head, this.behind, this.grip, this.textEl]) el?.remove();
		this.head = this.behind = this.grip = this.textEl = null;
		this.host.el.removeClass("is-note");
		this.host.canvas.wrapperEl.removeClasses(["opc-note-writing", "opc-note-open"]);
		this.host.el.setCssStyles({ left: "", top: "", right: "", bottom: "", width: "", height: "" });
	}

	private drawHead(): void {
		const head = this.head;
		const id = this.openId;
		if (!head || !id) return;
		head.empty();
		const button = (icon: string, label: string, run: (b: HTMLElement) => void, on = false) => {
			const b = head.createEl("button", { cls: "clickable-icon opc-paper-button", attr: { "aria-label": label } });
			setIcon(b, icon);
			b.toggleClass("is-active", on);
			b.addEventListener("click", (e) => {
				e.stopPropagation();
				run(b);
			});
		};
		button("arrow-left", this.t("infinitePaper.note.close"), () => this.close());
		head.createDiv({ cls: "opc-note-title", text: this.title(id) });
		button("pen-tool", this.t("infinitePaper.note.paper"), () => this.show("paper"), this.part === "paper");
		button("type", this.t("infinitePaper.note.text"), () => this.show("text"), this.part === "text");
		const note = this.noteOf(this.host.canvas.nodes.get(id));
		if (note && !this.host.locked()) {
			if (this.part === "paper") button("grid-3x3", this.t("infinitePaper.note.kind"), (b) => this.kindMenu(id, b), !!note.paper);
			button("settings", this.t("infinitePaper.note.settings"), (b) => {
				const menu = new Menu();
				this.settingsItems(menu, id, note);
				const r = b.getBoundingClientRect();
				menu.showAtPosition({ x: r.left, y: r.bottom + 4 });
			});
		}
		if (this.behind)
			button(this.full ? "minimize-2" : "maximize-2", this.t(this.full ? "infinitePaper.note.window" : "infinitePaper.note.full"), () => {
				this.full = !this.full;
				this.keep();
				this.place();
				this.drawHead();
				this.host.changed();
			});
	}

	private kindMenu(id: string, at: HTMLElement): void {
		const menu = new Menu();
		const now = this.noteOf(this.host.canvas.nodes.get(id))?.paper;
		const kinds: [PaperPattern | undefined, string, I18nKey][] = [
			[undefined, "square", "infinitePaper.note.kind.plain"],
			["grid", "grid-3x3", "infinitePaper.note.kind.grid"],
			["lines", "align-justify", "infinitePaper.note.kind.lines"],
			["dots", "grip", "infinitePaper.note.kind.dots"],
		];
		for (const [kind, icon, key] of kinds)
			menu.addItem((i) =>
				i
					.setTitle(this.t(key))
					.setIcon(icon)
					.setChecked(now === kind)
					.onClick(() => {
						this.change(id, { paper: kind });
						this.drawHead();
					}),
			);
		const r = at.getBoundingClientRect();
		menu.showAtPosition({ x: r.left, y: r.bottom + 4 });
	}

	// ---------- the text ----------

	private show(part: "paper" | "text"): void {
		if (part === this.part) return;
		this.finishText();
		this.part = part;
		this.drawHead();
		this.drawPart();
	}

	private drawPart(): void {
		this.textEl?.remove();
		this.textEl = null;
		this.area = null;
		const id = this.openId;
		// The paper's bars do nothing for the text: out of its way.
		this.host.canvas.wrapperEl.toggleClass("opc-note-writing", this.part === "text" && !!id);
		this.place();
		if (this.part !== "text" || !id) return this.penBack();
		if (this.host.ink(false)) this.penWas = true;
		const box = (this.textEl = this.host.canvas.wrapperEl.createDiv({ cls: "opc-note-text" }));
		for (const type of ["pointerdown", "wheel", "keydown", "keyup", "paste", "copy", "cut"]) box.addEventListener(type, (e) => e.stopPropagation());
		this.place();
		const text = this.noteOf(this.host.canvas.nodes.get(id))?.text ?? "";
		if (this.host.locked() || text.trim()) this.read(box, text);
		else this.write(box, text);
	}

	/** The text as read, formatted; a tap on the pencil writes it. */
	private read(box: HTMLElement, text: string): void {
		box.empty();
		this.area = null;
		const tools = box.createDiv({ cls: "opc-note-tools" });
		if (!this.host.locked()) this.tool(tools, "pencil", "infinitePaper.note.write", () => this.write(box, this.noteOf(this.host.canvas.nodes.get(this.openId ?? ""))?.text ?? text));
		const shown = box.createDiv({ cls: "opc-note-shown markdown-rendered", attr: { dir: "auto" } });
		void MarkdownRenderer.render(this.host.app, text, shown, this.host.canvas.view?.file?.path ?? "", this.host.canvas.view as unknown as Component);
	}

	private penBack(): void {
		if (!this.penWas) return;
		this.penWas = false;
		this.host.ink(true);
	}

	private tool(row: HTMLElement, icon: string, key: I18nKey, run: () => void): void {
		const b = row.createEl("button", { cls: "clickable-icon opc-paper-button", attr: { "aria-label": this.t(key) } });
		setIcon(b, icon);
		// The text keeps its place and its keyboard.
		b.addEventListener("mousedown", (e) => e.preventDefault());
		b.addEventListener("click", run);
	}

	private write(box: HTMLElement, text: string): void {
		box.empty();
		const tools = box.createDiv({ cls: "opc-note-tools" });
		const area = (this.area = box.createEl("textarea", { cls: "opc-note-area", attr: { dir: "auto", placeholder: this.t("infinitePaper.note.placeholder"), "aria-label": this.t("infinitePaper.note.text") } }));
		area.value = text;
		const edit = (make: (v: string, a: number, b: number) => { text: string; from: number; to: number }) => {
			const r = make(area.value, area.selectionStart, area.selectionEnd);
			area.value = r.text;
			area.focus();
			area.setSelectionRange(r.from, r.to);
			this.later();
		};
		const round = (m: string) => () =>
			edit((v, a, b) => {
				const on = v.slice(a - m.length, a) === m && v.slice(b, b + m.length) === m;
				if (on) return { text: v.slice(0, a - m.length) + v.slice(a, b) + v.slice(b + m.length), from: a - m.length, to: b - m.length };
				return { text: v.slice(0, a) + m + v.slice(a, b) + m + v.slice(b), from: a + m.length, to: b + m.length };
			});
		const lines = (m: string) => () => edit((v, a, b) => wrapLines(v, a, b, m));
		this.tool(tools, "heading", "infinitePaper.note.heading", lines("## "));
		this.tool(tools, "bold", "infinitePaper.note.bold", round("**"));
		this.tool(tools, "italic", "infinitePaper.note.italic", round("*"));
		this.tool(tools, "highlighter", "infinitePaper.note.highlight", round("=="));
		this.tool(tools, "list", "infinitePaper.note.list", lines("- "));
		this.tool(tools, "list-checks", "infinitePaper.note.tasks", lines("- [ ] "));
		this.tool(tools, "quote", "infinitePaper.note.quote", lines("> "));
		this.tool(tools, "eye", "infinitePaper.note.read", () => {
			this.saveText();
			this.read(box, area.value);
		});
		area.addEventListener("input", () => this.later());
		area.addEventListener("blur", () => this.saveText());
		window.setTimeout(() => area.isConnected && area.focus(), 60);
	}

	private later(): void {
		window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => this.saveText(), SAVE_MS);
	}

	private saveText(): void {
		window.clearTimeout(this.timer);
		const id = this.openId;
		if (!this.area || !id) return;
		const text = this.area.value;
		if ((this.noteOf(this.host.canvas.nodes.get(id))?.text ?? "") !== text) this.change(id, { text: text || undefined });
	}

	private finishText(): void {
		this.saveText();
		this.area = null;
	}

	destroy(): void {
		this.resizer.disconnect();
		this.unframe();
		this.clouds.forEach((el) => el.remove());
		this.clouds.clear();
	}
}

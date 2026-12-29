/**
 * Flash cards (23 Dec spec, session 13): the map's cards studied in decks. One card at a time
 * on a deck (the next ones' outlines under it), or every card of the deck in columns that can be
 * zoomed. What was highlighted or underlined on a card is covered (else a few of its words); a
 * tap shows it, four answers decide when the card comes back. Decks by mother (small families
 * joined under the grandmother, one border color per mother), by branch, by level or all at
 * once; outline order or random; the previous and next deck; a small map of where the cards are.
 */
import { Component, Menu, setIcon, type App } from "obsidian";
import { numberIn, textIn } from "../../core/canvas-modes";
import type { ModuleContext } from "../../core/module";
import type { I18nKey } from "../../i18n";
import { logTrace } from "../../core/log";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { nodeText } from "../canvas-markdown/structure";
import { plainTitle } from "../../ui/title-text";
import { canvasDirection } from "../shared";
import { CardFaces } from "../presentation/card-face";
import { mapModel } from "../presentation/map-model";
import { orderedChildren } from "../presentation/walk";
import { cover } from "./cloze";
import { GROUPINGS, makeDecks, shuffled, type Deck, type DeckCard, type Grouping } from "./decks";
import { barButtonsHost } from "../bar-buttons/api";
import { GRADES, isDue, isKnown, schedule, today, type FlashState, type Grade } from "./schedule";

export interface FlashOptions {
	grouping: Grouping;
	order: "outline" | "random";
	layout: "stack" | "columns";
	keepColors: boolean;
	minDeck: number;
	perColumn: number;
	cover: "auto" | "marks" | "words";
	onlyDue: boolean;
	together: boolean;
	/** The small map (26 Dec): shown or not, the whole of it or close to the deck. */
	map: boolean;
	mapNear: boolean;
	/** After a deck's last card (26 Dec): ask, or start it again by itself, in order or shuffled. */
	atEnd: "ask" | "outline" | "random";
}

export const AT_END = ["ask", "outline", "random"] as const;

/** One border color per mother in a deck (they stay readable on the card's own color). */
export const MOTHER_COLORS = ["#e03131", "#1971c2", "#2f9e44", "#f08c00", "#9c36b5", "#0c8599", "#c2255c", "#5c940d"];

const ZOOM_MIN = 0.3;
const ZOOM_MAX = 4;
/** How many outlines of the next cards show under the current one. */
const GHOSTS = 3;

export class FlashView {
	readonly el: HTMLElement;
	private bar!: HTMLElement;
	private stage!: HTMLElement;
	private mapEl: HTMLElement | null = null;
	private faces: CardFaces;
	private owner = new Component();
	private decks: Deck[] = [];
	private deck = 0;
	private queue: DeckCard[] = [];
	private pos = 0;
	private revealed = false;
	/** This round's answers, per card. */
	private answers = new Map<string, Grade>();
	/** This round's cards that were "again" at least once. */
	private missed = new Set<string>();
	/** The deck's cards studied, in order: what a new round takes again. */
	private cards: DeckCard[] = [];
	private round = 1;
	private zoom = 1;
	private pinch: { d: number; z: number } | null = null;
	private touches = new Map<number, { x: number; y: number }>();
	private destroyed = false;

	constructor(
		private readonly app: App,
		private readonly ctx: ModuleContext<object>,
		readonly canvas: CanvasLike,
		private readonly options: () => FlashOptions,
		private readonly setOptions: (patch: Partial<FlashOptions>) => void,
		private readonly onClose: () => void,
		private readonly start: string | null,
	) {
		this.faces = new CardFaces(app, ctx, canvas);
		this.owner.load();
		this.el = canvas.wrapperEl.createDiv({ cls: "opc-fc", attr: { dir: "ltr", tabindex: "-1" } });
		this.el.addEventListener("keydown", this.onKey);
		this.el.addEventListener("pointerdown", (e) => e.stopPropagation());
		this.el.addEventListener("wheel", this.onWheel, { passive: false });
		this.rebuild(true);
		this.el.focus({ preventScroll: true });
	}

	private offBar: (() => void) | undefined;

	destroy(): void {
		this.offBar?.();
		if (this.destroyed) return;
		this.destroyed = true;
		this.owner.unload();
		this.el.remove();
	}

	/** The deck and the card shown, to go on from there when the canvas reopens. */
	place(): Record<string, unknown> {
		return { start: this.start ?? "", deck: this.deck, card: this.queue[this.pos]?.id ?? "" };
	}

	showPlace(p: Record<string, unknown>): void {
		const deck = numberIn(p.deck, 0, this.decks.length - 1);
		if (deck !== null && deck !== this.deck) {
			this.deck = Math.round(deck);
			this.restart();
		}
		const card = textIn(p.card);
		const at = card ? this.queue.findIndex((c) => c.id === card) : -1;
		if (at < 0) return;
		// In random order the cards already seen are not known any more: that card comes first.
		if (this.options().order === "random") this.queue.unshift(...this.queue.splice(at, 1));
		else this.pos = at;
		this.render();
	}

	close(): void {
		this.destroy();
		this.onClose();
	}

	// ---------- decks ----------

	private t(key: I18nKey, vars?: Record<string, string>): string {
		return this.ctx.t(key, vars);
	}

	/** The map's tree as the grid reads it (the edges, groups as cards, the outline's order). */
	private tree() {
		const { nodes, edges, order } = mapModel(this.ctx, this.canvas);
		const rtl = canvasDirection(this.canvas) === "rtl";
		const kids = (id: string) => orderedChildren(nodes, edges, id, rtl, order).map((n) => n.id);
		const roots = [...nodes.values()].filter((n) => !edges.some((e) => e.to === n.id)).sort((a, b) => a.y - b.y || a.x - b.x).map((n) => n.id);
		return { nodes, kids, tops: this.start && nodes.has(this.start) ? [this.start] : roots };
	}

	/** Decks made again (grouping or order changed); `first`: start on the deck of the start card. */
	private rebuild(first = false): void {
		const o = this.options();
		const tree = this.tree();
		let decks = makeDecks(tree, o.grouping, o.minDeck);
		if (o.together && decks.length > 1) {
			const seen = new Set<string>();
			const cards = decks.flatMap((d) => d.cards).filter((c) => !seen.has(c.id) && !!seen.add(c.id));
			decks = [{ name: "", cards, mothers: [...new Set(cards.map((c) => c.mother))] }];
		}
		this.decks = decks;
		if (first) this.deck = 0;
		this.deck = Math.min(this.deck, Math.max(0, decks.length - 1));
		logTrace("flash cards:", decks.length, "decks by", o.grouping, "from", this.start ?? "the map");
		this.restart();
	}

	/** The current deck from its first card again (random order shuffled again). */
	private restart(): void {
		const o = this.options();
		const d = this.decks[this.deck];
		const day = today();
		let cards = d ? [...d.cards] : [];
		if (o.onlyDue) cards = cards.filter((c) => isDue(this.state(c.id), day));
		this.cards = cards;
		this.round = 0;
		this.newRound(cards, o.order);
	}

	/** The same cards again, as many times as wanted: all of them, or only those missed this round. */
	private redo(order: FlashOptions["order"], missed = false): void {
		this.newRound(missed ? this.cards.filter((c) => this.missed.has(c.id)) : this.cards, order);
	}

	private newRound(cards: DeckCard[], order: FlashOptions["order"]): void {
		this.queue = order === "random" ? shuffled(cards) : [...cards];
		this.round++;
		this.pos = 0;
		this.revealed = false;
		this.answers.clear();
		this.missed.clear();
		this.render();
	}

	/** The card before or after in this deck, answered or not (past the last one: how it went). */
	private step(by: number): void {
		const to = Math.max(0, Math.min(this.queue.length, this.pos + by));
		if (to === this.pos) return;
		this.pos = to;
		this.revealed = false;
		this.render();
	}

	private goDeck(step: number): void {
		if (!this.decks.length) return;
		this.deck = (this.deck + step + this.decks.length) % this.decks.length;
		this.restart();
	}

	private node(id: string): CanvasNodeLike | undefined {
		return this.canvas.nodes.get(id);
	}

	private state(id: string): FlashState | undefined {
		const n = this.node(id);
		return n ? this.ctx.data.node(n).get().flash : undefined;
	}

	private title(id: string): string {
		const n = this.node(id);
		if (!n) return "";
		return plainTitle(nodeText(n.getData())).trim().slice(0, 80) || "…";
	}

	private deckName(d: Deck | undefined): string {
		if (!d) return "";
		if (d.level !== undefined) return this.t("flash.level", { n: String(d.level) });
		return d.name ? this.title(d.name) : this.t("flash.all");
	}

	private colorOf(d: Deck, mother: string): string {
		return MOTHER_COLORS[Math.max(0, d.mothers.indexOf(mother)) % MOTHER_COLORS.length]!;
	}

	// ---------- answers ----------

	/** Days until the card comes back with each answer ("" for again: this round). */
	private preview(id: string, g: Grade): string {
		const day = today();
		const next = schedule(this.state(id), g, day);
		return next.ivl === 0 ? this.t("flash.now") : this.t("flash.days", { n: String(next.ivl) });
	}

	/** An answer: kept on the card (not an undo step), the card leaves, "again" comes back at the end. */
	answer(id: string, g: Grade): void {
		const n = this.node(id);
		if (n && !this.canvas.readonly) {
			try {
				this.ctx.data.node(n).set({ flash: schedule(this.state(id), g, today()) }, { history: false });
			} catch {
				// A canvas written by a newer version is read only: the answer only counts this round.
			}
		}
		this.answers.set(id, g);
		if (g === "again") this.missed.add(id);
		logTrace("flash cards: answer", g, id);
		if (this.options().layout === "columns") {
			this.render();
			return;
		}
		const card = this.queue[this.pos];
		if (g === "again" && card) this.queue.push(card);
		const el = this.stage.querySelector<HTMLElement>(".opc-fc-card.is-current");
		const next = () => {
			if (this.destroyed) return;
			this.pos++;
			this.revealed = false;
			const { atEnd } = this.options();
			if (this.pos >= this.queue.length && atEnd !== "ask") this.redo(atEnd);
			else this.render();
		};
		if (!el) return next();
		el.addClass(g === "again" ? "is-leaving-back" : "is-leaving");
		window.setTimeout(next, 180);
	}

	// ---------- drawing ----------

	private button(parent: HTMLElement, cls: string, icon: string, label: string, run: (b: HTMLElement) => void, active = false): HTMLElement {
		const b = parent.createEl("button", { cls: `clickable-icon opc-fc-${cls}`, attr: { "aria-label": label } });
		setIcon(b, icon);
		b.toggleClass("is-active", active);
		b.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			run(b);
		});
		return b;
	}

	private menuAt(b: HTMLElement, fill: (m: Menu) => void): void {
		const m = new Menu();
		fill(m);
		const r = b.getBoundingClientRect();
		m.showAtPosition({ x: r.left, y: r.bottom });
	}

	render(): void {
		if (this.destroyed) return;
		this.owner.unload();
		this.owner = new Component();
		this.owner.load();
		this.el.empty();
		const o = this.options();
		this.el.toggleClass("is-plain", !o.keepColors);
		this.el.toggleClass("is-columns", o.layout === "columns");
		this.renderBar(o);
		this.stage = this.el.createDiv({ cls: "opc-fc-stage" });
		this.stage.addEventListener("pointerdown", this.onPointerDown);
		this.stage.addEventListener("pointermove", this.onPointerMove);
		this.stage.addEventListener("pointerup", this.onPointerUp);
		this.stage.addEventListener("pointercancel", this.onPointerUp);
		const d = this.decks[this.deck];
		if (!d || !this.queue.length) {
			this.stage.createDiv({ cls: "opc-fc-empty", text: this.t("flash.empty") });
		} else if (o.layout === "columns") this.renderColumns(d, o);
		else this.renderStack(d);
		this.mapEl = null;
		if (o.map) this.renderMap(d);
	}

	private renderBar(o: FlashOptions): void {
		const bar = (this.bar = this.el.createDiv({ cls: "opc-fc-bar" }));
		const d = this.decks[this.deck];
		const info = bar.createDiv({ cls: "opc-fc-info" });
		info.createSpan({ cls: "opc-fc-deck", text: this.deckName(d) });
		const shown = o.layout === "stack" ? Math.min(this.pos + 1, this.queue.length) : this.queue.length;
		info.createSpan({ cls: "opc-fc-count", text: this.t("flash.count", { i: String(shown), n: String(this.queue.length), k: String(this.decks.length ? this.deck + 1 : 0), d: String(this.decks.length) }) });
		if (this.round > 1) info.createSpan({ cls: "opc-fc-round", text: this.t("flash.round", { n: String(this.round) }) });
		const tools = bar.createDiv({ cls: "opc-fc-tools" });
		this.offBar?.();
		this.offBar = barButtonsHost.viewBar?.(tools, "flashcards", { edge: "right" });
		this.button(tools, "prev-deck", "chevron-left", this.t("flash.prevDeck"), () => this.goDeck(-1));
		this.button(tools, "next-deck", "chevron-right", this.t("flash.nextDeck"), () => this.goDeck(1));
		this.button(tools, "decks", "layers", this.t("flash.decks"), (b) =>
			this.menuAt(b, (m) => {
				m.addItem((i) => i.setTitle(this.t("flash.together")).setIcon("combine").setChecked(o.together).onClick(() => this.set({ together: !o.together })));
				m.addSeparator();
				this.decks.forEach((x, k) => m.addItem((i) => i.setTitle(`${this.deckName(x)} (${x.cards.length})`).setChecked(k === this.deck).onClick(() => {
					this.deck = k;
					this.restart();
				})));
			}),
		);
		this.button(tools, "grouping", "group", this.t("flash.grouping"), (b) =>
			this.menuAt(b, (m) => {
				for (const g of GROUPINGS) m.addItem((i) => i.setTitle(this.t(`flash.group.${g}`)).setChecked(o.grouping === g).onClick(() => this.set({ grouping: g })));
				m.addSeparator();
				m.addItem((i) => i.setTitle(this.t("flash.onlyDue")).setIcon("calendar-check").setChecked(o.onlyDue).onClick(() => this.set({ onlyDue: !o.onlyDue })));
			}),
		);
		this.button(tools, "order", o.order === "random" ? "shuffle" : "list-ordered", this.t("flash.order"), (b) =>
			this.menuAt(b, (m) => {
				m.addItem((i) => i.setTitle(this.t("flash.order.outline")).setIcon("list-ordered").setChecked(o.order === "outline").onClick(() => this.set({ order: "outline" })));
				m.addItem((i) => i.setTitle(this.t("flash.order.random")).setIcon("shuffle").setChecked(o.order === "random").onClick(() => this.set({ order: "random" })));
				m.addSeparator();
				for (const c of ["auto", "marks", "words"] as const) m.addItem((i) => i.setTitle(this.t(`flash.cover.${c}`)).setChecked(o.cover === c).onClick(() => this.set({ cover: c })));
			}),
		);
		this.button(tools, "layout", o.layout === "stack" ? "layout-grid" : "copy", this.t(o.layout === "stack" ? "flash.layout.columns" : "flash.layout.stack"), () => this.set({ layout: o.layout === "stack" ? "columns" : "stack" }));
		this.button(tools, "colors", "palette", this.t("flash.colors"), () => this.set({ keepColors: !o.keepColors }), o.keepColors);
		this.button(tools, "map", "network", this.t("flash.map"), () => this.set({ map: !o.map }), o.map);
		this.button(tools, "repeat", "rotate-ccw", this.t("flash.repeat"), (b) =>
			this.menuAt(b, (m) => {
				m.addItem((i) => i.setTitle(this.t("flash.redo.outline")).setIcon("list-ordered").onClick(() => this.redo("outline")));
				m.addItem((i) => i.setTitle(this.t("flash.redo.random")).setIcon("shuffle").onClick(() => this.redo("random")));
				if (this.missed.size) m.addItem((i) => i.setTitle(this.t("flash.redo.missed", { n: String(this.missed.size) })).setIcon("rotate-ccw").onClick(() => this.redo(this.options().order, true)));
				m.addSeparator();
				for (const e of AT_END) m.addItem((i) => i.setTitle(this.t(`flash.atEnd.${e}`)).setChecked(this.options().atEnd === e).onClick(() => this.setOptions({ atEnd: e })));
			}),
		);
		this.button(tools, "close", "x", this.t("flash.close"), () => this.close());
	}

	/** An option changed: decks made again where it matters, else only drawn again. */
	private set(patch: Partial<FlashOptions>): void {
		this.setOptions(patch);
		if ("grouping" in patch || "together" in patch || "minDeck" in patch) this.rebuild();
		else if ("order" in patch || "onlyDue" in patch) this.restart();
		else this.render();
	}

	/** A card's face, covered: its mother's color on the border, the board's own look inside. */
	private face(parent: HTMLElement, d: Deck, c: DeckCard, cls: string): HTMLElement | null {
		const n = this.node(c.id);
		if (!n) return null;
		const o = this.options();
		const card = parent.createDiv({ cls: `opc-columns-card opc-fc-card ${cls}`, attr: { dir: "auto", "data-id": c.id } });
		card.style.setProperty("--opc-fc-mother", this.colorOf(d, c.mother));
		const canvasFont = this.faces.canvasFontSize();
		const filled = this.faces.fill(card, n, { actual: false, font: canvasFont, canvasFont }, this.owner);
		if (o.keepColors) this.faces.tintBackground(card);
		const hide = () => {
			if (this.destroyed) return;
			const body = card.querySelector<HTMLElement>(".opc-columns-body") ?? card;
			const k = cover(body, c.id, o.cover);
			card.toggleClass("has-hidden", k > 0);
		};
		if (filled) void filled.then(hide);
		else hide();
		return card;
	}

	private renderStack(d: Deck): void {
		const wrap = this.stage.createDiv({ cls: "opc-fc-stack" });
		const c = this.queue[this.pos];
		if (this.queue.length) {
			// Back and forth in the deck, beside the card.
			const back = this.button(wrap, "prev-card", "arrow-left", this.t("flash.prevCard"), () => this.step(-1));
			const on = this.button(wrap, "next-card", "arrow-right", this.t("flash.nextCard"), () => this.step(1));
			(back as HTMLButtonElement).disabled = this.pos === 0;
			(on as HTMLButtonElement).disabled = !c;
		}
		if (!c) return this.renderDone(wrap);
		const left = this.queue.length - this.pos - 1;
		const pile = wrap.createDiv({ cls: "opc-fc-pile" });
		for (let k = Math.min(GHOSTS, left); k >= 1; k--) {
			const g = pile.createDiv({ cls: "opc-fc-ghost" });
			g.style.setProperty("--opc-fc-k", String(k));
		}
		const mother = wrap.createDiv({ cls: "opc-fc-mother", text: c.mother ? this.title(c.mother) : "" });
		mother.style.setProperty("--opc-fc-mother", this.colorOf(d, c.mother));
		pile.prepend(mother);
		const card = this.face(pile, d, c, "is-current");
		if (card) {
			card.toggleClass("is-revealed", this.revealed);
			card.addEventListener("click", (e) => {
				e.preventDefault();
				const piece = (e.target as HTMLElement).closest<HTMLElement>(".opc-fc-hide");
				if (piece && !this.revealed) piece.toggleClass("is-shown", !piece.hasClass("is-shown"));
				else this.reveal();
			});
		}
		const row = wrap.createDiv({ cls: "opc-fc-answers" });
		if (!this.revealed) {
			const b = row.createEl("button", { cls: "mod-cta opc-fc-show", text: this.t("flash.show") });
			b.addEventListener("click", () => this.reveal());
			return;
		}
		for (const g of GRADES) {
			const b = row.createEl("button", { cls: `opc-fc-grade is-${g}` });
			b.createSpan({ cls: "opc-fc-grade-name", text: this.t(`flash.grade.${g}`) });
			b.createSpan({ cls: "opc-fc-grade-when", text: this.preview(c.id, g) });
			b.addEventListener("click", () => this.answer(c.id, g));
		}
	}

	private reveal(): void {
		this.revealed = true;
		this.render();
	}

	/** The end of a deck: how it went; the same cards again (in order, shuffled, only the missed), or the next deck. */
	private renderDone(wrap: HTMLElement): void {
		const box = wrap.createDiv({ cls: "opc-fc-done" });
		const again = this.missed.size;
		box.createDiv({ text: this.t("flash.done", { known: String(this.answers.size - again), again: String(again) }) });
		const row = box.createDiv({ cls: "opc-fc-answers" });
		const button = (cls: string, icon: string, text: string, run: () => void) => {
			const b = row.createEl("button", { cls: `opc-fc-redo ${cls}` });
			setIcon(b.createSpan(), icon);
			b.createSpan({ text });
			b.addEventListener("click", run);
		};
		button("is-outline", "list-ordered", this.t("flash.redo.outline"), () => this.redo("outline"));
		button("is-random", "shuffle", this.t("flash.redo.random"), () => this.redo("random"));
		if (again) button("is-missed", "rotate-ccw", this.t("flash.redo.missed", { n: String(again) }), () => this.redo(this.options().order, true));
		if (this.decks.length > 1) row.createEl("button", { cls: "mod-cta", text: this.t("flash.nextDeckGo") }).addEventListener("click", () => this.goDeck(1));
	}

	/** Every card of the deck in columns (top to bottom, then left to right), each shown by a tap; zoomable. */
	private renderColumns(d: Deck, o: FlashOptions): void {
		const zoomBar = this.stage.createDiv({ cls: "opc-fc-zoom" });
		this.button(zoomBar, "zoom-out", "zoom-out", this.t("flash.zoomOut"), () => this.zoomBy(1 / 1.25));
		this.button(zoomBar, "zoom-in", "zoom-in", this.t("flash.zoomIn"), () => this.zoomBy(1.25));
		const inner = this.stage.createDiv({ cls: "opc-fc-cols" });
		inner.style.gridTemplateRows = `repeat(${Math.max(1, Math.min(o.perColumn, this.queue.length))}, auto)`;
		inner.style.transform = `scale(${this.zoom})`;
		const day = today();
		for (const c of this.queue) {
			const cell = inner.createDiv({ cls: "opc-fc-cell" });
			const card = this.face(cell, d, c, "");
			if (!card) continue;
			const g = this.answers.get(c.id);
			card.toggleClass("is-again", g === "again");
			card.toggleClass("is-known", g !== undefined ? g !== "again" : isKnown(this.state(c.id), day));
			card.addEventListener("click", (e) => {
				e.preventDefault();
				const piece = (e.target as HTMLElement).closest<HTMLElement>(".opc-fc-hide");
				if (piece) piece.toggleClass("is-shown", !piece.hasClass("is-shown"));
				else card.toggleClass("is-revealed", !card.hasClass("is-revealed"));
			});
			const marks = cell.createDiv({ cls: "opc-fc-checks" });
			this.button(marks, "known", "check", this.t("flash.known"), () => this.answer(c.id, "good"), g !== undefined && g !== "again");
			this.button(marks, "not-known", "x", this.t("flash.notKnown"), () => this.answer(c.id, "again"), g === "again");
		}
	}

	private zoomBy(f: number): void {
		this.zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, this.zoom * f));
		const inner = this.stage?.querySelector<HTMLElement>(".opc-fc-cols");
		if (inner) inner.style.transform = `scale(${this.zoom})`;
	}

	/**
	 * A small picture of the map, no texts: every card a box, joined as on the map; this deck's cards
	 * in their mother's color with the way to them from the top, the current one marked. The whole
	 * map (the deck's part framed), or close to the deck.
	 */
	private renderMap(d: Deck | undefined): void {
		const { nodes, edges } = mapModel(this.ctx, this.canvas);
		if (!nodes.size) return;
		const o = this.options();
		const inDeck = new Map((d?.cards ?? []).map((c) => [c.id, c]));
		const current = o.layout === "stack" ? this.queue[this.pos]?.id : undefined;
		const motherOf = new Map(edges.map((e) => [e.to, e.from]));
		const way = new Set<string>();
		for (const start of current ? [current] : inDeck.keys())
			for (let id: string | undefined = start; id && !way.has(id); id = motherOf.get(id)) way.add(id);
		const bounds = (ids: Iterable<string>) => {
			const list = [...ids].map((id) => nodes.get(id)).filter((n): n is NonNullable<typeof n> => !!n);
			// Reduced, not spread: a map may have more cards than a call takes arguments.
			const [x1, y1, x2, y2] = list.reduce((b, n) => [Math.min(b[0]!, n.x), Math.min(b[1]!, n.y), Math.max(b[2]!, n.x + n.width), Math.max(b[3]!, n.y + n.height)], [Infinity, Infinity, -Infinity, -Infinity]) as [number, number, number, number];
			return { x: x1, y: y1, w: Math.max(1, x2 - x1), h: Math.max(1, y2 - y1) };
		};
		const part = inDeck.size ? bounds([...inDeck.keys(), ...(d?.mothers ?? [])]) : null;
		const near = o.mapNear && !!part;
		const box = near ? part : bounds(nodes.keys());
		const pad = Math.max(box.w, box.h) * (near ? 0.12 : 0.03);
		const panel = (this.mapEl = this.el.createDiv({ cls: "opc-fc-minimap" }));
		const NS = "http://www.w3.org/2000/svg";
		const make = (tag: string, attrs: Record<string, string | number>, cls: string) => {
			const e = this.el.ownerDocument.createElementNS(NS, tag);
			for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
			e.setAttribute("class", cls);
			return e;
		};
		const svg = make("svg", { viewBox: `${box.x - pad} ${box.y - pad} ${box.w + pad * 2} ${box.h + pad * 2}`, role: "img", "aria-label": this.t("flash.map") }, "opc-fc-map-svg");
		const mid = (n: { x: number; y: number; width: number; height: number }) => [n.x + n.width / 2, n.y + n.height / 2] as const;
		let lines = "";
		let wayLines = "";
		for (const e of edges) {
			const [a, b] = [nodes.get(e.from), nodes.get(e.to)];
			if (!a || !b) continue;
			const path = `M${mid(a).join(" ")}L${mid(b).join(" ")}`;
			if (way.has(e.from) && way.has(e.to)) wayLines += path;
			else lines += path;
		}
		svg.append(make("path", { d: lines }, "opc-fc-map-line"), make("path", { d: wayLines }, "opc-fc-map-line is-way"));
		const top: Element[] = [];
		for (const n of nodes.values()) {
			const c = inDeck.get(n.id);
			const r = make("rect", { x: n.x, y: n.y, width: n.width, height: n.height, "data-id": n.id }, `opc-fc-map-card${c ? " is-in" : ""}${way.has(n.id) ? " is-way" : ""}${n.id === current ? " is-current" : ""}`) as SVGRectElement;
			if (c && d) r.style.setProperty("--opc-fc-mother", this.colorOf(d, c.mother));
			if (c || n.id === current) top.push(r);
			else svg.appendChild(r);
		}
		svg.append(...top);
		if (!near && part) svg.appendChild(make("rect", { x: part.x - pad / 2, y: part.y - pad / 2, width: part.w + pad, height: part.h + pad }, "opc-fc-map-part"));
		// The current card small on a big map: a ring of a set size on screen shows it anyway.
		const cur = current ? nodes.get(current) : undefined;
		if (cur) svg.appendChild(make("path", { d: `M${mid(cur).join(" ")}h0` }, "opc-fc-map-here"));
		panel.appendChild(svg);
		const row = panel.createDiv({ cls: "opc-fc-map-row" });
		this.button(row, "map-near", near ? "maximize-2" : "scan-search", this.t(near ? "flash.mapWhole" : "flash.mapNear"), () => this.set({ mapNear: !o.mapNear }));
		const go = row.createEl("button", { cls: "opc-fc-map-go", text: this.t("flash.showOnMap") });
		go.addEventListener("click", () => this.showOnMap(current ?? d?.cards[0]?.id));
		this.button(row, "map-hide", "x", this.t("flash.mapHide"), () => this.set({ map: false }));
	}

	/** Closes the cards and shows this one on the board. */
	private showOnMap(id: string | undefined): void {
		const n = id ? this.node(id) : undefined;
		this.close();
		if (!n) return;
		this.canvas.selectOnly(n);
		this.canvas.zoomToSelection();
	}

	// ---------- keys and fingers ----------

	private readonly onKey = (e: KeyboardEvent): void => {
		if (e.key === "Escape") {
			e.preventDefault();
			this.close();
			return;
		}
		if (this.options().layout !== "stack") return;
		if (!this.queue[this.pos]) {
			// The end of the deck: again, or on with the arrows.
			if (e.key === "Enter" && this.cards.length && e.target === this.el) this.redo("outline");
			else if (e.key === "PageDown") this.goDeck(1);
			else if (e.key === "PageUp") this.goDeck(-1);
			else if (e.key === "ArrowLeft") this.step(-1);
			return;
		}
		if ((e.key === " " || e.key === "Enter") && !this.revealed) {
			e.preventDefault();
			this.reveal();
		} else if (this.revealed && /^[1-4]$/.test(e.key)) {
			e.preventDefault();
			this.answer(this.queue[this.pos]!.id, GRADES[Number(e.key) - 1]!);
		} else if (e.key === "ArrowRight") this.step(1);
		else if (e.key === "ArrowLeft") this.step(-1);
		else if (e.key === "PageDown") this.goDeck(1);
		else if (e.key === "PageUp") this.goDeck(-1);
	};

	private readonly onWheel = (e: WheelEvent): void => {
		if (this.options().layout !== "columns" || !(e.ctrlKey || e.metaKey)) return;
		e.preventDefault();
		this.zoomBy(Math.exp(-e.deltaY / 300));
	};

	private readonly onPointerDown = (e: PointerEvent): void => {
		if (e.pointerType !== "touch") return;
		this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (this.touches.size === 2) {
			const [a, b] = [...this.touches.values()];
			this.pinch = { d: Math.hypot(a!.x - b!.x, a!.y - b!.y), z: this.zoom };
		}
	};

	private readonly onPointerMove = (e: PointerEvent): void => {
		if (!this.touches.has(e.pointerId)) return;
		this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (!this.pinch || this.touches.size < 2 || this.options().layout !== "columns") return;
		const [a, b] = [...this.touches.values()];
		const d = Math.hypot(a!.x - b!.x, a!.y - b!.y);
		this.zoom = this.pinch.z;
		this.zoomBy(d / Math.max(1, this.pinch.d));
	};

	private readonly onPointerUp = (e: PointerEvent): void => {
		this.touches.delete(e.pointerId);
		if (this.touches.size < 2) this.pinch = null;
	};
}

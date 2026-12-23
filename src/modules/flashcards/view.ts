/**
 * Flash cards (23 Dec spec, session 13): the map's cards studied in decks. One card at a time
 * on a deck (the next ones' outlines under it), or every card of the deck in columns that can be
 * zoomed. What was highlighted or underlined on a card is covered (else a few of its words); a
 * tap shows it, four answers decide when the card comes back. Decks by mother (small families
 * joined under the grandmother, one border color per mother), by branch, by level or all at
 * once; outline order or random; the previous and next deck; a small map of where the cards are.
 */
import { Component, Menu, setIcon, type App } from "obsidian";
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
}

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
	private mapOn = false;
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

	destroy(): void {
		if (this.destroyed) return;
		this.destroyed = true;
		this.owner.unload();
		this.el.remove();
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
		this.queue = o.order === "random" ? shuffled(cards) : cards;
		this.pos = 0;
		this.revealed = false;
		this.answers.clear();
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
			this.render();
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
		if (this.mapOn) this.renderMap(d);
	}

	private renderBar(o: FlashOptions): void {
		const bar = (this.bar = this.el.createDiv({ cls: "opc-fc-bar" }));
		const d = this.decks[this.deck];
		const info = bar.createDiv({ cls: "opc-fc-info" });
		info.createSpan({ cls: "opc-fc-deck", text: this.deckName(d) });
		const shown = o.layout === "stack" ? Math.min(this.pos + 1, this.queue.length) : this.queue.length;
		info.createSpan({ cls: "opc-fc-count", text: this.t("flash.count", { i: String(shown), n: String(this.queue.length), k: String(this.decks.length ? this.deck + 1 : 0), d: String(this.decks.length) }) });
		const tools = bar.createDiv({ cls: "opc-fc-tools" });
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
		this.button(tools, "map", "network", this.t("flash.map"), () => {
			this.mapOn = !this.mapOn;
			this.render();
		}, this.mapOn);
		this.button(tools, "repeat", "rotate-ccw", this.t("flash.repeat"), () => this.restart());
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

	/** The end of a deck: how it went, and on to the next one or again. */
	private renderDone(wrap: HTMLElement): void {
		const box = wrap.createDiv({ cls: "opc-fc-done" });
		const again = [...this.answers.values()].filter((g) => g === "again").length;
		box.createDiv({ text: this.t("flash.done", { known: String(this.answers.size - again), again: String(again) }) });
		const row = box.createDiv({ cls: "opc-fc-answers" });
		row.createEl("button", { text: this.t("flash.repeat") }).addEventListener("click", () => this.restart());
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

	/** A small picture of the map: every card a box, this deck's cards in their mother's color, the current one outlined. */
	private renderMap(d: Deck | undefined): void {
		const { nodes } = mapModel(this.ctx, this.canvas);
		const list = [...nodes.values()];
		if (!list.length) return;
		const minX = Math.min(...list.map((n) => n.x));
		const minY = Math.min(...list.map((n) => n.y));
		const w = Math.max(1, Math.max(...list.map((n) => n.x + n.width)) - minX);
		const h = Math.max(1, Math.max(...list.map((n) => n.y + n.height)) - minY);
		const W = 220;
		const H = Math.max(60, Math.min(220, (W * h) / w));
		const k = Math.min(W / w, H / h);
		const panel = (this.mapEl = this.el.createDiv({ cls: "opc-fc-map" }));
		const NS = "http://www.w3.org/2000/svg";
		const svg = this.el.ownerDocument.createElementNS(NS, "svg");
		svg.setAttribute("width", String(W));
		svg.setAttribute("height", String(H));
		const inDeck = new Map((d?.cards ?? []).map((c) => [c.id, c]));
		const current = this.options().layout === "stack" ? this.queue[this.pos]?.id : undefined;
		for (const n of list) {
			const r = this.el.ownerDocument.createElementNS(NS, "rect");
			r.setAttribute("x", String((n.x - minX) * k));
			r.setAttribute("y", String((n.y - minY) * k));
			r.setAttribute("width", String(Math.max(2, n.width * k)));
			r.setAttribute("height", String(Math.max(2, n.height * k)));
			r.setAttribute("rx", "1.5");
			const c = inDeck.get(n.id);
			r.setAttribute("class", `opc-fc-map-card${c ? " is-in" : ""}${n.id === current ? " is-current" : ""}`);
			if (c && d) r.style.fill = this.colorOf(d, c.mother);
			r.dataset.id = n.id;
			svg.appendChild(r);
		}
		panel.appendChild(svg);
		const go = panel.createEl("button", { cls: "opc-fc-map-go", text: this.t("flash.showOnMap") });
		go.addEventListener("click", () => this.showOnMap(current ?? d?.cards[0]?.id));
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
		if (this.options().layout !== "stack" || !this.queue[this.pos]) return;
		if ((e.key === " " || e.key === "Enter") && !this.revealed) {
			e.preventDefault();
			this.reveal();
		} else if (this.revealed && /^[1-4]$/.test(e.key)) {
			e.preventDefault();
			this.answer(this.queue[this.pos]!.id, GRADES[Number(e.key) - 1]!);
		} else if (e.key === "ArrowRight" || e.key === "PageDown") this.goDeck(1);
		else if (e.key === "ArrowLeft" || e.key === "PageUp") this.goDeck(-1);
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

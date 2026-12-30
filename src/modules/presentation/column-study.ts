/**
 * Flash cards inside the column view (30 Dec 18:47): the branches are gone through in place, card after
 * card, mother before children. What is marked on the cards in sight is covered; the card in hand is
 * shown by a tap or the button, then answered. Starts from the card in hand, a branch, or the whole map.
 */
import { Menu, setIcon } from "obsidian";
import type { ModuleContext } from "../../core/module";
import type { I18nKey } from "../../i18n";
import type { CanvasLike } from "../../internals/types";
import { GRADES, type Grade } from "../flashcards/schedule";
import { shuffled } from "../flashcards/decks";
import { studyHost } from "./study-host";

export interface StudyHost {
	/** The cards from `start` down (null: the whole map), mothers before their children. */
	order(start: string | null): string[];
	/** The cards one can start from: the roots and their branches. */
	starts(): string[];
	name(id: string): string;
	go(id: string): void;
	/** Draws the levels again (the cover changed). */
	redraw(): void;
	end(): void;
}

export class ColumnStudy {
	private readonly el: HTMLElement;
	private cards: string[] = [];
	private queue: string[] = [];
	private pos = 0;
	private readonly open = new Set<string>();
	private readonly answers = new Map<string, Grade>();
	private start: string | null = null;
	/** The card the view was on when last drawn. */
	private seen = "";

	constructor(
		parent: HTMLElement,
		private readonly ctx: ModuleContext<object>,
		private readonly canvas: CanvasLike,
		private readonly host: StudyHost,
	) {
		this.el = parent.createDiv({ cls: "opc-columns-study", attr: { role: "toolbar" } });
		for (const name of ["pointerdown", "wheel"] as const) this.el.addEventListener(name, (e) => e.stopPropagation());
	}

	/** The room it takes at the top of the view (px). */
	height(): number {
		return this.el.offsetTop + this.el.offsetHeight;
	}

	destroy(): void {
		this.el.remove();
	}

	/** A round from `start`, from its first card. */
	from(start: string | null): void {
		this.start = start;
		this.cards = this.host.order(start);
		this.round(this.cards);
	}

	private round(cards: readonly string[]): void {
		this.queue = [...cards];
		this.answers.clear();
		this.open.clear();
		this.to(0);
	}

	private to(pos: number): void {
		this.pos = Math.max(0, Math.min(this.queue.length, pos));
		const id = this.queue[this.pos];
		if (id) this.host.go(id);
		else this.host.redraw();
	}

	/** The view is on another card (a tap, the keys): the round goes on from there. */
	at(current: string): void {
		if (this.seen !== current && this.queue[this.pos] !== current) {
			const near = this.queue.indexOf(current);
			if (near >= 0) this.pos = near;
		}
		this.seen = current;
		this.render(current);
	}

	isOpen(id: string): boolean {
		return this.open.has(id);
	}

	/** Shows the whole card. */
	reveal(id: string): void {
		if (this.open.has(id)) return;
		this.open.add(id);
		this.host.redraw();
	}

	private answer(id: string, grade: Grade): void {
		studyHost.api?.answer(this.canvas, id, grade);
		this.answers.set(id, grade);
		this.to(this.pos + 1);
	}

	/** Space or Enter: show, then on; 1 to 4: the answers. */
	key(evt: KeyboardEvent, current: string): boolean {
		if (evt.ctrlKey || evt.metaKey || evt.altKey) return false;
		if (this.pos >= this.queue.length) return false;
		if (evt.key === " " || evt.key === "Enter") {
			if (this.open.has(current)) this.to(this.pos + 1);
			else this.reveal(current);
			return true;
		}
		const grade = this.open.has(current) ? GRADES[Number(evt.key) - 1] : undefined;
		if (!grade) return false;
		this.answer(current, grade);
		return true;
	}

	private t(key: I18nKey, vars?: Record<string, string>): string {
		return this.ctx.t(key, vars);
	}

	private icon(parent: HTMLElement, name: string, icon: string, label: string, run: (b: HTMLElement) => void, off = false): void {
		const b = parent.createEl("button", { cls: "clickable-icon opc-columns-tool", attr: { "aria-label": label, "data-study": name } });
		setIcon(b, icon);
		b.disabled = off;
		b.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			run(b);
		});
	}

	private word(parent: HTMLElement, name: string, text: string, run: () => void, sub = "", cta = false): void {
		const b = parent.createEl("button", { cls: `opc-columns-study-word is-${name}`, attr: { "data-study": name } });
		b.toggleClass("mod-cta", cta);
		b.createSpan({ text });
		if (sub) b.createSpan({ cls: "opc-columns-study-when", text: sub });
		b.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			run();
		});
	}

	private menu(at: HTMLElement, current: string): void {
		const m = new Menu();
		const add = (title: string, icon: string, start: string | null) => m.addItem((i) => i.setTitle(title).setIcon(icon).setChecked(this.start === start).onClick(() => this.from(start)));
		add(this.t("presentation.columns.study.here", { name: this.host.name(current) }), "crosshair", current);
		add(this.t("presentation.columns.study.map"), "network", null);
		m.addSeparator();
		for (const id of this.host.starts()) if (id !== current) add(this.host.name(id) || "…", "git-branch", id);
		const r = at.getBoundingClientRect();
		m.showAtPosition({ x: r.left, y: r.bottom });
	}

	private render(current: string): void {
		this.el.empty();
		const top = this.el.createDiv({ cls: "opc-columns-study-line" });
		const n = this.queue.length;
		const done = this.pos >= n;
		this.icon(top, "from", "map-pin", this.t("presentation.columns.study.from"), (b) => this.menu(b, current));
		this.icon(top, "back", "arrow-left", this.t("flash.prevCard"), () => this.to(this.pos - 1), this.pos === 0);
		top.createSpan({ cls: "opc-columns-study-count", text: `${Math.min(this.pos + 1, n)} / ${n}` });
		this.icon(top, "on", "arrow-right", this.t("flash.nextCard"), () => this.to(this.pos + 1), done);
		this.icon(top, "end", "x", this.t("presentation.columns.study.end"), () => this.host.end());
		const row = this.el.createDiv({ cls: "opc-columns-study-line" });
		if (done) {
			const missed = this.cards.filter((id) => this.answers.get(id) === "again");
			row.createSpan({ text: this.t("flash.done", { known: String(this.answers.size - missed.length), again: String(missed.length) }) });
			this.word(row, "redo", this.t("flash.redo.outline"), () => this.round(this.cards));
			this.word(row, "shuffle", this.t("flash.redo.random"), () => this.round(shuffled(this.cards)));
			if (missed.length) this.word(row, "missed", this.t("flash.redo.missed", { n: String(missed.length) }), () => this.round(missed), "", true);
			return;
		}
		// Gone to a card outside this round (from the menu above it can start here).
		if (this.queue[this.pos] !== current) this.word(row, "return", this.t("presentation.columns.study.back"), () => this.to(this.pos));
		else if (!this.open.has(current)) this.word(row, "show", this.t("flash.show"), () => this.reveal(current), "", true);
		else for (const g of GRADES) this.word(row, g, this.t(`flash.grade.${g}`), () => this.answer(current, g), studyHost.api?.when(this.canvas, current, g));
	}
}

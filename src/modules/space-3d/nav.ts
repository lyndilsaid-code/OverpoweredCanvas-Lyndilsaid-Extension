/**
 * Finding your way in the 3D view, the same in every mode (27 Dec): a pad of large buttons that can be
 * turned off (back the way you came, on again, mother, first child, turn, nearer, farther), the way
 * walked so far, and two arrows under the card looked at (its mother, its first child).
 */
import { setIcon } from "obsidian";
import type { I18nKey } from "../../i18n";

/** Places been to, like the pages of a browser: going somewhere new drops what was ahead. */
export class Trail<T> {
	private list: T[] = [];
	private at = -1;

	/** `same`: a place just like the last one is that one, seen anew. */
	add(place: T, same: (a: T, b: T) => boolean): void {
		if (this.at >= 0 && same(this.list[this.at]!, place)) this.list[this.at] = place;
		else {
			this.list.splice(this.at + 1, Infinity, place);
			if (this.list.length > 200) this.list.shift();
			this.at = this.list.length - 1;
		}
	}

	/** The place `by` steps along, which becomes the present one. */
	go(by: 1 | -1): T | null {
		if (!this.can(by)) return null;
		return this.list[(this.at += by)]!;
	}

	can(by: 1 | -1): boolean {
		return this.at + by >= 0 && this.at + by < this.list.length;
	}
}

export type NavAct = "back" | "on" | "mother" | "child" | "left" | "right" | "nearer" | "farther" | "higher" | "lower";
const ACTS: readonly (readonly [NavAct, string, I18nKey])[] = [
	["back", "undo-2", "space.nav.back"],
	["mother", "corner-left-up", "space.nav.mother"],
	["nearer", "chevron-up", "space.nav.nearer"],
	["higher", "arrow-up-to-line", "space.nav.higher"],
	["on", "redo-2", "space.nav.on"],
	["left", "rotate-ccw", "space.turnLeft"],
	["child", "corner-right-down", "space.nav.child"],
	["farther", "chevron-down", "space.nav.farther"],
	["lower", "arrow-down-to-line", "space.nav.lower"],
	["right", "rotate-cw", "space.turnRight"],
];

const press = (parent: HTMLElement, cls: string, icon: string, label: string, run: () => void): HTMLButtonElement => {
	const b = parent.createEl("button", { cls: `clickable-icon ${cls}`, attr: { "aria-label": label, title: label } });
	setIcon(b, icon);
	b.addEventListener("pointerdown", (e) => e.stopPropagation());
	b.addEventListener("click", (e) => {
		e.stopPropagation();
		run();
	});
	return b;
};

export class NavPad {
	private el: HTMLElement;
	private buttons = new Map<NavAct, HTMLButtonElement>();

	constructor(
		parent: HTMLElement,
		t: (key: I18nKey) => string,
		run: (act: NavAct) => void,
		private readonly can: (act: NavAct) => boolean,
	) {
		this.el = parent.createDiv({ cls: "opc-3d-nav", attr: { role: "toolbar", "aria-label": t("space.nav") } });
		this.el.addEventListener("pointerdown", (e) => e.stopPropagation());
		for (const [act, icon, label] of ACTS) this.buttons.set(act, press(this.el, `opc-3d-nav-${act}`, icon, t(label), () => run(act)));
		this.sync();
	}

	sync(): void {
		for (const [act, b] of this.buttons) b.disabled = !this.can(act);
	}

	destroy(): void {
		this.el.remove();
	}
}

/** The arrows that hang under a card: to its mother and to its first child. */
export class CardArrows {
	private el: HTMLElement;
	private up: HTMLButtonElement;
	private down: HTMLButtonElement;

	constructor(
		parent: HTMLElement,
		private readonly t: (key: I18nKey, vars?: Record<string, string>) => string,
		mother: () => void,
		child: () => void,
	) {
		this.el = parent.createDiv({ cls: "opc-3d-arrows" });
		this.up = press(this.el, "opc-3d-arrow-mother", "corner-left-up", "", mother);
		this.down = press(this.el, "opc-3d-arrow-child", "corner-right-down", "", child);
		this.hide();
	}

	/** `box`: where the card shows in the view; the names of the cards the arrows lead to (null: none). */
	show(box: { l: number; r: number; b: number }, view: { w: number; h: number }, mother: string | null, child: string | null): void {
		for (const [b, name, key] of [[this.up, mother, "space.nav.toMother"], [this.down, child, "space.nav.toChild"]] as const) {
			b.style.display = name === null ? "none" : "";
			if (name === null || b.dataset.name === name) continue;
			b.dataset.name = name;
			const label = this.t(key, { name });
			b.setAttribute("aria-label", label);
			b.title = label;
		}
		const wide = Math.max(box.r - box.l, 96);
		const x = Math.max(4, Math.min(view.w - wide - 4, (box.l + box.r) / 2 - wide / 2));
		const y = Math.max(4, Math.min(view.h - 48, box.b + 4));
		this.el.style.width = `${wide.toFixed(0)}px`;
		this.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
		this.el.style.display = mother === null && child === null ? "none" : "";
	}

	hide(): void {
		this.el.style.display = "none";
	}
}

/** Over each column in several rows: a button for every row, to stand before it at once. */
export class RowMarks {
	private bars = new Map<string, { el: HTMLElement; key: string }>();

	constructor(
		private readonly parent: HTMLElement,
		private readonly t: (key: I18nKey, vars?: Record<string, string>) => string,
		private readonly go: (mother: string, row: number) => void,
	) {}

	/** `x`, `y`: the middle of the bar's lower edge in the view; `colors`: of each row's first card. */
	show(all: { mother: string; at: number; colors: string[]; x: number; y: number }[], wide: number): void {
		for (const [id, b] of this.bars) {
			if (all.some((m) => m.mother === id)) continue;
			b.el.remove();
			this.bars.delete(id);
		}
		for (const m of all) {
			const key = `${m.at}|${m.colors.join()}`;
			let bar = this.bars.get(m.mother);
			if (bar?.key !== key) {
				bar?.el.remove();
				const el = this.parent.createDiv({ cls: "opc-3d-rows", attr: { role: "toolbar", "data-id": m.mother } });
				m.colors.forEach((color, i) => {
					const label = this.t("space.columns.row", { n: String(i + 1), of: String(m.colors.length) });
					const b = press(el, "opc-3d-row", i === m.at ? "eye" : "layers", label, () => this.go(m.mother, i));
					b.empty();
					b.setText(String(i + 1));
					b.toggleClass("is-active", i === m.at);
					b.setAttribute("aria-pressed", String(i === m.at));
					b.style.setProperty("--opc-row-color", color);
				});
				this.bars.set(m.mother, (bar = { el, key }));
			}
			const half = 22 * m.colors.length + 4;
			bar.el.style.transform = `translate(${Math.max(half, Math.min(wide - half, m.x)).toFixed(1)}px,${m.y.toFixed(1)}px) translate(-50%,-100%)`;
		}
	}
}

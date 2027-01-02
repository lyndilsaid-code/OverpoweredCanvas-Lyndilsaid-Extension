import { setIcon } from "obsidian";

export interface LassoItem {
	id: string;
	icon: string;
	/** The word under the icon, and what it does in full. */
	name: string;
	label: string;
	cls?: string;
	/** Shown only once "More" is pressed. */
	more?: boolean;
	run(button: HTMLElement): void;
}

/**
 * The menu of what the drawing bar's lasso holds, right beside it: every action with its name. It
 * follows its strokes while the view moves (`box`: where they are on screen now; null: not now).
 */
export class LassoMenu {
	private el: HTMLElement | null = null;
	private timer = 0;
	private open = false;
	private shown = "";
	private at = "";

	constructor(
		private readonly host: HTMLElement,
		private readonly say: { title: string; more: string },
		private readonly box: () => { left: number; top: number; right: number; bottom: number } | null,
	) {}

	show(items: LassoItem[]): void {
		if (!items.length) return this.hide();
		const key = items.map((i) => i.id).join(" ") + this.open;
		if (this.el && key === this.shown) return this.place();
		this.el?.remove();
		this.shown = key;
		this.at = "";
		const el = (this.el = this.host.createDiv({ cls: "opc-lasso-menu", attr: { role: "toolbar", "aria-label": this.say.title } }));
		for (const type of ["pointerdown", "pointermove", "pointerup", "click", "dblclick", "contextmenu"]) el.addEventListener(type, (e) => e.stopPropagation());
		const button = (i: LassoItem) => {
			const b = el.createEl("button", { cls: `opc-lasso-item${i.cls ? ` ${i.cls}` : ""}`, attr: { type: "button", "aria-label": i.label } });
			setIcon(b.createSpan({ cls: "opc-lasso-icon" }), i.icon);
			b.createSpan({ cls: "opc-lasso-name", text: i.name });
			b.addEventListener("click", () => i.run(b));
		};
		for (const i of items) if (!i.more || this.open) button(i);
		if (!this.open && items.some((i) => i.more))
			button({
				id: "more",
				icon: "more-horizontal",
				name: this.say.more,
				label: this.say.more,
				run: () => {
					this.open = true;
					this.show(items);
				},
			});
		this.place();
		window.clearInterval(this.timer);
		this.timer = window.setInterval(() => this.place(), 120);
	}

	hide(): void {
		window.clearInterval(this.timer);
		this.el?.remove();
		this.el = null;
		this.open = false;
		this.shown = "";
	}

	/** Under the strokes, or over them when there is no room; always inside the view. */
	private place(): void {
		const el = this.el;
		if (!el) return;
		const box = this.box();
		el.toggleClass("is-away", !box);
		if (!box) return;
		const view = this.host.getBoundingClientRect();
		const [w, h] = [el.offsetWidth, el.offsetHeight];
		const gap = 14;
		// The bars of the view: the pens above, its buttons below.
		const [top, bottom] = [view.top + 64, view.bottom - 64];
		const under = box.bottom + gap;
		const y = under + h <= bottom ? under : box.top - gap - h >= top ? box.top - gap - h : bottom - h;
		const x = Math.min(view.right - w - 8, Math.max(view.left + 8, (box.left + box.right) / 2 - w / 2));
		const at = `${Math.round(x - view.left)}px ${Math.round(Math.max(top, y) - view.top)}px`;
		// Written only when it moved: a slow screen shows every change.
		if (at === this.at) return;
		this.at = at;
		el.setCssStyles({ left: at.split(" ")[0]!, top: at.split(" ")[1]! });
	}
}

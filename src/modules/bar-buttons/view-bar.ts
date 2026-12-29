/**
 * The bars of the views (Lyndilsaid Extension, 29 Dec: they had grown too long): every one can be
 * folded to the side of its view, and customized: buttons taken off, and put in another order. The
 * views draw their bars as they like, as often as they like: this works on what they drew.
 */
import { Modal, setIcon, Setting, setTooltip } from "obsidian";
import type { ModuleContext } from "../../core/module";
import type { ViewBarOptions } from "./api";
import { buttonLabel, orderOf, sortKeys, viewButtonKeys, viewChoice, type BarButtonsSettings, type ViewChoice } from "./logic";
import { dragToOrder } from "./drag-order";

type Ctx = ModuleContext<BarButtonsSettings>;

const HIDDEN = "opc-bar-hidden";
/** Our own two buttons: never listed, hidden or moved. */
export const OWN = "opc-bar-own";
const FOLDED = "is-bar-folded";
/** Parts of a bar that hold buttons; anything else in a bar stays as it is. */
const BOXES = "[class*='-seg'], [class*='-tools']";

/** Buttons each bar has shown in this session: some come only with a card in hand. */
const seen = new Map<string, Map<string, { label: string; icon: Element | null }>>();

const foldKey = (app: string, id: string) => `opc-bar-folded|${app}|${id}`;

function kids(el: HTMLElement): HTMLElement[] {
	return (Array.from(el.children) as HTMLElement[]).flatMap((c) => (c.hasClass(OWN) ? [] : c.matches(BOXES) ? kids(c) : [c]));
}

const tutorialOn = () => !!activeDocument.querySelector(".opc-tutorial");

export class ViewBars {
	private readonly bars = new Set<{ apply(): void }>();

	constructor(private readonly ctx: Ctx) {}

	refresh(): void {
		for (const b of this.bars) b.apply();
	}

	/** Looks after a bar until the function given back is called (or the bar leaves the page). */
	mount(el: HTMLElement, id: string, o: ViewBarOptions = {}): () => void {
		const { ctx } = this;
		const key = foldKey(ctx.app.vault.getName(), id);
		let folded = false;
		try {
			// A tutorial points at the buttons: its bars start open and whole.
			folded = !tutorialOn() && window.localStorage.getItem(key) === "1";
		} catch {
			// Storage can be off (private mode): the bar starts open.
		}
		const make = (cls: string, run: () => void) => {
			const b = createEl(o.item?.tag ?? "button", { cls: `${o.item?.cls ?? "clickable-icon"} ${OWN} ${cls}` });
			b.addEventListener("pointerdown", (e) => e.stopPropagation());
			b.addEventListener("click", (e) => {
				e.preventDefault();
				e.stopPropagation();
				run();
			});
			return b;
		};
		const fold = make("opc-bar-fold", () => {
			folded = !folded;
			if (!tutorialOn())
				try {
					if (folded) window.localStorage.setItem(key, "1");
					else window.localStorage.removeItem(key);
				} catch {
					// Not remembered.
				}
			bar.apply();
		});
		const edit = o.foldOnly ? null : make("opc-bar-edit", () => new ViewBarModal(ctx, id).open());
		if (edit) {
			setIcon(edit, "settings-2");
			edit.setAttribute("aria-label", ctx.t("barButtons.view.edit"));
		}
		const holder = o.item?.group ? createDiv({ cls: `${o.item.group} ${OWN}` }) : null;
		holder?.append(...(edit ? [edit, fold] : [fold]));
		const parts = holder ? [holder] : edit ? [edit, fold] : [fold];
		const spot = o.edge ?? "left";
		let icon = "";

		const bar = {
			apply: () => {
				const all = kids(el);
				if (!all.length) {
					for (const p of parts) p.remove();
					el.removeClass(FOLDED);
					return;
				}
				if (parts.some((p, i) => p.parentElement !== el || el.children[el.children.length - parts.length + i] !== p)) el.append(...parts);
				el.toggleClass(FOLDED, folded);
				el.toggleClass(`is-fold-${spot}`, true);
				const next = folded === (spot === "left") ? "chevrons-right" : "chevrons-left";
				if (icon !== next) setIcon(fold, (icon = next));
				const label = ctx.t(folded ? "barButtons.view.unfold" : "barButtons.view.fold");
				fold.setAttribute("aria-label", label);
				fold.setAttribute("aria-expanded", String(!folded));
				if (o.foldOnly) return;
				const choice: ViewChoice = tutorialOn() ? { hidden: [] } : viewChoice(ctx.settings, id);
				const buttons = all.filter((b) => b.hasAttribute("aria-label"));
				const keys = viewButtonKeys(buttons.map((b) => ({ data: { ...b.dataset }, classes: [...b.classList], iconClasses: [...(b.querySelector("svg")?.classList ?? [])] })));
				const keyOf = new Map(buttons.map((b, i) => [b, keys[i]!]));
				let known = seen.get(id);
				if (!known) seen.set(id, (known = new Map()));
				buttons.forEach((b, i) => known.set(keys[i]!, { label: buttonLabel(b.getAttribute("aria-label") ?? "") || keys[i]!, icon: b.querySelector("svg") }));
				el.toggleClass("is-bar-ordered", !!choice.order);
				all.forEach((b, natural) => {
					const k = keyOf.get(b);
					b.toggleClass(HIDDEN, k !== undefined && choice.hidden.includes(k));
					b.style.order = choice.order ? String(k === undefined ? natural : orderOf(k, natural, choice.order)) : "";
				});
				for (const box of Array.from(el.querySelectorAll<HTMLElement>(BOXES))) box.toggleClass(HIDDEN, box.childElementCount > 0 && Array.from(box.children).every((c) => c.hasClass(HIDDEN)));
			},
		};
		const observer = new MutationObserver(() => bar.apply());
		observer.observe(el, { childList: true, subtree: true });
		this.bars.add(bar);
		bar.apply();
		return () => {
			observer.disconnect();
			this.bars.delete(bar);
			for (const p of parts) p.remove();
			el.removeClass(FOLDED);
			el.removeClass("is-bar-ordered");
			el.removeClass(`is-fold-${spot}`);
			for (const b of Array.from(el.querySelectorAll<HTMLElement>(`.${HIDDEN}`))) b.removeClass(HIDDEN);
		};
	}
}

/** The buttons of one view's bar: a switch for each, a handle to put it elsewhere. */
export class ViewBarModal extends Modal {
	constructor(
		private readonly ctx: Ctx,
		private readonly id: string,
	) {
		super(ctx.app);
	}

	override onOpen(): void {
		this.setTitle(this.ctx.t("barButtons.view.edit"));
		this.modalEl.addClass("opc-view-bar-modal");
		this.render();
	}

	override onClose(): void {
		this.contentEl.empty();
	}

	private render(): void {
		const { ctx, contentEl, id } = this;
		contentEl.empty();
		const choice = () => viewChoice(ctx.settings, id);
		const save = (next: ViewChoice | null) => {
			const views = { ...ctx.settings.views };
			if (next && (next.hidden.length || next.order)) views[id] = next;
			else delete views[id];
			return ctx.updateSettings({ views });
		};
		new Setting(contentEl).setDesc(ctx.t("barButtons.view.hint"));
		const known = seen.get(id) ?? new Map<string, { label: string; icon: Element | null }>();
		const list = contentEl.createDiv({ cls: "opc-bars-list" });
		for (const key of sortKeys([...new Set([...known.keys(), ...choice().hidden])], choice().order)) {
			const b = known.get(key);
			const row = new Setting(list).setName(b?.label ?? key);
			row.settingEl.addClass("opc-bars-row");
			row.settingEl.dataset.key = key;
			const icon = createSpan({ cls: "opc-bars-icon" });
			if (b?.icon) icon.appendChild(b.icon.cloneNode(true));
			row.nameEl.prepend(icon);
			const grip = createSpan({ cls: "opc-bars-grip", attr: { "aria-label": ctx.t("barButtons.drag") } });
			setIcon(grip, "grip-vertical");
			setTooltip(grip, ctx.t("barButtons.drag"));
			row.nameEl.prepend(grip);
			row.addToggle((toggle) =>
				toggle
					.setTooltip(ctx.t("barButtons.show"))
					.setValue(!choice().hidden.includes(key))
					.onChange((on) => void save({ ...choice(), hidden: on ? choice().hidden.filter((k) => k !== key) : [...choice().hidden, key] })),
			);
		}
		dragToOrder(list, (order) => void save({ ...choice(), order }));
		new Setting(contentEl).addButton((b) => b.setButtonText(ctx.t("barButtons.view.restore")).onClick(() => void save(null).then(() => this.render())));
	}
}

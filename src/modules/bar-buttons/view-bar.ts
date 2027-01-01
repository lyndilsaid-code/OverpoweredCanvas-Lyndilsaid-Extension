/**
 * The bars of the views (Lyndilsaid Extension, 29 Dec: they had grown too long): every one can be
 * folded to the side of its view, and customized: buttons taken off, and put in another order. The
 * views draw their bars as they like, as often as they like: this works on what they drew.
 */
import { Modal, setIcon, Setting, setTooltip } from "obsidian";
import type { ModuleContext } from "../../core/module";
import { linkArrowsHost } from "../../core/arrow-ends";
import { readerWindowsHost } from "../reader/api";
import type { ViewBarOptions } from "./api";
import { buttonLabel, orderOf, sortKeys, viewButtonKeys, viewChoice, type BarButtonsSettings, type ViewChoice } from "./logic";
import { dragToOrder } from "./drag-order";
import { FAMILIES, familiesOf, type Family } from "./families";

type Ctx = ModuleContext<BarButtonsSettings>;

const HIDDEN = "opc-bar-hidden";
/** Our own two buttons: never listed, hidden or moved. */
export const OWN = "opc-bar-own";
/** Buttons shown by the button of their family. */
const IN_FAMILY = "opc-bar-in-family";
const FOLDED = "is-bar-folded";
/** Parts of a bar that hold buttons; anything else in a bar stays as it is. */
const BOXES = "[class*='-seg'], [class*='-tools'], .opc-3d-variants";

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
		let key = "";
		let folded = false;
		/** In a panel there is little room: the bar starts folded there, and what is chosen there stays there (1 Jan). */
		const place = () => {
			const inPanel = !!el.closest(".opc-reader-window-leaf");
			const now = foldKey(ctx.app.vault.getName(), inPanel ? `${id}|panel` : id);
			if (key === now) return;
			key = now;
			el.toggleClass("is-panel-bar", inPanel);
			folded = false;
			try {
				// A tutorial points at the buttons: its bars start open and whole.
				const kept = window.localStorage.getItem(key);
				folded = !tutorialOn() && (kept === null ? inPanel : kept === "1");
			} catch {
				// Storage can be off (private mode).
				folded = inPanel && !tutorialOn();
			}
		};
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
					window.localStorage.setItem(key, folded ? "1" : "0");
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
		// The reader's saved windows over any view (30 Dec); it can be taken off like the view's own buttons.
		const windows = o.foldOnly || id === "reader" ? null : make("opc-bar-windows", () => readerWindowsHost.toggle());
		if (windows) {
			windows.removeClass(OWN);
			setIcon(windows, "app-window");
			windows.setAttribute("aria-label", ctx.t("reader.window.outside"));
		}
		// Beside it, the arrows to what a panel (or another view) shows (31 Dec).
		const arrows = windows ? make("opc-bar-arrows", () => linkArrowsHost.toggle()) : null;
		if (arrows) {
			arrows.removeClass(OWN);
			setIcon(arrows, "move-up-right");
			arrows.setAttribute("aria-label", ctx.t("linkArrows.button"));
		}
		const showArrows = () => {
			arrows?.toggleClass("is-active", linkArrowsHost.isOn());
			bar.apply();
		};
		const spot = o.edge ?? "left";
		let icon = "";
		let panel: HTMLElement | null = null;
		const closePanel = () => {
			panel?.remove();
			panel = null;
			el.win.removeEventListener("pointerdown", outside, true);
		};
		const outside = (e: PointerEvent) => {
			if (!panel?.contains(e.target as Node) && !(e.target as HTMLElement | null)?.closest?.(".opc-help")) closePanel();
		};
		/** The tools of a family, each with its name. A tap works as a tap on the button itself. */
		const openPanel = (from: HTMLElement, members: () => HTMLElement[], title: string) => {
			const again = panel?.dataset.family === from.dataset.family;
			closePanel();
			if (again) return;
			panel = el.ownerDocument.body.createDiv({ cls: "opc-family-panel", attr: { role: "menu", "aria-label": title, "data-family": from.dataset.family ?? "" } });
			panel.addEventListener("pointerdown", (e) => e.stopPropagation());
			panel.createDiv({ cls: "opc-family-title", text: title });
			for (const b of members()) {
				const item = panel.createEl("button", { cls: "opc-family-item", attr: { role: "menuitem", "aria-label": b.getAttribute("aria-label") ?? "" } });
				const svg = b.querySelector("svg");
				if (svg) item.appendChild(svg.cloneNode(true));
				item.createSpan({ text: b.getAttribute("aria-label") ?? "" });
				item.toggleClass("is-active", b.hasClass("is-active"));
				(item as HTMLButtonElement).disabled = b.hasClass("is-disabled") || !!(b as HTMLButtonElement).disabled;
				item.addEventListener("click", (e) => {
					e.stopPropagation();
					closePanel();
					// Menus and panels it opens come where the family's button is.
					const r = from.getBoundingClientRect();
					const p = (b.offsetParent ?? el).getBoundingClientRect();
					b.setCssStyles({ left: `${r.left - p.left}px`, top: `${r.top - p.top}px` });
					b.click();
				});
			}
			const r = from.getBoundingClientRect();
			const { innerWidth: w, innerHeight: h } = el.win;
			const pw = panel.offsetWidth;
			const ph = panel.offsetHeight;
			const below = r.bottom + 6 + ph <= h - 8;
			panel.setCssStyles({ left: `${Math.max(8, Math.min(w - pw - 8, r.left + r.width / 2 - pw / 2))}px`, top: `${below ? r.bottom + 6 : Math.max(8, r.top - ph - 6)}px` });
			el.win.addEventListener("pointerdown", outside, true);
		};
		const heads = new Map<string, HTMLElement>();
		const headOf = (f: Family): HTMLElement => {
			let b = heads.get(f.id);
			if (!b) {
				b = make("opc-bar-family", () => openPanel(b!, () => membersOf.get(f.id) ?? [], ctx.t(f.label)));
				b.dataset.family = `${id}:${f.id}`;
				setIcon(b, f.icon);
				b.setAttribute("aria-label", ctx.t(f.label));
				b.setAttribute("aria-haspopup", "menu");
				heads.set(f.id, b);
			}
			return b;
		};
		const membersOf = new Map<string, HTMLElement[]>();

		const bar = {
			apply: () => {
				place();
				const own = kids(el).filter((b) => b !== windows && b !== arrows);
				const added: HTMLElement[] = [];
				if (own.length && windows && readerWindowsHost.available) added.push(windows);
				if (own.length && arrows && linkArrowsHost.available) added.push(arrows);
				const all: HTMLElement[] = [...own, ...added];
				for (const b of [windows, arrows]) if (b && !added.includes(b)) b.remove();
				let next: Element | null = parts[0]!.parentElement === el ? parts[0]! : null;
				for (const b of [...added].reverse()) {
					if (b.parentElement !== el || b.nextElementSibling !== next) el.insertBefore(b, next);
					next = b;
				}
				if (!all.length) {
					for (const p of [...parts, ...heads.values()]) p.remove();
					el.removeClass(FOLDED);
					return;
				}
				if (parts.some((p, i) => p.parentElement !== el || el.children[el.children.length - parts.length + i] !== p)) el.append(...parts);
				el.toggleClass(FOLDED, folded);
				el.toggleClass(`is-fold-${spot}`, true);
				const chevron = folded === (spot === "left") ? "chevrons-right" : "chevrons-left";
				if (icon !== chevron) setIcon(fold, (icon = chevron));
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
				// Tools of one kind: only the button of their family shows (a tutorial shows them all).
				const used = new Set<HTMLElement>();
				const grouped = new Set<HTMLElement>();
				if (ctx.settings.families && !tutorialOn()) {
					const there = buttons.filter((b) => !b.hasClass(HIDDEN));
					for (const { family, at } of familiesOf(id, there, (b, sel) => b.matches(sel))) {
						const head = headOf(family);
						const list = at.map((i) => there[i]!);
						membersOf.set(family.id, list);
						list.forEach((b) => grouped.add(b));
						if (head.nextElementSibling !== list[0]) list[0]!.before(head);
						head.style.order = list[0]!.style.order;
						used.add(head);
					}
				}
				for (const b of all) if (b.hasClass(IN_FAMILY) !== grouped.has(b)) b.toggleClass(IN_FAMILY, grouped.has(b));
				for (const h of heads.values()) if (!used.has(h)) h.remove();
				for (const box of Array.from(el.querySelectorAll<HTMLElement>(BOXES))) box.toggleClass(HIDDEN, box.childElementCount > 0 && Array.from(box.children).every((c) => c.hasClass(HIDDEN) || c.hasClass(IN_FAMILY)));
			},
		};
		const observer = new MutationObserver(() => bar.apply());
		observer.observe(el, { childList: true, subtree: true });
		this.bars.add(bar);
		if (arrows) linkArrowsHost.watch.add(showArrows);
		showArrows();
		return () => {
			observer.disconnect();
			this.bars.delete(bar);
			closePanel();
			for (const p of [...parts, ...heads.values()]) p.remove();
			windows?.remove();
			arrows?.remove();
			linkArrowsHost.watch.delete(showArrows);
			el.removeClass(FOLDED);
			el.removeClass("is-panel-bar");
			el.removeClass("is-bar-ordered");
			el.removeClass(`is-fold-${spot}`);
			for (const b of Array.from(el.querySelectorAll<HTMLElement>(`.${HIDDEN}`))) b.removeClass(HIDDEN);
			for (const b of Array.from(el.querySelectorAll<HTMLElement>(`.${IN_FAMILY}`))) b.removeClass(IN_FAMILY);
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
		if (id in FAMILIES)
			new Setting(contentEl)
				.setName(ctx.t("barButtons.view.families"))
				.setDesc(ctx.t("barButtons.view.families.desc"))
				.addToggle((t) => t.setValue(ctx.settings.families).onChange((families) => void ctx.updateSettings({ families })));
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

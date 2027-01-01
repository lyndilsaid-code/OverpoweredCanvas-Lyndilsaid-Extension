/**
 * Arrows between views (31 Dec): drawn with the pen from a card, in whichever view shows it, to an
 * underlined sentence of a book or to a card of another map, usually one of them in a panel.
 * A sentence becomes a child of the card, with its link; two cards are linked both ways, or the
 * second one is copied under the first with its whole branch.
 */
import { Menu, Notice, setIcon, Setting, setTooltip } from "obsidian";
import { linkArrowsHost, type PlaceSpot } from "../../core/arrow-ends";
import { CARRY_MODES, carryModeHost, readCarryMode, type CarryMode } from "../../core/carry-modes";
import { logError, logTrace } from "../../core/log";
import { defineModule } from "../../core/module";
import { WINDOWS_CONTROL } from "../reader/api";
import { Actions } from "./actions";
import { CardCarry } from "./carry";
import { endAt, sameEnd, type CardEnd, type End } from "./ends";
import { ArrowLayer } from "./layer";
import { PairUndo } from "./pair-undo";
import { mutate } from "../shared";

export const ARROWS_CONTROL = "opc-link-arrows-control";

interface LinkArrowsSettings {
	/** What letting cards go in another map does. */
	drop: CarryMode;
}

export const linkArrowsModule = defineModule<LinkArrowsSettings>({
	id: "link-arrows",
	name: "linkArrows.name",
	description: "linkArrows.desc",
	group: "interaction",
	defaultEnabled: true,
	defaultSettings: { drop: "move" },
	sanitizeSettings: (raw) => ({ drop: readCarryMode((raw as Partial<LinkArrowsSettings> | null)?.drop) }),

	enable(ctx) {
		const pairs = new PairUndo({
			open: (canvas) => ctx.canvases().includes(canvas),
			change: (canvas, run) => void mutate(ctx, canvas, run),
			half: () => void new Notice(ctx.t("cardCarry.undoHalf"), 9000),
			later: (run, ms) => void window.setTimeout(run, ms),
		});
		ctx.on("history-apply", (canvas, way) => pairs.applied(canvas, way));
		const actions = new Actions(ctx, pairs);
		Object.assign(carryModeHost, { get: () => ctx.settings.drop, set: (drop: CarryMode) => void ctx.updateSettings({ drop }) });
		const told = () => [...carryModeHost.watch].forEach((f) => f());
		told();
		ctx.onSettingsChange(told);
		ctx.register(() => {
			carryModeHost.get = null;
			told();
		});
		const at = (x: number, y: number) => endAt(ctx, x, y);
		const guarded = (run: () => void) => {
			try {
				run();
			} catch (e) {
				logError("[overpowered-canvas] link arrows", e);
			}
		};

		const twoCards = (from: CardEnd, to: CardEnd, x: number, y: number) => {
			const menu = new Menu();
			if (actions.canJoin(from, to)) menu.addItem((i) => i.setTitle(ctx.t("linkArrows.join")).setIcon("git-branch-plus").onClick(() => guarded(() => actions.join(from, to))));
			menu.addItem((i) => i.setTitle(ctx.t("linkArrows.link")).setIcon("arrow-left-right").onClick(() => guarded(() => actions.link(from, to))));
			const n = actions.branchSize(to);
			menu.addItem((i) => i.setTitle(n > 1 ? ctx.t("linkArrows.copyBranch", { n }) : ctx.t("linkArrows.copy")).setIcon("copy-plus").onClick(() => guarded(() => actions.copy(from, to))));
			menu.showAtPosition({ x, y });
		};
		const done = (from: End, to: End, x: number, y: number) => {
			if (sameEnd(from, to)) return;
			logTrace("link arrows", `${from.kind} to ${to.kind}`);
			if (from.kind === "card" && to.kind === "card") return twoCards(from, to, x, y);
			// A sentence and a card, whichever way it was drawn: the sentence goes under the card.
			if (from.kind === "card" && to.kind === "place") return guarded(() => actions.adopt(from, to.spot));
			if (from.kind === "place" && to.kind === "card") return guarded(() => actions.adopt(to, from.spot));
			new Notice(ctx.t("linkArrows.twoPlaces"));
		};

		const layer = new ArrowLayer(window, { t: ctx.t, at, done, ended: () => set(false) });
		let on = false;
		const readers = new Set<object>();
		const update = () => {
			layer.arm(on ? "all" : readers.size ? "cards" : null);
			for (const f of [...linkArrowsHost.watch]) f();
		};
		const set = (next: boolean) => {
			if (on === next) return;
			on = next;
			update();
		};
		Object.assign(linkArrowsHost, {
			available: true,
			isOn: () => on,
			toggle: () => set(!on),
			reader: (view: object, drawing: boolean) => {
				if (readers.has(view) === drawing) return;
				if (drawing) readers.add(view);
				else readers.delete(view);
				update();
			},
			overCard: (x: number, y: number) => at(x, y)?.kind === "card",
			land: (place: PlaceSpot, x: number, y: number) => {
				const to = at(x, y);
				if (to?.kind !== "card") return false;
				guarded(() => actions.adopt(to, place));
				return true;
			},
		});
		ctx.register(() => {
			layer.destroy();
			Object.assign(linkArrowsHost, { available: false, isOn: () => false, toggle: () => {}, reader: () => {}, overCard: () => false, land: () => false });
			for (const f of [...linkArrowsHost.watch]) f();
		});

		ctx.addCommand({ id: "toggle", name: ctx.t("linkArrows.button"), icon: "move-up-right", callback: () => set(!on) });

		new CardCarry(ctx, actions).install();

		// On the side bar of a board (the infinite paper shows it too), right under the saved panels' button.
		ctx.onCanvas((canvas) => mountArrowsButton(canvas.wrapperEl, ctx.t("linkArrows.button")));
	},

	renderSettings(el, ctx) {
		new Setting(el)
			.setName(ctx.t("cardCarry.mode"))
			.setDesc(ctx.t("cardCarry.mode.desc"))
			.addDropdown((d) => {
				for (const m of CARRY_MODES) d.addOption(m, ctx.t(`cardCarry.mode.${m}`));
				d.setValue(ctx.settings.drop).onChange((v) => void ctx.updateSettings({ drop: readCarryMode(v) }));
			});
	},
});

export function mountArrowsButton(wrapper: HTMLElement, label: string): (() => void) | undefined {
	const side = wrapper.querySelector(".canvas-controls");
	if (!side) return undefined;
	const group = side.createDiv({ cls: `canvas-control-group mod-raised ${ARROWS_CONTROL}` });
	side.querySelector(`:scope > .${WINDOWS_CONTROL}`)?.after(group);
	const item = group.createDiv({ cls: "canvas-control-item", attr: { "aria-label": label } });
	setIcon(item, "move-up-right");
	setTooltip(item, label, { placement: "left" });
	item.addEventListener("click", () => linkArrowsHost.toggle());
	const show = () => item.toggleClass("is-active", linkArrowsHost.isOn());
	show();
	linkArrowsHost.watch.add(show);
	return () => {
		linkArrowsHost.watch.delete(show);
		group.remove();
	};
}

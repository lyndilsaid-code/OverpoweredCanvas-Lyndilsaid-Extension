/**
 * Presenting a map in 3D (26 Dec), the same in the map, the rooms and the branches through rooms:
 * one card at a time, near enough to read. On and back follow the reading order; an arrow goes to the
 * joined card on that side of the screen; a button looks at the card from another side. Each view
 * moves its own eye; here are the order, what lies on each side, and the bar.
 */
import { setIcon } from "obsidian";
import type { I18nKey } from "../../i18n";

export type Side = "left" | "right" | "up" | "down";
export const SIDES: readonly Side[] = ["left", "up", "down", "right"];
const ICONS: Record<Side, string> = { left: "arrow-left", up: "arrow-up", down: "arrow-down", right: "arrow-right" };

/** Every card once, each before its children, as the outline reads. */
export function readingWalk(tops: readonly string[], kids: (id: string) => readonly string[]): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	const stack = [...tops].reverse();
	while (stack.length) {
		const id = stack.pop()!;
		if (seen.has(id)) continue;
		seen.add(id);
		out.push(id);
		stack.push(...[...kids(id)].reverse());
	}
	return out;
}

/**
 * The card each arrow leads to: of the joined cards on that side of the screen (y down), the one
 * straightest that way, near ones and own mother and children (`kin`) first. Each card is on one side.
 */
export function sidesOf(cards: readonly { id: string; x: number; y: number; kin: boolean }[]): Partial<Record<Side, string>> {
	const best = new Map<Side, { id: string; cost: number }>();
	for (const c of cards) {
		const flat = Math.abs(c.x) >= Math.abs(c.y);
		const [along, across] = flat ? [Math.abs(c.x), Math.abs(c.y)] : [Math.abs(c.y), Math.abs(c.x)];
		if (along < 1) continue;
		const side: Side = flat ? (c.x < 0 ? "left" : "right") : c.y < 0 ? "up" : "down";
		const cost = (along + across * 2) * (c.kin ? 1 : 1.6);
		if (cost < (best.get(side)?.cost ?? Infinity)) best.set(side, { id: c.id, cost });
	}
	return Object.fromEntries([...best].map(([s, b]) => [s, b.id]));
}

export interface PresentHost {
	t(key: I18nKey, vars?: Record<string, string>): string;
	titleOf(id: string): string;
	/** Where the presentation is: the card's number (from 0), how many, and where the arrows lead. */
	state(): { at: number; of: number; sides: Partial<Record<Side, string>> };
	/** On (1) or back (-1) in reading order. */
	step(by: 1 | -1): void;
	show(id: string): void;
	turn(): void;
	stop(): void;
}

export class PresentBar {
	readonly el: HTMLElement;
	private buttons = new Map<string, HTMLButtonElement>();
	private count: HTMLElement;

	constructor(
		parent: HTMLElement,
		private readonly host: PresentHost,
	) {
		this.el = parent.createDiv({ cls: "opc-3d-present-bar", attr: { role: "toolbar", "aria-label": host.t("space.present") } });
		this.el.addEventListener("pointerdown", (e) => e.stopPropagation());
		this.add("prev", "skip-back", host.t("space.present.prev"), () => host.step(-1));
		const pad = this.el.createDiv({ cls: "opc-3d-present-pad" });
		for (const s of SIDES) this.add(s, ICONS[s], "", () => this.go(s), pad);
		this.add("next", "skip-forward", host.t("space.present.next"), () => host.step(1));
		this.count = this.el.createSpan({ cls: "opc-3d-present-count" });
		this.add("turn", "refresh-cw", host.t("space.present.turn"), () => host.turn());
		this.add("stop", "x", host.t("space.present.stop"), () => host.stop());
		this.sync();
	}

	private add(id: string, icon: string, label: string, run: () => void, parent = this.el): void {
		const b = parent.createEl("button", { cls: `clickable-icon opc-3d-present-${id}`, attr: { "aria-label": label, title: label } });
		setIcon(b, icon);
		b.addEventListener("click", (e) => {
			e.stopPropagation();
			run();
		});
		this.buttons.set(id, b);
	}

	private go(side: Side): void {
		const id = this.host.state().sides[side];
		if (id) this.host.show(id);
	}

	sync(): void {
		const s = this.host.state();
		this.count.setText(`${s.at + 1} / ${s.of}`);
		this.buttons.get("prev")!.disabled = s.at <= 0;
		this.buttons.get("next")!.disabled = s.at >= s.of - 1;
		for (const side of SIDES) {
			const b = this.buttons.get(side)!;
			const id = s.sides[side];
			b.disabled = !id;
			const label = id ? this.host.t(`space.present.${side}`, { name: this.host.titleOf(id) }) : this.host.t("space.present.none");
			b.setAttribute("aria-label", label);
			b.title = label;
		}
	}

	/** The keys of a presentation; true when it took the key. */
	key(e: KeyboardEvent): boolean {
		const side = ({ ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" } as Record<string, Side>)[e.key];
		if (side) this.go(side);
		else if (e.key === " " || e.key === "PageDown") this.host.step(1);
		else if (e.key === "PageUp") this.host.step(-1);
		else if (e.key === "r" || e.key === "R") this.host.turn();
		else if (e.key === "Escape") this.host.stop();
		else return false;
		e.preventDefault();
		e.stopPropagation();
		return true;
	}

	destroy(): void {
		this.el.remove();
	}
}

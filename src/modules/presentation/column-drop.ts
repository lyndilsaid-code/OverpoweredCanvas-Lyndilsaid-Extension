/** Where a card or a block dropped on a card of the column view goes: its child, or next to it. */
import type { I18nKey } from "../../i18n";

export type DropKind = "child" | "sibling";

/** The nearer of the two labels wins: they sit in opposite corners (children open to the right, or below). */
export function dropKind(r: { left: number; top: number; right: number; bottom: number }, vertical: boolean, x: number, y: number): DropKind {
	const w = r.right - r.left;
	const h = r.bottom - r.top;
	const topRight = { x: r.right - Math.min(60, w / 4), y: r.top + Math.min(16, h / 4) };
	const bottomLeft = { x: r.left + Math.min(60, w / 4), y: r.bottom - Math.min(16, h / 4) };
	const child = vertical ? bottomLeft : topRight;
	const sibling = vertical ? topRight : bottomLeft;
	return Math.hypot(x - sibling.x, y - sibling.y) < Math.hypot(x - child.x, y - child.y) ? "sibling" : "child";
}

/** The two labels on the card a drag is over. */
export class DropZones {
	private el: HTMLElement | null = null;

	constructor(private readonly t: (key: I18nKey) => string) {}

	show(card: HTMLElement, vertical: boolean, both: boolean, kind: DropKind): void {
		if (this.el?.parentElement !== card) {
			this.clear();
			card.addClass("opc-columns-drop");
			this.el = card.createDiv({ cls: "opc-columns-zones" });
			this.el.toggleClass("is-vertical", vertical);
			this.el.createDiv({ cls: "opc-columns-zone is-child", text: this.t("noteBlocks.zone.child") });
			if (both) this.el.createDiv({ cls: "opc-columns-zone is-sibling", text: this.t("noteBlocks.zone.sibling") });
		}
		this.el?.querySelector(".is-child")?.toggleClass("is-hot", kind === "child");
		this.el?.querySelector(".is-sibling")?.toggleClass("is-hot", kind === "sibling");
	}

	clear(): void {
		this.el?.parentElement?.removeClass("opc-columns-drop");
		this.el?.remove();
		this.el = null;
	}
}

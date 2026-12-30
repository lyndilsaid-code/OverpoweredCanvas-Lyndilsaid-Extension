import { setIcon, setTooltip } from "obsidian";
import { WINDOWS_CONTROL } from "./api";

/**
 * The saved windows' button on a board's side bar (the infinite paper shows it too), right under the
 * drawer's button. At the end of the paper's long bottom bar it was off the screen (30 Dec 17:26).
 */
export function mountWindowsButton(wrapper: HTMLElement, label: string, toggle: () => void): (() => void) | undefined {
	const side = wrapper.querySelector(".canvas-controls");
	if (!side) return undefined;
	const group = side.createDiv({ cls: `canvas-control-group mod-raised ${WINDOWS_CONTROL}` });
	side.querySelector(":scope > .opc-drawer-control")?.after(group);
	const item = group.createDiv({ cls: "canvas-control-item", attr: { "aria-label": label } });
	setIcon(item, "app-window");
	setTooltip(item, label, { placement: "left" });
	item.addEventListener("click", toggle);
	return () => group.remove();
}

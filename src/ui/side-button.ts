import { setIcon, setTooltip } from "obsidian";
import type { CanvasLike } from "../internals/types";

/**
 * An icon in the canvas's own side bar (beside zoom and undo): one tap, no menu. `into`: the group of
 * another module it goes into, last, where that is there. Returns what removes it.
 */
export function sideButton(canvas: CanvasLike, o: { cls: string; icon: string; label: string; run: () => void; into?: string }): () => void {
	const bar = canvas.wrapperEl.querySelector(".canvas-controls");
	const shared = o.into ? bar?.querySelector<HTMLElement>(`:scope > .${o.into}`) : null;
	const group = shared ?? bar?.createDiv({ cls: `canvas-control-group mod-raised ${o.cls}` });
	const item = group?.createDiv({ cls: `canvas-control-item${shared ? ` ${o.cls}` : ""}`, attr: { "aria-label": o.label, "data-tooltip-position": "left" } });
	if (item) {
		setIcon(item, o.icon);
		setTooltip(item, o.label, { placement: "left" });
		item.addEventListener("click", o.run);
	}
	return () => (shared ? item : group)?.remove();
}

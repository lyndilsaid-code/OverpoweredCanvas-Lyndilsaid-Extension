import { setIcon, setTooltip } from "obsidian";
import type { CanvasLike } from "../internals/types";

/** An icon in the canvas's own side bar (beside zoom and undo): one tap, no menu. Returns what removes it. */
export function sideButton(canvas: CanvasLike, o: { cls: string; icon: string; label: string; run: () => void }): () => void {
	const group = canvas.wrapperEl.querySelector(".canvas-controls")?.createDiv({ cls: `canvas-control-group mod-raised ${o.cls}` });
	const item = group?.createDiv({ cls: "canvas-control-item", attr: { "aria-label": o.label, "data-tooltip-position": "left" } });
	if (item) {
		setIcon(item, o.icon);
		setTooltip(item, o.label, { placement: "left" });
		item.addEventListener("click", o.run);
	}
	return () => group?.remove();
}

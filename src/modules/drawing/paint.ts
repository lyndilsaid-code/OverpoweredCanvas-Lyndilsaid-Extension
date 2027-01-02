/** Draws one saved stroke on a 2D canvas that is set to the stroke's own units (`scale`: canvas pixels for each). */
import type { Stroke } from "../../data/schema";
import { inkColor } from "../../geometry/ink-color";
import { inkHost } from "./api";
import { fillGrain } from "./grain";
import { strokeD } from "./render";

const paths = new WeakMap<Stroke, Path2D>();

export function paintStroke(g: CanvasRenderingContext2D, s: Stroke, dark: boolean, scale: number): void {
	const color = inkColor(s.color, dark);
	const alpha = g.globalAlpha;
	g.globalAlpha = alpha * (s.opacity ?? (s.tool === "highlighter" ? 0.35 : s.tool === "pencil" && !s.grain ? 0.85 : 1));
	g.fillStyle = color;
	if (!inkHost.paintPencil?.(g, s, color, scale)) {
		if (s.grain) fillGrain(g, s, dark, scale);
		else {
			let p = paths.get(s);
			if (!p) paths.set(s, (p = new Path2D(strokeD(s))));
			g.fill(p, "nonzero");
		}
	}
	g.globalAlpha = alpha;
}

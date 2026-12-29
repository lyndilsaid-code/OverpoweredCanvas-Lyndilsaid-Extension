/** Draws the pencil with grain (geometry/grain.ts) on a 2D canvas and as SVG. */
import type { Stroke } from "../../data/schema";
import { areaPath, LEVELS, stepAlpha, strokeGrain, TILE, tooth } from "../../geometry/grain";
import { inkColor } from "../../geometry/ink-color";

const tiles = new Map<string, HTMLCanvasElement[]>();

/** The points of the paper each step of darkness blackens, in this color. */
function tilesOf(doc: Document, color: string): HTMLCanvasElement[] {
	let t = tiles.get(color);
	if (t) return t;
	const at = tooth();
	const probe = doc.createElement("canvas").getContext("2d", { willReadFrequently: true });
	let rgb = [30, 30, 30];
	if (probe) {
		probe.fillStyle = color;
		probe.fillRect(0, 0, 1, 1);
		rgb = Array.from(probe.getImageData(0, 0, 1, 1).data);
	}
	t = Array.from({ length: LEVELS }, (_x, step) => {
		const c = doc.createElement("canvas");
		c.width = c.height = TILE;
		const g = c.getContext("2d");
		if (!g) return c;
		const data = g.createImageData(TILE, TILE);
		for (let i = 0; i < at.length; i++) {
			if (at[i] !== step) continue;
			data.data[i * 4] = rgb[0]!;
			data.data[i * 4 + 1] = rgb[1]!;
			data.data[i * 4 + 2] = rgb[2]!;
			data.data[i * 4 + 3] = 255;
		}
		g.putImageData(data, 0, 0);
		return c;
	});
	// A few colors at a time: a color picker dragged around must not fill the memory.
	if (tiles.size > 16) tiles.delete(tiles.keys().next().value!);
	tiles.set(color, t);
	return t;
}

const shapes = new WeakMap<Stroke, Path2D[]>();
function shapesOf(s: Stroke): Path2D[] {
	let p = shapes.get(s);
	if (!p) shapes.set(s, (p = strokeGrain(s).map((rings) => new Path2D(areaPath(rings)))));
	return p;
}

/** Fills a stroke; the canvas is set to its stored units. `scale`: canvas pixels per stored unit. */
export function fillGrain(g: CanvasRenderingContext2D, s: Stroke, dark: boolean, scale: number): void {
	const alpha = g.globalAlpha;
	const color = inkColor(s.color, dark);
	const grain = s.grain!;
	if (grain * scale < 0.6) {
		// Points smaller than a pixel would only shimmer: about their shade instead, in two steps (also
		// quicker: this is how a slow screen shows the sheet while it moves).
		g.fillStyle = color;
		for (const [step, part] of [[0, 0.3], [3, 0.45]] as const) {
			g.globalAlpha = alpha * part;
			g.fill(shapesOf(s)[step]!, "nonzero");
		}
		g.globalAlpha = alpha;
		return;
	}
	const t = tilesOf(g.canvas.ownerDocument, color);
	const smooth = g.imageSmoothingEnabled;
	g.imageSmoothingEnabled = grain * scale > 3;
	shapesOf(s).forEach((path, step) => {
		if (!strokeGrain(s)[step]!.length) return;
		const pattern = g.createPattern(t[step]!, "repeat");
		if (!pattern) return;
		pattern.setTransform(new DOMMatrix([grain, 0, 0, grain, s.pts[0] ?? 0, s.pts[1] ?? 0]));
		g.fillStyle = pattern;
		g.fill(path, "nonzero");
	});
	g.imageSmoothingEnabled = smooth;
}

const urls = new Map<string, string[]>();
let made = 0;

/** The stroke's drawing in an SVG: a group kept and changed in place while the pen moves. */
export class GrainSvg {
	readonly el: SVGGElement;
	private readonly patterns: SVGPatternElement[] = [];
	private readonly paths: SVGPathElement[] = [];
	private color = "";

	constructor(parent: Element) {
		this.el = parent.createSvg("g", { cls: "opc-ink-grain" });
		const id = `opc-grain-${++made}`;
		for (let step = 0; step < LEVELS; step++) {
			const pattern = this.el.createSvg("pattern", { attr: { id: `${id}-${step}`, patternUnits: "userSpaceOnUse", width: TILE, height: TILE } });
			pattern.createSvg("image", { attr: { width: TILE, height: TILE } });
			this.patterns.push(pattern);
			this.paths.push(this.el.createSvg("path", { attr: { fill: `url(#${id}-${step})` } }));
		}
	}

	set(areas: number[][][], color: string, grain: number, x: number, y: number): void {
		if (color !== this.color) {
			this.color = color;
			let u = urls.get(color);
			if (!u) {
				if (urls.size > 16) urls.delete(urls.keys().next().value!);
				urls.set(color, (u = tilesOf(this.el.ownerDocument, color).map((c) => c.toDataURL())));
			}
			this.patterns.forEach((p, i) => p.firstElementChild!.setAttribute("href", u[i]!));
			// The default near-black turns light in dark themes (styles.css).
			this.el.classList.toggle("is-default-ink", color.toLowerCase() === "#1e1e1e");
		}
		this.patterns.forEach((p) => p.setAttribute("patternTransform", `translate(${x} ${y}) scale(${grain})`));
		this.paths.forEach((p, i) => p.setAttribute("d", areaPath(areas[i] ?? [])));
	}

	stroke(s: Stroke): void {
		this.set(strokeGrain(s), s.color, s.grain!, s.pts[0] ?? 0, s.pts[1] ?? 0);
	}
}

/** The stroke for a drawing saved as a file: its shades, without the points. */
export function grainShades(s: Stroke): string {
	return strokeGrain(s).map((rings, step) => (rings.length ? `<path d="${areaPath(rings)}" fill="${s.color.replace(/[&<>"]/g, "")}" fill-opacity="${Math.round(stepAlpha(step) * 1000) / 1000}"/>` : "")).join("");
}

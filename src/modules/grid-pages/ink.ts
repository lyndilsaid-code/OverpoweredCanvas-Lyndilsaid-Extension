/**
 * Handwriting on the sheets of Grid pages: drawings (ink carriers) on a private page of the canvas
 * (pages/api.ts), placed in px of the sheets, drawn here over the grids at any zoom. Ink written
 * on a card of a grid is that card's own and is drawn by its grid.
 */
import type { ModuleContext } from "../../core/module";
import type { Stroke } from "../../data/schema";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { carrierFrame, type Frame } from "../drawing/carriers";
import type { InkSpace } from "../drawing/api";
import { GrainSvg } from "../drawing/grain";
import { strokeD } from "../drawing/render";
import { typedSvg } from "../drawing/typed";
import type { Box } from "./layout";

const SVG = "http://www.w3.org/2000/svg";

interface Drawn {
	el: SVGGElement;
	strokes: readonly Stroke[];
	frame: Frame;
	box: Box;
}

export class SheetInk {
	readonly svg: SVGSVGElement;
	private readonly root: SVGGElement;
	private readonly clip: SVGClipPathElement;
	private readonly drawn = new Map<string, Drawn>();

	constructor(
		parent: HTMLElement,
		private readonly ctx: ModuleContext<object>,
		private readonly canvas: CanvasLike,
		/** The private page of what is shown: the sheets, or the whole map. */
		private readonly page: () => string,
	) {
		const doc = parent.ownerDocument;
		this.svg = doc.createElementNS(SVG, "svg");
		this.svg.classList.add("opc-gp-ink");
		this.clip = doc.createElementNS(SVG, "clipPath");
		this.clip.id = `opc-gp-sheets-${Math.random().toString(36).slice(2)}`;
		this.root = doc.createElementNS(SVG, "g");
		this.svg.append(this.clip, this.root);
		parent.appendChild(this.svg);
	}

	carriers(): CanvasNodeLike[] {
		return [...this.canvas.nodes.values()].filter((n) => {
			const x = this.ctx.data.node(n).get();
			return x.kind === "ink" && x.page === this.page();
		});
	}

	/** Draws what changed since the last time. */
	draw(): void {
		const left = new Set(this.drawn.keys());
		for (const n of this.carriers()) {
			left.delete(n.id);
			const extra = this.ctx.data.node(n).get();
			const strokes = extra.strokes ?? [];
			let d = this.drawn.get(n.id);
			if (!d || d.strokes !== strokes) {
				d?.el.remove();
				const el = this.svg.ownerDocument.createElementNS(SVG, "g");
				el.dataset.id = n.id;
				for (const s of strokes) {
					if (s.grain) {
						new GrainSvg(el).stroke(s);
						continue;
					}
					if (s.typed) {
						const words = typedSvg(this.svg.ownerDocument, s);
						if (s.color.toLowerCase() === "#1e1e1e") words.classList.add("is-default-ink");
						el.appendChild(words);
						continue;
					}
					const path = this.svg.ownerDocument.createElementNS(SVG, "path");
					path.setAttribute("d", strokeD(s));
					path.setAttribute("fill", s.color);
					if (s.color.toLowerCase() === "#1e1e1e") path.classList.add("is-default-ink");
					path.style.opacity = String(s.opacity ?? (s.tool === "highlighter" ? 0.35 : s.tool === "pencil" ? 0.85 : 1));
					el.appendChild(path);
				}
				this.root.appendChild(el);
				d = { el, strokes, frame: { x: 0, y: 0 }, box: { x: 0, y: 0, w: 0, h: 0 } };
				this.drawn.set(n.id, d);
			}
			d.frame = carrierFrame(n, extra);
			d.box = { x: n.x, y: n.y, w: n.width, h: n.height };
		}
		for (const id of left) {
			this.drawn.get(id)?.el.remove();
			this.drawn.delete(id);
		}
	}

	boxes(): Box[] {
		return [...this.drawn.values()].map((d) => d.box);
	}

	/** At the camera's place: `sheets` are what shows it (screen px), null for everywhere. */
	place(cam: { x: number; y: number }, z: number, view: { w: number; h: number }, sheets: readonly Box[] | null): void {
		for (const d of this.drawn.values()) {
			const x = (d.box.x - cam.x) * z;
			const y = (d.box.y - cam.y) * z;
			const off = x > view.w || y > view.h || x + d.box.w * z < 0 || y + d.box.h * z < 0;
			d.el.style.display = off ? "none" : "";
			if (off) continue;
			const m = z * (d.frame.s ?? 1);
			d.el.setAttribute("transform", `matrix(${m} 0 0 ${m} ${(d.frame.x - cam.x) * z} ${(d.frame.y - cam.y) * z})`);
		}
		this.clip.replaceChildren(
			...(sheets ?? []).map((s) => {
				const r = this.svg.ownerDocument.createElementNS(SVG, "rect");
				for (const [k, v] of [["x", s.x], ["y", s.y], ["width", s.w], ["height", s.h]] as const) r.setAttribute(k, String(v));
				return r;
			}),
		);
		if (sheets) this.root.setAttribute("clip-path", `url(#${this.clip.id})`);
		else this.root.removeAttribute("clip-path");
	}

	element(): SVGSVGElement {
		return this.svg;
	}

	/** The pen's units on the sheets: px of the page. */
	space(): InkSpace {
		return {
			deep: () => true,
			frameOf: (node, extra) => carrierFrame(node, extra),
			near: (box, margin) => this.carriers().filter((n) => n.x <= box.maxX + margin && n.y <= box.maxY + margin && n.x + n.width >= box.minX - margin && n.y + n.height >= box.minY - margin),
			place: (fit) => ({ box: fit.box, extra: { inkScale: fit.extra.inkScale, inkOffset: fit.extra.inkOffset, inkFrame: undefined, inkAt: undefined } }),
			toBoard: (p) => p,
		};
	}
}

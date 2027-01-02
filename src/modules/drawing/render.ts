/** Draws the strokes of an ink carrier card as SVG paths under its node element. */
import type { OpcNode, Stroke } from "../../data/schema";
import { strokePath, unpack } from "../../geometry/ink";
import type { CanvasNodeLike } from "../../internals/types";
import { carrierFrame } from "./carriers";
import { GrainSvg } from "./grain";
import { typedSvg } from "./typed";

const grains = new WeakMap<Element, { svg: GrainSvg; of?: Stroke }>();
const pathCache = new WeakMap<Stroke, string>();

export function strokeD(s: Stroke): string {
	let d = pathCache.get(s);
	if (d === undefined) {
		d = strokePath(unpack(s.pts, s.tilt), s.tool, s.size, s.smoothing, s.uniform, s.dash);
		pathCache.set(s, d);
	}
	return d;
}

/**
 * Draws the strokes. `view` is the card size the strokes were laid out for: while the card is
 * being resized it differs from the card, and the drawing stretches to fill the new box.
 */
export function renderInk(node: CanvasNodeLike, strokes: Stroke[] | undefined, selected: ReadonlySet<string>, onPointerDown: (evt: PointerEvent) => void, view?: { width: number; height: number }, scaled?: Pick<OpcNode, "inkScale" | "inkOffset" | "inkFrame">): void {
	let svg = node.nodeEl.querySelector<SVGSVGElement>(":scope > svg.opc-ink");
	if (!strokes) {
		svg?.remove();
		node.nodeEl.removeAttribute("data-opc-kind");
		return;
	}
	node.nodeEl.setAttribute("data-opc-kind", "ink");
	if (!svg) {
		svg = createSvg("svg");
		svg.classList.add("opc-ink");
		svg.addEventListener("pointerdown", onPointerDown);
		node.nodeEl.insertBefore(svg, node.nodeEl.firstChild);
	}
	svg.setAttribute("width", String(node.width));
	svg.setAttribute("height", String(node.height));
	// Ink drawn at another zoom: its stored units are `inkScale` board units, from `inkOffset`
	// (in a nested frame of the Infinite paper: placed on the board as closely as it can be).
	const f = scaled?.inkFrame ? carrierFrame(node, scaled) : null;
	const k = f ? (f.s ?? 1) : (scaled?.inkScale ?? 1);
	const off: [number, number] = f ? [f.x - node.x, f.y - node.y] : (scaled?.inkOffset ?? [0, 0]);
	svg.setAttribute("viewBox", `${-off[0] / k} ${-off[1] / k} ${(view?.width ?? node.width) / k} ${(view?.height ?? node.height) / k}`);
	svg.setAttribute("preserveAspectRatio", "none");
	const existing = new Map<string, SVGElement>();
	for (const p of Array.from(svg.children) as SVGElement[]) existing.set(p.dataset.id ?? "", p);
	const keep = new Set<string>();
	strokes.forEach((s, i) => {
		keep.add(s.id);
		let path = existing.get(s.id);
		if (path && (!!s.grain !== grains.has(path) || !!s.typed !== path.classList.contains("opc-ink-typed") || (s.typed && !!s.typed.math !== (path.tagName === "g")))) {
			path.remove();
			path = undefined;
		}
		if (!path) {
			if (s.typed) path = typedSvg(svg.ownerDocument, s);
			else if (s.grain) {
				const grain = new GrainSvg(svg);
				path = grain.el;
				grains.set(path, { svg: grain });
			} else path = createSvg("path");
			path.dataset.id = s.id;
		}
		// Keep document order = stroke order.
		if (svg.children[i] !== path) svg.insertBefore(path, svg.children[i] ?? null);
		const grain = grains.get(path);
		if (grain) {
			if (grain.of !== s) grain.svg.stroke(s);
			grain.of = s;
			path.style.opacity = String(s.opacity ?? 1);
			path.querySelectorAll("path").forEach((p) => {
				p.classList.toggle("is-selected", selected.has(s.id));
				p.classList.toggle("is-locked", !!s.locked);
			});
			return;
		}
		if (s.typed) {
			typedSvg(svg.ownerDocument, s, path);
			path.style.opacity = String(s.opacity ?? 1);
			path.classList.toggle("is-selected", selected.has(s.id));
			path.classList.toggle("is-locked", !!s.locked);
			return;
		}
		const d = strokeD(s);
		if (path.getAttribute("d") !== d) path.setAttribute("d", d);
		path.setAttribute("fill", s.color);
		path.style.opacity = String(s.opacity ?? (s.tool === "highlighter" ? 0.35 : s.tool === "pencil" ? 0.85 : 1));
		path.classList.toggle("is-highlighter", s.tool === "highlighter");
		path.classList.toggle("is-selected", selected.has(s.id));
		path.classList.toggle("is-locked", !!s.locked);
	});
	for (const [id, el] of existing) if (!keep.has(id)) el.remove();
}

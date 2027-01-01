/**
 * Handwriting shown as typed words (`Stroke.typed`): one "stroke" whose points are only the corners
 * of the words' box, so that moving, scaling, the lasso, pages and undo treat it as any other. The
 * handwriting is kept inside it, and comes back where the words are then.
 */
import type { Point, Stroke } from "../../data/schema";
import { layoutMath, parseMath, type MathBox } from "../../geometry/math";
import caveat from "../../assets/fonts/caveat.woff2";
import kalam from "../../assets/fonts/kalam.woff2";
import patrick from "../../assets/fonts/patrick-hand.woff2";

/** The fonts offered: the hand-like ones come with the plugin, so they look the same on every device. */
export const TYPED_FONTS: { id: string; css: string; hand?: string }[] = [
	{ id: "hand", css: '"OPC Patrick Hand", "Comic Sans MS", casual, cursive', hand: "OPC Patrick Hand" },
	{ id: "marker", css: '"OPC Kalam", "Comic Sans MS", casual, cursive', hand: "OPC Kalam" },
	{ id: "script", css: '"OPC Caveat", "Dancing Script", cursive', hand: "OPC Caveat" },
	{ id: "clean", css: "Inter, Roboto, system-ui, -apple-system, sans-serif" },
	{ id: "book", css: 'Georgia, "Noto Serif", serif' },
	{ id: "typewriter", css: '"Courier New", "Roboto Mono", monospace' },
];

/** Where the words stand in their box, whose height is the size of the font. */
export const BASE = 0.78;

export const fontCss = (font: string): string => TYPED_FONTS.find((f) => f.id === font)?.css ?? `"${font.replace(/["\\]/g, "")}", sans-serif`;
const fontOf = (font: string, bold: boolean | undefined, px: number, italic = false) => `${italic ? "italic " : ""}${bold ? "bold " : ""}${px}px ${fontCss(font)}`;

const SOURCES: Record<string, string> = { "OPC Patrick Hand": patrick, "OPC Kalam": kalam, "OPC Caveat": caveat };
const ready = new WeakMap<Document, Promise<void>>();
/** Called once the fonts of a window are ready: words drawn on a canvas before that had another font. */
export const onTypedFonts = new Set<() => void>();

/** Gets the plugin's own fonts ready in a window; resolves once they can be drawn with. */
export function loadTypedFonts(doc: Document): Promise<void> {
	let p = ready.get(doc);
	if (!p) {
		const Face = (doc.defaultView as (Window & { FontFace?: typeof FontFace }) | null)?.FontFace;
		p = !Face
			? Promise.resolve()
			: Promise.all(
					Object.entries(SOURCES).map(async ([name, data]) => {
						const face = new Face(name, Uint8Array.from(atob(data), (c) => c.charCodeAt(0)).buffer);
						await face.load();
						(doc.fonts as unknown as { add(f: FontFace): void }).add(face);
					}),
				).then(
					() => onTypedFonts.forEach((f) => f()),
					// A device that refuses them shows the next font of the list.
					() => undefined,
				);
		ready.set(doc, p);
	}
	return p;
}

let ruler: CanvasRenderingContext2D | null = null;
/** How wide words are, for a font one unit high. */
export function typedWidth(text: string, font: string, bold?: boolean, italic?: boolean): number {
	ruler ??= createEl("canvas").getContext("2d");
	if (!ruler) return text.length * 0.5;
	ruler.font = fontOf(font, bold, 100, italic);
	return ruler.measureText(text).width / 100;
}

const laid = new Map<string, MathBox>();
onTypedFonts.add(() => laid.clear());
/** Letters of a formula lean, except in the hand-like fonts, where a slanted copy looks wrong. */
const leans = (font: string, italic: boolean) => italic && !TYPED_FONTS.find((f) => f.id === font)?.hand;

/** A formula laid out in a font, one unit high. */
export function typedMath(text: string, font: string, bold?: boolean): MathBox {
	const key = `${font}|${bold ? 1 : 0}|${text}`;
	let box = laid.get(key);
	if (!box) {
		if (laid.size > 500) laid.clear();
		box = layoutMath(parseMath(text), (v, italic) => typedWidth(v, font, bold, leans(font, italic)));
		laid.set(key, box);
	}
	return box;
}

export interface TypedBox {
	x0: number;
	y0: number;
	x1: number;
	y1: number;
}

/** The box of typed words, stored units. */
export function typedBox(s: Stroke): TypedBox {
	let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
	for (let i = 0; i + 1 < s.pts.length; i += 3) {
		x0 = Math.min(x0, s.pts[i]!);
		x1 = Math.max(x1, s.pts[i]!);
		y0 = Math.min(y0, s.pts[i + 1]!);
		y1 = Math.max(y1, s.pts[i + 1]!);
	}
	return { x0, y0, x1, y1 };
}

/** The points of a box: its corners and its middle line, so the eraser and the lasso find the words anywhere in it. */
export function boxPts(b: TypedBox): number[] {
	const r = (v: number) => Math.round(v * 10) / 10;
	const m = (b.y0 + b.y1) / 2;
	return [
		[b.x0, b.y0],
		[b.x1, b.y0],
		[b.x1, b.y1],
		[b.x0, b.y1],
		[b.x0, m],
		[b.x1, m],
	].flatMap(([x, y]) => [r(x!), r(y!), 0.5]);
}

/** Draws the words on a canvas set to the stroke's units. */
export function paintTyped(g: CanvasRenderingContext2D, s: Stroke): void {
	const t = s.typed;
	if (!t) return;
	const b = typedBox(s);
	const h = b.y1 - b.y0;
	if (!(h > 0) || !(b.x1 > b.x0)) return;
	g.save();
	if (t.math) {
		const m = typedMath(t.text, t.font, t.bold);
		const k = h / (m.up + m.down);
		g.translate(b.x0, b.y0 + m.up * k);
		g.scale((b.x1 - b.x0) / Math.max(1e-6, m.w), k);
		g.textBaseline = "alphabetic";
		g.textAlign = "left";
		g.lineCap = "round";
		g.lineJoin = "round";
		for (const p of m.pieces) {
			if ("line" in p) {
				g.beginPath();
				for (let i = 0; i + 1 < p.line.length; i += 2) g[i ? "lineTo" : "moveTo"](p.line[i]!, p.line[i + 1]!);
				g.lineWidth = p.w;
				g.strokeStyle = g.fillStyle;
				g.stroke();
				continue;
			}
			g.save();
			g.translate(p.x, p.y);
			g.scale(p.size / 100, p.size / 100);
			g.font = fontOf(t.font, t.bold, 100, leans(t.font, p.italic));
			g.fillText(p.text, 0, 0);
			g.restore();
		}
		g.restore();
		return;
	}
	// Drawn at a usual size and brought to the box: very small or very big fonts are drawn badly.
	g.translate(b.x0, b.y0 + h * BASE);
	g.font = fontOf(t.font, t.bold, 100);
	g.textBaseline = "alphabetic";
	g.textAlign = "left";
	const w = g.measureText(t.text).width;
	// The same width on every device, whatever font it has.
	g.scale((b.x1 - b.x0) / Math.max(1e-6, w), h / 100);
	g.fillText(t.text, 0, 0);
	g.restore();
}

/** The words as SVG text, in the stroke's units. */
export function typedAttrs(s: Stroke): Record<string, string> {
	const b = typedBox(s);
	const h = b.y1 - b.y0;
	return {
		x: String(b.x0),
		y: String(b.y0 + h * BASE),
		"font-size": String(h),
		"font-family": fontCss(s.typed!.font),
		"font-weight": s.typed!.bold ? "bold" : "normal",
		textLength: String(Math.max(0.01, b.x1 - b.x0)),
		lengthAdjust: "spacingAndGlyphs",
		"xml:space": "preserve",
		fill: s.color,
	};
}

const escaped = (v: string) => v.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** Typed words as SVG markup: a text, or for a formula its pieces. */
export function typedMarkup(s: Stroke): string {
	const t = s.typed!;
	const list = (a: Record<string, string>) => Object.entries(a).map(([k, v]) => `${k}="${escaped(v)}"`).join(" ");
	if (!t.math) return `<text ${list(typedAttrs(s))}>${escaped(t.text)}</text>`;
	const { attrs, parts } = mathSvg(s);
	return `<g ${list(attrs)}>${parts.map((p) => `<${p.tag} ${list(p.attrs)}>${escaped(p.text)}</${p.tag}>`).join("")}</g>`;
}

interface MathPart {
	tag: "text" | "polyline";
	attrs: Record<string, string>;
	text: string;
}
function mathSvg(s: Stroke): { attrs: Record<string, string>; parts: MathPart[] } {
	const t = s.typed!;
	const b = typedBox(s);
	const m = typedMath(t.text, t.font, t.bold);
	const k = Math.max(1e-6, (b.y1 - b.y0) / (m.up + m.down));
	// Laid out a hundred times larger: browsers draw very small fonts badly.
	const n = (v: number) => String(Math.round(v * 1000) / 10);
	return {
		attrs: { transform: `translate(${b.x0} ${b.y0 + m.up * k}) scale(${(b.x1 - b.x0) / Math.max(1e-6, m.w) / 100} ${k / 100})`, fill: s.color, stroke: "none", "font-family": fontCss(t.font), "font-weight": t.bold ? "bold" : "normal" },
		parts: m.pieces.map((p): MathPart =>
			"line" in p
				? { tag: "polyline", attrs: { points: p.line.map(n).join(" "), fill: "none", stroke: s.color, "stroke-width": n(p.w), "stroke-linecap": "round", "stroke-linejoin": "round" }, text: "" }
				: { tag: "text", attrs: { x: n(p.x), y: n(p.y), "font-size": n(p.size), "font-style": leans(t.font, p.italic) ? "italic" : "normal", "xml:space": "preserve" }, text: p.text },
		),
	};
}

/** Makes (or brings up to date) the SVG element of typed words. */
export function typedSvg(doc: Document, s: Stroke, el?: SVGElement): SVGElement {
	if (s.typed!.math) {
		const g = el?.tagName === "g" ? el : doc.createElementNS("http://www.w3.org/2000/svg", "g");
		const { attrs, parts } = mathSvg(s);
		for (const [k, v] of Object.entries(attrs)) if (g.getAttribute(k) !== v) g.setAttribute(k, v);
		const key = `${s.typed!.font}|${s.typed!.bold ? 1 : 0}|${s.color}|${s.typed!.text}|${doc.fonts?.status ?? ""}`;
		if (g.getAttribute("data-opc-math") !== key) {
			g.setAttribute("data-opc-math", key);
			g.replaceChildren(
				...parts.map((p) => {
					const e = doc.createElementNS("http://www.w3.org/2000/svg", p.tag);
					for (const [k, v] of Object.entries(p.attrs)) e.setAttribute(k, v);
					e.textContent = p.text;
					return e;
				}),
			);
		}
		g.classList.add("opc-ink-typed");
		void loadTypedFonts(doc);
		return g;
	}
	const text = el ?? doc.createElementNS("http://www.w3.org/2000/svg", "text");
	for (const [k, v] of Object.entries(typedAttrs(s))) if (text.getAttribute(k) !== v) text.setAttribute(k, v);
	if (text.textContent !== s.typed!.text) text.textContent = s.typed!.text;
	text.classList.add("opc-ink-typed");
	void loadTypedFonts(doc);
	return text;
}

const digits = (v: number) => Math.round(v * 10) / 10;

/** The handwriting behind typed words, where the words are now. */
export function writtenBehind(s: Stroke): Stroke[] {
	const t = s.typed;
	if (!t) return [s];
	const b = typedBox(s);
	const [ax, ay, bx, by] = t.at as [number, number, number, number];
	const kx = bx > ax ? (b.x1 - b.x0) / (bx - ax) : 1;
	const ky = by > ay ? (b.y1 - b.y0) / (by - ay) : 1;
	const k = Math.min(kx, ky);
	return t.was.map((w) => ({
		...w,
		size: Math.max(0.01, w.size * k),
		...(w.grain ? { grain: w.grain * k } : {}),
		pts: w.pts.map((v, i) => (i % 3 === 0 ? digits(b.x0 + (v - ax) * kx) : i % 3 === 1 ? digits(b.y0 + (v - ay) * ky) : v)),
	}));
}

const extent = (pts: number[]): number => {
	let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
	for (let i = 0; i + 1 < pts.length; i += 3) {
		x0 = Math.min(x0, pts[i]!);
		x1 = Math.max(x1, pts[i]!);
		y0 = Math.min(y0, pts[i + 1]!);
		y1 = Math.max(y1, pts[i + 1]!);
	}
	return Math.hypot(x1 - x0, y1 - y0);
};

/** Turned by `turn` and sized by `k` about its first point, then moved by `off`. */
function moved(s: Stroke, turn: number, k: number, off: Point): Stroke {
	const [x, y] = [s.pts[0] ?? 0, s.pts[1] ?? 0];
	const c = Math.cos(turn) * k;
	const n = Math.sin(turn) * k;
	const pts = s.pts.slice();
	for (let i = 0; i + 2 < pts.length; i += 3) {
		const [dx, dy] = [s.pts[i]! - x, s.pts[i + 1]! - y];
		pts[i] = digits(x + off[0] + dx * c - dy * n);
		pts[i + 1] = digits(y + off[1] + dx * n + dy * c);
	}
	return { ...s, pts, size: Math.max(0.01, Math.round(s.size * k * 100) / 100) };
}

/** A stroke as it was written, before it was neatened. */
export function unneat(s: Stroke): Stroke {
	const n = s.neat;
	if (!n) return s;
	const { neat: _drop, ...rest } = s;
	const now = extent(s.pts);
	const k = n.len > 0 && now > 0 ? now / n.len : 1;
	return moved(rest, n.turn, n.k, [n.off[0] * k, n.off[1] * k]);
}

/** Neatens a stroke: turned and sized about its first point, then moved. The way back is kept, to how it was first written. */
export function neaten(s: Stroke, turn: number, k: number, off: Point): Stroke {
	const first = unneat(s);
	const { neat: was, ...rest } = s;
	const next = moved(rest, turn, k, off);
	const back: Point = [(first.pts[0] ?? 0) - (next.pts[0] ?? 0), (first.pts[1] ?? 0) - (next.pts[1] ?? 0)];
	return { ...next, neat: { turn: (was?.turn ?? 0) - turn, k: (was?.k ?? 1) / k, off: [digits(back[0]), digits(back[1])], len: digits(extent(next.pts)) } };
}

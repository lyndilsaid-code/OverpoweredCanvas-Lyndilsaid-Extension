/**
 * A card as the board shows it, for the 3D blocks (26 Dec): the card is rendered once, out of sight,
 * and read piece by piece (words with their font and color, highlights, word marks, bullets, table
 * lines); the pieces are then painted at any size on the pictures the graphics card needs. The whole
 * text is always there: a text longer than its card is painted smaller, never cut.
 */
import { Component } from "obsidian";
import type { CanvasNodeLike } from "../../internals/types";
import { nodeText } from "../canvas-markdown/structure";
import type { CardFaces } from "../presentation/card-face";

interface Word {
	text: string;
	x: number;
	y: number;
	font: string;
	/** null: the block's own writing color. */
	color: string | null;
}
interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
	fill: string;
	/** Corner radius. */
	r: number;
}
export interface Sheet {
	w: number;
	h: number;
	boxes: Box[];
	words: Word[];
	/** Lines over the words: borders of marks and tables, underlines, strikes. */
	lines: Box[];
	/** Rounded frames (word marks all round). */
	frames: (Box & { line: number })[];
}

const clear = (c: string) => !c || c === "transparent" || /,\s*0\)$/.test(c) || /\/\s*0\)$/.test(c);
const SKIP = "svg, img, video, iframe, button, .copy-code-button, .collapse-indicator, .heading-collapse-indicator, mjx-container";

/** Reads what `root` shows. */
export function readSheet(root: HTMLElement): Sheet {
	const at = root.getBoundingClientRect();
	const doc = root.ownerDocument;
	const g = doc.createElement("canvas").getContext("2d")!;
	const base = getComputedStyle(root).color;
	const out: Sheet = { w: root.offsetWidth, h: root.offsetHeight, boxes: [], words: [], lines: [], frames: [] };
	const ascents = new Map<string, [number, number]>();
	const ascent = (font: string): [number, number] => {
		let a = ascents.get(font);
		if (!a) {
			g.font = font;
			const m = g.measureText("Hg");
			a = [m.fontBoundingBoxAscent ?? m.actualBoundingBoxAscent * 1.2, m.fontBoundingBoxDescent ?? m.actualBoundingBoxDescent * 1.2];
			ascents.set(font, a);
		}
		return a;
	};
	const range = doc.createRange();
	const put = (text: string, r: DOMRect, font: string, color: string | null) => {
		if (!r.width || !r.height) return;
		const [up, down] = ascent(font);
		out.words.push({ text, x: r.left - at.left, y: r.top - at.top + (r.height - up - down) / 2 + up, font, color });
	};
	type Deco = { under: string | null; strike: string | null };
	const visit = (el: Element, deco: Deco): void => {
		const css = getComputedStyle(el);
		if (css.display === "none" || css.visibility === "collapse") return;
		if (el.matches("mjx-container")) {
			// A formula is drawn by its own fonts: its text, where it stands.
			const r = el.getBoundingClientRect();
			const said = el.querySelector("mjx-assistive-mml")?.textContent?.replace(/\s+/g, "") ?? "";
			if (said) put(said, r, `${css.fontStyle} ${css.fontWeight} ${css.fontSize} ${css.fontFamily}`, null);
			return;
		}
		if (el.matches(SKIP)) return;
		const rects = css.display.startsWith("inline") ? [...el.getClientRects()] : [el.getBoundingClientRect()];
		const px = (v: string) => Number.parseFloat(v) || 0;
		if (el !== root) {
			const widths = [px(css.borderTopWidth), px(css.borderRightWidth), px(css.borderBottomWidth), px(css.borderLeftWidth)] as const;
			const colors = [css.borderTopColor, css.borderRightColor, css.borderBottomColor, css.borderLeftColor];
			for (const r of rects) {
				const [x, y] = [r.left - at.left, r.top - at.top];
				if (!clear(css.backgroundColor)) out.boxes.push({ x, y, w: r.width, h: r.height, fill: css.backgroundColor, r: px(css.borderTopLeftRadius) });
				const [t, rt, b, l] = widths;
				if (t && rt && b && l && px(css.borderTopLeftRadius)) out.frames.push({ x, y, w: r.width, h: r.height, fill: colors[0]!, r: px(css.borderTopLeftRadius), line: t });
				else {
					if (t) out.lines.push({ x, y, w: r.width, h: t, fill: colors[0]!, r: 0 });
					if (rt) out.lines.push({ x: x + r.width - rt, y, w: rt, h: r.height, fill: colors[1]!, r: 0 });
					if (b && css.borderBottomStyle === "double" && b >= 3) out.lines.push({ x, y: y + r.height - b, w: r.width, h: b / 3, fill: colors[2]!, r: 0 }, { x, y: y + r.height - b / 3, w: r.width, h: b / 3, fill: colors[2]!, r: 0 });
					else if (b) out.lines.push({ x, y: y + r.height - b, w: r.width, h: b, fill: colors[2]!, r: 0 });
					if (l) out.lines.push({ x, y, w: l, h: r.height, fill: colors[3]!, r: 0 });
				}
			}
		}
		const own = css.textDecorationLine;
		const ink = clear(css.textDecorationColor) ? css.color : css.textDecorationColor;
		const now: Deco = { under: own.includes("underline") ? ink : deco.under, strike: own.includes("line-through") ? ink : deco.strike };
		const font = `${css.fontStyle} ${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
		const size = px(css.fontSize);
		const color = css.color === base ? null : css.color;
		if (el.tagName === "LI" && css.listStyleType !== "none") {
			const first = doc.createRange();
			first.selectNodeContents(el);
			const r = [...first.getClientRects()].find((q) => q.width && q.height);
			if (r) {
				const rtl = css.direction === "rtl";
				if (el.parentElement?.tagName === "OL") {
					const n = `${(Number(el.parentElement.getAttribute("start")) || 1) + [...el.parentElement.children].indexOf(el)}.`;
					g.font = font;
					const w = g.measureText(n).width;
					put(n, new DOMRect(rtl ? r.right + size * 0.4 : r.left - size * 0.4 - w, r.top, w, r.height), font, color);
				} else {
					const d = size * 0.3;
					out.boxes.push({ x: (rtl ? r.right + size * 0.55 : r.left - size * 0.55 - d) - at.left, y: r.top - at.top + (Math.min(r.height, size * 1.4) - d) / 2, w: d, h: d, fill: "", r: d / 2 });
				}
			}
		}
		for (const n of Array.from(el.childNodes)) {
			if (n.nodeType === 1) {
				if ((n as Element).tagName === "INPUT") {
					const box = n as HTMLInputElement;
					const r = box.getBoundingClientRect();
					if (box.type === "checkbox" && r.width) {
						out.frames.push({ x: r.left - at.left, y: r.top - at.top, w: r.width, h: r.height, fill: "", r: 2, line: 1.5 });
						if (box.checked) out.boxes.push({ x: r.left - at.left + r.width * 0.25, y: r.top - at.top + r.height * 0.25, w: r.width / 2, h: r.height / 2, fill: "", r: 1 });
					}
				} else visit(n as Element, now);
				continue;
			}
			if (n.nodeType !== 3) continue;
			const { data } = n as Text;
			for (const m of data.matchAll(/\S+/g)) {
				range.setStart(n, m.index);
				range.setEnd(n, m.index + m[0].length);
				const rs = [...range.getClientRects()].filter((r) => r.width && r.height);
				if (rs.length === 1) put(m[0], rs[0]!, font, color);
				else if (rs.length) {
					// A word broken over lines: letter by letter.
					let i = m.index;
					for (const ch of m[0]) {
						range.setStart(n, i);
						range.setEnd(n, (i += ch.length));
						put(ch, range.getBoundingClientRect(), font, color);
					}
				}
			}
			if (!now.under && !now.strike) continue;
			range.selectNodeContents(n);
			for (const r of range.getClientRects()) {
				const t = Math.max(1, size / 14);
				const [x, y] = [r.left - at.left, r.top - at.top];
				if (now.under) out.lines.push({ x, y: y + r.height * 0.9, w: r.width, h: t, fill: now.under === base ? "" : now.under, r: 0 });
				if (now.strike) out.lines.push({ x, y: y + r.height * 0.55, w: r.width, h: t, fill: now.strike === base ? "" : now.strike, r: 0 });
			}
		}
	};
	visit(root, { under: null, strike: null });
	return out;
}

/** Paints a sheet whole and centered into a place; `ink`: the block's writing color. */
export function paintSheet(g: CanvasRenderingContext2D, s: Sheet, x: number, y: number, w: number, h: number, ink: string): void {
	const k = Math.min(w / s.w, h / Math.max(1, s.h));
	g.save();
	g.translate(x + (w - s.w * k) / 2, y + (h - s.h * k) / 2);
	g.scale(k, k);
	const box = (b: Box) => {
		g.fillStyle = b.fill || ink;
		if (!b.r) return g.fillRect(b.x, b.y, b.w, b.h);
		round(g, b);
		g.fill();
	};
	s.boxes.forEach(box);
	g.textBaseline = "alphabetic";
	g.textAlign = "left";
	g.direction = "ltr";
	for (const t of s.words) {
		g.fillStyle = t.color ?? ink;
		if (g.font !== t.font) g.font = t.font;
		g.fillText(t.text, t.x, t.y);
	}
	s.lines.forEach(box);
	for (const f of s.frames) {
		g.strokeStyle = f.fill || ink;
		g.lineWidth = f.line;
		round(g, { ...f, x: f.x + f.line / 2, y: f.y + f.line / 2, w: f.w - f.line, h: f.h - f.line });
		g.stroke();
	}
	g.restore();
}

function round(g: CanvasRenderingContext2D, b: Box): void {
	const r = Math.max(0, Math.min(b.r, b.w / 2, b.h / 2));
	g.beginPath();
	g.moveTo(b.x + r, b.y);
	g.arcTo(b.x + b.w, b.y, b.x + b.w, b.y + b.h, r);
	g.arcTo(b.x + b.w, b.y + b.h, b.x, b.y + b.h, r);
	g.arcTo(b.x, b.y + b.h, b.x, b.y, r);
	g.arcTo(b.x, b.y, b.x + b.w, b.y, r);
	g.closePath();
}

/** How many cards are rendered at the same time. */
const AT_ONCE = 6;

/** The sheets of a view's cards: each rendered when first asked for, then kept. */
export class SheetMaker {
	private readonly done = new Map<string, { sheet: Sheet; as: string }>();
	/** What is being made, and from what. */
	private readonly busy = new Map<string, string>();
	private readonly host: HTMLElement;
	private gone = false;

	constructor(
		private readonly faces: CardFaces,
		parent: HTMLElement,
		private readonly ready: () => void,
	) {
		this.host = parent.createDiv({ cls: "opc-3d-sheets", attr: { "aria-hidden": "true" } });
	}

	/** The card's sheet, or null while it is made (`ready` tells). `high`: its height as a share of its width. */
	of(node: CanvasNodeLike, natural: number, high: number): Sheet | null {
		const known = this.done.get(node.id);
		const as = `${natural}|${high}|${nodeText(node.getData())}|${this.faces.looksOf(node)}`;
		if (known?.as === as) return known.sheet;
		if (this.gone || this.busy.has(node.id) || this.busy.size >= AT_ONCE) return null;
		this.busy.set(node.id, as);
		const owner = new Component();
		owner.load();
		const card = this.host.createDiv({ cls: "opc-columns-card opc-3d-sheet", attr: { dir: "auto" } });
		const font = this.faces.canvasFontSize();
		card.setCssStyles({ width: `${natural}px`, fontSize: `${font}px` });
		const finish = () => {
			if (!this.gone) {
				// Longer than its card: laid out wider (so written smaller) until it is all there.
				for (let i = 0, w = natural; i < 4 && card.offsetHeight > w * high * 1.02; i++) {
					w *= Math.max(1.05, Math.sqrt(card.offsetHeight / (w * high)));
					card.style.width = `${w}px`;
				}
				this.done.set(node.id, { sheet: readSheet(card), as });
			}
			owner.unload();
			card.remove();
			this.busy.delete(node.id);
			if (!this.gone) this.ready();
		};
		const pending = this.faces.fill(card, node, { actual: false, font, canvasFont: font }, owner);
		// A frame later: what dresses the rendered text (word marks, right-to-left lines) is done too.
		const later = () => requestAnimationFrame(finish);
		if (pending) void pending.then(later, later);
		else later();
		return null;
	}

	destroy(): void {
		this.gone = true;
		this.done.clear();
		this.host.remove();
	}
}

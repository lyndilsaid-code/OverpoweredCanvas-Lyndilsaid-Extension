/** A PDF page drawn as flowing text (see reflow.ts): its words, and its figures cut from its picture. */
import { bodySize, figuresOf, flowBlocks, flowLoss, type Area, type FlowBlock, type FlowItem } from "./reflow";
import type { FlowTag } from "./reflow-order";

export interface FlowLook {
	/** Letters' size, px. */
	size: number;
	/** A CSS font family ("" the interface's serif). */
	font: string;
	lineHeight: number;
	/** Widest a line gets, in letters (0: the whole view). */
	width: number;
	justify: boolean;
}

/** The smallest and the largest letters, in px. */
export const FLOW_SIZES = [10, 100] as const;
export const FLOW_LOOK: FlowLook = { size: 18, font: "", lineHeight: 1.6, width: 70, justify: false };

/** A figure on the flowing page, and the part of the PDF page it shows. */
export interface FlowFigure {
	el: HTMLElement;
	area: Area;
}

/** What of the printed page its flowing text may not show (0: nothing). */
export interface FlowLoss {
	/** Words left out or said twice. */
	words: number;
	/** Letters the PDF does not say which they are. */
	strange: number;
	/** Pictures that are not among the figures. */
	pictures: number;
	/** Marks drawn nowhere. */
	marks: number;
}

export interface PageText {
	items: FlowItem[];
	page: { w: number; h: number };
	/** The page's picture, `k` px per point. */
	canvas: HTMLCanvasElement;
	k: number;
	/** Where pictures were painted on it (its px). */
	pictures: readonly Area[];
	/** What the PDF's own tags say of its words, if anything. */
	tags?: ReadonlyMap<number, FlowTag> | null;
	/** The PDF's own contents: its titles (`titleKey`) and how deep each is. */
	titles?: ReadonlyMap<string, number> | null;
}

interface Paint {
	color: string;
	back: string;
}

const DOT = 1.5;

/** The figures of the page, and the colors its words are written in. */
function look(p: PageText): { figures: Area[]; paints: Map<number, Paint>; paper: string } {
	const paints = new Map<number, Paint>();
	const [cols, rows] = [Math.max(1, Math.ceil(p.page.w / DOT)), Math.max(1, Math.ceil(p.page.h / DOT))];
	const small = createEl("canvas");
	small.width = cols;
	small.height = rows;
	const ctx = small.getContext("2d", { willReadFrequently: true });
	if (!ctx) return { figures: [], paints, paper: "#fff" };
	ctx.imageSmoothingQuality = "high";
	ctx.fillStyle = "#fff";
	ctx.fillRect(0, 0, cols, rows);
	ctx.drawImage(p.canvas, 0, 0, cols, rows);
	const { data } = ctx.getImageData(0, 0, cols, rows);
	small.width = small.height = 0;
	// The paper: the color most dots have.
	const count = new Map<number, number>();
	const code = (q: number) => ((data[q]! >> 3) << 10) | ((data[q + 1]! >> 3) << 5) | (data[q + 2]! >> 3);
	for (let q = 0; q < data.length; q += 4) count.set(code(q), (count.get(code(q)) ?? 0) + 1);
	const paperCode = [...count].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
	const paper = [(paperCode >> 10) * 8 + 4, ((paperCode >> 5) & 31) * 8 + 4, (paperCode & 31) * 8 + 4];
	const off = (q: number) => Math.max(Math.abs(data[q]! - paper[0]!), Math.abs(data[q + 1]! - paper[1]!), Math.abs(data[q + 2]! - paper[2]!));
	const ink = new Uint8Array(cols * rows);
	for (let q = 0; q < ink.length; q++) ink[q] = off(q * 4) > 22 ? 1 : 0;
	const fill = (to: Uint8Array, x0: number, y0: number, x1: number, y1: number) => {
		for (let y = Math.max(0, Math.floor(y0)); y < Math.min(rows, Math.ceil(y1)); y++) to.fill(1, y * cols + Math.max(0, Math.floor(x0)), Math.max(y * cols, y * cols + Math.min(cols, Math.ceil(x1))));
	};
	const text = new Uint8Array(cols * rows);
	const words = p.items.filter((it) => it.str.trim() && !it.turned);
	for (const it of words) fill(text, it.x / DOT - 1, (it.y - it.size) / DOT, (it.x + it.w) / DOT + 1, (it.y + it.size * 0.32) / DOT + 1);
	for (const b of p.pictures) {
		const [x, y, w, h] = [b.x / p.k / DOT, b.y / p.k / DOT, b.w / p.k / DOT, b.h / p.k / DOT];
		// (A picture as large as the page is its ground; small ones are signs in the text.)
		if (w < 12 || h < 12 || (w * h > cols * rows * 0.85 && words.length > 5)) continue;
		fill(ink, x, y, x + w, y + h);
	}
	const figures = figuresOf(ink, text, cols, rows, 14, 5).map((f) => {
		const [x, y] = [Math.max(0, f.x * DOT - 2), Math.max(0, f.y * DOT - 2)];
		return { x, y, w: Math.min(p.page.w, (f.x + f.w) * DOT + 2) - x, h: Math.min(p.page.h, (f.y + f.h) * DOT + 2) - y };
	});
	// The words' colors: what is farthest from the ground behind them, when it is a color.
	const css = (q: number) => `rgb(${data[q]},${data[q + 1]},${data[q + 2]})`;
	const vivid = (q: number) => Math.max(data[q]!, data[q + 1]!, data[q + 2]!) - Math.min(data[q]!, data[q + 1]!, data[q + 2]!);
	for (const it of words) {
		const back = new Map<number, { n: number; q: number }>();
		let best = -1;
		for (let y = Math.max(0, Math.floor((it.y - it.size * 0.8) / DOT)); y <= Math.min(rows - 1, Math.floor(it.y / DOT)); y++) for (let x = Math.max(0, Math.floor(it.x / DOT)); x <= Math.min(cols - 1, Math.floor((it.x + it.w) / DOT)); x++) {
			const q = (y * cols + x) * 4;
			const c = code(q);
			const b = back.get(c) ?? { n: 0, q };
			b.n++;
			back.set(c, b);
			if (best < 0 || data[q]! + data[q + 1]! + data[q + 2]! < data[best]! + data[best + 1]! + data[best + 2]!) best = q;
		}
		const ground = [...back.values()].reduce((a, b) => (b.n > a.n ? b : a), { n: 0, q: -1 });
		const marked = ground.q >= 0 && ground.n * 3 > [...back.values()].reduce((s, b) => s + b.n, 0) && off(ground.q) > 22 && vivid(ground.q) > 30;
		const colored = best >= 0 && vivid(best) > 70 && !marked;
		if (marked || colored) paints.set(it.i, { color: colored ? css(best) : "", back: marked ? css(ground.q) : "" });
	}
	return { figures, paints, paper: `rgb(${paper.map((v) => (v > 247 ? 255 : v)).join(",")})` };
}

/** The words over a figure take the size and the width they have in its picture. */
function fitWords(f: FlowFigure, items: ReadonlyMap<number, FlowItem>, spans: readonly HTMLElement[]): void {
	const k = f.el.clientWidth / f.area.w;
	const words = Array.from(f.el.querySelectorAll<HTMLElement>("span[data-idx]"));
	for (const s of words) s.style.fontSize = `${items.get(Number(s.dataset.idx))!.size * k}px`;
	const wide = words.map((s) => s.getBoundingClientRect().width);
	const zoom = f.el.getBoundingClientRect().width / Math.max(1, f.el.clientWidth) || 1;
	words.forEach((s, n) => {
		const it = items.get(Number(s.dataset.idx))!;
		const turn = it.turned ? "rotate(-90deg) " : "";
		if (wide[n]! > 0 && spans[it.i] === s) s.style.transform = `${turn}scaleX(${(it.w * k * zoom) / wide[n]!})`;
	});
}

/** The page's titles, paragraphs and figures. */
export function pageBlocks(p: PageText, body?: number) {
	const { figures: areas, paints, paper } = look(p);
	const blocks = flowBlocks(p.items, areas, p.page, body ?? bodySize(p.items), p.tags ?? null, p.titles ?? null);
	// Counted on what is really put on the page; a word that no block took goes at the end of it.
	const { missing, twice, strange } = flowLoss(p.items, blocks);
	if (missing.length) blocks.push({ kind: "text", level: 0, bullet: false, area: { x: 0, y: p.page.h, w: p.page.w, h: 0 }, parts: missing.map((i) => ({ i, gap: true, soft: false })) });
	return { areas, paints, paper, blocks, missing, twice, strange };
}

/**
 * Builds the page in `el`; answers one element per item of the page (its text in one node, as long
 * as the item's: places count letters in it).
 */
export function buildFlow(el: HTMLElement, p: PageText, total: number, n: number, body?: number): { spans: HTMLElement[]; figures: FlowFigure[]; blocks: FlowBlock[]; loss: FlowLoss } {
	const spans: HTMLElement[] = [];
	const { areas, paints, paper, blocks, missing, twice, strange } = pageBlocks(p, body);
	const wordy = p.items.filter((it) => it.str.trim()).length > 5;
	const lone = p.pictures.filter((b) => {
		const [x, y, w, h] = [b.x / p.k, b.y / p.k, b.w / p.k, b.h / p.k];
		const [r, d] = [Math.min(p.page.w, x + w), Math.min(p.page.h, y + h)];
		const [iw, ih] = [r - Math.max(0, x), d - Math.max(0, y)];
		// (Small ones are signs in the text, one as large as the page is its ground.)
		if (iw < 40 || ih < 40 || (wordy && iw * ih > p.page.w * p.page.h * 0.85)) return false;
		const seen = areas.reduce((s, a) => s + Math.max(0, Math.min(r, a.x + a.w) - Math.max(x, a.x)) * Math.max(0, Math.min(d, a.y + a.h) - Math.max(y, a.y)), 0);
		return seen < iw * ih * 0.5;
	}).length;
	const loss: FlowLoss = { words: missing.length + twice, strange, pictures: lone, marks: 0 };
	const byNumber = new Map(p.items.map((it) => [it.i, it]));
	const figures: FlowFigure[] = [];
	el.empty();
	el.createDiv({ cls: "opc-flow-number", text: String(n) });
	const word = (parent: HTMLElement, i: number, soft = false): HTMLElement => {
		const it = byNumber.get(i)!;
		const s = parent.createSpan({ attr: { "data-idx": String(i) } });
		s.appendChild(document.createTextNode(soft ? `${it.str.slice(0, -1)}\u00ad` : it.str));
		spans[i] = s;
		return s;
	};
	for (const b of blocks) {
		if (b.kind === "figure") {
			const f = el.createDiv({ cls: "opc-flow-figure" });
			const { x, y, w, h } = b.area;
			f.style.aspectRatio = `${w} / ${h}`;
			f.style.width = `${Math.round((w / p.page.w) * 1000) / 10}%`;
			f.style.setProperty("--opc-flow-w", `${Math.round(w * 1.6)}px`);
			const c = f.createEl("canvas");
			c.width = Math.max(1, Math.round(w * p.k));
			c.height = Math.max(1, Math.round(h * p.k));
			const pen = c.getContext("2d");
			pen?.drawImage(p.canvas, x * p.k, y * p.k, w * p.k, h * p.k, 0, 0, c.width, c.height);
			// The feet of the letters of a line just over it, or the heads of one under it.
			const own = new Set(b.parts.map((q) => q.i));
			if (pen) pen.fillStyle = paper;
			for (const it of p.items) if (!own.has(it.i) && it.str.trim() && it.x < x + w && it.x + it.w > x) {
				const [t, e] = [Math.max(0, it.y - it.size - y), Math.min(h, it.y + it.size * 0.3 - y)];
				if (e > t && e - t < it.size && (t === 0 || e === h)) pen?.fillRect((it.x - x) * p.k, t * p.k, it.w * p.k, (e - t) * p.k);
			}
			// Its words over it, unseen, to be picked and highlighted like the others.
			for (const part of b.parts) {
				const it = byNumber.get(part.i)!;
				const s = word(f, part.i);
				Object.assign(s.style, { left: `${((it.x - x) / w) * 100}%`, top: `${((it.y - it.size * 0.85 - y) / h) * 100}%` });
			}
			figures.push({ el: f, area: b.area });
			continue;
		}
		const tag = b.kind === "title" ? "div" : "p";
		const d = el.createEl(tag, { cls: `opc-flow-${b.kind}${b.bullet ? " is-bullet" : ""}`, attr: b.kind === "title" ? { "data-level": String(b.level), role: "heading", "aria-level": String(b.level) } : {} });
		d.toggleClass("is-dot", !!b.dot);
		d.toggleClass("is-caption", !!b.caption);
		d.toggleClass("is-from", !!b.from);
		d.toggleClass("is-on", !!b.on);
		if (b.kind === "text" && b.level) d.style.setProperty("--opc-flow-in", String(b.level));
		for (const part of b.parts) {
			if (part.gap) d.createSpan({ cls: "opc-flow-gap", text: " " });
			const s = word(d, part.i, part.soft);
			if (b.kind !== "title" && byNumber.get(part.i)!.bold) s.addClass("is-bold");
			if (byNumber.get(part.i)!.italic) s.addClass("is-italic");
			if (part.rise) s.addClass(part.rise > 0 ? "is-raised" : "is-lowered");
			const paint = paints.get(part.i);
			if (paint?.color) s.style.color = paint.color;
			if (paint?.back) s.style.background = paint.back;
		}
	}
	for (const f of figures) fitWords(f, byNumber, spans);
	// Items with nothing in them keep their number too.
	for (let i = 0; i < total; i++) if (!spans[i]) {
		const s = el.createSpan({ attr: { "data-idx": String(i) } });
		s.appendChild(document.createTextNode(""));
		spans[i] = s;
	}
	return { spans, figures, blocks, loss };
}

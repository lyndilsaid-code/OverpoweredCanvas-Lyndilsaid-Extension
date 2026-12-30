/** The indented table on the map's canvas, under the cards: cells, the frame of each mother's children, groups, titles. */
import type { TocLine } from "../../data/schema";
import type { ScreenRel } from "./camera";
import { WORLD } from "./layout";
import { TABLE_PALETTES, type Rect, type TableCell, type TableFrame, type TableOptions } from "./indent-table";

/** Colors chosen by hand: the card's cell, its children's cells, and the card's own color. */
export interface OwnColors {
	cell: string | null;
	kids: string | null;
	card: string | null;
	/** `card` is a background it was given: shown as it is, its text was chosen to be read on it. */
	solid?: boolean;
}

/** The strength options start at: what each kind of cell looked like there stays as it was. */
const START = 0.22;

/**
 * How strong a cell's color is (0–1) at strength `a`, for a kind of cell that has `at` where the
 * option starts: from nothing to full, with no part of the slider that changes nothing (30 Dec).
 */
export function strengthOf(a: number, at: number): number {
	return a <= START ? (a / START) * at : at + ((a - START) / (1 - START)) * (1 - at);
}

export interface TableColors {
	/** A cell's background (null: none) and how strong it is (0–1). */
	fill(id: string, mother: string, cell: TableCell): { css: string; a: number } | null;
	/** The outline round the children of `mother` (null: the line color). */
	frame(mother: string, cell: TableCell): string | null;
}

/** Two mothers one after the other in a column never have the same color, nor do a card and its children. */
export function cellColors(o: TableOptions, from: { own(id: string): OwnColors }): TableColors {
	const set = TABLE_PALETTES[o.palette];
	const a = o.strength / 100;
	const base = (c: TableCell): string | null => (o.paint === "mother" ? set[(c.mother + c.depth) % set.length]! : o.paint === "level" ? set[c.depth % set.length]! : null);
	return {
		fill: (id, mother, c) => {
			const own = from.own(id);
			const hand = own.cell ?? (mother === WORLD ? null : from.own(mother).kids);
			if (hand) return { css: hand, a: strengthOf(a, 0.45) };
			const css = o.paint === "card" ? own.card : base(c);
			if (!css) return null;
			// The card is the cell: always in color, and sisters in the same one (29 Dec), unless each card's own was asked for.
			if (o.look === "cell") return { css, a: o.paint === "card" && own.solid ? 1 : strengthOf(a, 0.3) };
			return o.tint ? { css, a } : null;
		},
		frame: (mother, c) => from.own(mother).kids ?? (o.paint === "card" ? from.own(mother).card : base(c)),
	};
}

export interface TableScene {
	ids: Iterable<string>;
	at(id: string): ScreenRel;
	cell(id: string): TableCell | undefined;
	frame(id: string): TableFrame | undefined;
	parent(id: string): string;
	kids(id: string): readonly string[];
	title(id: string): string;
	color: TableColors;
	options: TableOptions;
	theme: { paper: string; line: string; text: string; font: string };
}

const DASH: Record<TocLine, (w: number) => number[]> = { solid: () => [], dashed: (w) => [w * 3, w * 2], dotted: (w) => [w, w * 1.6] };

export function drawTable(g: CanvasRenderingContext2D, scr: { W: number; H: number }, s: TableScene): void {
	const o = s.options;
	const line = o.lineColor || s.theme.line;
	const down = o.flow === "down";
	/** The side of a cell its lines must leave free. */
	const thin = (r: Rect) => (down ? Math.min(r.w, r.h) : r.h);
	/** Lines get thinner with their cells, slower than they do, and never cover them: the levels stay told apart. */
	const px = (w: number, k: number, room: number) => Math.min(o.over ? Math.max(w * k, Math.min(1.5, w * k ** 0.75)) : w * Math.min(1.6, k ** 0.75), room * 0.14);
	const seen = (r: Rect) => r.x + r.w > 0 && r.y + r.h > 0 && r.x < scr.W && r.y < scr.H && r.h > 0.7 && r.w > 0.7;
	const on = (t: ScreenRel, r: Rect): Rect => ({ x: t.ox + t.k * r.x, y: t.oy + t.k * r.y, w: t.k * r.w, h: t.k * r.h });
	const paint = (r: Rect, c: { css: string; a: number } | null) => {
		if (!c || c.a <= 0) return;
		g.globalAlpha = c.a;
		g.fillStyle = c.css;
		g.fillRect(r.x, r.y, r.w, r.h);
		g.globalAlpha = 1;
	};
	const outline = (r: Rect, w: number, css: string, inset = 0, dash: number[] = []) => {
		if (w < 0.15) return;
		g.setLineDash(dash);
		g.lineWidth = w;
		g.strokeStyle = css;
		const i = inset + w / 2;
		g.strokeRect(r.x + i, r.y + i, Math.max(0.1, r.w - 2 * i), Math.max(0.1, r.h - 2 * i));
		g.setLineDash([]);
	};
	g.lineJoin = "miter";
	for (const id of s.ids) {
		const t = s.at(id);
		const cell = s.cell(id);
		if (!cell) continue;
		if (s.parent(id) === WORLD) {
			const r = on(t, cell);
			if (seen(r)) {
				paint(r, s.color.fill(id, WORLD, cell));
				outline(r, px(Math.max(o.line, 1), t.k, thin(r)), line);
			}
		}
		const f = s.frame(id);
		if (!f) continue;
		const box = on(t, f);
		if (!seen(box)) continue;
		const k = t.k * f.f;
		const kids = s.kids(id);
		const first = s.cell(kids[0]!)!;
		const own = s.color.frame(id, first) ?? line;
		if (thin(box) < 3) {
			// Too small for its cells: its color alone.
			paint(box, s.color.fill(kids[0]!, id, first) ?? { css: own, a: 0.3 });
			continue;
		}
		// The limit before and after one mother's children: half of it here, the other half with the next family.
		const half = o.gap * k * 0.2;
		if (half > 0.2) {
			const css = { css: s.theme.text, a: 0.85 };
			const h = Math.max(half, Math.min(0.75, o.gap * k * 0.4));
			for (const at of [f.span.from * t.k, f.span.to * t.k - h]) paint(down ? { x: t.ox + at, y: box.y, w: h, h: box.h } : { x: box.x, y: t.oy + at, w: box.w, h }, css);
		}
		// Lines are drawn on the cells' edges: never outside the family.
		g.save();
		g.beginPath();
		g.rect(box.x, box.y, box.w, box.h);
		g.clip();
		for (const kid of kids) {
			const c = s.cell(kid)!;
			const at = s.at(kid);
			if (!at) continue;
			const r = on(at, c);
			if (!seen(r)) continue;
			paint(r, s.color.fill(kid, id, c));
			outline(r, px(o.line, k, thin(r)), line, -px(o.line, k, thin(r)) / 2);
		}
		g.restore();
		for (const gr of f.groups) {
			const r = on(t, gr);
			if (!seen(r)) continue;
			const css = gr.of.color ? `rgb(${gr.of.color.map((v) => Math.round(v * 255)).join(",")})` : own;
			// A sub-group's outline is thinner than the one round it.
			const w = px(gr.of.width ?? Math.max(1.5, o.group * 0.72 ** gr.depth), k, thin(r));
			paint(r, { css, a: 0.07 });
			outline(r, w, css, 0, DASH[gr.of.line ?? "solid"](w));
		}
		const w = px(o.family, k, thin(box));
		if (f.strip) {
			// The bar has the title's color: one frame with two parts, not two cells.
			const bar = on(t, f.strip.bar);
			g.save();
			g.beginPath();
			g.rect(box.x, box.y, box.w, box.h);
			g.clip();
			for (const slot of f.strip.slots) {
				const r = on(t, slot);
				const c = s.cell(slot.id);
				if (!c || !seen(r)) continue;
				paint(r, s.color.fill(slot.id, id, c));
				outline(r, px(o.line, k, thin(r)), line, -px(o.line, k, thin(r)) / 2);
				// Toward its children's cell, in that cell's color.
				const kid = s.cell(s.kids(slot.id)[0] ?? "");
				const css = kid ? s.color.frame(slot.id, kid) : null;
				const tab = Math.min((down ? r.h : r.w) * 0.12, (o.family + 6) * k);
				if (css) paint(down ? { x: r.x + r.w * 0.12, y: r.y + r.h - w - tab, w: r.w * 0.76, h: tab } : { x: r.x + r.w - w - tab, y: r.y + r.h * 0.12, w: tab, h: r.h * 0.76 }, { css, a: 1 });
			}
			g.restore();
			paint(bar, { css: s.theme.paper, a: 1 });
			paint(bar, { css: own, a: 0.5 });
		}
		if (f.title > 0) {
			const h = t.k * f.title;
			const bar = { x: box.x, y: box.y, w: box.w, h };
			paint(bar, { css: s.theme.paper, a: 1 });
			paint(bar, { css: own, a: 0.5 });
			// Under the family's outline, which is drawn over the top of the title.
			const edge = o.family > 0 ? Math.min(h * 0.45, w + Math.min(3, w * 0.5)) : 0;
			const size = (h - edge) * 0.52;
			if (size >= 5) {
				g.save();
				g.beginPath();
				g.rect(bar.x, bar.y, bar.w, bar.h);
				g.clip();
				g.fillStyle = s.theme.text;
				g.font = `600 ${size}px ${s.theme.font}`;
				g.textBaseline = "middle";
				const pad = Math.max(w * 1.5, size * 0.5);
				g.fillText(cutText(g, s.title(id), bar.w - 2 * pad), bar.x + pad, bar.y + edge + (h - edge) / 2);
				g.restore();
			}
		}
		// The limit between two mothers' children: a line of paper, then the family's own color.
		if (o.family > 0) {
			const gap = Math.min(3, w * 0.5);
			outline(box, gap, s.theme.paper, 0);
			outline(box, w, own, gap);
		}
	}
}

function cutText(g: CanvasRenderingContext2D, text: string, room: number): string {
	if (g.measureText(text).width <= room) return text;
	let lo = 0;
	let hi = text.length;
	while (lo < hi) {
		const m = (lo + hi + 1) >> 1;
		if (g.measureText(`${text.slice(0, m)}…`).width <= room) lo = m;
		else hi = m - 1;
	}
	return lo ? `${text.slice(0, lo)}…` : "";
}

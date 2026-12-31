/**
 * Text that flows again (Lyndilsaid Extension, 29 Dec): a PDF page's text items put back into
 * titles, paragraphs and bullets, and what is not text (pictures, tables, drawings) into figures
 * that stand between the same paragraphs as on the page. Only a reading of the page: every item
 * keeps its number, so a place in the book is the same in both views and nothing is converted.
 */

import { inOrder, type FlowTag } from "./reflow-order";

/** A text item of the page, in PDF points from the page's top left. `y` is its baseline. */
export interface FlowItem {
	i: number;
	str: string;
	x: number;
	y: number;
	w: number;
	size: number;
	bold: boolean;
	italic?: boolean;
	/** Written sideways. */
	turned?: boolean;
}

export interface Area {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** One item in a block: `gap` a space goes before it, `soft` its last hyphen only breaks a word. */
export interface FlowPart {
	i: number;
	gap: boolean;
	soft: boolean;
	/** Small and raised (1) or lowered (-1) beside the words of its line. */
	rise?: 1 | -1;
}

export interface FlowBlock {
	kind: "title" | "text" | "edge" | "figure";
	/** Titles: 1 the largest. Text: how deep it is indented. */
	level: number;
	parts: FlowPart[];
	/** Starts with a bullet or a number: its lines hang under its words. */
	bullet: boolean;
	/** Where it is on the page. */
	area: Area;
	/** The first text of the page, in the middle of a sentence; the last, not over yet. */
	from?: boolean;
	on?: boolean;
}

interface Line {
	items: FlowItem[];
	x: number;
	r: number;
	y: number;
	size: number;
	bold: boolean;
	text: string;
}

const BULLET = /^\s*([•◦▪■□○●‣⁃–—\-*➢➔→✓❖\uf0b7\uf0a7\u200b]+(\s|$|\u200b)|\(?(\d{1,2}|[a-zA-Z]|[ivx]{1,4})[.)](\s|$))/;
const ENDS = /[.!?:;…]["”’»)]*\s*$/;

/** Lines as they are read: items one after the other on the same baseline. */
export function flowLines(items: readonly FlowItem[]): Line[] {
	const out: Line[] = [];
	let l: Line | null = null;
	for (const it of items) {
		const last: FlowItem | undefined = l?.items.at(-1);
		const blank = !it.str.trim();
		// A small raised or lowered item (a footnote's number) is still on the line.
		const same = l && last && !it.turned === !last.turned && Math.abs(it.y - l.y) <= Math.max(l.size, it.size) * 0.45 && it.x >= last.x - 1;
		if (!l || (!same && !blank)) {
			l = { items: [], x: it.x, r: it.x + it.w, y: it.y, size: it.size, bold: true, text: "" };
			out.push(l);
		}
		l.items.push(it);
		l.text += it.str;
		if (blank) continue;
		if (it.size > l.size) [l.size, l.y] = [it.size, it.y];
		l.x = Math.min(l.x, it.x);
		l.r = Math.max(l.r, it.x + it.w);
		if (!it.bold) l.bold = false;
	}
	return out;
}

/** The value most letters have. */
function commonest(values: readonly { v: number; n: number }[]): number {
	const by = new Map<number, number>();
	for (const { v, n } of values) by.set(v, (by.get(v) ?? 0) + n);
	let best = 0;
	let most = -1;
	for (const [v, n] of by) if (n > most) [best, most] = [v, n];
	return best;
}

const half = (v: number) => Math.round(v * 2) / 2;

/** The body text's size: what most letters of these items are written in. */
export function bodySize(items: readonly FlowItem[]): number {
	return commonest(items.map((it) => ({ v: half(it.size), n: it.str.trim().length }))) || 11;
}

export function flowBlocks(all: readonly FlowItem[], figures: readonly Area[], page: { w: number; h: number }, body = bodySize(all), tags: ReadonlyMap<number, FlowTag> | null = null): FlowBlock[] {
	const inside = (it: FlowItem, f: Area) => {
		const [cx, cy] = [it.x + it.w / 2, it.y - it.size * 0.35];
		return cx >= f.x && cx <= f.x + f.w && cy >= f.y && cy <= f.y + f.h;
	};
	const owner = new Map<number, number>();
	for (const it of all) {
		const f = figures.findIndex((a) => inside(it, a));
		if (f >= 0) owner.set(it.i, f);
	}
	const lines = flowLines(inOrder(all.filter((it) => !owner.has(it.i)), page.w, body));
	/** The paragraph the PDF says a line is in (none when its words are of several). */
	const tagOf = (l: Line): FlowTag | null => {
		const all = l.items.filter((it) => it.str.trim()).map((it) => tags?.get(it.i));
		return all[0] && all.every((t) => t?.block === all[0]!.block) ? all[0] : null;
	};
	// The usual step from a line to the next, as a share of the letters' size.
	const steps: { v: number; n: number }[] = [];
	for (let k = 1; k < lines.length; k++) {
		const [a, b] = [lines[k - 1]!, lines[k]!];
		const step = (b.y - a.y) / a.size;
		if (step > 0.8 && step < 2.6 && Math.abs(a.size - b.size) < 1) steps.push({ v: Math.round(step * 20) / 20, n: 1 });
	}
	const step = commonest(steps) || 1.25;
	const spans = columns(lines, page.w);
	const columnOf = (l: Line) => spans.find((c) => l.x >= c.x - 2 && l.x <= c.r) ?? { x: l.x, r: l.r };

	const blocks: (FlowBlock & { lines: Line[] })[] = [];
	for (const l of lines) {
		const b = blocks.at(-1);
		const before = b?.lines.at(-1);
		const [one, other] = [before && tagOf(before), tagOf(l)];
		let same = one && other ? one.block === other.block : null;
		if (same && before) {
			// A line ended by hand inside a paragraph stays ended.
			const c = columnOf(before);
			if (before.r < c.r - (c.r - c.x) * 0.25 && l.y > before.y && (ENDS.test(before.text) || BULLET.test(l.text))) same = false;
		}
		if (b && before && (same ?? goesOn(b.lines, before, l, columnOf(before), step, body))) b.lines.push(l);
		else blocks.push({ kind: "text", level: 0, parts: [], bullet: BULLET.test(l.text), area: { x: 0, y: 0, w: 0, h: 0 }, lines: [l] });
	}
	const sizes = [...new Set(blocks.filter((b) => b.lines[0]!.size > body * 1.12).map((b) => half(b.lines[0]!.size)))].sort((a, b) => b - a);
	for (const b of blocks) {
		const first = b.lines[0]!;
		const x = Math.min(...b.lines.map((l) => l.x));
		const top = first.y - first.size;
		b.area = { x, y: top, w: Math.max(...b.lines.map((l) => l.r)) - x, h: b.lines.at(-1)!.y + first.size * 0.25 - top };
		b.parts = partsOf(b.lines);
		const words = b.lines.map((l) => l.text).join(" ").trim();
		const short = words.length <= 160 && b.lines.length <= 3;
		const at = (first.y - first.size / 2) / page.h;
		const head = tagOf(first)?.head ?? 0;
		if (head && words.length <= 240 && /\p{L}/u.test(words)) [b.kind, b.level] = ["title", Math.min(3, head)];
		else if (short && words.length <= 90 && b.lines.length === 1 && (at < 0.055 || at > 0.945) && first.size <= body * 1.12) b.kind = "edge";
		else if (short && first.size > body * 1.12 && !/^[\W\d]*$/.test(words)) [b.kind, b.level] = ["title", Math.min(3, sizes.indexOf(half(first.size)) + 1)];
		else if (short && b.lines.every((l) => l.bold) && !b.bullet && !/[.;,]\s*$/.test(words) && words.length <= 100) [b.kind, b.level] = ["title", 3];
		else b.level = Math.max(0, Math.min(8, Math.round((x - columnOf(first).x) / (body * 1.8))));
	}
	const prose = blocks.filter((b) => b.kind === "text" && !b.bullet);
	const [top, end] = [prose[0], prose.at(-1)];
	if (top && blocks.find((b) => b.kind !== "edge") === top && /^\s*\p{Ll}/u.test(top.lines[0]!.text)) top.from = true;
	// (A short last line is a caption or a name, not a sentence that is cut.)
	if (end && blocks.filter((b) => b.kind !== "edge").at(-1) === end && !ENDS.test(end.lines.at(-1)!.text)) {
		const [l, c] = [end.lines.at(-1)!, columnOf(end.lines.at(-1)!)];
		if (l.r > c.r - (c.r - c.x) * 0.12) end.on = true;
	}
	const out: FlowBlock[] = blocks.map(({ lines: _, ...b }) => b);

	// Figures: with the text that is in them at its own place, else before the first block under them.
	figures.forEach((f, n) => {
		const mine = all.filter((it) => owner.get(it.i) === n);
		const fig: FlowBlock = { kind: "figure", level: 0, bullet: false, area: f, parts: mine.map((it) => ({ i: it.i, gap: false, soft: false })) };
		const text = out.filter((b) => b.kind !== "figure" && b.kind !== "edge");
		const beside = text.filter((b) => b.area.x < f.x + f.w && b.area.x + b.area.w > f.x);
		const among = beside.length ? beside : text;
		const middle = f.y + f.h / 2;
		const under = among.find((b) => b.area.y + Math.min(b.area.h, body) / 2 > middle);
		let at: number;
		if (mine.length > 2) {
			at = out.findIndex((b) => (b.parts[0]?.i ?? -1) > mine[0]!.i);
			if (at < 0) at = out.length;
		} else if (under) at = out.indexOf(under);
		else at = among.length ? out.indexOf(among.at(-1)!) + 1 : out.length;
		// Two in the same place: the higher one first.
		while (at > 0 && out[at - 1]!.kind === "figure" && mine.length <= 2 && out[at - 1]!.area.y > f.y) at--;
		out.splice(at, 0, fig);
	});
	return out;
}

/** The columns of the page: where lines begin again and again, and how far they reach. */
function columns(lines: readonly Line[], width: number): { x: number; r: number }[] {
	const long = lines.filter((l) => l.r - l.x > width * 0.2);
	if (!long.length) return [];
	const out: { x: number; r: number }[] = [];
	for (const l of [...long].sort((a, b) => a.x - b.x)) {
		const c = out.find((o) => l.x < o.r - width * 0.05);
		if (c) c.r = Math.max(c.r, l.r);
		else out.push({ x: l.x, r: l.r });
	}
	return out;
}

/** Whether line `l` belongs to the paragraph whose last line is `a`. */
function goesOn(lines: readonly Line[], a: Line, l: Line, col: { x: number; r: number }, step: number, body: number): boolean {
	const first = lines[0]!;
	if (l.items[0]!.turned || a.items[0]!.turned) return !!l.items[0]!.turned && !!a.items[0]!.turned;
	if (Math.abs(l.size - a.size) > Math.max(0.6, a.size * 0.08)) return false;
	if (BULLET.test(l.text)) return false;
	const big = a.size > body * 1.12;
	if (first.bold !== l.bold && !big && (first.bold ? lines.every((x) => x.bold) && ENDS.test(a.text) : false)) return false;
	const down = (l.y - a.y) / a.size;
	// Up again: the next column. The sentence goes on when it was not over.
	const over = down < 0 || down > 6;
	if (!over && down > Math.max(step * 1.32, step + 0.3)) return false;
	if (over) return !ENDS.test(a.text) && /^\s*[\p{Ll}]/u.test(l.text);
	if (big) return true;
	// A whole line in bold over a plain one: a title that stands by itself.
	if (a.bold && !l.bold && lines.every((x) => x.bold) && a.r < col.r - (col.r - col.x) * 0.12) return false;
	// The first line of a paragraph set in.
	const under = lines.length > 1 ? a.x : first.x;
	if (!BULLET.test(first.text) && l.x > under + a.size * 0.9 && lines.length > 1) return false;
	if (BULLET.test(first.text) && l.x < first.x - a.size * 0.5) return false;
	// The line before was cut short although the next word had room in it: its paragraph was over.
	const word = /^\s*\S+/.exec(l.text)?.[0].length ?? 1;
	const need = ((l.r - l.x) / Math.max(1, l.text.trim().length)) * (word + 1);
	return !(a.r + need * 1.15 < col.r && (ENDS.test(a.text) || a.r < col.r - (col.r - col.x) * 0.25));
}

function partsOf(lines: readonly Line[]): FlowPart[] {
	const out: FlowPart[] = [];
	lines.forEach((l, n) => {
		l.items.forEach((it, k) => {
			const last = k ? l.items[k - 1]! : lines[n - 1]?.items.at(-1);
			let gap = false;
			if (last && !/\s$/.test(last.str) && !/^\s/.test(it.str)) gap = k ? it.x - (last.x + last.w) > it.size * 0.16 : true;
			const prev = out.at(-1);
			// A word cut at the end of the line is whole again.
			if (gap && !k && prev && /\p{L}[-\u2010\u00ad]$/u.test(last!.str) && /^\p{Ll}/u.test(it.str)) [prev.soft, gap] = [true, false];
			const part: FlowPart = { i: it.i, gap, soft: false };
			// Only beside larger words: a line all small is a small line.
			if (it.str.trim() && it.size < l.size * 0.86) {
				const up = (l.y - it.y) / l.size;
				if (up > 0.14) part.rise = 1;
				else if (up < -0.06) part.rise = -1;
			}
			out.push(part);
		});
	});
	return out;
}

/**
 * The figures of a page, from its picture made small: `ink` says which dots are not paper, `text`
 * which are under words. What touches (or nearly) is one figure; lines and frames are not.
 * Sizes in dots.
 */
export function figuresOf(ink: Uint8Array, text: Uint8Array, cols: number, rows: number, least: number, reach: number): Area[] {
	const seen = new Uint8Array(cols * rows);
	const out: Area[] = [];
	const stack: number[] = [];
	for (let s = 0; s < ink.length; s++) {
		if (!ink[s] || text[s] || seen[s]) continue;
		let [x0, x1, y0, y1, dots] = [cols, 0, rows, 0, 0];
		seen[s] = 1;
		stack.push(s);
		const at: number[] = [];
		while (stack.length) {
			const q = stack.pop()!;
			const [x, y] = [q % cols, (q / cols) | 0];
			at.push(q);
			dots++;
			[x0, x1, y0, y1] = [Math.min(x0, x), Math.max(x1, x), Math.min(y0, y), Math.max(y1, y)];
			for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
				const [u, v] = [x + dx, y + dy];
				if (u < 0 || v < 0 || u >= cols || v >= rows) continue;
				const k = v * cols + u;
				if (!ink[k] || text[k] || seen[k]) continue;
				seen[k] = 1;
				stack.push(k);
			}
		}
		const [w, h] = [x1 - x0 + 1, y1 - y0 + 1];
		if (Math.min(w, h) < least) continue;
		let words = 0;
		for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) words += text[y * cols + x]!;
		const share = words / (w * h);
		// A frame round words, or a colored ground behind them: the words are what matters.
		const rim = at.filter((q) => {
			const [x, y] = [q % cols, (q / cols) | 0];
			return x - x0 < 3 || x1 - x < 3 || y - y0 < 3 || y1 - y < 3;
		}).length;
		if (share > 0.12 && rim > dots * 0.93) continue;
		if (share > 0.3 && dots + words > w * h * 0.8) continue;
		out.push({ x: x0, y: y0, w, h });
	}
	// One inside another, or over another, is part of it.
	for (let again = true; again; ) {
		again = false;
		for (let a = 0; a < out.length && !again; a++) for (let b = a + 1; b < out.length; b++) {
			const [p, q] = [out[a]!, out[b]!];
			if (p.x >= q.x + q.w || q.x >= p.x + p.w || p.y >= q.y + q.h || q.y >= p.y + p.h) continue;
			const [x, y] = [Math.min(p.x, q.x), Math.min(p.y, q.y)];
			out[a] = { x, y, w: Math.max(p.x + p.w, q.x + q.w) - x, h: Math.max(p.y + p.h, q.y + q.h) - y };
			out.splice(b, 1);
			again = true;
			break;
		}
	}
	return out.sort((a, b) => a.y - b.y || a.x - b.x);
}

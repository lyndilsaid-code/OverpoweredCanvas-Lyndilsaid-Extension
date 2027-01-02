/**
 * Words read from pictures, tables and scanned pages (Lyndilsaid Extension, 2 Jan). They live beside
 * the book ("Book.pdf.words.json"), by page, with their boxes in the PDF's own units; the PDF is never
 * changed. The reader adds them after the page's own text items, so highlights, underlines and arrows
 * tie to them as to any other word. For that the list of a page only ever grows: a word taken out
 * stays there, empty.
 */
import type { PdfViewport, TextItem } from "./pdf-page";

export const WORDS_SUFFIX = ".words.json";
export const wordsPath = (book: string): string => `${book}${WORDS_SUFFIX}`;

export type Rect = [number, number, number, number];
export interface OcrWord {
	text: string;
	/** x1, y1, x2, y2 in PDF units. */
	rect: Rect;
	/** Words with the same number, one after the other, stand on one line of one cell. */
	line: number;
	/** Corrected by hand: how long it was before (places made then end there). */
	was?: number;
}
/** A word found on a picture (px, y down), with how sure the reader is (0-100). */
export interface SeenWord {
	text: string;
	x: number;
	y: number;
	w: number;
	h: number;
	sure: number;
	/** The line the engine put it on. */
	row: string;
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** What can be used of a words file. */
export function readWords(raw: unknown): Map<number, OcrWord[]> {
	const out = new Map<number, OcrWord[]>();
	const pages = (raw as { pages?: unknown } | null)?.pages;
	if (!pages || typeof pages !== "object") return out;
	for (const [n, list] of Object.entries(pages)) {
		if (!/^[1-9]\d*$/.test(n) || !Array.isArray(list)) continue;
		// (One that can't be used keeps its place: those after it are known by their number.)
		out.set(Number(n), (list as Partial<OcrWord>[]).map((w): OcrWord => {
			const ok = w && typeof w.text === "string" && Array.isArray(w.rect) && w.rect.length === 4 && w.rect.every(num);
			return ok ? { text: w.text!, rect: w.rect as Rect, line: num(w.line) ? w.line : 0, ...(num(w.was) ? { was: w.was } : {}) } : { text: "", rect: [0, 0, 0, 0], line: -1 };
		}));
	}
	return out;
}

const SIGN = /^[+\-–−±<>≤≥=%&→←↑↓•*/]$/;

/** The words in the engine's table (TSV), without what the lines of a table leave behind. */
export function seenWords(tsv: string): SeenWord[] {
	const out: SeenWord[] = [];
	for (const l of tsv.split("\n")) {
		const c = l.split("\t");
		if (c[0] !== "5" || c.length < 12) continue;
		const [x, y, w, h, sure] = [6, 7, 8, 9, 10].map((i) => Number(c[i])) as [number, number, number, number, number];
		const all = c.slice(11).join(" ").trim();
		const text = all.replace(/^[|¦[\]{}_~"'`‘’“”]+(?=[\p{L}\p{N}])/u, (q) => (/["'‘’“”]$/.test(q) ? q.slice(-1) : "")).replace(/[|¦_~`]+$/u, "");
		if (!text || w < 2 || h < 2 || sure < 25) continue;
		if (!/[\p{L}\p{N}]/u.test(text) && !(SIGN.test(text) && sure > 70)) continue;
		out.push({ text, x, y, w, h, sure, row: c.slice(1, 5).join(".") });
	}
	// (A word is at times seen twice in one look: the surer one stays.)
	return out.filter((w, i) => !out.some((o, j) => (o.sure > w.sure || (o.sure === w.sure && j < i)) && same(o, w, 0.5)));
}

/** Do two words share this much of the smaller one? */
const same = (a: SeenWord, b: SeenWord, part = 0.2) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)) > Math.min(a.w * a.h, b.w * b.h) * part;

/** Two readings of one picture: the second only adds words where the first has none. */
export function joinSeen(a: readonly SeenWord[], b: readonly SeenWord[]): SeenWord[] {
	const more = b.filter((w) => w.sure >= 60 && !a.some((o) => same(o, w)));
	return [...a, ...more.map((w) => ({ ...w, row: `+${w.row}` }))];
}

interface Run {
	words: SeenWord[];
	x: number;
	y: number;
	r: number;
	b: number;
}

/**
 * The words in the order they are read, in lines: a line of the picture is cut where a cell ends, and
 * the lines of one cell (or column) come one after the other, so that marking a cell of two lines
 * never takes the words of the cell beside it.
 */
export function readingLines(seen: readonly SeenWord[]): SeenWord[][] {
	const rows = new Map<string, SeenWord[]>();
	for (const w of seen) rows.set(w.row, [...(rows.get(w.row) ?? []), w]);
	const runs: Run[] = [];
	for (const row of rows.values()) {
		row.sort((a, b) => a.x - b.x);
		const tall = row.map((w) => w.h).sort((a, b) => a - b)[row.length >> 1]!;
		let run: Run | null = null;
		for (const w of row) {
			if (!run || w.x - run.r > tall * 1.5) runs.push((run = { words: [], x: w.x, y: w.y, r: 0, b: 0 }));
			run.words.push(w);
			run.y = Math.min(run.y, w.y);
			run.r = Math.max(run.r, w.x + w.w);
			run.b = Math.max(run.b, w.y + w.h);
		}
	}
	// (A sign alone in a cell is most often a bit of its border.)
	const real = runs.filter((r) => r.words.some((w) => /[\p{L}\p{N}]/u.test(w.text)));
	const over = (a: Run, b: Run) => Math.min(a.r, b.r) - Math.max(a.x, b.x) > Math.min(a.r - a.x, b.r - b.x) * 0.3;
	const under = new Map<Run, Run[]>();
	const above = new Map<Run, Run[]>();
	for (const a of real) for (const b of real) {
		const h = Math.min(a.b - a.y, b.b - b.y);
		const gap = b.y - a.b;
		if (a === b || (b.y + b.b) / 2 <= a.b || gap > h * 0.9 || !over(a, b) || Math.max(a.b - a.y, b.b - b.y) > h * 1.8) continue;
		under.set(a, [...(under.get(a) ?? []), b]);
		above.set(b, [...(above.get(b) ?? []), a]);
	}
	const next = (a: Run): Run | null => {
		const u = under.get(a);
		return u?.length === 1 && above.get(u[0]!)?.length === 1 ? u[0]! : null;
	};
	const follows = new Set(real.map(next).filter((r) => r));
	const heads = real.filter((r) => !follows.has(r));
	// Cells side by side from left to right, rows from top to bottom.
	heads.sort((a, b) => a.y - b.y);
	const order: Run[] = [];
	while (heads.length) {
		const first = heads[0]!;
		const level = heads.filter((r) => r.y < (first.y + first.b) / 2);
		for (const r of level) heads.splice(heads.indexOf(r), 1);
		order.push(...level.sort((a, b) => a.x - b.x));
	}
	return order.flatMap((h) => {
		const out: SeenWord[][] = [];
		for (let r: Run | null = h; r; r = next(r)) out.push(r.words);
		return out;
	});
}

/** The new words of a reading, ready to be added to a page that has some: none where there is one already. */
export function addedWords(lines: readonly (readonly SeenWord[])[], toPdf: (x: number, y: number) => [number, number], has: readonly OcrWord[], own: readonly Rect[]): OcrWord[] {
	const taken = [...has.filter((w) => w.text).map((w) => w.rect), ...own];
	let line = has.reduce((m, w) => Math.max(m, w.line), 0);
	const out: OcrWord[] = [];
	for (const l of lines) {
		const fresh = l.flatMap((w): OcrWord[] => {
			const [[a, b], [c, d]] = [toPdf(w.x, w.y), toPdf(w.x + w.w, w.y + w.h)];
			const rect = [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)].map((v) => Math.round(v * 100) / 100) as Rect;
			const [x, y] = [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2];
			return taken.some((t) => x >= t[0] && x <= t[2] && y >= t[1] && y <= t[3]) ? [] : [{ text: w.text, rect, line: 0 }];
		});
		if (!fresh.length) continue;
		line++;
		out.push(...fresh.map((w) => ({ ...w, line })));
	}
	return out;
}

/** The font name the read words go by (no PDF font has it). */
export const OCR_FONT = "opc-ocr";

/** The words as text items of the page, to go after its own. */
export function wordItems(words: readonly OcrWord[], vp: Pick<PdfViewport, "scale" | "convertToViewportPoint" | "convertToPdfPoint">): TextItem[] {
	// (In the page as it is seen: a turned page has its words turned in the PDF's units.)
	const s = vp.scale;
	const boxes = words.map((w) => {
		const [[a, b], [c, d]] = [vp.convertToViewportPoint(w.rect[0], w.rect[1]), vp.convertToViewportPoint(w.rect[2], w.rect[3])];
		return { x: Math.min(a, c), r: Math.max(a, c), y: Math.min(b, d), b: Math.max(b, d) };
	});
	const o = vp.convertToPdfPoint(0, 0);
	const axis = (x: number, y: number) => {
		const p = vp.convertToPdfPoint(x, y);
		return [(p[0] - o[0]) * s, (p[1] - o[1]) * s] as const;
	};
	const [right, up] = [axis(1, 0), axis(0, -1)];
	const out: TextItem[] = [];
	for (let i = 0; i < words.length; ) {
		let j = i + 1;
		while (j < words.length && words[j]!.line === words[i]!.line) j++;
		const line = boxes.slice(i, j).filter((_, n) => words[i + n]!.text);
		const [top, bottom] = [Math.min(...line.map((q) => q.y)), Math.max(...line.map((q) => q.b))];
		for (let n = i; n < j; n++) {
			const q = boxes[n]!;
			const text = words[n]!.text;
			if (!text) {
				out.push({ str: "", transform: [1, 0, 0, 1, 0, 0], width: 0, height: 0, fontName: OCR_FONT });
				continue;
			}
			const size = (bottom - top) / s;
			const at = vp.convertToPdfPoint(q.x, bottom - (bottom - top) * 0.2);
			let k = n + 1;
			while (k < j && !words[k]!.text) k++;
			const last = k >= j;
			const r = last ? q.r : Math.max(q.r, boxes[k]!.x);
			out.push({ str: last ? text : `${text} `, transform: [right[0] * size, right[1] * size, up[0] * size, up[1] * size, at[0], at[1]], width: (r - q.x) / s, height: size, fontName: OCR_FONT, ...(last ? { hasEOL: true } : {}), ...(words[n]!.was !== undefined ? { was: words[n]!.was } : {}) });
		}
		i = j;
	}
	return out;
}

/** A corrected text over the words it is for: one each; more words than before stay with the last, fewer leave the rest empty. */
export function spreadWords(words: readonly { i: number; text: string }[], text: string): Map<number, string> {
	const now = text.trim().split(/\s+/);
	return new Map(words.map((w, n) => [w.i, n < words.length - 1 ? (now[n] ?? "") : now.slice(n).join(" ")]));
}

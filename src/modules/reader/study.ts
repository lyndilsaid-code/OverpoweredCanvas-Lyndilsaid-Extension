/**
 * Study books (Lyndilsaid Extension, 2 Jan): one source for a topic, made of pieces of several PDFs
 * and of one's own words. It is a Markdown note ("Kidney.study.md"): every piece is its text, after a
 * hidden line that says which book and which words it was taken from. The PDFs are never changed, and
 * the note reads as any other in Obsidian.
 */
import { anchorPage, anchorSelection, type Anchor } from "./links";
import type { FlowBlock, FlowItem } from "./reflow";

export const STUDY_SUFFIX = ".study.md";
export const isStudy = (path: string): boolean => path.toLowerCase().endsWith(STUDY_SUFFIX);
/** Its name without the ending. */
export const studyName = (path: string): string => path.replace(/^.*\//, "").replace(/\.study(\.md)?$/i, "");

export interface Piece {
	id: string;
	/** The PDF it comes from (none: one's own words). */
	book?: string;
	/** Its places there: two for a paragraph that goes on over the page. */
	at?: Anchor[];
	/** The paragraph's own color. */
	color?: string;
	/** How deep it is indented. */
	in?: number;
	/** The sentence began on the page before, or goes on over the next one. */
	from?: boolean;
	on?: boolean;
	md: string;
}

const MARK = /^%%opc-piece (\{.*\})%%[ \t]*$/gm;
let last = 0;
export const pieceId = (): string => `${Date.now().toString(36)}${(last = (last + 1) % 46656).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

/** The pieces of a note. What stands before the first one, or is written in by hand, is kept. */
export function readStudy(text: string): Piece[] {
	const out: Piece[] = [];
	const seen = new Set<string>();
	const marks = [...text.matchAll(MARK)];
	const head = (marks.length ? text.slice(0, marks[0]!.index) : text).replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/, "").trim();
	if (head) out.push({ id: pieceId(), md: head });
	marks.forEach((m, n) => {
		const md = text.slice(m.index + m[0].length, marks[n + 1]?.index ?? text.length).trim();
		let raw: Record<string, unknown> = {};
		try {
			raw = JSON.parse(m[1]!) as Record<string, unknown>;
		} catch {
			// The words stay, without where they come from.
		}
		const at = Array.isArray(raw.at) ? raw.at.filter((a): a is string => typeof a === "string" && anchorPage(a) !== null) : [];
		let id = typeof raw.id === "string" && raw.id ? raw.id : pieceId();
		if (seen.has(id)) id = pieceId();
		seen.add(id);
		const deep = typeof raw.in === "number" && raw.in > 0 ? Math.min(8, Math.round(raw.in)) : 0;
		out.push({ id, ...(typeof raw.book === "string" && at.length ? { book: raw.book, at } : {}), ...(typeof raw.color === "string" && /^#[0-9a-f]{3,8}$/i.test(raw.color) ? { color: raw.color } : {}), ...(deep ? { in: deep } : {}), md });
	});
	return out;
}

export function writeStudy(pieces: readonly Piece[]): string {
	const body = pieces.map(({ md, from: _f, on: _o, ...about }) => `%%opc-piece ${JSON.stringify(about)}%%\n${md.trim()}\n`).join("\n");
	return `---\nopc-study: 1\n---\n\n${body}`;
}

/** A PDF has another name or place: the pieces taken from it follow. */
export function renameInStudy(text: string, from: string, to: string): string {
	return text.split(`"book":${JSON.stringify(from)}`).join(`"book":${JSON.stringify(to)}`).split(`![[${from}#`).join(`![[${to}#`);
}

// ---------- from a page to Markdown ----------

const LIST = /^\s*([•◦▪■□○●‣⁃–—\-*➢➔→✓❖\uf0b7\uf0a7\u200b]+(?=\s|$|\u200b)[\s\u200b]*|\(?(\d{1,3})[.)]\s+)/;
/** Letters that would mean something in Markdown. */
const plain = (s: string): string => s.replace(/([\\`*_[\]<>|$~=])/g, (c, _g, i: number, all: string) => ((c === "=" || c === "~") && all[i + 1] !== c && all[i - 1] !== c ? c : `\\${c}`)).replace(/%%/g, "%\\%");

export const figureLink = (book: string, at: Anchor): string => `![[${book}#${at}]]`;

/** A block's words, with what is bold, slanted, raised or lowered. Parts out of `span` are left out. */
export function blockText(b: FlowBlock, items: ReadonlyMap<number, FlowItem>, span?: readonly number[]): { text: string; at: [number, number, number, number] | null } {
	const runs: { text: string; way: string }[] = [];
	let at: [number, number, number, number] | null = null;
	for (const part of b.parts) {
		const it = items.get(part.i);
		if (!it) continue;
		const [s, e] = [span && part.i === span[0] ? span[1]! : 0, span && part.i === span[2] ? span[3]! : it.str.length];
		if (span && (part.i < span[0]! || part.i > span[2]! || e <= s)) continue;
		if (it.str.trim()) at = at ? [Math.min(at[0], part.i), part.i < at[0] ? s : at[1], Math.max(at[2], part.i), part.i > at[2] ? e : at[3]] : [part.i, s, part.i, e];
		const str = part.soft && e === it.str.length ? it.str.slice(s, -1) : it.str.slice(s, e);
		const way = `${b.kind !== "title" && it.bold ? "b" : ""}${it.italic ? "i" : ""}${part.rise ? (part.rise > 0 ? "^" : "_") : ""}`;
		const prev = runs.at(-1);
		if (part.gap && prev) prev.text += " ";
		if (!str) continue;
		if (prev && prev.way === way) prev.text += str;
		else if (prev && !str.trim()) prev.text += str;
		else runs.push({ text: str, way });
	}
	const text = runs.map(({ text, way }) => {
		const [, before, words, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
		if (!words) return text;
		let out = plain(words);
		if (way.includes("^")) out = `<sup>${out}</sup>`;
		if (way.includes("_")) out = `<sub>${out}</sub>`;
		if (/[\p{L}\p{N}]/u.test(words)) {
			if (way.includes("i")) out = `*${out}*`;
			if (way.includes("b")) out = `**${out}**`;
		}
		return before + out + after;
	}).join("").replace(/\s+/g, " ").trim();
	return { text, at };
}

/** A block of a page as a piece (null: a page number, an empty block, or nothing of it in `span`). */
export function pieceOf(b: FlowBlock, items: ReadonlyMap<number, FlowItem>, book: string, page: number, rect: (b: FlowBlock) => string, span?: readonly number[]): Piece | null {
	if (b.kind === "edge") return null;
	if (b.kind === "figure") {
		if (span && !b.parts.some((p) => p.i >= span[0]! && p.i <= span[2]!)) return null;
		const at = `page=${page}&rect=${rect(b)}`;
		return { id: pieceId(), book, at: [at], md: figureLink(book, at) };
	}
	const { text, at } = blockText(b, items, span);
	if (!text || !at) return null;
	const whole = !span || (at[0] === b.parts[0]!.i && !at[1]);
	let md = text;
	if (b.kind === "title") md = `${"#".repeat(Math.min(6, Math.max(1, b.level)))} ${text}`;
	else if (b.dot && whole) md = `- ${text}`;
	else if (b.bullet && whole) {
		// (The sign may be bold, or a star that was made plain.)
		const bare = text.replace(/^(\*{1,3})\\?([^\s*]{1,4})\1\s*/, "$2 ").replace(/^\\(?=[*_-])/, "");
		const m = LIST.exec(bare);
		md = m ? `${m[2] ? `${m[2]}.` : "-"} ${bare.slice(m[0].length)}` : text;
	} else md = text.replace(/^(\d+)([.)])(\s)/, "$1\\$2$3").replace(/^([#+-])(\s)/, "\\$1$2");
	if (b.caption) md = /^[*_]/.test(md) ? md : `*${md}*`;
	return { id: pieceId(), book, at: [`page=${page}&selection=${at.join(",")}`], ...(b.kind === "text" && b.level ? { in: Math.min(8, b.level) } : {}), ...(b.from ? { from: true } : {}), ...(b.on ? { on: true } : {}), md };
}

/** Sentences cut by the end of a page are put together again. */
export function joinPages(pieces: readonly Piece[]): Piece[] {
	const out: Piece[] = [];
	for (const p of pieces) {
		let n = out.length - 1;
		// (A figure at the foot of the page, or at the head of the next, may stand between.)
		while (n >= 0 && out.length - n < 4 && (out[n]!.md.startsWith("![[") || /^\*[^*].*\*$/.test(out[n]!.md)) && p.from) n--;
		const before = out[n];
		if (p.from && before?.on && before.book === p.book && (anchorPage(p.at![0]!) ?? 0) === (anchorPage(before.at!.at(-1)!) ?? 0) + 1) {
			const cut = /\p{L}[-\u00ad]$/u.test(before.md) && /^\p{Ll}/u.test(p.md);
			out[n] = { ...before, at: [...before.at!, ...p.at!], on: p.on, md: cut ? before.md.slice(0, -1) + p.md : `${before.md} ${p.md}` };
			if (!p.on) delete out[n]!.on;
		} else out.push(p);
	}
	return out;
}

// ---------- the same words in the book and in the piece ----------

export interface Letters {
	/** Only letters and numbers, small. */
	text: string;
	/** Where each is: which string, and its place in it. */
	from: [number, number][];
}

/** The letters and numbers of some strings, and where each one is. */
export function letters(strings: readonly string[]): Letters {
	let text = "";
	const from: [number, number][] = [];
	strings.forEach((s, n) => {
		let i = 0;
		for (const c of s) {
			if (/[\p{L}\p{N}]/u.test(c)) for (const small of c.toLowerCase()) {
				text += small;
				for (let u = 0; u < small.length; u++) from.push([n, i]);
			}
			i += c.length;
		}
	});
	return { text, from };
}

/** Where `words` are in `text`, the nearest to `near` (-1: nowhere). */
export function nearest(text: string, words: string, near: number): number {
	let best = -1;
	if (!words) return best;
	for (let i = text.indexOf(words); i >= 0; i = text.indexOf(words, i + 1)) if (best < 0 || Math.abs(i - near) < Math.abs(best - near)) best = i;
	return best;
}

/** The part of a page's letters an anchor covers: [start, end). */
export function spanOf(page: Letters, at: Anchor): [number, number] | null {
	const s = anchorSelection(at);
	if (!s) return null;
	const before = (p: [number, number], i: number, c: number) => p[0] < i || (p[0] === i && p[1] < c);
	let [a, b] = [0, page.from.length];
	while (a < b && before(page.from[a]!, s[0], s[1])) a++;
	let e = a;
	while (e < b && before(page.from[e]!, s[2], s[3])) e++;
	b = e;
	return b > a ? [a, b] : null;
}

/** A book's words [from, to) of its page, as letters of a piece that holds the page's [a, b) (null: not in it). */
export function inPiece(piece: string, page: string, a: number, b: number, from: number, to: number, start = 0): [number, number] | null {
	const [f, t] = [Math.max(a, from), Math.min(b, to)];
	if (t <= f) return null;
	const words = page.slice(f, t);
	const i = nearest(piece, words, start + f - a);
	return i >= 0 ? [i, i + words.length] : null;
}

// ---------- to a Markdown note ----------

/** One clean note: the pieces' text, and after each run of a book's pieces where they come from. */
export function studyMarkdown(pieces: readonly Piece[], source: (book: string, pages: number[]) => string, figure: (p: Piece) => string): string {
	const out: string[] = [];
	let run: number[] = [];
	const list = (md: string) => /^(-|\d+\.) /.test(md);
	pieces.forEach((p, n) => {
		const md = p.md.startsWith("![[") && p.book ? figure(p) : p.md;
		const next = pieces[n + 1];
		const text = p.in && list(md) ? md.replace(/^/gm, "\t".repeat(p.in)) : md;
		if (text.trim()) out.push(text, next && list(md) && list(next.md) ? "\n" : "\n\n");
		if (p.book) run.push(...p.at!.map((a) => anchorPage(a)!));
		if (p.book && next?.book !== p.book) {
			if (out.at(-1) === "\n") out[out.length - 1] = "\n\n";
			out.push(source(p.book, run), "\n\n");
			run = [];
		}
	});
	return `${out.join("").trim()}\n`;
}

/** "3–5, 9" */
export function pageList(pages: readonly number[]): string {
	const all = [...new Set(pages)].sort((a, b) => a - b);
	const out: string[] = [];
	for (let i = 0; i < all.length; i++) {
		const first = all[i]!;
		while (all[i + 1] === all[i]! + 1) i++;
		out.push(all[i] === first ? `${first}` : `${first}–${all[i]}`);
	}
	return out.join(", ");
}

/** "1-4, 9" → 1 2 3 4 9 (within the book; nothing readable: empty). */
export function readPages(text: string, total: number): number[] {
	const out = new Set<number>();
	for (const m of text.matchAll(/(\d+)(?:\s*[-–—]\s*(\d+))?/g)) for (let n = Math.max(1, Number(m[1])); n <= Math.min(total, Number(m[2] ?? m[1])); n++) out.add(n);
	return [...out].sort((a, b) => a - b);
}

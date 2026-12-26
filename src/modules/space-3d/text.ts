/**
 * The writing on the 3D map's blocks (26 Dec): a card's text cut into lines that fit a face, and
 * the pictures of those lines the graphics card puts on the faces.
 */
import { plainLine } from "../../ui/title-text";
import type { Cell } from "./boxes";

/** Text size, line height and margin, as parts of the block's width. */
const SIZE = 0.088;
const LINE = SIZE * 1.3;
const PAD = 0.07;
const MAX_LINES = Math.floor((1 - 2 * PAD) / LINE);

export interface FaceText {
	lines: string[];
	/** The first line is a heading: bold. */
	bold: boolean;
	rtl: boolean;
}

const RTL_CHAR = /[֐-ࣿיִ-﷿ﹰ-﻿]/;
const LETTER = /\p{L}/u;

/** Whether a text runs from right to left: what its first letter says. */
export function isRtl(text: string): boolean {
	for (const ch of text) if (LETTER.test(ch)) return RTL_CHAR.test(ch);
	return false;
}

/** Cuts text into at most `max` lines of width `room` ("…" at the end when more is left). */
export function wrapText(text: readonly string[], room: number, max: number, measure: (s: string) => number): string[] {
	const out: string[] = [];
	const full = () => out.length >= max;
	for (const [i, para] of text.entries()) {
		let line = "";
		const words = para.split(/\s+/).filter(Boolean);
		while (words.length && !full()) {
			const word = words.shift()!;
			const next = line ? `${line} ${word}` : word;
			if (measure(next) <= room) {
				line = next;
				continue;
			}
			if (line) {
				out.push(line);
				line = "";
				words.unshift(word);
				continue;
			}
			// A word longer than a line: cut where it no longer fits.
			const chars = [...word];
			let n = chars.length;
			while (n > 1 && measure(chars.slice(0, n).join("")) > room) n--;
			out.push(chars.slice(0, n).join(""));
			if (n < chars.length) words.unshift(chars.slice(n).join(""));
		}
		const cut = full() && (line || words.length || text.slice(i + 1).some((t) => t.trim()));
		if (cut) {
			let last = out[max - 1]!;
			while (last && measure(`${last}…`) > room) last = [...last].slice(0, -1).join("");
			out[max - 1] = `${last}…`;
			return out;
		}
		if (line) out.push(line);
	}
	return out;
}

/** A card's Markdown as plain lines (at most what a face can hold). */
export function plainLines(md: string): string[] {
	return md
		.slice(0, 1200)
		.split("\n")
		.map(plainLine)
		.filter((l) => l && !/^[-*_|: ]+$/.test(l))
		.slice(0, MAX_LINES + 1)
		.map((l) => l.slice(0, 400));
}

/** The height of a block for so many lines (width 1): never higher than wide. */
export const blockHeight = (lines: number): number => Math.min(1, Math.max(0.28, 2 * PAD + Math.max(1, lines) * LINE));

/** Pictures are powers of two high (the graphics card needs it): for a face of height `h` (width 1). */
export const pictureRatio = (h: number): number => (h <= 0.25 ? 0.25 : h <= 0.5 ? 0.5 : 1);

export interface FacesText {
	name: FaceText;
	kids: { cell: Cell; text: string; css: string }[];
	color: string;
}

export class TextMaker {
	private readonly g: CanvasRenderingContext2D;
	constructor(
		private readonly doc: Document,
		private readonly family: string,
	) {
		this.g = this.canvas(1, 1).getContext("2d")!;
	}

	private canvas(w: number, h: number): HTMLCanvasElement {
		const c = this.doc.createElement("canvas");
		c.width = w;
		c.height = h;
		return c;
	}

	private font(px: number, bold: boolean): string {
		return `${bold ? 600 : 400} ${px}px ${this.family}`;
	}

	/** A card's lines on a face. */
	fit(md: string): FaceText {
		const text = plainLines(md);
		const bold = /^\s*#{1,6}\s/.test(md);
		this.g.font = this.font(SIZE * 1000, bold);
		return { lines: wrapText(text, (1 - 2 * PAD) * 1000, MAX_LINES, (s) => this.g.measureText(s).width), bold, rtl: isRtl(text[0] ?? "") };
	}

	private write(g: CanvasRenderingContext2D, lines: readonly string[], cx: number, cy: number, px: number, rtl: boolean): void {
		g.direction = rtl ? "rtl" : "ltr";
		g.textAlign = "center";
		g.textBaseline = "middle";
		const lh = px * (LINE / SIZE);
		lines.forEach((l, i) => g.fillText(l, cx, cy + (i - (lines.length - 1) / 2) * lh));
	}

	/** One text for every face: `px` wide, for a face of height `h` (width 1). */
	picture(t: FaceText, h: number, px: number, color: string): HTMLCanvasElement {
		const c = this.canvas(px, px * pictureRatio(h));
		const g = c.getContext("2d")!;
		g.fillStyle = color;
		g.font = this.font(SIZE * px, t.bold);
		this.write(g, t.lines, px / 2, (px * h) / 2, SIZE * px, t.rtl);
		return c;
	}

	/** Each face its children: six squares in a picture of four by two (`px` a square's side). */
	facesPicture(t: FacesText, px: number): HTMLCanvasElement {
		const c = this.canvas(px * 4, px * 2);
		const g = c.getContext("2d")!;
		for (let f = 0; f < 6; f++) {
			const [x0, y0] = [(f % 4) * px, Math.floor(f / 4) * px];
			const mine = t.kids.filter((k) => k.cell.face === f);
			g.fillStyle = t.color;
			if (!mine.length) {
				g.font = this.font(SIZE * px, t.name.bold);
				this.write(g, t.name.lines, x0 + px / 2, y0 + px / 2, SIZE * px, t.name.rtl);
				continue;
			}
			// The mother's name on top, its children's places below.
			const head = 0.13 * px;
			g.font = this.font(0.06 * px, true);
			const [name = ""] = wrapText([t.name.lines.join(" ")], px * 0.86, 1, (s) => g.measureText(s).width);
			this.write(g, [name], x0 + px / 2, y0 + head * 0.6, 0.06 * px, t.name.rtl);
			for (const k of mine) {
				const { cols, rows, col, row } = k.cell;
				const [w, h] = [(px * 0.92) / cols, (px * 0.95 - head) / rows];
				const [x, y] = [x0 + px * 0.04 + col * w, y0 + head + row * h];
				g.strokeStyle = k.css;
				g.lineWidth = Math.max(1, px * 0.012);
				g.strokeRect(x + w * 0.03, y + h * 0.03, w * 0.94, h * 0.94);
				const size = Math.max(0.042, Math.min(SIZE, 0.105 / Math.sqrt(cols))) * px;
				g.font = this.font(size, false);
				const lines = wrapText([k.text], w * 0.84, Math.max(1, Math.floor((h * 0.86) / (size * 1.3))), (s) => g.measureText(s).width);
				this.write(g, lines, x + w / 2, y + h / 2, size, isRtl(k.text));
			}
		}
		return c;
	}
}

/** Where face `f` reads in the picture: [u0, v0, u1, v1]. */
export function faceUv(f: number, h: number, faces: boolean): [number, number, number, number] {
	if (faces) return [(f % 4) / 4, Math.floor(f / 4) / 2, ((f % 4) + 1) / 4, (Math.floor(f / 4) + 1) / 2];
	const k = 1 / pictureRatio(h);
	// The sides show the text whole; top and bottom are square, the text in their middle.
	return f < 4 ? [0, 0, 1, h * k] : [0, (h / 2 - 0.5) * k, 1, (h / 2 + 0.5) * k];
}

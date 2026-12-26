/** The pictures of the cards the graphics card puts on the 3D map's blocks (26 Dec): see sheet.ts. */
import type { Cell } from "./boxes";
import { paintSheet, type Sheet } from "./sheet";

/** Room round the card on its face, as a part of the block's width. */
const PAD = 0.02;

/** Pictures are powers of two high (the graphics card needs it): for a face of height `h` (width 1). */
export const pictureRatio = (h: number): number => [0.25, 0.5, 1].find((r) => h <= r) ?? 2;

export class TextMaker {
	constructor(private readonly doc: Document) {}

	private canvas(w: number, h: number): HTMLCanvasElement {
		const c = this.doc.createElement("canvas");
		c.width = w;
		c.height = h;
		return c;
	}

	/** One card for every face: `px` wide, for a face of height `h` (width 1). */
	picture(s: Sheet, h: number, px: number, color: string): HTMLCanvasElement {
		const c = this.canvas(px, px * pictureRatio(h));
		paintSheet(c.getContext("2d")!, s, px * PAD, px * PAD, px * (1 - 2 * PAD), px * (h - 2 * PAD), color);
		return c;
	}

	/** Each face its children: six squares in a picture of four by two (`px` a square's side). */
	facesPicture(t: { name: Sheet; color: string; kids: { cell: Cell; sheet: Sheet; css: string }[] }, px: number): HTMLCanvasElement {
		const c = this.canvas(px * 4, px * 2);
		const g = c.getContext("2d")!;
		for (let f = 0; f < 6; f++) {
			const [x0, y0] = [(f % 4) * px, Math.floor(f / 4) * px];
			const mine = t.kids.filter((k) => k.cell.face === f);
			if (!mine.length) {
				paintSheet(g, t.name, x0 + px * 0.04, y0 + px * 0.04, px * 0.92, px * 0.92, t.color);
				continue;
			}
			// The mother on top, its children's places below.
			const head = 0.16 * px;
			paintSheet(g, t.name, x0 + px * 0.05, y0 + px * 0.02, px * 0.9, head - px * 0.03, t.color);
			for (const k of mine) {
				const { cols, rows, col, row } = k.cell;
				const [w, h] = [(px * 0.92) / cols, (px * 0.95 - head) / rows];
				const [x, y] = [x0 + px * 0.04 + col * w, y0 + head + row * h];
				g.strokeStyle = k.css;
				g.lineWidth = Math.max(1, px * 0.012);
				g.strokeRect(x + w * 0.03, y + h * 0.03, w * 0.94, h * 0.94);
				paintSheet(g, k.sheet, x + w * 0.05, y + h * 0.05, w * 0.9, h * 0.9, t.color);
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
	if (f < 4) return [0, 0, 1, h * k];
	return h <= 1 ? [0, (h / 2 - 0.5) * k, 1, (h / 2 + 0.5) * k] : [0.5 - h / 2, 0, 0.5 + h / 2, h * k];
}

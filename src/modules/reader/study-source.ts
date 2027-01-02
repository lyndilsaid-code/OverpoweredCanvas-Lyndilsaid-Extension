/** A PDF read for the study books: its pages as pieces, its figures as pictures, its words to find highlights. */
import type { App, TFile } from "obsidian";
import { anchorPage, anchorRect, anchorSelection, type Anchor } from "./links";
import { flowItems, openPdf, readTags, readTitles, watchPictures, type PdfDoc, type TextItem } from "./pdf-page";
import { bodySize, type FlowBlock, type FlowItem } from "./reflow";
import { pageBlocks } from "./reflow-page";
import { letters, pieceOf, type Letters, type Piece } from "./study";

/** Pages kept as blocks. */
const KEPT = 12;
const words = (items: readonly TextItem[]) => items.filter((i) => typeof i.str === "string");

interface PageRead {
	blocks: FlowBlock[];
	items: Map<number, FlowItem>;
	rect: (b: FlowBlock) => string;
}

export class StudySource {
	private doc: Promise<PdfDoc> | null = null;
	private titles: Promise<Map<string, number> | null> | null = null;
	private body = 0;
	private readonly read = new Map<number, Promise<PageRead>>();
	private readonly said = new Map<number, Promise<Letters>>();
	/** One page at a time: a tablet has little memory for pictures. */
	private turn: Promise<unknown> = Promise.resolve();

	constructor(private readonly app: App, readonly file: TFile) {}

	private open(): Promise<PdfDoc> {
		return (this.doc ??= openPdf(this.app, this.file));
	}
	async pages(): Promise<number> {
		return (await this.open()).numPages;
	}

	private queue<T>(run: () => Promise<T>): Promise<T> {
		const now = this.turn.then(run, run);
		this.turn = now.catch(() => undefined);
		return now;
	}

	private page(n: number): Promise<PageRead> {
		let p = this.read.get(n);
		if (!p) {
			p = this.queue(async () => {
				const doc = await this.open();
				const page = await doc.getPage(n);
				const vp = page.getViewport({ scale: 1 });
				const k = 1;
				const canvas = createEl("canvas");
				canvas.width = Math.floor(vp.width * k);
				canvas.height = Math.floor(vp.height * k);
				const ctx = canvas.getContext("2d")!;
				const pictures = watchPictures(ctx);
				await page.render({ canvasContext: ctx, viewport: vp }).promise;
				const items = flowItems(page, words((await page.getTextContent()).items), vp);
				const [tags, titles] = await Promise.all([readTags(page, items), (this.titles ??= readTitles(doc))]);
				const long = items.reduce((s, it) => s + it.str.trim().length, 0);
				if (!this.body && long > 500) this.body = bodySize(items);
				const { blocks } = pageBlocks({ items, page: { w: vp.width, h: vp.height }, canvas, k, pictures, tags, titles }, long < 300 && this.body ? this.body : undefined);
				canvas.width = canvas.height = 0;
				const rect = ({ area: { x, y, w, h } }: FlowBlock) => {
					const [[a, b], [c, d]] = [vp.convertToPdfPoint(x, y + h), vp.convertToPdfPoint(x + w, y)];
					return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)].map((v) => Math.round(v * 10) / 10).join(",");
				};
				return { blocks, items: new Map(items.map((it) => [it.i, it])), rect };
			});
			this.read.set(n, p);
			p.catch(() => this.read.delete(n));
			for (const old of [...this.read.keys()].slice(0, -KEPT)) this.read.delete(old);
		}
		return p;
	}

	/** A page's pieces, or those of the words or the area an anchor names. */
	async pieces(n: number, at?: Anchor): Promise<Piece[]> {
		if (at && anchorRect(at)) return [{ ...pieceOf({ kind: "figure", level: 0, parts: [], bullet: false, area: { x: 0, y: 0, w: 0, h: 0 } }, new Map(), this.file.path, n, () => anchorRect(at)!.join(","))! }];
		const { blocks, items, rect } = await this.page(n);
		const span = at ? anchorSelection(at) ?? undefined : undefined;
		return blocks.flatMap((b) => pieceOf(b, items, this.file.path, n, rect, span) ?? []);
	}

	/** The letters of a page, to find the same words in a piece and in the book. */
	letters(n: number): Promise<Letters> {
		let p = this.said.get(n);
		if (!p) {
			p = this.open().then(async (doc) => letters(words((await (await doc.getPage(n)).getTextContent()).items).map((i) => i.str ?? "")));
			this.said.set(n, p);
			p.catch(() => this.said.delete(n));
		}
		return p;
	}

	/** A figure, cut from its page, at least `wide` px. */
	figure(at: Anchor, wide: number): Promise<HTMLCanvasElement | null> {
		const r = anchorRect(at);
		if (!r) return Promise.resolve(null);
		return this.queue(async () => {
			const page = await (await this.open()).getPage(anchorPage(at)!);
			const one = page.getViewport({ scale: 1 });
			const [[a, b], [c, d]] = [one.convertToViewportPoint(r[0], r[1]), one.convertToViewportPoint(r[2], r[3])];
			const [x, y, w, h] = [Math.min(a, c), Math.min(b, d), Math.abs(a - c), Math.abs(b - d)];
			if (w < 1 || h < 1) return null;
			const k = Math.min(4, Math.sqrt(8e6 / (w * h)), Math.max(1.5, wide / w));
			const out = createEl("canvas");
			out.width = Math.round(w * k);
			out.height = Math.round(h * k);
			// Only its part of the page is painted.
			await page.render({ canvasContext: out.getContext("2d")!, viewport: one, transform: [k, 0, 0, k, -x * k, -y * k] }).promise;
			return out;
		});
	}

	close(): void {
		void this.doc?.then((d) => this.turn.finally(() => d.destroy())).catch(() => undefined);
		this.doc = null;
	}
}

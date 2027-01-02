/** What is read of a PDF's pages with Obsidian's own PDF.js: shared by the reader and the study books. */
import { loadPdfJs, type App, type TFile } from "obsidian";
import type { Box } from "./arrows";
import { bookWords, type WordStore } from "./ocr-store";
import { wordItems } from "./ocr-words";
import { titleKey, type FlowItem } from "./reflow";
import { tagsOf, type FlowTag, type MarkedItem, type TagNode } from "./reflow-order";

export interface PdfViewport {
	width: number;
	height: number;
	scale: number;
	transform: number[];
	convertToViewportPoint(x: number, y: number): [number, number];
	convertToPdfPoint(x: number, y: number): [number, number];
}
export interface TextItem {
	str?: string;
	transform: number[];
	width: number;
	height: number;
	fontName: string;
	hasEOL?: boolean;
	/** Read from a picture and corrected since: how many letters it had. */
	was?: number;
}
export interface PdfPage {
	getViewport(opts: { scale: number }): PdfViewport;
	render(opts: { canvasContext: CanvasRenderingContext2D; viewport: PdfViewport; transform?: number[] }): { promise: Promise<void>; cancel(): void };
	commonObjs?: { has(id: string): boolean; get(id: string): { name?: string; bold?: boolean; black?: boolean; italic?: boolean } | null };
	getStructTree?(): Promise<TagNode | null>;
	getTextContent(opts?: { includeMarkedContent?: boolean }): Promise<{ items: TextItem[]; styles: Record<string, { fontFamily?: string; ascent?: number; descent?: number; vertical?: boolean }> }>;
}
export interface OutlineNode {
	title: string;
	items?: OutlineNode[];
}
/** An open PDF (a window on a page shares the one of its book). */
export interface PdfDoc {
	numPages: number;
	getOutline?(): Promise<OutlineNode[] | null>;
	getPage(n: number): Promise<PdfPage>;
	destroy(): Promise<void>;
}

/** Names of slanted fonts (with the short endings TeX and older books use). */
const BOLD = /bold|black|heavy|demi|grass|[-,_ ](bd|hv|blk|b|bi)(it|ital|italic)?(mt|cn)?$|^([A-Z]{6}\+)?(CMBX|CMSSBX|SFBX|SFSX)/i;
const ITALIC = /Ital|ITAL|italic|[Oo]bliq|OBLIQ|[Ss]lant|[Kk]ursiv|[-,](It|IT|BI|BoldIt|Ita)\b|^([A-Z]{6}\+)?(CM(TI|BXTI|SL)\d|SFTI)/;

export const mul = (a: number[], b: number[]) => [a[0]! * b[0]! + a[2]! * b[1]!, a[1]! * b[0]! + a[3]! * b[1]!, a[0]! * b[2]! + a[2]! * b[3]!, a[1]! * b[2]! + a[3]! * b[3]!, a[0]! * b[4]! + a[2]! * b[5]! + a[4]!, a[1]! * b[4]! + a[3]! * b[5]! + a[5]!];

/** Where PDF.js paints pictures on a page's canvas (its px), told as it draws. */
export function watchPictures(ctx: CanvasRenderingContext2D): Box[] {
	const boxes: Box[] = [];
	const paint = ctx.drawImage;
	ctx.drawImage = function (this: CanvasRenderingContext2D, ...a: unknown[]) {
		try {
			const m = this.getTransform();
			const img = a[0] as { width: number; height: number };
			const [dx, dy, dw, dh] = (a.length >= 9 ? a.slice(5, 9) : a.length >= 5 ? a.slice(1, 5) : [a[1], a[2], img.width, img.height]) as number[];
			const pts = [[dx!, dy!], [dx! + dw!, dy!], [dx!, dy! + dh!], [dx! + dw!, dy! + dh!]].map(([x, y]) => [m.a * x! + m.c * y! + m.e, m.b * x! + m.d * y! + m.f] as const);
			const xs = pts.map((q) => q[0]);
			const ys = pts.map((q) => q[1]);
			const x = Math.floor(Math.min(...xs));
			const y = Math.floor(Math.min(...ys));
			boxes.push({ x, y, w: Math.ceil(Math.max(...xs)) - x, h: Math.ceil(Math.max(...ys)) - y });
		} catch {
			// A picture not found is taken for a part of the page.
		}
		return (paint as (...args: unknown[]) => void).apply(this, a);
	} as typeof ctx.drawImage;
	return boxes;
}

/** The PDF of a file, opened. */
export async function openPdf(app: App, file: TFile): Promise<PdfDoc> {
	const pdfjs = (await loadPdfJs()) as { getDocument(src: { data: Uint8Array }): { promise: Promise<PdfDoc> } };
	const [doc, store] = await Promise.all([pdfjs.getDocument({ data: new Uint8Array(await app.vault.readBinary(file)) }).promise, bookWords(app, file)]);
	return withWords(doc, store);
}

/** The words read from the pictures of its pages come after the page's own, wherever the page is read. */
function withWords(doc: PdfDoc, store: WordStore): PdfDoc {
	const get = doc.getPage.bind(doc);
	const done = new WeakSet<PdfPage>();
	doc.getPage = async (n) => {
		const page = await get(n);
		if (done.has(page)) return page;
		done.add(page);
		const text = page.getTextContent.bind(page);
		page.getTextContent = async (opts) => {
			const content = await text(opts);
			const words = opts?.includeMarkedContent ? [] : store.on(n);
			return words.length ? { ...content, items: [...content.items, ...wordItems(words, page.getViewport({ scale: 1 }))] } : content;
		};
		return page;
	};
	return doc;
}

/** The page's words with where they are, and how they are written (known once the page was drawn). */
export function flowItems(page: PdfPage, items: readonly TextItem[], vp: PdfViewport): FlowItem[] {
	const fonts = new Map<string, { bold: boolean; italic: boolean }>();
	const fontOf = (font: string): { bold: boolean; italic: boolean } => {
		let b = fonts.get(font);
		if (!b) {
			const f = page.commonObjs?.has(font) ? page.commonObjs.get(font) : null;
			const name = f?.name ?? "";
			b = { bold: !!f && (!!f.bold || !!f.black || BOLD.test(name)), italic: !!f && (!!f.italic || ITALIC.test(name)) };
			fonts.set(font, b);
		}
		return b;
	};
	return items.map((it, i): FlowItem => {
		const t = mul(vp.transform, it.transform);
		const turned = Math.abs(Math.atan2(t[1]!, t[0]!)) > 0.2;
		// (Letters slanted by the page itself, without a slanted font, are italics too.)
		const slant = !turned && Math.abs(t[2]!) > Math.abs(t[3]!) * 0.12;
		return { i, str: it.str ?? "", italic: slant || fontOf(it.fontName).italic, x: t[4]!, y: t[5]!, w: it.width, size: Math.hypot(t[2]!, t[3]!) || it.height || 10, bold: fontOf(it.fontName).bold, turned };
	});
}

/** The titles in the PDF's own contents (null: it has none). */
export async function readTitles(doc: PdfDoc | null): Promise<Map<string, number> | null> {
	try {
		const out = new Map<string, number>();
		const walk = (list: readonly OutlineNode[], level: number): void => {
			for (const n of list) {
				const key = titleKey(n.title ?? "");
				if (key.length > 3 && !out.has(key)) out.set(key, level);
				if (n.items?.length) walk(n.items, level + 1);
			}
		};
		const top = (await doc?.getOutline?.()) ?? [];
		// (One entry over all the others is the book itself.)
		walk(top.length === 1 && top[0]!.items?.length ? top[0]!.items : top, 1);
		return out.size ? out : null;
	} catch {
		return null;
	}
}

/** The PDF's own tags for a page's words (null: it has none, or this PDF.js does not read them). */
export async function readTags(page: PdfPage, items: readonly FlowItem[]): Promise<Map<number, FlowTag> | null> {
	try {
		const tree = await page.getStructTree?.();
		if (!tree?.children?.length) return null;
		return tagsOf(items, (await page.getTextContent({ includeMarkedContent: true })).items as MarkedItem[], tree);
	} catch {
		return null;
	}
}

/** A page of a PDF, or a part of it, read by the engine and kept with the book's words. */
import type { App } from "obsidian";
import { logTrace } from "../../core/log";
import { mul, type PdfDoc, type PdfPage, type TextItem } from "./pdf-page";
import { ENGINE_NAME, OcrEngine, type Gray } from "./ocr-engine";
import type { WordStore } from "./ocr-store";
import { OCR_FONT, addedWords, joinSeen, readingLines, seenWords, type Rect } from "./ocr-words";

/** Most dots of a picture to read: an iPad has little memory for canvases. */
const MOST = 9e6;

/** What reads a picture (the checks put their own here). */
export const ocrHost: { engine: Pick<OcrEngine, "available" | "here" | "ready" | "read" | "stop"> | null } = { engine: null };
export const engineOf = (app: App) => (ocrHost.engine ??= new OcrEngine(app));

async function picture(page: PdfPage, area?: Rect): Promise<{ gray: Gray; toPdf: (x: number, y: number) => [number, number] }> {
	const one = page.getViewport({ scale: 1 });
	let [x, y, w, h] = [0, 0, one.width, one.height];
	if (area) {
		const [[a, b], [c, d]] = [one.convertToViewportPoint(area[0], area[1]), one.convertToViewportPoint(area[2], area[3])];
		[x, y] = [Math.max(0, Math.min(a, c)), Math.max(0, Math.min(b, d))];
		[w, h] = [Math.min(one.width, Math.max(a, c)) - x, Math.min(one.height, Math.max(b, d)) - y];
	}
	// (A part is looked at closer: small letters in a figure.)
	const k = Math.min(area ? 5 : 300 / 72, Math.sqrt(MOST / Math.max(1, w * h)));
	const canvas = createEl("canvas");
	canvas.width = Math.max(1, Math.round(w * k));
	canvas.height = Math.max(1, Math.round(h * k));
	const ctx = canvas.getContext("2d", { willReadFrequently: true });
	if (!ctx) throw new Error("No room for the picture of the page");
	ctx.fillStyle = "#fff";
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	await page.render({ canvasContext: ctx, viewport: one, transform: [k, 0, 0, k, -x * k, -y * k] }).promise;
	const { width, height } = canvas;
	const { data } = ctx.getImageData(0, 0, width, height);
	canvas.width = canvas.height = 0;
	const gray = new Uint8Array(width * height);
	for (let i = 0; i < gray.length; i++) gray[i] = (data[i * 4]! * 77 + data[i * 4 + 1]! * 150 + data[i * 4 + 2]! * 29) >> 8;
	return { gray: { w: width, h: height, data: gray, dpi: 72 * k }, toPdf: (px, py) => one.convertToPdfPoint(x + px / k, y + py / k) };
}

const itemRect = (page: PdfPage, it: TextItem): Rect => {
	const one = page.getViewport({ scale: 1 });
	const t = mul(one.transform, it.transform);
	const size = Math.hypot(t[2]!, t[3]!);
	const [cos, sin] = [t[0]! / (Math.hypot(t[0]!, t[1]!) || 1), t[1]! / (Math.hypot(t[0]!, t[1]!) || 1)];
	const at = (along: number, up: number) => one.convertToPdfPoint(t[4]! + along * cos + up * sin, t[5]! + along * sin - up * cos);
	const q = [at(0, -size * 0.25), at(it.width, -size * 0.25), at(0, size * 0.9), at(it.width, size * 0.9)];
	return [Math.min(...q.map((p) => p[0])), Math.min(...q.map((p) => p[1])), Math.max(...q.map((p) => p[0])), Math.max(...q.map((p) => p[1]))];
};

/** The page's own letters, without those read from its picture. */
export async function ownLetters(page: PdfPage): Promise<TextItem[]> {
	return (await page.getTextContent()).items.filter((i) => i.str?.trim() && i.fontName !== OCR_FONT);
}

/** Reads a page or a part of it; answers how many words were new. */
export async function readPage(app: App, doc: PdfDoc, n: number, store: WordStore, area?: Rect): Promise<number> {
	const t = performance.now();
	const page = await doc.getPage(n);
	const own = await ownLetters(page);
	const { gray, toPdf } = await picture(page, area);
	const [first, ...more] = await engineOf(app).read(gray);
	const seen = more.reduce((all, tsv) => joinSeen(all, seenWords(tsv)), seenWords(first ?? ""));
	const words = addedWords(readingLines(seen), toPdf, store.on(n), own.map((i) => itemRect(page, i)));
	// (A part with nothing in it does not say that the page was read.)
	if (words.length || !area) store.add(n, words, ENGINE_NAME);
	logTrace("reader: words read", `page ${n}${area ? " part" : ""} ${words.length} of ${seen.length} in ${Math.round(performance.now() - t)} ms`);
	return words.length;
}

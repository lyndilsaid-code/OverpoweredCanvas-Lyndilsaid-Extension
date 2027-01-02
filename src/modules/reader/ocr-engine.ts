/**
 * The engine that reads printed words on a picture: Tesseract compiled to WebAssembly
 * (tesseract.js-core, Apache-2.0), in a worker so that the page never waits for it. Its script comes
 * with the plugin; the engine itself and what it knows of the languages (7.5 MB) are brought once,
 * checked, and kept in the plugin's folder: from then on no network is needed, and no page of a book
 * ever leaves the device.
 */
import { requestUrl, type App } from "obsidian";
import source from "ocr-worker-source";
import { logTrace } from "../../core/log";
import { PLUGIN_ID } from "../backups/logic";

interface Part {
	name: string;
	url: string;
	sha: string;
	size: number;
	zipped: boolean;
}
const PARTS: readonly Part[] = [
	{ name: "engine-6.1.2.wasm", url: "tesseract.js-core@6.1.2/tesseract-core-simd-lstm.wasm", sha: "187d76742dfc0d8929f0b49a619f145bb6370730776c7bd0d3e20c6b2098808d", size: 2871377, zipped: false },
	{ name: "ita-1.0.0.gz", url: "@tesseract.js-data/ita@1.0.0/4.0.0_best_int/ita.traineddata.gz", sha: "f702fcfad297ce028ede3626d1467b67939f23ff23595f9badd54681cf25a4d3", size: 1660998, zipped: true },
	{ name: "eng-1.0.0.gz", url: "@tesseract.js-data/eng@1.0.0/4.0.0_best_int/eng.traineddata.gz", sha: "45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91", size: 2952873, zipped: true },
];
const FROM = ["https://cdn.jsdelivr.net/npm/", "https://unpkg.com/"];
export const ENGINE_NAME = "tesseract 5, ita+eng";
/** Bytes brought at the first use. */
export const ENGINE_SIZE = PARTS.reduce((s, p) => s + p.size, 0);
/** The worker holds ~100 MB: let go when nothing was read for a while (ms). */
const IDLE = 90_000;

export interface Gray {
	w: number;
	h: number;
	data: Uint8Array;
	/** Dots per inch the page was drawn at. */
	dpi: number;
}

const folder = (app: App) => `${app.vault.configDir}/plugins/${PLUGIN_ID}/ocr`;
const stream = async (bytes: BufferSource, through: ReadableWritablePair<Uint8Array, BufferSource>) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(through as never)).arrayBuffer());
const unzip = (bytes: BufferSource) => stream(bytes, new DecompressionStream("gzip") as never);

async function good(part: Part, bytes: ArrayBuffer): Promise<boolean> {
	if (bytes.byteLength !== part.size) return false;
	const sum = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
	return Array.from(sum, (b) => b.toString(16).padStart(2, "0")).join("") === part.sha;
}

export class OcrEngine {
	private worker: Promise<Worker> | null = null;
	private url = "";
	private idle = 0;
	private count = 0;
	private turn: Promise<unknown> = Promise.resolve();

	constructor(private readonly app: App) {}

	/** False where the engine does not come with the program (the writing app). */
	get available(): boolean {
		return source.length > 0;
	}

	/** Everything it needs is on this device. */
	async here(): Promise<boolean> {
		const { adapter } = this.app.vault;
		for (const p of PARTS) if ((await adapter.stat(`${folder(this.app)}/${p.name}`).catch(() => null))?.size !== p.size) return false;
		return true;
	}

	private async part(p: Part, said: (bytes: number) => void): Promise<ArrayBuffer> {
		const { adapter } = this.app.vault;
		const path = `${folder(this.app)}/${p.name}`;
		if (await adapter.exists(path)) {
			const kept = await adapter.readBinary(path);
			if (await good(p, kept)) return kept;
		}
		let why: unknown = null;
		for (const from of FROM) {
			try {
				const bytes = (await requestUrl({ url: from + p.url })).arrayBuffer;
				if (!(await good(p, bytes))) throw new Error(`${p.name}: not the file expected`);
				if (!(await adapter.exists(folder(this.app)))) await adapter.mkdir(folder(this.app));
				await adapter.writeBinary(path, bytes);
				said(p.size);
				return bytes;
			} catch (e) {
				why = e;
			}
		}
		throw why;
	}

	private ask<T>(worker: Worker, message: object, moved: Transferable[] = []): Promise<T> {
		const id = ++this.count;
		return new Promise<T>((done, fail) => {
			const end = () => {
				worker.removeEventListener("message", heard);
				worker.removeEventListener("error", broke);
			};
			const heard = (e: MessageEvent<{ id: number; error?: string } & T>) => {
				if (e.data.id !== id) return;
				end();
				if (e.data.error) fail(new Error(e.data.error));
				else done(e.data);
			};
			const broke = (e: ErrorEvent) => {
				end();
				fail(new Error(e.message || "The word reader stopped"));
			};
			worker.addEventListener("message", heard);
			worker.addEventListener("error", broke);
			worker.postMessage({ id, ...message }, moved);
		});
	}

	private async start(progress: (done: number) => void): Promise<Worker> {
		const t = performance.now();
		let got = 0;
		const [wasm, ...langs] = await Promise.all(PARTS.map((p) => this.part(p, (n) => progress((got += n) / ENGINE_SIZE))));
		const script = await stream(Uint8Array.from(atob(source), (c) => c.charCodeAt(0)), new DecompressionStream("deflate-raw") as never);
		this.url = URL.createObjectURL(new Blob([script], { type: "text/javascript" }));
		const worker = new Worker(this.url);
		try {
			const [ita, eng] = await Promise.all(langs.map((b) => unzip(b)));
			await this.ask(worker, { init: { wasm, langs: { ita, eng } } });
		} catch (e) {
			worker.terminate();
			throw e;
		}
		logTrace("reader: word reader ready", `${Math.round(performance.now() - t)} ms`);
		return worker;
	}

	/** Starts it (bringing what is missing: `progress` from 0 to 1). */
	ready(progress: (done: number) => void = () => {}): Promise<Worker> {
		if (!this.worker) {
			const made = (this.worker = this.start(progress));
			made.catch(() => {
				if (this.worker === made) this.worker = null;
			});
		}
		return this.worker;
	}

	/** The words on a picture, one table for each way of looking at it. */
	read(g: Gray): Promise<string[]> {
		const run = async () => {
			window.clearTimeout(this.idle);
			try {
				const worker = await this.ready();
				return (await this.ask<{ tsv: string[] }>(worker, { gray: g.data, w: g.w, h: g.h, dpi: Math.round(g.dpi), cell: Math.max(12, Math.round(g.dpi / 6)), modes: [3, 11] }, [g.data.buffer])).tsv;
			} catch (e) {
				this.stop();
				throw e;
			} finally {
				window.clearTimeout(this.idle);
				this.idle = window.setTimeout(() => this.stop(), IDLE);
			}
		};
		const now = this.turn.then(run, run);
		this.turn = now.catch(() => undefined);
		return now;
	}

	stop(): void {
		window.clearTimeout(this.idle);
		void this.worker?.then((w) => w.terminate()).catch(() => undefined);
		this.worker = null;
		if (this.url) URL.revokeObjectURL(this.url);
		this.url = "";
	}
}

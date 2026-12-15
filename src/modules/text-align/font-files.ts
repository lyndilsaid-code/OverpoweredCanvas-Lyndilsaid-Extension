/**
 * Font files (Lyndilsaid Extension): fonts the user imports (.ttf, .otf, .woff, .woff2, or a .zip
 * of them, as font sites hand them out) are kept in a folder of the vault and loaded into every
 * Obsidian window, so cards (and anything in Obsidian that names a font) can use them on any
 * device, the iPad included. Only vault APIs: no file system access.
 */
import { FONT_FAMILY } from "../../data/schema";

export const FONT_EXTENSIONS = ["ttf", "otf", "woff", "woff2"] as const;
/** What the file picker accepts: font files and zip archives of them. */
export const FONT_ACCEPT = ".ttf,.otf,.woff,.woff2,.zip,font/ttf,font/otf,font/woff,font/woff2,application/zip";

export interface FontInfo {
	family: string;
	/** 100 to 900. */
	weight: number;
	style: "normal" | "italic";
}

export function isFontFile(name: string): boolean {
	const ext = name.split(".").pop()?.toLowerCase() ?? "";
	return (FONT_EXTENSIONS as readonly string[]).includes(ext);
}

/** Weight words used in font names and file names, longest first. */
const WEIGHT_WORDS: [RegExp, number][] = [
	[/hairline|ultrathin|ultra ?thin|extrathin|extra ?thin/i, 100],
	[/ultralight|ultra ?light|extralight|extra ?light/i, 200],
	[/semibold|semi ?bold|demibold|demi ?bold/i, 600],
	[/extrabold|extra ?bold|ultrabold|ultra ?bold/i, 800],
	[/black|heavy/i, 900],
	[/thin/i, 100],
	[/light/i, 300],
	[/medium/i, 500],
	[/bold/i, 700],
];

/** A family name that fits in CSS (see FONT_FAMILY): other characters become spaces. */
export function cleanFamily(raw: string): string {
	const out = raw
		.replace(/[^\p{L}\p{N} ._-]/gu, " ")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, 80);
	return FONT_FAMILY.test(out) ? out : "";
}

/** Family, weight and style from a file name alone ("Inter-ThinItalic.ttf"). */
export function infoFromName(fileName: string): FontInfo {
	const base = (fileName.split("/").pop() ?? fileName).replace(/\.[^.]+$/, "");
	const [head, ...rest] = base.split(/[-_]/);
	const tail = rest.join(" ");
	const styleText = tail || "";
	const weight = WEIGHT_WORDS.find(([re]) => re.test(styleText))?.[1] ?? 400;
	const style = /italic|oblique/i.test(styleText) ? "italic" : "normal";
	// A variable font ("Inter[wght]") or a name without a style part: the whole name is the family.
	const family = cleanFamily((tail ? (head ?? base) : base).replace(/\[.*\]/, "").replace(/([a-z])([A-Z])/g, "$1 $2")) || "Imported font";
	return { family, weight, style };
}

/** Reads a font's own family, weight and style (TrueType, OpenType, WOFF); else from its file name. */
export async function readFontInfo(bytes: ArrayBuffer, fileName: string): Promise<FontInfo> {
	const fallback = infoFromName(fileName);
	try {
		const tables = await fontTables(bytes);
		if (!tables) return fallback;
		const names = tables.name ? readNames(tables.name) : new Map<number, string>();
		const family = cleanFamily(names.get(16) ?? names.get(1) ?? "") || fallback.family;
		const sub = names.get(17) ?? names.get(2) ?? "";
		let weight = fallback.weight;
		let italic = /italic|oblique/i.test(sub);
		if (tables["OS/2"] && tables["OS/2"].byteLength >= 64) {
			const os2 = new DataView(tables["OS/2"]);
			const w = os2.getUint16(4);
			if (w >= 1 && w <= 1000) weight = Math.min(900, Math.max(100, Math.round(w / 100) * 100));
			if (os2.getUint16(62) & 1) italic = true;
		} else {
			weight = WEIGHT_WORDS.find(([re]) => re.test(sub))?.[1] ?? weight;
		}
		return { family, weight, style: italic ? "italic" : "normal" };
	} catch {
		return fallback;
	}
}

type Tables = Partial<Record<"name" | "OS/2", ArrayBuffer>>;

/** The name and OS/2 tables of a TrueType/OpenType or WOFF file (WOFF2 is not read: null). */
async function fontTables(bytes: ArrayBuffer): Promise<Tables | null> {
	const view = new DataView(bytes);
	const tag = view.getUint32(0);
	const wanted = new Set(["name", "OS/2"]);
	const out: Tables = {};
	if (tag === 0x00010000 || tag === 0x4f54544f /* OTTO */ || tag === 0x74727565 /* true */) {
		const count = view.getUint16(4);
		for (let i = 0; i < count; i++) {
			const at = 12 + i * 16;
			const name = tagText(view, at);
			if (!wanted.has(name)) continue;
			const offset = view.getUint32(at + 8);
			const length = view.getUint32(at + 12);
			out[name as keyof Tables] = bytes.slice(offset, offset + length);
		}
		return out;
	}
	if (tag === 0x774f4646 /* wOFF */) {
		const count = view.getUint16(12);
		for (let i = 0; i < count; i++) {
			const at = 44 + i * 20;
			const name = tagText(view, at);
			if (!wanted.has(name)) continue;
			const offset = view.getUint32(at + 4);
			const compressed = view.getUint32(at + 8);
			const original = view.getUint32(at + 12);
			const data = bytes.slice(offset, offset + compressed);
			out[name as keyof Tables] = compressed < original ? await inflate(data, "deflate") : data;
		}
		return out;
	}
	return null;
}

function tagText(view: DataView, at: number): string {
	return String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));
}

/** Names of a font's name table by id (1 family, 2 style, 16/17 their typographic forms), English first. */
function readNames(table: ArrayBuffer): Map<number, string> {
	const view = new DataView(table);
	const count = view.getUint16(2);
	const strings = view.getUint16(4);
	const out = new Map<number, string>();
	const rank = new Map<number, number>();
	for (let i = 0; i < count; i++) {
		const at = 6 + i * 12;
		const platform = view.getUint16(at);
		const language = view.getUint16(at + 4);
		const id = view.getUint16(at + 6);
		if (![1, 2, 16, 17].includes(id)) continue;
		const length = view.getUint16(at + 8);
		const offset = strings + view.getUint16(at + 10);
		let text = "";
		if (platform === 3 || platform === 0) {
			for (let j = 0; j + 1 < length; j += 2) text += String.fromCharCode(view.getUint16(offset + j));
		} else if (platform === 1) {
			for (let j = 0; j < length; j++) text += String.fromCharCode(view.getUint8(offset + j));
		} else continue;
		// English (Windows 0x409, Mac 0) wins over other languages.
		const r = (platform === 3 && language === 0x409) || (platform === 1 && language === 0) ? 2 : 1;
		if ((rank.get(id) ?? 0) >= r || !text.trim()) continue;
		rank.set(id, r);
		out.set(id, text.trim());
	}
	return out;
}

async function inflate(data: ArrayBuffer, format: "deflate" | "deflate-raw"): Promise<ArrayBuffer> {
	const stream = new ReadableStream<Uint8Array>({
		start(c) {
			c.enqueue(new Uint8Array(data));
			c.close();
		},
	}).pipeThrough(new DecompressionStream(format) as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
	const reader = stream.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (let r = await reader.read(); !r.done; r = await reader.read()) {
		chunks.push(r.value);
		size += r.value.length;
	}
	const out = new Uint8Array(size);
	let at = 0;
	for (const c of chunks) {
		out.set(c, at);
		at += c.length;
	}
	return out.buffer;
}

/** The font files inside a zip archive (folders flattened, the macOS "__MACOSX" copies left out). */
export async function fontsInZip(bytes: ArrayBuffer): Promise<{ name: string; data: ArrayBuffer }[]> {
	const view = new DataView(bytes);
	// The end of the central directory: its signature, searched from the end (a comment may follow).
	let end = -1;
	for (let i = bytes.byteLength - 22; i >= Math.max(0, bytes.byteLength - 65557); i--) {
		if (view.getUint32(i, true) === 0x06054b50) {
			end = i;
			break;
		}
	}
	if (end < 0) return [];
	const count = view.getUint16(end + 10, true);
	let at = view.getUint32(end + 16, true);
	const out: { name: string; data: ArrayBuffer }[] = [];
	for (let i = 0; i < count && at + 46 <= bytes.byteLength; i++) {
		if (view.getUint32(at, true) !== 0x02014b50) break;
		const method = view.getUint16(at + 10, true);
		const size = view.getUint32(at + 20, true);
		const nameLength = view.getUint16(at + 28, true);
		const extra = view.getUint16(at + 30, true);
		const comment = view.getUint16(at + 32, true);
		const local = view.getUint32(at + 42, true);
		const path = new TextDecoder().decode(new Uint8Array(bytes, at + 46, nameLength));
		at += 46 + nameLength + extra + comment;
		const name = path.split("/").pop() ?? "";
		if (path.startsWith("__MACOSX/") || name.startsWith("._") || !isFontFile(name)) continue;
		const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
		const raw = bytes.slice(start, start + size);
		if (method === 0) out.push({ name, data: raw });
		else if (method === 8) out.push({ name, data: await inflate(raw, "deflate-raw") });
	}
	return out;
}

import { describe, expect, it } from "vitest";
import { fontsInZip, infoFromName, readFontInfo } from "./font-files";

async function squeeze(data: Uint8Array, format: "deflate" | "deflate-raw"): Promise<Uint8Array> {
	const stream = new ReadableStream<Uint8Array>({
		start(c) {
			c.enqueue(data);
			c.close();
		},
	}).pipeThrough(new CompressionStream(format) as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
	const reader = stream.getReader();
	const chunks: number[] = [];
	for (let r = await reader.read(); !r.done; r = await reader.read()) chunks.push(...r.value);
	return new Uint8Array(chunks);
}

/** A tiny sfnt (or WOFF) with a name table (family, style) and an OS/2 table (weight, italic). */
async function font(family: string, style: string, weight: number, italic: boolean, woff = false): Promise<ArrayBuffer> {
	const utf16 = (s: string) => {
		const b = new Uint8Array(s.length * 2);
		for (let i = 0; i < s.length; i++) b[i * 2 + 1] = s.charCodeAt(i);
		return b;
	};
	const strs = [utf16(family), utf16(style)];
	const name = new Uint8Array(6 + 2 * 12 + strs[0]!.length + strs[1]!.length);
	const nv = new DataView(name.buffer);
	nv.setUint16(2, 2);
	nv.setUint16(4, 6 + 24);
	let off = 0;
	[1, 2].forEach((id, i) => {
		const at = 6 + i * 12;
		nv.setUint16(at, 3);
		nv.setUint16(at + 2, 1);
		nv.setUint16(at + 4, 0x409);
		nv.setUint16(at + 6, id);
		nv.setUint16(at + 8, strs[i]!.length);
		nv.setUint16(at + 10, off);
		name.set(strs[i]!, 30 + off);
		off += strs[i]!.length;
	});
	const os2 = new Uint8Array(96);
	const ov = new DataView(os2.buffer);
	ov.setUint16(4, weight);
	ov.setUint16(62, italic ? 1 : 0);
	const tables: [string, Uint8Array][] = [["OS/2", os2], ["name", name]];
	if (!woff) {
		const head = 12 + tables.length * 16;
		const out = new Uint8Array(head + name.length + os2.length);
		const v = new DataView(out.buffer);
		v.setUint32(0, 0x00010000);
		v.setUint16(4, tables.length);
		let at = head;
		tables.forEach(([tag, data], i) => {
			for (let j = 0; j < 4; j++) out[12 + i * 16 + j] = tag.charCodeAt(j);
			v.setUint32(12 + i * 16 + 8, at);
			v.setUint32(12 + i * 16 + 12, data.length);
			out.set(data, at);
			at += data.length;
		});
		return out.buffer;
	}
	// As WOFF does: compressed only when that is smaller.
	const packed: (readonly [string, Uint8Array, number])[] = [];
	for (const [tag, data] of tables) {
		const z = await squeeze(data, "deflate");
		packed.push([tag, z.length < data.length ? z : data, data.length] as const);
	}
	const head = 44 + tables.length * 20;
	const out = new Uint8Array(head + packed.reduce((n, p) => n + p[1].length, 0));
	const v = new DataView(out.buffer);
	v.setUint32(0, 0x774f4646);
	v.setUint16(12, tables.length);
	let at = head;
	packed.forEach(([tag, data, size], i) => {
		for (let j = 0; j < 4; j++) out[44 + i * 20 + j] = tag.charCodeAt(j);
		v.setUint32(44 + i * 20 + 4, at);
		v.setUint32(44 + i * 20 + 8, data.length);
		v.setUint32(44 + i * 20 + 12, size);
		out.set(data, at);
		at += data.length;
	});
	return out.buffer;
}

/** A zip with these files, the first stored, the others deflated. */
async function zip(files: [string, Uint8Array][]): Promise<ArrayBuffer> {
	const parts: Uint8Array[] = [];
	const central: Uint8Array[] = [];
	let offset = 0;
	for (const [i, [name, data]] of files.entries()) {
		const method = i === 0 ? 0 : 8;
		const body = method ? await squeeze(data, "deflate-raw") : data;
		const nameBytes = new TextEncoder().encode(name);
		const local = new Uint8Array(30 + nameBytes.length);
		const lv = new DataView(local.buffer);
		lv.setUint32(0, 0x04034b50, true);
		lv.setUint16(8, method, true);
		lv.setUint32(18, body.length, true);
		lv.setUint16(26, nameBytes.length, true);
		local.set(nameBytes, 30);
		const c = new Uint8Array(46 + nameBytes.length);
		const cv = new DataView(c.buffer);
		cv.setUint32(0, 0x02014b50, true);
		cv.setUint16(10, method, true);
		cv.setUint32(20, body.length, true);
		cv.setUint16(28, nameBytes.length, true);
		cv.setUint32(42, offset, true);
		c.set(nameBytes, 46);
		parts.push(local, body);
		central.push(c);
		offset += local.length + body.length;
	}
	const size = central.reduce((n, c) => n + c.length, 0);
	const end = new Uint8Array(22);
	const ev = new DataView(end.buffer);
	ev.setUint32(0, 0x06054b50, true);
	ev.setUint16(10, files.length, true);
	ev.setUint32(12, size, true);
	ev.setUint32(16, offset, true);
	const all = [...parts, ...central, end];
	const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const p of all) {
		out.set(p, at);
		at += p.length;
	}
	return out.buffer;
}

describe("font files", () => {
	it("reads family, weight and style from the font itself", async () => {
		expect(await readFontInfo(await font("Inter Display", "Thin Italic", 100, true), "x.ttf")).toEqual({ family: "Inter Display", weight: 100, style: "italic" });
		expect(await readFontInfo(await font("Lora", "Regular", 400, false, true), "x.woff")).toEqual({ family: "Lora", weight: 400, style: "normal" });
	});

	it("falls back to the file name", async () => {
		expect(infoFromName("Montserrat-ExtraLightItalic.woff2")).toEqual({ family: "Montserrat", weight: 200, style: "italic" });
		expect(infoFromName("Roboto_Thin.ttf")).toEqual({ family: "Roboto", weight: 100, style: "normal" });
		expect(infoFromName("Inter[wght].ttf").family).toBe("Inter");
		expect((await readFontInfo(new ArrayBuffer(16), "Lato-Black.woff2")).weight).toBe(900);
	});

	it("takes the font files out of a zip, stored or compressed, leaving the rest", async () => {
		const a = new Uint8Array(await font("A", "Regular", 400, false));
		const b = new Uint8Array(await font("B", "Light", 300, false));
		const out = await fontsInZip(await zip([["static/A-Regular.ttf", a], ["__MACOSX/static/._B.ttf", b], ["OFL.txt", new Uint8Array(3)], ["B-Light.otf", b]]));
		expect(out.map((f) => f.name)).toEqual(["A-Regular.ttf", "B-Light.otf"]);
		expect(new Uint8Array(out[1]!.data)).toEqual(b);
		expect((await readFontInfo(out[1]!.data, out[1]!.name)).weight).toBe(300);
	});
});

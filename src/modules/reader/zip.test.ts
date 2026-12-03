import { describe, expect, it } from "vitest";
import { ZipArchive } from "./zip";

/** A ZIP with one stored and one deflated entry, built by hand. */
async function deflate(data: Uint8Array): Promise<Uint8Array> {
	const stream = new Blob([data as unknown as ArrayBuffer]).stream().pipeThrough(new CompressionStream("deflate-raw" as CompressionFormat));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function makeZip(files: { name: string; data: Uint8Array; deflate: boolean }[]): Promise<Uint8Array> {
	const enc = new TextEncoder();
	const locals: Uint8Array[] = [];
	const centrals: Uint8Array[] = [];
	let offset = 0;
	for (const f of files) {
		const name = enc.encode(f.name);
		const body = f.deflate ? await deflate(f.data) : f.data;
		const local = new Uint8Array(30 + name.length + body.length);
		const lv = new DataView(local.buffer);
		lv.setUint32(0, 0x04034b50, true);
		lv.setUint16(8, f.deflate ? 8 : 0, true);
		lv.setUint32(18, body.length, true);
		lv.setUint32(22, f.data.length, true);
		lv.setUint16(26, name.length, true);
		local.set(name, 30);
		local.set(body, 30 + name.length);
		const central = new Uint8Array(46 + name.length);
		const cv = new DataView(central.buffer);
		cv.setUint32(0, 0x02014b50, true);
		cv.setUint16(10, f.deflate ? 8 : 0, true);
		cv.setUint32(20, body.length, true);
		cv.setUint32(24, f.data.length, true);
		cv.setUint16(28, name.length, true);
		cv.setUint32(42, offset, true);
		central.set(name, 46);
		locals.push(local);
		centrals.push(central);
		offset += local.length;
	}
	const dirSize = centrals.reduce((n, c) => n + c.length, 0);
	const end = new Uint8Array(22);
	const ev = new DataView(end.buffer);
	ev.setUint32(0, 0x06054b50, true);
	ev.setUint16(8, files.length, true);
	ev.setUint16(10, files.length, true);
	ev.setUint32(12, dirSize, true);
	ev.setUint32(16, offset, true);
	const all = [...locals, ...centrals, end];
	const out = new Uint8Array(all.reduce((n, a) => n + a.length, 0));
	let p = 0;
	for (const a of all) {
		out.set(a, p);
		p += a.length;
	}
	return out;
}

describe("zip", () => {
	it("reads stored and deflated entries", async () => {
		const enc = new TextEncoder();
		const zip = new ZipArchive(await makeZip([
			{ name: "mimetype", data: enc.encode("application/epub+zip"), deflate: false },
			{ name: "OEBPS/ch 1.xhtml", data: enc.encode("<p>hello hello hello</p>".repeat(20)), deflate: true },
		]));
		expect(await zip.text("mimetype")).toBe("application/epub+zip");
		expect(await zip.text("OEBPS/ch 1.xhtml")).toBe("<p>hello hello hello</p>".repeat(20));
		expect(await zip.text("OEBPS/ch%201.xhtml")).toBe("<p>hello hello hello</p>".repeat(20));
		expect(await zip.read("nope")).toBeNull();
	});
});

import { describe, expect, it } from "vitest";
import { booxCanvas, readBooxNotes, rulingOf, thin } from "./boox-note";

// A small ".note" made here, piece by piece as the real ones are.
const enc = new TextEncoder();
const join = (...p: (Uint8Array | number[])[]) => Uint8Array.from(p.flatMap((x) => [...x]));
const varint = (n: number): number[] => (n < 128 ? [n] : [(n & 127) | 128, ...varint(Math.floor(n / 128))]);
const bytes = (f: number, v: string | Uint8Array) => {
	const b = typeof v === "string" ? enc.encode(v) : v;
	return join(varint(f * 8 + 2), varint(b.length), b);
};
const int = (f: number, n: number) => join(varint(f * 8), varint(n));
const float = (f: number, n: number) => join(varint(f * 8 + 5), new Uint8Array(new Float32Array([n]).buffer));
function zip(files: Record<string, Uint8Array>): Uint8Array {
	const parts: Uint8Array[] = [];
	const dir: Uint8Array[] = [];
	let at = 0;
	const le = (n: number, size: number) => Array.from({ length: size }, (_, i) => (n >>> (8 * i)) & 255);
	for (const [name, b] of Object.entries(files)) {
		const n = enc.encode(name);
		const sizes = [...le(0, 4), ...le(b.length, 4), ...le(b.length, 4), ...le(n.length, 2), 0, 0];
		const local = join([0x50, 0x4b, 3, 4, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0], sizes, n, b);
		dir.push(join([0x50, 0x4b, 1, 2, 20, 0, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0], sizes, new Array<number>(10).fill(0), le(at, 4), n));
		parts.push(local);
		at += local.length;
	}
	const d = join(...dir);
	return join(...parts, d, [0x50, 0x4b, 5, 6, 0, 0, 0, 0], le(dir.length, 2), le(dir.length, 2), le(d.length, 4), le(at, 4), [0, 0]);
}
const id = (c: string) => c.repeat(36);
function points(strokes: [string, [number, number, number][]][]): Uint8Array {
	const head = new Uint8Array(76);
	const body: Uint8Array[] = [];
	const table: Uint8Array[] = [];
	let at = 76;
	for (const [sid, pts] of strokes) {
		const b = new Uint8Array(4 + 16 * pts.length);
		const v = new DataView(b.buffer);
		pts.forEach(([x, y, p], i) => {
			v.setFloat32(4 + 16 * i, x);
			v.setFloat32(8 + 16 * i, y);
			v.setInt8(12 + 16 * i, -20);
			v.setInt8(13 + 16 * i, 30);
			v.setUint16(14 + 16 * i, p);
		});
		const row = new Uint8Array(44);
		row.set(enc.encode(sid));
		new DataView(row.buffer).setUint32(36, at);
		new DataView(row.buffer).setUint32(40, b.length);
		body.push(b);
		table.push(row);
		at += b.length;
	}
	const end = new Uint8Array(4);
	new DataView(end.buffer).setUint32(0, at);
	return join(head, ...body, ...table, end);
}
const shape = (sid: string, kind: number, extra: Uint8Array = new Uint8Array()) => bytes(1, join(bytes(1, sid), int(4, 0xffff0000), float(5, 2.5), int(12, kind), extra));
const page = (pid: string, order: number) => bytes(1, join(bytes(1, pid), float(4, order)));
const [A, B] = [id("a"), id("b")];
const sample = zip({
	"doc/note/pb/note_info": bytes(1, join(bytes(1, "doc"), bytes(6, "Lesson"))),
	"doc/virtual/page/pb/x": join(page(B, 2), page(A, 1)),
	"doc/pageModel/pb/x": bytes(1, join(bytes(1, A), bytes(7, '{"right":1404.0,"bottom":1872.0}'))),
	[`doc/point/${A}/p#points`]: points([
		[id("1"), [[100, 100, 2048], [110, 100, 2048], [120, 100, 2048], [120, 200, 4095]]],
		[id("2"), [[10, 10, 1]]],
		[id("3"), [[5, 5, 1]]],
		[id("4"), [[700, 900, 0], [800, 950, 0]]],
	]),
	[`doc/shape/${A}#s#1.zip`]: zip({
		s: join(
			shape(id("1"), 2, bytes(8, '{"values":[1,0,50,0,1,0,0,0,1]}')),
			shape(id("2"), 2000),
			shape(id("3"), 777),
			shape(id("4"), 33, bytes(10, `{"docBean":{"documentId":"doc","pageId":"${B}"}}`)),
		),
	}),
});

describe("a note of the Boox", () => {
	it("is read: pages in order, strokes where they were moved, links, what is unknown counted", async () => {
		const [note] = await readBooxNotes(sample);
		expect([note!.title, note!.width, note!.height, note!.skipped]).toEqual(["Lesson", 1404, 1872, 1]);
		expect(note!.pages.map((p) => [p.id, p.strokes.length])).toEqual([[A, 1], [B, 0]]);
		const s = note!.pages[0]!.strokes[0]!;
		expect([s.tool, s.color, s.size]).toEqual(["ballpoint", "#ff0000", 2.5]);
		expect(s.points.map((p) => [p.x, p.y, p.tiltX, p.tiltY])).toEqual([[150, 100, -20, 30], [170, 100, -20, 30], [170, 200, -20, 30]]);
		expect(note!.pages[0]!.links).toEqual([{ x: 700, y: 900, page: B }]);
		await expect(readBooxNotes(zip({ "a.txt": enc.encode("x") }))).rejects.toThrow();
	});
	it("becomes a canvas: a sheet a page, as large as on the Boox", async () => {
		const [note] = await readBooxNotes(sample);
		let n = 0;
		const made = JSON.parse(booxCanvas(note!, () => `id${n++}`, (p) => `Page ${p}`)) as { nodes: { x: number; text: string; "x-opc": Record<string, unknown> }[]; "x-opc": { paper: Record<string, unknown> } };
		expect(made["x-opc"].paper).toMatchObject({ format: "custom", width: 157.2, height: 209.7, stacks: { "": { count: 2 } } });
		expect(made.nodes.map((m) => m.text)).toEqual(["✏️", "Page 2"]);
		expect(made.nodes[0]!.x / (157.2 * (96 / 25.4))).toBeCloseTo(150 / 1404, 1);
	});
	it("knows the ruling of a plain template", () => {
		const across = Array.from({ length: 20 }, (_, i) => `q 0 ${i * 10 + 3} m 400 ${i * 10 + 3} l S Q`).join("\n");
		const down = Array.from({ length: 20 }, (_, i) => `q ${i * 10} 0 m ${i * 10} 500 l S Q`).join("\n");
		expect(rulingOf(across, 400)).toEqual({ pattern: "lines", gap: 0.025 });
		expect(rulingOf(`${across}\n${down}`, 400)).toEqual({ pattern: "grid", gap: 0.025 });
		expect(rulingOf("0 0 m 10 10 l S", 400)).toBeNull();
	});
	it("keeps the points a line needs: corners and changes of pressure", () => {
		const line = Array.from({ length: 11 }, (_, i) => ({ x: i, y: 0, p: i < 5 ? 0.5 : 0.9 }));
		expect(thin(line).map((p) => p.x)).toEqual([0, 4, 5, 10]);
		expect(thin(line.slice(0, 1))).toHaveLength(1);
	});
});

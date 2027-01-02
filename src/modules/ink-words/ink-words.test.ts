import { describe, expect, it } from "vitest";
import { around, find, near, saidBy } from "./find";
import { inkLines, keyOf, toRead, unread, withOwn, wordsFor, type InkFile } from "./lines";

/** A stroke that fills a box, as a letter does. */
const letter = (id: string, x: number, y: number, w = 14, h = 20, tool = "ballpoint") => ({ id, tool, color: "#000", size: 2, pts: [x, y, 0.5, x + w, y + h / 2, 0.5, x, y + h, 0.5] });
const card = (id: string, strokes: unknown[], more: object = {}, x = 0, y = 0) => ({ id, type: "text", text: "✏️", x, y, width: 10, height: 10, "x-opc": { kind: "ink", strokes, ...more } });
const word = (name: string, n: number, x: number, y: number) => Array.from({ length: n }, (_, i) => letter(`${name}${i}`, x + i * 18, y + (i % 2) * 3));
const lines = (f: InkFile) => inkLines(f).map((l) => keyOf(l.ids));

describe("handwriting as lines", () => {
	it("joins letters, dots and words of a line, and keeps lines apart", () => {
		const a = word("a", 5, 0, 0);
		const b = word("b", 4, 130, 2);
		const c = word("c", 6, 0, 45);
		const dot = letter("dot", 20, -8, 1, 1);
		expect(lines({ nodes: [card("1", [...a, dot, ...c, ...b])] })).toEqual([keyOf([...a, dot, ...b].map((s) => s.id)), keyOf(c.map((s) => s.id))]);
	});
	it("follows a line that climbs, across drawings of the same place, at any size", () => {
		const up = Array.from({ length: 16 }, (_, i) => letter(`u${i}`, i * 18, -i * 5));
		expect(lines({ nodes: [card("1", up.slice(0, 8)), card("2", up.slice(8).map((s) => ({ ...s, pts: s.pts.map((v, i) => (i % 3 === 0 ? v - 50 : v)) })), {}, 50, 0)] })).toHaveLength(1);
		expect(lines({ nodes: [card("1", up, { inkScale: 1e-9 })] })).toHaveLength(1);
	});
	it("keeps pages and deep places apart, and leaves the highlighter out", () => {
		const f: InkFile = { nodes: [card("1", word("a", 3, 0, 0)), card("2", word("b", 3, 60, 0), { page: "p" }), card("3", [letter("h", 0, 0, 90, 10, "highlighter")])] };
		expect(lines(f)).toHaveLength(2);
		expect(inkLines({})).toEqual([]);
	});
	it("hands a line over 100 high from its own corner; a long rule is no word", () => {
		const r = toRead(inkLines({ nodes: [card("1", word("a", 3, 500, 700))] })[0]!)!;
		expect(r.height).toBe(100);
		expect(Math.min(...r.strokes.flat())).toBe(0);
		expect(toRead(inkLines({ nodes: [card("1", [letter("r", 0, 0, 400, 3)])] })[0]!)).toBeNull();
	});
});

describe("the words kept", () => {
	const a = word("a", 3, 0, 0);
	const b = word("b", 3, 0, 60);
	const file = (strokes: unknown[], inkWords: unknown[] = []): InkFile => ({ nodes: [card("1", strokes)], "x-opc": { v: 1, inkWords } });
	const ids = (s: { id: string }[]) => s.map((x) => x.id);
	it("reads only what is new, and forgets lines that are gone", () => {
		const kept = [{ ids: ids(a), text: "uno" }, { ids: ["gone"], text: "via" }];
		expect(unread(file([...a, ...b], kept)).map((l) => keyOf(l.ids))).toEqual([keyOf(ids(b))]);
		expect(wordsFor(file([...a, ...b], kept), new Map([[keyOf(ids(b)), { text: "due", alt: "two" }]]))).toEqual([{ ids: ids(a), text: "uno" }, { ids: ids(b), text: "due", alt: "two" }]);
		expect(unread(file(a, kept), true)).toHaveLength(1);
	});
	it("keeps what was written by hand, and does not read those strokes again", () => {
		const own = withOwn([], ids(a), "  la  mitrale ");
		expect(own).toEqual([{ ids: ids(a), text: "la mitrale", own: true }]);
		expect(unread(file([...a, ...b], own)).map((l) => keyOf(l.ids))).toEqual([keyOf(ids(b))]);
		expect(wordsFor(file([...a.slice(1), ...b], own), new Map())).toEqual([{ ids: ids(a).slice(1), text: "la mitrale", own: true }]);
		expect(withOwn(own, ids(a), "")).toEqual([]);
	});
});

describe("searching", () => {
	const notes = [
		{ path: "a", title: "Cuore", said: [{ text: "valvola mitrake", alt: "valve", ids: ["1"], read: true }, { text: "la pressione sale", card: "c" }] },
		{ path: "b", title: "Polmone", said: [{ text: "il cuore e l'aria" }] },
	];
	it("finds titles first, then words, forgiving what a machine read", () => {
		expect(find(notes, "cuore").map((f) => [f.path, f.said?.text])).toEqual([["a", undefined], ["b", "il cuore e l'aria"]]);
		expect(find(notes, "mitrale")[0]?.said?.ids).toEqual(["1"]);
		expect(find(notes, "valve").length).toBe(1);
		expect(find(notes, "presione")).toEqual([]);
		expect(find(notes, "  ")).toEqual([]);
	});
	it("compares nearly equal words", () => {
		expect(near("mitrale", "mitrake", 1)).toBe(true);
		expect(near("vena", "atrio", 1)).toBe(false);
		expect(near("", "ab", 1)).toBe(false);
	});
	it("says what a file says", () => {
		const f: InkFile = { nodes: [{ id: "n", x: 0, y: 0, type: "text", text: "vedi [[A#b|qui]]", "x-opc": { inkNote: { text: "nota" } } }, card("i", [])], "x-opc": { v: 1, inkData: "uno\n\ndue", inkWords: [{ ids: ["s"], text: "" }] } };
		expect(saidBy(f).map((s) => s.text)).toEqual(["uno", "due", "vedi qui", "nota"]);
		expect(around(`${"x ".repeat(100)}cuore ${"y ".repeat(100)}`, "cuore")).toContain("cuore");
	});
});

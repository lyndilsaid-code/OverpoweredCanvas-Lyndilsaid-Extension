import { describe, expect, it } from "vitest";
import { addedWords, joinSeen, readWords, readingLines, seenWords, spreadWords, wordItems, type OcrWord, type SeenWord } from "./ocr-words";

const row = (t: string, x: number, y: number, line: number, sure = 90, w = t.length * 10) => ["5", "1", "1", "1", line, "1", x, y, w, 20, sure, t].join("\t");
const w = (text: string, x: number, y: number, r: string): SeenWord => ({ text, x, y, w: text.length * 10, h: 20, sure: 90, row: r });
const said = (lines: SeenWord[][]) => lines.map((l) => l.map((q) => q.text).join(" "));
// A page 600 x 800, seen as it is and turned a quarter.
const flat = { scale: 1, convertToViewportPoint: (x: number, y: number): [number, number] => [x, 800 - y], convertToPdfPoint: (x: number, y: number): [number, number] => [x, 800 - y] };
const turned = { scale: 1, convertToViewportPoint: (x: number, y: number): [number, number] => [y, x], convertToPdfPoint: (x: number, y: number): [number, number] => [y, x] };

describe("words read from pictures", () => {
	it("leaves out what table lines and doubts leave behind", () => {
		const t = ["level\tx", row("|", 0, 0, 1), row("|Segno", 10, 0, 1), row("dubbio", 100, 0, 1, 10), row("più", 200, 0, 1), row(">", 260, 0, 1, 90), row("~", 300, 0, 1)].join("\n");
		expect(seenWords(t).map((q) => q.text)).toEqual(["Segno", "più", ">"]);
	});
	it("keeps the surer of two words seen in one place", () => {
		const t = [row("Ematuri", 128, 0, 1, 85, 99), row("maturia", 148, 4, 2, 69, 98), row("Edemi", 128, 18, 3)].join("\n");
		expect(seenWords(t).map((q) => q.text)).toEqual(["Ematuri", "Edemi"]);
	});
	it("reads a cell of two lines before the cell beside it", () => {
		const seen = [w("Edemi", 0, 0, "1"), w("Declivi", 200, 0, "1"), w("gravi", 280, 0, "1"), w("Palpebrali", 500, 0, "1"), w("(anasarca)", 200, 24, "2"), w("Febbre", 0, 90, "3"), w("Alta", 200, 90, "3")];
		expect(said(readingLines(seen))).toEqual(["Edemi", "Declivi gravi", "(anasarca)", "Palpebrali", "Febbre", "Alta"]);
	});
	it("a second look only adds words where there were none", () => {
		const a = [w("Ematuria", 0, 0, "1")];
		expect(joinSeen(a, [{ ...w("maturia", 12, 1, "1"), w: 68 }, w("Segno", 0, 50, "2")]).map((q) => q.text)).toEqual(["Ematuria", "Segno"]);
	});
	it("adds no word twice, nor over the page's own, and goes on with the lines", () => {
		const has: OcrWord[] = [{ text: "uno", rect: [0, 780, 30, 800], line: 4 }];
		const out = addedWords([[w("uno", 0, 0, "1"), w("due", 50, 0, "1")], [w("tre", 0, 40, "2")]], flat.convertToPdfPoint, has, [[0, 735, 40, 765]]);
		expect(out).toEqual([{ text: "due", rect: [50, 780, 80, 800], line: 5 }]);
	});
	it("are text items like the page's own, on a turned page too", () => {
		const words: OcrWord[] = [{ text: "la", rect: [100, 700, 120, 710], line: 1 }, { text: "", rect: [0, 0, 0, 0], line: 1 }, { text: "cura", rect: [130, 700, 170, 710], line: 1 }];
		const items = wordItems(words, flat);
		expect(items.map((i) => i.str)).toEqual(["la ", "", "cura"]);
		expect([items[0]!.width, items[2]!.width, items[2]!.hasEOL]).toEqual([30, 40, true]);
		expect(items[0]!.transform.map((v) => Math.round(v) || 0)).toEqual([10, 0, 0, 10, 100, 702]);
		const t = wordItems([{ text: "su", rect: [300, 50, 310, 90], line: 1 }], turned)[0]!;
		expect([t.width, t.height]).toEqual([40, 10]);
		expect(Math.round(t.transform[1]!)).toBe(10);
	});
	it("keeps the numbers when a word of the file can't be used", () => {
		const list = readWords({ pages: { "2": [{ text: "a", rect: [0, 0, 1, 1], line: 1 }, { text: 5 }, { text: "b", rect: [1, 0, 2, 1], line: 1, was: 3 }], x: [] } }).get(2)!;
		expect(list.map((q) => q.text)).toEqual(["a", "", "b"]);
		expect(list[2]!.was).toBe(3);
		expect(readWords(null).size).toBe(0);
	});
	it("spreads a corrected text over the words", () => {
		const words = [{ i: 3, text: "a" }, { i: 4, text: "b" }];
		expect([...spreadWords(words, "uno due tre")]).toEqual([[3, "uno"], [4, "due tre"]]);
		expect([...spreadWords(words, "uno")]).toEqual([[3, "uno"], [4, ""]]);
	});
});

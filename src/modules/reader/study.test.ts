import { describe, expect, it } from "vitest";
import { flowBlocks, type FlowItem } from "./reflow";
import { inPiece, joinPages, letters, pageList, pieceOf, readPages, readStudy, renameInStudy, spanOf, studyMarkdown, writeStudy, type Piece } from "./study";

const L = "a line of words that goes from one margin of the page to the other one";
const at = (i: number, str: string, x: number, y: number, more: Partial<FlowItem> = {}): FlowItem => ({ i, str, x, y, w: str.length * 5, size: 10, bold: false, ...more });
const read = (items: FlowItem[], figures: { x: number; y: number; w: number; h: number }[] = [], span?: number[]) => {
	const by = new Map(items.map((it) => [it.i, it]));
	return flowBlocks(items, figures, { w: 600, h: 800 }).flatMap((b) => pieceOf(b, by, "Lib/A.pdf", 3, () => "1,2,3,4", span) ?? []);
};

describe("a page as pieces", () => {
	it("titles, lists, bold words and words cut at the end of a line", () => {
		const p = read([at(0, "The title", 50, 80, { size: 20, bold: true, w: 90 }), at(1, `${L} obstruc-`, 50, 120), at(2, "tion of the", 50, 133), at(3, "ureter", 110, 133, { bold: true }), at(4, "ends * here.", 145, 133), at(5, "• first point", 50, 200), at(6, "2) second_point", 50, 213)]);
		expect(p[0]!.md).toMatch(/^#+ The title$/);
		expect(p[1]!.md).toBe(`${L} obstruction of the **ureter** ends \\* here.`);
		expect(p[1]!.at).toEqual(["page=3&selection=1,0,4,12"]);
		expect(p.slice(2).map((x) => x.md)).toEqual(["- first point", "2. second\\_point"]);
	});
	it("only the words chosen", () => {
		const p = read([at(0, L, 50, 120), at(1, L, 50, 133), at(2, "and its end.", 50, 146)], [], [1, 7, 2, 7]);
		expect(p).toHaveLength(1);
		expect(p[0]!.md).toBe(`${L.slice(7)} and its`);
		expect(p[0]!.at).toEqual(["page=3&selection=1,7,2,7"]);
	});
	it("a figure is a link to its place", () => {
		const p = read([at(0, L, 50, 100), at(1, "ends here.", 50, 113), at(2, "After it.", 50, 300)], [{ x: 60, y: 150, w: 300, h: 120 }]);
		expect(p[1]!.md).toBe("![[Lib/A.pdf#page=3&rect=1,2,3,4]]");
	});
});

describe("the note", () => {
	const pieces: Piece[] = [{ id: "a", book: "Lib/A.pdf", at: ["page=3&selection=0,0,4,2"], color: "#fff3bf", md: "## One" }, { id: "b", md: "My words\n\nin two paragraphs" }, { id: "c", book: "Lib/A.pdf", at: ["page=4&selection=0,0,4,2"], in: 2, md: "- point" }];
	it("comes back as it was", () => {
		expect(readStudy(writeStudy(pieces))).toEqual(pieces);
	});
	it("keeps what was written by hand, and ids apart", () => {
		const text = writeStudy([pieces[0]!, pieces[0]!]).replace("---\n\n", "---\nHello\n\n");
		const back = readStudy(text);
		expect(back.map((p) => p.md)).toEqual(["Hello", "## One", "## One"]);
		expect(new Set(back.map((p) => p.id)).size).toBe(3);
		expect(readStudy("%%opc-piece {broken}%%\nstill here")[0]!.md).toBe("still here");
	});
	it("follows a PDF that moved", () => {
		const fig: Piece = { id: "f", book: "Lib/A.pdf", at: ["page=3&rect=1,2,3,4"], md: "![[Lib/A.pdf#page=3&rect=1,2,3,4]]" };
		const back = readStudy(renameInStudy(writeStudy([...pieces, fig]), "Lib/A.pdf", "B.pdf"));
		expect(back.map((p) => p.book)).toEqual(["B.pdf", undefined, "B.pdf", "B.pdf"]);
		expect(back[3]!.md).toContain("![[B.pdf#page=3");
	});
	it("written out clean, with the sources", () => {
		const md = studyMarkdown(pieces, (b, p) => `(${b} ${pageList(p)})`, () => "");
		expect(md).toBe("## One\n\n(Lib/A.pdf 3)\n\nMy words\n\nin two paragraphs\n\n\t\t- point\n\n(Lib/A.pdf 4)\n");
	});
	it("a sentence over two pages is one piece", () => {
		const a: Piece = { id: "a", book: "A", at: ["page=3&selection=9,0,9,5"], on: true, md: "the obstruc-" };
		const b: Piece = { id: "b", book: "A", at: ["page=4&selection=1,0,1,5"], from: true, md: "tion ends." };
		const fig: Piece = { id: "f", book: "A", at: ["page=3&rect=1,2,3,4"], md: "![[x]]" };
		expect(joinPages([a, fig, b]).map((p) => [p.md, p.at!.length])).toEqual([["the obstruction ends.", 2], ["![[x]]", 1]]);
		expect(joinPages([a, { ...b, at: ["page=6&selection=1,0,1,5"] }])).toHaveLength(2);
	});
	it("pages as they are written", () => {
		expect(readPages("1-3, 9, 40-50", 42)).toEqual([1, 2, 3, 9, 40, 41, 42]);
		expect(pageList([5, 3, 4, 9, 9])).toBe("3–5, 9");
	});
});

describe("the same words in the book and in the piece", () => {
	it("finds the right one of two, whatever signs are between", () => {
		const page = letters(["The valve. ", "the valve obstruc-", "tion"]);
		const [a, b] = spanOf(page, "page=1&selection=0,0,2,4")!;
		const h = spanOf(page, "page=1&selection=1,4,1,9")!;
		const piece = letters(["The ", "valve", ". the valve obstruction"]);
		expect(inPiece(piece.text, page.text, a, b, h[0], h[1])).toEqual([11, 16]);
		expect(spanOf(page, "page=1&selection=0,10,0,11")).toBeNull();
	});
});

import { describe, expect, it } from "vitest";
import { figuresOf, flowBlocks, flowLoss, titleKey, type FlowItem } from "./reflow";
import { inOrder, tagsOf } from "./reflow-order";

let n = 0;
const at = (str: string, x: number, y: number, size = 10, bold = false): FlowItem => ({ i: n++, str, x, y, w: str.length * size * 0.5, size, bold });
const page = { w: 600, h: 800 };
const read = (items: FlowItem[], figures = [] as { x: number; y: number; w: number; h: number }[]) => {
	const by = new Map(items.map((it) => [it.i, it.str]));
	return flowBlocks(items, figures, page).map((b) => ({ ...b, text: b.parts.map((p) => (p.gap ? " " : "") + (p.soft ? by.get(p.i)!.slice(0, -1) : by.get(p.i)!)).join("") }));
};
const L = "a line of words that goes from one margin of the page to the other one"; // 350 wide

describe("a page's text put back together", () => {
	it("joins the lines of a paragraph, parts paragraphs and titles", () => {
		const b = read([at("The title", 50, 80, 20, true), at(L, 50, 120), at(L, 50, 133), at("and its end.", 50, 146), at(L, 50, 159), at("over here.", 50, 172), at(L, 50, 200)]);
		expect(b.map((x) => x.kind)).toEqual(["title", "text", "text", "text"]);
		expect(b[1]!.text).toBe(`${L} ${L} and its end.`);
	});
	it("a first line set in begins a paragraph even after a full line", () => {
		const b = read([at(L, 50, 120), at(`${L}.`, 50, 133), at(L, 64, 146), at(L, 50, 159)]);
		expect(b.map((x) => x.parts.length)).toEqual([2, 2]);
	});
	it("makes a word cut at the end of a line whole, keeping its letters' count", () => {
		const b = read([at(`${L} obstruc-`, 50, 120), at("tion of the ureter", 50, 133)]);
		expect(b).toHaveLength(1);
		expect(b[0]!.text).toContain("obstruction of");
		expect(b[0]!.parts[0]!.soft).toBe(true);
	});
	it("keeps bullets apart, their lines hung under them, deeper ones set in", () => {
		const b = read([at(`● ${L}`, 50, 120), at("goes on here", 60, 133), at("○ child", 86, 146), at("1. third", 50, 159)]);
		expect(b.map((x) => [x.bullet, x.level])).toEqual([[true, 0], [true, 2], [true, 0]]);
		expect(b[0]!.parts).toHaveLength(2);
	});
	it("a sentence goes on in the next column", () => {
		const col = "words that fill this whole narrow column here";
		const b = read([at(col, 50, 700), at(col, 50, 713), at("and then goes on in the second one, up there", 330, 90), at(col, 330, 103)]);
		expect(b).toHaveLength(1);
	});
	it("a figure stands between the same paragraphs, with the words that are in it", () => {
		const items = [at(L, 50, 100), at("ends here.", 50, 113), at("Kidney", 100, 200), at("Ureter", 200, 200), at("Stone", 150, 240), at("Figure 1. The way.", 50, 300), at(L, 50, 330)];
		const b = read(items, [{ x: 60, y: 150, w: 300, h: 120 }]);
		expect(b.map((x) => x.kind)).toEqual(["text", "figure", "text", "text"]);
		expect(b[1]!.parts.map((p) => p.i)).toEqual([items[2]!.i, items[3]!.i, items[4]!.i]);
		// One without words too, in the column it is in.
		const c = read([at(L, 50, 100), at("ends here.", 50, 113), at("After it.", 50, 300)], [{ x: 60, y: 150, w: 300, h: 120 }]);
		expect(c.map((x) => x.kind)).toEqual(["text", "figure", "text"]);
	});
	it("lines beside a picture, short for want of room, are one paragraph (1 Jan)", () => {
		const fig = [{ x: 230, y: 170, w: 170, h: 150 }];
		const beside = ["It is a matter on which they", "insist again and again, as", "in these infections the", "hands of the people (or not)", "have a part."];
		const lines = (x: number, last = 400) => [at(L, 50, 120), at("ends here.", 50, 133), ...beside.map((t, k) => at(t, x, 180 + k * 13)), at("Another one that begins here", x, 245), at("and goes on.", x, 258), at(L, 50, last), at("the end.", 50, last + 13)];
		const text = beside.join(" ");
		// At its right, with or without the picture being found.
		for (const f of [fig, []]) expect(read(lines(50), f).filter((b) => b.kind === "text").map((b) => b.text).slice(1, 3)).toEqual([text, "Another one that begins here and goes on."]);
		// At its left: no deeper than the rest.
		const right = read(lines(250), [{ x: 50, y: 170, w: 180, h: 150 }]).filter((b) => b.kind === "text");
		expect(right.map((b) => [b.text, b.level]).slice(1, 3)).toEqual([[text, 0], ["Another one that begins here and goes on.", 0]]);
		// A sentence that begins over the picture goes on beside it, and under it again.
		const through = read([at(L, 50, 150), at(L, 50, 163), ...beside.slice(0, 4).map((t, k) => at(k ? t : t.toLowerCase(), 250, 180 + k * 13)), at(`and under it ${L}`, 50, 232), at("it ends.", 50, 245)], [{ x: 50, y: 170, w: 180, h: 48 }]);
		expect(through.filter((b) => b.kind === "text")).toHaveLength(1);
	});
	it("short lines that are each a thing of their own stay apart", () => {
		expect(read([at(L, 50, 100), at(`${L}.`, 50, 113), at("Clean hands", 50, 140), at("Gloves", 50, 153), at("Gown", 50, 166), at("Mask", 50, 179)])).toHaveLength(5);
		expect(read([at(L, 50, 100), at(`${L}.`, 50, 113), at("water", 50, 140), at("soap", 50, 153), at("gel", 50, 166), at("gloves", 50, 179)])).toHaveLength(5);
	});
	it("no word is lost or said twice", () => {
		const items = [at("12", 300, 790, 8), at(L, 50, 100), at(" ", 400, 100), at("side", 580, 400), at("ends here.", 50, 113), at("Kidney", 100, 200)];
		const all = read(items, [{ x: 60, y: 150, w: 300, h: 120 }]).flatMap((b) => b.parts.map((p) => p.i));
		expect([...all].sort()).toEqual(items.map((it) => it.i).sort());
	});
});

describe("figures on a page", () => {
	const [cols, rows] = [100, 100];
	const grid = () => new Uint8Array(cols * rows);
	const box = (g: Uint8Array, x: number, y: number, w: number, h: number, rim = false) => {
		for (let b = y; b < y + h; b++) for (let a = x; a < x + w; a++) if (!rim || a === x || b === y || a === x + w - 1 || b === y + h - 1) g[b * cols + a] = 1;
	};
	it("finds a drawing, leaves lines, frames round text and colored grounds", () => {
		const [ink, text] = [grid(), grid()];
		box(ink, 10, 10, 30, 20);
		box(ink, 5, 50, 90, 1);
		box(ink, 5, 60, 60, 30, true);
		box(text, 8, 64, 54, 22);
		expect(figuresOf(ink, text, cols, rows, 10, 3)).toEqual([{ x: 10, y: 10, w: 30, h: 20 }]);
	});
	it("a table is one figure", () => {
		const [ink, text] = [grid(), grid()];
		for (let k = 0; k < 4; k++) (box(ink, 10, 10 + k * 12, 60, 1), box(ink, 10 + k * 20 - (k === 3 ? 1 : 0), 10, 1, 37));
		for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) box(text, 13 + c * 20, 14 + r * 12, 10, 5);
		expect(figuresOf(ink, text, cols, rows, 10, 3)).toHaveLength(1);
	});
});

describe("what the PDF itself says", () => {
	const words = (items: FlowItem[], tags: ReturnType<typeof tagsOf>) => flowBlocks(items, [], page, 10, tags).map((b) => [b.kind, b.level, b.parts.length]);
	const node = (role: string, id: string) => ({ role, children: [{ type: "content", id }] });
	const mark = (id: string, ...str: string[]) => [{ type: "beginMarkedContentProps", id }, ...str.map((s) => ({ str: s })), { type: "endMarkedContent" }];

	it("its tags part paragraphs the eye takes for one, and name the titles", () => {
		n = 0;
		const items = [at("Small heading", 50, 100), at(L, 50, 120), at(L, 50, 133), at(L, 50, 146), at(L, 50, 159)];
		expect(words(items, null)).toHaveLength(2);
		const tree = { role: "Root", children: [node("H2", "a"), node("P", "b"), node("P", "c")] };
		// The other reading cuts the words elsewhere.
		const tags = tagsOf(items, [...mark("a", "Small ", "heading"), ...mark("b", L, L), ...mark("c", L.slice(0, 9), L.slice(9) + L)], tree);
		expect(words(items, tags)).toEqual([["title", 2, 1], ["text", 0, 2], ["text", 0, 2]]);
	});
	it("a sentence torn in tags of one line each is whole again", () => {
		n = 0;
		const items = [at(L, 50, 100), at(`${L}.`, 50, 113), at("It is a matter on which", 50, 140), at("they insist again and as", 50, 153), at("in these infections the", 50, 166), at("hands have a part.", 50, 179)];
		const tree = { role: "Root", children: [node("P", "a"), ...[1, 2, 3, 4].map((k) => node("P", `l${k}`))] };
		const tags = tagsOf(items, [...mark("a", L, `${L}.`), ...[1, 2, 3, 4].flatMap((k) => mark(`l${k}`, items[k + 1]!.str))], tree);
		expect(tags).not.toBeNull();
		expect(words(items, tags)).toEqual([["text", 0, 2], ["text", 0, 4]]);
	});
	it("tags that say nothing, or are of other words, are left alone", () => {
		n = 0;
		const items = Array.from({ length: 10 }, (_, k) => at(L, 50, 100 + k * 13));
		const each = { role: "Root", children: items.map((_, k) => node("P", `p${k}`)) };
		expect(tagsOf(items, items.flatMap((it, k) => mark(`p${k}`, it.str)), each)).toBeNull();
		expect(tagsOf(items, mark("p0", "other words"), each)).toBeNull();
		expect(tagsOf(items, [], null)).toBeNull();
	});
	it("two columns written across the page are read one after the other", () => {
		n = 0;
		const row = "forty letters that fill a narrow column.";
		const across = [at("A title over both of the columns of this page, from side to side of it all, really", 50, 60)];
		for (let k = 0; k < 8; k++) across.push(at(`L${k} ${row}`, 50, 100 + k * 13), at(`R${k} ${row}`, 320, 100 + k * 13));
		expect(inOrder(across, 600, 10).map((it) => it.str.slice(0, 2)).join(" ")).toBe("A  L0 L1 L2 L3 L4 L5 L6 L7 R0 R1 R2 R3 R4 R5 R6 R7");
		// A table's short cells stay row by row, and columns written one by one stay as they are.
		const table = Array.from({ length: 8 }, (_, k) => [at(`a${k}`, 50, 100 + k * 13), at(`b${k}`, 320, 100 + k * 13)]).flat();
		expect(inOrder(table, 600, 10)).toEqual(table);
		const fine = [...across.filter((it) => it.x < 300), ...across.filter((it) => it.x > 300)];
		expect(inOrder(fine, 600, 10)).toEqual(fine);
	});
	it("small raised and lowered letters are told from small lines", () => {
		n = 0;
		const [a, up, b, low] = [at("grows at 10", 50, 100), at("5", 105, 96, 6), at("in H", 112, 100), at("2", 133, 102, 6)];
		const parts = flowBlocks([a, up, b, low, at("a small line", 50, 130, 6)], [], page, 10).flatMap((x) => x.parts);
		expect(parts.map((p) => p.rise ?? 0)).toEqual([0, 1, 0, -1, 0]);
	});
	it("a sentence cut by the end of the page is known on both sides", () => {
		n = 0;
		const one = flowBlocks([at("Over.", 50, 100), at(L, 50, 130), at(L, 50, 143), at("12", 300, 790)], [], page, 10);
		expect(one.map((b) => !!b.on)).toEqual([false, true, false]);
		const two = flowBlocks([at("and its end.", 50, 100), at(L, 50, 130)], [], page, 10);
		expect(two.map((b) => !!b.from)).toEqual([true, false]);
	});
});

describe("titles, sub-paragraphs and captions", () => {
	const kinds = (items: FlowItem[], titles: ReadonlyMap<string, number> | null = null) => flowBlocks(items, [], page, 10, null, titles).map((b) => [b.kind, b.level]);
	it("a title is as large on every page, whatever else is on it", () => {
		expect(kinds([at("Second level", 50, 100, 14), at(L, 50, 130)])).toEqual([["title", 2], ["text", 0]]);
		expect(kinds([at("Chapter", 50, 70, 20), at("Second level", 50, 100, 14), at(L, 50, 130)])).toEqual([["title", 1], ["title", 2], ["text", 0]]);
	});
	it("numbers in parts name the depth, also in letters as large as the text", () => {
		expect(kinds([at(`${L}.`, 50, 100), at("2.1.3 The ureter", 50, 113), at(L, 50, 126), at(L, 50, 139)])).toEqual([["text", 0], ["title", 3], ["text", 0]]);
		// A number that only begins a line of a sentence.
		expect(kinds([at(L, 50, 100), at("2.5 Units of it", 50, 113)])).toEqual([["text", 0]]);
	});
	it("bold or capital lines by themselves are small titles, the points of a list are not", () => {
		expect(kinds([at("1. Causes", 50, 100, 10, true), at(L, 50, 113), at(L, 50, 126)])).toEqual([["title", 4], ["text", 0]]);
		expect(kinds([at("1. one", 50, 100, 10, true), at("2. two", 50, 113, 10, true), at("3. three", 50, 126, 10, true)]).every(([k]) => k === "text")).toBe(true);
		expect(kinds([at("DIAGNOSIS", 50, 100), at(L, 50, 113), at(L, 50, 126)])).toEqual([["title", 4], ["text", 0]]);
	});
	it("the PDF's own contents name its titles", () => {
		const own = new Map([[titleKey("3 The bladder"), 2]]);
		expect(kinds([at(L, 50, 100), at("The bladder", 50, 113), at(L, 50, 126), at(L, 50, 139)], own)).toEqual([["text", 0], ["title", 2], ["text", 0]]);
		expect(titleKey("3.2) The Bladder")).toBe(titleKey("the bladder"));
	});
	it("a caption stands by its figure, a sentence on it does not move", () => {
		const area = { x: 60, y: 150, w: 300, h: 100 };
		const b = read([at(`${L}.`, 50, 100), at("Figure 2 shows the way of it all.", 50, 330), at("Fig. 2: the way", 60, 265, 8), at(L, 50, 300)], [area]);
		expect(b.map((x) => [x.kind, !!x.caption])).toEqual([["text", false], ["figure", false], ["text", true], ["text", false], ["text", false]]);
		expect(b[2]!.text).toContain("Fig. 2");
	});
});

describe("nothing is lost without a word", () => {
	it("finds words left out, said twice, and letters without a meaning", () => {
		const items = [at(L, 50, 100), at("ends here.", 50, 113), at("side", 580, 400)];
		const blocks = flowBlocks(items, [], page, 10);
		expect(flowLoss(items, blocks)).toEqual({ missing: [], twice: 0, strange: 0 });
		const cut = blocks.map((b) => ({ ...b, parts: b.parts.filter((p) => p.i !== items[1]!.i) }));
		expect(flowLoss(items, cut).missing).toEqual([items[1]!.i]);
		expect(flowLoss(items, [...blocks, blocks[0]!]).twice).toBeGreaterThan(0);
		expect(flowLoss([at("\ue010".repeat(40), 50, 100)], []).strange).toBe(40);
		expect(flowLoss([at("\uf0b7", 50, 100), at(L, 60, 100)], []).strange).toBe(0);
	});
});

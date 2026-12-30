import { describe, expect, it } from "vitest";
import { figuresOf, flowBlocks, type FlowItem } from "./reflow";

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

import { describe, expect, it } from "vitest";
import { flowBlocks } from "./flow";
import { columnWidth, flowSections, pickCut, readLayout, sheetPositions, type PageFormatSpec, type SectionItem } from "./pages";

const fmt = (columns = 1, book = false, width = 800, height = 1000): PageFormatSpec => ({ width, height, margin: 100, columns, gap: 20, book, bookLevel: 2 });
const item = (kind: SectionItem["kind"], height: number, section = 0, level?: number): SectionItem => ({ kind, height, indent: 0, section, ...(level ? { level } : {}) });

describe("flowSections", () => {
	it("with one column lays out as before", () => {
		const items = [item("para", 300), item("heading", 40, 0, 1), item("para", 300), item("para", 400)];
		const a = flowSections(items, [fmt()], 10);
		const b = flowBlocks(items, { width: 800, height: 1000, margin: 100, em: 10 });
		expect(a.placed).toEqual(b.placed);
		expect(a.sheets.map((s) => s.height)).toEqual(b.sheets);
	});

	it("fills a column, then the next, then the next page", () => {
		const f = fmt(2);
		const r = flowSections([item("para", 500), item("para", 500), item("para", 500), item("para", 500)], [f], 10);
		const cw = columnWidth(f);
		expect(cw).toBe(290);
		expect(r.placed.map((p) => p && [p.sheet, p.x, p.y])).toEqual([
			[0, 100, 100],
			[0, 410, 100],
			[1, 100, 100],
			[1, 410, 100],
		]);
	});

	it("book mode: headings run across, the text under them in columns of even height", () => {
		const r = flowSections([item("heading", 40, 0, 1), item("para", 100), item("para", 100), item("para", 100), item("para", 100), item("heading", 40, 0, 2), item("para", 50)], [fmt(2, true)], 10);
		const p = r.placed.map((x) => x!);
		expect(p[0]).toMatchObject({ x: 100, w: 600 });
		// Two in each column.
		expect(p.slice(1, 5).map((x) => x.x)).toEqual([100, 100, 410, 410]);
		expect(p[3]!.y).toBe(p[1]!.y);
		// The next heading starts a new row below both columns.
		expect(p[5]!.y).toBeGreaterThan(p[2]!.y + p[2]!.h);
		expect(p[5]!.w).toBe(600);
	});

	it("a page format from a block on starts a new sheet of that format", () => {
		const r = flowSections([item("para", 100), item("para", 100, 1), item("para", 100, 1)], [fmt(), fmt(1, false, 1000, 800)], 10);
		expect(r.sheets.map((s) => [s.section, s.width, s.height])).toEqual([
			[0, 800, 1000],
			[1, 1000, 800],
		]);
		expect(r.placed[1]).toMatchObject({ sheet: 1, w: 800 });
	});

	it("places sheets down (centered) or across", () => {
		const sheets = [{ width: 800, height: 1000 }, { width: 1000, height: 800 }];
		expect(sheetPositions(sheets, 40, false)).toEqual([{ x: 100, y: 0 }, { x: 0, y: 1040 }]);
		expect(sheetPositions(sheets, 40, true)).toEqual([{ x: 0, y: 0 }, { x: 840, y: 0 }]);
	});

	it("reads a saved layout", () => {
		expect(readLayout({ landscape: true, columns: 5, pages: [{ a: { b: "k", n: 0, line: 4 }, columns: 2 }, { a: 3 }] })).toEqual({ landscape: true, pages: [{ a: { b: "k", n: 0, line: 4 }, columns: 2 }] });
	});
});

describe("page breaks (23 Dec)", () => {
	const lines = (h: number, line = 20) => () => Array.from({ length: Math.floor(h / line) - 1 }, (_, k) => (k + 1) * line);
	it("a text block that does not fit at a page's foot goes on, from a line, on the next page", () => {
		const items: SectionItem[] = [item("para", 700), { ...item("para", 300), split: true, breaks: lines(300) }];
		const r = flowSections(items, [fmt()], 10);
		const p = r.placed[1]!;
		expect(p.sheet).toBe(0);
		expect(p.full).toBe(300);
		// The room left: 800 - 700 - the gap (7.5) = 92.5: cut at the last line above it (80).
		expect(p.h).toBe(80);
		expect(r.pieces).toEqual([{ index: 1, sheet: 1, x: 100, y: 100, w: 600, h: 220, from: 80 }]);
	});
	it("a block taller than a whole page goes on over as many pages as it needs", () => {
		const r = flowSections([{ ...item("para", 2000), split: true, breaks: lines(2000) }], [fmt()], 10);
		expect(r.placed[0]!.h).toBe(800);
		expect(r.pieces.map((p) => [p.sheet, p.from, p.h])).toEqual([
			[1, 800, 800],
			[2, 1600, 400],
		]);
		expect(r.sheets.every((s) => s.height === 1000)).toBe(true);
	});
	it("without breaks it moves whole and a frame fills the room it leaves", () => {
		const r = flowSections([item("para", 600), { ...item("table", 300), fill: true }], [fmt()], 10);
		expect(r.placed[1]!.sheet).toBe(1);
		expect(r.fillers).toEqual([{ sheet: 0, x: 100, y: 707.5, w: 600, h: 192.5 }]);
	});
	it("margins above and below of their own", () => {
		const f = { ...fmt(), top: 20, bottom: 30 };
		const r = flowSections([item("para", 900), item("para", 100)], [f], 10);
		expect(r.placed[0]!.y).toBe(20);
		// 1000 - 20 - 30 = 950 of text: the second block (gap 7.5) does not fit.
		expect(r.placed[1]!.sheet).toBe(1);
	});
	it("continuous: one sheet as tall as the text", () => {
		const f = { ...fmt(), continuous: true };
		const r = flowSections([item("para", 900), item("para", 900), item("para", 900)], [f], 10);
		expect(r.sheets.length).toBe(1);
		expect(r.sheets[0]!.height).toBe(900 * 3 + 7.5 * 2 + 200);
	});
	it("pickCut: the lowest line that fits, never a lonely line on either side", () => {
		expect(pickCut([20, 40, 60, 80], 100, 0, 70, 16)).toBe(60);
		expect(pickCut([20, 40, 60, 80, 90], 100, 0, 95, 16)).toBe(80);
		expect(pickCut([20, 40], 100, 0, 10, 16)).toBe(0);
	});
});

describe("book mode, redone (23 Dec)", () => {
	const lines = (h: number, line = 20) => () => Array.from({ length: Math.floor(h / line) - 1 }, (_, k) => (k + 1) * line);
	it("columns grow to the column height, then the text goes on in a new row under a line", () => {
		const f = { ...fmt(2, true), rowShare: 0.25 };
		// Text height 800: a row is 200 tall. Six blocks of 90: two per column, two columns, then a new row.
		const items = [item("heading", 40, 0, 1), ...Array.from({ length: 6 }, () => ({ ...item("para", 90), starts: true }))];
		const r = flowSections(items, [f], 10);
		const p = r.placed.map((x) => x!);
		expect(p.slice(1, 5).map((x) => x.x)).toEqual([100, 100, 410, 410]);
		expect(p[5]!.x).toBe(100);
		expect(p[5]!.y).toBeGreaterThan(p[2]!.y + p[2]!.h);
		const kinds = r.rules.map((x) => x.kind);
		expect(kinds).toContain("row");
		expect(kinds).toContain("column");
		expect(kinds).toContain("block");
		expect(r.rules.every((x) => x.group === 0)).toBe(true);
	});
	it("a second heading opens its section with a line of its own color", () => {
		const r = flowSections([item("heading", 40, 0, 1), item("para", 50), item("heading", 40, 0, 2), item("para", 50)], [fmt(2, true)], 10);
		const sec = r.rules.filter((x) => x.kind === "section");
		expect(sec).toHaveLength(1);
		expect(sec[0]!.group).toBe(2);
		expect(sec[0]!.y).toBeLessThan(r.placed[2]!.y);
	});
	it("in columns a block that does not fit goes on in the next column from a line", () => {
		const r = flowSections([item("para", 700), { ...item("para", 300), split: true, breaks: lines(300) }], [fmt(2)], 10);
		const p = r.placed[1]!;
		expect(p.full).toBe(300);
		expect(p.x).toBe(100);
		expect(r.pieces[0]).toMatchObject({ index: 1, sheet: 0, x: 410, y: 100, from: p.h });
	});
	it("three pages side by side, in rows going down", () => {
		const sheets = Array.from({ length: 4 }, () => ({ width: 800, height: 1000 }));
		expect(sheetPositions(sheets, 40, false, true)).toEqual([{ x: 0, y: 0 }, { x: 800, y: 0 }, { x: 1600, y: 0 }, { x: 0, y: 1040 }]);
	});
});

import { columnHops } from "./pages";
describe("columnHops (arrows at the end of columns, 23 Dec)", () => {
	it("two columns: from each column's end to the next column's start, then the next page", () => {
		const f = fmt(2);
		const r = flowSections([item("para", 500), item("para", 500), item("para", 500), item("para", 500)], [f], 10);
		const hops = columnHops(r, [f], false);
		expect(hops.map((h) => [h.from.sheet, h.from.x, h.to.sheet, h.to.x, h.to.y])).toEqual([
			[0, 100, 0, 410, 100],
			[0, 410, 1, 100, 100],
			[1, 100, 1, 410, 100],
		]);
		expect(hops[0]!.from.y).toBe(600);
	});
	it("one column under one another: none; pages side by side: one per page", () => {
		const f = fmt(1);
		const r = flowSections([item("para", 700), item("para", 700), item("para", 700)], [f], 10);
		expect(columnHops(r, [f], false)).toEqual([]);
		expect(columnHops(r, [f], true).map((h) => [h.from.sheet, h.to.sheet])).toEqual([
			[0, 1],
			[1, 2],
		]);
	});
});

describe("breaks put in by hand (23 Dec)", () => {
	it("a page break starts a new page; a column break the next column", () => {
		const one = fmt(1);
		const r = flowSections([item("para", 100), { ...item("para", 100), breakBefore: "page" }, item("para", 100)], [one], 10);
		expect(r.placed.map((p) => p && p.sheet)).toEqual([0, 1, 1]);
		const two = fmt(2);
		const c = flowSections([item("para", 100), { ...item("para", 100), breakBefore: "column" }, item("para", 100), { ...item("para", 100), breakBefore: "column" }], [two], 10);
		expect(c.placed.map((p) => p && [p.sheet, p.x])).toEqual([
			[0, 100],
			[0, 410],
			[0, 410],
			[1, 100],
		]);
	});
});

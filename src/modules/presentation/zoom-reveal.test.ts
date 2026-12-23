import { describe, expect, it } from "vitest";
import { columnArrangement, entersSubGrid, fitScale, leavesGrid, showsSubGrid } from "./zoom-reveal";
import { readingOrder } from "./toc-layout";

const view = { left: 0, top: 0, width: 1000, height: 800 };

describe("zoom grid: sub-grids in place", () => {
	it("shows a sub-grid once the card is big on screen, and keeps it a little longer", () => {
		expect(showsSubGrid(view, { left: 100, top: 100, width: 300, height: 100 }, false)).toBe(false);
		expect(showsSubGrid(view, { left: 100, top: 100, width: 420, height: 100 }, false)).toBe(true);
		expect(showsSubGrid(view, { left: 100, top: 100, width: 350, height: 100 }, true)).toBe(true);
		expect(showsSubGrid(view, { left: 100, top: 100, width: 300, height: 100 }, true)).toBe(false);
		// Off screen: nothing.
		expect(showsSubGrid(view, { left: 2000, top: 100, width: 900, height: 100 }, false)).toBe(false);
	});
	it("goes into a sub-grid that fills the view, and back up when the grid is small", () => {
		expect(entersSubGrid(view, { left: 50, top: 50, width: 900, height: 400 })).toBe(true);
		expect(entersSubGrid(view, { left: 50, top: 50, width: 600, height: 400 })).toBe(false);
		// Its middle out of the view: not entered.
		expect(entersSubGrid(view, { left: 700, top: 50, width: 900, height: 400 })).toBe(false);
		expect(leavesGrid(view, { left: 0, top: 0, width: 500, height: 400 })).toBe(true);
		expect(leavesGrid(view, { left: 0, top: 0, width: 600, height: 400 })).toBe(false);
	});
	it("no flip-flop: right after going in or up, the other step does not follow", () => {
		// Gone in at 85 % of the view: far from leaving (55 %).
		expect(leavesGrid(view, { left: 0, top: 0, width: 850, height: 300 })).toBe(false);
		// Gone up at under 55 %: the sub-grid is far from filling the view again.
		expect(entersSubGrid(view, { left: 200, top: 200, width: 540, height: 300 })).toBe(false);
	});
	it("fits a sub-grid to the card's width, capped in height", () => {
		expect(fitScale(200, 400, 300)).toBeCloseTo(0.5);
		// A small sub-grid is not blown up.
		expect(fitScale(200, 100, 60)).toBeCloseTo(0.6);
		// Very tall: at most 2.5 widths high.
		expect(fitScale(200, 100, 2000)).toBeCloseTo(0.25);
	});
	it("fills column by column, read in the outline's order", () => {
		const kids = ["a", "b", "c", "d", "e", "f"];
		const arr = columnArrangement(kids, 4);
		expect(arr.rows).toHaveLength(1);
		expect(arr.rows[0]).toHaveLength(2);
		expect(readingOrder(arr, {})).toEqual(kids);
		expect(columnArrangement([], 4).rows).toEqual([]);
	});
});

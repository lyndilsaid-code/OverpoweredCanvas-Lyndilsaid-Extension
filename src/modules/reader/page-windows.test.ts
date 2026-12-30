import { describe, expect, it } from "vitest";
import { dragEdge, fitWindow, sanitizeWindows, windowNames, WINDOW_BAR, WINDOW_MIN } from "./page-windows";

const room = { w: 1000, h: 700 };
const from = { left: 400, top: 100, w: 300, h: 200, scale: 1.5 };

describe("windows on the page", () => {
	it("shows more of the page from any edge, without moving the opposite one", () => {
		expect(dragEdge(from, { x: 50, y: 99 }, { side: 1, foot: false }, "more", room)).toMatchObject({ left: 400, w: 350, h: 200, k: 1 });
		expect(dragEdge(from, { x: -50, y: 30 }, { side: -1, foot: true }, "more", room)).toMatchObject({ left: 350, w: 350, h: 230, k: 1 });
	});
	it("scales in proportion, within the reader and the smallest size", () => {
		const big = dragEdge(from, { x: 150, y: 0 }, { side: 1, foot: false }, "scale", room);
		expect(big).toMatchObject({ w: 450, h: 300, k: 1.5 });
		const most = dragEdge(from, { x: 5000, y: 5000 }, { side: 1, foot: true }, "scale", room);
		expect(most.left + most.w).toBeLessThanOrEqual(room.w);
		expect(most.top + most.h + WINDOW_BAR).toBeLessThanOrEqual(room.h);
		expect(most.w / most.h).toBeCloseTo(1.5);
		const least = dragEdge(from, { x: -5000, y: 0 }, { side: 1, foot: false }, "scale", room);
		expect(least.w).toBeGreaterThanOrEqual(WINDOW_MIN.w - 0.01);
		expect(least.h).toBeGreaterThanOrEqual(WINDOW_MIN.h - 0.01);
	});
	it("stays whole on a smaller screen", () => {
		const at = fitWindow({ left: 900, top: 900, w: 1200, h: 900 }, { w: 500, h: 400 });
		expect(at.left + at.w).toBeLessThanOrEqual(500);
		expect(at.top + at.h + WINDOW_BAR).toBeLessThanOrEqual(400);
	});
	it("names windows by page, numbering those of one page", () => {
		const names = windowNames([{ id: "a", page: 3 }, { id: "b", page: 7 }, { id: "c", page: 3 }], (w) => `p. ${w.page}`);
		expect([...names.values()]).toEqual(["p. 3", "p. 7", "p. 3 (2)"]);
	});
	it("drops broken saved windows", () => {
		const ok = { id: "a", page: 2, x: 1, y: 2, scale: 1, left: 1, top: 1, w: 200, h: 100, open: false };
		expect(sanitizeWindows([ok, { id: "b" }, null, { ...ok, x: NaN }])).toEqual([ok]);
		expect(sanitizeWindows("x")).toEqual([]);
	});
});

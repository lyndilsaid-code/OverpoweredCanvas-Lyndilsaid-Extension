import { describe, expect, it } from "vitest";
import { A4, lookOf, placeNear, sheetAt, sheetCount, sheetTop, snap } from "./layout";

describe("grid pages layout", () => {
	it("finds the sheet of a point and its top", () => {
		expect(sheetAt(10, "sheets")).toBe(0);
		expect(sheetAt(sheetTop(2) + 5, "sheets")).toBe(2);
		expect(sheetAt(99999, "endless")).toBe(0);
	});
	it("keeps a grid inside the margins, and past the bottom edge it starts the next sheet", () => {
		expect(snap({ x: 0, y: 0, w: 200, h: 100 }, "sheets")).toEqual({ x: A4.margin, y: A4.margin });
		const low = snap({ x: 100, y: A4.h - 120, w: 200, h: 200 }, "sheets");
		expect(low).toEqual({ x: 100, y: sheetTop(1) + A4.margin });
		const wide = snap({ x: 600, y: 100, w: 300, h: 100 }, "sheets");
		expect(wide).toEqual({ x: A4.margin, y: sheetTop(1) + A4.margin });
		expect(snap({ x: 5000, y: -40, w: 10, h: 10 }, "endless")).toEqual({ x: 5000, y: -40 });
	});
	it("counts the sheets the grids need, plus an empty one", () => {
		expect(sheetCount([{ x: 0, y: sheetTop(1) + 50, w: 10, h: 10 }], "sheets")).toBe(3);
		expect(sheetCount([], "endless")).toBe(1);
	});
	it("puts a child grid right of its mother, else under it, never on another grid", () => {
		const mother = { x: 36, y: 36, w: 300, h: 200 };
		const a = placeNear(mother, { w: 200, h: 100 }, [mother], "sheets");
		expect(a).toEqual({ x: 36 + 300 + 56, y: 36 });
		const b = placeNear(mother, { w: 200, h: 100 }, [mother, { ...a, w: 200, h: 100 }], "sheets");
		expect(b.x).toBe(a.x);
		expect(b.y).toBeGreaterThanOrEqual(a.y + 100);
		const big = placeNear(mother, { w: 500, h: 100 }, [mother], "sheets");
		expect(big).toEqual({ x: 36, y: 36 + 200 + 24 });
	});
	it("a grid takes its mother grid's look unless it has its own", () => {
		const mothers: Record<string, string> = { B: "A", C: "B" };
		const grids = { A: { x: 0, y: 0, font: 20 }, B: { x: 0, y: 0, border: 3 }, C: { x: 0, y: 0 } };
		expect(lookOf("C", (id) => mothers[id], grids, { font: 14, border: 1 })).toEqual({ font: 20, border: 3 });
		expect(lookOf("A", (id) => mothers[id], grids, { font: 14, border: 1 })).toEqual({ font: 20, border: 1 });
	});
});

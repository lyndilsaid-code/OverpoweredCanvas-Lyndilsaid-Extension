import { describe, expect, it } from "vitest";
import { A4, borderOf, connector, crosses, edgeRoute, fitGrid, flatten, mapPath, placeNear, pushClear, scaledConnector, sheetAt, sheetBox, sheetCount, sheetTop, snap } from "./layout";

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
	it("a grid takes its mother grid's line thickness unless it has its own", () => {
		const mothers: Record<string, string> = { B: "A", C: "B" };
		const grids = { A: { x: 0, y: 0 }, B: { x: 0, y: 0, border: 3 }, C: { x: 0, y: 0 } };
		expect(borderOf("C", (id) => mothers[id], grids, 2)).toBe(3);
		expect(borderOf("A", (id) => mothers[id], grids, 2)).toBe(2);
	});
	it("a grid is as big as its mother's, or as big as a sheet lets it be", () => {
		expect(fitGrid(300, 200, 1, "sheets")).toBe(1);
		expect(fitGrid(300, 200, 0.5, "sheets")).toBe(0.5);
		expect(fitGrid(2 * (A4.w - 2 * A4.margin), 200, 1, "sheets")).toBe(0.5);
		expect(fitGrid(5000, 200, 1, "endless")).toBe(1);
	});
	it("a grid let go on another one goes below it, or on the next sheet", () => {
		const other = { x: 100, y: 100, w: 300, h: 200 };
		expect(pushClear({ x: 150, y: 150, w: 100, h: 100 }, [other], "sheets")).toEqual({ x: 150, y: 324 });
		const full = { x: 100, y: 100, w: 300, h: 980 };
		expect(pushClear({ x: 150, y: 150, w: 100, h: 100 }, [full], "sheets").y).toBe(sheetTop(1) + A4.margin);
	});

	it("joins a cell to its child's grid from the edge that faces it", () => {
		const mother = { x: 40, y: 40, w: 500, h: 300 };
		const cell = { x: 40, y: 100, w: 200, h: 100 };
		const child = { x: 40, y: 700, w: 300, h: 100 };
		const down = connector(cell, mother, child, []);
		expect([down.from.y, down.to.y, down.around]).toEqual([340, 700, false]);
		const right = connector(cell, mother, { ...child, x: 600, y: 40 }, []);
		expect([right.from.x, right.to.x]).toEqual([540, 600]);
		// Another grid in between: around the side nearer to the cell.
		const round = connector(cell, mother, child, [{ x: 30, y: 400, w: 400, h: 200 }]);
		expect([round.around, round.from.x, round.to.x]).toEqual([true, 40, 40]);
		expect(round.d).toContain("Q20 150");
	});

	it("a grid a little past the right edge is pushed in; for a good part, it goes to the next sheet", () => {
		expect(snap({ x: 600, y: 100, w: 200, h: 100 }, "sheets")).toEqual({ x: A4.w - A4.margin - 200, y: 100 });
		expect(snap({ x: 700, y: 100, w: 200, h: 100 }, "sheets").y).toBe(sheetTop(1) + A4.margin);
		expect(snap({ x: -120, y: 100, w: 200, h: 100 }, "sheets").y).toBe(sheetTop(1) + A4.margin);
	});

	it("goes out to the edge of its sheet, on the side asked for, clear of links, grids and connectors", () => {
		const box = { x: 40, y: 40, w: 400, h: 200 };
		const last = { x: 240, y: 140, w: 200, h: 100 };
		const first = { x: 40, y: 140, w: 200, h: 100 };
		const a = edgeRoute(last, box, sheetBox(0), [], "right", [], 28);
		expect([a.side, a.at.x, a.at.y]).toEqual(["right", A4.w, 190]);
		// The first cell is left from below it: it is clear which one it belongs to.
		const b = edgeRoute(first, box, sheetBox(0), [], "right", [a.at], 28, [flatten(a.d)]);
		expect(b.side).toBe("right");
		expect(b.d.startsWith("M140 240")).toBe(true);
		expect(crosses(flatten(a.d), flatten(b.d))).toBe(false);
		// A grid between: around it, or another side; never through it.
		const wall = { x: 500, y: 40, w: 200, h: 1000 };
		const c = edgeRoute(last, box, sheetBox(0), [wall], "right", [], 28);
		expect(flatten(c.d).some((p) => p.x > wall.x && p.x < wall.x + wall.w && p.y > wall.y && p.y < wall.y + wall.h)).toBe(false);
	});
});

describe("grid pages at any zoom", () => {
	it("moves and sizes a path with the camera", () => {
		expect(mapPath("M10 20 H30 V40 L50 60", 2, { x: 10, y: 20 })).toBe("M0 0 H40 V40 L80 80");
	});
	it("a connector of small grids is the same one, smaller", () => {
		const k = 0.01;
		const b = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });
		const small = (o: { x: number; y: number; w: number; h: number }) => b(o.x * k, o.y * k, o.w * k, o.h * k);
		const [cell, mother, child] = [b(36, 100, 100, 40), b(36, 36, 300, 200), b(420, 36, 200, 100)];
		const a = connector(cell, mother, child, []);
		const s = scaledConnector(k, small(cell), small(mother), small(child), []);
		const nums = (d: string) => (d.match(/-?[\d.]+(?:e-?\d+)?/g) ?? []).map(Number);
		nums(s.d).forEach((v, i) => expect(v / k).toBeCloseTo(nums(a.d)[i] ?? NaN, 3));
	});
});

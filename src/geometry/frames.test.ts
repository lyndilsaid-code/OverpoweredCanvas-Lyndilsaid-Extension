import { describe, expect, it } from "vitest";
import { anchor, boardZoomLog10, CELL, childAt, convert, convertAxis, depthOf, FAR, isFrameId, LEVEL, parentOf, scaleBetween, SPAN } from "./frames";

describe("nested frames", () => {
	it("a child and its parent agree on a point", () => {
		const c = childAt("", 100.25, -40.5);
		expect(c.id).toBe("6,-3");
		const back = parentOf(c.id, c.x, c.y)!;
		expect(back.id).toBe("");
		expect(back.x).toBeCloseTo(100.25, 12);
		expect(back.y).toBeCloseTo(-40.5, 12);
		expect(convert(c.id, c.x, c.y, "")).toEqual({ x: back.x, y: back.y });
	});

	it("stays exact many levels deep, where board numbers could not", () => {
		// Twenty levels: 2^320 times deeper than the board.
		let f = "";
		let x = 500.5;
		let y = 300.25;
		for (let k = 0; k < 20; k++) ({ id: f, x, y } = childAt(f, x, y));
		expect(depthOf(f)).toBe(20);
		// Two points one unit apart deep down are still one unit apart, seen from a neighbour frame.
		const a = convert(f, 1000, 1000, f);
		const b = convert(f, 1001, 1000, f);
		expect(b.x - a.x).toBe(1);
		const sibling = f.replace(/(-?\d+),(-?\d+)$/, (_m, i: string, j: string) => `${Number(i) + 1},${j}`);
		const p = convert(f, x + 3, y, sibling);
		expect(p.x).toBeCloseTo(x + 3 - SPAN, 6);
		expect(p.y).toBeCloseTo(y, 6);
	});

	it("scales between frames", () => {
		expect(scaleBetween("", "1,1")).toBe(LEVEL);
		expect(scaleBetween("1,1/2,2", "")).toBe(1 / LEVEL / LEVEL);
	});

	it("anchors a camera that zooms in, out and pans across cells", () => {
		const deep = anchor({ f: "", cx: 40, cy: 8, z: 2 ** 20 });
		expect(deep.f).toBe(`${Math.floor(40 / CELL)},0`);
		expect(deep.z).toBe(2 ** 20 / LEVEL);
		const up = anchor({ ...deep, z: 1 });
		expect(up.f).toBe("");
		expect(up.cx).toBeCloseTo(40, 9);
		const moved = anchor({ ...deep, cx: SPAN + 5 });
		expect(moved.f).toBe(`${Math.floor(40 / CELL) + 1},0`);
		expect(moved.cx).toBe(5);
	});

	it("checks ids and gives the board zoom of a deep camera", () => {
		expect(isFrameId("")).toBe(true);
		expect(isFrameId("1,-2/3,4")).toBe(true);
		expect(isFrameId("1,2/")).toBe(false);
		expect(boardZoomLog10("1,1/1,1", 1)).toBeCloseTo(32 * Math.log10(2), 9);
	});

	it("keeps two points a pixel apart apart at 10^40 times the board's zoom", () => {
		// Zoom in on (40.5, 7.25) until a pixel is 1e-40 board units.
		let cam = { f: "", cx: 40.5, cy: 7.25, z: 1 };
		for (let i = 0; i < 40; i++) cam = anchor({ ...cam, z: cam.z * 10 });
		expect(boardZoomLog10(cam.f, cam.z)).toBeCloseTo(40, 6);
		// A point one pixel right of the middle, in the camera's frame, back to the frame and next to it.
		const a = { x: cam.cx + 1 / cam.z, y: cam.cy };
		const up = parentOf(cam.f, a.x, a.y)!;
		const down = convert(up.id, up.x, up.y, cam.f);
		expect((down.x - cam.cx) * cam.z).toBeCloseTo(1, 6);
		expect(convertAxis(up.id, up.x, cam.f, 0)).toBe(down.x);
		expect(convertAxis(up.id, up.y, cam.f, 1)).toBe(down.y);
	});

	it("has no deepest frame: 10^1500 and back stays exact and finite", () => {
		let cam = { f: "", cx: 1.25, cy: 3.5, z: 1 };
		for (let i = 0; i < 250; i++) cam = anchor({ ...cam, z: cam.z * 1e6 });
		expect(depthOf(cam.f)).toBeGreaterThan(280);
		expect(boardZoomLog10(cam.f, cam.z)).toBeCloseTo(1500, 6);
		expect([cam.cx, cam.cy, cam.z].every(Number.isFinite)).toBe(true);
		// One pixel at that depth is still one pixel.
		const up = parentOf(cam.f, cam.cx + 1 / cam.z, cam.cy)!;
		expect((convert(up.id, up.x, up.y, cam.f).x - cam.cx) * cam.z).toBeCloseTo(1, 6);
		// The board point seen from there is far but finite, and the camera's point is back on the board.
		const board = convert("", 0, 0, cam.f);
		expect(Math.abs(board.x)).toBeLessThanOrEqual(FAR);
		expect(Number.isFinite(board.y)).toBe(true);
		const back = convert(cam.f, cam.cx, cam.cy, "");
		expect(back.x).toBeCloseTo(1.25, 9);
		expect(back.y).toBeCloseTo(3.5, 9);
		expect(scaleBetween("", cam.f)).toBeGreaterThan(0);
		expect(Number.isFinite(scaleBetween("", cam.f))).toBe(true);
		for (let i = 0; i < 250; i++) cam = anchor({ ...cam, z: cam.z / 1e6 });
		expect(cam.f).toBe("");
		expect(cam.cx).toBeCloseTo(1.25, 9);
	});
});

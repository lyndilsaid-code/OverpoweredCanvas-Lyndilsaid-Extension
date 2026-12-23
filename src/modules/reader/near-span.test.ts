import { describe, expect, it } from "vitest";
import { pickNearSpan } from "./text-rects";

const box = (name: string, left: number, right: number, top: number, bottom: number, x: number, y: number) => ({
	name,
	r: { left, right, top, bottom },
	dy: y < top ? top - y : y > bottom ? y - bottom : 0,
	dx: x < left ? left - x : x > right ? x - right : 0,
});

describe("pickNearSpan (the highlighter's end under the pen)", () => {
	it("a pen running under a line keeps the word under it, not a taller box at the line's start (23 Dec)", () => {
		const at = { x: 250, y: 116 };
		const spans = [
			box("tall", 0, 20, 98, 118, at.x, at.y),
			box("precauzioni", 25, 80, 100, 112, at.x, at.y),
			box("per modalità", 85, 300, 100, 112, at.x, at.y),
			box("next line", 0, 300, 120, 132, at.x, at.y),
		];
		expect(pickNearSpan(spans)?.name).toBe("per modalità");
	});
	it("between two lines, the nearer line wins", () => {
		const at = { x: 50, y: 114 };
		const spans = [box("above", 0, 100, 100, 112, at.x, at.y), box("below", 0, 100, 120, 132, at.x, at.y)];
		expect(pickNearSpan(spans)?.name).toBe("above");
	});
	it("past the end of a line, its last word", () => {
		const at = { x: 400, y: 106 };
		const spans = [box("a", 0, 100, 100, 112, at.x, at.y), box("b", 110, 300, 100, 112, at.x, at.y), box("below", 0, 380, 120, 132, at.x, at.y)];
		expect(pickNearSpan(spans)?.name).toBe("b");
	});
});

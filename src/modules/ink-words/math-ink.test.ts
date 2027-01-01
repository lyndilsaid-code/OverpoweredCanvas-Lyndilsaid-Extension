import { describe, expect, it } from "vitest";
import { toLatex } from "../../geometry/math";
import { readTree, type Placed } from "./math-tree";
import { cellsOf, nearTo, tableNode } from "./math-ink";

const at = (t: string, x0: number, y0: number, x1: number, y1: number): Placed => ({ t, x0, y0, x1, y1 });
const read = (...s: Placed[]) => toLatex(readTree(s));

describe("signs on paper as a formula", () => {
	it("finds powers, fractions, roots and matrices", () => {
		expect(read(at("x", 0, 10, 10, 20), at("2", 12, 2, 17, 9), at("+", 20, 10, 28, 18), at("1", 32, 2, 34, 20))).toBe("x^{2}+1");
		expect(read(at("-", 0, 20, 30, 21), at("1", 13, 0, 15, 16), at("2", 10, 26, 20, 42))).toBe("\\frac{1}{2}");
		expect(read(at("\\sqrt", 0, 0, 40, 22), at("3", 15, 4, 25, 20))).toBe("\\sqrt{3}");
		const cell = (t: string, c: number, r: number) => at(t, 15 + c * 30, r * 30, 25 + c * 30, 16 + r * 30);
		expect(read(at("(", 0, -4, 8, 50), cell("1", 0, 0), cell("2", 1, 0), cell("3", 0, 1), cell("4", 1, 1), at(")", 62, -4, 70, 50))).toBe("\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}");
	});
});

describe("a table by hand", () => {
	const tick = (x: number, y: number) => [x, y, x + 6, y + 14, x + 10, y];
	it("finds its rows and columns, and leaves the lines drawn between them out", () => {
		const cells = [tick(0, 0), tick(60, 2), tick(1, 40), tick(62, 41)];
		expect(cellsOf(cells)).toEqual([[[0], [1]], [[2], [3]]]);
		expect(cellsOf([...cells, [-5, 27, 80, 28], [35, -5, 36, 60]])).toEqual([[[0], [1]], [[2], [3]]]);
	});
	it("is none when the words stand on one line", () => {
		expect(cellsOf([tick(0, 0), tick(12, 0), tick(60, 0), tick(72, 1)])).toBeNull();
	});
	it("keeps what its cells say", () => {
		expect(toLatex(tableNode([["a", "two words"], ["", "4"]]))).toBe("\\begin{table}\\text{a}&\\text{two words}\\\\\\text{ }&\\text{4}\\end{table}");
	});
});

describe("what belongs to a formula", () => {
	it("is found from a fraction's flat line too", () => {
		const boxes = [{ x0: -218, y0: -75, x1: -48, y1: 75 }, { x0: -336, y0: 172, x1: -336, y1: 200 }, { x0: -358, y0: 209, x1: -311, y1: 209 }, { x0: -345, y0: 217, x1: -324, y1: 244 }];
		expect(nearTo(boxes, 2)).toEqual([1, 2, 3]);
	});
});

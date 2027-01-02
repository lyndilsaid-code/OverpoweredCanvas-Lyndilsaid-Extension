import { describe, expect, it } from "vitest";
import { layoutMath, parseMath, plainMath, toLatex } from "./math";

const same = (s: string) => expect(toLatex(parseMath(s))).toBe(s);
const size = (s: string) => layoutMath(parseMath(s), (t) => t.length * 0.5);

describe("formulas", () => {
	it("are read and written back", () => {
		for (const s of ["a^{2}+b^{2}=c^{2}", "\\frac{1}{2}", "\\sqrt{x+1}", "\\sum_{i=0}^{n}x_{i}", "\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}", "\\begin{table}\\text{one}&\\text{2}\\\\\\text{three}&\\frac{1}{2}\\end{table}", "\\bar{x}"]) same(s);
	});
	it("never fail on what is half typed", () => {
		for (const s of ["", "^", "\\frac{1", "}}{{", "\\begin{pmatrix}1&", "a_", "\\end{x}", "\\left("]) expect(() => size(s)).not.toThrow();
	});
	it("take the room of what is in them", () => {
		expect(size("\\frac{1}{2}").up).toBeGreaterThan(size("1").up);
		expect(size("x^{2}").w).toBeGreaterThan(size("x").w);
		const t = size("\\begin{table}\\text{a}&\\text{b}\\\\\\text{c}&\\text{d}\\end{table}");
		expect(t.pieces.filter((p) => "line" in p)).toHaveLength(6);
	});
	it("read on one line for the search", () => {
		expect(plainMath(parseMath("\\frac{a+b}{2}=x^{2}"))).toBe("(a+b)/2=x²");
	});
});

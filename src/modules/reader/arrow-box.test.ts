import { describe, expect, it } from "vitest";
import { BOX_LOOK, colorApart, fitBox, sanitizeBox } from "./arrow-box";

describe("arrow box", () => {
	it("keeps the mother's color, or one no other arrow has", () => {
		expect(colorApart("#ffd43b", ["#74c0fc"])).toBe("#ffd43b");
		const taken: string[] = [];
		for (let i = 0; i < 12; i++) taken.push(colorApart("#ffd43b", taken));
		expect(new Set(taken).size).toBe(12);
	});
	it("stays inside the reader, whole", () => {
		expect(fitBox({ x: 900, y: 700, w: 230, h: 260 }, { w: 600, h: 500 })).toEqual({ x: 366, y: 236, w: 230, h: 260 });
		expect(fitBox({ x: 0, y: 0, w: 2000, h: 2000 }, { w: 600, h: 500 })).toEqual({ x: 4, y: 4, w: 592, h: 492 });
	});
	it("cleans the settings", () => {
		expect(sanitizeBox(undefined)).toEqual(BOX_LOOK);
		expect(sanitizeBox({ lines: 7, w: "x", h: 1, open: 1, text: false })).toEqual({ ...BOX_LOOK, h: 84, text: false });
	});
});

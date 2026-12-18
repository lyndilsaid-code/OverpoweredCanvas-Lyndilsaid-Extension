import { describe, expect, it } from "vitest";
import { AUTO_COLORS, isDarkColor, pickAutoColor } from "./auto-color";

describe("automatic highlighter color", () => {
	it("is never the color of the highlight before or after", () => {
		for (const a of [null, ...AUTO_COLORS])
			for (const b of [null, ...AUTO_COLORS])
				for (const last of [null, ...AUTO_COLORS]) {
					const c = pickAutoColor(a, b, last);
					expect(c).not.toBe(a);
					expect(c).not.toBe(b);
				}
	});
	it("changes from one highlight to the next", () => {
		expect(pickAutoColor(null, null, AUTO_COLORS[0])).toBe(AUTO_COLORS[1]);
	});
	it("only dark tones", () => {
		for (const c of AUTO_COLORS) expect(isDarkColor(c)).toBe(true);
		expect(isDarkColor("#ffd43b")).toBe(false);
	});
});

import { describe, expect, it } from "vitest";
import { snapToWords } from "./text-rects";

describe("snapToWords", () => {
	it("takes whole words at both ends", () => {
		expect(snapToWords("il più responsivo", 4, "al trattamento.", 9)).toEqual([3, 14]);
	});
	it("leaves ends between words alone", () => {
		expect(snapToWords("ab cd", 3, "ab cd", 2)).toEqual([3, 2]);
		expect(snapToWords("trattamento.", 0, "trattamento.", 12)).toEqual([0, 12]);
	});
});

import { describe, expect, it } from "vitest";
import { slotColor } from "./index";

describe("slotColor", () => {
	it("wraps an r, g, b triple", () => {
		expect(slotColor("233, 49, 71", "")).toBe("rgb(233, 49, 71)");
		expect(slotColor("", "120 80 200")).toBe("rgb(120 80 200)");
	});
	it("keeps a whole color as it is (themes that give the slots as colors)", () => {
		expect(slotColor("#a882ff", "")).toBe("#a882ff");
		expect(slotColor("", "rgb(168, 130, 255)")).toBe("rgb(168, 130, 255)");
	});
	it("gives nothing for an empty slot or a value that is not a color", () => {
		expect(slotColor("", "")).toBeNull();
		expect(slotColor("red; } body { color: red", "")).toBeNull();
	});
});

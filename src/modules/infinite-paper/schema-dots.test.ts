import { describe, expect, it } from "vitest";
import { autoDotSpots } from "./schema-tool";

describe("automatic dots (16 Dec)", () => {
	const c = (id: string, x: number, y: number) => ({ id, x, y, w: 100, h: 60 });
	it("cards side by side: dots one above the other (⋮)", () => {
		const d = autoDotSpots([c("A", 0, 0), c("B", 130, 0)], []);
		expect(d.length).toBe(3);
		expect(new Set(d.map((p) => p.x)).size).toBe(1);
		expect(new Set(d.map((p) => p.y)).size).toBe(3);
	});
	it("cards one under the other: dots in a row (⋯)", () => {
		const d = autoDotSpots([c("A", 0, 0), c("B", 0, 90)], []);
		expect(d.length).toBe(3);
		expect(new Set(d.map((p) => p.y)).size).toBe(1);
		expect(new Set(d.map((p) => p.x)).size).toBe(3);
	});
});

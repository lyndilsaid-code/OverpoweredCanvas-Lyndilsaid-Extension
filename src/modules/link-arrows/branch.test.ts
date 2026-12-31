import { describe, expect, it } from "vitest";
import { branchOf, lookOf } from "./branch";

const kids: Record<string, string[]> = { a: ["b", "c"], b: ["d"], c: ["d", "a"] };

describe("branchOf", () => {
	it("copies the branch, each mother before her children, a card once, circles ended", () => {
		const { item, ids } = branchOf("a", (id) => kids[id] ?? [], (id) => id.toUpperCase());
		expect(ids).toEqual(["a", "b", "d", "c"]);
		expect(item).toEqual({ text: "A", children: [{ text: "B", children: [{ text: "D", children: [] }] }, { text: "C", children: [] }] });
	});
});

describe("lookOf", () => {
	it("takes the look, not the place", () => {
		const look = lookOf({ v: 1, border: "dashed", page: "p", cardFrame: "x", locked: true } as never);
		expect(look.border).toBe("dashed");
		expect("fontSize" in look).toBe(true);
		for (const k of ["page", "cardFrame", "locked", "v"]) expect(k in look).toBe(false);
	});
});

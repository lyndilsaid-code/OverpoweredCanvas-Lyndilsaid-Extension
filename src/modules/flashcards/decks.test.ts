import { describe, expect, it } from "vitest";
import { makeDecks, shuffled } from "./decks";

// Root → A (A1..A5), B (B1, B2), C (C1); B1 → B1a.
const kids: Record<string, string[]> = {
	R: ["A", "B", "C"],
	A: ["A1", "A2", "A3", "A4", "A5"],
	B: ["B1", "B2"],
	C: ["C1"],
	B1: ["B1a"],
};
const tree = { kids: (id: string) => kids[id] ?? [], tops: ["R"] };

describe("flash card decks", () => {
	it("family: a mother's children; small decks join under the grandmother", () => {
		const d = makeDecks(tree, "family", 4);
		const names = d.map((x) => [x.name, x.cards.map((c) => c.id).join(" ")]);
		expect(names).toEqual([
			["R", "A B C"],
			["A", "A1 A2 A3 A4 A5"],
			["R", "B1 B2 C1"],
			["B", "B1a"],
		]);
		expect(d[2]!.mothers).toEqual(["B", "C"]);
	});
	it("branch: each child of the start with everything under it", () => {
		const d = makeDecks(tree, "branch");
		expect(d.map((x) => x.name)).toEqual(["A", "B", "C"]);
		expect(d[1]!.cards.map((c) => c.id)).toEqual(["B", "B1", "B1a", "B2"]);
	});
	it("level and all", () => {
		const lv = makeDecks(tree, "level");
		expect(lv.map((x) => x.level)).toEqual([1, 2, 3]);
		expect(lv[2]!.cards.map((c) => c.id)).toEqual(["B1a"]);
		const all = makeDecks(tree, "all");
		expect(all[0]!.cards.map((c) => c.id)).toEqual(["A", "A1", "A2", "A3", "A4", "A5", "B", "B1", "B1a", "B2", "C", "C1"]);
	});
	it("a lone card studies itself", () => {
		expect(makeDecks({ kids: () => [], tops: ["X"] }, "all")[0]!.cards.map((c) => c.id)).toEqual(["X"]);
	});
	it("shuffles every item once", () => {
		let k = 0.1;
		const out = shuffled([1, 2, 3, 4, 5], () => (k = (k * 7.3) % 1));
		expect([...out].sort()).toEqual([1, 2, 3, 4, 5]);
	});
});

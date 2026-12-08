import { describe, expect, it } from "vitest";
import { levelBackgrounds, type LevelCard } from "./level-colors";

const card = (id: string, y = 0, x = 0): LevelCard => ({ id, x, y });
const tree: Record<string, LevelCard[]> = {
	R: [card("A", 0), card("B", 100), card("C", 200)],
	A: [card("A1", 0), card("A2", 50)],
	B: [card("B1", 100)],
	C: [card("C1", 200)],
};
const kids = (id: string) => tree[id] ?? [];

describe("levelBackgrounds", () => {
	it("gives the children of a card one color, and neighbors' children other colors", () => {
		const out = levelBackgrounds([card("R")], kids, ["1", "2", "3"], "order");
		expect(out.get("A")).toBe(out.get("B"));
		expect(out.get("A1")).toBe(out.get("A2"));
		expect(out.get("A1")).not.toBe(out.get("A"));
		expect(out.get("A1")).not.toBe(out.get("B1"));
		expect(out.get("B1")).not.toBe(out.get("C1"));
		expect(out.has("R")).toBe(false);
	});
	it("is stable in random mode", () => {
		const a = levelBackgrounds([card("R")], kids, ["1", "2", "3", "4"], "random");
		const b = levelBackgrounds([card("R")], kids, ["1", "2", "3", "4"], "random");
		expect([...a]).toEqual([...b]);
		expect(a.get("A1")).not.toBe(a.get("B1"));
	});
});

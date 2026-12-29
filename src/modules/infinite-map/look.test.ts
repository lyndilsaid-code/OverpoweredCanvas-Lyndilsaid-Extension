import { describe, expect, it } from "vitest";
import { LOOK_DEFAULTS, areaOf, firstTag, levelRatio, mapLooks, readLook } from "./look";

const T: Record<string, string[]> = { r: ["a", "b", "c", "d"], a: ["a1", "a2"], b: ["b1"], c: ["c1", "c2"], a1: ["x"] };
const tree = { roots: ["r"], kids: (id: string) => T[id] ?? [], tag: (id: string) => (id === "a1" ? "drug" : id === "c2" ? "drug" : id === "b" ? "test" : null) };

describe("the map's look", () => {
	it("changes nothing by default", () => {
		const l = mapLooks(LOOK_DEFAULTS, tree);
		for (const id of ["r", "a", "a1", "x"]) expect(l.card(id)).toEqual({ color: null, style: null });
	});
	it("gives sisters one color, and families side by side or one in the other different ones", () => {
		const l = mapLooks({ ...LOOK_DEFAULTS, paint: "mother", dash: "mother" }, tree);
		const c = (id: string) => l.card(id).color;
		expect(c("a")).toBe(c("d"));
		expect(c("a1")).toBe(c("a2"));
		expect(new Set([c("a"), c("a1"), c("b1"), c("c1")]).size).toBe(4);
		expect(c("x")).not.toBe(c("a1"));
		expect(l.card("a1").style).not.toBe(l.card("b1").style);
		expect(l.family("a")).toBe(c("a1"));
	});
	it("colors by branch, generation and tag", () => {
		const by = (paint: "branch" | "level" | "tag") => mapLooks({ ...LOOK_DEFAULTS, paint }, tree);
		expect(by("branch").card("x").color).toBe(by("branch").card("a").color);
		expect(by("branch").card("c1").color).not.toBe(by("branch").card("a1").color);
		expect(by("level").card("a1").color).toBe(by("level").card("c2").color);
		expect(by("tag").card("a1").color).toBe(by("tag").card("c2").color);
		expect(by("tag").card("a").color).toBeNull();
	});
	it("reads tags, sizes and settings", () => {
		expect(firstTag("# Title\ntext #Drug/beta more")).toBe("drug/beta");
		expect(firstTag("a#b #12")).toBeNull();
		expect([1, 2, 3, 9].map((d) => levelRatio([0.8, 0.5], 0.3, d))).toEqual([0.8, 0.5, 0.5, 0.5]);
		expect(levelRatio(undefined, 0.3, 4)).toBe(0.3);
		expect(readLook({ paint: "x", width: 99, area: "back" })).toEqual({ ...LOOK_DEFAULTS, width: 24, area: "back" });
	});
	it("draws one limit round cards that are close, and one each when they are far", () => {
		const card = (x: number) => ({ x, y: 0, w: 100, h: 50, pad: 10, wire: [], half: 0 });
		const near = areaOf([card(0), card(110)]);
		// Nothing of the limit runs between the two.
		expect(near.lines.flat().some(([x, y]) => x > 101 && x < 109 && y > 5 && y < 45)).toBe(false);
		const far = areaOf([card(0), card(300)]);
		expect(far.lines.length).toBe(2);
		expect(far.fill.length).toBe(2);
	});
});

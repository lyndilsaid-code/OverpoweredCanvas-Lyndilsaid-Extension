import { describe, expect, it } from "vitest";
import { layoutTree, shapeDirs, splitRuns, type MapDir, type MapItem, type MapShape } from "./layout";

const item = (id: string, kids: string[] = [], f = 1, w = 200, h = 60): MapItem => ({ id, w, h, f, dir: "right", kids });

/** A root with n children, each with k children of its own. */
function tree(n: number, k = 0, f = 1): Map<string, MapItem> {
	const m = new Map<string, MapItem>();
	const kids = Array.from({ length: n }, (_, i) => `c${i}`);
	m.set("r", item("r", kids));
	for (const c of kids) {
		const gk = Array.from({ length: k }, (_, j) => `${c}-${j}`);
		m.set(c, item(c, gk, f));
		for (const g of gk) m.set(g, item(g, [], f));
	}
	return m;
}

const box = (items: Map<string, MapItem>) => {
	const p = layoutTree(items, ["r"]).get("r")!;
	return { w: p.sub.maxX - p.sub.minX, h: p.sub.maxY - p.sub.minY };
};

const shape = (items: Map<string, MapItem>, s: MapShape, own: Record<string, MapDir> = {}, splitFrom = 0) => {
	shapeDirs(items, ["r"], (id) => own[id], { shape: s, splitFrom, splitPer: 3 });
	return items;
};

const dirsOf = (items: Map<string, MapItem>, ids: string[]) => ids.map((id) => items.get(id)!.dir);

describe("map layouts (shapes)", () => {
	it("one way: every branch as chosen, grandchildren too", () => {
		const m = shape(tree(3, 2), "down");
		expect(new Set([...m.values()].filter((i) => i.id !== "r").map((i) => i.dir))).toEqual(new Set(["down"]));
	});

	it("both sides: half to the right, half to the left, in outline order (clockwise)", () => {
		const m = shape(tree(6, 2), "both");
		expect(dirsOf(m, ["c0", "c1", "c2", "c3", "c4", "c5"])).toEqual(["right", "right", "right", "left", "left", "left"]);
		// Their children go the way of their branch.
		expect(m.get("c4-0")!.dir).toBe("left");
		const right = shape(tree(6, 2), "right");
		expect(box(m).h).toBeLessThan(box(right).h);
	});

	it("above and below", () => {
		const m = shape(tree(4), "vertical");
		expect(dirsOf(m, ["c0", "c1", "c2", "c3"]).sort()).toEqual(["down", "down", "up", "up"]);
	});

	it("compact: branches in every direction, a smaller map than one way or both sides", () => {
		const area = (s: MapShape) => {
			const b = box(shape(tree(8, 3), s));
			return b.w * b.h;
		};
		const m = shape(tree(8, 3), "compact");
		expect(new Set(dirsOf(m, Array.from({ length: 8 }, (_, i) => `c${i}`))).size).toBeGreaterThanOrEqual(2);
		expect(area("compact")).toBeLessThan(area("right"));
		expect(area("compact")).toBeLessThanOrEqual(area("both") * 1.001);
	});

	it("compact keeps working with branches that shrink at each level", () => {
		const b = box(shape(tree(8, 3, 0.5), "compact"));
		const one = box(shape(tree(8, 3, 0.5), "right"));
		expect(b.w * b.h).toBeLessThan(one.w * one.h);
	});

	it("a branch moved by hand keeps its direction", () => {
		const m = shape(tree(6), "both", { c0: "down" });
		expect(m.get("c0")!.dir).toBe("down");
	});

	it("many children spread in groups of three, the first groups one more", () => {
		expect(splitRuns(9, "right", true, 3)).toEqual(["right", "right", "right", "down", "down", "down", "left", "left", "left"]);
		expect(splitRuns(10, "right", true, 3).filter((d) => d === "right")).toHaveLength(4);
		expect(splitRuns(6, "right", true, 3)).toEqual(["right", "right", "right", "left", "left", "left"]);
		// Not toward the parent below the first card.
		expect(splitRuns(9, "right", false, 3)).not.toContain("left");
		expect(splitRuns(5, "right", true, 3)).toEqual(Array(5).fill("right"));
	});

	it("the split applies from the set number of children, at every level", () => {
		const m = new Map<string, MapItem>();
		const kids = Array.from({ length: 9 }, (_, i) => `k${i}`);
		m.set("r", item("r", ["a"]));
		m.set("a", item("a", kids));
		for (const k of kids) m.set(k, item(k));
		shapeDirs(m, ["r"], () => undefined, { shape: "right", splitFrom: 6, splitPer: 3 });
		expect(new Set(dirsOf(m, kids))).toEqual(new Set(["up", "right", "down"]));
		const off = new Map([...m].map(([k, v]) => [k, { ...v }]));
		shapeDirs(off, ["r"], () => undefined, { shape: "right", splitFrom: 0, splitPer: 3 });
		expect(new Set(dirsOf(off, kids))).toEqual(new Set(["right"]));
	});

	it("a card's own layout for its children wins over the map's, and turns their branches with them", () => {
		const m = tree(4, 2);
		shapeDirs(m, ["r"], () => undefined, { shape: "right", splitFrom: 0, splitPer: 3, kidsShape: (id) => (id === "r" ? "vertical" : id === "c1" ? "up" : undefined) });
		expect(dirsOf(m, ["c0", "c1", "c2", "c3"]).sort()).toEqual(["down", "down", "up", "up"]);
		// Its grandchildren went the same way as their branch (turned with it), except where a card has its own.
		const c0 = m.get("c0")!.dir;
		expect(m.get("c0-0")!.dir).toBe(c0);
		expect(dirsOf(m, ["c1-0", "c1-1"])).toEqual(["up", "up"]);
		const n = tree(4, 2);
		shapeDirs(n, ["r"], () => undefined, { shape: "compact", splitFrom: 0, splitPer: 3, kidsShape: (id) => (id === "r" ? "down" : undefined) });
		expect(new Set(dirsOf(n, ["c0", "c1", "c2", "c3"]))).toEqual(new Set(["down"]));
	});
});

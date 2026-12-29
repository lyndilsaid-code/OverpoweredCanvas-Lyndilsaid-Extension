import { describe, expect, it } from "vitest";
import { autoSizes } from "./auto-size";
import { layoutTree, shapeDirs, runsOf, splitRuns, type MapDir, type MapItem, type MapShape } from "./layout";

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

describe("special layouts", () => {
	/** Every card's box on the board (absolute), from the layout. */
	const cards = (items: Map<string, MapItem>) => {
		const placed = layoutTree(items, ["r"]);
		const abs = new Map<string, { x: number; y: number; k: number }>();
		const at = (id: string): { x: number; y: number; k: number } => {
			const known = abs.get(id);
			if (known) return known;
			const p = placed.get(id)!;
			const par = p.parent ? at(p.parent) : { x: 0, y: 0, k: 1 };
			const k = p.parent ? par.k * p.f : 1;
			const v = { x: par.x + par.k * p.x, y: par.y + par.k * p.y, k };
			abs.set(id, v);
			return v;
		};
		return { placed, boxes: [...placed.keys()].map((id) => { const a = at(id); const p = placed.get(id)!; return { id, x: a.x, y: a.y, w: p.w * a.k, h: p.h * a.k }; }) };
	};
	const overlaps = (items: Map<string, MapItem>) => {
		const { boxes } = cards(items);
		const out: string[] = [];
		for (let i = 0; i < boxes.length; i++)
			for (let j = i + 1; j < boxes.length; j++) {
				const a = boxes[i]!;
				const b = boxes[j]!;
				if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) out.push(`${a.id}/${b.id}`);
			}
		return out;
	};
	for (const s of ["fishbone-right", "fishbone-left", "timeline", "timeline-h", "outline", "radial", "organic", "fan", "shelves", "chain-down", "chain-right", "chain-left", "snake", "table"] as MapShape[])
		it(`${s}: no card covers another, every child has a connector, sizes shrink`, () => {
			for (const [n, k, f] of [[7, 2, 0.6], [1, 0, 1], [12, 3, 1]] as const) {
				const items = shape(tree(n, k, f), s);
				expect(overlaps(items)).toEqual([]);
				const { placed } = cards(items);
				for (let i = 0; i < n; i++) expect(placed.get(`c${i}`)!.path!.length).toBeGreaterThanOrEqual(2);
				if (n > 1) expect(placed.get("c1")!.f).toBeCloseTo(f);
			}
		});
	it("fishbone: children above and below in turn, the spine going right (or left)", () => {
		const items = shape(tree(4), "fishbone-right");
		expect(dirsOf(items, ["c0", "c1", "c2", "c3"])).toEqual(["up", "down", "up", "down"]);
		const p = layoutTree(items, ["r"]);
		expect(p.get("c0")!.y).toBeLessThan(0);
		expect(p.get("c1")!.y).toBeGreaterThan(60);
		expect(p.get("c2")!.x).toBeGreaterThan(p.get("c0")!.x);
		const l = layoutTree(shape(tree(4), "fishbone-left"), ["r"]);
		expect(l.get("c2")!.x).toBeLessThan(l.get("c0")!.x);
		expect(l.get("c0")!.x).toBeLessThan(0);
	});
	it("timeline: down a spine, right and left in turn, each lower than the last", () => {
		const items = shape(tree(4), "timeline");
		expect(dirsOf(items, ["c0", "c1", "c2", "c3"])).toEqual(["right", "left", "right", "left"]);
		const p = layoutTree(items, ["r"]);
		const ys = ["c0", "c1", "c2", "c3"].map((id) => p.get(id)!.y);
		expect([...ys].sort((a, b) => a - b)).toEqual(ys);
	});
	it("outline: every level stacked under its card, indented", () => {
		const items = shape(tree(3, 2), "outline");
		const p = layoutTree(items, ["r"]);
		expect(p.get("c0")!.x).toBeGreaterThan(0);
		expect(p.get("c0")!.y).toBeGreaterThan(60);
		expect(items.get("c0")!.style).toBe("outline");
		expect(p.get("c0-0")!.y).toBeGreaterThan(0);
	});
	it("a card's own special layout over the map's", () => {
		const items = tree(3, 3);
		shapeDirs(items, ["r"], () => undefined, { shape: "right", splitFrom: 0, splitPer: 3, kidsShape: (id) => (id === "c1" ? "timeline" : undefined) });
		expect(items.get("c1")!.style).toBe("timeline");
		expect(items.get("r")!.style).toBeUndefined();
		expect(dirsOf(items, ["c1-0", "c1-1"])).toEqual(["right", "left"]);
		expect(overlaps(items)).toEqual([]);
	});
	it("org chart: the first children in a row below, everything under them as tree lists", () => {
		const items = shape(tree(3, 2), "org");
		expect(dirsOf(items, ["c0", "c1", "c2"])).toEqual(["down", "down", "down"]);
		expect(items.get("r")!.style).toBeUndefined();
		expect(items.get("c0")!.style).toBe("outline");
		expect(overlaps(items)).toEqual([]);
		const p = layoutTree(items, ["r"]);
		expect(p.get("c0-0")!.y).toBeGreaterThan(60);
	});
	it("chains and snake: each child joined to the one before", () => {
		for (const s of ["chain-down", "chain-right", "chain-left", "snake"] as MapShape[]) {
			const p = layoutTree(shape(tree(7), s), ["r"]);
			for (let i = 1; i < 7; i++) {
				const prev = p.get(`c${i - 1}`)!;
				const start = p.get(`c${i}`)!.path![0]!;
				// The connector starts on the card before (its box, in the mother's units).
				const inX = start[0] >= prev.x - 1 && start[0] <= prev.x + prev.w * prev.f + 1;
				const inY = start[1] >= prev.y - 1 && start[1] <= prev.y + prev.h * prev.f + 1;
				expect(inX && inY, `${s} c${i}`).toBe(true);
			}
		}
		// The snake goes back and forth: a second row comes back the other way.
		const sn = layoutTree(shape(tree(7), "snake"), ["r"]);
		const xs = [0, 1, 2, 3, 4, 5, 6].map((i) => sn.get(`c${i}`)!.x);
		expect(Math.max(...xs.slice(0, 2))).toBeGreaterThan(0);
		expect(sn.get("c6")!.y).toBeGreaterThan(sn.get("c0")!.y);
	});
	it("fan: round the side the card grows to, the way back to its mother free", () => {
		const items = tree(3, 6);
		shapeDirs(items, ["r"], () => undefined, { shape: "right", splitFrom: 0, splitPer: 3, kidsShape: (id) => (id === "c1" ? "fan" : undefined) });
		const p = layoutTree(items, ["r"]);
		// Upper sides first, in order; the middle ones straight ahead, none straight behind.
		expect(p.get("c1-0")!.y).toBeLessThan(p.get("c1-2")!.y);
		expect(p.get("c1-2")!.x).toBeGreaterThan(200);
		expect(overlaps(items)).toEqual([]);
	});
	it("shelves: rows under the card, each child's own branch as a list under it, then the usual way", () => {
		const items = shape(tree(8, 3), "shelves");
		const p = layoutTree(items, ["r"]);
		expect(new Set(Array.from({ length: 8 }, (_, i) => Math.round(p.get(`c${i}`)!.y))).size).toBeGreaterThan(1);
		expect(items.get("c0")!.style).toBe("outline");
		expect(items.get("c0-0")!.style).toBeUndefined();
		expect(overlaps(items)).toEqual([]);
	});
	it("mix: each card the small layout that suits it, smaller than one way, a layout picked by hand kept", () => {
		const items = tree(6, 5);
		for (let j = 0; j < 4; j++) items.get("c0-0")!.kids.push(`x${j}`), items.set(`x${j}`, item(`x${j}`));
		const plain = box(shape(new Map([...items].map(([k, v]) => [k, { ...v }])), "right"));
		const mixCache = new Map();
		const run = () => shapeDirs(items, ["r"], () => undefined, { shape: "mix", splitFrom: 6, splitPer: 3, mixCache, kidsShape: (id) => (id === "c5" ? "timeline" : undefined) });
		run();
		expect(items.get("c5")!.style).toBe("timeline");
		expect(new Set([...items.values()].map((i) => i.style)).size).toBeGreaterThan(2);
		expect(overlaps(items)).toEqual([]);
		const b = box(items);
		expect(b.w * b.h).toBeLessThan(plain.w * plain.h);
		const styles = [...items.values()].map((i) => i.style);
		run();
		expect([...items.values()].map((i) => i.style)).toEqual(styles);
	});
	it("mix on one branch leaves the rest of the map as it was", () => {
		const items = tree(4, 5, 0.4);
		for (const i of items.values()) i.w = i.h = 80;
		shapeDirs(items, ["r"], () => undefined, { shape: "right", splitFrom: 0, splitPer: 3, kidsShape: (id) => (id === "c1" ? "mix" : undefined) });
		expect(items.get("c1")!.style).toBe("fan");
		expect(items.get("c0")!.style).toBeUndefined();
	});
	it("table: levels in columns, each card in the middle of its rows, cells as tall as their rows", () => {
		const items = shape(tree(3, 2), "table");
		const p = layoutTree(items, ["r"]);
		expect(items.get("c0")!.style).toBe("table");
		const c0 = p.get("c0")!;
		const cell = c0.path!;
		expect(cell.length).toBe(5);
		// Its cell holds its whole branch (two rows).
		const h = cell[2]![1] - cell[0]![1];
		expect(h).toBeGreaterThan(2 * 60);
		// Next cell starts where this one ends.
		expect(p.get("c1")!.path![0]![1]).toBeCloseTo(cell[2]![1]);
		expect(p.get("c0-0")!.x).toBeGreaterThan(200);
	});
});

describe("children shown as a table inside their card: every 3 one branch", () => {
	it("runs of 3 in order, toward the spread's ways, again from the first past them", () => {
		expect(runsOf(2, "right", false)).toEqual(["right", "right"]);
		expect(runsOf(5, "right", false)).toEqual(["right", "right", "right", "down", "down", "down"].slice(0, 5));
		expect(runsOf(9, "right", false)).toEqual(["up", "up", "up", "right", "right", "right", "down", "down", "down"]);
		expect(runsOf(10, "right", false).slice(9)).toEqual(["up"]);
		expect(new Set(runsOf(12, "right", true))).toEqual(new Set(["right", "down", "left", "up"]));
	});

	it("a card showing a table gets its children's branches from their order", () => {
		const m = tree(7, 1);
		shapeDirs(m, ["r"], () => undefined, { shape: "right", splitFrom: 6, splitPer: 3, kidsRuns: (id) => id === "r" });
		expect(dirsOf(m, ["c0", "c1", "c2", "c3", "c4", "c5", "c6"])).toEqual(["right", "right", "right", "down", "down", "down", "left"]);
	});
});

describe("branch sizes found by themselves", () => {
	const big = () => {
		const m = tree(4, 2);
		const c0 = m.get("c0")!;
		for (let i = 0; i < 10; i++) {
			const id = `b${i}`;
			c0.kids.push(id);
			m.set(id, item(id, i === 0 ? Array.from({ length: 12 }, (_, j) => `d${j}`) : []));
		}
		for (let j = 0; j < 12; j++) m.set(`d${j}`, item(`d${j}`));
		return shape(m, "right");
	};
	it("the branch larger than its sisters shrinks as a whole, then the large one in it; single cards never", () => {
		const s = autoSizes(big(), ["r"], 1, "medium");
		expect(s.get("c0")!).toBeLessThan(1);
		expect(s.get("b0")!).toBeLessThan(1);
		for (const id of ["c1", "c2", "c3", "b1", "b9", "d0"]) expect(s.get(id)).toBe(1);
	});
	it("stronger is smaller, and never below what can be read", () => {
		const f = (k: "light" | "medium" | "strong") => autoSizes(big(), ["r"], 1, k);
		expect(f("strong").get("c0")!).toBeLessThan(f("light").get("c0")!);
		for (const [k, least] of [["light", 0.35], ["medium", 0.16], ["strong", 0.06]] as const) expect(f(k).get("c0")! * f(k).get("b0")!).toBeGreaterThan(least - 0.02);
	});
	it("only under the card asked for, and the same again the second time", () => {
		const m = big();
		const s = autoSizes(m, ["r"], 1, "medium", "c0");
		expect(s.has("c0")).toBe(false);
		expect(s.get("b0")!).toBeLessThan(1);
		for (const [id, f] of s) m.get(id)!.f = f;
		expect(autoSizes(m, ["r"], 1, "medium", "c0")).toEqual(s);
	});
});

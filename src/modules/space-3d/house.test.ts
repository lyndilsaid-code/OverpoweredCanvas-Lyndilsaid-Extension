import { describe, expect, it } from "vitest";
import { cityShapes, layoutCity } from "./city";
import { spread } from "./isles";
import { before, cutWall, houseWalls, layoutHouse, seats, type House } from "./house";
import { layoutSpace, type SpaceTree } from "./layout";
import { readingWalk, sidesOf } from "./present";
import { CAP, layoutTowers, shares } from "./towers";

const tree = (edges: Record<string, string[]>, tops = ["R"]): SpaceTree => ({ tops, kids: (id) => edges[id] ?? [] });
/** A map of `n` cards, each with up to `wide` children. */
const map = (n: number, wide: number): SpaceTree => {
	const edges: Record<string, string[]> = {};
	for (let i = 1; i < n; i++) (edges[i <= wide ? "R" : `n${Math.ceil(i / wide) - 1}`] ??= []).push(`n${i}`);
	return tree(edges);
};
const links = (p: { pos: Map<string, { x: number; y: number; z: number }>; parent: Map<string, string> }) => {
	const out: number[] = [];
	for (const [id, m] of p.parent) {
		const [a, b] = [p.pos.get(id), p.pos.get(m)];
		if (a && b) out.push(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z));
	}
	return out.reduce((s, v) => s + v, 0) / out.length;
};

describe("close layout", () => {
	const o = { cardRoom: 352, levelGap: 370, pitch: { across: 318, up: 283 } };
	it("brings cards nearer still than the tree, each in a place of its own", () => {
		for (const t of [map(80, 6), map(2000, 5)]) {
			const p = layoutSpace(t, "close", o);
			expect(links(p)).toBeLessThan(links(layoutSpace(t, "tree", o)));
			expect(Math.max(...[...p.pos.values()].map((v) => Math.hypot(v.x, v.y, v.z)))).toBeLessThan(Math.max(...[...layoutSpace(t, "tree", o).pos.values()].map((v) => Math.hypot(v.x, v.y, v.z))));
			expect(new Set([...p.pos.values()].map((v) => `${v.x},${v.y},${v.z}`)).size).toBe(p.pos.size);
		}
	});
	it("several first cards, and more children than fit around", () => {
		const p = layoutSpace(tree({ R: Array.from({ length: 60 }, (_, i) => `a${i}`), S: ["b"] }, ["R", "S"]), "close", o);
		expect(p.pos.size).toBe(63);
	});
});

/** Rooms apart, and every window in a wall its two rooms share. */
const sound = (h: House) => {
	const rooms = [...h.rooms.values()];
	const over = (a: number, b: number, c: number, d: number) => Math.min(b, d) - Math.max(a, c) > 0.01;
	for (let i = 0; i < rooms.length; i++)
		for (let j = i + 1; j < rooms.length; j++) {
			const [a, b] = [rooms[i]!, rooms[j]!];
			expect(over(a.min.x, a.max.x, b.min.x, b.max.x) && over(a.min.y, a.max.y, b.min.y, b.max.y) && over(a.min.z, a.max.z, b.min.z, b.max.z)).toBe(false);
		}
	for (const w of h.windows)
		for (const id of w.rooms) {
			const r = h.rooms.get(id)!;
			(["x", "y", "z"] as const).forEach((a, k) => {
				if (k === w.axis) expect(Math.min(Math.abs(w.at[a] - r.min[a]), Math.abs(w.at[a] - r.max[a]))).toBeLessThan(0.01);
				else expect(w.at[a] - w.half >= r.min[a] && w.at[a] + w.half <= r.max[a]).toBe(true);
			});
		}
	for (const [id, p] of h.pos) {
		const r = h.rooms.get(h.roomOf.get(id)!)!;
		expect(p.x > r.min.x && p.x < r.max.x && p.y > r.min.y && p.y < r.max.y && p.z > r.min.z && p.z < r.max.z).toBe(true);
	}
};

describe("branches through rooms", () => {
	it("a card with children has a room; the branch to it goes through a window, or through the rooms between", () => {
		const edges: Record<string, string[]> = { R: ["a", "leaf", ...Array.from({ length: 8 }, (_, i) => `k${i}`)], a: ["a1", "a2"] };
		for (let i = 0; i < 8; i++) edges[`k${i}`] = [`k${i}x`];
		const h = layoutHouse(tree(edges), 330);
		sound(h);
		expect(h.rooms.size).toBe(10);
		expect(h.roomOf.get("leaf")).toBe("R");
		expect(h.roomOf.get("a")).toBe("a");
		expect(h.ways.get("a")!.map((w) => w.room)).toEqual(["a"]);
		// Six sides, nine rooms to reach: some branches go through a room on their way, all sides are used.
		expect([...h.ways.values()].some((w) => w.length > 1)).toBe(true);
		expect(new Set([...h.ways.values()].map((w) => JSON.stringify(w[0]!.way))).size).toBe(6);
	});
	it("holds for large maps and many children", () => {
		sound(layoutHouse(map(400, 4), 330));
		expect(new Set(seats(100).at.map(String)).size).toBe(100);
		const t = performance.now();
		layoutHouse(map(2000, 5), 330);
		expect(performance.now() - t).toBeLessThan(3000);
	});
	it("leaves out the rooms between the eye and the one looked into", () => {
		const h = layoutHouse(tree({ R: ["a", "b"], a: ["a1"], b: ["b1"] }), 330);
		// a is right of R, b left.
		expect([...before(h, "R", { x: 5000, y: 0, z: 0 })]).toEqual(["a"]);
		expect(before(h, "R", { x: 0, y: 0, z: 0 }).size).toBe(0);
	});
	it("keeps the rooms beside the one looked into", () => {
		const h = layoutHouse(tree({ R: ["a", "b", "c", "d"], a: ["a1"], b: ["b1"], c: ["c1"], d: ["d1"] }), 330);
		const me = h.rooms.get("R")!;
		// Seen from far on the right and a little above, only what is on the way goes.
		const gone = before(h, "R", { x: 5000, y: -100, z: 0 });
		for (const id of gone) expect(h.rooms.get(id)!.min.x).toBeGreaterThanOrEqual(me.max.x - 1e-6);
		// An eye close to the wall, looking along it, does not lose the rooms on its own side.
		const beside = [...h.rooms.values()].find((r) => r.id !== "R" && r.min.y >= me.max.y - 1e-6);
		if (beside) expect(before(h, "R", { x: 2000, y: me.max.y + 1, z: 0 }).has(beside.id)).toBe(false);
	});
	it("cuts the windows out of the walls", () => {
		const area = (r: number[][]) => r.reduce((s, c) => s + (c[2]! - c[0]!) * (c[3]! - c[1]!), 0);
		expect(area(cutWall(100, 50, [[10, 10, 30, 30], [60, 5, 80, 20]]))).toBe(5000 - 400 - 300);
		const c = [1, 1, 1] as const;
		const w = houseWalls(layoutHouse(map(30, 3), 330), { wall: () => c, floor: () => c, frame: () => c });
		expect(w.parts.reduce((s, p) => s + p.count, 0) * 9).toBe(w.data.length);
	});
});

describe("a tower in every room", () => {
	const o = { card: 220, aisle: 286, high: () => 0.4 };
	const t = tree({ R: ["a", "b", "c", "d", "e", "f", "g", "h"], a: ["a1", "a2"], h: ["h1"], a1: ["x"] });
	it("a different card on each face, down one side and then on to the next", () => {
		const h = layoutTowers(t, o);
		sound(h);
		expect(["a", "b", "c", "d", "e", "f", "g", "h"].map((k) => h.side.get(k))).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
		expect(h.pos.get("b")!.y).toBeGreaterThan(h.pos.get("a")!.y);
		expect(h.pos.get("a")!.x).toBe(h.pos.get("b")!.x);
		expect(h.blocks.get("c")!.face).toBe(1);
		expect(shares(40)).toEqual({ per: 10, cols: 3, rows: 4 });
	});
	it("a branch leaves by the wall its card looks at, into the room with its own tower", () => {
		const h = layoutTowers(t, o);
		expect(h.ways.get("a")![0]!.way).toEqual({ x: 0, y: 0, z: 1 });
		expect(h.ways.get("h")![0]!.way).toEqual({ x: -1, y: 0, z: 0 });
		expect(h.ways.get("a")!.at(-1)!.room).toBe("a");
		expect(h.roomOf.get(`${CAP}a`)).toBe("a");
		expect([...h.ways.keys()].sort()).toEqual(["a", "a1", "h"]);
		sound(layoutTowers(map(300, 7), o));
	});
	it("every room has one opening and stands against its mother's wall", () => {
		const h = layoutTowers(map(300, 7), o);
		expect(h.windows.length).toBe(h.rooms.size - 1);
		for (const w of h.windows) expect(w.rooms).toEqual([h.parent.get(w.id), w.id]);
	});
	it("is presented tower by tower: all its cards, then along each branch", () => {
		expect(layoutTowers(t, o).order).toEqual(["R", "a", "b", "c", "d", "e", "f", "g", "h", "a1", "a2", "x", "h1"]);
	});
});

describe("presenting", () => {
	it("goes in reading order, each card once", () => {
		expect(readingWalk(["R"], (id) => ({ R: ["a", "b"], a: ["c"], c: ["R"] })[id] ?? [])).toEqual(["R", "a", "c", "b"]);
	});
	it("an arrow leads to the card on that side; mother and children come before the others", () => {
		const s = sidesOf([
			{ id: "mother", x: 5, y: 300, kin: true },
			{ id: "near", x: 200, y: 10, kin: false },
			{ id: "child", x: 250, y: 20, kin: true },
			{ id: "far", x: -900, y: 0, kin: true },
			{ id: "askew", x: -500, y: 450, kin: true },
		]);
		expect(s).toEqual({ down: "mother", right: "child", left: "far" });
	});
});

describe("citadel", () => {
	const o = { card: 220, aisle: 0, high: () => 0.4 };
	it("sectors: near what they want, in order, none over another", () => {
		for (const [t, h] of [[[0, 0, 0], [0.3, 0.2, 0.4]], [[0, 1.5, 3, 4.6], [0.2, 0.2, 0.2, 0.2]], [[0, 0.1, 0.2], [1, 1, 1]], [[6, 6.1, 6.2], [1, 1, 1]]] as const) {
			const a = spread(t, h, 0, Math.PI * 2);
			for (let i = 1; i < a.length; i++) expect(a[i]! - a[i - 1]!).toBeGreaterThanOrEqual(h[i]! + h[i - 1]! - 1e-6);
			expect(a[0]! - h[0]!).toBeGreaterThanOrEqual(-1e-6);
			expect(a.at(-1)! + h.at(-1)!).toBeLessThanOrEqual(Math.PI * 2 + 1e-6);
		}
		expect(spread([1, 2, 3], [0.2, 0.2, 0.2], 0, 6)).toEqual([1, 2, 3]);
	});
	it("islands apart, joined by bridges that meet no other one", () => {
		for (const t of [map(80, 6), map(400, 3), map(300, 40), tree({ R: ["a"], a: ["b"], S: ["c"] }, ["R", "S"])]) {
			const c = layoutCity(t, o);
			const all = [...c.buildings.values()];
			for (const a of all) for (const b of all) if (a.id < b.id) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(a.island + b.island);
			for (const [id, { a, b }] of c.bridges)
				for (const k of all) {
					if (k.id === id || k.id === c.parent.get(id)) continue;
					const [x, z] = [b.x - a.x, b.z - a.z];
					const u = Math.max(0, Math.min(1, ((k.x - a.x) * x + (k.z - a.z) * z) / (x * x + z * z)));
					expect(Math.hypot(a.x + x * u - k.x, a.z + z * u - k.z)).toBeGreaterThan(k.half);
				}
			expect(c.bridges.size).toBe(all.length - t.tops.length);
		}
	});
	it("a card added elsewhere leaves the other buildings' looks as they were", () => {
		const edges = { R: ["a", "b", "c"], a: ["a1"], b: ["b1"], c: ["c1"], a1: ["x"], b1: ["y"] };
		const looks = (e: Record<string, string[]>) => new Map([...layoutCity(tree(e), o).buildings].map(([id, b]) => [id, [b.corner, b.crown, b.quarter]]));
		const before = looks(edges);
		const after = looks({ ...edges, a: ["a1", "a2"], a2: ["z"] });
		for (const [id, l] of before) expect(after.get(id)).toEqual(l);
	});
	it("a large map stays light", () => {
		const c = layoutCity(map(3000, 5), o);
		const t = performance.now();
		const { data, parts } = cityShapes(c, 220, { stone: () => [1, 1, 1], roof: () => [1, 0, 0], ground: [1, 1, 1], dark: [0, 0, 0] });
		expect(performance.now() - t).toBeLessThan(1500);
		expect(parts.length).toBe(c.buildings.size);
		expect(data.length * 4).toBeLessThan(60e6);
		expect(data.some((v) => !Number.isFinite(v))).toBe(false);
	});
});

import { describe, expect, it } from "vitest";
import { cityShapes, layoutCity } from "./city";
import { spread } from "./isles";
import { layoutSpace, type SpaceTree } from "./layout";
import { readingWalk, sidesOf } from "./present";
import { shares } from "./towers";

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

it("cards are shared by the four sides of a building, in columns", () => {
	expect(shares(40)).toEqual({ per: 10, cols: 3, rows: 4 });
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

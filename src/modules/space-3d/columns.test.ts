import { describe, expect, it } from "vitest";
import { layoutColumns, type ColumnsOptions } from "./columns";
import type { SpaceTree } from "./layout";

const edgesOf = (n: number, wide: number) => {
	const edges: Record<string, string[]> = {};
	for (let i = 1; i < n; i++) (edges[i <= wide ? "R" : `n${Math.ceil(i / wide) - 1}`] ??= []).push(`n${i}`);
	return edges;
};
const tree = (edges: Record<string, string[]>, tops = ["R"]): SpaceTree => ({ tops, kids: (id) => edges[id] ?? [] });
const half = (id: string) => ({ x: 90 + (id.length % 3) * 30, y: 30 + (Number(id.slice(1)) % 5 || 0) * 25 });
const o: ColumnsOptions = { current: null, half, level: 100, gap: 20, deep: 240, down: false, rtl: false };

describe("columns in space", () => {
	const edges = edgesOf(400, 6);
	it("the way to the current card runs straight through, its children centered on it", () => {
		const s = layoutColumns(tree(edges), { ...o, current: "n8" });
		for (const id of ["R", "n1", "n8"]) {
			expect(s.pos.get(id)!.y).toBeCloseTo(0);
			expect(s.pos.get(id)!.z).toBeCloseTo(0);
		}
		const ks = edges["n8"]!;
		const top = s.pos.get(ks[0]!)!.y - half(ks[0]!).y;
		const end = s.pos.get(ks.at(-1)!)!.y + half(ks.at(-1)!).y;
		expect(top + end).toBeCloseTo(0);
		// The columns of the flat view, all in front; everything else behind them.
		for (const id of ["R", ...edges["R"]!, ...edges["n1"]!, ...ks]) expect(s.front.has(id), id).toBe(true);
		for (const [id, p] of s.pos) expect(p.z === 0, id).toBe(s.front.has(id));
	});
	for (const down of [false, true]) for (const current of ["R", "n3", "n20"]) it(`every card has its place and none meets another (${down ? "rows" : "columns"}, ${current})`, () => {
		const s = layoutColumns(tree(edges), { ...o, down, current });
		expect(s.pos.size).toBe(400);
		const all = [...s.pos].map(([id, p]) => ({ id, p, h: half(id) }));
		for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
			const [a, b] = [all[i]!, all[j]!];
			if (a.p.z === b.p.z && Math.abs(a.p.x - b.p.x) < a.h.x + b.h.x - 0.01 && Math.abs(a.p.y - b.p.y) < a.h.y + b.h.y - 0.01) throw new Error(`${a.id} on ${b.id}`);
		}
		// Sisters in outline order, each level further on than the one before.
		for (const [m, ks] of Object.entries(edges)) ks.forEach((k, i) => {
			const [p, q, prev] = [s.pos.get(k)!, s.pos.get(m)!, i ? s.pos.get(ks[i - 1]!)! : null];
			expect(down ? p.y > q.y : p.x > q.x).toBe(true);
			if (prev) expect(down ? p.x > prev.x : p.y > prev.y).toBe(true);
		});
	});
	it("right to left, several first cards, and none", () => {
		const s = layoutColumns(tree(edges), { ...o, rtl: true });
		expect(s.pos.get("n1")!.x).toBeLessThan(s.pos.get("R")!.x);
		const two = layoutColumns(tree({ A: ["a1"], B: ["b1"] }, ["A", "B"]), o);
		expect(two.pos.get("A")!.z).toBe(0);
		expect(two.pos.get("b1")!.z).toBeLessThan(0);
		expect(layoutColumns(tree({}, []), o).pos.size).toBe(0);
	});
	it("3,000 cards are quick: it is done again at each step", () => {
		const big = tree(edgesOf(3000, 5));
		const t = performance.now();
		layoutColumns(big, { ...o, current: "n40" });
		expect(performance.now() - t).toBeLessThan(150);
	});
});

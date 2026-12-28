import { describe, expect, it } from "vitest";
import { TOP, type SpaceTree } from "./layout";
import { layoutModel, lifted, lotCorners, modelShapes, roomsOf, stands, type Lot, type ModelOptions, type ModelSplit } from "./model";
import { TUBE_STRIDE } from "./boxes";

const row = (...items: ModelSplit["items"]): ModelSplit => ({ dir: "row", items });
const plain = (_: string, kids: readonly string[]): ModelSplit => {
	const rows: ModelSplit[] = [];
	for (let i = 0; i < kids.length; i += 3) rows.push(row(...kids.slice(i, i + 3)));
	return { dir: "col", items: rows };
};
const edgesOf = (n: number, wide: number) => {
	const edges: Record<string, string[]> = {};
	for (let i = 1; i < n; i++) (edges[i <= wide ? "R" : `n${Math.ceil(i / wide) - 1}`] ??= []).push(`n${i}`);
	return edges;
};
const tree = (edges: Record<string, string[]>, tops = ["R"]): SpaceTree => ({ tops, kids: (id) => edges[id] ?? [] });
const o: ModelOptions = { card: 100, wide: (id) => 1 + (id.length % 3) * 0.2, high: (id) => 0.3 + (Number(id.slice(1)) % 4 || 0) * 0.2, grid: plain, rtl: false };
const E = 1e-6;
const apart = (a: Lot, b: Lot) => Math.abs(a.x - b.x) >= (a.w + b.w) / 2 - E || Math.abs(a.z - b.z) >= (a.d + b.d) / 2 - E;
const within = (a: Lot, b: Lot) => Math.abs(a.x - b.x) + a.w / 2 <= b.w / 2 + E && Math.abs(a.z - b.z) + a.d / 2 <= b.d / 2 + E;

describe("the grid as a model", () => {
	it("a small card beside or above a large one grows to fill its cell, and the cells touch across the level", () => {
		const edges = { R: ["n1", "n2", "n3"], n1: Array.from({ length: 30 }, (_, i) => `a${i}`) };
		const grid = (id: string, kids: readonly string[]): ModelSplit => (id === "R" ? row({ dir: "col", items: ["n2", "n1"] }, "n3") : plain(id, kids));
		const m = layoutModel(tree(edges), { ...o, grid });
		const cell = (id: string) => m.tiles.find((t) => t.room === "R" && within(m.places.get(id)!.lot, t.lot))!.lot;
		expect(cell("n2").w).toBeCloseTo(cell("n1").w);
		const [left, right] = [cell("n1"), cell("n3")];
		expect(right.x - right.w / 2 - (left.x + left.w / 2)).toBeLessThan(left.w * 0.12);
	});

	for (const rtl of [false, true]) it(`every card has its ground inside its mother's room, none on another (${rtl ? "right to left" : "left to right"})`, () => {
		const edges = edgesOf(300, 5);
		const m = layoutModel(tree(edges), { ...o, rtl });
		expect(m.places.size).toBe(300);
		for (const [mother, ks] of Object.entries(edges)) {
			const lots = ks.map((k) => m.places.get(k)!.lot);
			const room = m.places.get(mother)!;
			const { sign } = room;
			const signLot: Lot = { x: sign.pos.x, z: sign.pos.z, w: sign.half.x * 2, d: sign.half.z * 2, up: 0 };
			lots.forEach((l, i) => {
				expect(within(l, room.lot), `${ks[i]} in ${mother}`).toBe(true);
				expect(apart(l, signLot), `${ks[i]} and the sign`).toBe(true);
				for (const other of lots.slice(i + 1)) expect(apart(l, other), ks[i]).toBe(true);
			});
			// The first of a row on the side reading starts from.
			expect(lots[1]!.x < lots[0]!.x).toBe(rtl);
			expect(within(signLot, room.lot)).toBe(true);
			// The lid lies over the room.
			expect(within({ ...signLot, x: room.lid.pos.x, z: room.lid.pos.z, w: room.lid.half.x * 2, d: room.lid.half.z * 2 }, room.lot)).toBe(true);
		}
	});

	it("a card with more under it stands taller, and small sisters are enlarged", () => {
		const edges = { R: ["n1", "n2", "n3"], n1: Array.from({ length: 30 }, (_, i) => `a${i}`), n2: ["b1"] };
		const m = layoutModel(tree(edges), o);
		const [big, small, leaf] = ["n1", "n2", "n3"].map((id) => m.places.get(id)!);
		expect(big!.tall).toBeGreaterThan(small!.tall);
		expect(small!.tall).toBeGreaterThan(0);
		const size = (l: Lot) => Math.sqrt(l.w * l.d);
		expect(size(leaf!.lot)).toBeGreaterThan(size(big!.lot) * 0.29);
		expect(leaf!.opens).toBe(false);
	});

	it("a group is a quarter round its cards, a sub-group a courtyard in it, a named one has its name at the entrance", () => {
		const edges = { R: ["n1", "n2", "n3", "g", "n4"], g: ["k1", "k2"] };
		const inner: ModelSplit = { dir: "col", items: ["n2", "n3"], group: { id: "s", color: null } };
		const grid = (id: string, kids: readonly string[]): ModelSplit => (id === "R" ? row({ ...row("n1", inner), group: { id: "a", color: [1, 0, 0] } }, { ...row("k1", "k2"), group: { id: "b", color: null, name: "g" } }, "n4") : plain(id, kids));
		const m = layoutModel(tree(edges), { ...o, grid });
		expect(m.quarters.map((q) => q.level)).toEqual([0, 1, 0]);
		const [quarter, court, named] = m.quarters;
		expect(within(court!.lot, quarter!.lot)).toBe(true);
		expect(court!.lot.up).toBeGreaterThan(quarter!.lot.up);
		for (const id of ["n1", "n2", "n3"]) expect(within(m.places.get(id)!.lot, quarter!.lot), id).toBe(true);
		for (const id of ["n2", "n3"]) expect(within(m.places.get(id)!.lot, court!.lot), id).toBe(true);
		for (const id of ["k1", "k2"]) expect(within(m.places.get(id)!.lot, named!.lot), id).toBe(true);
		expect(apart(quarter!.lot, named!.lot)).toBe(true);
		expect(named!.gate).toBeGreaterThan(0);
		expect(m.places.get("g")!.opens).toBe(false);
		expect(m.pos.size).toBe(8);
		// Wider streets round groups than between the cards in them.
		const n1 = m.places.get("n1")!.lot;
		expect(named!.lot.x - named!.lot.w / 2 - (quarter!.lot.x + quarter!.lot.w / 2)).toBeGreaterThan(court!.lot.x - court!.lot.w / 2 - (n1.x + n1.w / 2));
	});

	it("a card the grid leaves out is not lost", () => {
		const m = layoutModel(tree({ R: ["n1", "n2"] }), { ...o, grid: (id, kids) => row(...(id === "R" ? ["n1"] : kids)) });
		expect(apart(m.places.get("n1")!.lot, m.places.get("n2")!.lot)).toBe(true);
		expect(within(m.places.get("n2")!.lot, m.places.get("R")!.lot)).toBe(true);
	});

	it("rooms open and shut without flickering, and the lid ends as the sign", () => {
		expect(stands(0.5, false, false)).toBe(false);
		expect(stands(0.5, true, false)).toBe(true);
		expect(stands(0.3, true, false)).toBe(false);
		expect(stands(0.3, false, true)).toBe(true);
		const m = layoutModel(tree({ R: ["n1"], n1: ["n2"] }), o);
		const p = m.places.get("n1")!;
		expect(lifted(p, 0)).toEqual(p.lid);
		expect(lifted(p, 1).pos.x).toBeCloseTo(p.sign.pos.x);
		expect(lifted(p, 1).pos.y).toBeCloseTo(p.sign.pos.y);
		expect(roomsOf(m, "n2")).toEqual(["n1", "R"]);
		expect(m.places.get("R")!.room).toBe(TOP);
		expect(lotCorners(p.lot)).toHaveLength(4);
	});

	it("only what is seen is drawn, and a big map is quick", () => {
		const colors = { room: () => [1, 0, 0] as [number, number, number], pale: (c: [number, number, number]) => c, plain: [0.5, 0.5, 0.5] as [number, number, number] };
		const t = performance.now();
		const m = layoutModel(tree(edgesOf(3000, 6)), o);
		const all = modelShapes(m, new Set(m.places.keys()), colors);
		expect(performance.now() - t).toBeLessThan(1500);
		const shut = modelShapes(m, new Set(), colors);
		expect(shut.length).toBeGreaterThan(0);
		expect(shut.length).toBeLessThan(all.length / 100);
		expect(all.length % TUBE_STRIDE).toBe(0);
		for (const v of all) if (!Number.isFinite(v)) throw new Error("not a number");
	});
});

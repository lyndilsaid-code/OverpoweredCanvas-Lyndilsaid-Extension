import { describe, expect, it } from "vitest";
import { furnishedShapes, layoutFurnished, roundRoom, wallsOfPieces } from "./furnished";
import { FURNITURE, PIECES_OF, ROOMS } from "./furniture";
import type { SpaceTree } from "./layout";
import { CHARS, lociOf, packLoci, type Locus } from "./loci";
import { OBJECTS } from "./objects";
import { Kit } from "./shapes";

const tree = (edges: Record<string, string[]>, tops = ["R"]): SpaceTree => ({ tops, kids: (id) => edges[id] ?? [] });
const edgesOf = (n: number, wide: number) => {
	const edges: Record<string, string[]> = {};
	for (let i = 1; i < n; i++) (edges[i <= wide ? "R" : `n${Math.ceil(i / wide) - 1}`] ??= []).push(`n${i}`);
	return edges;
};
const o = { card: 220, high: (id: string) => 0.3 + (id.length % 3) * 0.4 };
const colors = { tone: (c: readonly [number, number, number]) => c as [number, number, number], bridge: () => [1, 1, 1] as [number, number, number], ground: [1, 1, 1] as [number, number, number], dark: [0, 0, 0] as [number, number, number] };

describe("objects of the furnished rooms", () => {
	const lay = (edges: Record<string, string[]>, saved = "") => layoutFurnished(tree(edges), { ...o, saved });
	it("the catalogue is whole: every piece draws, every room has its furniture", () => {
		for (const [, draw] of OBJECTS) {
			const k = new Kit();
			draw(k, [1, 0, 0]);
			expect(k.count).toBeGreaterThan(0);
		}
		for (const [, draw] of FURNITURE) for (const n of [1, 5]) {
			const k = new Kit();
			draw(k, n, [1, 0, 0]);
			expect(k.data().every(Number.isFinite)).toBe(true);
		}
		for (const [i, p] of PIECES_OF.entries()) expect(p.every((x) => x >= 0), ROOMS[i]!.name).toBe(true);
		// What is saved has room for more to come.
		expect(OBJECTS.length * 10).toBeLessThanOrEqual(4096);
		expect(Math.max(FURNITURE.length, ROOMS.length)).toBeLessThanOrEqual(64);
	});
	it("no two cards share object and color, sisters not even the object", () => {
		const edges = edgesOf(700, 7);
		const { loci } = lay(edges);
		expect(new Set([...loci.values()].map((l) => l.object * 100 + l.color)).size).toBe(700);
		for (const ks of Object.values(edges)) expect(new Set(ks.map((k) => loci.get(k)!.object)).size).toBe(ks.length);
	});
	it("more cards than things: each used about as often", () => {
		const { loci } = lay(edgesOf(3000, 6));
		const n = new Map<number, number>();
		for (const l of loci.values()) n.set(l.object * 100 + l.color, (n.get(l.object * 100 + l.color) ?? 0) + 1);
		expect(Math.max(...n.values())).toBeLessThanOrEqual(5);
		expect(lay({ R: Array.from({ length: 200 }, (_, i) => `k${i}`) }).loci.size).toBe(201);
	});
	it("neighbors share a piece of furniture, up to four", () => {
		const { loci } = lay({ R: Array.from({ length: 11 }, (_, i) => `k${i}`) });
		const runs = wallsOfPieces(Array.from({ length: 11 }, (_, i) => `k${i}`), loci).flat();
		expect(runs.map((r) => r.length)).toEqual([4, 4, 3]);
	});
	it("saved in 9 letters a card; editing the map changes nothing of the cards that were there", () => {
		const edges = edgesOf(300, 5);
		const first = lay(edges);
		const saved = packLoci(first.loci);
		expect(saved.length).toBe(300 * CHARS);
		expect(CHARS).toBe(9);
		// New cards first, between and last, one taken away, a branch moved.
		const next: Record<string, string[]> = { ...edges, R: ["new1", ...edges.R!.slice(0, 2), "new2", ...edges.R!.slice(3)], n1: [...edges.n1!, "new3", edges.R![2]!] };
		const after = layoutFurnished(tree(next), { ...o, saved }).loci;
		for (const [id, l] of first.loci) expect(after.get(id), id).toEqual(l);
		expect(after.has("new1") && after.has("new2") && after.has("new3")).toBe(true);
		// Cards on the canvas but not in the map just now keep theirs; deleted ones go.
		const few = packLoci(new Map<string, Locus>(), saved, ["R", "n1"]);
		expect(few.length).toBe(18);
		expect(lociOf(["", "R"], (id) => (id ? ["n1"] : ["R"]), few).get("n1")).toEqual(first.loci.get("n1"));
		// Broken data: chosen anew, nothing thrown.
		expect(lay(edges, "broken !").loci.size).toBe(300);
	});
});

describe("furnished rooms", () => {
	it("cards and things inside their room, islands apart, all of one wall in order", () => {
		for (const edges of [edgesOf(80, 6), edgesOf(300, 40), { R: ["a"], a: ["b"] }]) {
			const f = layoutFurnished(tree(edges), o);
			const all = [...f.sites.values()];
			for (const a of all) for (const b of all) if (a.id < b.id) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(a.island + b.island);
			for (const [id, p] of f.pos) {
				const r = f.rooms.get(f.roomOf.get(id)!)!;
				const h = f.blocks.get(id)!.half;
				expect(p.x - h.x).toBeGreaterThanOrEqual(r.min.x - 1e-6);
				expect(p.x + h.x).toBeLessThanOrEqual(r.max.x + 1e-6);
				expect(p.z - h.z).toBeGreaterThanOrEqual(r.min.z - 1e-6);
				expect(p.z + h.z).toBeLessThanOrEqual(r.max.z + 1e-6);
				expect(p.y + h.y).toBeLessThanOrEqual(r.max.y);
			}
			// Sisters on a wall: a card apart at least.
			for (const r of all) for (const [i, t] of r.things.entries()) {
				const next = r.things[i + 1];
				if (next && next.side === t.side) expect(next.u - t.u).toBeGreaterThanOrEqual(o.card);
			}
		}
	});
	it("branches go round the rooms, never through one", () => {
		const f = layoutFurnished(tree(edgesOf(200, 9)), o);
		for (const [id, ways] of f.ways) for (const room of [f.parent.get(id)!, id]) {
			const r = f.sites.get(room)!;
			const line = ways.filter((w) => w.room === room);
			for (let i = 1; i < line.length; i++) for (let k = 0; k <= 10; k++) {
				const [p, q] = [line[i - 1]!.at, line[i]!.at];
				const [x, z] = [p.x + ((q.x - p.x) * k) / 10, p.z + ((q.z - p.z) * k) / 10];
				expect(Math.abs(x - r.x) < r.wide / 2 && Math.abs(z - r.z) < r.deep / 2, id).toBe(false);
			}
		}
		expect(roundRoom({ x: 0, z: 0, wide: 10, deep: 10 }, { x: 0, z: -7 }, { x: 0, z: 20 }, 1).length).toBe(2);
		expect(roundRoom({ x: 0, z: 0, wide: 10, deep: 10 }, { x: 0, z: -7 }, { x: 0, z: -20 }, 1).length).toBe(0);
	});
	it("a large map stays light: detail only near the room looked into", () => {
		const f = layoutFurnished(tree(edgesOf(3000, 5)), o);
		const t = performance.now();
		const { data, parts, loose } = furnishedShapes(f, 220, colors, "R");
		expect(performance.now() - t).toBeLessThan(1500);
		expect(parts.length).toBe(f.sites.size);
		expect(loose.length).toBe(f.sites.size);
		expect(data.length * 4).toBeLessThan(80e6);
		expect(data.some((v) => !Number.isFinite(v))).toBe(false);
	});
});

import { describe, expect, it } from "vitest";
import type { Placed } from "./layout";
import { WALK_DEFAULTS, hits, nextCard, readWalk, walkLayout, type WalkMap } from "./walk";

const big = Array.from({ length: 24 }, (_, i) => `k${i}`);
const T: Record<string, string[]> = { r: ["m", "n"], m: ["a", "b"], a: ["a1", "a2", "a3"], a1: ["x", "y"], n: big };
const mother: Record<string, string> = Object.fromEntries(Object.entries(T).flatMap(([m, k]) => k.map((c) => [c, m])));
const dirs: Record<string, [number, number]> = { a1: [0, -5000], a2: [3000, 10], a3: [20, 900], m: [-400, 0] };
const map = (hand: Record<string, [number, number]> = {}): WalkMap => ({
	size: (id) => ({ w: 160 + (id.length % 3) * 60, h: 60 + ((id.charCodeAt(id.length - 1) * 7) % 5) * 40 }),
	mother: (id) => mother[id] ?? null,
	kids: (id) => T[id] ?? [],
	place: (id) => (dirs[id] ? { s: 0.5, tx: dirs[id][0], ty: dirs[id][1] } : null),
	byHand: (id) => hand[id] ?? null,
});

/** Every card's box in the units of the first one. */
function boxes(placed: Map<string, Placed>) {
	const at = (id: string): { x: number; y: number; s: number } => {
		const p = placed.get(id)!;
		if (!p.parent) return { x: 0, y: 0, s: 1 };
		const q = at(p.parent);
		return { x: q.x + p.x * q.s, y: q.y + p.y * q.s, s: q.s * p.f };
	};
	return [...placed].map(([id, p]) => ({ id, ...at(id), w: p.w * at(id).s, h: p.h * at(id).s }));
}
function clean(placed: Map<string, Placed>) {
	const b = boxes(placed);
	for (const p of b) for (const q of b) if (p.id < q.id) expect(p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h, `${p.id} over ${q.id}`).toBe(false);
	for (const [id, p] of placed) {
		if (!p.parent) continue;
		const m = b.find((x) => x.id === p.parent)!;
		const [s, , e] = p.path!;
		const line = [m.x + s![0] * m.s, m.y + s![1] * m.s, m.x + e![0] * m.s, m.y + e![1] * m.s] as [number, number, number, number];
		for (const c of b) if (c.id !== id && c.id !== p.parent) expect(hits(line, c, 0), `line to ${id} under ${c.id}`).toBe(false);
	}
}

describe("one card at a time", () => {
	for (const places of ["map", "near"] as const)
		for (const grand of [false, true])
			it(`nothing over anything: ${places}, grandchildren ${grand}`, () => {
				for (const at of ["r", "m", "a", "a1", "n", "k3"]) clean(walkLayout(map(), at, { ...WALK_DEFAULTS, places, grand }));
			});
	it("shows the mother, the card and its children, theirs only when asked", () => {
		expect([...walkLayout(map(), "a", WALK_DEFAULTS).keys()].sort()).toEqual(["a", "a1", "a2", "a3", "m"]);
		expect([...walkLayout(map(), "a", { ...WALK_DEFAULTS, grand: true }).keys()].sort()).toEqual(["a", "a1", "a2", "a3", "m", "x", "y"]);
	});
	it("keeps each child's direction in the map and brings it near", () => {
		const b = Object.fromEntries(boxes(walkLayout(map(), "a", WALK_DEFAULTS)).map((x) => [x.id, x]));
		const a = b.a!;
		expect(b.a1!.y + b.a1!.h).toBeLessThan(a.y);
		expect(b.a2!.x).toBeGreaterThan(a.x + a.w);
		expect(b.a3!.y).toBeGreaterThan(a.y + a.h);
		expect(b.m!.x + b.m!.w).toBeLessThan(a.x);
		expect(a.y - b.a1!.y - b.a1!.h).toBeLessThan(80);
		// Real proportions, at the size chosen.
		expect(b.a1!.w / a.w).toBeCloseTo((0.8 * map().size("a1")!.w) / map().size("a")!.w);
	});
	it("a card put by hand stays there and the others make room", () => {
		const p = walkLayout(map({ a2: [-60, 260] }), "a", WALK_DEFAULTS);
		const q = p.get("a2")!;
		expect(q.x + (q.w * q.f) / 2 - p.get("a")!.w / 2).toBeCloseTo(-60);
		expect(q.y + (q.h * q.f) / 2 - p.get("a")!.h / 2).toBeCloseTo(260);
		clean(p);
	});
	it("goes through the whole map in reading order, and back", () => {
		const seen = ["r"];
		for (let id = nextCard(map(), ["r"], "r", 1); id; id = nextCard(map(), ["r"], id, 1)) seen.push(id);
		expect(seen.slice(0, 8)).toEqual(["r", "m", "a", "a1", "x", "y", "a2", "a3"]);
		expect(seen.length).toBe(1 + Object.values(T).flat().length);
		const back = [seen[seen.length - 1]!];
		for (let id = nextCard(map(), ["r"], back[0]!, -1); id; id = nextCard(map(), ["r"], id, -1)) back.push(id);
		expect(back.reverse()).toEqual(seen);
	});
	it("reads its options", () => {
		expect(readWalk({ size: 5, places: "x", grand: true })).toEqual({ ...WALK_DEFAULTS, size: 30, grand: true });
	});
});

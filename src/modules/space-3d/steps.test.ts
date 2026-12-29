import { describe, expect, it } from "vitest";
import { layoutSteps } from "./steps";

const T: Record<string, string[]> = { r: ["a", "b", "c"], a: ["a1", "a2", "a3"], b: ["b1", "b2"], a1: ["x", "y"] };
const lay = (current: string | null = null, rtl = false) => layoutSteps({ tops: ["r"], kids: (id) => T[id] ?? [] }, { card: 200, wide: (id) => (id === "a2" ? 1.5 : 1), high: () => 0.4, rtl, current });
const top = (l: { z: number; d: number }) => l.z - l.d / 2;
const end = (l: { z: number; d: number }) => l.z + l.d / 2;

describe("the table in space", () => {
	it("a mother's building is as long as those of all her children, which stand beside it, lower", () => {
		const m = lay();
		for (const [id, kids] of Object.entries(T)) {
			const p = m.places.get(id)!.lot;
			for (const k of kids) {
				const q = m.places.get(k)!.lot;
				expect(q.up).toBeLessThan(p.up);
				expect(q.x - q.w / 2).toBeGreaterThan(p.x + p.w / 2);
				expect(top(q)).toBeGreaterThanOrEqual(top(p) - 0.01);
				expect(end(q)).toBeLessThanOrEqual(end(p) + 0.01);
			}
			expect(top(m.places.get(kids[0]!)!.lot)).toBeCloseTo(top(p));
			expect(end(m.places.get(kids.at(-1)!)!.lot)).toBeCloseTo(end(p));
		}
	});
	it("no building stands in another, and families are farther apart than sisters", () => {
		const m = lay();
		const all = [...m.places.values()];
		for (const a of all) for (const b of all) if (a.id < b.id) expect(Math.abs(a.lot.x - b.lot.x) < (a.lot.w + b.lot.w) / 2 - 0.01 && Math.abs(a.lot.z - b.lot.z) < (a.lot.d + b.lot.d) / 2 - 0.01).toBe(false);
		const gap = (a: string, b: string) => top(m.places.get(b)!.lot) - end(m.places.get(a)!.lot);
		expect(gap("a3", "b1")).toBeGreaterThan(gap("a2", "a3") * 2);
		expect(m.family.get("a1")).toBe(m.family.get("a3"));
		expect(m.family.get("b1")).not.toBe(m.family.get("a1"));
	});
	it("cards keep their sizes, and those above the card looked at stand beside it", () => {
		const [m, x] = [lay(), lay("x")];
		expect(m.places.get("a2")!.lid.half.x).toBeCloseTo(150);
		expect(x.places.get("r")!.lid.half).toEqual(m.places.get("r")!.lid.half);
		const at = (s: typeof m, id: string) => Math.abs(s.pos.get(id)!.z - s.pos.get("x")!.z);
		expect(at(x, "r")).toBeLessThan(at(m, "r"));
		const r = x.places.get("r")!;
		expect(top({ z: r.lid.pos.z, d: r.lid.half.z * 2 })).toBeGreaterThanOrEqual(top(r.lot));
	});
	it("goes to the left in a right-to-left map", () => {
		expect(lay(null, true).pos.get("x")!.x).toBeLessThan(lay(null, true).pos.get("r")!.x);
	});
});

import { describe, expect, it } from "vitest";
import { layoutFit, type Seen } from "./steps-fit";

/** A chain of mothers, each with ten children, eight levels down. */
const T: Record<string, string[]> = { r: ["a", "b", "c"], b: ["b1", "b2"] };
let up = "a";
for (let l = 0; l < 8; l++) {
	T[up] = Array.from({ length: 10 }, (_, i) => `${up}${i}`);
	up += "4";
}
const lay = (current: string | null = null, seen: Seen | null = null, rtl = false) => layoutFit({ tops: ["r"], kids: (id) => T[id] ?? [] }, { card: 200, wide: () => 1, high: () => 0.4, rtl, current }, () => seen);
const top = (l: { z: number; d: number }) => l.z - l.d / 2;
const end = (l: { z: number; d: number }) => l.z + l.d / 2;

describe("the table in space with infinite zoom", () => {
	it("children together are exactly as long as their mother, on lower roofs beside her", () => {
		const m = lay();
		for (const [id, kids] of Object.entries(T)) {
			const p = m.places.get(id)!.lot;
			expect(top(m.places.get(kids[0]!)!.lot)).toBeCloseTo(top(p), 6);
			expect(end(m.places.get(kids.at(-1)!)!.lot)).toBeCloseTo(end(p), 6);
			for (const k of kids) {
				const q = m.places.get(k)!.lot;
				expect(q.up).toBeLessThan(p.up);
				expect(q.x - q.w / 2).toBeGreaterThan(p.x + p.w / 2);
			}
		}
	});
	it("the first card fills its building however much is under it", () => {
		const r = lay().places.get("r")!;
		expect(r.lid.half.z * 2).toBeGreaterThan(r.lot.d * 0.75);
	});
	it("deep down, the mothers above stand beside the card, small enough to be seen whole", () => {
		const deep = lay().places.get(up)!;
		const seen = { x: deep.lot.x, z: deep.lot.z, w: deep.lid.half.x * 6 };
		const m = lay(up, seen);
		for (let id = m.parent.get(up)!; m.places.has(id); id = m.parent.get(id)!) {
			const { lid, lot } = m.places.get(id)!;
			expect(lid.half.x * 2).toBeLessThanOrEqual(seen.w * 0.35);
			expect(Math.abs(lid.pos.z - seen.z)).toBeLessThan(seen.w);
			expect(Math.abs(lid.pos.x - lot.x)).toBeLessThanOrEqual(lot.w / 2);
		}
		expect(m.pos.get(up)).toEqual(lay().pos.get(up));
	});
	it("goes to the left in a right-to-left map", () => {
		expect(lay(null, null, true).pos.get("a")!.x).toBeLessThan(lay(null, null, true).pos.get("r")!.x);
	});
});

import { describe, expect, it } from "vitest";
import { A4, sheetAt, sheetTop } from "./layout";
import { autoSplit, besideGrids, regions, sheetsOf, type Item } from "./split";
import { arrange } from "./arrange";

/** A mother with 5 children of 3 children each. */
const items: Item[] = [{ id: "r", w: 500, h: 260, s: 1 }];
for (let a = 0; a < 5; a++) {
	items.push({ id: `a${a}`, w: 420, h: 200 + a * 30, s: 1, mother: "r" });
	for (let b = 0; b < 3; b++) items.push({ id: `a${a}b${b}`, w: 260 + b * 40, h: 140, s: 1, mother: `a${a}` });
}
const size = new Map(items.map((i) => [i.id, i]));
const boxes = (puts: ReturnType<typeof autoSplit>["puts"]) => puts.map((p) => ({ ...p, w: size.get(p.id)!.w * p.s, h: size.get(p.id)!.h * p.s }));
const sound = (puts: ReturnType<typeof autoSplit>["puts"]) => {
	const all = boxes(puts);
	expect(new Set(all.map((b) => b.id)).size).toBe(items.length);
	for (const b of all) {
		const top = sheetTop(b.sheet, A4);
		expect(sheetAt(b.y, "sheets")).toBe(b.sheet);
		expect(b.x).toBeGreaterThanOrEqual(A4.margin - 0.1);
		expect(b.x + b.w).toBeLessThanOrEqual(A4.w - A4.margin + 0.1);
		expect(b.y + b.h).toBeLessThanOrEqual(top + A4.h - A4.margin + 0.1);
		for (const c of all) if (c !== b) expect(b.x < c.x + c.w && c.x < b.x + b.w && b.y < c.y + c.h && c.y < b.y + b.h).toBe(false);
	}
	return all;
};

describe("split into sheets", () => {
	it("automatic: as few sheets as needed, evenly filled, nothing over anything", () => {
		const made = autoSplit(items, A4);
		const all = sound(made.puts);
		expect(made.size).toBe(1);
		const load = Array.from({ length: made.sheets }, (_, s) => all.filter((b) => b.sheet === s).reduce((n, b) => n + b.w * b.h, 0));
		expect(Math.min(...load)).toBeGreaterThan(Math.max(...load) * 0.4);
	});

	it("as many as asked; fewer than needed makes the grids smaller", () => {
		const free = autoSplit(items, A4);
		const more = autoSplit(items, A4, free.sheets + 3);
		expect(more.sheets).toBe(free.sheets + 3);
		expect(more.size).toBe(1);
		sound(more.puts);
		const one = autoSplit(items, A4, 1);
		expect(one.sheets).toBe(1);
		expect(one.size).toBeLessThan(0.7);
		expect(one.size).toBeGreaterThan(0.25);
		sound(one.puts);
		expect(autoSplit([{ id: "x", w: 3000, h: 200, s: 1 }], A4).puts[0]!.s).toBeCloseTo((A4.w - 2 * A4.margin) / 3000);
	});

	it("big maps are quick", () => {
		const many: Item[] = Array.from({ length: 150 }, (_, i) => ({ id: `g${i}`, w: 200 + (i % 5) * 60, h: 100 + (i % 4) * 50, s: 1, ...(i ? { mother: `g${Math.floor((i - 1) / 4)}` } : {}) }));
		const t = performance.now();
		expect(autoSplit(many, A4, 4).sheets).toBe(4);
		expect(performance.now() - t).toBeLessThan(4000);
	});

	it("cut lines go through the areas they are drawn over", () => {
		const page = { x: 0, y: 0, w: 1000, h: 1000 };
		const one = regions(page, [{ dir: "row", at: 400, from: 100, to: 900 }, { dir: "col", at: 500, from: 450, to: 950 }]);
		expect(one.areas).toEqual([{ x: 0, y: 0, w: 1000, h: 400 }, { x: 0, y: 400, w: 500, h: 600 }, { x: 500, y: 400, w: 500, h: 600 }]);
		expect(regions(page, [{ dir: "row", at: 400, from: 100, to: 900 }, { dir: "col", at: 500, from: 50, to: 950 }]).areas.length).toBe(4);
		expect(besideGrids({ dir: "col", at: 210, from: 0, to: 100 }, [{ x: 200, y: 10, w: 300, h: 50 }], 40).at).toBe(192);
	});

	it("each area is a sheet: arranged as it was, smaller when too big, or going on", () => {
		const at = arrange(items, "right");
		const placed = items.map((i) => ({ ...i, ...at.get(i.id)! }));
		const page = { x: -50, y: -50, w: 4000, h: 8000 };
		const all = sheetsOf(placed, [page], A4, true);
		expect(all.sheets).toBe(1);
		sound(all.puts);
		expect(new Set(all.puts.map((p) => p.s)).size).toBe(1);
		const cut = regions(page, [{ dir: "row", at: 900, from: -50, to: 3950 }]).areas;
		const two = sheetsOf(placed, cut, A4, true);
		expect(two.sheets).toBe(2);
		sound(two.puts);
		const real = sheetsOf(placed, cut, A4, false);
		expect(real.sheets).toBeGreaterThan(2);
		expect(real.puts.every((p) => p.s === 1)).toBe(true);
		sound(real.puts);
	});
});

import { describe, expect, it } from "vitest";
import { arrange, GRID_FLOWS } from "./arrange";
import { autoSplit, type Item } from "./split";
import { A4 } from "./layout";

/** Two trees: a mother with 5 children of 0 to 4 children each, and a small one. */
const items: Item[] = [{ id: "r", w: 500, h: 260, s: 1 }];
for (let a = 0; a < 5; a++) {
	items.push({ id: `a${a}`, w: 420, h: 200 + a * 30, s: 1, mother: "r" });
	for (let b = 0; b < a; b++) items.push({ id: `a${a}b${b}`, w: 260 + b * 40, h: 140, s: 1, mother: `a${a}` });
}
items.push({ id: "q", w: 300, h: 100, s: 1 }, { id: "q1", w: 200, h: 90, s: 1, mother: "q" });
const by = new Map(items.map((i) => [i.id, i]));
const boxes = (at: Map<string, { x: number; y: number }>) => items.map((i) => ({ ...i, ...at.get(i.id)! }));
const room = (all: ReturnType<typeof boxes>) => ({ w: Math.max(...all.map((b) => b.x + b.w)) - Math.min(...all.map((b) => b.x)), h: Math.max(...all.map((b) => b.y + b.h)) - Math.min(...all.map((b) => b.y)) });

describe("the whole map on one endless page", () => {
	it.each(GRID_FLOWS)("%s: every grid once, none over another, from (0, 0), children on their side", (flow) => {
		const all = boxes(arrange(items, flow));
		expect(Math.min(...all.map((b) => b.x))).toBeCloseTo(0);
		expect(Math.min(...all.map((b) => b.y))).toBeCloseTo(0);
		for (const b of all) {
			for (const c of all) if (c !== b) expect(b.x < c.x + c.w + 20 && c.x < b.x + b.w + 20 && b.y < c.y + c.h + 20 && c.y < b.y + b.h + 20, `${b.id} by ${c.id}`).toBe(false);
			const m = b.mother ? all.find((o) => o.id === b.mother)! : null;
			if (!m) continue;
			const side = { right: b.x >= m.x + m.w, left: b.x + b.w <= m.x, down: b.y >= m.y + m.h, up: b.y + b.h <= m.y };
			expect(flow === "star" ? true : flow === "around" ? b.x >= m.x : flow === "both" ? side.right || side.down : flow === "sides" ? side.right || side.left : side[flow], b.id).toBe(true);
		}
	});

	it("right and down fills the page better; both sides are about as tall", () => {
		const ratio = (flow: "right" | "both") => {
			const { w, h } = room(boxes(arrange(items, flow)));
			return Math.max(w / 1.35, h);
		};
		expect(ratio("both")).toBeLessThan(ratio("right") * 0.85);
		const sides = boxes(arrange(items, "sides")).filter((b) => b.mother === "r");
		expect(new Set(sides.map((b) => b.x < boxes(arrange(items, "sides"))[0]!.x)).size).toBe(2);
	});

	it("round the right side: closer together than any other way, also with small child grids; mothers of small ones are near", () => {
		const small = items.map((i) => {
			const depth = !i.mother ? 0 : by.get(i.mother)!.mother ? 2 : 1;
			const s = 0.5 ** depth;
			return { ...i, w: i.w * s, h: i.h * s, s };
		});
		const put = (list: Item[], flow: "right" | "around") => {
			const at = arrange(list, flow);
			return list.map((i) => ({ ...i, ...at.get(i.id)! }));
		};
		for (const list of [items, small]) {
			const area = (flow: "right" | "around") => {
				const { w, h } = room(put(list, flow) as ReturnType<typeof boxes>);
				return Math.max(w / 1.35, h);
			};
			expect(area("around")).toBeLessThan(area("right"));
		}
		const all = put(small, "around");
		for (const b of all) for (const c of all) if (c !== b) expect(b.x < c.x + c.w + 5 && c.x < b.x + b.w + 5 && b.y < c.y + c.h + 5 && c.y < b.y + b.h + 5, `${b.id} by ${c.id}`).toBe(false);
	});

	it("shared out among sheets, children below too: nothing over anything, all there", () => {
		const made = autoSplit(items, A4, 0, 1, true);
		expect(new Set(made.puts.map((p) => p.id)).size).toBe(items.length);
		const all = made.puts.map((p) => ({ ...p, w: by.get(p.id)!.w * p.s, h: by.get(p.id)!.h * p.s }));
		for (const b of all) for (const c of all) if (c !== b) expect(b.x < c.x + c.w && c.x < b.x + b.w && b.y < c.y + c.h && c.y < b.y + b.h).toBe(false);
	});
});

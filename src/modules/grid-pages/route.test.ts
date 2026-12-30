import { describe, expect, it } from "vitest";
import { crosses, flatten, sheetBox, type Box } from "./layout";
import { portsEdge, portsIn, portsOut, Ways } from "./route";

/** Grids scattered anywhere, each with a mother before it. */
function scattered(n: number, seed: number) {
	let s = seed;
	const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
	const boxes: Box[] = [];
	const mothers: number[] = [];
	for (let tries = 0; boxes.length < n && tries < 20000; tries++) {
		const b = { x: rnd() * 2600, y: rnd() * 2600, w: 120 + rnd() * 260, h: 80 + rnd() * 200 };
		if (boxes.some((o) => b.x < o.x + o.w + 40 && o.x < b.x + b.w + 40 && b.y < o.y + o.h + 40 && o.y < b.y + b.h + 40)) continue;
		// Mostly near its mother, now and then anywhere.
		const near = boxes.map((o, i) => [Math.hypot(o.x - b.x, o.y - b.y), i] as const).sort((p, q) => p[0] - q[0]);
		mothers.push(near.length ? near[Math.floor(rnd() * (rnd() < 0.2 ? near.length : Math.min(4, near.length)))]![1] : -1);
		boxes.push(b);
	}
	return { boxes, mothers, rnd };
}
const over = (d: string, o: Box) => flatten(d).some((p) => p.x > o.x + 1 && p.x < o.x + o.w - 1 && p.y > o.y + 1 && p.y < o.y + o.h - 1);

describe("connectors between grids", () => {
	it("however the grids are scattered, no connector crosses another or runs over a grid", () => {
		for (const seed of [1, 7, 42, 99]) {
			const { boxes, mothers, rnd } = scattered(26, seed);
			const ways = new Ways(boxes);
			const made: string[] = [];
			let lost = 0;
			boxes.forEach((p, i) => {
				const m = boxes[mothers[i]!];
				if (!m) return;
				const cell = { x: m.x + (m.w / 3) * Math.floor(rnd() * 3), y: m.y + 20, w: m.w / 3, h: m.h - 20 };
				let d: string | null = null;
				for (const g of [9, 5, 2.5, 1]) if ((d ??= ways.round(portsOut(cell, m, g), portsIn(p, 18, g), g))) break;
				if (!d) return void lost++;
				ways.add(d);
				made.push(d);
			});
			// Those that find no way get links instead.
			expect(lost, `seed ${seed}`).toBeLessThan(boxes.length / 2);
			made.forEach((a, i) => {
				for (const b of made.slice(i + 1)) expect(crosses(flatten(a), flatten(b))).toBe(false);
				for (const o of boxes) expect(over(a, o)).toBe(false);
			});
		}
	}, 20000);

	it("to a sheet's edge: round what is in the way, inside the sheet", () => {
		const sheet = sheetBox(0);
		const grid = { x: 100, y: 300, w: 200, h: 120 };
		const ways = new Ways([grid, { x: 400, y: 260, w: 60, h: 300 }]);
		const d = ways.round(portsOut({ x: 200, y: 300, w: 100, h: 60 }, grid, 9), portsEdge(sheet, "right", [], 28, 9), 9, sheet)!;
		const pts = flatten(d);
		expect([0, sheet.w]).toContain(Math.round(pts[pts.length - 1]!.x));
		expect(ways.free(d)).toBe(true);
		expect(pts.every((p) => p.x >= 0 && p.y >= 0 && p.y <= sheet.h)).toBe(true);
	});
});

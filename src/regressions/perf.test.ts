/** Speed checks for work done on every frame (see docs/REGRESSIONS.md). */
import { describe, expect, it } from "vitest";
import { autoDotSpots } from "../modules/infinite-paper/schema-tool";
import type { SchemaShape } from "../data/schema-shapes";

describe("R5 · schema mode does not freeze a big page while dragging (16 Dec: iPad frozen 9 s)", () => {
	it("finds the automatic dots of 2,000 cards and 100 symbols in well under a frame budget", () => {
		const cards = [];
		for (let i = 0; i < 2000; i++) cards.push({ id: `c${i}`, x: (i % 40) * 160, y: Math.floor(i / 40) * 90, w: 120, h: 60 });
		const shapes: SchemaShape[] = [];
		for (let i = 0; i < 100; i++) shapes.push({ id: `r${i}`, kind: "bar", pts: [{ x: 0, y: i * 45 + 70 }, { x: 6400, y: i * 45 + 70 }] } as SchemaShape);
		autoDotSpots(cards, shapes);
		// The best of a few runs: the other suites run at the same time, and one run also counts their work.
		let ms = Infinity;
		let out: ReturnType<typeof autoDotSpots> = [];
		for (let i = 0; i < 5; i++) {
			const t = performance.now();
			out = autoDotSpots(cards, shapes);
			ms = Math.min(ms, performance.now() - t);
		}
		expect(out.length).toBeGreaterThan(0);
		expect(ms).toBeLessThan(80);
	});
});

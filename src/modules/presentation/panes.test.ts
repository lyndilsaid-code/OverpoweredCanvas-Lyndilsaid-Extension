import { describe, expect, it } from "vitest";
import { clampSplits, defaultSplits, MIN_PANE, moveSplit, paneCount, paneDividers, paneRects, PANE_LAYOUTS } from "./panes";

describe("panes", () => {
	it("gives each layout its number of panes, covering the board without overlap", () => {
		for (const layout of PANE_LAYOUTS) {
			const rects = paneRects(layout, defaultSplits(layout));
			expect(rects).toHaveLength(paneCount(layout));
			const area = rects.reduce((sum, r) => sum + r.w * r.h, 0);
			expect(area).toBeCloseTo(1, 6);
			for (const r of rects) {
				expect(r.x).toBeGreaterThanOrEqual(0);
				expect(r.y).toBeGreaterThanOrEqual(0);
				expect(r.x + r.w).toBeLessThanOrEqual(1 + 1e-9);
				expect(r.y + r.h).toBeLessThanOrEqual(1 + 1e-9);
			}
		}
	});

	it("keeps every pane at least the smallest size", () => {
		expect(clampSplits("2v", [0.01])).toEqual([MIN_PANE]);
		expect(clampSplits("2v", [0.99])).toEqual([1 - MIN_PANE]);
		const [a, b] = clampSplits("3", [0.6, 0.5]);
		expect(b! - a!).toBeGreaterThanOrEqual(MIN_PANE - 1e-9);
	});

	it("fills missing or broken splits with the defaults", () => {
		expect(clampSplits("4", [])).toEqual([0.5, 0.5]);
		expect(clampSplits("2h", [Number.NaN])).toEqual([0.5]);
	});

	it("moves one line and keeps the other", () => {
		expect(moveSplit("1+2", [0.5, 0.5], 1, 0.3)).toEqual([0.5, 0.3]);
		expect(moveSplit("4", [0.5, 0.5], 0, 0.7)).toEqual([0.7, 0.5]);
	});

	it("puts the lines between the panes", () => {
		expect(paneDividers("1", [])).toEqual([]);
		const [v, h] = paneDividers("1+2", [0.4, 0.6]);
		expect(v).toMatchObject({ axis: "x", x: 0.4, y: 0, h: 1, split: 0 });
		expect(h).toMatchObject({ axis: "y", y: 0.6, x: 0.4, w: 0.6, split: 1 });
		expect(paneRects("1+2", [0.4, 0.6])[1]).toEqual({ x: 0.4, y: 0, w: 0.6, h: 0.6 });
	});
});

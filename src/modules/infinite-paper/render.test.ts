import { describe, expect, it } from "vitest";
import { absolutePoints, makeStroke, refit } from "../drawing/carriers";
import { inkBucket, inkColor, maxZoom, strokeGeom } from "./render";

describe("infinite paper", () => {
	it("stores new ink at the zoom's size, a power of two, and plain at the board's zoom", () => {
		expect(inkBucket(1)).toBe(1);
		expect(inkBucket(1.6)).toBe(1);
		expect(inkBucket(0.6)).toBe(1);
		expect(inkBucket(1024)).toBe(1 / 1024);
		expect(inkBucket(1e9)).toBe(2 ** -30);
		expect(inkBucket(1 / 64)).toBe(64);
	});

	it("stops the zoom before a pixel gets finer than the numbers can keep", () => {
		expect(maxZoom(0, 0)).toBeGreaterThan(1e14);
		expect(maxZoom(1000, -50)).toBeGreaterThan(1e11);
		expect(maxZoom(1e6, 0)).toBeLessThan(maxZoom(1e3, 0));
	});

	it("keeps a stroke drawn a billion times deep exactly where it was drawn", () => {
		const z = 1e9;
		const k = inkBucket(z);
		const base = { x: 1234.5678, y: -987.654321 };
		// A 200 px stroke on screen.
		const pts = Array.from({ length: 30 }, (_, i) => ({ x: base.x + (i * 200) / 29 / z, y: base.y + Math.sin(i / 4) * 50 / z, p: 0.5 }));
		const origin = { x: pts[0]!.x, y: pts[0]!.y, s: k };
		const fit = refit([makeStroke("s1", pts, origin, { tool: "pen", color: "#000", size: 4 / z / k })], origin)!;
		const back = absolutePoints(fit.strokes[0]!, fit.frame);
		for (let i = 0; i < pts.length; i++) {
			// Within a tenth of a screen pixel.
			expect(Math.abs((back[i]!.x - pts[i]!.x) * z)).toBeLessThan(0.1);
			expect(Math.abs((back[i]!.y - pts[i]!.y) * z)).toBeLessThan(0.1);
		}
		const g = strokeGeom(fit.strokes[0]!);
		// Its outline, in stored units, is about the size it had on screen.
		expect((g.maxX - g.minX) * k * z).toBeGreaterThan(190);
		expect((g.maxX - g.minX) * k * z).toBeLessThan(215);
	});

	it("shows the default ink light in dark themes", () => {
		expect(inkColor("#1e1e1e", true)).toBe("#e8e8e8");
		expect(inkColor("#1e1e1e", false)).toBe("#1e1e1e");
		expect(inkColor("#ff0000", true)).toBe("#ff0000");
	});
});

import { describe, expect, it } from "vitest";
import { absolutePoints, makeStroke, refit } from "../drawing/carriers";
import { carrierFrameIn } from "../drawing/carriers";
import { anchor } from "../../geometry/frames";
import { clipPolygon, inkBucket, inkColor, strokeGeom } from "./render";

describe("infinite paper", () => {
	it("stores new ink at the zoom's size, a power of two, and plain at the board's zoom", () => {
		expect(inkBucket(1)).toBe(1);
		expect(inkBucket(1.6)).toBe(1);
		expect(inkBucket(0.6)).toBe(1);
		expect(inkBucket(1024)).toBe(1 / 1024);
		expect(inkBucket(1e9)).toBe(2 ** -30);
		expect(inkBucket(1 / 64)).toBe(64);
	});

	it("keeps ink drawn 10^30 times deep exactly where it was drawn (nested frames)", () => {
		let cam = { f: "", cx: 1234.5678, cy: -987.654321, z: 1 };
		for (let i = 0; i < 30; i++) cam = anchor({ ...cam, z: cam.z * 10 });
		const k = inkBucket(cam.z);
		// A 200 px stroke on screen, in the camera's frame.
		const pts = [0, 50, 100, 150, 200].map((d) => ({ x: cam.cx + d / cam.z, y: cam.cy + d / 2 / cam.z, p: 0.5 }));
		const origin = { x: pts[0]!.x, y: pts[0]!.y, s: k };
		const fit = refit([makeStroke("s", pts, origin, { tool: "pen", color: "#000", size: 3 * k })], origin)!;
		// Stored as the paper stores it (origin in the frame), read back through the frame.
		const frame = carrierFrameIn({ x: 0, y: 0 }, { inkFrame: cam.f, inkOffset: [fit.frame.x, fit.frame.y], inkScale: fit.frame.s }, cam.f);
		const back = absolutePoints(fit.strokes[0]!, frame);
		back.forEach((p, i) => {
			expect(Math.abs((p.x - pts[i]!.x) * cam.z)).toBeLessThan(0.2);
			expect(Math.abs((p.y - pts[i]!.y) * cam.z)).toBeLessThan(0.2);
		});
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

	it("cuts a huge polygon to the view and keeps what covers it", () => {
		// A band 1e30 px long and 40 px high through the view.
		const band = [-1e30, 80, 1e30, 80, 1e30, 120, -1e30, 120];
		const out = clipPolygon(band, 0, 0, 800, 600);
		const xs = out.filter((_, i) => i % 2 === 0);
		const ys = out.filter((_, i) => i % 2 === 1);
		expect(Math.min(...xs)).toBe(0);
		expect(Math.max(...xs)).toBe(800);
		expect(Math.min(...ys)).toBeCloseTo(80, 6);
		expect(Math.max(...ys)).toBeCloseTo(120, 6);
		expect(clipPolygon([2000, 0, 3000, 0, 3000, 100], 0, 0, 800, 600)).toEqual([]);
	});
});

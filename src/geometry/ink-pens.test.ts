import { describe, expect, it } from "vitest";
import { strokeOutline, type InkPoint } from "./ink";

const line = (dx: number, dy: number): InkPoint[] => Array.from({ length: 30 }, (_, i) => ({ x: i * dx, y: i * dy, p: 0.5 }));
/** The outline's width across a straight stroke (its extent perpendicular to the direction). */
function width(points: InkPoint[], tool: "fountain" | "ballpoint" | "pen", smoothing?: number): number {
	const a = points[0]!;
	const b = points[points.length - 1]!;
	const len = Math.hypot(b.x - a.x, b.y - a.y);
	const nx = -(b.y - a.y) / len;
	const ny = (b.x - a.x) / len;
	const d = strokeOutline(points, tool, 8, smoothing).map(([x = 0, y = 0]) => x * nx + y * ny);
	return Math.max(...d) - Math.min(...d);
}

describe("writing pens", () => {
	it("the fountain pen draws thinner along its nib than across it", () => {
		expect(width(line(3, 3), "fountain")).toBeLessThan(width(line(3, -3), "fountain") * 0.7);
	});
	it("the ballpoint keeps one width in every direction", () => {
		expect(Math.abs(width(line(3, 3), "ballpoint") - width(line(3, -3), "ballpoint"))).toBeLessThan(0.5);
	});
	it("smoothing 0 keeps a corner where the pen made it", () => {
		const corner: InkPoint[] = [...Array.from({ length: 15 }, (_, i) => ({ x: i * 4, y: 0, p: 0.5 })), ...Array.from({ length: 15 }, (_, i) => ({ x: 56, y: (i + 1) * 4, p: 0.5 }))];
		const reach = (s: number) => Math.max(...strokeOutline(corner, "pen", 4, s).map(([x = 0, y = 0]) => (y < 2 ? x : -Infinity)));
		// Without smoothing the stroke runs right up to the corner; smoothed, it cuts it short.
		expect(reach(0)).toBeGreaterThan(reach(0.8));
		expect(reach(0)).toBeGreaterThan(55);
	});
});

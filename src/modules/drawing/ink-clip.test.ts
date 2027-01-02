import { describe, expect, it } from "vitest";
import type { Stroke } from "../../data/schema";
import { clipOf, pasteScale } from "./ink-clip";

const style = { id: "a", tool: "pen", color: "#000", size: 2, pts: [] } as unknown as Stroke;
const at = (x: number, y: number) => ({ x, y, p: 0.5 });

describe("handwriting copied with the lasso", () => {
	it("is kept in board units round its middle", () => {
		const c = clipOf([{ points: [at(10, 20), at(30, 40)], style, size: 4 }], 0.5, 3)!;
		expect(c.strokes[0]!.points.map((p) => [p.x, p.y])).toEqual([[-5, -5], [5, 5]]);
		expect([c.width, c.height, c.strokes[0]!.size, c.zoom]).toEqual([10, 10, 2, 6]);
		expect(clipOf([], 1, 1)).toBeNull();
	});
	it("keeps its size on the paper, or on screen where that would be a speck", () => {
		const c = clipOf([{ points: [at(0, 0), at(100, 50)], style, size: 2 }], 1, 2)!;
		const view = { width: 800, height: 600 };
		expect(pasteScale(c, 1, 1, view)).toBe(1);
		// Far out: 100 units are 1 px. Deep in: 100 units are 100,000 px. On screen it was 200 px.
		expect(pasteScale(c, 1, 0.01, view) * 100 * 0.01).toBeCloseTo(200);
		expect(pasteScale(c, 1, 1000, view) * 100 * 1000).toBeCloseTo(200);
	});
});

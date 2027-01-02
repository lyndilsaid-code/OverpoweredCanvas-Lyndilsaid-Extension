import { describe, expect, it } from "vitest";
import { corners, formatLength, grabEdge, RULER_DEPTH, snapAngle, tickSteps, type RulerAt } from "./ruler-geometry";

const ruler: RulerAt = { kind: "ruler", x: 500, y: 300, angle: 0, size: 400 };

describe("the ruler's edges", () => {
	it("leads the pen along the edge it is pressed near, the line outside it", () => {
		const top = 300 - RULER_DEPTH / 2;
		const along = grabEdge(ruler, { x: 400, y: top - 10 }, 3)!;
		expect(along({ x: 450, y: top + 30 })).toEqual({ x: 450, y: top - 3 });
		// It ends where the ruler ends.
		expect(along({ x: 2000, y: top })).toEqual({ x: 700, y: top - 3 });
		const low = grabEdge(ruler, { x: 400, y: 300 + RULER_DEPTH / 2 + 5 }, 3)!;
		expect(low({ x: 450, y: 0 }).y).toBeCloseTo(300 + RULER_DEPTH / 2 + 3);
	});
	it("leaves the pen alone away from the edges", () => {
		expect(grabEdge(ruler, { x: 500, y: 300 }, 3)).toBeNull();
		expect(grabEdge(ruler, { x: 500, y: 100 }, 3)).toBeNull();
		expect(grabEdge(ruler, { x: 900, y: 300 }, 3)).toBeNull();
	});
	it("keeps one direction on a turned ruler", () => {
		const along = grabEdge({ ...ruler, angle: 30 }, { x: 500 + 46 * Math.sin(Math.PI / 6), y: 300 - 46 * Math.cos(Math.PI / 6) }, 0)!;
		const a = along({ x: 450, y: 200 });
		const b = along({ x: 600, y: 330 });
		expect((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI).toBeCloseTo(30);
	});
	it("goes round the circle", () => {
		const along = grabEdge({ kind: "circle", x: 0, y: 0, angle: 0, size: 200 }, { x: 105, y: 0 }, 2)!;
		for (const q of [{ x: 0, y: 50 }, { x: -300, y: 10 }]) {
			const p = along(q);
			expect(Math.hypot(p.x, p.y)).toBeCloseTo(102);
		}
	});
	it("has a set square with 30, 60 and 90 degrees, its lines outside", () => {
		const c = corners({ kind: "square", size: 400 });
		const angle = (i: number) => {
			const [a, b, d] = [c[i]!, c[(i + 1) % 3]!, c[(i + 2) % 3]!];
			return Math.abs(((Math.atan2(b.y - a.y, b.x - a.x) - Math.atan2(d.y - a.y, d.x - a.x)) * 180) / Math.PI);
		};
		expect([0, 1, 2].map((i) => Math.round(Math.min(angle(i), 360 - angle(i)))).sort((a, b) => a - b)).toEqual([30, 60, 90]);
		const low = c[2]!.y;
		expect(grabEdge({ kind: "square", x: 0, y: 0, angle: 0, size: 400 }, { x: 50, y: low + 4 }, 5)!({ x: 60, y: 0 }).y).toBeCloseTo(low + 5);
	});
});

describe("its marks and lengths", () => {
	it("numbers the marks at round distances that fit", () => {
		expect(tickSteps(3.78)).toEqual({ label: 20, small: 5 });
		expect(tickSteps(5)).toEqual({ label: 10, small: 1 });
		for (const z of [1e-5, 0.3, 7, 900, 4e6]) expect(tickSteps(z).label * z).toBeGreaterThanOrEqual(45);
	});
	it("says a length in the unit that reads best", () => {
		expect([124, 3, 0.5, 1500, 2.5e6, 10].map(formatLength)).toEqual(["12.4 cm", "3 mm", "500 µm", "1.5 m", "2.5 km", "1 cm"]);
	});
	it("turns to round angles", () => {
		expect([44, 50, -1, 361.5, 358].map(snapAngle)).toEqual([45, 50, 0, 0, 0]);
	});
});

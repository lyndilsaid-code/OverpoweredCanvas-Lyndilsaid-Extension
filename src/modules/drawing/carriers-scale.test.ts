import { describe, expect, it } from "vitest";
import { absolutePoints, carrierFrame, makeStroke, refit, strokeBounds } from "./carriers";

const style = { tool: "pen" as const, color: "#000", size: 4 };

describe("scaled ink (Infinite paper)", () => {
	it("keeps plain ink exactly as before", () => {
		const origin = { x: 10, y: 20 };
		const fit = refit([makeStroke("a", [{ x: 30, y: 40, p: 0.5 }, { x: 50, y: 60, p: 0.5 }], origin, style)], origin)!;
		expect(fit.box).toEqual({ x: 16, y: 26, width: 48, height: 48 });
		expect(fit.extra).toEqual({ inkScale: undefined, inkOffset: undefined });
		expect(fit.strokes[0]!.size).toBe(4);
	});

	it("keeps ink drawn a billion times smaller at its exact place", () => {
		const k = 1e-9;
		const at = { x: 1234.567891234, y: -98.7654321 };
		const pts = [at, { x: at.x + 50 * k, y: at.y + 20 * k }].map((p) => ({ ...p, p: 0.5 }));
		const origin = { x: at.x, y: at.y, s: k };
		const fit = refit([makeStroke("a", pts, origin, style)], origin)!;
		// The card sits at whole numbers, at least one unit big; the exact origin is in the data.
		expect(Number.isInteger(fit.box.x) && Number.isInteger(fit.box.y)).toBe(true);
		expect(fit.box.width).toBeGreaterThanOrEqual(1);
		expect(fit.extra.inkScale).toBe(k);
		const frame = carrierFrame(fit.box, { inkScale: fit.extra.inkScale, inkOffset: fit.extra.inkOffset });
		const back = absolutePoints(fit.strokes[0]!, frame);
		expect(Math.abs(back[0]!.x - at.x)).toBeLessThan(k);
		expect(Math.abs(back[1]!.y - pts[1]!.y)).toBeLessThan(k);
		// Stored numbers stay at screen size (not 1e-9).
		expect(Math.abs(fit.strokes[0]!.pts[3]! - fit.strokes[0]!.pts[0]!)).toBeCloseTo(50, 0);
		// Width on the board = stored size × scale.
		const b = strokeBounds(fit.strokes[0]!, frame);
		expect(b.maxX - b.minX).toBeCloseTo((50 + 4) * k, 12);
	});
});

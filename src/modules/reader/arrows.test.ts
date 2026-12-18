import { describe, expect, it } from "vitest";
import { arrowGeometry, arrowNear, edgePoint, stubGeometry, treeOutline, unionBox, wouldLoop } from "./arrows";

describe("arrows between highlights", () => {
	const parent: Record<string, string> = { b: "a", c: "b" };
	const parentOf = (id: string) => parent[id];
	it("refuses a loop", () => {
		expect(wouldLoop(parentOf, "a", "c")).toBe(true);
		expect(wouldLoop(parentOf, "a", "a")).toBe(true);
		expect(wouldLoop(parentOf, "c", "a")).toBe(false);
		expect(wouldLoop(parentOf, "d", "c")).toBe(false);
	});
	it("a mother becomes an outline with her children under her", () => {
		const kids: Record<string, string[]> = { a: ["b", "d"], b: ["c"] };
		expect(treeOutline(["a"], (id) => kids[id] ?? [], (id) => `link ${id}`)).toBe("- link a\n\t- link b\n\t\t- link c\n\t- link d");
	});
	it("starts and ends on the highlights' borders, and is found under the pen", () => {
		const a = { x: 0, y: 0, w: 100, h: 20 };
		const b = { x: 0, y: 200, w: 100, h: 20 };
		const g = arrowGeometry(a, b);
		expect(g.start.y).toBeGreaterThan(19);
		expect(g.pts[g.pts.length - 1]!.y).toBeLessThan(200);
		const mid = g.pts[8]!;
		expect(arrowNear([{ key: "k", pts: g.pts }], mid.x + 3, mid.y, 10)).toBe("k");
		expect(arrowNear([{ key: "k", pts: g.pts }], mid.x + 40, mid.y, 10)).toBeNull();
	});
	it("an end out of sight: a short line toward it and a sign", () => {
		const box = { x: 10, y: 100, w: 80, h: 20 };
		const down = stubGeometry(box, 1, "from");
		expect(down.sign.y).toBeGreaterThan(120);
		const up = stubGeometry(box, -1, "to");
		expect(up.sign.y).toBeLessThan(100);
		expect(up.pts[1]!.y).toBeLessThan(100);
	});
	it("boxes", () => {
		expect(unionBox([{ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: 5, w: 10, h: 10 }])).toEqual({ x: 0, y: 0, w: 30, h: 15 });
		expect(unionBox([])).toBeNull();
		expect(edgePoint({ x: 0, y: 0, w: 100, h: 20 }, { x: 50, y: 500 }, 0)).toEqual({ x: 50, y: 20 });
	});
});

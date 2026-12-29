import { describe, expect, it } from "vitest";
import { entersSubGrid, leavesGrid, zoomPasses } from "./zoom-reveal";
import { readZoomGrid, ZG_DEFAULTS } from "./zoom-panel";

describe("zoom grid options", () => {
	it("shares cells and fills groups only when asked, within limits", () => {
		expect(readZoomGrid({})).toMatchObject({ loose: false, groupFill: false, strength: 12 });
		expect(readZoomGrid({ loose: true, groupFill: true, strength: 900 })).toMatchObject({ loose: true, groupFill: true });
		expect(readZoomGrid({ strength: 900 }).strength).toBeLessThanOrEqual(50);
	});
	it("are whole and in their limits whatever was kept", () => {
		expect(readZoomGrid(undefined)).toEqual(ZG_DEFAULTS);
		expect(readZoomGrid({ line: 99, per: 2.6, threshold: "x", lineColor: "red", when: "all", subSize: "huge" })).toEqual({ ...ZG_DEFAULTS, line: 12, per: 3, when: "all" });
	});
	it("open every card past one zoom, without flicker just under it", () => {
		expect([zoomPasses(1.4, 1.5, false), zoomPasses(1.4, 1.5, true), zoomPasses(1.5, 1.5, false), zoomPasses(1.3, 1.5, true)]).toEqual([false, true, true, false]);
	});
	it("change level later while the view moves", () => {
		const view = { left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800 };
		const at = (width: number) => ({ left: 0, top: 0, right: width, bottom: width * 0.8, width, height: width * 0.8 });
		expect([entersSubGrid(view, at(1000)), entersSubGrid(view, at(1000), true)]).toEqual([true, false]);
		expect([leavesGrid(view, at(400)), leavesGrid(view, at(400), true)]).toEqual([true, false]);
	});
});

import { describe, expect, it } from "vitest";
import { DRAWING_DEFAULTS, penBarItems, upgradeBar } from "./toolbar";

describe("drawing bar", () => {
	it("starts with the pens and keeps what belongs to a pen in its panel", () => {
		const items = penBarItems(DRAWING_DEFAULTS);
		expect(items[0]).toBe("pens");
		for (const hidden of ["penType", "color", "size"]) expect(items).not.toContain(hidden);
	});

	it("brings an older bar over once, then leaves the person's choices alone", () => {
		const old = { ...DRAWING_DEFAULTS, barOrder: ["eraser", "color"], barHidden: [] as string[] };
		const up = upgradeBar({ ...old }, undefined);
		expect(penBarItems(up)[0]).toBe("pens");
		const own = { ...up, barHidden: ["eraser"] };
		expect(upgradeBar(own, 2).barHidden).toEqual(["eraser"]);
	});
});

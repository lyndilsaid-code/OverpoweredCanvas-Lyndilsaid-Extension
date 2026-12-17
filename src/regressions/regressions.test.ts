/**
 * Regression checks for bugs that came back (see docs/REGRESSIONS.md). Each test names the bug it
 * guards. They run with `npm test` and `npm run regress`, before every release.
 */
import { describe, expect, it } from "vitest";
import { MODULES } from "../modules/registry";
import { readNode, readRoot } from "../data/validate";

describe("R1 · a card's look survives every load (15 Dec 19:47: borders back to their first state)", () => {
	const look = {
		background: "5",
		border: "dashed",
		borderWidth: 6,
		borderColor: "7",
		fontSize: 22,
		fontFamily: "Inter",
		fontWeight: 300,
		align: "center",
		cardScale: 0.004,
	};
	it("keeps every look field, custom color slots included", () => {
		expect(readNode(look)).toMatchObject(look);
		for (const slot of ["1", "6", "7", "12", "32", "#8b5cf6"]) expect(readNode({ borderColor: slot, background: slot })).toMatchObject({ borderColor: slot, background: slot });
	});
	it("keeps thin and thick borders of scaled cards", () => {
		for (const w of [0.5, 1, 12, 48]) expect(readNode({ borderWidth: w }).borderWidth).toBe(w);
	});
	it("reading twice changes nothing", () => {
		const once = readNode(look);
		expect(readNode(once)).toEqual(once);
	});
});

describe("R2 · settings are never eaten when read again (lesson: a second highlight color was dropped)", () => {
	for (const m of MODULES) {
		const sanitize = (m as { sanitizeSettings?: (raw: unknown, d: unknown) => unknown }).sanitizeSettings;
		if (!sanitize) continue;
		it(`${m.id}: defaults stay the defaults, and reading twice changes nothing`, () => {
			const defaults = JSON.parse(JSON.stringify(m.defaultSettings)) as unknown;
			const once = sanitize(defaults, m.defaultSettings);
			expect(sanitize(JSON.parse(JSON.stringify(once)), m.defaultSettings)).toEqual(once);
			expect(once).toEqual(m.defaultSettings);
		});
	}
});

describe("R3 · the canvas root survives a load (schema, dividers, pages)", () => {
	it("keeps schema shapes as written", () => {
		const root = {
			v: 1,
			schema: [
				{ id: "b", kind: "box", form: "rect", pts: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }] },
				{ id: "d", kind: "dots", bracket: true, level: 2, pts: [{ x: 0, y: 0 }, { x: 10, y: 0 }] },
				{ id: "l", kind: "link", from: "b", to: ["c"], same: true, pts: [{ x: 0, y: 0 }, { x: 5, y: 5 }] },
			],
		};
		expect(readRoot(root)).toMatchObject(root);
	});
});

describe("R6 · the drawer never loses entries (16 Dec 15:49: entries he had placed were gone)", () => {
	const drawer = MODULES.find((m) => m.id === "drawer")!;
	it("keeps the removed entries in the settings, to put back", () => {
		const s = drawer.sanitizeSettings!({ trash: { "Drawer/Drawer.md": ["- one", "- two\n  more", 3] } }, drawer.defaultSettings) as { trash: Record<string, string[]> };
		expect(s.trash["Drawer/Drawer.md"]).toEqual(["- one", "- two\n  more"]);
	});
	it("starts with an empty list of removed entries, not none", () => {
		const s = drawer.sanitizeSettings!({}, drawer.defaultSettings) as { trash: Record<string, string[]> };
		expect(s.trash).toEqual({});
	});
});

describe("R7 · deeper saved views are links in the view above (17 Dec 21:50, 22:25, 22:46: they still showed)", () => {
	it("an old 'Stop at the next saved view' turned off (a bar button easy to tap by mistake) no longer shows deeper views inside", async () => {
		const { sanitizeInfiniteMap, INFINITE_MAP_DEFAULTS } = await import("../modules/infinite-map/settings");
		expect(sanitizeInfiniteMap({ stopAtViews: false }, INFINITE_MAP_DEFAULTS).viewLinks).toBe(true);
		expect(sanitizeInfiniteMap({ viewLinks: false }, INFINITE_MAP_DEFAULTS).viewLinks).toBe(false);
	});
});

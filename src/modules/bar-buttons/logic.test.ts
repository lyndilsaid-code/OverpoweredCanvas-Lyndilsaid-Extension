import { describe, expect, it } from "vitest";
import { addSeen, buttonKeys, buttonLabel, emptyMenus, hiddenKey, hiddenKeys, isPopupBar, orderOf, popupFor, sanitizeBarSettings, showButton, sortKeys, viewButtonKeys, viewChoice, type ButtonFacts } from "./logic";

const button = (over: Partial<ButtonFacts>): ButtonFacts => ({ classes: [], groupClasses: [], iconClasses: [], label: "", ...over });

describe("buttonKeys", () => {
	it("prefers our own class over the icon", () => {
		const keys = buttonKeys([
			button({ classes: ["canvas-card-menu-button", "mod-draggable"], iconClasses: ["svg-icon", "lucide-sticky-note"], label: "Add card" }),
			button({ classes: ["canvas-card-menu-button", "opc-card-button", "opc-card-sticky"], iconClasses: ["svg-icon", "lucide-sticky-note"] }),
		]);
		expect(keys).toEqual(["lucide-sticky-note", "opc-card-sticky"]);
	});
	it("knows side bar buttons by their group, then their icon", () => {
		const keys = buttonKeys([button({ groupClasses: ["canvas-control-group", "mod-raised", "opc-grid-control"], iconClasses: ["lucide-grid"] }), button({ groupClasses: ["canvas-control-group", "mod-raised"], iconClasses: ["lucide-plus"] })]);
		expect(keys).toEqual(["opc-grid-control", "lucide-plus"]);
	});
	it("knows the views made of grids one by one, in the group they share", () => {
		const of = (cls: string) => button({ classes: ["canvas-control-item", cls], groupClasses: ["canvas-control-group", "opc-toc-control"] });
		expect(buttonKeys(["opc-columns-control", "opc-grid-view", "opc-zoom-grid-control", "opc-gp-control"].map(of))).toEqual(["opc-columns-control", "opc-toc-control", "opc-toc-control#2", "opc-gp-control"]);
	});
	it("does not depend on the label when there is an icon", () => {
		const facts = (label: string) => button({ iconClasses: ["lucide-plus"], label });
		expect(buttonKeys([facts("Zoom in")])).toEqual(buttonKeys([facts("ズームイン")]));
	});
	it("falls back to the label and tells look-alikes apart", () => {
		expect(buttonKeys([button({ label: "Other" }), button({ label: "Other" }), button({ iconClasses: ["lucide-x"] }), button({ iconClasses: ["lucide-x"] })])).toEqual(["Other", "Other#2", "lucide-x", "lucide-x#2"]);
	});
});

describe("buttonLabel", () => {
	it("drops shortcuts and notes", () => {
		expect(buttonLabel("Zoom to fit\n(Shift + 1)")).toBe("Zoom to fit");
		expect(buttonLabel("Grid (right-click for size)")).toBe("Grid");
		expect(buttonLabel("Undo")).toBe("Undo");
	});
});

describe("sanitizeBarSettings", () => {
	it("starts empty", () => {
		expect(sanitizeBarSettings(undefined)).toEqual({ hidden: [], shown: [], custom: [], order: {}, views: {}, families: true, holdHelp: true, menus: emptyMenus() });
		expect(sanitizeBarSettings({ hidden: "x", custom: 3 })).toEqual({ hidden: [], shown: [], custom: [], order: {}, views: {}, families: true, holdHelp: true, menus: emptyMenus() });
	});
	it("keeps good entries and drops the rest", () => {
		const s = sanitizeBarSettings({
			hidden: [hiddenKey("side", "lucide-plus"), hiddenKey("side", "lucide-plus"), 4, ""],
			custom: [
				{ id: "a", bar: "side", command: "app:open-settings", icon: "lucide-cog", name: "Settings" },
				{ id: "a", bar: "side", command: "app:other" },
				{ id: "b", command: "app:reload" },
				{ id: "c" },
				null,
			],
		});
		expect(s.hidden).toEqual(["side:lucide-plus"]);
		expect(s.custom).toEqual([
			{ id: "a", bar: "side", command: "app:open-settings", icon: "lucide-cog", name: "Settings" },
			{ id: "b", bar: "bottom", command: "app:reload", icon: "lucide-terminal", name: "app:reload" },
		]);
	});
});

describe("the popup over a selection", () => {
	it("knows a module's button by its class and a core button by its icon, whatever the language", () => {
		const keys = buttonKeys([
			{ classes: ["clickable-icon", "opc-menu-button", "opc-menu-align"], groupClasses: [], iconClasses: ["svg-icon", "lucide-align-right"], label: "Text alignment" },
			{ classes: ["clickable-icon"], groupClasses: [], iconClasses: ["svg-icon", "zoom-to-selection"], label: "Zoom to selection\n(Shift + 2)", iconName: "zoom-to-selection" },
			{ classes: ["clickable-icon"], groupClasses: [], iconClasses: ["svg-icon", "lucide-trash-2"], label: "Remove" },
		]);
		expect(keys).toEqual(["opc-menu-align", "zoom-to-selection", "lucide-trash-2"]);
	});
	it("keeps commands added to the popup", () => {
		const s = sanitizeBarSettings({ custom: [{ id: "p", bar: "popup", command: "app:reload" }, { id: "q", bar: "nowhere", command: "app:reload" }] });
		expect(s.custom.map((c) => c.bar)).toEqual(["popup", "bottom"]);
	});
});

describe("the order of a bar", () => {
	it("puts chosen keys first, in their order, and new buttons after them as they come", () => {
		expect(sortKeys(["a", "b", "c", "d"], ["c", "a"])).toEqual(["c", "a", "b", "d"]);
		expect(sortKeys(["a", "b"], undefined)).toEqual(["a", "b"]);
	});
	it("keeps the order of added buttons and reads it back from settings", () => {
		const s = sanitizeBarSettings({ order: { bottom: ["custom:x", "lucide-trash-2", "custom:x", 3], nowhere: ["a"] } });
		expect(s.order).toEqual({ bottom: ["custom:x", "lucide-trash-2"] });
		expect(orderOf("lucide-trash-2", 5, s.order.bottom)).toBe(1);
		expect(orderOf("other", 5, s.order.bottom)).toBeGreaterThan(1);
	});
});

describe("the popup over images", () => {
	it("is the popup of a selection of images only", () => {
		expect(popupFor([{ image: true }, { image: true }])).toBe("image");
		expect(popupFor([{ image: true }, { image: false }])).toBe("popup");
		expect(popupFor([{ image: false }])).toBe("popup");
		expect(popupFor([])).toBe("popup");
	});
	it("keeps its own commands and order", () => {
		const s = sanitizeBarSettings({ custom: [{ id: "i", bar: "image", command: "app:reload" }], order: { image: ["a", "b"], popup: ["c"] } });
		expect(s.custom[0]!.bar).toBe("image");
		expect(s.order).toEqual({ popup: ["c"], image: ["a", "b"] });
		expect(isPopupBar("image") && isPopupBar("popup") && !isPopupBar("side")).toBe(true);
	});
});

describe("menu choices", () => {
	it("keeps clean titles, without duplicates", () => {
		const s = sanitizeBarSettings({ menus: { context: { allVault: true, hidden: [" Copy ", "Copy", 4], seen: [{ title: "Copy", icon: "lucide-copy" }, { title: "Copy" }, { title: "" }] }, more: "x" } });
		expect(s.menus.context).toEqual({ allVault: true, hidden: ["Copy"], seen: [{ title: "Copy", icon: "lucide-copy" }] });
		expect(s.menus.more).toEqual({ allVault: false, hidden: [], seen: [] });
	});
	it("adds new items to the seen list only", () => {
		const seen = [{ title: "Copy", icon: "" }];
		expect(addSeen(seen, [{ title: "Copy", icon: "" }])).toBeNull();
		expect(addSeen(seen, [{ title: "Delete", icon: "x" }, { title: "Delete", icon: "x" }])).toEqual([...seen, { title: "Delete", icon: "x" }]);
	});
});

describe("buttons off by default", () => {
	it("stay off until turned on, and can be taken off again", () => {
		const key = "bottom:opc-card-flowchart-review";
		const none = { hidden: [], shown: [] };
		expect(hiddenKeys(none).has(key)).toBe(true);
		const on = showButton(none, key, true);
		expect(on).toEqual({ hidden: [], shown: [key] });
		expect(hiddenKeys(on).has(key)).toBe(false);
		const off = showButton(on, key, false);
		expect(hiddenKeys(off).has(key)).toBe(true);
		expect(showButton(none, "side:x", false)).toEqual({ hidden: ["side:x"], shown: [] });
		expect(showButton({ hidden: ["side:x"], shown: [] }, "side:x", true)).toEqual({ hidden: [], shown: [] });
	});
});

describe("the views' own bars", () => {
	const b = (data: Record<string, string>, classes: string[], icon: string) => ({ data, classes: ["clickable-icon", ...classes], iconClasses: ["svg-icon", icon] });
	it("knows a button by the view's name for it, its own class, then its icon", () => {
		expect(viewButtonKeys([b({ walk: "places" }, ["opc-imap-button"], "lucide-map"), b({}, ["opc-imap-button", "opc-imap-swap"], "lucide-eye"), b({}, ["opc-imap-button"], "lucide-x"), b({}, ["opc-imap-button"], "lucide-x")])).toEqual(["walk:places", "opc-imap-swap", "lucide-x", "lucide-x#2"]);
	});
	it("a button keeps its key when its icon changes or it is taken off", () => {
		expect(viewButtonKeys([b({ bar: "mark" }, ["opc-bar-hidden"], "lucide-baseline")])).toEqual(["bar:mark"]);
		expect(viewButtonKeys([b({}, ["opc-bar-hidden"], "lucide-x")])).toEqual(["lucide-x"]);
	});
	it("keeps each view's choice, and nothing for a view left as it comes", () => {
		const s = sanitizeBarSettings({ views: { map: { hidden: ["a", "a", 3], order: ["b", "a"] }, table: { hidden: [] }, bad: null } });
		expect(s.views).toEqual({ map: { hidden: ["a"], order: ["b", "a"] } });
		expect(viewChoice(s, "table")).toEqual({ hidden: [] });
	});
});

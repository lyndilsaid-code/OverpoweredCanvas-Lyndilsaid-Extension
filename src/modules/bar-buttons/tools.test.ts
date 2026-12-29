import { describe, expect, it } from "vitest";
import { LOCALES, type I18nKey } from "../../i18n";
import { familiesOf } from "./families";
import { helpEntries, helpFor } from "./help";

describe("what a tool does", () => {
	const e = helpEntries([{ label: "Page width", help: "width" }, { label: "Page", help: "page" }, { label: "Size: {n}", help: "size" }]);
	it("is found by its label, also when the label goes on", () => {
		expect(helpFor(e, "Page width")).toBe("width");
		expect(helpFor(e, "Page width: fit the screen")).toBe("width");
		expect(helpFor(e, "Size: 12")).toBe("size");
		expect(helpFor(e, "Pages")).toBe("");
		expect(helpFor(e, "Zoom")).toBe("");
	});
	it("every text belongs to a label that exists, in every language", () => {
		for (const l of Object.values(LOCALES)) for (const k of Object.keys(l)) if (k.startsWith("help.")) expect(l[k.slice(5) as I18nKey], k).toBeTruthy();
	});
});

describe("families of tools", () => {
	it("need two tools there, and take each tool once", () => {
		const is = (b: string, sel: string) => sel.split(", ").includes(b);
		expect(familiesOf("grid", [".opc-toc-undo", ".opc-toc-add", ".opc-toc-bar", ".opc-toc-lock"], is).map((f) => [f.family.id, f.at])).toEqual([["add", [1, 2]]]);
		expect(familiesOf("map", [".x"], is)).toEqual([]);
	});
});

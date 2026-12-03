import { describe, expect, it } from "vitest";
import { anchorCfi, anchorPage, anchorRect, anchorSelection, colorFromParam, colorParam, findPlaceLinks, placeLink, splitSubpath } from "./links";

const style = { icon: "📖", position: "start" as const, withColor: true };

describe("reader links", () => {
	it("writes PDF++ links", () => {
		expect(placeLink("Nefro uro.pdf", "page=76&selection=15,0,19,21", "Definito il\nquadro", "#ffd43b", style)).toBe("([[Nefro uro.pdf#page=76&selection=15,0,19,21&color=255,212,59|📖]])Definito il quadro");
		expect(placeLink("Nefro uro.pdf", "page=76&selection=15,0,19,21", "x", "#ffd43b", { ...style, withColor: false, position: "end" })).toBe("x ([[Nefro uro.pdf#page=76&selection=15,0,19,21|📖]])");
		expect(placeLink("Nefro uro.pdf", "page=76&rect=59,611,265,728", "", null, style)).toBe("![[Nefro uro.pdf#page=76&rect=59,611,265,728|📖]]");
	});
	it("writes EPUB links", () => {
		expect(placeLink("Book.epub", "cfi=/6/4!/4/2,/1:0,/1:5", "Hello", "#8ce99a", style)).toBe("([[Book.epub#cfi=/6/4!/4/2,/1:0,/1:5&color=140,233,154|📖]])Hello");
	});
	it("finds links again, PDF++'s own too", () => {
		const text = "([[Nefro uro sb 2026 unico.pdf#page=76&selection=15,0,19,21|📖]])Definito\n![[Nefrologia/Nefro.pdf#page=66&rect=285,385,383,464]] [[Note#Heading]] ([[B.epub#cfi=/6/4!/4/2,/1:0,/1:5&color=yellow|📖]])x";
		const found = findPlaceLinks(text);
		expect(found.map((f) => [f.target, f.anchor, f.color])).toEqual([
			["Nefro uro sb 2026 unico.pdf", "page=76&selection=15,0,19,21", null],
			["Nefrologia/Nefro.pdf", "page=66&rect=285,385,383,464", null],
			["B.epub", "cfi=/6/4!/4/2,/1:0,/1:5", "yellow"],
		]);
	});
	it("reads anchors", () => {
		expect(anchorPage("page=3&selection=1,2,3,4")).toBe(3);
		expect(anchorSelection("page=3&selection=1,2,3,4")).toEqual([1, 2, 3, 4]);
		expect(anchorRect("page=3&rect=1,2.5,3,4")).toEqual([1, 2.5, 3, 4]);
		expect(anchorCfi("cfi=/6/4!/4,/1:0,/1:2")).toBe("/6/4!/4,/1:0,/1:2");
		expect(splitSubpath("#page=3")).toBeNull();
		expect(colorParam("#FFD43B")).toBe("255,212,59");
		expect(colorFromParam("255,212,59")).toBe("#ffd43b");
	});
});

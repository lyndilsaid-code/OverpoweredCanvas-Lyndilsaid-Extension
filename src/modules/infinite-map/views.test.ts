import { describe, expect, it } from "vitest";
import { outlineOrder, viewIndex, newViewId } from "./views";

// Generalità, Patogenesi (Meccanismo d'azione > Gene), Diagnosi (Esami strumentali, Esami di laboratorio), Terapia.
const kids: Record<string, string[]> = {
	Note: ["Gen", "Pat", "Dia", "Ter"],
	Pat: ["Mec"],
	Mec: ["Spieg"],
	Spieg: ["Gene"],
	Dia: ["Str", "Lab"],
};
const tree = { roots: ["Note"], kids: (id: string) => kids[id] ?? [] };

describe("saved views index", () => {
	const { order, parent } = outlineOrder(tree);

	it("orders views by the outline, whatever order they were saved in", () => {
		const saved = ["Dia", "Pat", "Gen", "Ter", "Lab", "Str"].map((card, i) => ({ id: `v${i}`, card }));
		const idx = viewIndex(saved, order, parent);
		expect(idx.map((e) => `${"  ".repeat(e.depth)}${e.view.card}`)).toEqual(["Gen", "Pat", "Dia", "  Str", "  Lab", "Ter"]);
		expect(idx.find((e) => e.view.card === "Lab")!.under).toBe("v0");
	});

	it("puts a deep view under the view that holds it, skipping cards without a view", () => {
		const idx = viewIndex([{ id: "g", card: "Gene" }, { id: "p", card: "Pat" }], order, parent);
		expect(idx.map((e) => [e.view.card, e.depth, e.under])).toEqual([["Pat", 0, null], ["Gene", 1, "p"]]);
	});

	it("keeps views whose card left the map at the end, and makes new ids", () => {
		const idx = viewIndex([{ id: "x", card: "Gone" }, { id: "t", card: "Ter" }], order, parent);
		expect(idx.map((e) => [e.view.card, e.missing])).toEqual([["Ter", false], ["Gone", true]]);
		expect(newViewId([{ id: "v1", card: "a" }])).toBe("v2");
	});
});

import { describe, expect, it } from "vitest";
import { parseBlocks } from "./blocks";
import { capAt, endMark, flowParts, isReference, startsAnew } from "./paragraph";

describe("lines read as one paragraph", () => {
	it("adds a full stop only where a sentence has no sign of its own", () => {
		expect(endMark("Calcium in the urine")).toBe(".");
		for (const s of ["Really?", "Two causes:", "See (below.)", "“Stop.”", "→", ""]) expect(endMark(s)).toBe("");
		expect(endMark("in the kidney (left)")).toBe(".");
		expect(endMark("腎臓の石")).toBe("。");
	});
	it("gives the first word a capital, not names written small on purpose", () => {
		expect(capAt("  calcium stones")).toEqual([2, 9]);
		expect(capAt("(èutrophic)")).toEqual([1, 10]);
		for (const s of ["Calcium", "pH low", "mRNA", "5 stones", "كلية", "…"]) expect(capAt(s)).toBeNull();
		expect(startsAnew("Two causes:")).toBe(false);
		expect(startsAnew("A cause.")).toBe(true);
	});
	it("tells a page reference from a word that is a link", () => {
		expect(isReference("Book.pdf#page=4", "Book, p.4")).toBe(true);
		expect(isReference("Note#^abc", "Note")).toBe(true);
		expect(isReference("Calcium", "Calcium")).toBe(false);
		expect(isReference("Calcium", "↗")).toBe(true);
	});
	it("finds a note's paragraphs: long lines flow, short ones stay a list, too long ones are parted", () => {
		const long = "a line long enough to be read as a sentence of its own";
		const note = ["# T", "- Causes", `\t- ${long}`, `\t\t- ${long}`, `\t- ${long}`, "- Signs", "\t- pain", "\t- fever", "- Big", ...Array.from({ length: 12 }, () => `\t- ${long} ${long}`), "- Pictures", `\t- ${long}`, "\t- ![[a.png]]", `\t- ${long}`, `\t- ${long}`].join("\n");
		const blocks = parseBlocks(note);
		const at = (s: string) => blocks.findIndex((b) => b.body === s);
		const parts = flowParts(blocks);
		expect(parts[0]).toEqual({ from: at("Causes"), to: at("Causes") + 4, lead: true });
		expect(parts.some((p) => p.from <= at("pain") && at("pain") < p.to)).toBe(false);
		const big = parts.filter((p) => p.from > at("Big") && p.to <= at("Pictures"));
		expect(big.length).toBe(2);
		expect(big.every((p) => !p.lead)).toBe(true);
		expect(parts[parts.length - 1]).toEqual({ from: at("![[a.png]]") + 1, to: blocks.length, lead: false });
		expect(flowParts(blocks, (i) => i === at("Causes") + 1).some((p) => p.from === at("Causes"))).toBe(false);
	});
});

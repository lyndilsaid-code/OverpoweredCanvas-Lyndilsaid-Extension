import { describe, expect, it } from "vitest";
import { branchMarkdown, textEdits } from "./as-text";

const kids: Record<string, string[]> = { P: ["M", "S"], M: ["G"] };
const text: Record<string, string> = { P: "Patogenesi", M: "Meccanismo\nsecond line", G: "Gene [[X]]", S: "Sintomi" };
const kidsOf = (id: string) => kids[id] ?? [];
const textOf = (id: string) => text[id] ?? "";

describe("branch as text", () => {
	it("makes the first card a heading and the others items, one level per generation", () => {
		const b = branchMarkdown("P", kidsOf, textOf);
		expect(b.text).toBe("# Patogenesi\n\n- Meccanismo\n  second line\n  - Gene [[X]]\n- Sintomi\n");
		expect(b.ids).toEqual(["P", "M", "G", "S"]);
	});

	it("gives a changed line back to its card, keeping links", () => {
		const b = branchMarkdown("P", kidsOf, textOf);
		const after = b.text.replace("Sintomi", "Sintomi e segni").replace("second line", "seconda riga");
		const e = textEdits(b.ids, b.text, after)!;
		expect([...e.entries()]).toEqual([["M", "Meccanismo\nseconda riga"], ["S", "Sintomi e segni"]]);
	});

	it("refuses edits that change the branches", () => {
		const b = branchMarkdown("P", kidsOf, textOf);
		expect(textEdits(b.ids, b.text, b.text + "- New\n")).toBeNull();
		expect(textEdits(b.ids, b.text, b.text.replace("  - Gene", "- Gene"))).toBeNull();
	});

	it("starts with an item when the first card has several lines", () => {
		const b = branchMarkdown("M", kidsOf, textOf);
		expect(b.text).toBe("- Meccanismo\n  second line\n  - Gene [[X]]\n");
	});
});

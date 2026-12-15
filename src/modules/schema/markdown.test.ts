import { describe, expect, it } from "vitest";
import { outlineToMarkdown } from "./markdown";
import type { SchemaItem } from "./model";

const i = (text: string, children: SchemaItem[] = [], heading?: number): SchemaItem => ({ text, children, ...(heading ? { heading } : {}) });

describe("schema mode: outline to Markdown", () => {
	it("writes headings and nested bullets, card text untouched", () => {
		const md = outlineToMarkdown([i("A", [i("B", [i("[[Note#^x|C]]\nmore")]), i("D", [], 2)], 1)]);
		expect(md).toBe("# A\n\n- B\n\t- [[Note#^x|C]]\n\t  more\n\n## D\n");
	});
	it("writes headings past H6 as collapsible callouts, bold items or H6", () => {
		const items = [i("A", [i("B", [i("C", [i("x")], 7)], 6)], 5)];
		expect(outlineToMarkdown(items)).toBe("##### A\n\n###### B\n\n> [!h7]+ C\n> - x\n");
		expect(outlineToMarkdown(items, undefined, "bold")).toBe("##### A\n\n###### B\n\n- **C**\n\t- x\n");
		expect(outlineToMarkdown(items, undefined, "h6")).toBe("##### A\n\n###### B\n\n###### C\n\n- x\n");
	});
});

import { describe, expect, it } from "vitest";
import { outlineToMarkdown } from "./markdown";
import type { SchemaItem } from "./model";

const i = (text: string, children: SchemaItem[] = [], heading?: number): SchemaItem => ({ text, children, ...(heading ? { heading } : {}) });

describe("schema mode: outline to Markdown", () => {
	it("writes headings and nested bullets, card text untouched", () => {
		const md = outlineToMarkdown([i("A", [i("B", [i("[[Note#^x|C]]\nmore")]), i("D", [], 2)], 1)]);
		expect(md).toBe("# A\n\n- B\n\t- [[Note#^x|C]]\n\t  more\n\n## D\n");
	});
});

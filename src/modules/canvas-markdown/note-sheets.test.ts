import { describe, expect, it } from "vitest";
import { hardBreaks } from "./note-sheets";
import { zoomedScale } from "../text-pages/sheet-zoom";

describe("A4 sheets of a note", () => {
	it("keeps every outline line on its own line", () => {
		expect(hardBreaks("# A\nOne\nTwo\n\n- x\n- y")).toBe("# A\nOne  \nTwo\n\n- x  \n- y");
		expect(hardBreaks("```\na\nb\n```\nc")).toBe("```\na\nb\n```\nc");
	});
	it("fits the whole sheet or its width, then zooms", () => {
		expect(zoomedScale(794, 2000, "page", 1)).toBe(1);
		expect(zoomedScale(397, 2000, "page", 1)).toBe(0.5);
		expect(zoomedScale(1588, 500, "width", 1)).toBe(2);
		expect(zoomedScale(794, 1123, "page", 2)).toBe(2);
		expect(zoomedScale(794, 1123, "page", 99)).toBe(4);
	});
});

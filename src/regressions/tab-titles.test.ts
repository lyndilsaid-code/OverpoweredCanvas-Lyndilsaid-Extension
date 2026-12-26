/** R10 · a restored tab whose title stayed empty or cut until it was tapped (reported again on 26 Dec). */
import { describe, expect, it, vi } from "vitest";
vi.mock("obsidian", () => ({ setIcon: () => {} }));
import { fixTab } from "../core/tab-titles";

function tab(type: string, file: string, shown: string, icon = true, deferred = false) {
	const el = (text: string) => ({ textContent: text, isConnected: true });
	return {
		isDeferred: deferred,
		view: { getViewType: () => type, getDisplayText: () => (deferred ? shown : file.split("/").pop()!.replace(/\.[^.]+$/, "")), getIcon: () => "x" },
		getViewState: () => ({ type, state: { file } }),
		updateHeader() {},
		tabHeaderInnerTitleEl: el(shown),
		tabHeaderInnerIconEl: { querySelector: () => (icon ? {} : null), empty() {}, appendChild() {} },
		tabHeaderEl: { setAttribute() {} },
	} as any;
}

describe("R10 · tab titles are right without a tap", () => {
	it("an empty or cut title of a PDF gets its file's name, also in a tab not opened yet", () => {
		for (const [shown, icon, deferred] of [["", true, false], ["J", false, true], ["Opening…", true, true]] as const) {
			const t = tab("opc-reader", "Books/Jawetz microbiology.pdf", shown, icon, deferred);
			expect(fixTab(t)).not.toBe("");
			expect(t.tabHeaderInnerTitleEl.textContent).toBe("Jawetz microbiology");
		}
	});
	it("a right title is left alone, and so are the tabs of others", () => {
		expect(fixTab(tab("pdf", "a/Book.pdf", "Book"))).toBe("");
		expect(fixTab(tab("markdown", "a/Note.md", "other"))).toBe("");
	});
});

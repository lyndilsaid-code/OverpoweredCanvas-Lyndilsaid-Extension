import { describe, expect, it } from "vitest";
import { freePath, isInside, previewOf, safeName, sortEntries } from "./items";
import { HOME_DEFAULTS, sanitizeHome } from "./settings";

const e = (name: string, folder = false, mtime = 0) => ({ name, path: name, folder, mtime });

describe("home items", () => {
	it("puts folders first, then sorts by name with numbers in order", () => {
		expect(sortEntries([e("b"), e("Z", true), e("a 10"), e("a 2"), e("c", true)], "name").map((x) => x.name)).toEqual(["c", "Z", "a 2", "a 10", "b"]);
	});
	it("sorts newest first when asked", () => {
		expect(sortEntries([e("a", false, 1), e("b", false, 3), e("f", true, 0)], "modified").map((x) => x.name)).toEqual(["f", "b", "a"]);
	});
	it("finds a free name in the folder", () => {
		const taken = new Set(["Notes/Untitled.md", "Notes/Untitled 2.md"]);
		expect(freePath((p) => taken.has(p), "Notes", "Untitled", "md")).toBe("Notes/Untitled 3.md");
		expect(freePath(() => false, "/", "Board", "canvas")).toBe("Board.canvas");
		expect(freePath(() => false, "", "New folder", "")).toBe("New folder");
	});
	it("cleans names", () => {
		expect(safeName(" a/b:c? ")).toBe("a-b-c-");
		expect(safeName("..hidden")).toBe("hidden");
	});
	it("previews a note as plain text", () => {
		expect(previewOf("---\ntags: x\n---\n# Title\nSee [[Other|this]] and **bold** ![[pic.png]]")).toBe("Title See this and bold");
		expect(previewOf("x".repeat(300), 10)).toBe("xxxxxxxxx…");
	});
	it("knows what is inside a folder", () => {
		expect(isInside("A/B/c.md", "A")).toBe(true);
		expect(isInside("AB/c.md", "A")).toBe(false);
		expect(isInside("c.md", "")).toBe(true);
	});
	it("repairs settings", () => {
		expect(sanitizeHome({ tileSize: 9999, sort: "size", newTabs: "no" }, HOME_DEFAULTS)).toMatchObject({ tileSize: 420, sort: "name", newTabs: true });
		expect(sanitizeHome(undefined, HOME_DEFAULTS)).toEqual(HOME_DEFAULTS);
	});
});

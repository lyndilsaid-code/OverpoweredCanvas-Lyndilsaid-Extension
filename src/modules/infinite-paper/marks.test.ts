import { describe, expect, it } from "vitest";
import { cleanFolder, folderTree, renameFolder } from "./marks";

const m = (id: string, folder?: string) => ({ id, name: id, cx: 0, cy: 0, z: 1, ...(folder ? { folder } : {}) });

describe("paper bookmarks", () => {
	it("cleans folder paths", () => {
		expect(cleanFolder(" a / b/ ")).toBe("a/b");
		expect(cleanFolder("/")).toBe("");
	});
	it("lists folders with their parents", () => {
		expect(folderTree([m("1", "b/c"), m("2", "a"), m("3")])).toEqual(["a", "b", "b/c"]);
	});
	it("renames a folder and its subfolders only", () => {
		const out = renameFolder([m("1", "b/c"), m("2", "b"), m("3", "bb"), m("4")], "b", "x/y");
		expect(out.map((x) => x.folder)).toEqual(["x/y/c", "x/y", "bb", undefined]);
		expect(renameFolder([m("1", "b")], "b", "")[0]).not.toHaveProperty("folder");
	});
});

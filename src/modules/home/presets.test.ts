import { describe, expect, it } from "vitest";
import { FILE_KINDS, kindOf, pushRecent } from "./items";
import { addNode, allFolders, allPresets, expandEntries, itemsOf, moveNode, presetsAfterRename, removeNode, sanitizePresets, shift, trail, type PresetNode } from "./presets";
import { HOME_DEFAULTS, sanitizeHome } from "./settings";

const tree: PresetNode[] = [
	{ kind: "folder", id: "f1", name: "Uni", items: [{ kind: "preset", id: "p1", name: "Exam", entries: ["Uni/a.md", "Uni/Lab"] }, { kind: "folder", id: "f2", name: "Sub", items: [] }] },
	{ kind: "preset", id: "p2", name: "Daily", entries: ["d.md"] },
];

describe("home presets", () => {
	it("keeps a good tree and repairs a bad one", () => {
		expect(sanitizePresets(tree)).toEqual(tree);
		const r = sanitizePresets([{ kind: "preset", id: "x", name: "", entries: ["a", 3] }, { kind: "?" }, null, { kind: "folder", id: "x", name: "F" }]);
		expect(r).toHaveLength(2);
		expect(r[0]).toEqual({ kind: "preset", id: "x", name: "?", entries: ["a"] });
		expect(r[1]!.id).not.toBe("x");
		expect(sanitizeHome({ presets: tree, recent: ["a", 1] }, HOME_DEFAULTS)).toMatchObject({ presets: tree, recent: ["a"], systemFolders: [] });
	});
	it("lists folders, presets and the way down", () => {
		expect(itemsOf(tree, "f1").map((n) => n.id)).toEqual(["p1", "f2"]);
		expect(trail(tree, "f2").map((f) => f.name)).toEqual(["Uni", "Sub"]);
		expect(allPresets(tree).map((p) => p.label)).toEqual(["Uni / Exam", "Daily"]);
		expect(allFolders(tree, "Presets").map((f) => f.label)).toEqual(["Presets", "Uni", "Uni / Sub"]);
	});
	it("adds, removes and moves without touching the original", () => {
		const added = addNode(tree, { kind: "preset", id: "p3", name: "New", entries: [] }, "f2");
		expect(itemsOf(added, "f2").map((n) => n.id)).toEqual(["p3"]);
		expect(itemsOf(tree, "f2")).toHaveLength(0);
		expect(removeNode(tree, "f1").map((n) => n.id)).toEqual(["p2"]);
		expect(itemsOf(moveNode(tree, "p2", "f1")!, "f1").map((n) => n.id)).toEqual(["p1", "f2", "p2"]);
		expect(moveNode(tree, "f1", "f2")).toBeNull();
		expect(moveNode(tree, "p1", "")!.map((n) => n.id)).toEqual(["f1", "p2", "p1"]);
	});
	it("moves entries in a list", () => {
		expect(shift(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
		expect(shift(["a", "b", "c"], 2, 5)).toEqual(["a", "b", "c"]);
	});
	it("follows renames", () => {
		const r = presetsAfterRename(tree, "Uni", "School")!;
		expect((itemsOf(r, "f1")[0] as { entries: string[] }).entries).toEqual(["School/a.md", "School/Lab"]);
		expect(presetsAfterRename(tree, "Nope", "X")).toBeNull();
	});
	it("opens a folder entry as its files, each file once", () => {
		const files = expandEntries(["a.md", "Lab", "b.md", "a.md"], (p) => (p === "Lab" ? ["Lab/1.md", "Lab/2.md"] : null));
		expect(files).toEqual(["a.md", "Lab/1.md", "Lab/2.md", "b.md"]);
	});
	it("knows file kinds and keeps a recent list", () => {
		expect(kindOf("PDF")).toBe("pdf");
		expect(kindOf("xyz")).toBe("other");
		expect(FILE_KINDS.at(-1)!.key).toBe("other");
		expect(pushRecent(["a", "b", "c"], "b", 2)).toEqual(["b", "a"]);
	});
});

import { describe, expect, it } from "vitest";
import { dropFolder, forgetView, nameView, placeFolder, placeView, sanitizeTree, treeRows, NO_TREE, type PanelTree } from "./panel-tree";

const views = ["a", "b", "c", "d"].map((id) => ({ id }));
const order = ["a", "b", "c", "d"];
const show = (t: PanelTree) => treeRows(t, views).map((r) => "-".repeat(r.depth) + ("folder" in r ? `${r.folder.id}${r.count}` : r.view.id)).join(" ");
const base: PanelTree = { ...NO_TREE, folders: [{ id: "F", name: "F", parent: "" }, { id: "G", name: "G", parent: "F" }] };

describe("folders of saved views", () => {
	it("keeps the usual order until one is chosen", () => {
		expect(show(NO_TREE)).toBe("a b c d");
		expect(show(placeView(base, order, "c", "G"))).toBe("F1 -G1 --c a b d");
		expect(placeView(placeView(base, order, "c", "G"), order, "c", "")).toEqual(base);
	});
	it("puts a view before another, or last, moving nothing else", () => {
		expect(show(placeView(NO_TREE, order, "d", "", "b"))).toBe("a d b c");
		expect(show(placeView(NO_TREE, order, "a", "", "last"))).toBe("b c d a");
		const two = placeView(placeView(base, order, "a", "F"), order, "b", "F");
		expect(show(two)).toBe("F2 -G0 -a -b c d");
		expect(show(placeView(two, order, "b", "F", "a"))).toBe("F2 -G0 -b -a c d");
	});
	it("moves folders, never into themselves, and keeps what was in one that is deleted", () => {
		expect(placeFolder(base, "F", "G")).toBe(base);
		expect(show(placeFolder(base, "G", "", "F"))).toBe("G0 F0 a b c d");
		const t = placeView(base, order, "a", "G");
		expect(show(dropFolder(t, "G"))).toBe("F1 -a b c d");
		expect(show(dropFolder(t, "F"))).toBe("G1 -a b c d");
	});
	it("hides what is in a folded one, and forgets a deleted view", () => {
		const t = nameView(placeView({ ...base, folders: base.folders.map((f) => ({ ...f, shut: f.id === "F" })) }, order, "a", "G"), "a", "Mine");
		expect(show(t)).toBe("F1 b c d");
		expect(t.names).toEqual({ a: "Mine" });
		expect(forgetView(t, "a")).toMatchObject({ places: [], names: {} });
	});
	it("mends broken saved ones: loops, folders that are gone, repeated ids", () => {
		const t = sanitizeTree({ folders: [{ id: "x", name: "X", parent: "y" }, { id: "y", name: "Y", parent: "x" }, { id: "z", name: "Z", parent: "gone" }, { id: "x", name: "again" }, null], places: [{ id: "a", folder: "gone" }, { id: "a", folder: "x" }, {}], names: { a: 3, b: "B" } });
		expect(treeRows(t, views).filter((r) => "folder" in r)).toHaveLength(3);
		expect(t.places).toEqual([{ id: "a", folder: "" }]);
		expect(t.names).toEqual({ b: "B" });
		expect(sanitizeTree("x")).toEqual(NO_TREE);
	});
});

import { describe, expect, it } from "vitest";
import { readNode } from "../../data/validate";
import { readCanvas } from "../note-graph/logic";
import { arrive, renamed, signName, signNode, withSign } from "./place-links";

const place = { cx: 10, cy: 20, z: 3, f: "1,0", page: "p" };
const spot = { x: 100, y: 50, width: 200, height: 44, extra: { page: "p" } };

describe("links to a place", () => {
	it("arrive at the zoom kept with them, or at the one of now", () => {
		expect(arrive(place, false, 9).z).toBe(3);
		expect(arrive(place, true, 9)).toEqual({ ...place, z: 9 });
		expect(arrive(place, true, Number.NaN).z).toBe(3);
	});
	it("write their sign into a closed note, and leave a broken one alone", () => {
		const node = signNode("s", spot, "[[Altra]]", { link: true, place, keepZoom: true, twin: "t" });
		const file = JSON.parse(withSign('{"nodes":[{"id":"a"}],"edges":[],"x-opc":{"v":1}}', node)!) as { nodes: { id: string; "x-opc": unknown }[]; "x-opc": unknown };
		expect(file.nodes.map((n) => n.id)).toEqual(["a", "s"]);
		expect(file["x-opc"]).toEqual({ v: 1 });
		const kept = readNode(file.nodes[1]!["x-opc"])!;
		expect(kept.inkNote).toEqual({ link: true, place, keepZoom: true, twin: "t" });
		expect(kept.page).toBe("p");
		expect(withSign("{ broken", node)).toBeNull();
		expect(withSign("[]", node)).toBeNull();
		expect(JSON.parse(withSign("", node)!)).toMatchObject({ edges: [] });
	});
	it("several signs at one place stand under each other", () => {
		expect(signNode("s", spot, "", { link: true }, 2).y).toBe(138);
	});
	it("count in the graph when they lead to another note, not inside the same one", () => {
		const of = (text: string) => readCanvas(JSON.stringify({ nodes: [signNode("s", spot, text, { link: true, place })], edges: [] })).links;
		expect(of("[[Altra|cuore]]")).toEqual(["Altra"]);
		expect(of("cuore")).toEqual([]);
	});
	it("have a name", () => {
		expect(signName("[[Cartella/Altra.canvas]]")).toBe("Altra");
		expect(signName("[[Altra|cuore]]")).toBe("cuore");
		expect(signName("qui")).toBe("qui");
		expect(renamed("[[Altra]]", "cu|ore")).toBe("[[Altra|cu ore]]");
		expect(renamed("[[Altra|x]]", "")).toBe("[[Altra]]");
		expect(renamed("qui", "là")).toBe("là");
	});
});

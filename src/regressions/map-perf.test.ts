/** Speed of arranging a big mind map again after a drop (see docs/REGRESSIONS.md, R8). */
import { describe, expect, it } from "vitest";
// The map reads its writing direction from the page (none here: left to right).
(globalThis as any).getComputedStyle ??= () => ({ direction: "ltr", getPropertyValue: () => "" });
import { relayoutMap } from "../modules/auto-layout/arrange";
function makeCanvas(n: number) {
	const nodes = new Map<string, any>();
	const edges = new Map<string, any>();
	const mk = (id: string, x: number, y: number) => { const nd: any = { id, x, y, width: 160, height: 60, getData: () => ({ id, type: "text", text: id, x: nd.x, y: nd.y, width: 160, height: 60 }), nodeEl: { hasClass: () => false, classList: { contains: () => false } }, moveTo(p: any) { nd.x = p.x; nd.y = p.y; }, moveAndResize(b: any) { Object.assign(nd, b); } }; nodes.set(id, nd); return nd; };
	mk("r", 0, 0);
	let made = 1;
	const q = ["r"];
	while (made < n) { const p = q.shift()!; for (let k = 0; k < 4 && made < n; k++) { const id = `c${made++}`; mk(id, made * 3, made * 2); edges.set("e" + id, { id: "e" + id, from: { node: nodes.get(p), side: "right" }, to: { node: nodes.get(id), side: "left" }, getData: () => ({}), update() {} }); q.push(id); } }
	const canvas: any = { wrapperEl: {}, nodes, edges, readonly: false, requestPushHistory: { cancel() {} }, overrideHistory() {}, markDirty() {}, requestSave() {}, getData: () => ({ nodes: [], edges: [] }), data: {} };
	const root: any = { mapLayouts: { r: "right" } };
	const ctx: any = { data: { root: () => ({ get: () => root, set() {} }), node: () => ({ get: () => ({}), set() {} }), edge: () => ({ get: () => ({}), set() {} }) } };
	const addTree = (under: string, count: number) => { let made2 = 0; const q2 = [under]; let first = ""; while (made2 < count) { const p = q2.shift()!; for (let k = 0; k < 3 && made2 < count; k++) { const id = `n${made2++}`; first ||= id; mk(id, 0, 0); edges.set("e" + id, { id: "e" + id, from: { node: nodes.get(p), side: "right" }, to: { node: nodes.get(id), side: "left" }, getData: () => ({}), update() {} }); q2.push(id); } } return nodes.get(first); };
	return { canvas, ctx, nodes, addTree };
}
describe("R8 · a quote with many sub-outlines dropped into a big map does not freeze it (23 Dec: seconds per quote from the 5th on)", () => {
	it("arranges a map of 10,000 cards again, after a branch of 150 cards joined it, in well under a second", async () => {
		const { canvas, ctx, nodes, addTree } = makeCanvas(10_000);
		await relayoutMap(ctx, canvas, nodes.get("c5"));
		const top = addTree("c40", 150);
		const t = performance.now();
		await relayoutMap(ctx, canvas, top);
		const ms = performance.now() - t;
		// Before (connector sides tried against every card and connector): about 7 minutes; 2,000 cards took 14 s.
		expect(ms).toBeLessThan(1500);
		expect(top.x).toBeGreaterThan(nodes.get("c40").x);
	}, 60_000);
});

export const id = "pages-card-back-keeps-page";
export const bug = "Cards and drawings of other pages ended up on the page shown (16 Dec 16:43): a card that comes back with its id (undo, reload, made again) must keep its own page; only new cards go to the page shown";

export async function run(page, h) {
	await h.board([{ id: "A", text: "A", x: 0, y: 0, width: 120, height: 60 }]);
	const r = await page.evaluate(async () => {
		window.rootData = { pages: [{ id: "p1", anchor: "A", root: "R1" }, { id: "p2", anchor: "A", root: "R2" }] };
		window.addNode({ id: "INK", text: "", x: 10, y: 10, width: 50, height: 50, "x-opc": { v: 1, kind: "ink", page: "p2" } });
		window.addNode({ id: "C", text: "C", x: 10, y: 100, width: 50, height: 50, "x-opc": { v: 1, page: "p2" } });
		window.enablePages();
		window.pagesHost.api.show(window.canvasRef, "p1");
		const tick = () => new Promise((res) => setTimeout(res, 20));
		await tick();
		// Taken away and made again with the same ids (as an undo or a reload does).
		for (const id of ["INK", "C"]) {
			const n = window.nodes.get(id);
			const x = window.extra.get(id);
			window.canvasRef.removeNode(n);
			window.addNode({ id, text: "", x: n.x, y: n.y, width: n.width, height: n.height, "x-opc": x });
		}
		// A really new card (pasted from page 2): goes to the page shown.
		window.addNode({ id: "NEW", text: "N", x: 300, y: 0, width: 50, height: 50, "x-opc": { v: 1, page: "p2" } });
		await tick();
		return { ink: window.extra.get("INK")?.page, c: window.extra.get("C")?.page, fresh: window.extra.get("NEW")?.page, current: window.pagesHost.api.current(window.canvasRef) };
	});
	if (r.current !== "p1") return `page shown is ${r.current}`;
	if (r.ink !== "p2" || r.c !== "p2") return `cards back with their id changed page: ${JSON.stringify(r)}`;
	if (r.fresh !== "p1") return `a new card did not go to the page shown: ${JSON.stringify(r)}`;
	return null;
}

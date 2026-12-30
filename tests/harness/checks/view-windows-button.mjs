export const id = "view-windows-button";
export const bug = "Saved PDF windows from every view (30 Dec 16:00): a button in each view's bar and on the infinite paper shows their list; none without the reader; no other button lost or moved";

const spec = [{ id: "R", type: "text", text: "Root", x: 0, y: 0, width: 260, height: 80 }, ...["a", "b", "c", "a1", "a2"].map((id, i) => ({ id, type: "text", text: `Card ${id}`, x: 300, y: i * 100, width: 260, height: 80 }))];
const edges = [["R", "a"], ["R", "b"], ["R", "c"], ["a", "a1"], ["a", "a2"]].map(([fromNode, toNode]) => ({ id: `e${toNode}`, fromNode, toNode, fromSide: "right", toSide: "left" }));

export async function run(page, h) {
	const set = (on) => page.evaluate((on) => Object.assign(window.readerWindowsHost, { available: on, isOpen: () => false, toggle: () => (window.windowsTapped = (window.windowsTapped ?? 0) + 1) }), on);
	const board = async () => {
		await h.board([]);
		await page.evaluate(([s, e]) => { window.rootData = {}; window.withBars(window.barSettings ?? {}); window.canvasRef.importData({ nodes: s, edges: e }); }, [spec, edges]);
	};
	const views = [
		["map", ".opc-imap-bar", () => window.openMap({ splitFrom: 0 })],
		["table", ".opc-imap-bar", () => window.openMap({}, true)],
		["cards", ".opc-imap-bar", () => { window.openMap({}, false, { cards: true, show: (view, at) => (window.shownNext = `${view} ${at}`) }); window.imap.startAt("a"); }],
		["sheets", ".opc-smd-bar:not(.opc-smd-colorbar)", () => window.openMd("# One\n\nText")],
		["grid", ".opc-toc-controls", () => window.openGrid("classic", window.gridSpec, window.gridEdges, null)],
		["zoom-grid", ".opc-toc-controls", () => window.openGrid("zoom", window.gridSpec, window.gridEdges, null)],
		["space", ".opc-3d-tools", () => window.openSpace(window.gridSpec, window.gridEdges)],
		["grid-pages", ".opc-gp-bar", () => window.openGridPages(window.gridSpec, window.gridEdges)],
		["flashcards", ".opc-fc-tools", () => window.openFlash(window.gridSpec, window.gridEdges)],
	];
	await page.evaluate(([s, e]) => Object.assign(window, { gridSpec: s, gridEdges: e }), [spec, edges]);
	const buttons = (sel) => page.evaluate((sel) => [...[...document.querySelectorAll(sel)].at(-1).querySelectorAll("button:not(.opc-bar-own)")].filter((b) => b.getClientRects().length).map((b) => (b.matches(".opc-bar-windows") ? "WINDOWS" : b.getAttribute("aria-label") ?? b.textContent)), sel);
	for (const [name, sel, open] of views) {
		const got = {};
		for (const on of [false, true]) {
			await page.evaluate(() => localStorage.clear());
			await set(on);
			await board();
			await page.evaluate(open);
			await h.wait(350);
			got[on] = await buttons(sel);
		}
		if (got.false.includes("WINDOWS")) return `${name}: the button is there without the reader`;
		if (got.true.filter((b) => b === "WINDOWS").length !== 1) return `${name}: no button for the saved windows`;
		if (got.true.filter((b) => b !== "WINDOWS").join() !== got.false.join()) return `${name}: other buttons changed: ${JSON.stringify(got)}`;
		const was = await page.evaluate(() => window.windowsTapped ?? 0);
		await page.locator(`${sel} .opc-bar-windows`).last().click();
		await h.wait(50);
		if ((await page.evaluate(() => window.windowsTapped)) !== was + 1) return `${name}: the button does nothing`;
		if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/wb-${name}.png` });
	}
	// The infinite paper.
	await h.board([]);
	await h.wait(300);
	const paper = page.locator('.opc-paper [aria-label="Saved windows on PDF pages: show or hide the list"], .opc-paper [aria-label="reader.window.outside"]');
	const n = await paper.count();
	if (n !== 1) return `the infinite paper has ${n} buttons for the saved windows`;
	const was = await page.evaluate(() => window.windowsTapped);
	await paper.click();
	if ((await page.evaluate(() => window.windowsTapped)) !== was + 1) return "the paper's button does nothing";
	return "";
}

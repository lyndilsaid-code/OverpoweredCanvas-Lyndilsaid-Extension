export const id = "view-windows-button";
export const bug = "Saved PDF windows from every view (30 Dec 16:00): a button in each view's bar and on the infinite paper shows their list; none without the reader; no other button lost or moved; on the board's bars it is right under the drawer's (30 Dec 17:26: off the screen), and the fold buttons cover nothing";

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
		// The arrows between views (31 Dec): right beside it, lit while they are on, gone with their module.
		const arrows = await page.evaluate((sel) => {
			const host = window.linkArrowsHost;
			const was = { ...host };
			let lit = false;
			const tell = () => [...host.watch].forEach((f) => f());
			Object.assign(host, { available: true, isOn: () => lit, toggle: () => { lit = !lit; tell(); } });
			tell();
			const b = [...document.querySelectorAll(`${sel} .opc-bar-arrows`)].at(-1);
			const beside = !!b?.previousElementSibling?.matches(".opc-bar-windows");
			b?.click();
			const on = !!b?.matches(".is-active");
			Object.assign(host, { available: was.available, isOn: was.isOn, toggle: was.toggle });
			tell();
			return [beside, on, !b?.isConnected].join();
		}, sel);
		if (arrows !== "true,true,true") return `${name}: the arrows' button (beside, lit, gone): ${arrows}`;
		if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/wb-${name}.png` });
	}
	// The infinite paper.
	await h.board([]);
	await h.wait(300);
	const paper = page.locator('.opc-paper [aria-label="Panels: saved views of PDFs, maps and notes (show or hide the list)"], .opc-paper [aria-label="reader.window.outside"]');
	const n = await paper.count();
	if (n !== 1) return `the infinite paper has ${n} buttons for the saved windows`;
	const was = await page.evaluate(() => window.windowsTapped);
	await paper.click();
	if ((await page.evaluate(() => window.windowsTapped)) !== was + 1) return "the paper's button does nothing";
	// On a board with its own two bars, scaled as in the settings: under the drawer's button (also with an order
	// chosen before it existed), in sight, once; and the fold buttons cover no other button.
	for (const order of [undefined, ["lucide-zoom", "opc-drawer-control", "opc-other-control"]]) {
		await page.evaluate(async (order) => {
			localStorage.clear();
			const cv = window.setup([]);
			window.rootData = {};
			Object.assign(cv, { selectOnly() {}, zoomToBbox() {}, updateSelection(f) { f(); } });
			document.body.classList.add("opc-mod-infinite-paper", "opc-mod-toolbar-size");
			cv.wrapperEl.classList.add("canvas-wrapper", "opc-paper-open");
			window.enableBars(order ? { order: { side: order } } : {});
			Object.assign(document.querySelector(".canvas-controls").style, { position: "absolute", right: "8px", top: "8px", display: "flex", flexDirection: "column", gap: "8px" });
			Object.assign(document.querySelector(".canvas-card-menu").style, { position: "absolute", left: "50%", bottom: "8px", display: "flex" });
			const side = document.querySelector(".canvas-controls");
			for (const k of ["drawer", "other"]) side.createDiv({ cls: `canvas-control-group opc-${k}-control` }).createDiv({ cls: "canvas-control-item", attr: { "aria-label": k } });
			window.mountWindowsButton(cv.wrapperEl, "WINDOWS", () => (window.windowsTapped = (window.windowsTapped ?? 0) + 1));
			window.open({ cam: { cx: 0, cy: 0, z: 1 } });
		}, order);
		await h.wait(400);
		const got = await page.evaluate(() => {
			const side = document.querySelector(".canvas-controls");
			const place = (g) => [Number(getComputedStyle(g).order) || 0, [...side.children].indexOf(g)];
			const groups = [...side.children].sort((a, b) => place(a)[0] - place(b)[0] || place(a)[1] - place(b)[1]).map((g) => g.className);
			const bottom = document.querySelector(".canvas-card-menu");
			const folds = [...document.querySelectorAll(".canvas-controls > .opc-bar-own, .canvas-card-menu > .opc-bar-own")].map((b) => [getComputedStyle(b).position, Number(getComputedStyle(b).order)]);
			return { groups, folds, all: document.querySelectorAll('[aria-label="WINDOWS"], [aria-label^="Panels: saved views"], [aria-label="reader.window.outside"]').length, bottom: bottom.children.length };
		});
		const at = got.groups.findIndex((c) => c.includes("opc-drawer-control"));
		if (at < 0 || !got.groups[at + 1]?.includes("opc-reader-windows-control")) return `the windows' button is not under the drawer's: ${JSON.stringify(got.groups)}`;
		if (got.all !== 1) return `the board with the paper open has ${got.all} buttons for the saved windows`;
		if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/wb-board-${order ? "ordered" : "plain"}.png` });
		if (got.folds.length !== 2 || got.folds.some(([p, o]) => p === "sticky" || o >= 0)) return `the fold buttons can stand over other buttons: ${JSON.stringify(got.folds)}`;
		const n0 = await page.evaluate(() => window.windowsTapped);
		await page.locator('[aria-label="WINDOWS"]').click({ timeout: 3000 });
		if ((await page.evaluate(() => window.windowsTapped)) !== n0 + 1) return "the side bar's button does nothing";
	}
	return "";
}

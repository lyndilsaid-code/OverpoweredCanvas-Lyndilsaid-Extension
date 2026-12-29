export const id = "view-tools";
export const bug = "Too many tools on the views' bars and no way to know what they do (29 Dec): tools of one kind sit under one button, whose panel names them and runs them, with their menus beside that button; holding a tool shows what it does and does not run it";

const spec = [{ id: "R", type: "text", text: "Root", x: 0, y: 0, width: 260, height: 80 }, ...["a", "b", "c", "a1", "a2"].map((id, i) => ({ id, type: "text", text: `Card ${id}`, x: 300, y: i * 100, width: 260, height: 80 }))];
const edges = [["R", "a"], ["R", "b"], ["R", "c"], ["a", "a1"], ["a", "a2"]].map(([fromNode, toNode]) => ({ id: `e${toNode}`, fromNode, toNode, fromSide: "right", toSide: "left" }));

export async function run(page, h) {
	await h.board([]);
	await page.evaluate(([s, e]) => { Object.assign(window, { gridSpec: s, gridEdges: e, rootData: {} }); window.withBars({}); window.enableBars({}); window.withBars({}); window.canvasRef.importData({ nodes: s, edges: e }); }, [spec, edges]);
	const views = [
		["table", ".opc-imap-bar", 1, () => window.openMap({}, true)],
		["cards", ".opc-imap-bar", 2, () => { window.openMap({}, false, { cards: true, show() {} }); window.imap.startAt("a"); }],
		["sheets", ".opc-smd-bar:not(.opc-smd-colorbar)", 3, () => window.openMd("# One\n\nText")],
		["grid", ".opc-toc-controls", 2, () => window.openGrid("classic", window.gridSpec, window.gridEdges, null)],
		["space", ".opc-3d-tools", 2, () => window.openSpace(window.gridSpec, window.gridEdges)],
		["grid-pages", ".opc-gp-bar", 2, () => window.openGridPages(window.gridSpec, window.gridEdges)],
		["flashcards", ".opc-fc-tools", 1, () => window.openFlash(window.gridSpec, window.gridEdges)],
	];
	for (const [name, sel, n, open] of views) {
		await h.board([]);
		await page.evaluate(([s, e]) => { window.rootData = {}; window.canvasRef.importData({ nodes: s, edges: e }); }, [spec, edges]);
		await page.evaluate(open);
		await h.wait(450);
		const bar = page.locator(sel).last();
		const heads = bar.locator(".opc-bar-family");
		const got = await heads.count();
		if (got !== n) return `${name}: ${got} families of tools, not ${n}`;
		const hidden = await bar.locator(".opc-bar-in-family").count();
		if (hidden < 2) return `${name}: no tool is under a family`;
		for (let i = 0; i < n; i++) {
			await heads.nth(i).click();
			const p = await page.evaluate(() => {
				const el = document.querySelector(".opc-family-panel");
				const r = el?.getBoundingClientRect();
				return el && { items: el.querySelectorAll(".opc-family-item").length, names: [...el.querySelectorAll(".opc-family-item span")].every((s) => s.textContent.trim()), inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight };
			});
			if (!p || p.items < 2 || !p.names || !p.inside) return `${name}: the panel of family ${i} is wrong: ${JSON.stringify(p)}`;
			if (process.env.SHOTS && i === 0) await page.screenshot({ path: `${process.env.SHOTS}/tools-${name}.png` });
			await page.mouse.click(5, 780);
			if (await page.locator(".opc-family-panel").count()) return `${name}: a tap outside leaves the panel open`;
		}
	}
	// A tool runs from its panel, and stays under its button when the bar is drawn again.
	await h.board([]);
	await page.evaluate(([s, e]) => { window.canvasRef.importData({ nodes: s, edges: e }); window.openMap({}, true); }, [spec, edges]);
	await h.wait(400);
	const names = () => page.evaluate(() => document.querySelector('.opc-imap-bar [data-table="names"]').classList.contains("is-active"));
	const before = await names();
	const head = page.locator(".opc-imap-bar .opc-bar-family");
	await head.click();
	await page.locator(".opc-family-item").first().click();
	await h.wait(200);
	if ((await names()) === before) return "a tool chosen in the panel did not run";
	if ((await head.count()) !== 1 || !(await page.locator('.opc-imap-bar [data-table="names"].opc-bar-in-family').count())) return "the bar drawn again lost its family";
	// Holding: the panel says what it does, the tool does not run.
	await head.click();
	const item = await page.locator(".opc-family-item").first().boundingBox();
	const was = await names();
	await page.mouse.move(item.x + 20, item.y + 10);
	await page.mouse.down();
	await h.wait(700);
	const help = await page.evaluate(() => ({ name: document.querySelector(".opc-help-name")?.textContent, text: document.querySelector(".opc-help-text")?.textContent }));
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/tools-hold.png` });
	await page.mouse.up();
	await h.wait(60);
	if (!help.name || !(help.text?.length > 20)) return `holding a tool shows ${JSON.stringify(help)}`;
	if ((await names()) !== was) return "holding a tool ran it";
	await page.mouse.click(5, 780);
	if (await page.locator(".opc-help, .opc-family-panel").count()) return "a tap outside leaves the explanation open";
	// A tap after a hold works again; most tools have an explanation.
	await h.wait(400);
	const undo = await page.locator('.opc-imap-bar button[data-icon="maximize"]').boundingBox();
	await page.mouse.click(undo.x + 8, undo.y + 8);
	if (await page.locator(".opc-help").count()) return "a tap shows the explanation";
	return "";
}

export const id = "imap-auto";
export const bug = "Infinite mind map: large branches made smaller by themselves (whole branches, single cards keep their size, saved in the cards), the mix of small layouts covers no card and gives branches different layouts, Map layout turns the spreading of many children off and on";

export async function run(page, h) {
	const cards = [{ id: "A", text: "Root", x: 0, y: 0, width: 200, height: 60 }];
	const edges = [];
	const add = (id, from) => {
		cards.push({ id, text: id, x: 300, y: cards.length * 90, width: 160, height: 60 });
		edges.push({ id: `e${id}`, fromNode: from, toNode: id, fromSide: "right", toSide: "left" });
	};
	for (const k of ["B", "C", "D", "E"]) add(k, "A");
	for (let i = 0; i < 9; i++) add(`B${i}`, "B");
	for (let i = 0; i < 14; i++) add(`X${i}`, "B0");
	for (const k of ["C", "D", "E"]) for (let i = 0; i < 2; i++) add(`${k}${i}`, k);
	await h.board(cards);
	await page.evaluate((edges) => window.canvasRef.importData({ nodes: [], edges }), edges);
	await page.evaluate(() => window.openMap({}));
	await h.wait(300);
	const state = () =>
		page.evaluate(async () => {
			window.imap.refreshAll();
			await new Promise((r) => setTimeout(r, 150));
			window.imap.cam = window.imap.fitCamera("A");
			window.imap.refreshAll();
			await new Promise((r) => setTimeout(r, 150));
			const s = window.imap.placed.get("A").sub;
			return { room: (s.maxX - s.minX) * (s.maxY - s.minY), shown: window.imap.debugState().shown, dirs: [...window.imap.items.values()].map((i) => i.style ?? i.dir), b: [...Array(9).keys()].map((i) => window.imap.items.get(`B${i}`).dir) };
		});
	const covers = (list) => {
		for (let i = 0; i < list.length; i++)
			for (let j = i + 1; j < list.length; j++) {
				const [a, b] = [list[i], list[j]];
				if (a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5) return `${a.id} covers ${b.id}`;
			}
		return "";
	};
	const before = await state();
	// Many children spread; the bar's button stops it, and starts it again.
	if (new Set(before.b).size < 2) return "nine children do not spread";
	const press = async () => {
		await page.locator('.opc-imap [aria-label="Map layout"]').first().click();
		await page.evaluate(() => window.lastMenu.click("Spread many children toward several sides"));
	};
	await press();
	const flat = await state();
	if (new Set(flat.b).size !== 1) return "the button does not stop the spreading";
	await press();
	if (new Set((await state()).b).size < 2) return "the button does not start the spreading again";

	await page.evaluate(() => window.imap.autoSize("medium"));
	await h.wait(700);
	const after = await state();
	const sizes = await page.evaluate(() => Object.fromEntries([...window.extra].map(([k, v]) => [k, v.mapScale])));
	if (!(sizes.B < 1)) return `the large branch keeps its size (${JSON.stringify(sizes)})`;
	for (const k of ["C", "D", "E", "B1", "X0", "C0"]) if (sizes[k] !== undefined) return `${k} got a size of its own (${sizes[k]})`;
	if (!(after.room < before.room * 0.7)) return `the map is not much smaller (${before.room} -> ${after.room})`;
	const c1 = covers(after.shown);
	if (c1) return `after the sizes: ${c1}`;

	await page.evaluate(() => (window.imapSettings.shape = "mix"));
	const mix = await state();
	const c2 = covers(mix.shown);
	if (c2) return `mix: ${c2}`;
	if (mix.shown.length !== cards.length) return `mix: ${mix.shown.length} of ${cards.length} cards`;
	if (new Set(mix.dirs).size < 3) return `mix: one layout only (${[...new Set(mix.dirs)]})`;
	return "";
}

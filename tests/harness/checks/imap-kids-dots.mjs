export const id = "imap-kids-dots";
export const bug = "Infinite mind map (17 Dec 21:40): the tree sign over a tapped card turns its children into a table at once (no menu), then the same place undoes it, a grid sign beside it; a child of a table has a sign back to its table";

export async function run(page, h) {
	const cards = [
		{ id: "A", text: "Mother", x: 0, y: 0, width: 240, height: 90 },
		...[0, 1, 2, 3].map((i) => ({ id: `K${i}`, text: `Child ${i}`, x: 400, y: i * 90, width: 200, height: 70 })),
	];
	const edges = [0, 1, 2, 3].map((i) => ({ id: `e${i}`, fromNode: "A", toNode: `K${i}`, fromSide: "right", toSide: "left" }));
	await h.board([]);
	await page.evaluate(({ cards, edges }) => {
		window.rootData = {};
		window.canvasRef.importData({ nodes: cards, edges });
		window.openMap({});
	}, { cards, edges });
	await h.wait(250);
	await page.evaluate(() => {
		window.imap.cam = window.imap.fitCamera("A");
		window.imap.refreshAll();
	});
	await h.wait(250);
	const tapAt = (x, y) =>
		page.evaluate(async ({ x, y }) => {
			const el = window.imap.el;
			const fire = (t) => el.dispatchEvent(new PointerEvent(t, { pointerId: 400 + Math.floor(Math.random() * 1000), pointerType: "touch", clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: t === "pointerup" ? 0 : 1 }));
			const id = 400 + Math.floor(Math.random() * 1000);
			const ev = (t) => el.dispatchEvent(new PointerEvent(t, { pointerId: id, pointerType: "touch", clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: t === "pointerup" ? 0 : 1 }));
			void fire;
			ev("pointerdown");
			await new Promise((r) => setTimeout(r, 40));
			ev("pointerup");
			el.dispatchEvent(new MouseEvent("click", { clientX: x, clientY: y, bubbles: true, cancelable: true }));
			await new Promise((r) => setTimeout(r, 700));
		}, { x, y });
	const tapCard = async (id) => {
		const p = await page.evaluate((id) => {
			const r = document.querySelector(`.opc-imap-card[data-id="${id}"]`)?.getBoundingClientRect();
			return r ? { x: r.left + r.width / 2, y: r.top + 8 } : null;
		}, id);
		if (!p) return false;
		await tapAt(p.x, p.y);
		return true;
	};
	const dots = () =>
		page.evaluate(() => {
			const box = window.imap.el.getBoundingClientRect();
			return Object.fromEntries([...document.querySelectorAll(".opc-imap-kids-dot")].map((g) => {
				const c = g.querySelector("circle");
				return [g.dataset.kind, { x: box.left + Number(c.getAttribute("cx")), y: box.top + Number(c.getAttribute("cy")) }];
			}));
		});
	const show = () => page.evaluate(() => window.rootData && window.canvasRef.nodes.get("A") && (window.canvasRef.nodes.get("A").getData()["x-opc"] ?? {}).mapKidsShow);
	if (!(await tapCard("A"))) return "card A not on screen";
	let d = await dots();
	if (!d.table || !d.grid) return `a tapped card with children should show the table and grid signs, got ${Object.keys(d).join(",") || "none"}`;
	if (!(d.grid.x < d.table.x)) return "the grid sign should be left of the table sign";
	await tapAt(d.table.x, d.table.y);
	if ((await show()) !== "table") return `the table sign did not make a table at once (mapKidsShow ${await show()})`;
	if (await page.evaluate(() => !!document.querySelector(".menu"))) return "a menu opened instead of making the table";
	d = await dots();
	if (process.env.SHOT) await page.screenshot({ path: "/tmp/w/imap/kids-dots.png" });
	if (!d.plain || !d.grid) return `with a table the signs should be undo + grid, got ${Object.keys(d).join(",")}`;
	// A child reached from the table: a sign back to it.
	if (!(await tapCard("K0"))) return "child K0 not on screen";
	d = await dots();
	if (process.env.SHOT) await page.screenshot({ path: "/tmp/w/imap/kids-back.png" });
	if (!d.back) return `a child of the table has no sign back to the table (${Object.keys(d).join(",")})`;
	await tapAt(d.back.x, d.back.y);
	const focus = await page.evaluate(() => window.imap.focus);
	if (focus !== "A::kids") return `the back sign should go to the table card, focus is ${focus}`;
	d = await dots();
	if (!d.plain) return "the table card should show the undo sign";
	await tapAt(d.grid.x, d.grid.y);
	if ((await show()) !== "grid") return `the grid sign did not make a grid (mapKidsShow ${await show()})`;
	d = await dots();
	await tapAt(d.plain.x, d.plain.y);
	if ((await show()) !== undefined) return `the undo sign did not go back to branches (mapKidsShow ${await show()})`;
	if (await page.evaluate(() => !!document.querySelector('.opc-imap-card[data-id="A::kids"]'))) return "the table card is still there after undo";
}

export const id = "zoom-grid-title";
export const bug = "Zoom grid (28 Dec): a tap on a box's title went up several levels instead of one, and a tap on a card could go in several, where the levels are wide and low; and editing a card with a drawing in it failed (hide is not a function)";

export async function run(page, h) {
	const spec = [];
	const edges = [];
	const add = (cid, up) => (spec.push({ id: cid, text: `Card ${cid} with a line of text`, x: spec.length * 300, y: 0, width: 700, height: 70 }), up && edges.push({ id: `e-${cid}`, fromNode: up, toNode: cid }));
	// Six levels of one or two wide cards: each card's box is nearly as wide as the grid it is in.
	const way = [];
	let up = null;
	for (let d = 0; d < 6; d++) {
		for (let i = 0; i < 1 + (d % 2); i++) add(`L${d}${i}`, up);
		up = `L${d}0`;
		if (d < 5) way.push(up);
	}
	const level = () => page.evaluate(() => window.grid.level.parent);
	for (const zoomGrid of [{}, { when: "all" }, { subSize: "real" }]) {
		await page.evaluate(([s, e, z]) => {
			window.grid?.destroy();
			window.openGrid("zoom", s, e, {}, { zoomGrid: z, perRow: 1 });
		}, [spec, edges, zoomGrid]);
		await h.wait(300);
		const name = JSON.stringify(zoomGrid);
		for (const c of way) {
			await page.evaluate((c) => window.grid.zgTapIn(c), c);
			await h.wait(1100);
			if ((await level()) !== c) return `${name}: a tap on ${c} went to "${await level()}"`;
		}
		for (let i = way.length - 2; i >= -1; i--) {
			await page.evaluate(() => window.grid.zgTapUp());
			await h.wait(1100);
			const want = i < 0 ? "" : way[i];
			if ((await level()) !== want) return `${name}: a tap on the title of ${way[i + 1]} went to "${await level()}", not "${want}"`;
		}
	}
	const wrong = await page.evaluate(() => {
		const card = window.grid.sheet.querySelector('.opc-toc-card[data-id="L00"]');
		card.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "svg"));
		try {
			window.grid.edit("L00");
		} catch (e) {
			return String(e);
		}
		return card.querySelector("textarea") ? "" : "no editor";
	});
	if (wrong) return `editing a card with a drawing: ${wrong}`;
	return "";
}

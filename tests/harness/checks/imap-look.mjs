export const id = "imap-look";
export const bug = "Infinite map look (29 Dec): one panel colors families by mother, dashes their borders, draws a limit round sisters and sizes each generation; the cards on the board do not change; similar tools of the bar are under one button";

export async function run(page, h) {
	const T = { R: ["A", "B", "C"], A: ["A1", "A2"], B: ["B1", "B2"], A1: ["X"] };
	await h.board([]);
	await page.evaluate((T) => {
		window.rootData = {};
		const ids = ["R", ...Object.values(T).flat()];
		const nodes = ids.map((id, i) => ({ id, type: "text", text: id === "B" ? "B #drug" : id, x: id.length * 300, y: i * 120, width: 200, height: 80, ...(id === "C" ? { color: "#e03131" } : {}) }));
		const edges = Object.entries(T).flatMap(([a, k]) => k.map((b) => ({ id: `e${b}`, fromNode: a, toNode: b, fromSide: "right", toSide: "left" })));
		window.canvasRef.importData({ nodes, edges });
		window.openMap({ splitFrom: 0 });
	}, T);
	await h.wait(600);
	const data = () => page.evaluate(() => JSON.stringify([...window.nodes.values()].map((n) => n.getData?.() ?? [n.color, n.text])));
	const cards = () =>
		page.evaluate(() =>
			Object.fromEntries(
				[...document.querySelectorAll(".opc-imap-card")].map((el) => {
					const c = getComputedStyle(el.querySelector(".canvas-node-container") ?? el);
					return [el.dataset.id, { color: c.borderTopColor, style: c.borderTopStyle, back: c.backgroundColor, dressed: /has-look/.test(el.className) }];
				}),
			),
		);
	const press = async (id) => {
		await page.evaluate((id) => document.querySelector(`.opc-imap-look-panel [data-choice="${id}"]`).click(), id);
		await h.wait(300);
	};
	const board = await data();
	const plain = await cards();
	if (Object.values(plain).some((c) => c.dressed)) return "cards are dressed with no look chosen";

	// The bar: few buttons, none of the tools that moved into a panel or a menu.
	const bar = await page.evaluate(() => [...document.querySelectorAll(".opc-imap-bar button")].map((b) => b.getAttribute("aria-label")));
	if (bar.some((l) => /^(Branch sizes|Spread many|Grid sizes|Show this branch as text|Go from view|Color text)/.test(l))) return `tools still loose in the bar: ${bar.join(" | ")}`;
	if (bar.length > 18) return `${bar.length} buttons in the bar: ${bar.join(" | ")}`;
	await page.click('.opc-imap-bar button[aria-label="Map layout"]');
	const layout = await page.evaluate(() => window.lastMenu.dump().filter((x) => typeof x === "string"));
	for (const want of ["Spread many children toward several sides", "Grid sizes (read only)"]) if (!layout.includes(want)) return `Map layout does not hold "${want}"`;

	await page.click('.opc-imap [data-look="options"]');
	await h.wait(200);
	await press("paint-mother");
	let c = await cards();
	if (c.A1.color !== c.A2.color || c.A.color !== c.C.color) return `sisters differ: ${JSON.stringify(c)}`;
	if (new Set([c.A.color, c.A1.color, c.B1.color]).size < 3 || c.X.color === c.A1.color) return `families look the same: ${c.A.color} ${c.A1.color} ${c.B1.color} ${c.X.color}`;
	await press("keep");
	c = await cards();
	if (c.C.color === c.A.color) return "a card with its own color did not keep it";
	await press("on-both");
	await press("dash-mother");
	c = await cards();
	if (c.A1.back === plain.A1.back || c.A1.back === c.B1.back) return `backgrounds: ${c.A1.back} ${c.B1.back}`;
	if (c.A1.style === c.B1.style) return `the borders of two families have the same line: ${c.A1.style}`;

	// A limit round the sisters: something is drawn just outside a card, with cards and connectors as before.
	const ring = () =>
		page.evaluate(() => {
			const m = window.imap;
			const g = m.marks.getContext("2d");
			const f = m.marks.width / m.marks.clientWidth;
			const s = m.debugState().shown.find((x) => x.id === "B2");
			const d = g.getImageData(Math.round((s.x - 2) * f), Math.round((s.y + s.h) * f), Math.round((s.w + 4) * f), Math.max(8, Math.round(24 * s.k * f))).data;
			let n = 0;
			for (let i = 3; i < d.length; i += 4) if (d[i]) n++;
			return n;
		});
	const before = await ring();
	await press("area-line");
	const line = await ring();
	if (line <= before) return "no limit is drawn round the sisters";
	await press("area-both");
	if ((await ring()) <= line * 2) return "no background is drawn round the sisters";
	const idle = await page.evaluate(() => new Promise((res) => {
		const m = window.imap;
		const was = m.drawAreas;
		let n = 0;
		m.drawAreas = function (...a) { n++; return was.apply(this, a); };
		setTimeout(() => { delete m.drawAreas; res(n); }, 800);
	}));
	if (idle) return `drawn ${idle} times at rest`;

	// Each generation at its own size; sizes given by hand stay.
	const size = () => page.evaluate(() => Object.fromEntries(["A", "A1", "X"].map((id) => [id, window.imap.placed.get(id).f])));
	const slide = (id, v) => page.evaluate(({ id, v }) => {
		const i = document.querySelector(`.opc-imap-look-panel input[data-choice="${id}"]`);
		i.value = String(v);
		i.dispatchEvent(new Event("change"));
	}, { id, v });
	await slide("level-1", 80);
	await h.wait(300);
	await slide("level-2", 50);
	await h.wait(400);
	const s = await size();
	if (Math.abs(s.A - 0.8) > 0.01 || Math.abs(s.A1 - 0.5) > 0.01 || Math.abs(s.X - 1) > 0.01) return `generation sizes: ${JSON.stringify(s)}`;
	await press("levels-same");
	if ((await size()).A !== 1) return "All at the same size did not bring 100% back";
	if ((await data()) !== board) return "the look changed the cards on the board";
}

export const id = "imap-organic";
export const bug = "Infinite mind map, organic layout (29 Dec): radial with curved branches, every way, nothing over anything and no connector under a card or crossed; whole branches shrink round their card (menu), sizes set by hand stay; a branch moved by hand stays on its side; one card's children alone; zooming into a sector reads it; idle draws nothing";

export async function run(page, h) {
	const cards = [{ id: "A", text: "Center", x: 0, y: 0, width: 260, height: 60 }];
	const edges = [];
	const add = (mum, k, w = 240, ht = 60) => {
		cards.push({ id: k, text: `Card ${k}`, x: cards.length * 10, y: cards.length * 80, width: w, height: ht });
		edges.push({ id: `e${k}`, fromNode: mum, toNode: k, fromSide: "right", toSide: "left" });
	};
	for (let i = 0; i < 6; i++) {
		add("A", `K${i}`);
		for (let j = 0; j < (i % 3) + 2; j++) {
			add(`K${i}`, `K${i}_${j}`, 200 + 40 * j, 50 + 30 * (j % 3));
			if (j < 2) for (let l = 0; l < 3; l++) add(`K${i}_${j}`, `K${i}_${j}_${l}`);
		}
	}
	// One card with very many children: along a trunk.
	for (let i = 0; i < 30; i++) add("K0_1", `M${i}`, 200, 50);
	await h.board(cards);
	await page.evaluate((edges) => {
		window.canvasRef.importData({ nodes: [], edges });
		window.rootData = { imapShape: "organic" };
		window.openMap({});
	}, edges);
	await h.wait(400);
	const state = () =>
		page.evaluate(async () => {
			const m = window.imap;
			m.cam = m.fitCamera("A");
			m.refreshAll();
			await new Promise((r) => setTimeout(r, 250));
			const s = m.placed.get("A").sub;
			const kids = m.placed.get("A").kids.map((k) => m.placed.get(k));
			const A = m.placed.get("A");
			return {
				n: m.placed.size,
				problems: m.debugWires(),
				area: (s.maxX - s.minX) * (s.maxY - s.minY),
				f: Object.fromEntries([...m.placed].map(([k, p]) => [k, p.f])),
				ways: new Set(kids.map((c) => `${c.x + (c.w * c.f) / 2 > A.w / 2},${c.y + (c.h * c.f) / 2 > A.h / 2}`)).size,
				at: Object.fromEntries(m.placed.get("A").kids.map((k) => [k, { x: m.placed.get(k).x, y: m.placed.get(k).y, dir: m.placed.get(k).dir }])),
			};
		});
	const set = (d) =>
		page.evaluate((d) => {
			window.rootData = { ...window.rootData, ...d };
			window.imap.refreshAll();
		}, d);

	const first = await state();
	if (process.env.SHOT) await page.screenshot({ path: "/tmp/w/imap/organic.png" });
	if (first.n !== cards.length) return `${first.n} of ${cards.length} cards placed`;
	if (first.problems.length) return `connectors: ${JSON.stringify(first.problems.slice(0, 3))}`;
	if (first.ways < 4) return `the branches go only ${first.ways} ways of 4`;
	if (first.f.K1 !== 1) return "the first card's children were made smaller";
	if (!(first.f.K1_0 < 1 && first.f.K1_0 === first.f.K1_1)) return `a sector does not shrink as a whole (${first.f.K1_0}, ${first.f.K1_1})`;

	await set({ imapSectors: "off" });
	const off = await state();
	if (off.problems.length) return `sectors off: ${JSON.stringify(off.problems.slice(0, 3))}`;
	if (off.f.K1_0 !== 1) return "sectors off: a branch is still smaller";
	if (!(first.area < off.area / 2)) return `sectors do not save room (${Math.round(first.area)} against ${Math.round(off.area)})`;
	await set({ imapShape: "compact" });
	const compact = await state();
	if (!(first.area < compact.area / 2)) return `no smaller than compact (${Math.round(first.area)} against ${Math.round(compact.area)})`;

	// The menu offers the layout first, and how strongly sectors shrink.
	const menu = await page.evaluate(async () => {
		const m = window.imap;
		m.shapeMenu(10, 10);
		const first = window.lastMenu.items[0].title;
		window.lastMenu.click(first);
		await new Promise((r) => setTimeout(r, 200));
		m.shapeMenu(10, 10);
		const sectors = window.lastMenu.items.find((i) => i.sub);
		sectors?.sub.click("A lot");
		return { first, choices: sectors?.sub.items.length ?? 0, shape: window.rootData.imapShape, sectors: window.rootData.imapSectors };
	});
	if (!menu.first.startsWith("Organic") || menu.shape !== "organic" || menu.choices !== 4 || menu.sectors !== "strong") return `Map layout menu: ${JSON.stringify(menu)}`;
	await h.wait(200);
	const strong = await state();
	if (strong.problems.length || !(strong.area < first.area)) return `sectors "A lot": ${Math.round(strong.area)} against ${Math.round(first.area)}, ${strong.problems.length} problems`;
	await set({ imapShape: "organic", imapSectors: undefined });

	// A branch moved by hand stays on its side, the others make room.
	await page.evaluate(() => {
		const m = window.imap;
		const want = m.placed.get("K2").dir === "left" ? "right" : "left";
		m.ctx.data.node(m.canvas.nodes.get("K2")).set({ mapDir: want });
		window.wantDir = want;
		m.ctx.data.node(m.canvas.nodes.get("K1_1")).set({ mapScale: 0.9 });
		m.refreshAll();
	});
	const moved = await state();
	const want = await page.evaluate(() => window.wantDir);
	if (moved.at.K2.dir !== want || (want === "left" ? moved.at.K2.x > 0 : moved.at.K2.x < 100)) return `the branch moved to the ${want} is at ${JSON.stringify(moved.at.K2)}`;
	if (moved.f.K1_1 !== 0.9) return `a size set by hand became ${moved.f.K1_1}`;
	if (moved.problems.length) return `after moving: ${JSON.stringify(moved.problems.slice(0, 3))}`;

	// Zoomed into a sector its cards are drawn at a size to read.
	const seen = await page.evaluate(async () => {
		const m = window.imap;
		m.cam = m.fitCamera("K1_0");
		m.refreshAll();
		await new Promise((r) => setTimeout(r, 300));
		return m.debugState().shown.find((s) => s.id === "K1_0")?.w ?? 0;
	});
	if (seen < 90) return `zoomed into its sector a card is only ${Math.round(seen)} px wide`;

	// Only one card's children, inside another layout.
	await set({ imapShape: "right" });
	const one = await page.evaluate(async () => {
		const m = window.imap;
		m.ctx.data.node(m.canvas.nodes.get("K4")).set({ mapKidsShape: "organic" });
		m.refreshAll();
		await new Promise((r) => setTimeout(r, 250));
		return { inside: !!m.placed.get("K4_0").smooth, outside: !!m.placed.get("K3_0").smooth, problems: m.debugWires() };
	});
	if (!one.inside || one.outside) return `one card's own organic layout: inside ${one.inside}, outside ${one.outside}`;
	if (one.problems.length) return `one card's own: ${JSON.stringify(one.problems.slice(0, 3))}`;

	// Nothing is laid out again while it rests.
	const idle = await page.evaluate(async () => {
		const m = window.imap;
		const before = m.placed;
		await new Promise((r) => setTimeout(r, 600));
		return before === m.placed;
	});
	if (!idle) return "the map is laid out again while idle";
	return null;
}

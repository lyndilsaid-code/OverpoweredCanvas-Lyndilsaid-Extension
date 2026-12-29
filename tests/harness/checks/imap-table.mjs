export const id = "imap-table";
export const bug = "Indented table with infinite zoom (29 Dec): a mother's children beside her, as tall together as she is; children of different mothers in one column in different colors with an outline round each family; grids with a title; the card as the cell; real or fitted sizes without wrapping the text again; moving, grouping, the options in the bar; nothing redrawn at rest";

export async function run(page, h) {
	const T = { R: ["A", "B", "C"], A: ["A1", "A2", "A3", "A4"], B: ["B1", "B2"], C: ["C1"], A1: ["A11", "A12"] };
	const ids = [...new Set(["R", ...Object.values(T).flat()])];
	const long = "words that wrap on more than one line of this card, so a new width would show";
	const open = async () => {
		await h.board([]);
	await page.evaluate(({ T, ids, long }) => {
		window.rootData = {};
		const nodes = ids.map((id, i) => ({ id, type: "text", text: `${id} ${id.length > 1 ? long : ""}`, x: (id === "R" ? 0 : id.length) * 400, y: i * 150, width: 220, height: 110, ...(id === "B1" ? { color: "#e03131" } : {}) }));
		const edges = Object.entries(T).flatMap(([a, k]) => k.map((b) => ({ id: `e${b}`, fromNode: a, toNode: b, fromSide: "right", toSide: "left" })));
		window.canvasRef.importData({ nodes, edges });
		window.openMap({}, true);
	}, { T, ids, long });
	await h.wait(600);
	};
	await open();
	/** Every cell on the page, and the color drawn at a corner of it (inside the outlines). */
	const look = () =>
		page.evaluate(() => {
			const m = window.imap;
			const at = m.el.getBoundingClientRect();
			const cv = m.el.querySelector("canvas");
			const g = m.marks.getContext("2d");
			const f = m.marks.width / m.marks.clientWidth;
			const k = Object.fromEntries(m.debugState().shown.map((s) => [s.id, s]));
			const out = {};
			for (const [id, c] of m.cells) {
				const s = k[id];
				if (!s) continue;
				const box = { x: s.x + s.k * c.x, y: s.y + s.k * c.y, w: s.k * c.w, h: s.k * c.h };
				const px = [...g.getImageData(Math.round((box.x + box.w * 0.8) * f), Math.round((box.y + box.h * 0.8) * f), 1, 1).data].slice(0, 3).join(",");
				const el = document.querySelector(`.opc-imap-card[data-id="${id}"]`);
				out[id] = { ...box, px, k: s.k, left: at.left, top: at.top, wide: el?.offsetWidth, tall: el?.querySelector("p")?.offsetHeight };
			}
			void cv;
			return out;
		});
	const near = (a, b, by = 1) => Math.abs(a - b) <= by;
	const kids = () => page.evaluate(() => Object.fromEntries([...window.imap.placed].map(([id, p]) => [id, p.kids.join(" ")])));
	const set = async (patch) => {
		await page.evaluate((p) => window.imap.setTable(p), patch);
		await h.wait(700);
	};
	const button = async (sel) => {
		await page.click(`.opc-imap ${sel}`);
		await h.wait(500);
	};

	// The mother's name above her children: on from the start, the button takes it away.
	const named = await look();
	for (const [m, k] of Object.entries(T)) {
		const top = Math.min(...k.map((id) => named[id].y)) - named[m].y;
		if (top < named[m].h * 0.05) return `no room for the name of ${m} above her children (${top.toFixed(1)} px)`;
	}
	await button('[data-table="names"]');
	// 29 Dec evening: no background unless asked for with its button.
	const plain = await look();
	if (plain.A2.px !== plain.C1.px) return `cells have a background before it was turned on: ${plain.A2.px} ${plain.C1.px}`;
	await button('[data-table="tint"]');
	const rows = await look();
	for (const [m, k] of Object.entries(T)) {
		const sum = k.reduce((a, id) => a + rows[id].h, 0);
		if (sum > rows[m].h + 1 || sum < rows[m].h * 0.8) return `children of ${m} are ${sum.toFixed(1)} px tall together, she is ${rows[m].h.toFixed(1)}`;
		if (k.some((id) => !near(rows[id].x, rows[m].x + rows[m].w))) return `children of ${m} do not start where she ends`;
	}
	if (!(rows.A1.k < rows.R.k)) return "the children were not made smaller";
	// 29 Dec: where one mother's children end and another's begin is seen at once.
	if (rows.B1.y - (rows.A4.y + rows.A4.h) < 1) return "no empty room between the children of two mothers";
	if (rows.A2.px === rows.B2.px || rows.B2.px === rows.C1.px) return `children of different mothers have the same color: ${rows.A2.px} ${rows.B2.px} ${rows.C1.px}`;
	if (rows.A2.px !== rows.A3.px) return "two children of one mother have different colors";

	// At rest nothing is drawn again.
	const idle = await page.evaluate(() => new Promise((res) => {
		const m = window.imap;
		const was = m.drawCells;
		let n = 0;
		m.drawCells = function (...a) { n++; return was.apply(this, a); };
		setTimeout(() => { delete m.drawCells; res(n); }, 1000);
	}));
	if (idle) return `drawn ${idle} times in a second at rest`;

	// Sizes: the words never wrap again.
	await button('[data-table="real"]');
	const real = await look();
	const ks = new Set(Object.values(real).map((c) => c.k.toFixed(4)));
	if (ks.size !== 1) return `real sizes, but the cards have ${ks.size} different scales`;
	const wrapped = Object.keys(real).find((id) => rows[id]?.tall && real[id].tall && rows[id].tall !== real[id].tall);
	if (wrapped) return `${wrapped}'s text was laid out again: ${rows[wrapped].tall} then ${real[wrapped].tall}`;
	await button('[data-table="real"]');

	// The card is the cell: no box of its own, its color is the whole cell's.
	await button('[data-table="cell"]');
	const cell = await page.evaluate(() => getComputedStyle(document.querySelector('.opc-imap-card[data-id="B1"] .canvas-node-container')).backgroundColor);
	if (cell !== "rgba(0, 0, 0, 0)") return `the card still has a box of its own in its cell: ${cell}`;
	const c1 = await look();
	// Sisters share a color even when one of them has a color of her own (29 Dec evening), another mother's children do not.
	if (c1.B1.px !== c1.B2.px || c1.A2.px !== c1.A3.px) return `the card is the cell: sisters in different colors ${c1.B1.px} ${c1.B2.px}`;
	if (c1.A2.px === c1.B2.px) return "the card is the cell: children of two mothers have the same color";
	await set({ paint: "card" });
	const c2 = await look();
	if (c2.B1.px === c2.B2.px) return "each card's own color asked for, and a colored card's cell does not take it";
	await set({ paint: "mother" });
	await button('[data-table="cell"]');

	// Condensed: no cell taller than before, the table of a lone child much shorter; off again after.
	await button('[data-table="compact"]');
	const tight = await look();
	const taller = Object.keys(tight).find((id) => tight[id].h / tight[id].k > rows[id].h / rows[id].k + 1);
	if (taller) return `condensed, ${taller}'s cell got taller`;
	if (!(tight.C1.h < rows.C1.h * 0.9)) return `condensed, a lone child still fills her mother's height (${tight.C1.h.toFixed(1)}, was ${rows.C1.h.toFixed(1)})`;
	await button('[data-table="compact"]');

	// Grids with a title.
	await button('[data-table="grid"]');
	const frames = await page.evaluate(() => [...window.imap.frames].map(([id, f]) => [id, f.title > 0]));
	if (frames.length !== 5 || frames.some((f) => !f[1])) return `a titled grid for each mother expected: ${JSON.stringify(frames)}`;
	const g = Object.entries(await look());
	for (const [a, p] of g) for (const [b, q] of g) if (a < b && Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x) > 1 && Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y) > 1) return `in the grids the cells of ${a} and ${b} overlap`;
	await button('[data-table="grid"]');

	// Moving: one card dragged above another, then into one; undo puts it back.
	const drag = async (id, ref, u, v) => {
		const l = await look();
		const from = l[id];
		const to = l[ref];
		await page.mouse.move(from.left + from.x + from.w / 2, from.top + from.y + from.h / 2);
		await page.mouse.down();
		await h.wait(450);
		await page.mouse.move(to.left + to.x + to.w * u, to.top + to.y + to.h * v, { steps: 6 });
		await h.wait(80);
		await page.mouse.up();
		await h.wait(700);
	};
	await drag("C1", "B1", 0.5, 0.08);
	let k = await kids();
	if (k.B !== "C1 B1 B2" || k.C) return `C1 dropped on the top edge of B1 gave ${JSON.stringify(k)}`;
	await open();
	await drag("C1", "B2", 0.5, 0.5);
	k = await kids();
	if (k.B2 !== "C1") return `C1 dropped in B2 gave ${JSON.stringify(k)}`;
	await open();

	// The bar's buttons for the card in hand.
	const spot = (await look()).B1;
	await page.mouse.click(spot.left + spot.x + spot.w / 2, spot.top + spot.y + spot.h / 2);
	await h.wait(700);
	if (!(await page.$('.opc-imap [data-act="down"]'))) return "no edit buttons in the bar for the card tapped";
	await button('[data-act="down"]');
	k = await kids();
	if (k.B !== "B2 B1") return `Move down gave ${k.B}`;
	await open();

	// Groups: outlined, and kept together in both layouts.
	await page.evaluate(() => { const m = window.imap; m.togglePicking(); m.picked = new Set(["A2", "A3"]); m.renderBar(); });
	await button('[data-table="group"]');
	const gr = await page.evaluate(() => window.imap.frames.get("A").groups.length);
	if (gr !== 1) return `grouping two cells gave ${gr} outlines`;
	await page.evaluate(() => { if (window.imap.picking) window.imap.togglePicking(); });
	await set({ kids: "grid" });
	if ((await page.evaluate(() => window.imap.frames.get("A").groups.length)) !== 1) return "the group is not outlined in the grid";
	await set({ kids: "rows" });
	// The options stay in the mode.
	await button('[data-table="options"]');
	const n = await page.$$eval(".opc-imap-table-panel button", (b) => b.length);
	if (n < 12) return `the options panel has ${n} buttons`;
	// Titled grids have the very places of the Grid mode, groups and sub-groups included.
	const nodes = ["M", "a", "b", "c", "d", "e", "f", "g"].map((id, i) => ({ id, type: "text", text: id, x: i ? 400 : 0, y: i * 130, width: 200, height: 90 }));
	const edges = nodes.slice(1).map((n) => ({ id: `e-${n.id}`, fromNode: "M", toNode: n.id, fromSide: "right", toSide: "left" }));
	const arr = { rows: [[{ id: "b1", tree: "a" }, { id: "g1", group: true, tree: { dir: "col", items: ["b", { dir: "row", items: ["c", "d"], group: { id: "s1" } }] } }], [{ id: "b3", tree: "e" }, { id: "b4", tree: "f" }, { id: "b5", tree: "g" }]] };
	/** What the arrangement says, whatever the cells' sizes: beside (1) or under (0) each other. */
	const says = [["a", "b", 1], ["a", "c", 1], ["a", "d", 1], ["b", "c", 0], ["b", "d", 0], ["c", "d", 1], ["a", "e", 0], ["d", "g", 0], ["e", "f", 1], ["f", "g", 1]];
	const wrong = (boxes) => says.filter(([a, b, row]) => (row ? boxes[a].x + boxes[a].w > boxes[b].x + 2 : boxes[a].y + boxes[a].h > boxes[b].y + 2)).map(([a, b]) => a + b);
	await h.board([]);
	await page.evaluate(({ nodes, edges, arr }) => { window.rootData = { tocLayouts: { M: arr } }; window.canvasRef.importData({ nodes, edges }); window.openMap({}, true); }, { nodes, edges, arr });
	await h.wait(500);
	await set({ kids: "grid" });
	const mine = await look();
	const outlines = await page.evaluate(() => window.imap.frames.get("M").groups.map((g) => g.of.id));
	delete mine.M;
	if (Object.keys(mine).length !== 7) return `the grid of M shows ${Object.keys(mine).join(" ")}`;
	await h.board([]);
	await page.evaluate(({ nodes, edges, arr }) => window.openGrid("classic", nodes, edges, { M: arr }), { nodes, edges, arr });
	await h.wait(500);
	await page.click('.opc-toc-open[data-id="M"]');
	await h.wait(900);
	const theirs = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".opc-toc-cell[data-id]")].map((c) => { const r = c.getBoundingClientRect(); return [c.dataset.id, { x: r.x, y: r.y, w: r.width, h: r.height }]; }).filter(([id]) => id !== "M")));
	if (Object.keys(theirs).length !== 7) return `the Grid mode shows ${Object.keys(theirs).join(" ")}`;
	const [x, y] = [wrong(mine), wrong(theirs)];
	if (x.length || y.length) return `not arranged alike: table ${x.join(" ")}, Grid mode ${y.join(" ")}`;
	if (outlines.join(" ") !== "g1 s1") return `the groups of the Grid mode are g1 s1, here ${outlines.join(" ")}`;
	return "";
}

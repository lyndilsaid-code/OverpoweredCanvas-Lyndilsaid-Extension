export const id = "imap-kids-table";
export const bug = "Infinite mind map, a card's children as a table (17 Dec): the table is a card of its own, the card's child (a connector from the card to it), the real children branch out of the table card, a column per 3 children and each column one branch, rows of 3 columns with a separator, cells show links and highlights as the card does, a dragged entry changes the children's order and branch";

export async function run(page, h) {
	const kids = Array.from({ length: 10 }, (_, i) => `K${i}`);
	const cards = [
		{ id: "P", text: "Parent", x: -400, y: 0, width: 200, height: 80 },
		{ id: "A", text: "Classificazione", x: 0, y: 0, width: 320, height: 100, "x-opc": { mapKidsShow: process.env.SHOW ?? "table" } },
		...kids.map((k, i) => ({ id: k, text: i === 4 ? 'di <mark style="background: #f75a0080;">cistina</mark> e [[Note]]' : `Child number ${i} with some words`, x: 400, y: i * 90, width: 220, height: 70 })),
	];
	const edges = [{ id: "eA", fromNode: "P", toNode: "A", fromSide: "right", toSide: "left" }, ...kids.map((k) => ({ id: `e${k}`, fromNode: "A", toNode: k, fromSide: "right", toSide: "left" }))];
	await h.board([]);
	await page.evaluate(({ cards, edges }) => {
		// Each level 70% of the one above (Branch sizes): the table card is drawn smaller than its card.
		window.rootData = { imapRatio: 0.7 };
		// A theme with its own card font (monospace, bigger, spaced), as on the owner's iPad.
		const st = document.createElement("style");
		st.textContent = ".canvas-node .markdown-preview-view { font-family: 'Courier New', monospace; font-size: 23px; letter-spacing: 1.5px; } .canvas-node .canvas-node-container { border: 7px solid #3cc; }";
		document.head.append(st);
		window.canvasRef.importData({ nodes: cards, edges });
		window.openMap({});
	}, { cards, edges });
	await h.wait(250);
	await page.evaluate(() => {
		window.imap.cam = window.imap.fitCamera("A");
		window.imap.refreshAll();
	});
	await h.wait(250);
	if (process.env.DBG) console.log(await page.evaluate(() => { const el = document.querySelector('.opc-imap-card[data-id="A"]'); return el ? el.outerHTML.slice(0, 1500) + " | " + JSON.stringify(el.getBoundingClientRect()) + " kids " + JSON.stringify(document.querySelector(".opc-imap-kids")?.getBoundingClientRect()) : "no card"; }));
	if (process.env.SHOT) await page.screenshot({ path: `/tmp/w/imap/kids-${process.env.SHOW ?? "table"}.png` });
	const st = await page.evaluate(() => {
		const T = '.opc-imap-card[data-id="A::kids"]';
		const card = document.querySelector('.opc-imap-card[data-id="A"]').getBoundingClientRect();
		const table = document.querySelector(T)?.getBoundingClientRect();
		const inA = !!document.querySelector('.opc-imap-card[data-id="A"] .opc-imap-kids');
		const cols = [...document.querySelectorAll(`${T} .opc-imap-kids-col`)].map((c) => [...c.querySelectorAll(".opc-imap-kids-cell")].map((x) => x.dataset.kid).join(""));
		const bands = document.querySelectorAll(`${T} .opc-imap-kids-band`).length;
		const placed = window.imap.placed;
		const parents = { table: placed.get("A::kids")?.parent, K0: placed.get("K0")?.parent, K9: placed.get("K9")?.parent };
		const tw = window.imap.debugState().wires["A::kids"];
		const dirs = Object.fromEntries(window.imap.debugState().shown.map((s) => [s.id, s]));
		const items = window.imap.items;
		const wire = window.imap.debugState().wires.A;
		void wire;
		return { card, table, inA, parents, tableWire: tw?.[tw.length - 1], cols, bands, dir: Object.fromEntries(["K0", "K3", "K6", "K9"].map((k) => [k, items.get(k).dir])), cells: document.querySelectorAll('.opc-imap-card[data-id="A"] .opc-imap-kids-cell').length };
	});
	if (st.inA) return "the table is drawn inside the card, not as its child";
	if (!st.table) return "no table card";
	if (st.parents.table !== "A" || st.parents.K0 !== "A::kids" || st.parents.K9 !== "A::kids") return `the table card should be A's child and the children's parent: ${JSON.stringify(st.parents)}`;
	if (!(st.table.left > st.card.right)) return "the table card is not beside its card, where its children grow";
	if (!st.tableWire || Math.abs(st.tableWire[2] - st.table.left) > 2) return `no connector from the card to its table: ${JSON.stringify(st.tableWire)}`;
	if (st.cols.join("|") !== "K0K1K2|K3K4K5|K6K7K8|K9") return `columns of 3 in order expected, got ${st.cols.join("|")}`;
	// 17 Dec 21:40: the entries in the cards' own font and size, not the interface's.
	const font = await page.evaluate(() => {
		const pick = (el) => {
			const cs = el && getComputedStyle(el);
			return cs ? `${cs.fontFamily} ${cs.fontSize} ${cs.letterSpacing}` : "none";
		};
		return { cell: pick(document.querySelector('.opc-imap-kids-cell[data-kid="K1"] .opc-imap-kids-text')), card: pick(document.querySelector('.opc-imap-card[data-id="K1"] .markdown-preview-view')) };
	});
	// 17 Dec 22:25: the table's frame as thick as its card's border.
	// On screen (17 Dec 22:46: with smaller levels the frame was thinner than the card's border).
	const borders = await page.evaluate(() => {
		const k = Object.fromEntries(window.imap.debugState().shown.map((s) => [s.id, s.k]));
		const px = (sel) => Number.parseFloat(getComputedStyle(document.querySelector(sel)).borderTopWidth);
		return { table: px('.opc-imap-card[data-id="A::kids"]') * k["A::kids"], card: px('.opc-imap-card[data-id="A"] .canvas-node-container') * k.A, kt: k["A::kids"], ka: k.A };
	});
	if (Math.abs(borders.table - borders.card) > 0.6) return `on screen the table's border is ${borders.table.toFixed(1)} px, its card's ${borders.card.toFixed(1)} px (sizes ${borders.kt}, ${borders.ka})`;
	if (font.card === "none") return "the child card K1 is not on screen to compare its font";
	if (font.cell !== font.card) return `table entries are not in their cards' font: entry ${font.cell}, card ${font.card}`;
	if (st.bands !== 2) return `rows of 3 columns expected (2 rows), got ${st.bands}`;
	if (JSON.stringify(st.dir) !== JSON.stringify({ K0: "up", K3: "right", K6: "down", K9: "up" })) return `each column one branch expected, got ${JSON.stringify(st.dir)}`;
	// Drag K0 (pen) below K4: the order and the branches follow.
	const pos = await page.evaluate(() => {
		const r = (k) => document.querySelector(`.opc-imap-kids-cell[data-kid="${k}"]`).getBoundingClientRect();
		const a = r("K0");
		const b = r("K4");
		return { x0: a.left + a.width / 2, y0: a.top + a.height / 2, x1: b.left + b.width / 2, y1: b.bottom - 3 };
	});
	await page.evaluate(async ({ x0, y0, x1, y1 }) => {
		const el = document.querySelector('.opc-imap-kids-cell[data-kid="K0"]');
		const fire = (t, x, y, target) => (target ?? window.imap.el).dispatchEvent(new PointerEvent(t, { pointerId: 71, pointerType: "pen", clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: t === "pointerup" ? 0 : 1 }));
		fire("pointerdown", x0, y0, el);
		for (let i = 1; i <= 8; i++) {
			fire("pointermove", x0 + ((x1 - x0) * i) / 8, y0 + ((y1 - y0) * i) / 8);
			await new Promise((r) => setTimeout(r, 16));
		}
		window.__line = !!document.querySelector(".opc-imap-kids-drop");
		fire("pointerup", x1, y1);
		await new Promise((r) => setTimeout(r, 250));
	}, pos);
	const after = await page.evaluate(() => ({
		line: window.__line,
		cols: [...document.querySelectorAll('.opc-imap-card[data-id="A::kids"] .opc-imap-kids-col')].map((c) => [...c.querySelectorAll(".opc-imap-kids-cell")].map((x) => x.dataset.kid).join("")),
		dir: window.imap.items.get("K0").dir,
		dir3: window.imap.items.get("K3").dir,
	}));
	if (!after.line) return "no line showing where the dragged entry goes";
	if (after.cols.join("|") !== "K1K2K3|K4K0K5|K6K7K8|K9") return `after dragging K0 below K4 the table is ${after.cols.join("|")}`;
	if (after.dir !== "right" || after.dir3 !== "up") return `the dragged entry's branch did not follow (K0 ${after.dir}, K3 ${after.dir3})`;
	if (process.env.SHOT) await page.screenshot({ path: `/tmp/w/imap/kids-${process.env.SHOW ?? "table"}-after.png` });
}

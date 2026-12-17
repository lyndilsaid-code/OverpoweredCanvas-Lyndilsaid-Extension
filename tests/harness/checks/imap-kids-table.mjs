export const id = "imap-kids-table";
export const bug = "Infinite mind map, a card's children as a table inside it (17 Dec): the table is inside the card's border (one card, connectors reach the card), a column per 3 children and each column one branch, rows of 3 columns with a separator, cells show links and highlights as the card does, a dragged entry changes the children's order and branch";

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
	if (process.env.DBG) console.log(await page.evaluate(() => { const el = document.querySelector('.opc-imap-card[data-id="A"]'); return el ? el.outerHTML.slice(0, 1500) + " | " + JSON.stringify(el.getBoundingClientRect()) + " kids " + JSON.stringify(document.querySelector(".opc-imap-kids")?.getBoundingClientRect()) : "no card"; }));
	if (process.env.SHOT) await page.screenshot({ path: `/tmp/w/imap/kids-${process.env.SHOW ?? "table"}.png` });
	const st = await page.evaluate(() => {
		const card = document.querySelector('.opc-imap-card[data-id="A"]').getBoundingClientRect();
		const kids = document.querySelector('.opc-imap-card[data-id="A"] .opc-imap-kids').getBoundingClientRect();
		const cols = [...document.querySelectorAll('.opc-imap-card[data-id="A"] .opc-imap-kids-col')].map((c) => [...c.querySelectorAll(".opc-imap-kids-cell")].map((x) => x.dataset.kid).join(""));
		const bands = document.querySelectorAll('.opc-imap-card[data-id="A"] .opc-imap-kids-band').length;
		const dirs = Object.fromEntries(window.imap.debugState().shown.map((s) => [s.id, s]));
		const items = window.imap.items;
		const wire = window.imap.debugState().wires.A;
		return { card, kids, cols, bands, dir: Object.fromEntries(["K0", "K3", "K6", "K9"].map((k) => [k, items.get(k).dir])), wireEnd: wire?.[wire.length - 1], cells: document.querySelectorAll('.opc-imap-card[data-id="A"] .opc-imap-kids-cell').length };
	});
	const inside = st.kids.left >= st.card.left - 0.5 && st.kids.right <= st.card.right + 0.5 && st.kids.top >= st.card.top - 0.5 && st.kids.bottom <= st.card.bottom + 0.5;
	if (!inside) return `the table is not inside its card: card ${JSON.stringify(st.card)}, table ${JSON.stringify(st.kids)}`;
	if (st.cols.join("|") !== "K0K1K2|K3K4K5|K6K7K8|K9") return `columns of 3 in order expected, got ${st.cols.join("|")}`;
	if (st.bands !== 2) return `rows of 3 columns expected (2 rows), got ${st.bands}`;
	if (JSON.stringify(st.dir) !== JSON.stringify({ K0: "up", K3: "right", K6: "down", K9: "up" })) return `each column one branch expected, got ${JSON.stringify(st.dir)}`;
	// The connector from the parent reaches the card itself (its side, at the middle of the whole card).
	if (!st.wireEnd || Math.abs(st.wireEnd[2] - st.card.left) > 2 || Math.abs(st.wireEnd[3] - (st.card.top + st.card.bottom) / 2) > 2) return `the parent's connector does not reach the card's side: ${JSON.stringify(st.wireEnd)}`;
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
		cols: [...document.querySelectorAll('.opc-imap-card[data-id="A"] .opc-imap-kids-col')].map((c) => [...c.querySelectorAll(".opc-imap-kids-cell")].map((x) => x.dataset.kid).join("")),
		dir: window.imap.items.get("K0").dir,
		dir3: window.imap.items.get("K3").dir,
	}));
	if (!after.line) return "no line showing where the dragged entry goes";
	if (after.cols.join("|") !== "K1K2K3|K4K0K5|K6K7K8|K9") return `after dragging K0 below K4 the table is ${after.cols.join("|")}`;
	if (after.dir !== "right" || after.dir3 !== "up") return `the dragged entry's branch did not follow (K0 ${after.dir}, K3 ${after.dir3})`;
	if (process.env.SHOT) await page.screenshot({ path: `/tmp/w/imap/kids-${process.env.SHOW ?? "table"}-after.png` });
}

export const id = "view-bars";
export const bug = "The views' bars had grown too long (29 Dec): every one folds to the side of its view with one button and opens again (remembered), and can be customized: buttons off, another order across its parts, kept when the view draws its bar again; one card at a time and the table each with a bar of their own";

const spec = [{ id: "R", type: "text", text: "Root", x: 0, y: 0, width: 260, height: 80 }, ...["a", "b", "c", "a1", "a2"].map((id, i) => ({ id, type: "text", text: `Card ${id}`, x: 300, y: i * 100, width: 260, height: 80 }))];
const edges = [["R", "a"], ["R", "b"], ["R", "c"], ["a", "a1"], ["a", "a2"]].map(([fromNode, toNode]) => ({ id: `e${toNode}`, fromNode, toNode, fromSide: "right", toSide: "left" }));

export async function run(page, h) {
	const shot = async (n) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${n}.png` });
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
	const look = (sel) => page.evaluate((sel) => {
		const all = [...document.querySelectorAll(sel)];
		const bar = all.at(-1);
		if (!bar) return null;
		const vis = (b) => b.getClientRects().length > 0;
		const r = bar.getBoundingClientRect();
		const own = bar.querySelector(".opc-bar-fold")?.getBoundingClientRect();
		const top = own && document.elementFromPoint(own.left + own.width / 2, own.top + own.height / 2);
		return { w: r.width, l: r.left, r: r.right, buttons: [...bar.querySelectorAll("button:not(.opc-bar-own)")].filter(vis).length, edit: !!bar.querySelector(".opc-bar-edit"), hit: !!top?.closest(".opc-bar-fold"), folded: bar.classList.contains("is-bar-folded") };
	}, sel);
	for (const [name, sel, open] of views) {
		await page.evaluate(() => localStorage.clear());
		await board();
		await page.evaluate(open);
		await h.wait(500);
		const a = await look(sel);
		if (!a) return `${name}: no bar`;
		if (!a.hit || !a.edit) return `${name}: its fold and customize buttons cannot be reached: ${JSON.stringify(a)}`;
		await shot(`${name}-open`);
		await page.locator(`${sel} .opc-bar-fold`).last().click();
		await h.wait(80);
		const b = await look(sel);
		if (b.buttons || !b.hit) return `${name}: folded, it still shows ${b.buttons} buttons (${JSON.stringify(b)})`;
		if (b.w > 60 && b.w > a.w / 3) return `${name}: folded, it is still ${b.w} px wide`;
		if (b.l > 40 && b.r < 1160) return `${name}: folded, it is not at a side (${b.l} to ${b.r})`;
		await shot(`${name}-folded`);
		if (name === "cards") {
			// A view of its own: leaving it opens the whole map on the card in hand.
			const at = await page.evaluate(() => window.imap.walkCard());
			await page.evaluate(() => document.querySelector('.opc-imap-bar [data-walk="leave"]').click());
			const next = await page.evaluate(() => window.shownNext);
			if (!at || next !== `map ${at}`) return `leaving one card at a time on ${at} opens ${next}`;
		}
		if (name === "map") {
			// Remembered: the view opened again has it folded.
			await board();
			await page.evaluate(open);
			await h.wait(300);
			if (!(await look(sel)).folded) return "the fold is not remembered";
		}
		await page.locator(`${sel} .opc-bar-fold`).last().click();
		await h.wait(80);
		const c = await look(sel);
		if (c.buttons !== a.buttons) return `${name}: open again it has ${c.buttons} buttons, not ${a.buttons}`;
	}

	// Customized: a button off, another one first; still so when the bar is drawn again.
	await page.evaluate(() => localStorage.clear());
	await board();
	await page.evaluate(() => window.openMap({}, true));
	await h.wait(300);
	await page.click(".opc-imap-bar .opc-bar-edit");
	const did = await page.evaluate(() => {
		const el = window.lastModal.contentEl;
		document.body.appendChild(el);
		Object.assign(el.style, { position: "fixed", left: "0", top: "0", zIndex: 9999, background: "white", maxHeight: "100%", overflow: "auto" });
		const rows = [...el.querySelectorAll(".opc-bars-row")];
		if (!rows.some((r) => r.dataset.key === "table:real")) return { rows: rows.map((r) => r.dataset.key).join() + el.innerHTML.slice(0, 300) };
		const off = rows.find((r) => r.dataset.key === "table:real");
		off.querySelector("input").click();
		return { rows: rows.length, order: rows.map((r) => r.dataset.key) };
	});
	if (!(did.rows >= 12)) return `the list has ${did.rows} buttons`;
	const from = await page.evaluate(() => { const g = window.lastModal.contentEl.querySelectorAll(".opc-bars-row"); const row = [...g].find((r) => /Close the in/i.test(r.querySelector(".setting-item-name").textContent)); return grip(row.querySelector(".opc-bars-grip")); function grip(g) { g.style.display = "inline-block"; g.style.minWidth = "20px"; g.style.minHeight = "20px"; g.scrollIntoView({ block: "center" }); const r = g.getBoundingClientRect(); return [r.left + 8, r.top + 8]; } });
	await page.mouse.move(...from);
	await page.mouse.down();
	await page.evaluate(() => window.lastModal.contentEl.scrollTo(0, 0));
	await page.mouse.move(from[0], 4, { steps: 6 });
	await page.mouse.up();
	await page.evaluate(() => window.lastModal.contentEl.remove());
	const now = () => page.evaluate(() => {
		const vis = [...document.querySelectorAll(".opc-imap-bar button")].filter((b) => b.getClientRects().length).map((b) => ({ x: b.getBoundingClientRect().left, y: b.getBoundingClientRect().top, k: b.getAttribute("aria-label") })).sort((a, b) => a.y - b.y || a.x - b.x);
		return { first: vis[0].k, last: vis.at(-1).k, real: !!document.querySelector('.opc-imap-bar [data-table="real"]').getClientRects().length, saved: JSON.stringify(window.barSettings.views.table) };
	});
	for (const when of ["", " after the bar is drawn again"]) {
		const n = await now();
		if (n.real) return `a button turned off is still there${when} (${n.saved})`;
		if (!/Close the in/i.test(n.first)) return `the button dragged to the top is not first${when}: ${n.first} (${n.saved})`;
		if (!/fold/i.test(n.last)) return `the fold button is not last${when}: ${n.last}`;
		await page.evaluate(() => window.imap.refreshAll());
		await h.wait(150);
	}
	await shot("custom");
	
	// The board's own bars: folded one by one; buttons other modules add later come before the fold button, and nothing loops.
	await page.evaluate(() => { localStorage.clear(); window.setup([]); window.enableBars({ custom: [{ id: "c", bar: "side", command: "x:y", icon: "star", name: "Mine" }, { id: "d", bar: "bottom", command: "x:y", icon: "star", name: "Mine too" }] }); });
	await h.wait(100);
	const last = () => page.evaluate(() => ["canvas-card-menu", "canvas-controls"].map((c) => { const el = document.querySelector(`.${c}`); return el.lastElementChild.classList.contains("opc-bar-own"); }));
	const moves = await page.evaluate(async () => {
		let n = 0;
		const o = new MutationObserver((l) => (n += l.length));
		for (const c of ["canvas-card-menu", "canvas-controls"]) o.observe(document.querySelector(`.${c}`), { childList: true, subtree: true });
		document.querySelector(".canvas-controls").createDiv({ cls: "canvas-control-group" }).createDiv({ cls: "canvas-control-item" });
		document.querySelector(".canvas-card-menu").createDiv({ cls: "canvas-card-menu-button" });
		await new Promise((r) => setTimeout(r, 300));
		return n;
	});
	if (moves > 20) return `a button added to the board's bars moves them ${moves} times`;
	if ((await last()).includes(false)) return "the board's fold buttons are not last";
	const left = await page.evaluate(() => { const el = document.querySelector(".canvas-controls"); el.querySelector(".opc-bar-fold").click(); return [...el.children].filter((c) => getComputedStyle(c).display !== "none").length + (getComputedStyle(document.querySelector(".canvas-card-menu").firstElementChild).display === "none" ? 100 : 0); });
	if (left !== 1) return `the side bar folded shows ${left} parts`;
	return null;
}

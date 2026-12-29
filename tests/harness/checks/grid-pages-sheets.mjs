export const id = "grid-pages-sheets";
export const bug = "Grid pages, sheets as in handwriting (29 Dec): size, squares and colors; one page at a time, centered, turned; zoom deep into tiny grids without a limit in the way; the pen writes on the page and on a card's cell, right where it passes, and page ink stays out of the board";

const card = (id, text, x, y, width = 200, height = 60) => ({ id, text, x, y, width, height });
const spec = [card("R", "Heart", 0, 0, 260, 70), card("A", "Valves", 300, 0, 200, 80), card("B", "Rhythm", 300, 140, 160, 60), card("A1", "Mitral", 700, 0), card("B1", "Sinus", 700, 200)];
const edges = [["R", "A"], ["R", "B"], ["A", "A1"], ["B", "B1"]].map(([f, t], i) => ({ id: `e${i}`, fromNode: f, toNode: t }));
const TOP = 1123 + 48;

export async function run(page) {
	const errors = [];
	page.on("pageerror", (e) => errors.push(e.message));
	await page.evaluate(([spec, edges, top]) => {
		document.body.classList.add("opc-mod-paper", "opc-mod-drawing", "opc-mod-pages");
		window.openGridPages(spec, edges, { gridPages: { mode: "sheets", paper: { format: "A4", pattern: "grid", ruleColor: "#ff0000", desk: "#102030" }, grids: { R: { x: 60, y: 60 }, A: { x: 60, y: top + 100 }, B: { x: 400, y: 300, scale: 0.001 } } } }, "R");
	}, [spec, edges, TOP]);
	await page.waitForTimeout(500);
	const out = await page.evaluate(async (TOP) => {
		const out = [];
		const wait = (ms) => new Promise((r) => setTimeout(r, ms));
		const gp = window.gp;
		const q = (s) => document.querySelector(s);
		const vis = (g) => getComputedStyle(q(`.opc-gp-layer > .opc-toc[data-grid="${g}"]`)).visibility !== "hidden";
		const data = () => window.rootData.gridPages;
		const stage = q(".opc-gp-stage").getBoundingClientRect();
		// Look.
		const sheet = q(".opc-gp-sheet");
		if (!sheet?.classList.contains("opc-paper-grid")) out.push("no squares on the sheet");
		if (!/gradient/.test(getComputedStyle(sheet).backgroundImage) || !getComputedStyle(sheet).backgroundImage.includes("255, 0, 0")) out.push(`the squares are not drawn in their color: ${getComputedStyle(sheet).backgroundImage.slice(0, 90)}`);
		if (getComputedStyle(q(".opc-gp-stage")).backgroundColor !== "rgb(16, 32, 48)") out.push("the color around the sheets is not shown");
		const mid = (r) => (r.left + r.right) / 2 - (stage.left + stage.right) / 2;
		if (Math.abs(mid(sheet.getBoundingClientRect())) > 2) out.push("the first sheet is not in the middle");
		// The whole sheet, then one at a time.
		gp.fit(true);
		const whole = q(".opc-gp-sheet").getBoundingClientRect();
		if (Math.abs(mid(whole)) > 2 || whole.top < stage.top || whole.bottom > stage.bottom) out.push(`the whole sheet is not in view: ${whole.top} ${whole.bottom}`);
		q(".opc-gp-single").click();
		await wait(500);
		if (document.querySelectorAll(".opc-gp-sheet").length !== 1) out.push("more than one sheet shown");
		if (!data().paper.single || data().paper.pattern !== "grid" || !data().grids.B) out.push(`something was lost by the switch: ${JSON.stringify(data())}`);
		if (!vis("R") || vis("A")) out.push("one page at a time shows another page's grid");
		q(".opc-gp-next").click();
		await wait(100);
		if (vis("R") || !vis("A") || !q(".opc-gp-nav-n").textContent.startsWith("2 /")) out.push(`page 2 is not shown (${q(".opc-gp-nav-n").textContent})`);
		q(".opc-gp-prev").click();
		q(".opc-gp-single").click();
		await wait(100);
		// Deep: the grid drawn a thousand times smaller can be read, with its proportions.
		const place = data().grids.B;
		gp.scrollToGrid("B");
		await wait(700);
		const r = q('.opc-gp-layer > .opc-toc[data-grid="B"]').getBoundingClientRect();
		if (r.width < 150 || r.left < stage.left || r.top < stage.top || r.right > stage.right) out.push(`the tiny grid is ${Math.round(r.width)} px wide at zoom ${gp.zoom}, left ${r.left}`);
		const text = q('.opc-gp-layer > .opc-toc[data-grid="B"] .opc-toc-cell').getBoundingClientRect();
		if (!(text.width > 80)) out.push("the tiny grid's cell cannot be read");
		if (Math.abs(data().grids.B.x - place.x) > 1e-3) out.push("the tiny grid moved");
		// Another format: everything stays on its sheet.
		gp.setPaper({ ...data().paper, format: "A5" });
		await wait(600);
		if (Math.abs(data().grids.A.y - (TOP + 100)) < 50 || gp.placed.get("A").sheet !== 1) out.push(`after A5 grid A is on sheet ${gp.placed.get("A").sheet + 1}`);
		gp.setPaper({ ...data().paper, format: "A4" });
		await wait(600);
		if (Math.abs(data().grids.A.y - (TOP + 100)) > 1) out.push(`A5 and back moved grid A to ${data().grids.A.y}`);
		// The pen.
		gp.fit(true, 0);
		await wait(100);
		gp.toggleInk();
		await wait(100);
		const el = q(".opc-ink-overlay");
		if (!el) return [...out, "the pen did not start"];
		const fire = (type, x, y, kind = "pen", id = 7) => el.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: kind, isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: 0.5, clientX: x, clientY: y, bubbles: true, cancelable: true }));
		const draw = async (x, y) => {
			fire("pointerdown", x, y);
			for (let i = 1; i <= 8; i++) fire("pointermove", x + i * 5, y + (i % 2) * 6);
			fire("pointerup", x + 40, y);
			await wait(200);
		};
		const inks = () => [...window.nodes.values()].filter((n) => window.nodes.get(n.id).getData()["x-opc"]?.kind === "ink");
		const s0 = q(".opc-gp-sheet").getBoundingClientRect();
		const [px, py] = [s0.left + s0.width * 0.4, s0.top + s0.height * 0.75];
		await draw(px, py);
		let [n] = inks();
		if (inks().length !== 1 || window.nodes.get(n.id).getData()["x-opc"].page !== "~grid-pages") out.push(`writing on the page: ${inks().length} drawings, page ${n && window.nodes.get(n.id).getData()["x-opc"].page}`);
		const seen = q(".opc-gp-ink g[data-id]")?.getBoundingClientRect();
		if (!seen || Math.abs(seen.left - px) > 6 || Math.abs(seen.width - 40) > 10 || Math.abs(seen.top - py) > 6) out.push(`the ink is not where the pen passed: ${JSON.stringify(seen)} for ${px}, ${py}`);
		// Zoomed in a lot: still exact, still on the same drawing's place.
		gp.zoomBy(30, { x: px, y: py });
		await draw(px + 60, py + 60);
		const all = [...document.querySelectorAll(".opc-gp-ink g[data-id] path")].map((p) => p.getBoundingClientRect());
		if (!all.some((b) => Math.abs(b.left - px - 60) < 6 && Math.abs(b.width - 40) < 12)) out.push(`at zoom ${gp.zoom} the ink is not where the pen passed: ${JSON.stringify(all.map((b) => [b.left, b.width]))}`);
		// On a cell: the card's own.
		gp.fit(true, 0);
		gp.zoomBy(1.6);
		gp.scrollToGrid("R");
		await wait(500);
		const c = q('.opc-toc[data-grid="R"] .opc-toc-cell[data-id="A"]').getBoundingClientRect();
		const before = inks().length;
		await draw(c.left + 20, c.top + c.height / 2);
		const mine = inks().filter((k) => window.nodes.get(k.id).getData()["x-opc"].anchor === "A");
		if (inks().length !== before + 1 || mine.length !== 1 || mine[0].getData()["x-opc"].page === "~grid-pages") out.push(`writing on a cell: ${JSON.stringify(inks().map((k) => [window.nodes.get(k.id).getData()["x-opc"].anchor, window.nodes.get(k.id).getData()["x-opc"].page]))}`);
		await wait(200);
		if (!q('.opc-toc[data-grid="R"] .opc-toc-cell[data-id="A"] .opc-columns-ink path, .opc-toc[data-grid="R"] .opc-columns-ink path')) out.push("ink on the cell is not shown");
		// On the desk nothing is written.
		gp.fit(true, 0);
		const k = inks().length;
		await draw(stage.left + 30, stage.top + 300);
		if (inks().length !== k) out.push("the pen wrote on the desk");
		// A finger moves the page while the pen is on.
		const was = { ...gp.cam };
		gp.zoomBy(3);
		const from = { ...gp.cam };
		fire("pointerdown", 600, 400, "touch", 9);
		await wait(300);
		for (let i = 1; i <= 8; i++) { fire("pointermove", 600, 400 - i * 10, "touch", 9); await wait(16); }
		fire("pointerup", 600, 320, "touch", 9);
		await wait(50);
		if (Math.abs(gp.cam.y - from.y) < 5) out.push(`a finger does not move the page while writing (${was.y} ${from.y} ${gp.cam.y})`);
		if (inks().length !== k) out.push("a finger wrote");
		gp.toggleInk();
		await wait(100);
		if (q(".opc-ink-overlay")) out.push("the pen did not stop");
		gp.fit(true, 0);
		return out;
	}, TOP);
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/gp-sheets.png` });
	return [...out, ...errors].join("; ");
}

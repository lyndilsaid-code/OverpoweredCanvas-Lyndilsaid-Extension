export const id = "imap-stop";
export const bug = "Infinite mind map: a saved view stops where a deeper saved view starts (that card ends it, with a sign that opens the deeper view); the arrows move along the branches and, past a view's end, into the deeper view or back out to the view that holds it (on the card where the deeper view started, the next arrow back to its first card); a view opens zoomed on its first card; the stop can be turned off";

const shown = (page) => page.evaluate(() => Object.fromEntries(window.imap.debugState().shown.map((s) => [s.id, s])));
const ids = (s) => Object.keys(s).sort().join(",");
// Is the card in the middle of the screen, at its own size (as a tap on it shows it)?
const centered = (page, id) =>
	page.evaluate((id) => {
		const c = window.imap.debugState().shown.find((s) => s.id === id);
		if (!c) return `${id} not shown`;
		const W = window.imap.el.clientWidth;
		const H = window.imap.el.clientHeight;
		const off = Math.hypot(c.x + c.w / 2 - W / 2, c.y + c.h / 2 - H / 2);
		return off < 4 && c.w > 100 ? "" : `${id} at ${c.x.toFixed(0)},${c.y.toFixed(0)} ${c.w.toFixed(0)}x${c.h.toFixed(0)} (screen ${W}x${H})`;
	}, id);

export async function run(page, h) {
	const cards = [["N", "Malattia"], ["Pat", "Patogenesi"], ["Mec", "Meccanismo d'azione"], ["Gene", "Gene X"], ["GK", "Funzione del gene"], ["Dia", "Diagnosi"]];
	await h.board(cards.map(([id, text], i) => ({ id, text, x: 300 * i, y: 80 * i, width: 160, height: 60 })));
	await page.evaluate(() => {
		const e = (a, b) => ({ id: `${a}-${b}`, fromNode: a, toNode: b, fromSide: "right", toSide: "left" });
		window.canvasRef.importData({ nodes: [], edges: [e("N", "Pat"), e("N", "Dia"), e("Pat", "Mec"), e("Mec", "Gene"), e("Gene", "GK")] });
		window.openMap({});
		for (const c of ["Gene", "Pat"]) {
			window.imap.setSolo(c);
			window.imap.saveView();
		}
		window.imap.setSolo(null);
		window.imap.openView(window.rootData.imapViews.find((v) => v.card === "Pat").id);
	});
	await h.wait(200);
	let s = await shown(page);
	if (ids(s) !== "Gene,Mec,Pat") return `the Patogenesi view should stop at the gene: ${ids(s)}`;
	// Opened from the index: zoomed on its first card, as a tap on it (17 Dec: it showed the whole branch).
	let c = await centered(page, "Pat");
	if (c) return `the Patogenesi view does not zoom on its first card: ${c}`;
	// The sign on the gene opens the gene's view.
	const dot = await page.evaluate(() => {
		const g = document.querySelector(".opc-imap-stop-dot circle");
		if (!g) return null;
		const box = window.imap.el.getBoundingClientRect();
		return { x: box.left + Number(g.getAttribute("cx")), y: box.top + Number(g.getAttribute("cy")) };
	});
	if (!dot) return "no sign where the view stops";
	await page.evaluate(async ({ x, y }) => {
		const fire = (t) => window.imap.el.dispatchEvent(new PointerEvent(t, { pointerId: 61, pointerType: "pen", clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: t === "pointerup" ? 0 : 1 }));
		fire("pointerdown");
		fire("pointerup");
		await new Promise((r) => setTimeout(r, 200));
	}, dot);
	s = await shown(page);
	if (ids(s) !== "GK,Gene") return `the sign did not open the gene's view: ${ids(s)}`;
	c = await centered(page, "Gene");
	if (c) return `the gene's view does not zoom on its first card: ${c}`;
	// An arrow toward the parent, from the start of the gene's view: back to Patogenesi.
	await page.evaluate(() => window.imap.step("left"));
	await h.wait(200);
	if ((await page.evaluate(() => window.imap.solo)) !== "Pat") return `the arrow back did not return to the Patogenesi view (${await page.evaluate(() => window.imap.solo)})`;
	// First on the card where the gene's view started (the end of Patogenesi), then the next arrow
	// toward the parent goes to the first card of Patogenesi, zoomed.
	c = await centered(page, "Gene");
	if (c) return `back in Patogenesi the gene card is not in view: ${c}`;
	await page.evaluate(() => window.imap.step("left"));
	await h.wait(800);
	if ((await page.evaluate(() => window.imap.focus)) !== "Pat") return `the second arrow back went to ${await page.evaluate(() => window.imap.focus)}, not the view's first card`;
	c = await centered(page, "Pat");
	if (c) return `the second arrow back does not zoom on Patogenesi: ${c}`;
	// Arrows along the branch: Patogenesi -> Meccanismo -> Gene -> (end of the view) into the gene's view.
	await page.evaluate(() => {
		window.imap.focus = "Pat";
	});
	const path = [];
	for (let i = 0; i < 3; i++) {
		await page.evaluate(() => window.imap.step("right"));
		await h.wait(350);
		path.push(await page.evaluate(() => `${window.imap.focus}@${window.imap.solo}`));
	}
	if (path.join(" ") !== "Mec@Pat Gene@Pat Gene@Gene") return `arrows went: ${path.join(" ")}`;
	// The on-screen arrows are there.
	if (!(await page.$(".opc-imap-arrows .opc-imap-arrow.is-right"))) return "no on-screen arrows while a view is shown";
	// The stop turned off: the whole branch.
	await page.evaluate(() => {
		window.imap.host.updateSettings({ stopAtViews: false });
		window.imap.openView(window.rootData.imapViews.find((v) => v.card === "Pat").id);
	});
	await h.wait(200);
	s = await shown(page);
	if (ids(s) !== "GK,Gene,Mec,Pat") return `with the stop off the view should show the whole branch: ${ids(s)}`;
}

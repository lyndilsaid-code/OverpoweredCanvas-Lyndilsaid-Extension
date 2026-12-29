export const id = "imap-view-links";
export const bug = "Infinite mind map (17 Dec 22:25): a deeper saved view still showed inside the view above it; it ends at that view's first card, with a link sign that opens it. 28 Dec: the map was cut so even when not going from view to view, and those cards had lost their look (a pill): now they look as always and the map is whole unless asked";

const shown = (page) => page.evaluate(() => [...window.imap.placed.keys()].sort().join(","));
const signs = (page) => page.evaluate(() => document.querySelectorAll(".opc-imap-stop-dot").length);
// How a card is drawn: its classes, its own size and its text.
const look = (page, id) =>
	page.evaluate((id) => {
		const c = document.querySelector(`.opc-imap-card[data-id="${id}"]`);
		return c && `${[...c.classList].filter((x) => !/^(is-|mobile)/.test(x)).join(".")} ${c.offsetWidth}x${c.offsetHeight} ${c.textContent.trim()}`;
	}, id);

export async function run(page, h) {
	const cards = [["N", "Malattia"], ["Tipi", "Tipi calcolo"], ["Ca", "Calcio"], ["Cis", "Calcoli di cisteina"], ["Rari", "Sono i calcoli più rari"], ["Dia", "Diagnosi"]];
	await h.board(cards.map(([id, text], i) => ({ id, text, x: 300 * i, y: 80 * i, width: 160, height: 60 })));
	await page.evaluate(() => {
		const e = (a, b) => ({ id: `${a}-${b}`, fromNode: a, toNode: b, fromSide: "right", toSide: "left" });
		window.canvasRef.importData({ nodes: [], edges: [e("N", "Tipi"), e("N", "Dia"), e("Tipi", "Ca"), e("Tipi", "Cis"), e("Cis", "Rari")] });
		window.openMap({});
		for (const c of ["Cis", "Tipi"]) {
			window.imap.setSolo(c);
			window.imap.saveView();
		}
		window.imap.setSolo(null);
	});
	await h.wait(300);
	let s = await shown(page);
	if (s !== "Ca,Cis,Dia,N,Rari,Tipi") return `not going from view to view, the map should be whole: ${s}`;
	if (await signs(page)) return "link signs on the whole map";
	const usual = { Cis: await look(page, "Cis"), Tipi: await look(page, "Tipi") };
	await page.evaluate(() => {
		window.imap.openView(window.rootData.imapViews.find((v) => v.card === "Tipi").id);
		window.imap.refreshAll();
	});
	await h.wait(300);
	s = await shown(page);
	if (s !== "Ca,Cis,Tipi") return `the Tipi view should end at the cisteina card: ${s}`;
	if ((await look(page, "Cis")) !== usual.Cis) return `the card that leads to a view lost its look: ${await look(page, "Cis")}, not ${usual.Cis}`;
	if ((await signs(page)) !== 1) return `${await signs(page)} link signs beside the cisteina card`;
	if (process.env.SHOT) await page.screenshot({ path: "/tmp/w/imap/view-link.png" });
	// A tap on the sign opens the deeper view.
	const r = await page.evaluate(() => {
		const b = document.querySelector(".opc-imap-stop-dot circle").getBoundingClientRect();
		return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
	});
	await page.evaluate(async ({ x, y }) => {
		const el = window.imap.el;
		const t = document.elementFromPoint(x, y) ?? el;
		const fire = (type) => t.dispatchEvent(new PointerEvent(type, { pointerId: 81, pointerType: "touch", clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
		fire("pointerdown");
		await new Promise((res) => setTimeout(res, 40));
		fire("pointerup");
		await new Promise((res) => setTimeout(res, 400));
	}, r);
	if ((await page.evaluate(() => window.imap.solo)) !== "Cis") return `a tap on the sign did not open the cisteina view (zoomed on ${await page.evaluate(() => window.imap.solo)})`;
	if (await signs(page)) return "in its own view the cisteina card still has a sign";
	// Going from view to view in the whole map: it ends at its top view.
	await page.evaluate(() => {
		window.imap.setSolo(null);
		window.imap.refreshAll();
	});
	await h.wait(300);
	s = await shown(page);
	if (s !== "Dia,N,Tipi") return `going from view to view, the whole map should end at Tipi: ${s}`;
	if ((await look(page, "Tipi")) !== usual.Tipi) return `the top view's card lost its look: ${await look(page, "Tipi")}`;
	// The button on the bar turns it off: whole again; a branch zoomed without it shows everything.
	await page.click('.opc-imap-seg.is-views button[aria-label="Saved views"]');
	if (!(await page.evaluate(() => !!window.lastMenu.click("Go from view to view")))) return "Saved views has no way to go from view to view";
	await h.wait(300);
	s = await shown(page);
	if (s !== "Ca,Cis,Dia,N,Rari,Tipi" || (await signs(page))) return `turned off, the map should be whole: ${s}`;
	await page.evaluate(() => window.imap.setSolo("Tipi"));
	await h.wait(300);
	s = await shown(page);
	if (s !== "Ca,Cis,Rari,Tipi") return `a branch zoomed without views should show everything: ${s}`;
}

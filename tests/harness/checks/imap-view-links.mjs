export const id = "imap-view-links";
export const bug = "Infinite mind map (17 Dec 22:25): a deeper saved view still showed inside the view above it; it must be only a link there (a pill with its name that opens it), and the whole map links to its top views the same way";

const shown = (page) => page.evaluate(() => window.imap.debugState().shown.map((s) => s.id).sort().join(","));
const link = (page, id) => page.evaluate((id) => !!document.querySelector(`.opc-imap-card.opc-imap-view-link[data-id="${id}"]`), id);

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
		window.imap.openView(window.rootData.imapViews.find((v) => v.card === "Tipi").id);
		window.imap.refreshAll();
	});
	await h.wait(300);
	let s = await shown(page);
	if (s !== "Ca,Cis,Tipi") return `the Tipi view should end at the cisteina link: ${s}`;
	if (!(await link(page, "Cis"))) return "the deeper view is drawn as its card, not as a link";
	if (process.env.SHOT) await page.screenshot({ path: "/tmp/w/imap/view-link.png" });
	// A tap on the link opens the deeper view.
	const r = await page.evaluate(() => {
		const b = document.querySelector('.opc-imap-card[data-id="Cis"]').getBoundingClientRect();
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
	if ((await page.evaluate(() => window.imap.solo)) !== "Cis") return `a tap on the link did not open the cisteina view (zoomed on ${await page.evaluate(() => window.imap.solo)})`;
	if (await link(page, "Cis")) return "in its own view the cisteina card is still a link";
	// The whole map: the top view is a link too.
	await page.evaluate(() => {
		window.imap.setSolo(null);
		window.imap.refreshAll();
	});
	await h.wait(300);
	s = await shown(page);
	if (s !== "Dia,N,Tipi") return `the whole map should end at the Tipi link: ${s}`;
	if (!(await link(page, "Tipi"))) return "the top view is not a link in the whole map";
}

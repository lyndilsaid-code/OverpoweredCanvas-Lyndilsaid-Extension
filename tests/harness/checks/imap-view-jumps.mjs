export const id = "imap-view-jumps";
export const bug = "Infinite mind map, saved views (17 Dec 21:50, asked twice): back from a deeper view goes to the card where it starts in the view above (its last card), back again to that view's first card, back again to the card where that view starts one level up; forward goes straight to the first card of the next deeper view; the arrows land on a sibling instead; the index shows names without highlight code";

const state = (page) => page.evaluate(() => `${window.imap.focus}@${window.imap.solo ?? "map"}`);

export async function run(page, h) {
	const cards = [["N", "Malattia"], ["Tipi", "Tipi calcolo"], ["Ca", "Calcio"], ["Cis", 'Calcoli di <mark style="background: #f75a0080;">cisteina</mark>'], ["Sib", "Calcoli vescicali"], ["Rari", "Sono i calcoli più rari"], ["Dia", "Diagnosi"]];
	await h.board(cards.map(([id, text], i) => ({ id, text, x: 300 * i, y: 80 * i, width: 160, height: 60 })));
	await page.evaluate(() => {
		const e = (a, b) => ({ id: `${a}-${b}`, fromNode: a, toNode: b, fromSide: "right", toSide: "left" });
		window.canvasRef.importData({ nodes: [], edges: [e("N", "Tipi"), e("N", "Dia"), e("Tipi", "Ca"), e("Tipi", "Cis"), e("Tipi", "Sib"), e("Cis", "Rari")] });
		window.openMap({});
		for (const c of ["Cis", "Tipi"]) {
			window.imap.setSolo(c);
			window.imap.saveView();
		}
		window.imap.setSolo(null);
		window.imap.openView(window.rootData.imapViews.find((v) => v.card === "Cis").id);
	});
	await h.wait(300);
	// The index shows names as text, without the highlight's code (17 Dec 21:50).
	const names = await page.evaluate(() => window.imap.viewsIndex().map((e) => window.imap.viewName(e.view)));
	if (names.some((n) => n.includes("<"))) return `the views' index shows code in names: ${names.join(" | ")}`;
	if ((await state(page)) !== "Cis@Cis") return `the cisteina view did not open on its first card: ${await state(page)}`;
	const steps = [];
	// Back, with the on-screen button.
	const btn = await page.$(".opc-imap-arrows .opc-imap-arrow.is-view-out");
	if (!btn) return "no on-screen button to go back between views";
	await btn.click();
	await h.wait(800);
	steps.push(await state(page));
	for (let i = 0; i < 2; i++) {
		await page.evaluate(() => window.imap.viewOut());
		await h.wait(800);
		steps.push(await state(page));
	}
	if (steps.join(" ") !== "Cis@Tipi Tipi@Tipi Tipi@map") return `back between views went: ${steps.join(" ")} (expected Cis@Tipi Tipi@Tipi Tipi@map)`;
	// Forward: straight into the next deeper view's first card.
	const fwd = [];
	for (let i = 0; i < 2; i++) {
		await page.evaluate(() => window.imap.viewIn());
		await h.wait(800);
		fwd.push(await state(page));
	}
	if (fwd.join(" ") !== "Tipi@Tipi Cis@Cis") return `forward between views went: ${fwd.join(" ")} (expected Tipi@Tipi Cis@Cis)`;
	if (!(await page.$(".opc-imap-arrows .opc-imap-arrow.is-view-in"))) return "no on-screen button to go into the next view";
	// The arrows: back from the deeper view, then toward the parent: the view's first card, not a sibling.
	await page.evaluate(() => window.imap.step("left"));
	await h.wait(800);
	const a1 = await state(page);
	await page.evaluate(() => window.imap.step("left"));
	await h.wait(800);
	const a2 = await state(page);
	if (`${a1} ${a2}` !== "Cis@Tipi Tipi@Tipi") return `arrows back went: ${a1} ${a2} (expected Cis@Tipi Tipi@Tipi)`;
}

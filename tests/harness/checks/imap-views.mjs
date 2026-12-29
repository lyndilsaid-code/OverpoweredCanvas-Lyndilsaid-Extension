export const id = "imap-views";
export const bug = "Infinite mind map saved views: a zoomed branch saved from the bar; the Saved views menu lists them in the map's outline order whatever order they were saved in, a view inside another's branch one level in; opening one shows its branch; a second way to show it (another layout) is kept and chosen; the window renames and deletes";

const shown = (page) => page.evaluate(() => Object.fromEntries(window.imap.debugState().shown.map((s) => [s.id, s])));
const ids = (s) => Object.keys(s).sort().join(",");

export async function run(page, h) {
	const cards = [
		["N", "Malattia"], ["Gen", "Generalità"], ["Pat", "Patogenesi"], ["Mec", "Meccanismo d'azione"], ["Gene", "Gene X"],
		["Dia", "Diagnosi"], ["Str", "Esami strumentali"], ["Lab", "Esami di laboratorio"], ["Ter", "Terapia"],
	];
	await h.board(cards.map(([id, text], i) => ({ id, text, x: 300 * i, y: 80 * i, width: 160, height: 60 })));
	await page.evaluate(() => {
		const e = (a, b) => ({ id: `${a}-${b}`, fromNode: a, toNode: b, fromSide: "right", toSide: "left" });
		window.canvasRef.importData({ nodes: [], edges: [e("N", "Gen"), e("N", "Pat"), e("N", "Dia"), e("N", "Ter"), e("Pat", "Mec"), e("Mec", "Gene"), e("Dia", "Str"), e("Dia", "Lab")] });
		window.openMap({});
	});
	await h.wait(200);
	const barButton = (label) => page.evaluate((label) => {
		const b = [...document.querySelectorAll(".opc-imap-bar button")].find((b) => b.getAttribute("aria-label") === label);
		if (!b) return "missing";
		b.click();
		return "ok";
	}, label);
	// Saved out of order: Diagnosi, Patogenesi, the gene, Generalità, then the two exams (lab first).
	for (const card of ["Dia", "Pat", "Gene", "Gen", "Lab", "Str"]) {
		await page.evaluate((c) => window.imap.setSolo(c), card);
		if ((await barButton("Save this view")) === "missing") return `no Save this view button while zoomed on ${card}: ${await page.evaluate(() => [...document.querySelectorAll(".opc-imap-bar button")].map((b) => b.getAttribute("aria-label")).join("|"))} solo=${await page.evaluate(() => window.imap.solo)}`;
	}
	const saved = await page.evaluate(() => (window.rootData.imapViews ?? []).map((v) => v.card).join(","));
	if (saved !== "Dia,Pat,Gene,Gen,Lab,Str") return `views saved: ${saved}`;
	await barButton("Saved views");
	const menu = await page.evaluate(() => window.lastMenu.dump().filter((x) => typeof x === "string" && x !== "---").map((x) => x.replace(/\u2003/g, "  ").replace(/ ✓$/, "")));
	const want = ["Go from view to view", "Generalità", "Patogenesi", "  └ Gene X", "Diagnosi", "  └ Esami strumentali", "  └ Esami di laboratorio", "Manage saved views…"];
	if (JSON.stringify(menu) !== JSON.stringify(want)) return `index: ${JSON.stringify(menu)}`;
	// Opening a view shows its branch.
	await page.evaluate(() => window.imap.setSolo(null));
	await barButton("Saved views");
	await page.evaluate(() => window.lastMenu.click("Diagnosi"));
	await h.wait(150);
	if (ids(await shown(page)) !== "Dia,Lab,Str") return `the Diagnosi view shows ${ids(await shown(page))}`;
	// Another way to show it: a layout to the left, saved as a second way.
	await page.evaluate(() => {
		window.imap.soloShape = "left";
		window.imap.refreshAll();
	});
	await barButton("Save this view");
	await page.evaluate(() => window.lastMenu.click("Save as another way to show it"));
	const v = await page.evaluate(() => window.rootData.imapViews.find((x) => x.card === "Dia"));
	if (v.looks?.length !== 2 || v.looks[1].shape !== "left" || v.look !== 1) return `second way not kept: ${JSON.stringify(v)}`;
	// Back to the first way from the bar, then the second again.
	await barButton("Saved views");
	await page.evaluate(() => window.lastMenu.click("Ways to show this view"));
	const looks = await page.evaluate(() => window.lastMenu.dump());
	await page.evaluate(() => window.lastMenu.click(window.lastMenu.items[0].title));
	await h.wait(150);
	let s = await shown(page);
	if (!(s.Str.x > s.Dia.x)) return `first way (map's layout) not shown: ${JSON.stringify(looks)}`;
	await barButton("Saved views");
	await page.evaluate(() => window.lastMenu.click("Ways to show this view"));
	await page.evaluate(() => window.lastMenu.click(window.lastMenu.items[1].title));
	await h.wait(150);
	s = await shown(page);
	if (!(s.Str.x < s.Dia.x)) return "second way (to the left) not shown";
	// The view fits the branch as laid out in that way (all its cards on screen), not where it was before.
	if (ids(s) !== "Dia,Lab,Str") return `the second way does not show the whole branch on screen: ${ids(s)}`;
	await page.evaluate(() => window.imap.openView(window.rootData.imapViews.find((x) => x.card === "Dia").id, 1));
	await h.wait(100);
	const fit = await page.evaluate(() => {
		const box = window.imap.el.getBoundingClientRect();
		return window.imap.debugState().shown.every((c) => c.x >= -1 && c.y >= -1 && c.x + c.w <= box.width + 1 && c.y + c.h <= box.height + 1);
	});
	if (!fit) return "opening a view in another layout left cards off screen";
	// The window: rename a view, delete another.
	await barButton("Saved views");
	await page.evaluate(() => window.lastMenu.click("Manage saved views…"));
	const done = await page.evaluate(() => {
		const el = window.lastModal.contentEl;
		const row = (card) => el.querySelector(`.opc-imap-view-row[data-view="${window.rootData.imapViews.find((v) => v.card === card).id}"]`);
		const name = row("Gen").querySelector(".opc-imap-view-name");
		name.value = "Intro";
		name.dispatchEvent(new Event("change"));
		row("Gene").querySelector(".opc-imap-view-delete").click();
		return window.rootData.imapViews.map((v) => `${v.card}:${v.name ?? ""}`).join(",");
	});
	if (done !== "Dia:,Pat:,Gen:Intro,Lab:,Str:") return `after rename and delete: ${done}`;
}

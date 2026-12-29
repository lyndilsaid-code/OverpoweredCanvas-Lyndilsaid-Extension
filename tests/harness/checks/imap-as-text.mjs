export const id = "imap-as-text";
export const bug = "Infinite mind map: the zoomed branch shown as text on enhanced Markdown sheets (first card a heading, the others list items by level); changing a line's words changes its card, adding a line is refused and undone; Back to the map closes it";

export async function run(page, h) {
	const cards = [["N", "Malattia"], ["Pat", "Patogenesi"], ["Mec", "Meccanismo"], ["Gene", "Gene [[X]]"], ["Dia", "Diagnosi"]];
	await h.board(cards.map(([id, text], i) => ({ id, text, x: 300 * i, y: 80 * i, width: 160, height: 60 })));
	await page.evaluate(() => {
		const e = (a, b) => ({ id: `${a}-${b}`, fromNode: a, toNode: b, fromSide: "right", toSide: "left" });
		window.canvasRef.importData({ nodes: [], edges: [e("N", "Pat"), e("N", "Dia"), e("Pat", "Mec"), e("Mec", "Gene")] });
		window.openMap({});
		window.imap.setSolo("Pat");
	});
	await h.wait(150);
	const clicked = await page.evaluate(() => {
		const b = [...document.querySelectorAll(".opc-imap-bar button")].find((x) => x.getAttribute("aria-label") === "Show this map as…");
		b?.click();
		return !!b && !!window.lastMenu.click("Show this branch as text");
	});
	if (!clicked) return "no Show this branch as text button";
	await h.wait(300);
	const text = await page.evaluate(() => window.branchSheets?.text);
	if (text !== "# Patogenesi\n\n- Meccanismo\n  - Gene [[X]]\n") return `branch text: ${JSON.stringify(text)}`;
	if (!(await page.$(".opc-imap-text .opc-smd-sheet .opc-smd-block"))) return "the sheets are not shown over the map";
	// A word changed through the sheets' editor: the card changes, its link kept.
	await page.evaluate(async () => {
		const sh = window.branchSheets;
		const i = sh.blocks.findIndex((b) => b.body === "Meccanismo");
		sh.startEdit(i);
		const ta = document.querySelector(".opc-smd-editor");
		ta.value = "- Meccanismo d'azione";
		sh.commitEdit();
		await new Promise((r) => setTimeout(r, 100));
	});
	const mec = await page.evaluate(() => window.nodes.get("Mec").text);
	if (mec !== "Meccanismo d'azione") return `the card did not follow the text: ${JSON.stringify(mec)}`;
	// A new line is refused: the text goes back.
	await page.evaluate(async () => {
		const sh = window.branchSheets;
		sh.startEdit("end");
		document.querySelector(".opc-smd-editor").value = "- Nuova";
		sh.commitEdit();
		await new Promise((r) => setTimeout(r, 150));
	});
	const after = await page.evaluate(() => ({ text: window.branchSheets.text, n: window.nodes.size, notice: (window.notices ?? []).at(-1) }));
	if (after.text.includes("Nuova")) return "an added line stayed in the text";
	if (after.n !== 5) return "an added line made a card";
	if (!/only the words/.test(after.notice ?? "")) return `no notice for the refused line: ${after.notice}`;
	// Back to the map.
	await page.evaluate(() => document.querySelector(".opc-imap-text-back").click());
	await h.wait(150);
	if (await page.$(".opc-imap-text")) return "Back to the map did not close the text";
	const ids = await page.evaluate(() => window.imap.debugState().shown.map((s) => s.id).sort().join(","));
	if (ids !== "Gene,Mec,Pat") return `after the text the zoom should still show the branch: ${ids}`;
}

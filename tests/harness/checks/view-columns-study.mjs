export const id = "view-columns-study";
export const bug = "Column view, flash cards in place (30 Dec 18:47): the branches gone through mother first from a place chosen, everything marked on the cards in sight covered, shown by a tap, the answers kept on the card, only the missed ones again";

const spec = [["R", "Root"], ["m", "First ==branch== here"], ["n", "Second branch"], ["a", "The ==femur== is long"], ["b", "A ==framed== word and ==another=="], ["x", "Below b"], ["c", "Plain sentence without anything marked inside"]];
const nodes = spec.map(([id, text], i) => ({ id, type: "text", text, x: 300 * (id === "R" ? 0 : 1), y: i * 100, width: 260, height: 80 }));
const edges = [["R", "m"], ["R", "n"], ["m", "a"], ["m", "b"], ["b", "x"], ["n", "c"]].map(([fromNode, toNode]) => ({ id: `e${toNode}`, fromNode, toNode, fromSide: "right", toSide: "left" }));

export async function run(page, h) {
	const shot = async (n) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${n}.png` });
	const look = () => page.evaluate(() => {
		const el = document.querySelector(".opc-columns");
		const covered = (c) => [...c.querySelectorAll(".opc-fc-hide")].filter((x) => getComputedStyle(x).color === "rgba(0, 0, 0, 0)").map((x) => x.textContent);
		const st = el.querySelector(".opc-columns-study");
		return { now: el.querySelector(".is-current")?.dataset.id, cards: Object.fromEntries([...el.querySelectorAll(".opc-columns-card")].map((c) => [c.dataset.id, covered(c)])), count: st?.querySelector(".opc-columns-study-count")?.textContent, buttons: st ? [...st.querySelectorAll("[data-study]")].map((b) => b.dataset.study).join() : null, tools: [...el.querySelectorAll(".opc-columns-tools [data-tool]")].map((b) => b.dataset.tool).join() };
	});
	const press = async (sel) => { await page.click(sel); await h.wait(350); return look(); };
	const st = (n) => press(`[data-study="${n}"]`);
	await page.addStyleTag({ content: ":root{--size-2-1:2px;--size-2-2:4px;--size-2-3:6px;--size-4-2:8px;--size-4-3:12px;--size-4-4:16px}" });
	for (const way of ["line", "last", "names"]) {
		await h.board([]);
		await page.evaluate(([n, e, way]) => {
			document.querySelectorAll(".opc-columns, .opc-paper").forEach((x) => x.remove());
			window.kept = undefined;
			window.rootData = {};
			window.canvasRef.importData({ nodes: n, edges: e });
			window.enableModes();
			document.body.classList.add("opc-mod-flashcards");
			Object.assign(window.moduleSettings.presentation.settings, { columnVertical: false, columnWays: way });
		}, [nodes, edges, way]);
		await page.evaluate(() => window.openModes([{ id: "columns", state: { card: "m", zoom: 1 } }]));
		await h.wait(400);
		let l = await press('[data-tool="study"]');
		await shot(`st-${way}`);
		if (l.now !== "m" || l.count !== "1 / 4") return `${way}: does not start from the card in hand: ${JSON.stringify(l)}`;
		if (l.cards.m.join() !== "branch" || l.cards.a.join() !== "femur" || l.cards.b.join() !== "framed,another") return `${way}: not everything marked is covered: ${JSON.stringify(l.cards)}`;
		if (l.tools.includes("move") || l.tools.includes("pick")) return `${way}: editing tools stay while studying`;
		if (await page.evaluate(() => [...document.querySelectorAll(".opc-columns-name, .opc-columns-grids .opc-toc-title")].some((e) => getComputedStyle(e).visibility !== "hidden"))) return `${way}: names give the covered words away`;
		l = await st("show");
		if (l.cards.m.length || l.cards.a.length !== 1 || !l.buttons.includes("again,hard,good,easy")) return `${way}: showing the card: ${JSON.stringify(l)}`;
		l = await st("again");
		if (l.now !== "a" || l.count !== "2 / 4") return `${way}: the next card is not the first child: ${JSON.stringify(l)}`;
		// A covered word by itself, then the rest by the card.
		l = await st("on");
		if (l.now !== "b") return `${way}: next goes to ${l.now}`;
		await page.click('.opc-columns-card[data-id="b"] .opc-fc-hide');
		l = await look();
		if (l.cards.b.join() !== "another" || l.now !== "b") return `${way}: a word tapped: ${JSON.stringify(l.cards)}`;
		await h.wait(350);
		await page.keyboard.press("Space");
		await h.wait(300);
		if ((await look()).cards.b.length) return `${way}: Space does not show the card`;
		await page.keyboard.press("3");
		await h.wait(350);
		l = await look();
		if (l.now !== "x" || l.count !== "4 / 4") return `${way}: after an answer by key: ${JSON.stringify(l)}`;
		if (!l.cards.x.length) return `${way}: a card with nothing marked asks nothing`;
		await st("show");
		l = await st("good");
		if (!l.buttons.includes("missed")) return `${way}: at the end: ${l.buttons}`;
		l = await st("missed");
		if (l.now !== "m" || l.count !== "1 / 1") return `${way}: only the missed: ${JSON.stringify(l)}`;
		const kept = await page.evaluate(() => ["m", "b"].map((i) => window.canvasRef.nodes.get(i).getData()["x-opc"]?.flash?.reps ?? JSON.stringify(window.canvasRef.nodes.get(i).getData())));
		if (kept.join() !== "0,1") return `${way}: the answers are not kept: ${kept}`;
		// Another place to start from: a branch, then the whole map.
		const titles = async () => { await st("from"); return page.evaluate(() => window.lastMenu.items.filter((i) => i.title).map((i) => i.title)); };
		const from = async (t) => { await page.evaluate((t) => window.lastMenu.click(t), t); await h.wait(350); return look(); };
		const list = await titles();
		l = await from(list.find((t) => t.includes("Second")));
		if (l.now !== "n" || l.count !== "1 / 2") return `${way}: starting from a branch: ${JSON.stringify([list, l])}`;
		await titles();
		l = await from(list[1]);
		if (l.now !== "R" || l.count !== "1 / 7") return `${way}: starting from the whole map: ${JSON.stringify([list, l])}`;
		l = await st("end");
		if (l.buttons !== null || Object.values(l.cards).some((c) => c.length)) return `${way}: the cover stays after the end`;
	}
	return "";
}

export const id = "smd-indent-table";
export const bug = "Enhanced Markdown (30 Dec 15:52): the indented table with infinite zoom as a conversion, in its three ways and both directions; every line in its own cell, none over another, inside the page; a tap picks the line; the text untouched";
const note = ["## Section", "", "- Topic", "\t- Alpha", "\t\t- One with a few more words to wrap in its cell", "\t\t\t- Deep", "\t\t\t- Deeper", "\t\t- Two", "\t- Beta", "\t\t- Bee", "\t- Gamma", "", "End."].join("\n");
const kids = { Topic: ["Alpha", "Beta", "Gamma"], Alpha: ["One", "Two"], One: ["Deep", "Deeper"], Beta: ["Bee"] };
export async function run(page, h) {
	await page.evaluate((t) => window.openMd(t, { portals: false }), note);
	await page.evaluate(() => window.smd.fitWidth());
	await page.evaluate(() => { const s = window.smd; s.select([s.blocks.findIndex((x) => x.body === "Topic")]); });
	await page.evaluate(() => document.querySelector(".opc-smd-linebar .opc-smd-line-convert").click());
	await h.wait(80);
	if (!(await page.$(".opc-smd-convert-pop .opc-smd-conv-kind-itable"))) return "no indented table in the conversion menu";
	await page.evaluate(() => document.querySelector(".opc-smd-convert-pop .opc-smd-conv-kind-itable").click());
	await h.wait(600);
	const id = await page.evaluate(() => window.smd.ranges[0]?.conv.id);
	if (!id) return "no part made";
	const look = () => page.evaluate((id) => {
		const el = document.querySelector(`.opc-smd-sheet .opc-smd-conv[data-conv="${id}"]`);
		const sheet = el.closest(".opc-smd-sheet").getBoundingClientRect();
		const r = (e) => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; };
		return {
			sheet: { x: sheet.left, w: sheet.width }, all: r(el),
			boxes: [...el.querySelectorAll(".opc-smd-conv-node")].map((e) => ({ n: e.textContent.trim().split(" ")[0], again: e.classList.contains("is-again"), ...r(e) })),
			cells: [...el.querySelectorAll(".opc-smd-it-cell")].map(r), titles: [...el.querySelectorAll(".opc-smd-it text")].map((e) => e.textContent), };
	}, id);
	const inside = (a, b, e = 0.4) => a.x >= b.x - e && a.y >= b.y - e && a.x + a.w <= b.x + b.w + e && a.y + a.h <= b.y + b.h + e;
	for (const flow of ["right", "down"]) for (const way of ["rows", "grid", "both"]) {
		await page.evaluate(([id, p]) => window.smd.setPartStyle(id, p), [id, { kids: way, flow }]);
		await h.wait(500);
		if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/smd-it-${flow}-${way}.png` });
		const l = await look();
		const what = `${flow}, ${way}`;
		const main = Object.fromEntries(l.boxes.filter((b) => !b.again).map((b) => [b.n, b]));
		if (Object.keys(main).length !== 9) return `${what}: lines shown: ${Object.keys(main)}`;
		for (const n of ["Topic", ...Object.values(kids).flat()]) if (!main[n]) return `${what}: ${n} is not in the table`;
		if (l.boxes.some((b) => b.again) !== (way === "both")) return `${what}: lines shown again: ${l.boxes.filter((b) => b.again).map((b) => b.n)}`;
		if (l.all.x < l.sheet.x - 1 || l.all.x + l.all.w > l.sheet.x + l.sheet.w + 1) return `${what}: past the page's edge`;
		for (const b of l.boxes) if (l.cells.filter((c) => inside(b, c)).length !== 1) return `${what}: ${b.n} is in ${l.cells.filter((c) => inside(b, c)).length} cells`;
		for (let i = 0; i < l.boxes.length; i++) for (let j = i + 1; j < l.boxes.length; j++) {
			const [a, b] = [l.boxes[i], l.boxes[j]];
			if (a.x + a.w > b.x + 1 && b.x + b.w > a.x + 1 && a.y + a.h > b.y + 1 && b.y + b.h > a.y + 1) return `${what}: ${a.n} lies over ${b.n}`;
		}
		for (const [m, list] of Object.entries(kids)) for (const k of list) if (flow === "right" ? main[k].x < main[m].x + main[m].w - 1 : main[k].y < main[m].y + main[m].h - 1) return `${what}: ${k} is not ${flow === "right" ? "beside" : "under"} ${m}`;
		if (!l.titles.includes("Alpha")) return `${what}: no title with the mother's name: ${l.titles}`;
	}
	// A tap picks its line.
	await page.evaluate(([id, p]) => window.smd.setPartStyle(id, p), [id, { kids: "rows", flow: "right" }]);
	await h.wait(500);
	const b = (await look()).boxes.find((x) => x.n === "Beta");
	await page.mouse.click(b.x + b.w / 2, b.y + b.h / 2);
	await h.wait(200);
	const picked = await page.evaluate(() => [...window.smd.selected].map((i) => window.smd.blocks[i].body));
	if (picked.join() !== "Beta") return `a tap on Beta picked ${JSON.stringify(picked)}`;
	return "";
}

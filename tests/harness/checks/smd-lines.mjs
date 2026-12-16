export const id = "smd-lines";
export const bug = "Enhanced Markdown (phase 4): tap selects a line, level up/down and many levels at once, hold and drag as child or sibling, lasso selects, pictures and drawings go beside the words";
const note = ["# Title", "", "- alpha", "- beta", "- gamma", "", "Closing words."].join("\n");
export async function run(page) {
	await page.evaluate((t) => window.openMd(t), note);
	await page.evaluate(() => window.smd.fitWidth());
	// A finger on a block: returns the view point of its middle-left part.
	const point = (i, fx = 20, fy = 0.5) =>
		page.evaluate(
			([i, fx, fy]) => {
				const base = document.querySelector(".opc-smd").getBoundingClientRect();
				const r = window.smd.blockRect(i);
				return { x: base.left + r.x + fx, y: base.top + r.y + r.h * fy };
			},
			[i, fx, fy],
		);
	const fire = (type, p, id = 7) =>
		page.evaluate(
			([type, p, id]) => {
				const target = document.elementFromPoint(p.x, p.y) ?? document.querySelector(".opc-smd");
				target.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: "touch", clientX: p.x, clientY: p.y, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
			},
			[type, p, id],
		);
	const text = () => page.evaluate(() => window.md.file);
	const blockIndex = (body) => page.evaluate((b) => window.smd.blocks.findIndex((x) => x.body === b), body);
	const settle = () => page.waitForTimeout(120);
	const press = (cls) =>
		page.evaluate((cls) => {
			const b = document.querySelector(`.opc-smd-linebar .${cls}`);
			if (!b) return `no ${cls} in the line tools`;
			b.click();
			return "";
		}, cls);

	// 1. A tap selects "beta"; its line tools show.
	let p = await point(await blockIndex("beta"));
	await fire("pointerdown", p);
	await fire("pointerup", p);
	if (!(await page.evaluate(() => document.querySelector(".opc-smd-linebar.is-shown")))) return "a tap did not show the line tools";
	// 2. One level deeper: beta becomes alpha's child.
	let err = await press("opc-smd-line-down");
	if (err) return err;
	await settle();
	if (!(await text()).includes("- alpha\n\t- beta\n- gamma")) return `level down did not indent beta: ${JSON.stringify(await text())}`;
	// The moved line stays selected; one level up puts it back.
	err = await press("opc-smd-line-up");
	if (err) return err;
	await settle();
	if ((await text()) !== note) return `level up did not bring beta back: ${JSON.stringify(await text())}`;
	// 3. The level chip: a heading jumps two levels at once (H1 -> H3).
	await page.evaluate(() => window.smd.select([0]));
	const chip = await page.evaluate(async () => {
		const c = document.querySelector(".opc-smd-linebar .opc-smd-line-level");
		if (!c) return "no level chip";
		c.click();
		await new Promise((r) => setTimeout(r, 30));
		const h3 = [...document.querySelectorAll(".opc-smd-level-pop .opc-smd-choice")].find((b) => b.textContent === "H3");
		if (!h3) return "no H3 in the level list";
		h3.click();
		return "";
	});
	if (chip) return chip;
	await settle();
	if (!(await text()).startsWith("### Title\n")) return `the level list did not make the heading H3: ${JSON.stringify((await text()).slice(0, 20))}`;
	await page.evaluate(() => window.smd.select([]));
	await page.evaluate(() => window.smd.undo());
	await settle();
	if ((await text()) !== note) return "undo did not bring the heading back";
	// 4. Hold "gamma" and drop it right of alpha's start: it becomes alpha's child.
	await page.evaluate(() => window.smd.select([]));
	p = await point(await blockIndex("gamma"));
	await fire("pointerdown", p);
	await page.waitForTimeout(560);
	if (!(await page.evaluate(() => document.querySelector(".opc-smd.is-dragging")))) return "a hold did not start dragging the line";
	const to = await point(await blockIndex("alpha"), 140, 0.7);
	await fire("pointermove", { x: to.x - 20, y: to.y });
	await fire("pointermove", to);
	const label = await page.evaluate(() => document.querySelector(".opc-smd-dropline.is-shown")?.dataset.label ?? "");
	await fire("pointerup", to);
	await settle();
	if (!(await text()).includes("- alpha\n\t- gamma\n- beta")) return `drop as child failed (indicator "${label}"): ${JSON.stringify(await text())}`;
	// Drop it back after alpha's line on its left part: sibling (after).
	p = await point(await blockIndex("gamma"));
	await fire("pointerdown", p);
	await page.waitForTimeout(560);
	const to2 = await point(await blockIndex("beta"), 8, 0.8);
	await fire("pointermove", { x: to2.x, y: to2.y - 4 });
	await fire("pointermove", to2);
	await fire("pointerup", to2);
	await settle();
	if (!(await text()).includes("- alpha\n- beta\n- gamma")) return `drop as sibling failed: ${JSON.stringify(await text())}`;
	// 5. The select tool's lasso round alpha and beta selects both.
	await page.evaluate(() => {
		window.smdSettings.tool = "select";
		window.smd.select([]);
	});
	const a = await point(await blockIndex("alpha"), 0, 0);
	const b = await point(await blockIndex("beta"), 0, 1);
	const ring = [
		{ x: a.x - 10, y: a.y - 3 },
		{ x: a.x + 260, y: a.y - 3 },
		{ x: b.x + 260, y: b.y + 2 },
		{ x: b.x - 10, y: b.y + 2 },
		{ x: a.x - 10, y: a.y - 2 },
	];
	await fire("pointerdown", ring[0], 9);
	for (const q of ring.slice(1)) await fire("pointermove", q, 9);
	await fire("pointerup", ring[ring.length - 1], 9);
	const sel = await page.evaluate(() => [...document.querySelectorAll(".opc-smd-block.is-selected")].map((e) => e.textContent.trim()));
	if (sel.length !== 2) return `the lasso selected ${sel.length} lines: ${JSON.stringify(sel)}`;
	// 6. A drawing goes beside the words of one selected line.
	await page.evaluate(() => {
		window.smdSettings.tool = "text";
		window.smd.select([window.smd.blocks.findIndex((x) => x.body === "Closing words.")]);
	});
	err = await press("opc-smd-line-drawing");
	if (err) return err;
	await settle();
	if (!(await text()).includes("Closing words. ![[Drawing 1.canvas]]")) return `the drawing was not put beside the words: ${JSON.stringify(await text())}`;
	return null;
}

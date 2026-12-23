export const id = "smd-zoom-grid";
export const bug = "Enhanced Markdown (23 Dec, session 12b): the zoom grid as a conversion (it replaces the old 'coming' item): a table of boxes; a box with children shows its sub-grid in its place once zoomed in on it, or by its button (all at once from the part's menu), or small under its text past a line; the depth cuts as in the other forms; the note's text never changes";
const note = ["## Section", "", "- Topic", "\t- Alpha", "\t\t- One", "\t\t\t- Deep", "\t\t- Two", "\t- Beta", "\t\t- Bee", "\t- Gamma", "", "End."].join("\n");
export async function run(page) {
	const wait = (ms = 400) => page.waitForTimeout(ms);
	await page.evaluate((t) => window.openMd(t, { portals: false }), note);
	await page.evaluate(() => window.smd.fitWidth());
	const idx = (body) => page.evaluate((b) => window.smd.blocks.findIndex((x) => x.body === b), body);
	const click = (sel) =>
		page.evaluate((sel) => {
			const el = document.querySelector(sel);
			if (!el) return `nothing at ${sel}`;
			el.click();
			return "";
		}, sel);
	const topic = await idx("Topic");
	await page.evaluate((i) => window.smd.select([i]), topic);
	let err = await click(".opc-smd-linebar .opc-smd-line-convert");
	if (err) return err;
	await wait(80);
	if (await page.evaluate(() => !!document.querySelector(".opc-smd-conv-kind-grid-soon"))) return "the old 'coming' grid item is still in the menu";
	err = await click(".opc-smd-convert-pop .opc-smd-conv-kind-zgrid");
	if (err) return `no zoom grid in the conversion menu: ${err}`;
	await wait(600);
	const id = await page.evaluate(() => window.smd.ranges[0]?.conv.id);
	if (!id) return "no part made";
	const state = () =>
		page.evaluate((id) => {
			const s = window.smd;
			const el = document.querySelector(`.opc-smd-sheet .opc-smd-conv[data-conv="${id}"]`);
			const cells = el ? [...el.querySelectorAll(":scope .opc-smd-conv-inner > .opc-smd-zg > .opc-smd-zg-cell")] : [];
			const name = (c) => s.blocks[Number(c.dataset.zg)].body;
			const title = (c) => c.querySelector(":scope > .opc-smd-conv-node");
			return {
				top: cells.map(name),
				open: el ? [...el.querySelectorAll(".opc-smd-zg-cell.is-open")].map(name) : [],
				hidden: el ? [...el.querySelectorAll(".opc-smd-zg-cell.is-open")].filter((c) => getComputedStyle(title(c)).display === "none").map(name) : [],
				pins: el ? [...el.querySelectorAll(".opc-smd-zg-pin")].map((p) => s.blocks[Number(p.dataset.zg)].body) : [],
				lines: el ? el.querySelectorAll(".opc-smd-zg-line").length : 0,
				boxes: el ? [...el.querySelectorAll(".opc-smd-conv-node")].map((n) => s.blocks[Number(n.dataset.index)].body) : [],
			};
		}, id);
	let s = await state();
	if (s.top.join() !== "Alpha,Beta,Gamma") return `the zoom grid does not show the children as its boxes: ${JSON.stringify(s)}`;
	if (s.open.length) return `at the page's size a sub-grid is already shown: ${s.open}`;
	// 1. Zoomed in on Alpha: its sub-grid shows in its place (its own text gives way).
	const zoomOn = async (name) => {
		for (let k = 0; k < 30; k++) {
			const done = await page.evaluate(
				([id, name]) => {
					const s = window.smd;
					const cell = [...document.querySelectorAll(`.opc-smd-sheet .opc-smd-conv[data-conv="${id}"] .opc-smd-zg-cell`)].find((c) => s.blocks[Number(c.dataset.zg)].body === name);
					if (!cell) return "gone";
					if (cell.classList.contains("is-open")) return "open";
					const r = cell.getBoundingClientRect();
					const v = s.el.getBoundingClientRect();
					s.zoomAt(1.2, r.left + r.width / 2 - v.left, r.top + r.height / 2 - v.top);
					return "";
				},
				[id, name],
			);
			if (done) return done;
			await wait(260);
		}
		return "never";
	};
	if ((await zoomOn("Alpha")) !== "open") return "zooming in on Alpha did not show its sub-grid";
	s = await state();
	if (!s.hidden.includes("Alpha")) return `shown in its place, Alpha's own text should give way: ${JSON.stringify(s)}`;
	if (!s.boxes.includes("One") || !s.boxes.includes("Two")) return `Alpha's sub-grid misses its children: ${s.boxes}`;
	// Back to the page's size: a box again.
	await page.evaluate(() => window.smd.fitWidth());
	await wait(700);
	if ((await state()).open.length) return "back at the page's size, the sub-grid did not close";
	// 2. By its button: only boxes with children have one; it opens and closes; all at once from the menu.
	await page.evaluate((id) => window.smd.setPartStyle(id, { reveal: "icon" }), id);
	await wait(600);
	s = await state();
	if (s.pins.sort().join() !== "Alpha,Beta") return `the sub-grid buttons should be on Alpha and Beta: ${s.pins}`;
	const pressPin = async (name) => {
		const at = await page.evaluate(
			([id, name]) => {
				const p = [...document.querySelectorAll(`.opc-smd-sheet .opc-smd-conv[data-conv="${id}"] .opc-smd-zg-pin`)].find((x) => window.smd.blocks[Number(x.dataset.zg)].body === name);
				if (!p) return null;
				const r = p.getBoundingClientRect();
				return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
			},
			[id, name],
		);
		if (!at) return false;
		await page.mouse.click(at.x, at.y);
		await wait(600);
		return true;
	};
	if (!(await pressPin("Beta"))) return "no button on Beta";
	s = await state();
	if (s.open.join() !== "Beta" || !s.boxes.includes("Bee")) return `the button did not show Beta's sub-grid: ${JSON.stringify(s)}`;
	await pressPin("Beta");
	if ((await state()).open.length) return "the button again did not make Beta a box again";
	await page.evaluate(() => window.smd.select([]));
	const icon = await page.evaluate((id) => {
		const el = document.querySelector(`.opc-smd-sheet .opc-smd-conv[data-conv="${id}"] .opc-smd-conv-icon`);
		el?.click();
		return !!el;
	}, id);
	if (!icon) return "no part icon";
	await wait(120);
	err = await click(".opc-smd-part-menu .opc-smd-zg-all");
	if (err) return `the part menu has no 'show every sub-grid': ${err}`;
	await wait(600);
	if ((await state()).open.sort().join() !== "Alpha,Beta") return "'show every sub-grid' did not open them all";
	// 3. Small under its text: the box keeps its text, a line, then the sub-grid.
	await page.evaluate((id) => window.smd.setPartStyle(id, { reveal: "inline" }), id);
	await wait(600);
	if ((await zoomOn("Alpha")) !== "open") return "small under the text: zooming in on Alpha did not show its sub-grid";
	s = await state();
	if (s.hidden.includes("Alpha") || !s.lines) return `small under the text: Alpha's text hidden or no line: ${JSON.stringify(s)}`;
	// 4. The depth cuts as in the other forms (the mother's box is level 1: Deep, level 4, is past a depth of 3).
	await page.evaluate((id) => window.smd.setPartStyle(id, { depth: 3, reveal: "icon" }), id);
	await page.evaluate(() => window.smd.fitWidth());
	await wait(600);
	s = await state();
	if (!s.open.includes("Alpha")) await pressPin("Alpha");
	s = await state();
	if (s.boxes.includes("Deep") || !s.boxes.includes("One")) return `the depth does not cut the zoom grid: ${s.boxes}`;
	if (await page.evaluate(() => window.md.writes.length)) return "the zoom grid changed the note's text";
}

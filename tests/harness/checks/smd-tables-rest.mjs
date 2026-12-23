export const id = "smd-tables-rest";
export const bug = "Enhanced Markdown tables (23 Dec, session 6): a depth for parts, deeper sub-outlines go on after the part (outline, headings, symbol, color, own indent, own section) with a sign in the box and a way back, a box's branch on its own, boxes colored by hand (lasso), the column table wraps at 5 entries and 5 columns, a box dragged to another column moves its line, every choice kept with the note";
const note = [
	"## Cardio",
	"",
	"- Hypertension",
	"\t- Causes",
	"\t\t- Salt",
	"\t\t- Stress",
	"\t- Care",
	"\t\t- Diet",
	"- Heart failure",
	"\t- Signs",
	"\t\t- Edema",
	"",
	"Closing words.",
].join("\n");
const cols = ["## Topics", "", ...Array.from({ length: 7 }, (_, g) => [`- Group ${g}`, ...Array.from({ length: g === 0 ? 8 : 2 }, (_, k) => `\t- Entry ${g}.${k}`)]).flat(), "", "End."].join("\n");
export async function run(page) {
	const wait = (ms = 300) => page.waitForTimeout(ms);
	await page.evaluate((t) => window.openMd(t, { portals: false, convTarget: "self" }), note);
	await page.evaluate(() => window.smd.fitWidth());
	const idx = (body) => page.evaluate((b) => window.smd.blocks.findIndex((x) => x.body === b), body);
	const cardio = await idx("Cardio");
	await page.evaluate((i) => {
		window.smd.select([i]);
		window.smd.convertSelection("table");
	}, cardio);
	await wait(500);
	// 1. Depth 3 (Cardio, Hypertension, Causes): Salt and Stress, Diet, Edema go on after the table.
	await page.evaluate(() => window.smd.setNoteConv({ depth: 3, rest: "outline" }));
	await wait(600);
	const st = await page.evaluate(() => {
		const s = window.smd;
		const cv = s.convViews.values().next().value;
		const at = (b) => s.blocks.findIndex((x) => x.body === b);
		const part = s.ranges[0];
		const pp = s.flow.placed[part.from];
		const salt = s.flow.placed[at("Salt")];
		return {
			boxes: [...cv.nodes.keys()].map((i) => s.blocks[i].body),
			marks: [...document.querySelectorAll(".opc-smd-sheet .opc-smd-conv-link")].map((m) => s.blocks[Number(m.dataset.index)].body),
			saltShown: !!salt && !salt.hidden && salt.h > 0,
			saltBelow: salt && pp ? salt.y >= pp.y + pp.h - 1 : false,
			heads: [...document.querySelectorAll(".opc-smd-rest-head")].map((h) => h.textContent.trim()),
			backs: document.querySelectorAll(".opc-smd-rest-back").length,
			saltInPart: s.convOf.has(at("Salt")),
			saltX: salt?.x,
			margin: s.formatList[0].margin,
		};
	});
	if (st.boxes.includes("Salt") || st.boxes.includes("Edema")) return `boxes past the depth are still in the table: ${st.boxes}`;
	if (!st.boxes.includes("Causes")) return `the third level is missing from the table: ${st.boxes}`;
	if (!st.marks.includes("Causes") || !st.marks.includes("Signs")) return `no sign in the boxes that go on below: ${st.marks}`;
	if (!st.saltShown || st.saltInPart) return "the cut sub-outline is not shown after the table";
	if (!st.saltBelow) return "the cut sub-outline is not below the table";
	if (!st.heads.some((h) => h.startsWith("Causes"))) return `no head with the box's text above its sub-outline: ${st.heads}`;
	if (st.backs < 3) return `no way back at the end of each sub-outline (${st.backs})`;
	if (st.saltX > st.margin + 60) return `outline mode does not start from the left edge (x ${st.saltX})`;
	if (await page.evaluate(() => window.md.writes.length)) return "the depth changed the note's text";
	// 2. The sign goes there, the way back comes back to the box.
	await page.evaluate(() => {
		window.smd.cam.y = 0;
		window.smd.place();
	});
	let err = await page.evaluate(() => {
		const m = [...document.querySelectorAll(".opc-smd-sheet .opc-smd-conv-link")].find((x) => window.smd.blocks[Number(x.dataset.index)].body === "Causes");
		const r = m.getBoundingClientRect();
		return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
	});
	await page.mouse.click(err.x, err.y);
	await wait(400);
	const back = await page.evaluate(() => window.smd.back?.target);
	const salt = await idx("Salt");
	if (back !== salt) return `the box's sign did not go to its sub-outline (went to ${back}, want ${salt})`;
	// 3. Headings, symbol, color, own indent.
	for (const mode of ["headings", "symbol", "color", "indent"]) {
		await page.evaluate((m) => window.smd.setNoteConv({ rest: m }), mode);
		await wait(450);
		const look = await page.evaluate(() => {
			const s = window.smd;
			const v = s.views[s.blocks.findIndex((x) => x.body === "Salt")];
			return { cls: v.el.className, h: v.el.dataset.restH, sym: v.el.style.getPropertyValue("--opc-smd-sym"), color: v.el.style.getPropertyValue("--opc-smd-rest-color"), x: s.flow.placed[s.blocks.findIndex((x) => x.body === "Salt")].x };
		});
		if (!look.cls.includes(`is-rest-${mode}`)) return `${mode}: the block does not take the mode (${look.cls})`;
		if (mode === "headings" && look.h !== "4") return `headings: Salt should look like a level-4 heading under "## Cardio" (got ${look.h})`;
		if (mode === "symbol" && !look.sym) return "symbol: no symbol";
		if (mode === "color" && !look.color) return "color: not in the box's color";
		if (mode === "indent" && !(look.x > st.saltX)) return "own indent: the block is not at its own indent";
	}
	// 4. A section of its own: hidden, shown alone through the box's sign, the way back shows the whole note.
	await page.evaluate(() => window.smd.setNoteConv({ rest: "section" }));
	await wait(450);
	const hidden = await page.evaluate(() => {
		const s = window.smd;
		const p = s.flow.placed[s.blocks.findIndex((x) => x.body === "Salt")];
		return !p || p.hidden || p.h === 0;
	});
	if (!hidden) return "section: the cut sub-outline is still shown under the table";
	await page.evaluate(() => window.smd.goToRest(window.smd.blocks.findIndex((x) => x.body === "Causes")));
	await wait(450);
	const alone = await page.evaluate(() => {
		const s = window.smd;
		const z = s.zoomRange();
		const p = s.flow.placed[s.blocks.findIndex((x) => x.body === "Salt")];
		return { z: z && s.blocks[z.from].body, shown: !!p && !p.hidden && p.h > 0, back: !!document.querySelector(".opc-smd-sheet .opc-smd-rest-back") };
	});
	if (alone.z !== "Causes" || !alone.shown) return `section: the box's sign did not show its sub-outline alone (${JSON.stringify(alone)})`;
	if (!alone.back) return "section: no way back";
	const bk = await page.evaluate(() => {
		const r = document.querySelector(".opc-smd-sheet .opc-smd-rest-back").getBoundingClientRect();
		return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
	});
	await page.mouse.click(bk.x, bk.y);
	await wait(450);
	if (await page.evaluate(() => !!window.smd.zoomRange())) return "section: the way back did not show the whole note";
	// 5. A box's branch on its own (depth: all): Care's branch goes after the table; and back.
	await page.evaluate(() => window.smd.setNoteConv({ depth: 0, rest: "outline" }));
	await wait(450);
	const care = await idx("Care");
	await page.evaluate((i) => window.smd.setCell(window.smd.ranges[0].conv.id, [i], { cut: true }), care);
	await wait(500);
	let cut = await page.evaluate(() => {
		const s = window.smd;
		const cv = s.convViews.values().next().value;
		return { boxes: [...cv.nodes.keys()].map((i) => s.blocks[i].body), cuts: cv.cuts.map((i) => s.blocks[i].body) };
	});
	if (cut.boxes.includes("Diet") || !cut.cuts.includes("Care")) return `a box's branch on its own did not leave the table: ${JSON.stringify(cut)}`;
	if (cut.boxes.includes("Salt") === false) return "cutting one box's branch took other branches out too";
	// 6. Boxes colored by hand, picked with the lasso.
	const lassoed = await page.evaluate(() => {
		const s = window.smd;
		const conv = document.querySelector(".opc-smd-sheet .opc-smd-conv").getBoundingClientRect();
		const base = s.el.getBoundingClientRect();
		const w = (x, y) => s.toWorld(x - base.left, y - base.top);
		s.lassoSelect([w(conv.left - 5, conv.top - 5), w(conv.right + 5, conv.top - 5), w(conv.right + 5, conv.bottom + 5), w(conv.left - 5, conv.bottom + 5)]);
		return [...s.selected].map((i) => s.blocks[i].body);
	});
	if (!lassoed.includes("Salt") || !lassoed.includes("Hypertension")) return `the lasso did not pick the table's boxes: ${lassoed}`;
	err = await page.evaluate(() => (document.querySelector(".opc-smd-linebar .opc-smd-line-cellcolor") ? "" : "no box color tool for boxes picked with the lasso"));
	if (err) return err;
	await page.evaluate(() => {
		const s = window.smd;
		const at = (b) => s.blocks.findIndex((x) => x.body === b);
		s.setCell(s.ranges[0].conv.id, [at("Salt"), at("Stress")], { color: "rgb(1, 2, 3)" });
		s.select([]);
	});
	await wait(450);
	const own = await page.evaluate(() => {
		const s = window.smd;
		const cv = s.convViews.values().next().value;
		return cv.nodes.get(s.blocks.findIndex((x) => x.body === "Stress")).style.getPropertyValue("--opc-smd-color");
	});
	if (own !== "rgb(1, 2, 3)") return `a box's own color did not apply (${own})`;
	// 7. Every choice is kept with the note and read back.
	const kept = await page.evaluate(() => {
		const s = window.smd;
		const c = JSON.parse(JSON.stringify(s.inkFile));
		return { cells: c.convs[0].cells, layout: c.layout.conv };
	});
	if (!kept.cells || !Object.values(kept.cells).some((c) => c.cut) || !Object.values(kept.cells).some((c) => c.color)) return `the boxes' choices are not kept: ${JSON.stringify(kept)}`;
	// 8. The column table wraps at 5 entries and 5 columns; a box dragged to another column moves its line.
	await page.evaluate((t) => window.openMd(t, { portals: false, convTarget: "self" }), cols);
	await page.evaluate(() => window.smd.fitWidth());
	await page.evaluate(() => {
		window.smd.select([0]);
		window.smd.convertSelection("columns");
	});
	await wait(500);
	const wrap = await page.evaluate(() => {
		const conv = document.querySelector(".opc-smd-sheet .opc-smd-conv");
		const rows = [...conv.querySelectorAll("tbody.opc-smd-conv-row")];
		return { rows: rows.length, first: rows[0]?.querySelectorAll("th").length, cont: conv.querySelectorAll("th.is-cont").length, perCol: [...rows[0].querySelectorAll("tr:last-child > td")][0]?.querySelectorAll(".opc-smd-conv-node").length };
	});
	if (wrap.rows < 2 || wrap.first !== 5) return `the columns do not wrap at 5 per row: ${JSON.stringify(wrap)}`;
	if (wrap.cont < 1 || wrap.perCol !== 5) return `a column with 8 entries does not go on in a next column after 5: ${JSON.stringify(wrap)}`;
	const pts = await page.evaluate(() => {
		const s = window.smd;
		const node = (b) => [...document.querySelectorAll(".opc-smd-sheet .opc-smd-conv-node")].find((n) => s.blocks[Number(n.dataset.index)]?.body === b && !n.classList.contains("is-cont")).getBoundingClientRect();
		const a = node("Entry 1.0");
		const b = node("Entry 2.1");
		return { a: { x: a.left + 20, y: a.top + a.height / 2 }, b: { x: b.left + 20, y: b.bottom - 2 } };
	});
	await page.mouse.move(pts.a.x, pts.a.y);
	await page.mouse.down();
	await wait(650);
	for (let k = 1; k <= 10; k++) await page.mouse.move(pts.a.x + ((pts.b.x - pts.a.x) * k) / 10, pts.a.y + ((pts.b.y - pts.a.y) * k) / 10);
	await wait(100);
	await page.mouse.up();
	await wait(500);
	const moved = await page.evaluate(() => window.md.file);
	if (!/- Entry 2\.1\n\t- Entry 1\.0/.test(moved)) return `dragging a box to another column did not move its line there:\n${moved}`;
	return null;
}

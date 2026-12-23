export const id = "smd-convert";
export const bug = "Enhanced Markdown (phase 5): a heading's section shown as a diagram, mind maps, table, grid (text unchanged, boxes apart, fit to the page), a box edits its line, Mermaid, the Infinite paper writes back, back to text, start and end marks, undo";
const note = ["# Heart", "", "Intro text.", "", "## Chambers", "", "- Atria", "\t- Right atrium", "\t- Left atrium", "- Ventricles", "\t- Right ventricle", "\t- Left ventricle", "", "## Valves", "", "- Mitral", "- Aortic", "", "# After", "", "Closing words."].join("\n");
export async function run(page) {
	await page.evaluate((t) => window.openMd(t, { convTarget: "self" }), note);
	await page.evaluate(() => window.smd.fitWidth());
	const wait = (ms = 250) => page.waitForTimeout(ms);
	const idx = (body) => page.evaluate((b) => window.smd.blocks.findIndex((x) => x.body === b), body);
	const click = (sel) =>
		page.evaluate((sel) => {
			const el = document.querySelector(sel);
			if (!el) return `nothing at ${sel}`;
			el.click();
			return "";
		}, sel);
	const menu = async (choice) => {
		let e = await click(".opc-smd-sheet .opc-smd-conv-icon");
		if (e) return e;
		await wait(40);
		e = await click(`.opc-smd-part-menu .${choice}`);
		await wait();
		return e;
	};
	// The part as drawn: boxes, whether any overlap, widths, and what is shown of the note.
	const state = () =>
		page.evaluate(() => {
			const conv = document.querySelector(".opc-smd-sheet .opc-smd-conv");
			if (!conv) return { none: true };
			const nodes = [...conv.querySelectorAll(".opc-smd-conv-node:not(.is-root-dot):not(.is-cont)")];
			const rects = nodes.map((n) => n.getBoundingClientRect());
			let overlap = "";
			if (conv.matches(".is-map, .is-radial, .is-fishbone, .is-tree, .is-diagram"))
				rects.forEach((a, i) =>
					rects.forEach((b, j) => {
						if (i < j && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) overlap = `${nodes[i].textContent} / ${nodes[j].textContent}`;
					}),
				);
			const sheet = conv.closest(".opc-smd-sheet").getBoundingClientRect();
			const inner = conv.querySelector(".opc-smd-conv-inner").getBoundingClientRect();
			const z = window.smd.cam.z;
			const text = window.smd.page().width - 2 * window.smd.page().margin;
			const p = window.smd.debugLayout().placed;
			const closing = window.smd.blocks.findIndex((b) => b.body === "Closing words.");
			const first = window.smd.ranges[0];
			return {
				kind: [...conv.classList].find((c) => c.startsWith("is-") && !c.startsWith("is-shape") && c !== "is-colored"),
				nodes: nodes.length,
				texts: nodes.map((n) => n.textContent.trim()),
				overlap,
				width: (inner.right - (sheet.left + window.smd.page().margin * z)) / z,
				text,
				below: p[closing] && p[first.from] ? p[closing].y >= p[first.from].y + p[first.from].h - 1 : false,
				hidden: [...document.querySelectorAll(".opc-smd-sheet .opc-smd-block.is-in-conv")].length,
			};
		});

	// 1. The heading "Heart" selected, its line tools: Convert these lines → Diagram.
	await page.evaluate(() => window.smd.select([0]));
	let err = await click(".opc-smd-linebar .opc-smd-line-convert");
	if (err) return err;
	await wait(40);
	err = await click(".opc-smd-convert-pop .opc-smd-conv-kind-diagram");
	if (err) return err;
	await wait(400);
	let st = await state();
	if (st.none) return "no converted part after choosing Diagram";
	if (st.kind !== "is-diagram") return `the part is ${st.kind}, not a diagram`;
	const all = (await page.evaluate(() => window.smd.blocks.findIndex((b) => b.body === "After"))) - 0;
	if (st.nodes !== all) return `the diagram has ${st.nodes} boxes for ${all} blocks`;
	if (await page.evaluate(() => window.md.writes.length)) return "converting changed the note's text";
	if (st.overlap) return `diagram: boxes overlap (${st.overlap})`;
	if (st.width > st.text + 2) return `diagram: wider than the page's text (${Math.round(st.width)} > ${st.text}) with Fit the page width`;
	if (!st.below) return "the text after the part is not below it";
	if (st.hidden !== all) return `${st.hidden} blocks hidden under the part, expected ${all}`;
	if (!(await page.evaluate(() => window.md.inkSaves))) await wait(500);
	// 2. Every other kind from the part's menu.
	for (const kind of ["map", "radial", "fishbone", "tree", "table", "columns", "grid"]) {
		err = await menu(`opc-smd-conv-kind-${kind}`);
		if (err) return `${kind}: ${err}`;
		await wait(200);
		st = await state();
		if (st.none || st.kind !== `is-${kind}`) return `${kind}: the part did not change (${st.kind})`;
		const want = kind === "columns" || kind === "grid" ? all : all;
		if (st.nodes !== want) return `${kind}: ${st.nodes} boxes for ${want} blocks`;
		if (st.overlap) return `${kind}: boxes overlap (${st.overlap})`;
		if (st.width > st.text + 2) return `${kind}: wider than the page (${Math.round(st.width)} > ${st.text})`;
		if (!st.below) return `${kind}: the text after the part is not below it`;
	}
	// 3. Back to the mind map; a tap on a box selects its line; Edit changes only that line.
	err = await menu("opc-smd-conv-kind-map");
	if (err) return err;
	await wait(200);
	const atria = await idx("Atria");
	err = await page.evaluate((i) => {
		const n = document.querySelector(`.opc-smd-sheet .opc-smd-conv-node[data-index="${i}"]`);
		if (!n) return "no box for Atria";
		const r = n.getBoundingClientRect();
		for (const type of ["pointerdown", "pointerup"]) n.dispatchEvent(new PointerEvent(type, { pointerId: 4, pointerType: "touch", clientX: r.left + 5, clientY: r.top + r.height / 2, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
		return window.smd.selected.has(i) && document.querySelector(".opc-smd-linebar.is-shown") ? "" : "a tap on a box did not select its line";
	}, atria);
	if (err) return err;
	err = await click(".opc-smd-linebar .opc-smd-line-edit");
	if (err) return err;
	await wait(60);
	const edited = await page.evaluate(async () => {
		const ta = document.querySelector(".opc-smd-editor");
		if (!ta) return "no editor over the box";
		ta.value = ta.value.replace("Atria", "Atria cells");
		ta.blur();
		await new Promise((r) => setTimeout(r, 400));
		return "";
	});
	if (edited) return edited;
	const afterEdit = await page.evaluate(() => window.md.file);
	if (afterEdit !== note.replace("- Atria", "- Atria cells")) return `the edit did not change exactly that line: ${JSON.stringify(afterEdit)}`;
	st = await state();
	if (st.none || !st.texts.includes("Atria cells")) return `the part did not show the edit (${JSON.stringify(st.texts)})`;
	// 4. Mermaid.
	err = await menu("opc-smd-conv-mermaid");
	if (err) return err;
	const mm = await page.evaluate(() => window.md.copied);
	if (!mm.startsWith("flowchart") || !mm.includes('"Atria cells"')) return `Mermaid not copied: ${mm.slice(0, 60)}`;
	// 5. On the Infinite paper: a card added under Valves comes back as a line of the note.
	err = await menu("opc-smd-conv-open");
	if (err) return err;
	await wait(150);
	const back = await page.evaluate(async () => {
		const c = window.md.canvases[0];
		if (!c) return "nothing opened on the infinite paper";
		const valves = window.smd.blocks.findIndex((b) => b.body === "Valves");
		const canvas = JSON.parse(JSON.stringify(c.canvas));
		if (canvas.nodes.length !== window.smd.blocks.findIndex((b) => b.body === "After")) return `the canvas has ${canvas.nodes.length} cards`;
		// Written as it is (only saved again): the note does not change.
		if (window.smd.syncFromCanvas("Parts/Heart.canvas", canvas)) return "a canvas saved without changes rewrote the note";
		canvas.nodes.push({ id: "n1", type: "text", text: "Tricuspid", x: 900, y: 900, width: 100, height: 40 });
		canvas.edges.push({ id: "x1", fromNode: `smd${valves}`, toNode: "n1" });
		if (!window.smd.syncFromCanvas("Parts/Heart.canvas", canvas)) return `the changed canvas was not written back (${JSON.stringify(window.smd.ranges.map((r) => [r.conv.canvas, !!r.conv.cards, r.conv.base?.slice(0, 80)]))})`;
		await new Promise((r) => setTimeout(r, 400));
		return "";
	});
	if (back) return back;
	const synced = await page.evaluate(() => window.md.file);
	if (!/## Valves\n\n(- Tricuspid\n)?- Mitral\n(- Tricuspid\n)?- Aortic(\n- Tricuspid)?\n/.test(synced) || !synced.includes("- Tricuspid")) return `the new card is not a line under Valves: ${JSON.stringify(synced)}`;
	if (!synced.endsWith("# After\n\nClosing words.")) return "lines after the part changed";
	st = await state();
	if (st.none || !st.texts.includes("Tricuspid")) return "the part does not show the card added on the paper";
	// 6. Back to text.
	err = await menu("opc-smd-conv-back");
	if (err) return err;
	await wait(300);
	st = await state();
	if (!st.none) return "Back to text left the part";
	if (await page.evaluate(() => document.querySelectorAll(".opc-smd-block.is-in-conv").length)) return "blocks stay hidden after Back to text";
	// 7. Start and end marks: Mitral to Aortic as a table; undo takes it away.
	const mitral = await idx("Mitral");
	await page.evaluate((i) => window.smd.select([i]), mitral);
	await click(".opc-smd-linebar .opc-smd-line-convert");
	await wait(40);
	err = await click(".opc-smd-convert-pop .opc-smd-conv-start");
	if (err) return err;
	const tri = await idx("Aortic");
	await page.evaluate((i) => window.smd.select([i]), tri);
	await click(".opc-smd-linebar .opc-smd-line-convert");
	await wait(40);
	err = await click(".opc-smd-convert-pop .opc-smd-conv-kind-table");
	if (err) return err;
	await wait(400);
	const marked = await page.evaluate(() => window.smd.ranges.map((r) => [r.from, r.to]));
	if (JSON.stringify(marked) !== JSON.stringify([[mitral, tri + 1]])) return `start and end marks converted ${JSON.stringify(marked)}, expected ${JSON.stringify([[mitral, tri + 1]])}`;
	await page.evaluate(() => window.smd.undo());
	await wait(300);
	if (await page.evaluate(() => window.smd.ranges.length)) return "undo did not take the part away";
	return null;
}

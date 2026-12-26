export const id = "smd-block-targets";
export const bug = "Enhanced Markdown block menu (23 Dec, step 3): a conversion takes the line's children by default (the line stays, the part starts from a box of its text), or its sisters' children too (one part each), or the line itself; a depth from the menu; Mermaid chart, headings one level down and a sub-section of its own as forms; opening a part with a depth on the Infinite paper keeps every line";
const note = ["## Cardio", "", "- Hypertension", "\t- Causes", "\t\t- Salt", "\t- Care", "- Failure", "\t- Signs", "", "End."].join("\n");
export async function run(page) {
	const wait = (ms = 350) => page.waitForTimeout(ms);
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
	const hyper = await idx("Hypertension");
	const openPop = async (i) => {
		await page.evaluate((i) => window.smd.select([i]), i);
		const e = await click(".opc-smd-linebar .opc-smd-line-convert");
		await wait(60);
		return e;
	};
	const parts = () =>
		page.evaluate(() => {
			const s = window.smd;
			return s.ranges.map((r) => {
				const cv = s.convViews.get(r.conv.id);
				return { kind: r.conv.kind, mother: r.mother === undefined ? null : s.blocks[r.mother].body, boxes: cv ? [...cv.nodes.keys()].map((i) => s.blocks[i].body) : [], target: r.conv.target ?? null, depth: r.conv.opts?.depth ?? 0 };
			});
		});
	// 1. Default: the children. Hypertension stays a line; the table starts from a box of its text.
	let err = await openPop(hyper);
	if (err) return err;
	if (!(await page.evaluate(() => document.querySelector(".opc-smd-convert-pop .opc-smd-conv-target-children")?.classList.contains("is-active")))) return "the menu does not start on Its children";
	err = await click(".opc-smd-convert-pop .opc-smd-conv-kind-table");
	if (err) return err;
	await wait(500);
	let p = await parts();
	if (p.length !== 1 || p[0].mother !== "Hypertension" || p[0].target !== "children") return `the conversion did not take Hypertension's children: ${JSON.stringify(p)}`;
	if (p[0].boxes[0] !== "Hypertension" || !p[0].boxes.includes("Salt") || p[0].boxes.includes("Failure")) return `the table does not start from the mother's box, or takes the wrong lines: ${p[0].boxes}`;
	const line = await page.evaluate((i) => {
		const s = window.smd;
		const pl = s.flow.placed[i];
		return { shown: !!pl && !pl.hidden && pl.h > 0, inPart: s.convOf.has(i) };
	}, hyper);
	if (!line.shown || line.inPart) return "the selected line did not stay as it is";
	if (await page.evaluate(() => window.md.writes.length)) return "converting changed the note's text";
	// 2. The Infinite paper gets every line of the part (here with a depth of 2: Salt is not drawn but must be there).
	await page.evaluate(() => window.smd.setPartStyle(window.smd.ranges[0].conv.id, { depth: 2 }));
	await wait(500);
	p = await parts();
	if (p[0].boxes.includes("Salt")) return "depth 2 still draws Salt in the table";
	await page.evaluate(() => window.smd.openOnPaper(window.smd.ranges[0].conv.id));
	await wait(200);
	const texts = await page.evaluate(() => (window.md.canvases.at(-1)?.canvas.nodes ?? []).map((n) => n.text));
	if (!texts.some((x) => /Salt/.test(x)) || texts.some((x) => /^Hypertension/.test(x))) return `the Infinite paper does not get exactly the part's lines (a line could be lost on the way back): ${texts}`;
	// 3. Sisters' children too: one part per sister.
	await page.evaluate(() => window.smd.unconvert((window.smd.rooms[0] ?? window.smd.ranges[0]).conv.id));
	await wait(300);
	err = await openPop(hyper);
	if (err) return err;
	await click(".opc-smd-convert-pop .opc-smd-conv-target-sisters");
	await wait(120);
	err = await click(".opc-smd-convert-pop .opc-smd-conv-kind-map");
	if (err) return `after choosing sisters, the menu did not open again: ${err}`;
	await wait(500);
	p = await parts();
	if (p.length !== 2 || p.map((x) => x.mother).join() !== "Hypertension,Failure") return `sisters: not one part per sister: ${JSON.stringify(p)}`;
	if (await page.evaluate(() => window.smdSettings.convTarget) !== "sisters") return "the target chosen is not kept for the next time";
	// 4. Depth from the menu.
	for (const x of p) await page.evaluate((m) => window.smd.unconvert(window.smd.ranges.find((r) => window.smd.blocks[r.mother]?.body === m).conv.id), x.mother);
	await wait(300);
	await page.evaluate(() => Object.assign(window.smdSettings, { convTarget: "children" }));
	err = await openPop(hyper);
	if (err) return err;
	await click(".opc-smd-convert-pop .opc-smd-conv-depth .is-plus");
	await wait(120);
	await click(".opc-smd-convert-pop .opc-smd-conv-depth .is-plus");
	await wait(120);
	err = await click(".opc-smd-convert-pop .opc-smd-conv-kind-tree");
	if (err) return err;
	await wait(500);
	p = await parts();
	if (p[0]?.depth !== 2 || p[0].boxes.includes("Salt")) return `the menu's depth did not apply: ${JSON.stringify(p)}`;
	await page.evaluate(() => {
		window.smd.unconvert((window.smd.rooms[0] ?? window.smd.ranges[0]).conv.id);
		window.smdSettings.convDepth = 0;
	});
	await wait(300);
	// 5. Headings one level down: under "## Cardio", Causes looks like an H3; only the view.
	err = await openPop(hyper);
	if (err) return err;
	err = await click(".opc-smd-convert-pop .opc-smd-conv-kind-headings");
	if (err) return err;
	await wait(500);
	let look = await page.evaluate(() => {
		const s = window.smd;
		const v = s.views[s.blocks.findIndex((x) => x.body === "Causes")];
		const sv = s.views[s.blocks.findIndex((x) => x.body === "Salt")];
		return { cls: v.el.className, h: v.el.dataset.restH, hs: sv.el.dataset.restH, writes: window.md.writes.length };
	});
	if (!look.cls.includes("is-rest-headings") || look.h !== "3" || look.hs !== "4") return `headings: Causes should look like an H3 and Salt like an H4 (${JSON.stringify(look)})`;
	if (look.writes) return "headings changed the note's text";
	await page.evaluate(() => window.smd.unconvert((window.smd.rooms[0] ?? window.smd.ranges[0]).conv.id));
	await wait(300);
	// 6. A sub-section of its own: hidden, a sign after the line shows it alone, a way back.
	err = await openPop(hyper);
	if (err) return err;
	err = await click(".opc-smd-convert-pop .opc-smd-conv-kind-section");
	if (err) return err;
	await wait(500);
	const hid = await page.evaluate(() => {
		const s = window.smd;
		const pl = s.flow.placed[s.blocks.findIndex((x) => x.body === "Causes")];
		return !pl || pl.hidden || pl.h === 0;
	});
	if (!hid) return "sub-section: the children are still shown under the line";
	const sign = await page.evaluate(() => {
		const m = document.querySelector(".opc-smd-sheet .opc-smd-look-link");
		if (!m) return null;
		const r = m.getBoundingClientRect();
		return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
	});
	if (!sign) return "sub-section: no sign after the line";
	await page.mouse.click(sign.x, sign.y);
	await wait(500);
	look = await page.evaluate(() => {
		const s = window.smd;
		const z = s.zoomRange();
		const pl = s.flow.placed[s.blocks.findIndex((x) => x.body === "Causes")];
		return { z: z && s.blocks[z.from].body, shown: !!pl && !pl.hidden && pl.h > 0, back: document.querySelector(".opc-smd-sheet .opc-smd-page-back")?.textContent };
	});
	if (look.z !== "Hypertension" || !look.shown) return `sub-section: the sign did not show it alone (${JSON.stringify(look)})`;
	if (!look.back) return "sub-section: no way back";
	const bk = await page.evaluate(() => {
		const r = document.querySelector(".opc-smd-sheet .opc-smd-page-back").getBoundingClientRect();
		return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
	});
	await page.mouse.click(bk.x, bk.y);
	await wait(500);
	if (await page.evaluate(() => !!window.smd.zoomRange())) return "sub-section: the way back did not show the whole note";
	await page.evaluate(() => window.smd.unconvert((window.smd.rooms[0] ?? window.smd.ranges[0]).conv.id));
	await wait(300);
	// 7. Mermaid chart.
	err = await openPop(hyper);
	if (err) return err;
	err = await click(".opc-smd-convert-pop .opc-smd-conv-kind-mermaid");
	if (err) return err;
	await wait(500);
	const mer = await page.evaluate(() => document.querySelector(".opc-smd-sheet .opc-smd-conv-mermaid")?.textContent ?? "");
	if (!/flowchart/.test(mer) || !/Causes/.test(mer)) return `no Mermaid chart of the children: ${mer.slice(0, 80)}`;
	// Its lines are in the chart and nowhere else (26 Dec, second report: a grid of boxes with the same lines followed it).
	const twice = await page.evaluate(() => {
		const part = document.querySelector(".opc-smd-sheet .opc-smd-conv.is-mermaid");
		return { boxes: part.querySelectorAll(".opc-smd-conv-node, .opc-smd-conv-grid").length, inner: part.querySelector(".opc-smd-conv-inner").children.length };
	});
	if (twice.boxes || twice.inner !== 1) return `the lines show again under the Mermaid chart: ${JSON.stringify(twice)}`;
	await page.evaluate(() => window.smd.unconvert((window.smd.rooms[0] ?? window.smd.ranges[0]).conv.id));
	await wait(300);
	// 8. The line itself (the old way).
	await page.evaluate(() => Object.assign(window.smdSettings, { convTarget: "self" }));
	err = await openPop(hyper);
	if (err) return err;
	err = await click(".opc-smd-convert-pop .opc-smd-conv-kind-table");
	if (err) return err;
	await wait(500);
	p = await parts();
	if (p[0]?.mother !== null || p[0]?.boxes[0] !== "Hypertension" || !(await page.evaluate((i) => window.smd.convOf.has(i), hyper))) return `the line itself: not converted with its line: ${JSON.stringify(p)}`;
	return null;
}

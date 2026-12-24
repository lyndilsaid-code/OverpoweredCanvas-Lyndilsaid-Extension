export const id = "smd-map-peek";
export const bug = "Enhanced Markdown (24 Dec): a line's tools show where it is in the whole note's map, drawn on the spot (the line's box lit up in the middle), in other forms too, quickly even for a big note; a tap on a box goes to that line; the note is not changed";
export async function run(page) {
	const lines = ["# Kidney tumour", ""];
	for (let s = 0; s < 30; s++) {
		lines.push(`## Section ${s}`, "");
		for (let k = 0; k < 8; k++) { lines.push(`- Point ${s}.${k} with [[Some link|a link]] and **bold**`); for (let c = 0; c < 4; c++) lines.push(`\t- Detail ${s}.${k}.${c}`); }
		lines.push("");
	}
	const note = lines.join("\n");
	await page.evaluate((t) => window.openMd(t, { portals: false }), note);
	await page.waitForTimeout(400);
	const at = await page.evaluate(() => window.smd.blocks.findIndex((b) => b.body?.startsWith("Point 3.2 ")));
	await page.evaluate((i) => window.smd.select([i]), at);
	await page.waitForTimeout(150);
	const t0 = Date.now();
	const ok = await page.evaluate(() => { const b = document.querySelector(".opc-smd-linebar .opc-smd-line-peek"); if (!b) return false; b.click(); return true; });
	if (!ok) return "no 'Where it is in the map' button in the line tools";
	await page.waitForFunction(() => !!document.querySelector(".opc-smd-map-peek .is-peek-here"), null, { timeout: 5000 }).catch(() => {});
	await page.waitForTimeout(150);
	const ms = Date.now() - t0;
	const info = await page.evaluate(() => {
		const p = document.querySelector(".opc-smd-map-peek");
		if (!p) return null;
		const here = p.querySelector(".is-peek-here");
		const r = p.getBoundingClientRect();
		const h = here?.getBoundingClientRect();
		return { boxes: p.querySelectorAll(".opc-smd-conv-node").length, text: here?.textContent ?? null, cx: h ? h.left + h.width / 2 - (r.left + r.width / 2) : null, cy: h ? h.top + h.height / 2 - (r.top + r.height / 2) : null, hh: h?.height ?? 0 };
	});
	if (!info) return "the map did not open";
	if (info.boxes < 1000) return `the map does not hold the whole note: ${info.boxes} boxes`;
	if (info.text !== "Point 3.2 with a link and bold") return `the line's box is not lit up, or its text is not plain: ${JSON.stringify(info.text)}`;
	if (Math.abs(info.cx) > 30 || Math.abs(info.cy) > 30) return `the line's box is not in the middle: ${JSON.stringify(info)}`;
	if (info.hh < 14) return `the line's box is too small to read: ${info.hh}px`;
	if (ms > 4000) return `the map took ${ms} ms to open`;
	// Another form, kept for next time.
	await page.evaluate(() => document.querySelector(".opc-smd-map-peek .opc-smd-peek-kind-tree").click());
	await page.waitForTimeout(600);
	if (!(await page.evaluate(() => document.querySelector(".opc-smd-map-peek .opc-smd-conv")?.classList.contains("is-tree")))) return "the tree form did not draw";
	if ((await page.evaluate(() => window.smdSettings.peekKind)) !== "tree") return "the form chosen was not kept";
	// A tap on another box goes to its line.
	const target = await page.evaluate(() => window.smd.blocks.findIndex((b) => b.body === "Detail 20.1.2"));
	await page.evaluate((i) => {
		const el = document.querySelector(`.opc-smd-map-peek .opc-smd-conv-node[data-index="${i}"]`);
		const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2;
		const fire = (type) => el.dispatchEvent(new PointerEvent(type, { pointerId: 51, pointerType: "touch", clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
		fire("pointerdown"); fire("pointerup");
	}, target);
	await page.waitForTimeout(400);
	if (await page.evaluate(() => !!document.querySelector(".opc-smd-map-peek"))) return "a tap on a box did not close the map " + JSON.stringify(await page.evaluate(() => document.querySelectorAll(".opc-smd-map-peek").length));
	if (!(await page.evaluate((i) => window.smd.selected.has(i), target))) return "a tap on a box did not go to its line";
	if ((await page.evaluate(() => window.md.file)) !== note) return "opening the map changed the note";
	return "";
}

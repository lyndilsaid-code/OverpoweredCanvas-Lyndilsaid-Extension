export const id = "smd-mark-floor";
export const bug = "Enhanced Markdown (23 and 26 Dec): the sides of boxes and half boxes and the syllable strokes inside them stop at the words' underline instead of poking out below it, thick lines too";
const note = "The cardiovascular system pumps blood.";
export async function run(page) {
	const wait = (ms = 250) => page.waitForTimeout(ms);
	// The lowest row with red (the underline) and with blue (the mark) on the ink layers.
	const rows = () => page.evaluate(() => {
		let red = -1, blue = -1;
		for (const c of document.querySelectorAll(".opc-smd canvas")) {
			if (!c.width) continue;
			const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
			for (let i = 0, p = 0; i < d.length; i += 4, p++) {
				if (d[i + 3] < 120) continue;
				const row = Math.floor(p / c.width);
				if (d[i] > 180 && d[i + 2] < 90) red = Math.max(red, row);
				if (d[i + 2] > 180 && d[i] < 90) blue = Math.max(blue, row);
			}
		}
		return { red, blue };
	});
	for (const kind of ["halfbox", "box"])
		for (const size of [2, 4]) {
			await page.evaluate((t) => window.openMd(t, { portals: false, tool: "marker", markKind: "underline", penColor: "#ff0000", penSize: 2, markFill: "none" }), note);
			await page.evaluate(() => window.smd.fitWidth());
			await wait();
			const r = await page.evaluate(() => { const t = document.createTreeWalker(document.querySelector(".opc-smd-sheet .opc-smd-body"), NodeFilter.SHOW_TEXT).nextNode(); const g = document.createRange(); g.setStart(t, 4); g.setEnd(t, 18); const b = g.getBoundingClientRect(); return { l: b.left, r: b.right, y: b.top + b.height / 2 }; });
			await page.mouse.move(r.l + 3, r.y);
			await page.mouse.down();
			await page.mouse.move(r.r - 3, r.y, { steps: 6 });
			await page.mouse.up();
			await wait();
			const red = (await rows()).red;
			const out = await page.evaluate(({ kind, size }) => {
				const f = window.smd.inkFile, u = f.marks?.[0];
				if (!u || u.kind !== "underline") return { bad: `no underline was drawn: ${JSON.stringify(f.marks)}` };
				u.color = "#ff0000";
				f.marks.push({ ...u, id: "floor", kind, style: undefined, color: "#0000ff", size, cuts: [6, 9] });
				window.smd.relayout?.();
				window.smd.measureMarks?.();
				window.smd.draw();
				return {};
			}, { kind, size });
			if (out.bad) return out.bad;
			await wait();
			const y = { red, blue: (await rows()).blue };
			if (y.red < 0 || y.blue < 0) return `the marks are not drawn (${kind}): ${JSON.stringify(y)}`;
			if (y.blue > y.red + 1) return `a ${kind}'s strokes (size ${size}) go below the underline: ${JSON.stringify(y)}`;
		}
	return "";
}

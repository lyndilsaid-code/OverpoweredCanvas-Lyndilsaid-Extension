export const id = "smd-pen-tools";
export const bug = "Enhanced Markdown (26 Dec): a line drawn just under a block's last words underlines them though the next block is nearer (in a list and in two columns), the pen never highlights, all the colors are on show while the pen writes and a new one is kept, a font is chosen for the note and for some lines, and the icon of level colors always says what the page shows (third report), also on another open view.";
const note = ["# Title", "", "- Ultrasound of the kidney", "- Radiograph of the abdomen", "- Scan with contrast", "", "Last words here"].join("\n");
export async function run(page) {
	await page.evaluate((t) => window.openMd(t), note);
	await page.evaluate(() => { window.smd.fitWidth(); document.querySelector(".opc-smd-tool-pen").click(); });
	const wait = (ms) => page.waitForTimeout(ms);
	const under = async (words, down) => {
		const pts = await page.evaluate(([words, down]) => {
			const body = [...document.querySelectorAll(".opc-smd-sheet .opc-smd-block .opc-smd-body")].find((b) => b.textContent.includes(words));
			const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
			for (let t = walker.nextNode(); t; t = walker.nextNode()) {
				const at = t.data.indexOf(words);
				if (at < 0) continue;
				const r = document.createRange();
				r.setStart(t, at);
				r.setEnd(t, at + words.length);
				const b = r.getBoundingClientRect();
				return Array.from({ length: 16 }, (_, i) => ({ x: b.left + 1 + ((b.width - 2) * i) / 15, y: b.bottom + b.height * down }));
			}
			return null;
		}, [words, down]);
		await page.evaluate((pts) => {
			const el = document.querySelector(".opc-smd");
			const fire = (type, p) => el.dispatchEvent(new PointerEvent(type, { pointerId: 21, pointerType: "pen", clientX: p.x, clientY: p.y, pressure: 0.5, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
			fire("pointerdown", pts[0]);
			for (const p of pts.slice(1)) fire("pointermove", p);
			fire("pointerup", pts[pts.length - 1]);
		}, pts);
	};
	const marks = () => page.evaluate(() => window.smd.debugMarks().map((m) => `${m.kind}:${m.q}`));
	// 1. Lines a little too low, or through the words.
	for (const [words, down] of [["Ultrasound", 0.3], ["Radiograph", 0.35], ["Scan with", 0.4], ["Last words", 0.5], ["abdomen", -0.5]]) {
		await under(words, down);
		if (!(await marks()).includes(`underline:${words}`)) return `a line ${down} lines below "${words}" did not underline it: ${JSON.stringify(await marks())}`;
	}
	if (await page.evaluate(() => window.smd.inkFile.strokes.length)) return "an underline stayed a free stroke";
	// Two columns: the words of the column the stroke is in.
	await page.evaluate(async () => {
		const text = ["# T", "", ...Array.from({ length: 90 }, (_, i) => `- Line number ${i} of many`)].join("\n");
		await window.smd.setText(text);
		window.smd.inkFile.marks = [];
		window.smd.setLayout({ columns: 2 });
		window.smd.fitWidth();
	});
	await wait(150);
	const right = await page.evaluate(() => {
		const f = window.smd.flow.placed;
		const x = Math.max(...f.filter((p) => p && p.sheet === 0).map((p) => p.x));
		const i = f.findIndex((p) => p && p.sheet === 0 && p.x === x && p.y > 120);
		return window.smd.blocks[i].text.slice(2, 16).trim();
	});
	await under(right, 0.2);
	if (!(await marks()).includes(`underline:${right}`)) return `in the second column "${right}" was not underlined: ${JSON.stringify(await marks())}`;
	// 2. The colors on show, a new one kept.
	const dots = () => page.evaluate(() => [...document.querySelectorAll(".opc-smd-colorbar .opc-smd-dot")].filter((d) => d.getBoundingClientRect().width > 0).map((d) => d.getAttribute("aria-label")));
	if ((await dots()).length < 8) return `the pen's colors are not on show: ${JSON.stringify(await dots())}`;
	await page.evaluate(() => { const i = document.querySelector(".opc-smd-colorbar input[type=color]"); i.value = "#12ab9f"; i.dispatchEvent(new Event("change")); });
	if (!(await dots()).includes("#12ab9f") || (await page.evaluate(() => window.smdSettings.penColor)) !== "#12ab9f") return "a new color was not kept and used";
	await page.evaluate(() => document.querySelector('.opc-smd-colorbar .opc-smd-dot[aria-label="#e03131"]').click());
	if (!(await dots()).includes("#12ab9f")) return "the kept color went when another was chosen";
	await page.evaluate(() => document.querySelector('.opc-smd-colorbar .opc-smd-dot[aria-label="#12ab9f"]').click());
	await page.evaluate(() => document.querySelector(".opc-smd-color-forget").click());
	if (await page.evaluate(() => window.smdSettings.penSaved.length)) return "the bin did not let the color go";
	await page.evaluate(() => document.querySelector(".opc-smd-tool-text").click());
	if ((await dots()).length) return "the colors stay with the text tool";
	// 3. Fonts: the note's, and some lines'.
	const font = (i) => page.evaluate((i) => getComputedStyle(window.smd.views[i].body.querySelector("p, h1") ?? window.smd.views[i].body).fontFamily, i);
	await page.evaluate(() => window.smd.setLayout({ font: "Liberation Serif" }));
	if (!/Liberation Serif/.test(await font(3)) || !/Liberation Serif/.test(await font(0))) return `the note's font did not reach its text: ${await font(3)}, ${await font(0)}`;
	await page.evaluate(() => window.smd.setLineFont([4], { font: "Liberation Mono", size: 1.5 }));
	if (!/Liberation Mono/.test(await font(4)) || /Liberation Mono/.test(await font(3))) return `the line's font is wrong: ${await font(4)}, ${await font(3)}`;
	await page.evaluate(() => window.smd.undo());
	if (/Liberation Mono/.test(await font(4))) return "undo did not take the line's font back";
	await page.evaluate(() => document.querySelector(".opc-smd-font-button").click());
	if (!(await page.evaluate(() => document.querySelectorAll(".opc-smd-font-one").length))) return "the font menu offers no fonts";
	// 4. Level colors changed elsewhere (another view, the settings): the page follows with the icon.
	const both = () => page.evaluate(() => ({ icon: document.querySelector(".opc-smd-colors-button").classList.contains("is-active"), page: !!document.querySelector(".opc-smd-block.is-colored") }));
	for (const on of [true, false, true]) {
		await page.evaluate((on) => { window.smdSettings.levelColors = on; window.smd.refresh(); }, on);
		const b = await both();
		if (b.icon !== on || b.page !== on) return `level colors ${on}: icon ${b.icon}, page ${b.page}`;
	}
	return null;
}

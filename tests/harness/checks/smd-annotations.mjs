export const id = "smd-annotations";
export const bug = "Enhanced Markdown session 8 (23 Dec, step 4): an annotation on chosen words opens a page of its own (kept as a hidden section at the note's end, the note's lines untouched), a yellow sign after the words opens it again where it was left, it can be deleted; general index with pages; text looks (off by default); headings below a part go on or start again from the first level; the zoom lens works with a finger tap after the pen was used, and from the line bar";
const note = ["# Heart", "", "- Hypertension risk is high", "\t- Causes", "\t\t- Salt", "\t\t\t- Sodium", "\t- Care", "", "## Kidney", "", "- Failure", "\t- Signs"].join("\n");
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
	const hyper = await idx("Hypertension risk is high");
	// 1. Words chosen in the editor, then the bar's Annotate.
	await page.evaluate((i) => window.smd.startEdit(i), hyper);
	await wait(150);
	await page.evaluate(() => {
		const ta = document.querySelector(".opc-smd-editor");
		const at = ta.value.indexOf("risk");
		ta.setSelectionRange(at, at + 4);
		ta.dispatchEvent(new Event("select"));
	});
	let err = await click(".opc-smd-bar .opc-smd-note-button");
	if (err) return err;
	await wait(500);
	if (!(await page.evaluate(() => !!document.querySelector(".opc-smd-note-pane")))) return "Annotate did not open the annotation's page";
	const quote = await page.evaluate(() => document.querySelector(".opc-smd-note-quote")?.textContent);
	if (quote !== "“risk”") return `the page does not show the chosen words at the top: ${quote}`;
	let file = await page.evaluate(() => window.md.file);
	if (!/\n%%opc-note [a-z0-9]+\n%%\n?$/.test(file) || !file.startsWith(note)) return `the annotation is not a hidden section at the note's end (or the note's lines changed): ${JSON.stringify(file)}`;
	// 2. Writing on its page goes into its section.
	await page.evaluate(async () => {
		// As the page's own editor does: the text written, then shown.
		const s = window.smd.notePane.surface;
		const t = ["My thoughts on this", ...Array.from({ length: 60 }, (_, k) => `Line ${k}`)].join("\n\n");
		s.host.write("", t);
		await s.setText(t);
	});
	await wait(400);
	file = await page.evaluate(() => window.md.file);
	if (!/%%opc-note [a-z0-9]+\nMy thoughts on this\n\nLine 0\n[\s\S]*Line 59\n%%/.test(file)) return `what is written on the page is not kept in its section: ${JSON.stringify(file)}`;
	if (!file.startsWith(note)) return "writing the annotation changed the note's own lines";
	// Its place is remembered.
	const left = await page.evaluate(async () => {
		const s = window.smd.notePane.surface;
		await new Promise((r) => setTimeout(r, 200));
		const was = s.cam.y;
		s.cam = { x: s.cam.x, y: s.cam.y + 400, z: 1.3 };
		s.place();
		return { ...s.cam, moved: s.cam.y - was };
	});
	if (left.moved < 100) return `the annotation's page could not be moved for the test: ${JSON.stringify(left)}`;
	err = await click(".opc-smd-note-pane .opc-smd-note-back");
	if (err) return err;
	await wait(400);
	if (await page.evaluate(() => !!document.querySelector(".opc-smd-note-pane"))) return "the back arrow did not close the annotation";
	// 3. The yellow sign after the words (not after the line), and no trace of the section on the pages.
	const geo = await page.evaluate((i) => {
		const sign = document.querySelector(".opc-smd-sheet .opc-smd-note-sign");
		const block = window.smd.views[i].el;
		const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
		let r = null;
		while (walker.nextNode()) {
			const n = walker.currentNode;
			const k = n.textContent.indexOf("risk");
			if (k >= 0) {
				const range = document.createRange();
				range.setStart(n, k);
				range.setEnd(n, k + 4);
				r = range.getBoundingClientRect();
			}
		}
		const s = sign?.getBoundingClientRect();
		const shown = [...document.querySelectorAll(".opc-smd-sheet")].some((x) => x.textContent.includes("My thoughts") || x.textContent.includes("opc-note"));
		return { sign: s ? { l: s.left, t: s.top, b: s.bottom } : null, word: r ? { l: r.left, r: r.right, t: r.top, b: r.bottom } : null, shown };
	}, hyper);
	if (!geo.sign) return "no sign after the annotated words";
	if (!geo.word || Math.abs(geo.sign.l - geo.word.r) > 12 || geo.sign.b < geo.word.t || geo.sign.t > geo.word.b) return `the sign is not at the end of the chosen words: ${JSON.stringify(geo)}`;
	if (geo.shown) return "the annotation's section shows on the note's pages";
	// 4. A tap on the sign opens it again, where it was left, with its text.
	err = await click(".opc-smd-sheet .opc-smd-note-sign");
	if (err) return err;
	await wait(600);
	const again = await page.evaluate(() => {
		const s = window.smd.notePane?.surface;
		return s ? { cam: s.cam, text: document.querySelector(".opc-smd-note-pane .opc-smd-sheet")?.textContent ?? "" } : null;
	});
	if (!again) return "a tap on the sign did not open the annotation";
	if (!again.text.includes("My thoughts on this")) return "the annotation opened without its text";
	if (Math.abs(again.cam.y - left.y) > 1 || Math.abs(again.cam.z - 1.3) > 0.01) return `the annotation did not open where it was left: ${JSON.stringify(again.cam)} (left at ${JSON.stringify(left)})`;
	// 5. Delete.
	err = await click(".opc-smd-note-pane .opc-smd-note-delete");
	if (err) return err;
	await wait(400);
	file = await page.evaluate(() => window.md.file);
	if (file.includes("opc-note") || file.trimEnd() !== note.trimEnd()) return `deleting did not take the section away cleanly: ${JSON.stringify(file)}`;
	if (await page.evaluate(() => !!document.querySelector(".opc-smd-note-sign"))) return "the sign stayed after deleting";
	// 6. General index: headings under one another with their page; a tap goes there.
	err = await click(".opc-smd-bar .opc-smd-toc-button");
	if (err) return err;
	await wait(100);
	const rows = await page.evaluate(() => [...document.querySelectorAll(".opc-smd-toc .opc-smd-toc-row")].map((r) => ({ name: r.querySelector(".opc-smd-toc-name")?.textContent, page: r.querySelector(".opc-smd-toc-page")?.textContent, pad: parseFloat(r.style.paddingLeft) })));
	if (rows.length !== 2 || rows[0].name !== "Heart" || rows[1].name !== "Kidney" || !rows[0].page || !(rows[1].pad > rows[0].pad)) return `the index does not list the headings with pages, the second under the first: ${JSON.stringify(rows)}`;
	// 7. Text looks: off by default; Headings makes the first levels titles and the rest an outline from the edge.
	const looks = () =>
		page.evaluate(() => window.smd.blocks.map((b, i) => ({ body: b.body, look: window.smd.views[i]?.el.dataset.look ?? null, x: window.smd.flow.placed[i]?.x ?? null })));
	let l = await looks();
	if (l.some((x) => x.look)) return "a text look is on by default";
	await page.evaluate(() => window.smd.setLook({ preset: "headings" }));
	await wait(400);
	l = await looks();
	const by = (b) => l.find((x) => x.body === b);
	if (by("Hypertension risk is high").look !== "h2" || by("Causes").look !== "h3" || by("Salt").look !== "h4" || by("Sodium").look !== "list") return `Headings look: wrong roles ${JSON.stringify(l)}`;
	if (Math.abs(by("Sodium").x - by("Hypertension risk is high").x) > 1) return "Headings look: the outline under the titles does not start from the edge";
	await page.evaluate(() => window.smd.setLook({ preset: "none" }));
	await wait(300);
	// 8. Headings of what goes on below a part: one level under the section's, or from the first level again.
	await page.evaluate((i) => window.smd.select([i]), hyper);
	await page.evaluate(() => window.smd.convertSelection("table", "children", 0));
	await wait(500);
	const conv = await page.evaluate(() => window.smd.ranges[0]?.conv.id);
	if (!conv) return "the table was not made";
	await page.evaluate((id) => window.smd.setPartStyle(id, { depth: 2, rest: "headings" }), conv);
	await wait(500);
	const restH = () => page.evaluate(() => [...document.querySelectorAll(".opc-smd-sheet .opc-smd-block.is-rest-headings")].map((e) => e.dataset.restH));
	const next = await restH();
	await page.evaluate((id) => window.smd.setPartStyle(id, { depth: 2, rest: "headings", heads: "top" }), conv);
	await wait(500);
	const top = await restH();
	if (!next.length || !top.length || !(Number(top[0]) < Number(next[0])) || top[0] !== "2") return `headings below the part do not start again from the first level: next ${next}, top ${top}`;
	await page.evaluate((id) => window.smd.unconvert(id), conv);
	await wait(400);
	// 9. The lens: a finger tap after the pen was used shows the line alone; the line bar does it too.
	await page.evaluate(() => {
		window.smd.setZoomTool(true);
		window.smd.penSeen = true;
	});
	const kidney = await idx("Failure");
	const tapAt = await page.evaluate((i) => {
		const r = window.smd.views[i].body.getBoundingClientRect();
		return { x: r.left + 10, y: r.top + r.height / 2 };
	}, kidney);
	await page.evaluate(({ x, y }) => {
		const el = document.elementFromPoint(x, y);
		const fire = (type) => el.dispatchEvent(new PointerEvent(type, { pointerId: 31, pointerType: "touch", clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
		fire("pointerdown");
		fire("pointerup");
	}, tapAt);
	await wait(400);
	let z = await page.evaluate(() => window.smd.zoomRange());
	if (!z || z.from !== kidney) return `a finger tap with the lens on did not show the line alone: ${JSON.stringify(z)}`;
	await page.evaluate(() => window.smd.setZoomTool(false));
	await wait(200);
	await page.evaluate((i) => window.smd.select([i]), hyper);
	err = await click(".opc-smd-linebar .opc-smd-line-zoom");
	if (err) return err;
	await wait(400);
	z = await page.evaluate(() => window.smd.zoomRange());
	if (!z || z.from !== hyper) return "This line alone (line bar) did not zoom on the line";
	return "";
}

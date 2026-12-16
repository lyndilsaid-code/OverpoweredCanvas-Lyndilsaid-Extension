export const id = "smd-links";
export const bug = "Enhanced Markdown (phase 6): note names become links (text unchanged; first mention only; off), also inside converted parts; portals at the sheet's edge to another page (and back) and to another note; a link to a heading of the note goes there";
const filler = Array.from({ length: 34 }, (_, i) => `Filler paragraph ${i + 1} with enough words to fill a line or two on the sheet.`).join("\n\n");
const note = ["# Start", "", "The Clessidra measures time, a clessidra again.", "", "Jump to [[#Valves]] now.", "", "Read [[Other note]] too.", "", filler, "", "## Valves", "", "- Left atrium", "- Mitral"].join("\n");
export async function run(page) {
	await page.evaluate((t) => window.openMd(t, { names: ["Clessidra", "Left atrium", "Other note"] }), note);
	await page.evaluate(() => window.smd.fitWidth());
	const wait = (ms = 200) => page.waitForTimeout(ms);
	const autos = () => page.evaluate(() => [...document.querySelectorAll(".opc-smd-sheet .opc-smd-autolink")].map((a) => [a.textContent, a.dataset.href]));
	// 1. Names become links; the note's text stays as it is.
	let a = await autos();
	if (JSON.stringify(a.slice(0, 2)) !== JSON.stringify([["Clessidra", "Clessidra"], ["clessidra", "Clessidra"]])) return `automatic links: ${JSON.stringify(a)}`;
	if (await page.evaluate(() => window.md.writes.length)) return "automatic links changed the note";
	// A tap on one opens the note.
	const opened = await page.evaluate(() => {
		const el = document.querySelector(".opc-smd-sheet .opc-smd-autolink");
		const r = el.getBoundingClientRect();
		for (const type of ["pointerdown", "pointerup"]) el.dispatchEvent(new PointerEvent(type, { pointerId: 6, pointerType: "touch", clientX: r.left + 3, clientY: r.top + 3, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
		return window.md.opened.slice();
	});
	if (!opened.includes("Clessidra")) return `a tap on an automatic link did not open it (${JSON.stringify(opened)})`;
	// 2. Portals: to the page of Valves (its number) and to the other note.
	const signs = await page.evaluate(() => {
		const valves = window.smd.blocks.findIndex((b) => b.body === "Valves");
		const p = window.smd.debugLayout().placed[valves];
		return { page: p.sheet + 1, signs: [...document.querySelectorAll(".opc-smd-portal")].map((e) => [e.className, e.textContent]) };
	});
	if (signs.page < 2) return "the test note fits on one page";
	if (!signs.signs.some(([c, t]) => c.includes("is-page") && t === String(signs.page))) return `no portal to page ${signs.page}: ${JSON.stringify(signs.signs)}`;
	if (!signs.signs.some(([c]) => c.includes("is-note"))) return `no portal to the other note: ${JSON.stringify(signs.signs)}`;
	const y0 = await page.evaluate(() => window.smd.cam.y);
	await page.evaluate(() => document.querySelector(".opc-smd-portal.is-page").click());
	await wait(400);
	const there = await page.evaluate(() => {
		const valves = window.smd.blocks.findIndex((b) => b.body === "Valves");
		const r = window.smd.blockRect(valves);
		return { inView: r.y >= 0 && r.y < document.querySelector(".opc-smd").clientHeight, back: !!document.querySelector(".opc-smd-portal.is-back") };
	});
	if (!there.inView) return "the portal did not bring the target page into view";
	if (!there.back) return "no sign back at the target";
	await page.evaluate(() => document.querySelector(".opc-smd-portal.is-back").click());
	await wait(400);
	const y1 = await page.evaluate(() => window.smd.cam.y);
	if (Math.abs(y1 - y0) > 1) return `the sign back did not return (${y0} -> ${y1})`;
	await page.evaluate(() => document.querySelector(".opc-smd-portal.is-note").click());
	if (!(await page.evaluate(() => window.md.opened.includes("Other note")))) return "the portal to the other note did not open it";
	// 3. A link to a heading of this note goes there (the note is not opened again).
	await page.evaluate(() => {
		const el = [...document.querySelectorAll(".opc-smd-sheet a.internal-link")].find((x) => x.dataset.href === "#Valves");
		const r = el.getBoundingClientRect();
		for (const type of ["pointerdown", "pointerup"]) el.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: "touch", clientX: r.left + 3, clientY: r.top + 3, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
	});
	await wait(400);
	const jumped = await page.evaluate(() => {
		const valves = window.smd.blocks.findIndex((b) => b.body === "Valves");
		const r = window.smd.blockRect(valves);
		return { inView: r.y >= 0 && r.y < document.querySelector(".opc-smd").clientHeight, opened: window.md.opened.includes("#Valves") };
	});
	if (jumped.opened || !jumped.inView) return `a link to a heading of the note did not go there (${JSON.stringify(jumped)})`;
	// 4. Only the first mention; then off.
	await page.evaluate(() => {
		window.smdSettings.autoLinkFirst = true;
		window.smd.refresh();
	});
	await wait();
	a = await autos();
	if (a.filter(([, h]) => h === "Clessidra").length !== 1) return `first mention only: ${JSON.stringify(a)}`;
	await page.evaluate(() => {
		window.smdSettings.autoLinkFirst = false;
		window.smdSettings.autoLinks = false;
		window.smd.refresh();
	});
	await wait();
	if ((await autos()).length) return "automatic links stay after turning them off";
	// 5. Inside a converted part.
	await page.evaluate(() => {
		window.smdSettings.autoLinks = true;
		window.smd.refresh();
		const v = window.smd.blocks.findIndex((b) => b.body === "Valves");
		window.smd.convert(v, window.smd.blocks.length, "map");
	});
	await wait(500);
	const inBox = await page.evaluate(() => [...document.querySelectorAll(".opc-smd-sheet .opc-smd-conv-node .opc-smd-autolink")].map((x) => x.textContent));
	if (!inBox.includes("Left atrium")) return `no automatic link inside the mind map (${JSON.stringify(inBox)})`;
	return null;
}

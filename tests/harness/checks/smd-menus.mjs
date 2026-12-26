import { touch } from "../touch.mjs";
export const id = "smd-menus";
export const bug = "Enhanced Markdown menus (26 Dec): dragging a menu scrolls it and chooses nothing, dragging along the bar switches nothing on; entries never run over each other; titles stand out, with an 'i' that explains them; a menu opened again after a choice stays where it was; the color round the pages can be chosen";
const note = Array.from({ length: 14 }, (_, k) => `${"#".repeat((k % 3) + 1)} Part ${k}\n\n- one ${k}\n\t- two ${k}`).join("\n\n");
export async function run(page) {
	const wait = (ms = 250) => page.waitForTimeout(ms);
	await page.setViewportSize({ width: 900, height: 480 });
	const wrap = (w, h) => page.evaluate(([w, h]) => { const e = document.getElementById("wrap"); e.style.width = w; e.style.height = h; }, [w, h]);
	await wrap("900px", "480px");
	try {
		const hand = await touch(page);
		await page.evaluate((t) => { window.openMd(t, { portals: false }).then(() => { const s = window.smd.host; window.saved = []; const old = s.saveTool; s.saveTool = (p) => { window.saved.push(p); old(p); }; const l = window.smd.setLayout.bind(window.smd); window.smd.setLayout = (p) => { window.saved.push(p); l(p); }; }); }, note);
		await wait(500);
		const problems = () => page.evaluate(() => {
			const pop = document.querySelector(".opc-smd-pop");
			if (!pop) return "no menu";
			const kids = [...pop.children].filter((e) => !e.matches(".opc-smd-pop-grip, .opc-smd-pop-corner"));
			for (const el of [...kids, ...pop.querySelectorAll("button")]) if (el.scrollHeight > el.clientHeight + 3 && el.clientHeight) return `cut text: ${el.textContent.slice(0, 40)} ${el.scrollHeight} > ${el.clientHeight}`;
			for (let k = 1; k < kids.length; k++) {
				const a = kids[k - 1].getBoundingClientRect(), b = kids[k].getBoundingClientRect();
				if (a.bottom > b.top + 0.5 && a.right > b.left + 0.5 && b.right > a.left + 0.5) return `entries overlap: ${kids[k - 1].textContent} / ${kids[k].textContent}`;
			}
			return "";
		});
		for (const kind of ["page", "breaks", "width", "indent", "scale", "margins", "row", "desk"]) {
			await page.evaluate((k) => window.smd.openPop(k, document.querySelector(".opc-smd-bar button")), kind);
			await wait(120);
			const bad = await problems();
			if (bad) return `menu "${kind}": ${bad}`;
			const n = await page.evaluate(() => [document.querySelectorAll(".opc-smd-pop .opc-smd-pop-title").length, document.querySelectorAll(".opc-smd-pop .opc-smd-info").length]);
			if (!n[0] || !n[1]) return `menu "${kind}" has no title with an "i"`;
			await page.screenshot({ path: `/tmp/menu-${kind}.png` });
			await page.evaluate(() => document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
		}
		// A finger drag over the entries scrolls; nothing is chosen.
		await page.evaluate(() => window.smd.openPop("page", document.querySelector(".opc-smd-bar button")));
		await wait();
		await page.evaluate(() => (window.saved.length = 0));
		const mid = await page.evaluate(() => { const r = [...document.querySelectorAll(".opc-smd-pop .opc-smd-choice")].map((b) => b.getBoundingClientRect()).filter((r) => r.bottom < 440).pop(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
		await hand.drag(mid, { x: mid.x, y: mid.y - 230 });
		await wait(500);
		const after = await page.evaluate(() => ({ top: document.querySelector(".opc-smd-pop")?.scrollTop ?? -1, saved: window.saved }));
		if (after.saved.length) return `dragging the menu chose an option: ${JSON.stringify(after.saved)}`;
		if (!(after.top > 40)) return `dragging the menu did not scroll it (${after.top})`;
		// The "i" shows and hides its text; a choice keeps the menu's place.
		const info = await page.evaluate(() => { const b = [...document.querySelectorAll(".opc-smd-pop .opc-smd-info")].find((x) => { const r = x.getBoundingClientRect(); return r.top > 80 && r.bottom < 400; }); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
		await hand.tap(info);
		await wait();
		if (!(await page.evaluate(() => (document.querySelector(".opc-smd-pop-info")?.textContent.length ?? 0) > 20))) return "a tap on the i shows no description";
		await hand.tap(info);
		await wait();
		if (await page.evaluate(() => !!document.querySelector(".opc-smd-pop-info"))) return "a second tap on the i does not hide it";
		// Along the bar: dragging it switches nothing on.
		await page.evaluate(() => { document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); window.saved.length = 0; });
		const bar = await page.evaluate(() => { const b = document.querySelector(".opc-smd-bar"); const r = b.getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2, w: r.width, more: b.scrollWidth > b.clientWidth + 5 }; });
		if (bar.more) {
			await hand.drag({ x: bar.x + bar.w * 0.7, y: bar.y }, { x: bar.x + bar.w * 0.2, y: bar.y });
			await wait(500);
			const s = await page.evaluate(() => window.saved);
			if (s.length) return `dragging along the bar changed a setting: ${JSON.stringify(s)}`;
		}
		// Headings start: kept with the note, the menu stays open.
		await page.evaluate(() => window.smd.openPop("breaks", document.querySelector(".opc-smd-bar button")));
		await wait();
		await hand.tap(await page.evaluate(() => { const b = document.querySelector(".opc-smd-head-start-1-page"); b.scrollIntoView({ block: "center" }); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }));
		await wait(500);
		const st = await page.evaluate(() => {
			const tops = [];
			window.smd.blocks.forEach((b, i) => { if (b.kind === "heading" && b.level === 1) { const p = window.smd.placeOf?.(i); tops.push(p?.sheet ?? null); } });
			const pop = document.querySelector(".opc-smd-pop");
			return { layout: window.smd.inkFile.layout?.headStart, open: !!pop, top: pop?.scrollTop, sheets: window.smd.flow.sheets.length };
		});
		if (st.layout?.[1] !== "page") return `the heading start was not kept with the note: ${JSON.stringify(st)}`;
		if (!st.open || !(st.top > 20)) return `the menu did not stay open where it was: ${JSON.stringify(st)}`;
		if (st.sheets < 5) return `level 1 headings do not each start a page: ${st.sheets} pages for 5 of them`;
		// The color round the pages.
		await page.evaluate(() => { document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); window.smd.openPop("desk", document.querySelector(".opc-smd-desk-button")); });
		await wait(900);
		await page.evaluate(() => document.querySelectorAll(".opc-smd-pop .opc-smd-dot")[4].click());
		await wait();
		const desk = await page.evaluate(() => getComputedStyle(document.querySelector(".opc-smd")).backgroundColor);
		if (desk !== "rgb(31, 58, 95)") return `the color round the pages is ${desk}`;
		return "";
	} finally {
		await wrap("", "");
		await page.setViewportSize({ width: 1200, height: 800 });
	}
}

export const id = "smd-breaks-images";
export const bug = "Enhanced Markdown (23 Dec): lines and page or column breaks put in by hand (with their own thickness and color, undo), the empty-space ornament, and pictures that stay small and open alone with unlimited zoom";
const note = ["# Title", "", ...Array.from({ length: 12 }, (_, k) => `Paragraph ${k} with a few words.`).join("\n\n").split("\n")].join("\n");
export async function run(page) {
	const wait = (ms = 300) => page.waitForTimeout(ms);
	await page.evaluate((t) => window.openMd(t, { portals: false }), note);
	await page.evaluate(() => window.smd.fitWidth());
	await wait(300);
	const idx = (body) => page.evaluate((b) => window.smd.blocks.findIndex((x) => x.body === b), body);
	const placed = (i) => page.evaluate((i) => window.smd.debugLayout().placed[i], i);
	const sheets = () => page.evaluate(() => window.smd.debugLayout().sheets);

	// 1. A page break before a paragraph starts a new page there; undo takes it away.
	const p5 = await idx("Paragraph 5 with a few words.");
	const before = await placed(p5);
	const n0 = await sheets();
	if (!before || before.sheet !== 0) return `paragraph 5 is not on the first page to begin with: ${JSON.stringify(before)}`;
	await page.evaluate((i) => window.smd.addBreak(i, "page"), p5);
	await wait(250);
	const after = await placed(p5);
	if (!after || after.sheet !== 1 || after.y > 140) return `a page break did not move the paragraph to the top of a new page: ${JSON.stringify(after)}`;
	if ((await sheets()) !== n0 + 1) return `a page break did not add a page (${n0} -> ${await sheets()})`;
	if (!(await page.evaluate(() => !!document.querySelector(".opc-smd-user-break.is-page")))) return "the page break has no sign";
	// The ornament in the empty space it leaves.
	const filler = await page.evaluate(() => { const f = document.querySelector(".opc-smd-filler"); return f ? getComputedStyle(f).borderStyle : null; });
	if (filler === null) return "the space left by the page break has no ornament";
	if (filler.includes("dashed")) return "the empty space still has the old dashed frame";
	await page.evaluate(() => window.smd.undo());
	await wait(250);
	if ((await placed(p5)).sheet !== 0) return "undo did not take the page break away";

	// 2. A hand-made line above a paragraph, with room for it, thickness and color.
	const p3 = await idx("Paragraph 3 with a few words.");
	const p4 = p3 + 1;
	const y0 = (await placed(p4)).y;
	await page.evaluate(() => Object.assign(window.smdSettings, { lineSize: 6, lineColor: "#d03030" }));
	await page.evaluate((i) => window.smd.addBreak(i, "line"), p3);
	await wait(250);
	const line = await page.evaluate(() => { const l = document.querySelector(".opc-smd-user-line"); if (!l) return null; const s = getComputedStyle(l); const r = l.getBoundingClientRect(); return { h: r.height, w: r.width, bg: s.backgroundColor, pos: s.position }; });
	if (!line) return "no line was drawn";
	if (line.pos !== "absolute" || line.w < 50) return `the line is not drawn across the block: ${JSON.stringify(line)}`;
	if (line.bg !== "rgb(208, 48, 48)") return `the line does not have its color: ${line.bg}`;
	const y1 = (await placed(p4)).y;
	if (y1 <= y0) return `the line takes no room above its paragraph (the next one stays at ${y0} -> ${y1})`;
	// Its menu: thicker, then remove.
	await page.evaluate(() => { const l = document.querySelector(".opc-smd-user-line"); const r = l.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const fire = (type) => l.dispatchEvent(new PointerEvent(type, { pointerId: 41, pointerType: "touch", clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1 })); fire("pointerdown"); fire("pointerup"); });
	await wait(200);
	const menu = await page.evaluate(() => !!document.querySelector(".opc-smd-pop"));
	if (!menu) return "a tap on the line did not open its menu";
	const removed = await page.evaluate(() => { const b = [...document.querySelectorAll(".opc-smd-pop .opc-smd-choice, .opc-smd-pop button")].find((x) => /Remove/.test(x.textContent || x.getAttribute("aria-label") || "")); if (!b) return false; b.click(); return true; });
	if (!removed) return "the line's menu has no Remove";
	await wait(200);
	if (await page.evaluate(() => !!document.querySelector(".opc-smd-user-line"))) return "Remove did not take the line away";

	// 3. Pictures stay small and open alone; the zoom has no small limit.
	const pic = await page.evaluate(() => {
		const c = document.createElement("canvas"); c.width = 1200; c.height = 900;
		const g = c.getContext("2d"); g.fillStyle = "#3a7"; g.fillRect(0, 0, 1200, 900); g.fillStyle = "#fff"; g.fillRect(500, 400, 200, 100);
		const body = document.querySelector(".opc-smd-sheet .opc-smd-block[data-index='2'] .opc-smd-body");
		const span = document.createElement("span"); span.className = "internal-embed image-embed";
		const img = document.createElement("img"); img.src = c.toDataURL(); span.appendChild(img); body.appendChild(span);
		return new Promise((ok) => img.onload = () => { window.smd.layout(); const r = img.getBoundingClientRect(); ok({ h: r.height, w: r.width, em: parseFloat(getComputedStyle(img).fontSize) }); });
	});
	if (pic.h > pic.em * 7.5 * 1.01 * 4 || pic.h > 260) return `the picture is not small on the page: ${JSON.stringify(pic)}`;
	await page.evaluate(() => { const img = document.querySelector(".opc-smd-body .image-embed img"); const r = img.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const el = document.elementFromPoint(x, y); const fire = (type) => el.dispatchEvent(new PointerEvent(type, { pointerId: 42, pointerType: "touch", clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1 })); fire("pointerdown"); fire("pointerup"); });
	await wait(300);
	const view = await page.evaluate(() => { const v = document.querySelector(".opc-smd-image-view"); if (!v) return null; const i = v.querySelector("img").getBoundingClientRect(); const r = v.getBoundingClientRect(); return { vw: r.width, vh: r.height, w: i.width, h: i.height }; });
	if (!view) return "a tap on a picture did not open it alone " + JSON.stringify(await page.evaluate(() => { const img = document.querySelector(".opc-smd-body .image-embed img"); const r = img.getBoundingClientRect(); const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { cls: el.className, tag: el.tagName, g: window.smd.gesture, ed: !!document.querySelector(".opc-smd-editor") }; }));
	if (view.w < view.vw * 0.5 && view.h < view.vh * 0.5) return `the picture opened alone is not fitted to the view: ${JSON.stringify(view)}`;
	const zoomIn = async (n) => { for (let k = 0; k < n; k++) await page.evaluate(() => document.querySelector(".opc-smd-image-in").click()); };
	await zoomIn(12);
	const big = await page.evaluate(() => document.querySelector(".opc-smd-image-view img").getBoundingClientRect().width);
	if (big < view.w * 100) return `the picture does not zoom in far: ${view.w} -> ${big}`;
	// The wheel zooms around the pointer and Esc closes.
	await page.evaluate(() => document.querySelector(".opc-smd-image-fit").click());
	const fitW = await page.evaluate(() => document.querySelector(".opc-smd-image-view img").getBoundingClientRect().width);
	if (Math.abs(fitW - view.w) > 2) return `Fit did not fit the picture again: ${fitW} vs ${view.w}`;
	const c = await page.evaluate(() => { const r = document.querySelector(".opc-smd-image-view").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
	await page.mouse.move(c.x, c.y);
	await page.mouse.wheel(0, -400);
	await wait(100);
	const wheelW = await page.evaluate(() => document.querySelector(".opc-smd-image-view img").getBoundingClientRect().width);
	if (wheelW <= fitW * 1.5) return `the wheel did not zoom: ${fitW} -> ${wheelW}`;
	await page.keyboard.press("Escape");
	await wait(100);
	if (await page.evaluate(() => !!document.querySelector(".opc-smd-image-view"))) return "Esc did not close the picture";
	return "";
}

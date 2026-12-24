export const id = "smd-row-pages";
export const bug = "Enhanced Markdown (24 Dec): pages side by side have their own button: 2 to 5 pages in a row, their height, and lines above headings (on by default in this mode, none in the others)";
const note = ["# Title", "", ...Array.from({ length: 16 }, (_, s) => [`## Section ${s}`, "", ...Array.from({ length: 14 }, (_, k) => `Paragraph ${s}.${k} with enough words to fill a good part of the line and more.`).join("\n\n").split("\n"), ""]).flat()].join("\n");
export async function run(page) {
	const wait = (ms = 300) => page.waitForTimeout(ms);
	await page.evaluate((t) => window.openMd(t, { portals: false }), note);
	await wait(300);
	const shown = () => page.evaluate(() => { const b = document.querySelector(".opc-smd-bar .opc-smd-row-button"); return !!b && getComputedStyle(b).display !== "none"; });
	if (await shown()) return "the side-by-side button shows while pages go down";
	const rules0 = await page.evaluate(() => document.querySelectorAll(".opc-smd-rule.is-section").length);
	if (rules0) return `lines above headings appeared in the normal mode: ${rules0}`;
	await page.evaluate(() => window.smd.setLayout({ three: true, across: false }));
	await wait(300);
	if (!(await shown())) return "no side-by-side button in that mode";
	const sheets = () => page.evaluate(() => window.smd.pos.map((p, i) => ({ x: Math.round(p.x), y: Math.round(p.y), h: Math.round(window.smd.flow.sheets[i].height) })));
	let s = await sheets();
	if (s.length < 6) return `too few pages for the check: ${s.length}`;
	if (!(s[0].y === s[2].y && s[3].y > s[0].y)) return `three pages are not in a row: ${JSON.stringify(s.slice(0, 4))}`;
	const rules = await page.evaluate(() => document.querySelectorAll(".opc-smd-rule.is-section").length);
	if (rules < 3) return `no lines above the headings in the side-by-side mode: ${rules}`;
	// Five in a row.
	await page.evaluate(() => document.querySelector(".opc-smd-bar .opc-smd-row-button").click());
	await wait(120);
	const ok5 = await page.evaluate(() => { const b = document.querySelector(".opc-smd-pop .opc-smd-row-count-5"); if (!b) return false; b.click(); return true; });
	if (!ok5) return "the window has no choice of 5 pages";
	await wait(300);
	s = await sheets();
	if (!(s[0].y === s[4].y && s[5] && s[5].y > s[0].y)) return `five pages are not in a row: ${JSON.stringify(s.slice(0, 6))}`;
	// Half as tall.
	const h0 = s[0].h;
	await page.evaluate(() => window.smd.setLayout({ rowHeight: 0.5 }));
	await wait(300);
	s = await sheets();
	if (Math.abs(s[0].h / h0 - 0.5) > 0.03) return `the page height did not change to half: ${h0} -> ${s[0].h}`;
	// Lines off.
	await page.evaluate(() => window.smd.setLayout({ headRules: false }));
	await wait(300);
	if (await page.evaluate(() => document.querySelectorAll(".opc-smd-rule.is-section").length)) return "lines above headings stay after turning them off";
	await page.evaluate(() => window.smd.setLayout({ three: false }));
	await wait(300);
	if (await shown()) return "the button stays after leaving the mode";
	return "";
}

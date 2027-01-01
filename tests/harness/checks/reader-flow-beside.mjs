import { makePdfOf } from "../lib/pdf.mjs";

export const id = "reader-flow-beside";
export const bug = "Reflow in the reader (1 Jan 03:12): beside a picture every short line became a paragraph of its own, so the text did not fill the page; now the lines at either side of it are one paragraph that goes from margin to margin, and a list stays a list";

const line = (s, x, y, size = 11, font = "F1") => `BT /${font} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${s}) Tj ET `;
const FULL = "words that go from the left margin of this page to the right one and so fill the whole";
const beside = ["It is a matter on which they", "insist again and again, since", "in these infections the", "hands of the people (or not)", "have an important part."];

export async function run(page, h) {
	const side = (x, pic) => [line(`First ${FULL}`, 60, 720), line("ends.", 60, 706), `0.9 0.6 0.3 rg ${pic} 480 250 200 re f 0 g `, line("1.2.3 The hands", x, 660, 11, "F2"),
		...beside.map((s, k) => line(s, x, 640 - k * 14)), line("- soap and water", x, 556), line("- gloves", x, 542), line(`Last ${FULL}`, 60, 440), line("ends too.", 60, 426)].join("");
	const pdf = makePdfOf([side(60, 300), side(330, 60)], [[], []]);
	await page.evaluate((b) => window.openReader(b, {}, { version: 1, highlights: [] }), pdf);
	const drawn = (flow) => page.waitForFunction((f) => { const s = window.reader.surface; return s.flowing === f && s.pages[0].drawn && s.pages[1].drawn; }, flow, { timeout: 8000 }).then(() => h.wait(250));
	await drawn(false);
	await page.click(".opc-reader-flow-button");
	await drawn(true);
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/reader-flow-beside.png` });
	const got = await page.evaluate(() => window.reader.surface.pages.map((p) => Array.from(p.textEl.children).filter((e) => !e.matches(".opc-flow-number, span")).map((e) => ({ kind: e.className.split(" ")[0].slice(9), level: e.dataset.level, text: e.textContent.replace(/\s+/g, " ").trim(), share: (() => { const r = document.createRange(); r.selectNodeContents(e); const w = Math.max(...Array.from(r.getClientRects()).map((c) => c.right)) - p.textEl.getBoundingClientRect().left; return w / p.textEl.clientWidth; })() }))));
	for (const [n, blocks] of got.entries()) {
		const whole = blocks.find((b) => b.text === beside.join(" "));
		if (!whole) return `page ${n + 1}: the lines beside the picture are not one paragraph: ${JSON.stringify(blocks.map((b) => b.text.slice(0, 40)))}`;
		if (whole.share < 0.8) return `page ${n + 1}: the paragraph fills only ${Math.round(whole.share * 100)}% of the page`;
		if (!blocks.some((b) => b.text === "- soap and water") || !blocks.some((b) => b.text === "- gloves")) return `page ${n + 1}: the list: ${JSON.stringify(blocks.map((b) => b.text.slice(0, 40)))}`;
		if (!blocks.some((b) => b.kind === "figure")) return `page ${n + 1}: the picture is gone`;
	}
	return "";
}

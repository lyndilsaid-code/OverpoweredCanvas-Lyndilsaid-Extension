export const id = "smd-page-flow";
export const bug = "Enhanced Markdown pages (23 Dec): the page fits the screen and moves only up and down (a wide table slides alone), a swipe glides on, long blocks are split across pages instead of leaving half-empty pages, objects can move whole with a frame filling the room, continuous mode, margins above and below, justified text, text fitting the screen";
const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ");
const table = ["| " + Array.from({ length: 14 }, (_, i) => `Column ${i + 1}`).join(" | ") + " |", "|" + " --- |".repeat(14), ...Array.from({ length: 6 }, (_, r) => "| " + Array.from({ length: 14 }, (_, i) => `cell ${r}.${i} long`).join(" | ") + " |")].join("\n");
const note = ["# Pages", "", ...Array.from({ length: 14 }, (_, i) => `Paragraph ${i + 1}. ${long}\n`), table, "", "The end."].join("\n");
export async function run(page) {
	await page.evaluate((text) => window.openMd(text), note);
	// A table renderer for the stub: rows and cells.
	const sheets = () => page.evaluate(() => window.smd.debugLayout().sheets);
	const s0 = await page.evaluate(() => ({ x: window.smd.cam.x, y: window.smd.cam.y, z: window.smd.cam.z }));
	// One finger: a diagonal drag moves only up and down.
	const drag = (x0, y0, x1, y1, steps = 8, ms = 16, pause = 0) =>
		page.evaluate(
			async ({ x0, y0, x1, y1, steps, ms, pause }) => {
				const root = document.querySelector(".opc-smd");
				const el = document.elementFromPoint(x0, y0) ?? root;
				const fire = (type, x, y) => el.dispatchEvent(new PointerEvent(type, { pointerId: 21, pointerType: "touch", clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
				fire("pointerdown", x0, y0);
				for (let i = 1; i <= steps; i++) {
					fire("pointermove", x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps);
					await new Promise((r) => setTimeout(r, ms));
				}
				if (pause) await new Promise((r) => setTimeout(r, pause));
				fire("pointerup", x1, y1);
				return { x: window.smd.cam.x, y: window.smd.cam.y };
			},
			{ x0, y0, x1, y1, steps, ms, pause },
		);
	// (held still before the finger leaves: no glide)
	const a = await drag(600, 600, 520, 300, 10, 30, 160);
	if (Math.abs(a.x - s0.x) > 0.01) return `a drag moved the page sideways (${s0.x} -> ${a.x})`;
	if (!(a.y > s0.y)) return "a drag did not move the page up";
	await page.waitForTimeout(400);
	const still = await page.evaluate(() => window.smd.cam.y);
	if (Math.abs(still - a.y) > 0.5) return `a drag held still before release glided on (${a.y} -> ${still})`;
	// A quick swipe glides on after the finger leaves.
	const b = await drag(600, 700, 600, 400, 4, 8);
	await page.waitForTimeout(300);
	const glided = await page.evaluate(() => window.smd.cam.y);
	if (!(glided > b.y + 20)) return `a quick swipe did not glide on (${b.y} -> ${glided})`;
	// A table wider than the page slides alone; the page stays where it is.
	const wide = await page.evaluate(async () => {
		const s = window.smd;
		const i = s.blocks.findIndex((b) => b.kind === "table");
		const p = s.flow.placed[i];
		s.showSheet(p.sheet);
		await new Promise((r) => setTimeout(r, 400));
		const r = s.blockRect(i);
		return { i, x: r.x, y: r.y + Math.min(r.h, 60) / 2, wide: s.wideness(i), cam: s.cam.x };
	});
	if (!(wide.wide > 0)) return "the wide table does not count as wider than the page";
	const el0 = await page.evaluate(() => document.querySelector(".opc-smd").getBoundingClientRect());
	await drag(el0.left + 500, el0.top + wide.y + 10, el0.left + 200, el0.top + wide.y + 14, 8, 16);
	const slid = await page.evaluate((i) => ({ x: window.smd.blockRect(i).x, cam: window.smd.cam.x, side: getComputedStyle(document.querySelector(`.opc-smd-sheet .opc-smd-block[data-index="${i}"]`)).transform }), wide.i);
	if (slid.cam !== wide.cam) return "a sideways drag on the wide table moved the page";
	if (!(slid.x < wide.x - 50) || slid.side === "none") return `the wide table did not slide sideways (${wide.x} -> ${slid.x}, ${slid.side})`;
	// Long blocks split: no page ends half empty when the next block is text.
	const lay = await page.evaluate(() => {
		const s = window.smd;
		const pieces = document.querySelectorAll(".opc-smd-piece").length;
		const cut = s.flow.placed.filter((p) => p && p.full).length;
		return { pieces, cut, sheets: s.flow.sheets.length };
	});
	if (!lay.cut || lay.pieces !== lay.cut) return `long paragraphs were not split across pages (cut ${lay.cut}, pieces ${lay.pieces})`;
	// Tap on the rest of a split block (on the next page) selects that block.
	const tapPiece = await page.evaluate(async () => {
		const s = window.smd;
		const piece = document.querySelector(".opc-smd-piece");
		const i = Number(piece.dataset.index);
		const pc = s.flow.pieces.find((q) => q.index === i);
		s.showSheet(pc.sheet);
		await new Promise((r) => setTimeout(r, 400));
		s.fitWidth();
		const r = piece.getBoundingClientRect();
		const y = r.top + pc.from * s.cam.z + (pc.h * s.cam.z) / 2;
		const x = r.left + 30;
		const hit = s.blockAtView(x - s.el.getBoundingClientRect().left, y - s.el.getBoundingClientRect().top);
		return { i, hit };
	});
	if (tapPiece.hit !== tapPiece.i) return `the rest of a split block does not answer as that block (${JSON.stringify(tapPiece)})`;
	// Objects moved whole: a frame fills the room.
	await page.evaluate(() => window.smd.setLook({ splitText: false, splitObjects: "move", fillGaps: true }));
	const fill = await page.evaluate(() => ({ fillers: document.querySelectorAll(".opc-smd-filler").length, cut: window.smd.flow.placed.filter((p) => p && p.full).length }));
	if (fill.cut) return "with splitting off, blocks were still split";
	if (!fill.fillers) return "blocks moved whole left the room empty (no frame)";
	await page.evaluate(() => window.smd.setLook({ fillGaps: false }));
	if (await page.evaluate(() => document.querySelectorAll(".opc-smd-filler").length)) return "frames stayed with filling off";
	// Margins above and below.
	const y0 = await page.evaluate(() => window.smd.flow.placed[0].y);
	await page.evaluate(() => window.smd.setLook({ marginTop: 4 }));
	const y1 = await page.evaluate(() => window.smd.flow.placed[0].y);
	if (!(y1 < y0)) return `a smaller top margin did not move the text up (${y0} -> ${y1})`;
	// Continuous: one sheet.
	await page.evaluate(() => window.smd.setLook({ continuous: true }));
	if ((await sheets()) !== 1) return `continuous mode has ${await sheets()} sheets`;
	await page.evaluate(() => window.smd.setLook({ continuous: false }));
	// Justified text.
	await page.evaluate(() => window.smd.setLook({ justify: true }));
	const just = await page.evaluate(() => getComputedStyle(document.querySelector(".opc-smd-sheet .opc-smd-block p")).textAlign);
	if (just !== "justify") return `justified text is ${just}`;
	// Text fits the screen: the page is as wide as the view, at 100 %.
	await page.evaluate(() => {
		window.smd.setLook({ widthMode: "text" });
		window.smd.fitWidth();
	});
	const tw = await page.evaluate(() => ({ w: window.smd.flow.sheets[0].width, vw: document.querySelector(".opc-smd").clientWidth, z: window.smd.cam.z }));
	if (!(tw.w > tw.vw * 0.85 && tw.w <= tw.vw) || Math.abs(tw.z - 1) > 0.01) return `text fitting the screen: page ${tw.w} px in a ${tw.vw} px view at ${tw.z}`;
	// Free: moves sideways again.
	await page.evaluate(() => {
		window.smd.setLook({ widthMode: "free" });
		window.smd.fitWidth();
	});
	const fx = await page.evaluate(() => window.smd.cam.x);
	const f2 = await drag(600, 500, 400, 500, 8, 16);
	if (!(Math.abs(f2.x - fx) > 10)) return "moving freely, a sideways drag did not move the page";
	return null;
}

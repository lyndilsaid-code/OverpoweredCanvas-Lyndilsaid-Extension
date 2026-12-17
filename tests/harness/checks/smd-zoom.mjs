export const id = "smd-zoom";
export const bug = "Enhanced Markdown zoom: a pen tap with the zoom button on shows only that line and its sub-outline, laid out as if alone (index, indent from the left edge); a tap outside shows the whole note; hide-only mode moves nothing";
const note = "# Heart\n\nIntro.\n\n## Chambers\n\n- Atria\n  - Right\n    - Node\n      - Deeper\n      - Deeper two\n    - Other\n- Ventricles\n\n## Valves\n\n- Mitral";
export async function run(page) {
	await page.evaluate((t) => window.openMd(t, {}), note);
	const read = () =>
		page.evaluate(() => {
			const out = {};
			for (const el of document.querySelectorAll(".opc-smd-sheet .opc-smd-block")) {
				if (getComputedStyle(el).display === "none") continue;
				const b = window.smd.blocks[Number(el.dataset.index)];
				out[b.body] = { index: el.querySelector(".opc-smd-index")?.textContent ?? "", x: el.offsetLeft };
			}
			return out;
		});
	const before = await read();
	const tap = (body, type = "pen") =>
		page.evaluate(
			async ({ body, type }) => {
				const el = document.querySelector(".opc-smd");
				const base = el.getBoundingClientRect();
				let x, y;
				if (body) {
					const r = window.smd.blockRect(window.smd.blocks.findIndex((b) => b.body === body));
					x = base.left + r.x + 20;
					y = base.top + r.y + r.h / 2;
				} else {
					x = base.right - 8;
					y = base.bottom - 8;
				}
				const target = document.elementFromPoint(x, y);
				const fire = (t) => target.dispatchEvent(new PointerEvent(t, { pointerId: 41, pointerType: type, clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: t === "pointerup" ? 0 : 1 }));
				fire("pointerdown");
				fire("pointerup");
				await new Promise((res) => setTimeout(res, 300));
			},
			{ body, type },
		);
	// The zoom button turns the tool on.
	await page.evaluate(() => document.querySelector(".opc-smd-zoom-button").click());
	if (!(await page.evaluate(() => window.smd.zoomTool))) return "the zoom button did not turn the tool on";
	await tap("Right");
	const z = await read();
	const shown = Object.keys(z).sort().join(",");
	if (shown !== "Deeper,Deeper two,Node,Other,Right") return `zoom on Right shows: ${shown}`;
	if (z.Right.index !== "1" || z.Node.index !== "1.1" || z.Deeper.index !== "1.1.1" || z.Other.index !== "1.2") return `as if alone, the index does not start again: ${JSON.stringify(Object.fromEntries(Object.entries(z).map(([k, v]) => [k, v.index])))}`;
	if (!(z.Right.x < before.Right.x) || Math.abs(z.Right.x - before.Atria.x) > 2) return `as if alone, Right does not start from the left edge (${before.Right.x} -> ${z.Right.x}, top items at ${before.Atria.x})`;
	if (!(z.Node.x > z.Right.x)) return "as if alone, the sub-outline lost its indent";
	// A tap outside the shown lines: the whole note again (the tool stays on).
	await tap(null);
	const all = await read();
	if (!all.Heart || !all.Mitral) return "a tap outside did not show the whole note again";
	if (!(await page.evaluate(() => window.smd.zoomTool))) return "the zoom tool turned off after the tap outside";
	if (all.Right.x !== before.Right.x || all.Right.index !== before.Right.index) return "the whole note did not come back as it was";
	// Hide only: the rest is hidden, nothing moves.
	await page.evaluate(() => window.smd.setLook({ zoomMode: "hide" }));
	await tap("Right");
	const h = await read();
	if (h.Heart || !h.Right) return "hide only: the rest is still shown";
	if (h.Right.x !== before.Right.x || h.Right.index !== before.Right.index) return `hide only: the line moved or was numbered again (${h.Right.x}, ${h.Right.index})`;
	// The bar's button shows the whole note too (no pen needed).
	await page.evaluate(() => document.querySelector(".opc-smd-zoom-all").click());
	if (!(await read()).Heart) return "the 'show the whole note' button did not bring the note back";
	// Without the tool, a pen tap does not zoom.
	await page.evaluate(() => window.smd.setZoomTool(false));
	if (await page.evaluate(() => !!window.smd.zoomRange())) return "turning the tool off left the zoom on";
}

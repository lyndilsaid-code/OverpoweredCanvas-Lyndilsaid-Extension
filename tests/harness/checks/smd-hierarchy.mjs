export const id = "smd-hierarchy";
export const bug = "Enhanced Markdown (phase 2): section index, level colors starting again under each heading, symbols without indent, levels past the page's edge reached by a tap, one size multiplier";
const note = "# Heart\n\nIntro.\n\n## Chambers\n\n- Atria\n  - Right\n    - Node\n      - Deeper\n      - Deeper two\n- Ventricles\n\n## Valves\n\n- Mitral";
export async function run(page) {
	await page.evaluate((t) => window.openMd(t, { levelColors: true }), note);
	const a = await page.evaluate(() => {
		const out = {};
		for (const el of document.querySelectorAll(".opc-smd-sheet .opc-smd-block")) {
			const b = window.smd.blocks[Number(el.dataset.index)];
			out[b.body] = { index: el.querySelector(".opc-smd-index")?.textContent ?? "", color: el.style.getPropertyValue("--opc-smd-color"), x: el.offsetLeft };
		}
		return out;
	});
	const want = { Heart: "1", Chambers: "1.1", Atria: "1.1.1", Right: "1.1.1.1", Node: "1.1.1.1.1", Deeper: "1.1.1.1.1.1", "Deeper two": "1.1.1.1.1.2", Ventricles: "1.1.2", Valves: "1.2", Mitral: "1.2.1" };
	for (const [k, v] of Object.entries(want)) if (a[k]?.index !== v) return `index of ${k}: expected ${v}, got ${a[k]?.index}`;
	if (a["Intro."].index) return "a paragraph got an index";
	if (a.Atria.color !== a.Mitral.color || !a.Atria.color) return `colors do not start again under each heading (${a.Atria.color} vs ${a.Mitral.color})`;
	if (a.Right.color === a.Atria.color) return "a deeper level kept the same color";
	if (!(a.Right.x > a.Atria.x)) return "normal mode: deeper items are not indented";
	// Symbols: no indent, a symbol with the level number, wider for deeper levels.
	await page.evaluate(() => window.smd.setLook({ indentMode: "symbols" }));
	const s = await page.evaluate(() => {
		const rows = [...document.querySelectorAll(".opc-smd-sheet .opc-smd-block.is-item")].map((el) => ({ x: el.offsetLeft, sym: el.querySelector(".opc-smd-symbol")?.textContent, w: el.querySelector(".opc-smd-symbol")?.getBoundingClientRect().width ?? 0 }));
		return rows;
	});
	if (new Set(s.map((r) => r.x)).size !== 1) return `symbols mode still indents: ${s.map((r) => r.x).join(",")}`;
	if (s[0].sym !== "1" || s[1].sym !== "2" || s[3].sym !== "4") return `symbol numbers: ${s.map((r) => r.sym).join(",")}`;
	if (!(s[3].w > s[1].w && s[1].w > s[0].w)) return `symbols do not grow with depth: ${s.map((r) => Math.round(r.w)).join(",")}`;
	// Past the edge: deep items go past the page; a tap on one brings the view there, a tap on a top item brings it back.
	await page.evaluate(() => window.smd.setLook({ indentMode: "off", offIndent: 8, offWidth: 90 }));
	const o = await page.evaluate(async () => {
		const pageW = window.smd.page().width;
		const idx = window.smd.blocks.findIndex((b) => b.body === "Deeper");
		const p = window.smd.flow.placed[idx];
		const el = document.querySelector(".opc-smd");
		const base = el.getBoundingClientRect();
		const tapBlock = async (i) => {
			const r = window.smd.blockRect(i);
			const x = Math.min(base.left + Math.max(r.x, 0) + 10, base.right - 5);
			const y = base.top + r.y + r.h / 2;
			const target = document.elementFromPoint(x, y);
			const fire = (type) => target.dispatchEvent(new PointerEvent(type, { pointerId: 40, pointerType: "touch", clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
			fire("pointerdown");
			fire("pointerup");
			await new Promise((res) => setTimeout(res, 400));
		};
		const x0 = window.smd.cam.x;
		await tapBlock(idx);
		const r = window.smd.blockRect(idx);
		const editing1 = !!document.querySelector(".opc-smd-editor");
		const x1 = window.smd.cam.x;
		await tapBlock(window.smd.blocks.findIndex((b) => b.body === "Atria"));
		return { past: p.x + p.w > pageW, x0, x1, x2: window.smd.cam.x, inSight: r.x >= 0 && r.x < base.width, editing1 };
	});
	if (!o.past) return "past-the-edge mode: the deep item stays inside the page";
	if (!(o.x1 > o.x0) || !o.inSight) return `a tap on the deep item did not bring the view there (${o.x0} -> ${o.x1})`;
	if (o.editing1) return "the tap that brings the view there also opened the editor";
	if (!(o.x2 < o.x1)) return `a tap on a top item did not bring the view back (${o.x1} -> ${o.x2})`;
	// One size for everything.
	const sz = await page.evaluate(() => {
		const h = () => document.querySelector(".opc-smd-sheet h1").getBoundingClientRect().height / window.smd.cam.z;
		const before = h();
		window.smd.setLook({ scale: 2 });
		return h() / before;
	});
	if (Math.abs(sz - 2) > 0.15) return `size x2 made headings ${sz.toFixed(2)} times bigger`;
}

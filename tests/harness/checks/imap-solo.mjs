export const id = "imap-solo";
export const bug = "Infinite mind map zoom: with the zoom button on, a pen or finger tap on a card shows only its branch (as if alone: the card becomes the start of the map; hide only: same directions as in the whole map); a pen tap beside the cards or the bar's Show the whole map button (not a finger tap beside) shows the whole map; a layout for the branch alone does not change the map";

const shown = (page) => page.evaluate(() => Object.fromEntries(window.imap.debugState().shown.map((s) => [s.id, s])));
const ids = (s) => Object.keys(s).sort().join(",");

export async function run(page, h) {
	await h.board([
		{ id: "A", text: "Heart", x: 0, y: 0, width: 160, height: 60 },
		{ id: "B", text: "Atria", x: 300, y: -100, width: 160, height: 60 },
		{ id: "C", text: "Ventricles", x: 300, y: 100, width: 160, height: 60 },
		{ id: "D", text: "Right", x: 600, y: -150, width: 160, height: 60 },
		{ id: "E", text: "Left", x: 600, y: -50, width: 160, height: 60 },
		{ id: "F", text: "Node", x: 900, y: -150, width: 160, height: 60 },
	]);
	await page.evaluate(() => {
		const e = (id, a, b) => ({ id, fromNode: a, toNode: b, fromSide: "right", toSide: "left" });
		window.canvasRef.importData({ nodes: [], edges: [e("e1", "A", "B"), e("e2", "A", "C"), e("e3", "B", "D"), e("e4", "B", "E"), e("e5", "D", "F")] });
		window.openMap({});
	});
	await h.wait(200);
	const all = await shown(page);
	if (ids(all) !== "A,B,C,D,E,F") return `the whole map shows ${ids(all)}`;
	const tap = (card, type = "pen") =>
		page.evaluate(
			async ({ card, type }) => {
				const el = window.imap.el;
				const box = el.getBoundingClientRect();
				const s = window.imap.debugState().shown.find((x) => x.id === card);
				const x = box.left + (s ? s.x + s.w / 2 : 5);
				const y = box.top + (s ? s.y + s.h / 2 : box.height - 5);
				const fire = (t) => el.dispatchEvent(new PointerEvent(t, { pointerId: 51, pointerType: type, clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, button: 0, buttons: t === "pointerup" ? 0 : 1 }));
				fire("pointerdown");
				fire("pointerup");
				await new Promise((r) => setTimeout(r, 200));
			},
			{ card, type },
		);
	// The bar's zoom button turns the tool on.
	await page.evaluate(() => [...document.querySelectorAll(".opc-imap-bar button")].find((b) => b.getAttribute("aria-label")?.startsWith("Zoom:")).click());
	if (!(await page.evaluate(() => window.imap.soloTool))) return "the zoom button did not turn the tool on";
	await tap("B");
	const z = await shown(page);
	if (ids(z) !== "B,D,E,F") return `zoom on B shows ${ids(z)}`;
	if (await page.evaluate(() => window.imap.solo !== "B")) return "the zoomed card is not B";
	// A finger tap zooms the same way (reported 17 Dec: with fingers the tool did nothing but fly to the card).
	await tap("D", "touch");
	if (ids(await shown(page)) !== "D,F") return `a finger tap on D with the zoom on shows ${ids(await shown(page))}`;
	if (await page.evaluate(() => window.imap.solo !== "D")) return "the finger tap did not zoom on D";
	// A finger tap beside the cards does nothing (17 Dec: leaving is the bar's button, not a tap beside).
	await tap(null, "touch");
	if (ids(await shown(page)) !== "D,F") return `a finger tap beside the cards left the zoom: ${ids(await shown(page))}`;
	// The bar's Show the whole map button: the whole map again.
	const wholeBtn = await page.$('.opc-imap-button[aria-label="Show the whole map"]');
	if (!wholeBtn) return "no Show the whole map button on the bar while zoomed";
	await wholeBtn.click();
	await h.wait(150);
	if (ids(await shown(page)) !== "A,B,C,D,E,F") return `Show the whole map shows ${ids(await shown(page))}`;
	await tap("B");
	if (ids(await shown(page)) !== "B,D,E,F") return "back to B did not work";
	// A layout for the branch alone (left), this time only: the map's own layout is unchanged.
	await page.evaluate(() => window.imap.setSoloShape("left"));
	await h.wait(700);
	const l = await shown(page);
	if (!l.D || !l.B) return `after the left layout the zoom shows ${ids(l)} ${JSON.stringify(await page.evaluate(() => ({ cam: window.imap.cam, solo: window.imap.solo, shape: window.imap.soloShape, items: [...window.imap.placed.keys()], st: window.imap.debugState().shown })))}`;
	if (!(l.D.x < l.B.x)) return `the branch's own layout (left) did not apply: B ${l.B.x}, D ${l.D.x}`;
	if (await page.evaluate(() => !!window.rootData?.imapShape || Object.values(Object.fromEntries(window.extra)).some((x) => x.mapKidsShape))) return "the layout for the branch alone was written into the map";
	// A tap beside the cards: the whole map again, the tool still on.
	await tap(null);
	const back = await shown(page);
	if (!back.D || !back.B) return `whole map after the tap beside shows ${ids(back)}`;
	if (ids(back) !== "A,B,C,D,E,F") return `after a tap beside the cards the map shows ${ids(back)}`;
	if (!(back.D.x > back.B.x)) return "the whole map kept the branch's layout of the zoom";
	if (!(await page.evaluate(() => window.imap.soloTool))) return "the tool turned off after the tap beside the cards";
	// As if alone, the map's rules start again from the card: with both sides, B's children go to both sides of it.
	await page.evaluate(() => {
		window.rootData.imapShape = "both";
		window.imap.refreshAll();
	});
	await tap("B");
	const both = await shown(page);
	if (!((both.D.x < both.B.x) !== (both.E.x < both.B.x))) return `as if alone with both sides, B's children are not on both sides: B ${both.B.x}, D ${both.D.x}, E ${both.E.x}`;
	await tap(null);
	const whole = await shown(page);
	if (!(whole.D.x > whole.B.x && whole.E.x > whole.B.x)) return "in the whole map B's children should stay on its outer side";
	await page.evaluate(() => {
		delete window.rootData.imapShape;
		window.imap.refreshAll();
	});
	await h.wait(150);
	// Hide only: the same directions as in the whole map.
	await page.evaluate(() => window.imap.host.updateSettings({ soloMode: "hide" }));
	await tap("B");
	const hd = await shown(page);
	if (ids(hd) !== "B,D,E,F") return `hide only: zoom on B shows ${ids(hd)}`;
	const dir = (s) => [Math.sign(Math.round(s.D.x - s.B.x)), Math.sign(Math.round(s.F.x - s.D.x))].join();
	if (dir(hd) !== dir(back)) return `hide only: the directions changed (${dir(back)} -> ${dir(hd)})`;
	// The card menu path (no pen): show only this branch / the whole map.
	await page.evaluate(() => window.imap.setSoloTool(false));
	await h.wait(150);
	if (ids(await shown(page)) !== "A,B,C,D,E,F") return "turning the tool off left the zoom on";
	// Branch sizes from the bar: the whole map at 50% each level.
	await page.evaluate(async () => {
		window.rootData = { ...(window.rootData ?? {}), imapRatio: 0.5 };
		window.imap.refreshAll();
		await new Promise((r) => setTimeout(r, 150));
	});
	const half = await shown(page);
	if (!(Math.abs(half.B.w / half.A.w - 0.5) < 0.02 && Math.abs(half.D.w / half.B.w - 0.5) < 0.02)) return `the map's branch size (50%) did not apply: A ${half.A.w}, B ${half.B.w}, D ${half.D.w}`;
	await page.evaluate(() => {
		delete window.rootData.imapRatio;
		window.imap.refreshAll();
	});
}

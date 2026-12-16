export const id = "schema-portal";
export const bug = "Schema mode (15 Dec 21:00, asked again 16 Dec): a card dropped on a card offered no portal (link sign on the sheet's edge, the card on a new page)";

export async function run(page, h) {
	await h.board([
		{ id: "A", text: "A", x: -200, y: -100, width: 120, height: 60 },
		{ id: "M", text: "M", x: 150, y: 150, width: 120, height: 60 },
	]);
	// One sheet, and a pages stub that records the new page (the real module needs a vault).
	await page.evaluate(() => {
		const sheet = { x: -450, y: -320, width: 900, height: 640 };
		const noop = () => {};
		window.paperHost.api = new Proxy({ sheets: () => [sheet], sheetsOf: () => [sheet] }, { get: (o, k) => (k in o ? o[k] : () => null) });
		window.pagesHost.api = new Proxy(
			{
				newLinkedPage(canvas, at, title) {
					const sign = window.addNode({ id: "SIGN", text: "", x: at.x - 14, y: at.y - 14, width: 28, height: 28 });
					const root = window.addNode({ id: "ROOT", text: "", x: 2000, y: 0, width: 28, height: 28 });
					window.rootData.pages = [{ id: "pg1", name: title, anchor: sign.id }];
					window.madePage = { at, title };
					return { page: "pg1", root };
				},
				pages: () => [],
				isLink: (c, id) => id === "SIGN" || id === "ROOT",
				show: noop,
			},
			{ get: (o, k) => (k in o ? o[k] : () => null) },
		);
		window.paper.boardChanged();
	});
	await h.button("Schema mode");
	await page.evaluate(() => window.paper.draw());
	await h.wait(150);
	await page.mouse.move(210 + 600, 180 + 400);
	await page.mouse.down();
	await page.mouse.move(-140 + 600, -70 + 400, { steps: 14 });
	await h.wait(120);
	const pill = await page.$('.opc-schema-zone[data-opt*="portal"]');
	if (!pill) {
		await page.mouse.up();
		const shown = await page.evaluate(() => [...document.querySelectorAll(".opc-schema-zone")].map((e) => e.getAttribute("aria-label")));
		return `no Portal indicator on the card: ${JSON.stringify(shown)}`;
	}
	const b = await pill.boundingBox();
	await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 5 });
	await h.wait(60);
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/portal.png` });
	await page.mouse.up();
	await h.wait(300);
	const res = await page.evaluate(() => ({
		made: window.madePage ?? null,
		mPage: window.extra.get("M")?.page ?? null,
		edges: [...window.canvasRef.edges.values()].map((e) => `${e.from.node?.id}->${e.to.node?.id}`),
	}));
	if (!res.made) return "no new page was made";
	// The link sits on the sheet's edge nearest to A (the top one), in line with A.
	if (Math.abs(res.made.at.y - -320) > 1 || Math.abs(res.made.at.x - -140) > 1) return `the link is not on the sheet's nearest edge: ${JSON.stringify(res.made.at)}`;
	if (res.mPage !== "pg1") return `M did not go to the new page: ${JSON.stringify(res)}`;
	if (!res.edges.includes("A->SIGN") || !res.edges.includes("ROOT->M")) return `connectors not through the link: ${JSON.stringify(res.edges)}`;
	return null;
}

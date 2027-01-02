import { Menu, Notice } from "obsidian";
import type { ModuleContext } from "../../core/module";
import type { CanvasLike } from "../../internals/types";
import { TextPromptModal } from "../../ui/text-prompt";
import { pagesHost } from "../pages/api";

/** A menu by `at` of a new page and the pages there are: the strokes (drawing id → stroke ids) go there, a link stays at `mid`. */
export function inkToPage(ctx: Pick<ModuleContext<never>, "t" | "app">, canvas: CanvasLike, selection: ReadonlyMap<string, ReadonlySet<string>>, mid: { x: number; y: number }, at: { x: number; y: number }, done: () => void): void {
	const pages = pagesHost.api;
	const t = ctx.t;
	if (!pages || canvas.readonly) return void new Notice(t("drawing.toPage.noPages"));
	const run = (target: string | { title: string }) => {
		const moved = pages.moveInk(canvas, selection, target, mid);
		done();
		if (moved) new Notice(t("drawing.toPage.done", { page: pages.title(canvas, moved.page) || t("drawing.toPage.main") }));
	};
	const menu = new Menu();
	menu.addItem((i) =>
		i
			.setTitle(t("drawing.toPage.new"))
			.setIcon("file-plus-2")
			.onClick(() => {
				const initial = t("drawing.toPage.default", { n: String(pages.pages(canvas).length + 1) });
				new TextPromptModal(ctx.app, t, { title: t("drawing.toPage.new"), value: initial }, (title) => run({ title })).open();
			}),
	);
	const here = pages.current(canvas);
	const list = [{ id: "" }, ...pages.pages(canvas)].filter((p) => p.id !== here);
	if (list.length) menu.addSeparator();
	for (const p of list) menu.addItem((i) => i.setTitle(pages.title(canvas, p.id) || t("drawing.toPage.main")).setIcon("file-output").onClick(() => run(p.id)));
	menu.showAtPosition(at);
}

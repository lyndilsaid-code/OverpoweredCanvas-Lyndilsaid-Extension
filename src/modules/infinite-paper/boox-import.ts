import { normalizePath, Notice, TFile, TFolder } from "obsidian";
import type { ModuleContext } from "../../core/module";
import type { CanvasLike } from "../../internals/types";
import { randomId } from "../shared";
import { infinitePaperHost } from "./api";
import { booxCanvas, readBooxNotes } from "./boox-note";

/** Shows the first page written on, as soon as the paper is there (a long note is a speck when all of it is in view). */
export function showFirstPage(canvas: () => CanvasLike | null, page: number): void {
	let tries = 0;
	const timer = window.setInterval(() => {
		const c = canvas();
		const paper = c && infinitePaperHost.paper?.(c);
		if (paper?.showSheet(page) || ++tries > 30) window.clearInterval(timer);
	}, 100);
}

async function take(ctx: ModuleContext<never>, folder: TFolder, name: string, data: ArrayBuffer): Promise<void> {
	const { app, t } = ctx;
	const wait = new Notice(t("infinitePaper.boox.reading"), 0);
	try {
		const notes = await readBooxNotes(new Uint8Array(data));
		let first: TFile | null = null;
		for (const note of notes) {
			const base = note.title.replace(/[\\/:*?"<>|#^[\]]/g, "-").trim() || "Note";
			let path = normalizePath(`${folder.path}/${base}.canvas`);
			for (let i = 2; app.vault.getAbstractFileByPath(path); i++) path = normalizePath(`${folder.path}/${base} ${i}.canvas`);
			const file = await app.vault.create(path, booxCanvas(note, randomId, (n) => t("infinitePaper.boox.page", { n: String(n) })));
			first ??= file;
		}
		const left = notes.reduce((sum, n) => sum + n.skipped, 0);
		if (left) new Notice(t("infinitePaper.boox.left", { n: String(left) }), 12000);
		if (!first) return;
		const made = first;
		await app.workspace.getLeaf("tab").openFile(made);
		showFirstPage(
			() => {
				const canvas = ctx.activeCanvas();
				return canvas?.view.file?.path === made.path ? canvas : null;
			},
			Math.max(0, notes[0]!.pages.findIndex((p) => p.strokes.length)),
		);
	} catch (e) {
		console.warn("[overpowered-canvas] boox note", e);
		new Notice(t("infinitePaper.boox.fail", { name }), 12000);
	} finally {
		wait.hide();
	}
}

/** Asks for a ".note" file of the device and makes a note of ours of it in `folder`. */
export function pickBooxNote(ctx: ModuleContext<never>, folder: TFolder): void {
	document.body.querySelectorAll(".opc-boox-file").forEach((el) => el.remove());
	// In the page, or a tablet's file picker never answers. No `accept`: tablets do not know the type and would grey it out.
	const input = document.body.createEl("input", { cls: "opc-boox-file", attr: { type: "file" } });
	let taken = false;
	const picked = () => {
		const file = input.files?.[0];
		if (taken || !file) return;
		taken = true;
		input.remove();
		void file.arrayBuffer().then((data) => take(ctx, folder, file.name, data));
	};
	input.addEventListener("change", picked);
	input.addEventListener("input", picked);
	input.click();
}

/** The command, and the entries in the menus of folders and of ".note" files of the vault. */
export function registerBooxImport(ctx: ModuleContext<never>): void {
	const { app, t } = ctx;
	const here = () => app.fileManager.getNewFileParent(app.workspace.getActiveFile()?.path ?? "");
	ctx.addCommand({ id: "boox-import", name: t("infinitePaper.boox.import"), icon: "notebook-pen", callback: () => pickBooxNote(ctx, here()) });
	ctx.registerEvent(
		app.workspace.on("file-menu", (menu, file) => {
			if (file instanceof TFolder) menu.addItem((i) => i.setTitle(t("infinitePaper.boox.import")).setIcon("notebook-pen").onClick(() => pickBooxNote(ctx, file)));
			else if (file instanceof TFile && file.extension === "note") menu.addItem((i) => i.setTitle(t("infinitePaper.boox.open")).setIcon("notebook-pen").onClick(() => void app.vault.readBinary(file).then((data) => take(ctx, file.parent ?? here(), file.name, data))));
		}),
	);
	ctx.register(() => document.body.querySelectorAll(".opc-boox-file").forEach((el) => el.remove()));
}

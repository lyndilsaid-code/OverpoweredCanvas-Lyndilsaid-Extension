/**
 * Tutorials for the features of the Lyndilsaid Extension. They are listed apart from the original
 * Overpowered Canvas tutorials (their own section in the list and in the settings, their own
 * command), so new features are easy to find and to test.
 */
import { backupsHost } from "../modules/backups/api";
import { drawerHost } from "../modules/note-blocks/api";
import { infiniteMapHost } from "../modules/infinite-map/api";
import { infinitePaperHost } from "../modules/infinite-paper/api";
import { pagesHost } from "../modules/pages/api";
import { HEADING_PRESETS } from "../modules/heading-styles/logic";
import { namedGroupsHost } from "../modules/presentation/named-groups";
import { card, edge, findNode } from "./board";
import { columns, columnsDown, ensureToc, toc, tocCell, tocDragTo, tocEl, tocEnter, tocStored } from "./catalog";
import type { TutorialDefinition, TutorialRuntime } from "./types";
import type { Translate } from "../i18n";
import { inkWordsHost } from "../modules/ink-words/api";
import { SCHEMA_KEY, type OpcNode } from "../data/schema";

/** The practice canvas's path (its backups are deleted when the tutorial ends). */
const boardPath = (rt: TutorialRuntime) => rt.canvas.view.file?.path ?? "";

/** The text of the practice card when the "change something" step started. */
let textAtStart: string | undefined;

const backups: TutorialDefinition = {
	id: "backups",
	icon: "archive",
	title: "tut.backups.title",
	summary: "tut.backups.summary",
	modules: ["backups"],
	board: (t) => ({
		nodes: [card("bk-card", t("tut.backups.board.card"), 0, 0, 320, 100, { color: "5" }), card("bk-hint", t("tut.backups.board.hint"), 0, 160, 320, 120)],
		edges: [],
	}),
	steps: [
		{
			title: "tut.backups.s1.title",
			body: "tut.backups.s1.body",
			enter: (rt) => {
				const path = boardPath(rt);
				rt.onEnd(() => void backupsHost.api?.forget(path));
			},
		},
		{
			title: "tut.backups.s2.title",
			body: "tut.backups.s2.body",
			task: "tut.backups.s2.task",
			touch: "tut.backups.s2.touch",
			check: (rt) => rt.seen("backup-created", (path) => path === boardPath(rt)),
			demo: (rt) => void rt.command("backups:backup-file"),
		},
		{
			title: "tut.backups.s3.title",
			body: "tut.backups.s3.body",
			task: "tut.backups.s3.task",
			touch: "tut.backups.s3.touch",
			focus: ["bk-card"],
			enter: (rt) => {
				textAtStart = findNode(rt.now(), "bk-card")?.text;
			},
			check: (rt) => findNode(rt.now(), "bk-card")?.text !== textAtStart,
			demo: (rt) => {
				const node = rt.node("bk-card");
				if (node) rt.change(() => node.setData({ ...node.getData(), text: "?" }));
			},
		},
		{
			title: "tut.backups.s4.title",
			body: "tut.backups.s4.body",
			task: "tut.backups.s4.task",
			touch: "tut.backups.s4.touch",
			check: (rt) => rt.seen("backup-restored", (path) => path === boardPath(rt)),
			// Opens the list of copies; picking one and pressing Restore is left to the user.
			demo: (rt) => void rt.command("backups:restore-file"),
		},
		{ title: "tut.backups.s5.title", body: "tut.backups.s5.body" },
	],
};

/** The box (a canvas group) naming the group in the grid of Cells, if it has one. */
const nameBoxOf = (rt: TutorialRuntime) => {
	const id = /"card":"([^"]+)"/.exec(tocStored(rt, "t-cells"))?.[1];
	const node = id ? findNode(rt.now(), id) : undefined;
	return node?.type === "group" ? node : undefined;
};

/** The id of a text card whose text is `text`. */
const cardWithText = (rt: TutorialRuntime, text: string) => (text ? (rt.now().nodes ?? []).find((n) => n.type === "text" && (n.text ?? "").trim() === text)?.id : undefined);

/** The name taken out as a card in the "take it out" step. */
let takenOut = "";

/** A finger tapping `el` (held for `hold` ms: a long press). */
async function tocTap(rt: TutorialRuntime, el: HTMLElement, hold = 60): Promise<void> {
	const r = el.getBoundingClientRect();
	const x = r.left + Math.min(r.width / 2, 20);
	const y = r.top + r.height / 2;
	const fire = (type: string) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 12, pointerType: "touch", isPrimary: true, clientX: x, clientY: y, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
	fire("pointerdown");
	await rt.wait(hold);
	fire("pointerup");
	await rt.wait(500);
}

/** The grid of Cells, open. */
async function cellsGrid(rt: TutorialRuntime): Promise<void> {
	await ensureToc(rt);
	if (!tocCell(rt, "t-nuc")) await tocEnter(rt, "t-cells");
}

const namedGroups: TutorialDefinition = {
	id: "named-groups",
	icon: "heading",
	title: "tut.named.title",
	summary: "tut.named.summary",
	modules: ["presentation", "named-groups"],
	restoreSettings: [
		{ module: "presentation", key: "tocMode" },
		{ module: "presentation", key: "tocPerRow" },
		{ module: "presentation", key: "tocActualSize" },
	],
	board: (t) => ({
		nodes: [
			card("t-root", t("tut.toc.board.root"), 0, 300, 220, 70, { color: "6" }),
			card("t-cells", t("tut.toc.board.cells"), 340, 60, 200, 60, { color: "1" }),
			card("t-gen", t("tut.toc.board.genetics"), 340, 300, 200, 60, { color: "3" }),
			card("t-nuc", t("tut.toc.board.nucleus"), 660, -100, 200, 60),
			card("t-mem", t("tut.toc.board.membrane"), 660, 0, 200, 60),
			card("t-mit", t("tut.toc.board.mito"), 660, 100, 200, 60),
			card("t-rib", t("tut.toc.board.ribosomes"), 660, 200, 200, 60),
		],
		edges: [
			edge("t-e1", "t-root", "right", "t-cells", "left"),
			edge("t-e2", "t-root", "right", "t-gen", "left"),
			edge("t-e5", "t-cells", "right", "t-nuc", "left"),
			edge("t-e6", "t-cells", "right", "t-mem", "left"),
			edge("t-e7", "t-cells", "right", "t-mit", "left"),
			edge("t-e8", "t-cells", "right", "t-rib", "left"),
		],
	}),
	steps: [
		{
			title: "tut.named.open.title",
			body: "tut.named.open.body",
			task: "tut.named.open.task",
			touch: "tut.named.open.touch",
			enter: (rt) => {
				rt.setSetting("presentation", "tocMode", "free");
				rt.setSetting("presentation", "tocPerRow", 3);
				rt.setSetting("presentation", "tocActualSize", false);
				rt.select(["t-root"]);
				const path = boardPath(rt);
				rt.onEnd(() => void backupsHost.api?.forget(path));
			},
			check: (rt) => !!tocCell(rt, "t-nuc"),
			demo: (rt) => cellsGrid(rt),
		},
		{
			title: "tut.named.group.title",
			body: "tut.named.group.body",
			task: "tut.named.group.task",
			touch: "tut.named.group.touch",
			enter: (rt) => void cellsGrid(rt),
			check: (rt) => /"dir"/.test(tocStored(rt, "t-cells")),
			demo: async (rt) => {
				await cellsGrid(rt);
				const mem = tocCell(rt, "t-mem");
				const nuc = tocCell(rt, "t-nuc")?.getBoundingClientRect();
				if (mem && nuc) await tocDragTo(rt, mem, nuc.left + nuc.width / 2, nuc.top + nuc.height / 2);
			},
		},
		{
			title: "tut.named.name.title",
			body: "tut.named.name.body",
			task: "tut.named.name.task",
			touch: "tut.named.name.touch",
			target: (rt) => tocEl(rt)?.querySelector<HTMLElement>(".opc-toc-name-icon") ?? null,
			enter: (rt) => void cellsGrid(rt),
			check: (rt) => !!nameBoxOf(rt),
			demo: async (rt) => {
				await cellsGrid(rt);
				const icon = tocEl(rt)?.querySelector<HTMLElement>(".opc-toc-name-icon");
				if (icon) await tocTap(rt, icon);
				else rt.command("named-groups:convert");
			},
		},
		{
			title: "tut.named.write.title",
			body: "tut.named.write.body",
			task: "tut.named.write.task",
			touch: "tut.named.write.touch",
			target: (rt) => tocEl(rt)?.querySelector<HTMLElement>(".opc-toc-name") ?? null,
			check: (rt) => {
				const label = nameBoxOf(rt)?.label;
				return !!label && label.trim() !== namedGroupsHost.defaultName().trim();
			},
			demo: (rt) => {
				const box = nameBoxOf(rt);
				const node = box ? rt.node(box.id) : undefined;
				if (node) rt.change(() => node.setData({ ...node.getData(), label: rt.t("tut.named.board.name") }));
			},
		},
		{
			title: "tut.named.out.title",
			body: "tut.named.out.body",
			task: "tut.named.out.task",
			touch: "tut.named.out.touch",
			target: (rt) => tocEl(rt)?.querySelector<HTMLElement>(".opc-toc-name") ?? null,
			enter: (rt) => {
				takenOut = nameBoxOf(rt)?.label?.trim() ?? "";
				void cellsGrid(rt);
			},
			check: (rt) => !!takenOut && nameBoxOf(rt)?.label?.trim() === namedGroupsHost.defaultName().trim() && !!cardWithText(rt, takenOut),
			demo: async (rt) => {
				await cellsGrid(rt);
				const name = tocEl(rt)?.querySelector<HTMLElement>(".opc-toc-name");
				if (name) await tocTap(rt, name, 800);
			},
		},
		{
			title: "tut.named.back.title",
			body: "tut.named.back.body",
			task: "tut.named.back.task",
			touch: "tut.named.back.touch",
			target: (rt) => {
				const id = cardWithText(rt, takenOut);
				return id ? tocCell(rt, id) : null;
			},
			enter: (rt) => void cellsGrid(rt),
			check: (rt) => !!takenOut && nameBoxOf(rt)?.label?.trim() === takenOut && !cardWithText(rt, takenOut),
			demo: async (rt) => {
				await cellsGrid(rt);
				const id = cardWithText(rt, takenOut);
				const cell = id ? tocCell(rt, id) : null;
				const name = tocEl(rt)?.querySelector<HTMLElement>(".opc-toc-name")?.getBoundingClientRect();
				if (cell && name) await tocDragTo(rt, cell, name.left + Math.min(20, name.width / 2), name.top + name.height / 2);
			},
		},
		{
			title: "tut.named.level.title",
			body: "tut.named.level.body",
			task: "tut.named.level.task",
			touch: "tut.named.level.touch",
			// On the board the name is a group holding Nucleus and Membrane.
			check: (rt) => {
				const box = nameBoxOf(rt);
				const nuc = findNode(rt.now(), "t-nuc");
				return !!box && !!nuc && !tocEl(rt) && nuc.x >= box.x && nuc.y >= box.y && nuc.x + nuc.width <= box.x + box.width && nuc.y + nuc.height <= box.y + box.height;
			},
			demo: (rt) => {
				if (tocEl(rt)) rt.command("presentation:toc");
			},
		},
		{ title: "tut.named.style.title", body: "tut.named.style.body" },
		{ title: "tut.named.tools.title", body: "tut.named.tools.body" },
		{ title: "tut.named.end.title", body: "tut.named.end.body" },
	],
};

/** The card added under the root in the "new cards" tutorial, if any. */
const newChild = (rt: TutorialRuntime) => {
	const data = rt.now();
	const ids = new Set((data.edges ?? []).filter((e) => e.fromNode === "nc-root").map((e) => e.toNode));
	return (data.nodes ?? []).find((n) => ids.has(n.id) && n.id !== "nc-a" && n.id !== "nc-b");
};

const newCards: TutorialDefinition = {
	id: "new-cards",
	icon: "git-branch-plus",
	title: "tut.newcards.title",
	summary: "tut.newcards.summary",
	modules: ["mindmap", "auto-resize", "auto-layout", "better-defaults"],
	restoreSettings: ["newColor", "newBackground", "newBorder", "newBorderWidth", "newBorderColor", "newFontSize", "newFont", "newFontFamily", "newWeight", "newAlign"].map((key) => ({ module: "better-defaults", key })),
	board: (t) => ({
		nodes: [
			card("nc-root", t("tut.newcards.board.root"), 0, 100, 240, 80, { color: "1", [SCHEMA_KEY]: { fontSize: 22 } }),
			card("nc-a", t("tut.newcards.board.a"), 360, 0, 200, 60),
			card("nc-b", t("tut.newcards.board.b"), 360, 200, 200, 60),
		],
		edges: [edge("nc-e1", "nc-root", "right", "nc-a", "left"), edge("nc-e2", "nc-root", "right", "nc-b", "left")],
		root: { mapLayouts: { "nc-root": "right" } },
	}),
	steps: [
		{ title: "tut.newcards.s1.title", body: "tut.newcards.s1.body" },
		{
			title: "tut.newcards.s2.title",
			body: "tut.newcards.s2.body",
			task: "tut.newcards.s2.task",
			touch: "tut.newcards.s2.touch",
			focus: ["nc-root"],
			check: (rt) => newChild(rt)?.color === "1",
			demo: (rt) => {
				rt.select(["nc-root"]);
				rt.command("mindmap:add-child");
			},
		},
		{
			title: "tut.newcards.s3.title",
			body: "tut.newcards.s3.body",
			task: "tut.newcards.s3.task",
			touch: "tut.newcards.s3.touch",
			check: (rt) => (newChild(rt)?.text ?? "").trim().length >= 60,
			demo: (rt) => {
				const id = newChild(rt)?.id;
				const node = id ? rt.node(id) : undefined;
				if (node) rt.change(() => node.setData({ ...node.getData(), text: rt.t("tut.newcards.board.long") }));
			},
		},
		{
			title: "tut.newcards.s4.title",
			body: "tut.newcards.s4.body",
			task: "tut.newcards.s4.task",
			touch: "tut.newcards.s4.touch",
			enter: (rt) => rt.select(["nc-a"]),
			check: (rt) => rt.selected().length === 1 && rt.selected()[0] === "nc-root",
			demo: (rt) => rt.select(["nc-root"]),
		},
		{
			title: "tut.newcards.s5.title",
			body: "tut.newcards.s5.body",
			task: "tut.newcards.s5.task",
			touch: "tut.newcards.s5.touch",
			check: (rt) => !!rt.extra("nc-a").autoFit && !!rt.extra("nc-b").autoFit,
			demo: (rt) => {
				rt.select([]);
				rt.command("auto-resize:fit-cards-soft");
			},
		},
		{
			title: "tut.newcards.s6.title",
			body: "tut.newcards.s6.body",
			task: "tut.newcards.s6.task",
			touch: "tut.newcards.s6.touch",
			focus: ["nc-root"],
			check: (rt) => rt.setting("better-defaults", "newColor") === "1",
			demo: (rt) => {
				rt.select(["nc-root"]);
				rt.command("better-defaults:use-look-for-new-cards");
			},
		},
		{ title: "tut.newcards.end.title", body: "tut.newcards.end.body" },
	],
};

/** The look of the separators of the practice canvas (bars and arrows of the grid). */
const separators = (rt: TutorialRuntime) => Object.values((rt.now()[SCHEMA_KEY] as { tocSeparators?: Record<string, { arrow?: boolean }> } | undefined)?.tocSeparators ?? {});
/** Children of Cells on the practice canvas. */
const cellsKids = (rt: TutorialRuntime) => {
	const data = rt.now();
	const ids = new Set((data.edges ?? []).filter((e) => e.fromNode === "t-cells").map((e) => e.toNode));
	return (data.nodes ?? []).filter((n) => ids.has(n.id));
};
/** Presses a button of the grid's bottom bar. */
const tocButton = (rt: TutorialRuntime, cls: string) => tocEl(rt)?.querySelector<HTMLElement>(`.opc-toc-controls .opc-toc-${cls}`)?.click();

const gridTools: TutorialDefinition = {
	id: "grid-tools",
	icon: "lasso",
	title: "tut.gridtools.title",
	summary: "tut.gridtools.summary",
	modules: ["presentation"],
	restoreSettings: [
		{ module: "presentation", key: "tocMode" },
		{ module: "presentation", key: "tocPerRow" },
		{ module: "presentation", key: "tocActualSize" },
	],
	board: namedGroups.board,
	steps: [
		{
			title: "tut.gridtools.open.title",
			body: "tut.gridtools.open.body",
			task: "tut.gridtools.open.task",
			touch: "tut.gridtools.open.touch",
			enter: (rt) => {
				rt.setSetting("presentation", "tocMode", "free");
				rt.setSetting("presentation", "tocPerRow", 3);
				rt.setSetting("presentation", "tocActualSize", false);
				rt.select(["t-root"]);
			},
			check: (rt) => !!tocCell(rt, "t-nuc"),
			demo: (rt) => cellsGrid(rt),
		},
		{
			title: "tut.gridtools.add.title",
			body: "tut.gridtools.add.body",
			task: "tut.gridtools.add.task",
			touch: "tut.gridtools.add.touch",
			enter: (rt) => void cellsGrid(rt),
			check: (rt) => cellsKids(rt).some((n) => !["t-nuc", "t-mem", "t-mit", "t-rib"].includes(n.id) && (n.text ?? "").trim().length > 0),
			demo: async (rt) => {
				await cellsGrid(rt);
				tocButton(rt, "add");
				const input = tocEl(rt)?.querySelector<HTMLTextAreaElement>("textarea.opc-columns-editor");
				if (!input) return;
				input.value = rt.t("tut.toc.board.ribosomes").replace(/\S+/, "Golgi");
				input.blur();
			},
		},
		{
			title: "tut.gridtools.bar.title",
			body: "tut.gridtools.bar.body",
			task: "tut.gridtools.bar.task",
			touch: "tut.gridtools.bar.touch",
			enter: (rt) => void cellsGrid(rt),
			check: (rt) => separators(rt).some((s) => !s.arrow),
			demo: async (rt) => {
				await cellsGrid(rt);
				tocButton(rt, "bar");
			},
		},
		{
			title: "tut.gridtools.arrow.title",
			body: "tut.gridtools.arrow.body",
			task: "tut.gridtools.arrow.task",
			touch: "tut.gridtools.arrow.touch",
			enter: (rt) => void cellsGrid(rt),
			check: (rt) => separators(rt).some((s) => !!s.arrow),
			demo: async (rt) => {
				await cellsGrid(rt);
				tocButton(rt, "arrow");
			},
		},
		{
			title: "tut.gridtools.lasso.title",
			body: "tut.gridtools.lasso.body",
			task: "tut.gridtools.lasso.task",
			touch: "tut.gridtools.lasso.touch",
			enter: (rt) => void cellsGrid(rt),
			check: (rt) => !!findNode(rt.now(), "t-nuc")?.color && !!findNode(rt.now(), "t-mem")?.color,
			demo: async (rt) => {
				await cellsGrid(rt);
				if (!tocEl(rt)?.hasClass("is-selecting")) tocButton(rt, "select");
				// What the menu's Background → Red does.
				rt.change(() => {
					for (const id of ["t-nuc", "t-mem"]) rt.node(id)?.setColor("1");
				});
			},
		},
		{ title: "tut.gridtools.size.title", body: "tut.gridtools.size.body" },
		{ title: "tut.gridtools.frames.title", body: "tut.gridtools.frames.body" },
		{ title: "tut.gridtools.end.title", body: "tut.gridtools.end.body" },
	],
};

const drawer: TutorialDefinition = {
	id: "drawer",
	icon: "archive",
	title: "tut.drawer.title",
	summary: "tut.drawer.summary",
	modules: ["drawer", "note-blocks"],
	board: (t) => ({ nodes: [card("dr-root", t("tut.drawer.board.root"), 0, 0, 260, 80, { color: "5" })], edges: [] }),
	steps: [
		{ title: "tut.drawer.s1.title", body: "tut.drawer.s1.body" },
		{
			title: "tut.drawer.open.title",
			body: "tut.drawer.open.body",
			task: "tut.drawer.open.task",
			touch: "tut.drawer.open.touch",
			check: () => drawerHost.isOpen(),
			demo: (rt) => void rt.command("drawer:toggle"),
		},
		{ title: "tut.drawer.dock.title", body: "tut.drawer.dock.body", touch: "tut.drawer.dock.touch" },
		{ title: "tut.drawer.fill.title", body: "tut.drawer.fill.body" },
		{ title: "tut.drawer.pdf.title", body: "tut.drawer.pdf.body" },
		{
			title: "tut.drawer.drag.title",
			body: "tut.drawer.drag.body",
			task: "tut.drawer.drag.task",
			touch: "tut.drawer.drag.touch",
			check: (rt) => rt.seen("note-block-dropped") || (rt.now().nodes ?? []).length > (rt.before.nodes ?? []).length,
			demo: (rt) => {
				// What a drop from the drawer onto the empty board does.
				rt.change(() => {
					rt.canvas.createTextNode({ pos: { x: 0, y: 160 }, size: { width: 300, height: 80 }, text: rt.t("tut.drawer.board.quote"), save: false, focus: false });
				});
			},
		},
		{
			title: "tut.drawer.views.title",
			body: "tut.drawer.views.body",
			task: "tut.drawer.views.task",
			touch: "tut.drawer.views.touch",
			check: (rt) => rt.seen("view-blocks-dropped"),
			// Opens the grid of the board; dragging an entry into it is left to the user.
			demo: (rt) => void rt.command("presentation:toc"),
		},
		{ title: "tut.drawer.end.title", body: "tut.drawer.end.body" },
	],
};

const reader: TutorialDefinition = {
	id: "reader",
	icon: "book-open",
	title: "tut.reader.title",
	summary: "tut.reader.summary",
	modules: ["reader", "drawer", "note-blocks"],
	board: (t) => ({ nodes: [card("rd-root", t("tut.reader.board.root"), 0, 0, 260, 80, { color: "4" })], edges: [] }),
	steps: [
		{ title: "tut.reader.s1.title", body: "tut.reader.s1.body" },
		{
			title: "tut.reader.library.title",
			body: "tut.reader.library.body",
			task: "tut.reader.library.task",
			touch: "tut.reader.library.touch",
			check: (rt) => rt.app.workspace.getLeavesOfType("opc-library").length > 0,
			demo: (rt) => void rt.command("reader:library"),
		},
		{ title: "tut.reader.open.title", body: "tut.reader.open.body" },
		{ title: "tut.reader.mark.title", body: "tut.reader.mark.body", touch: "tut.reader.mark.touch" },
		{ title: "tut.reader.highlighter.title", body: "tut.reader.highlighter.body", touch: "tut.reader.highlighter.touch" },
		{ title: "tut.reader.arrows.title", body: "tut.reader.arrows.body", touch: "tut.reader.arrows.touch" },
		{ title: "tut.reader.box.title", body: "tut.reader.box.body", touch: "tut.reader.box.touch" },
		{ title: "tut.reader.window.title", body: "tut.reader.window.body", touch: "tut.reader.window.touch" },
		{ title: "tut.reader.windowBooks.title", body: "tut.reader.windowBooks.body", touch: "tut.reader.windowBooks.touch" },
		{ title: "tut.reader.windowOutside.title", body: "tut.reader.windowOutside.body", touch: "tut.reader.windowOutside.touch" },
		{ title: "tut.reader.windowViews.title", body: "tut.reader.windowViews.body", touch: "tut.reader.windowViews.touch" },
		{ title: "tut.reader.windowFolders.title", body: "tut.reader.windowFolders.body", touch: "tut.reader.windowFolders.touch" },
		{ title: "tut.reader.linkArrows.title", body: "tut.reader.linkArrows.body", touch: "tut.reader.linkArrows.touch" },
		{ title: "tut.reader.cardCarry.title", body: "tut.reader.cardCarry.body", touch: "tut.reader.cardCarry.touch" },
		{ title: "tut.reader.flow.title", body: "tut.reader.flow.body", touch: "tut.reader.flow.touch" },
		{ title: "tut.reader.note.title", body: "tut.reader.note.body", touch: "tut.reader.note.touch" },
		{ title: "tut.reader.ocr.title", body: "tut.reader.ocr.body", touch: "tut.reader.ocr.touch" },
		{ title: "tut.reader.study.title", body: "tut.reader.study.body", touch: "tut.reader.study.touch" },
		{ title: "tut.reader.studyEdit.title", body: "tut.reader.studyEdit.body", touch: "tut.reader.studyEdit.touch" },
		{ title: "tut.reader.full.title", body: "tut.reader.full.body", touch: "tut.reader.full.touch" },
		{ title: "tut.reader.drag.title", body: "tut.reader.drag.body", touch: "tut.reader.drag.touch" },
		{ title: "tut.reader.back.title", body: "tut.reader.back.body" },
		{ title: "tut.reader.epub.title", body: "tut.reader.epub.body" },
		{ title: "tut.reader.end.title", body: "tut.reader.end.body" },
	],
};

const homeOpen = (rt: TutorialRuntime, page?: "start" | "notes") =>
	rt.app.workspace.getLeavesOfType("opc-home").some((l) => !page || (l.view.getState() as { page?: string }).page === page);

const headingStyles: TutorialDefinition = {
	id: "heading-styles",
	icon: "heading",
	title: "tut.headings.title",
	summary: "tut.headings.summary",
	modules: ["heading-styles"],
	restoreSettings: [{ module: "heading-styles", key: "levels" }],
	board: (t) => ({ nodes: [card("hs-card", t("tut.headings.board.card"), 0, 0, 320, 220)], edges: [] }),
	steps: [
		{ title: "tut.headings.s1.title", body: "tut.headings.s1.body" },
		{
			title: "tut.headings.preset.title",
			body: "tut.headings.preset.body",
			task: "tut.headings.preset.task",
			touch: "tut.headings.preset.touch",
			check: (rt) => !!(rt.setting("heading-styles", "levels") as Record<string, { color?: string }> | undefined)?.["1"]?.color,
			demo: (rt) => rt.setSetting("heading-styles", "levels", HEADING_PRESETS.rainbow),
		},
		{ title: "tut.headings.deep.title", body: "tut.headings.deep.body" },
	],
};

/** The practice note of the enhanced Markdown tutorial. */
const smdNote = (t: Translate) => `${t("tut.smd.note.name")}.md`;

const superMarkdown: TutorialDefinition = {
	id: "super-markdown",
	icon: "notebook-pen",
	title: "tut.smd.title",
	summary: "tut.smd.summary",
	modules: ["super-markdown"],
	restoreSettings: [{ module: "super-markdown", key: "tool" }],
	files: (t) => [{ path: smdNote(t), content: t("tut.smd.note.body") }],
	board: (t) => ({ nodes: [card("smd-card", t("tut.smd.board.card"), 0, 0, 380, 160, { color: "5" })], edges: [] }),
	steps: [
		{ title: "tut.smd.s1.title", body: "tut.smd.s1.body" },
		{
			title: "tut.smd.open.title",
			body: "tut.smd.open.body",
			task: "tut.smd.open.task",
			touch: "tut.smd.open.touch",
			check: (rt) => rt.viewOpen("opc-super-md"),
			demo: (rt) => void rt.app.workspace.getLeaf("split").setViewState({ type: "opc-super-md", state: { file: `${rt.folder}/${smdNote(rt.t)}` }, active: true }),
		},
		{ title: "tut.smd.zoom.title", body: "tut.smd.zoom.body", touch: "tut.smd.zoom.touch" },
		{ title: "tut.smd.edit.title", body: "tut.smd.edit.body", touch: "tut.smd.edit.touch" },
		{ title: "tut.smd.write.title", body: "tut.smd.write.body", touch: "tut.smd.write.touch" },
		{ title: "tut.smd.lines.title", body: "tut.smd.lines.body", touch: "tut.smd.lines.touch" },
		{ title: "tut.smd.convert.title", body: "tut.smd.convert.body", touch: "tut.smd.convert.touch" },
		{ title: "tut.smd.para.title", body: "tut.smd.para.body", touch: "tut.smd.para.touch" },
		{ title: "tut.smd.zgrid.title", body: "tut.smd.zgrid.body", touch: "tut.smd.zgrid.touch" },
		{ title: "tut.smd.itable.title", body: "tut.smd.itable.body", touch: "tut.smd.itable.touch" },
		{ title: "tut.smd.links.title", body: "tut.smd.links.body", touch: "tut.smd.links.touch" },
		{ title: "tut.smd.marks.title", body: "tut.smd.marks.body", touch: "tut.smd.marks.touch" },
		{ title: "tut.smd.showas.title", body: "tut.smd.showas.body", touch: "tut.smd.showas.touch" },
		{ title: "tut.smd.pen.title", body: "tut.smd.pen.body", touch: "tut.smd.pen.touch" },
		{ title: "tut.smd.levels.title", body: "tut.smd.levels.body", touch: "tut.smd.levels.touch" },
		{ title: "tut.smd.focus.title", body: "tut.smd.focus.body", touch: "tut.smd.focus.touch" },
		{ title: "tut.smd.notes.title", body: "tut.smd.notes.body", touch: "tut.smd.notes.touch" },
		{ title: "tut.smd.looks.title", body: "tut.smd.looks.body", touch: "tut.smd.looks.touch" },
		{ title: "tut.smd.pages.title", body: "tut.smd.pages.body", touch: "tut.smd.pages.touch" },
		{ title: "tut.smd.width.title", body: "tut.smd.width.body", touch: "tut.smd.width.touch" },
		{ title: "tut.smd.breaks.title", body: "tut.smd.breaks.body", touch: "tut.smd.breaks.touch" },
		{ title: "tut.smd.back.title", body: "tut.smd.back.body" },
	],
};

const home: TutorialDefinition = {
	id: "home",
	icon: "home",
	title: "tut.home.title",
	summary: "tut.home.summary",
	modules: ["home"],
	board: (t) => ({ nodes: [card("hm-root", t("tut.home.board.root"), 0, 0, 260, 80, { color: "5" })], edges: [] }),
	steps: [
		{ title: "tut.home.s1.title", body: "tut.home.s1.body" },
		{
			title: "tut.home.open.title",
			body: "tut.home.open.body",
			task: "tut.home.open.task",
			touch: "tut.home.open.touch",
			check: (rt) => homeOpen(rt),
			demo: (rt) => void rt.command("home:open"),
		},
		{
			title: "tut.home.notes.title",
			body: "tut.home.notes.body",
			task: "tut.home.notes.task",
			touch: "tut.home.notes.touch",
			check: (rt) => homeOpen(rt, "notes"),
			demo: (rt) => void rt.command("home:notes"),
		},
		{ title: "tut.home.quick.title", body: "tut.home.quick.body" },
		{ title: "tut.home.presets.title", body: "tut.home.presets.body", touch: "tut.home.presets.touch" },
		{ title: "tut.home.types.title", body: "tut.home.types.body" },
		{ title: "tut.home.new.title", body: "tut.home.new.body" },
		{ title: "tut.home.menu.title", body: "tut.home.menu.body", touch: "tut.home.menu.touch" },
		{ title: "tut.home.select.title", body: "tut.home.select.body", touch: "tut.home.select.touch" },
		{ title: "tut.home.size.title", body: "tut.home.size.body" },
		{ title: "tut.home.end.title", body: "tut.home.end.body" },
	],
};

/** The infinite map open on the practice canvas, if any. */
const imap = (rt: TutorialRuntime) => infiniteMapHost.map?.(rt.canvas) ?? null;

const imapButton = (rt: TutorialRuntime, sel: string) => imap(rt)?.el.querySelector<HTMLElement>(sel) ?? null;

const infiniteMap: TutorialDefinition = {
	id: "infinite-map",
	icon: "infinity",
	title: "tut.imap.title",
	summary: "tut.imap.summary",
	modules: ["infinite-map", "presentation"],
	restoreSettings: [{ module: "infinite-map", key: "look" }, { module: "infinite-map", key: "walk" }],
	board: (t) => ({
		nodes: [
			card("im-root", t("tut.imap.board.root"), 0, 120, 260, 90, { color: "5" }),
			card("im-a", t("tut.imap.board.a"), 380, 0, 220, 70),
			card("im-b", t("tut.imap.board.b"), 380, 240, 220, 70),
			card("im-b1", t("tut.imap.board.b1"), 700, 240, 220, 70, { [SCHEMA_KEY]: { mapScale: 0.25 } }),
			card("im-b2", t("tut.imap.board.b2"), 1000, 240, 220, 70, { [SCHEMA_KEY]: { mapScale: 0.25 } }),
			card("im-b3", t("tut.imap.board.b3"), 1300, 240, 220, 70, { [SCHEMA_KEY]: { mapScale: 0.25 } }),
		],
		edges: [
			edge("im-e1", "im-root", "right", "im-a", "left"),
			edge("im-e2", "im-root", "right", "im-b", "left"),
			edge("im-e3", "im-b", "right", "im-b1", "left"),
			edge("im-e4", "im-b1", "right", "im-b2", "left"),
			edge("im-e5", "im-b2", "right", "im-b3", "left"),
		],
	}),
	steps: [
		{ title: "tut.imap.s1.title", body: "tut.imap.s1.body" },
		{
			title: "tut.imap.open.title",
			body: "tut.imap.open.body",
			task: "tut.imap.open.task",
			touch: "tut.imap.open.touch",
			check: (rt) => !!imap(rt),
			demo: (rt) => void rt.command("infinite-map:toggle"),
		},
		{
			title: "tut.imap.deep.title",
			body: "tut.imap.deep.body",
			task: "tut.imap.deep.task",
			touch: "tut.imap.deep.touch",
			check: (rt) => (imap(rt)?.debugState().shown.find((s) => s.id === "im-b3")?.k ?? 0) >= 0.5,
			demo: (rt) => imap(rt)?.flyTo("im-b3"),
		},
		{
			title: "tut.imap.size.title",
			body: "tut.imap.size.body",
			task: "tut.imap.size.task",
			touch: "tut.imap.size.touch",
			check: (rt) => Math.abs((rt.extra("im-a").mapScale ?? 1) - 0.5) < 0.01,
			demo: (rt) => imap(rt)?.setScale(["im-a"], 0.5),
		},
		{
			title: "tut.imap.move.title",
			body: "tut.imap.move.body",
			task: "tut.imap.move.task",
			touch: "tut.imap.move.touch",
			check: (rt) => rt.extra("im-a").mapDir === "up",
			demo: (rt) => imap(rt)?.setDir(["im-a"], "up"),
		},
		{
			title: "tut.imap.fold.title",
			body: "tut.imap.fold.body",
			task: "tut.imap.fold.task",
			touch: "tut.imap.fold.touch",
			check: (rt) => !!imap(rt)?.isFolded("im-b"),
			demo: (rt) => imap(rt)?.toggleFold(["im-b"]),
		},
		{ title: "tut.imap.edit.title", body: "tut.imap.edit.body", touch: "tut.imap.edit.touch" },
		{ title: "tut.imap.lasso.title", body: "tut.imap.lasso.body", touch: "tut.imap.lasso.touch" },
		{ title: "tut.imap.layout.title", body: "tut.imap.layout.body", touch: "tut.imap.layout.touch" },
		{
			title: "tut.imap.look.title",
			body: "tut.imap.look.body",
			task: "tut.imap.look.task",
			touch: "tut.imap.look.touch",
			target: (rt) => imapButton(rt, '[data-look="options"]'),
			check: (rt) => imap(rt)?.mapLook().paint === "mother",
			demo: (rt) => imap(rt)?.setLook({ paint: "mother" }),
		},
		{
			title: "tut.imap.walk.title",
			body: "tut.imap.walk.body",
			task: "tut.imap.walk.task",
			touch: "tut.imap.walk.touch",
			target: (rt) => imapButton(rt, ".opc-imap-swap"),
			check: (rt) => imap(rt)?.walkCard() === "im-b",
			demo: async (rt) => {
				if (!imap(rt)?.walkCard()) rt.command("infinite-map:one-card");
				await rt.wait(1200);
				imap(rt)?.goWalk("im-b");
			},
		},
		{
			title: "tut.imap.walk2.title",
			body: "tut.imap.walk2.body",
			task: "tut.imap.walk2.task",
			touch: "tut.imap.walk2.touch",
			target: (rt) => imapButton(rt, '[data-walk="leave"]'),
			check: (rt) => !!imap(rt) && imap(rt)!.walkCard() === null,
			demo: (rt) => imap(rt)?.leaveWalk(),
		},
		{ title: "tut.imap.auto.title", body: "tut.imap.auto.body", touch: "tut.imap.auto.touch" },
		{ title: "tut.imap.kids.title", body: "tut.imap.kids.body", touch: "tut.imap.kids.touch" },
		{ title: "tut.imap.solo.title", body: "tut.imap.solo.body", touch: "tut.imap.solo.touch" },
		{ title: "tut.imap.views.title", body: "tut.imap.views.body", touch: "tut.imap.views.touch" },
		{ title: "tut.imap.stop.title", body: "tut.imap.stop.body", touch: "tut.imap.stop.touch" },
		{ title: "tut.imap.text.title", body: "tut.imap.text.body", touch: "tut.imap.text.touch" },
		{ title: "tut.imap.pen.title", body: "tut.imap.pen.body" },
		{
			title: "tut.imap.panes.title",
			body: "tut.imap.panes.body",
			task: "tut.imap.panes.task",
			touch: "tut.imap.panes.touch",
			check: (rt) => rt.canvas.wrapperEl.querySelectorAll(".opc-imap.is-pane").length >= 2,
			demo: (rt) => infiniteMapHost.setLayout?.(rt.canvas, "2v"),
		},
		{ title: "tut.imap.end.title", body: "tut.imap.end.body" },
	],
};

/** The indented table open on the practice canvas, if any. */
const itab = (rt: TutorialRuntime) => {
	const m = imap(rt);
	return m?.el.hasClass("is-table") ? m : null;
};
const itabButton = (rt: TutorialRuntime, sel: string) => itab(rt)?.el.querySelector<HTMLElement>(sel) ?? null;
const openItab = async (rt: TutorialRuntime) => {
	if (itab(rt)) return;
	rt.command("infinite-map:indent-table");
	await rt.wait(900);
};

const indentTable: TutorialDefinition = {
	id: "indent-table",
	icon: "table-properties",
	title: "tut.itab.title",
	summary: "tut.itab.summary",
	modules: ["infinite-map", "presentation"],
	restoreSettings: [{ module: "infinite-map", key: "table" }],
	board: (t) => ({
		nodes: [
			card("it-root", t("tut.toc.board.root"), 0, 200, 260, 160),
			card("it-cells", t("tut.toc.board.cells"), 380, 60, 220, 70),
			card("it-gen", t("tut.toc.board.genetics"), 380, 260, 220, 70),
			card("it-eco", t("tut.toc.board.ecology"), 380, 420, 220, 70),
			card("it-nuc", t("tut.toc.board.nucleus"), 720, -60, 300, 80),
			card("it-mem", t("tut.toc.board.membrane"), 720, 50, 220, 60),
			card("it-mit", t("tut.toc.board.mito"), 720, 140, 220, 60),
			card("it-dna", t("tut.autoHeaders.board.dna"), 720, 260, 220, 60),
		],
		edges: [
			edge("it-e1", "it-root", "right", "it-cells", "left"),
			edge("it-e2", "it-root", "right", "it-gen", "left"),
			edge("it-e3", "it-root", "right", "it-eco", "left"),
			edge("it-e4", "it-cells", "right", "it-nuc", "left"),
			edge("it-e5", "it-cells", "right", "it-mem", "left"),
			edge("it-e6", "it-cells", "right", "it-mit", "left"),
			edge("it-e7", "it-gen", "right", "it-dna", "left"),
		],
	}),
	steps: [
		{
			title: "tut.itab.open.title",
			body: "tut.itab.open.body",
			task: "tut.itab.open.task",
			touch: "tut.itab.open.touch",
			target: (rt) => rt.canvas.wrapperEl.querySelector<HTMLElement>("[data-opc-table]"),
			check: (rt) => !!itab(rt),
			demo: openItab,
		},
		{
			title: "tut.itab.grid.title",
			body: "tut.itab.grid.body",
			task: "tut.itab.grid.task",
			touch: "tut.itab.grid.touch",
			target: (rt) => itabButton(rt, '[data-table="grid"]'),
			check: (rt) => !!itabButton(rt, '[data-table="grid"].is-active'),
			demo: async (rt) => {
				await openItab(rt);
				if (!itabButton(rt, '[data-table="grid"].is-active')) itabButton(rt, '[data-table="grid"]')?.click();
			},
		},
		{
			title: "tut.itab.both.title",
			body: "tut.itab.both.body",
			task: "tut.itab.both.task",
			touch: "tut.itab.both.touch",
			target: (rt) => itabButton(rt, '[data-table="both"]'),
			check: (rt) => !!itabButton(rt, '[data-table="both"].is-active'),
			demo: async (rt) => {
				await openItab(rt);
				if (!itabButton(rt, '[data-table="both"].is-active')) itabButton(rt, '[data-table="both"]')?.click();
			},
		},
		{
			title: "tut.itab.down.title",
			body: "tut.itab.down.body",
			task: "tut.itab.down.task",
			touch: "tut.itab.down.touch",
			target: (rt) => itabButton(rt, '[data-table="down"]'),
			check: (rt) => !!itabButton(rt, '[data-table="down"].is-active'),
			demo: async (rt) => {
				await openItab(rt);
				if (!itabButton(rt, '[data-table="down"].is-active')) itabButton(rt, '[data-table="down"]')?.click();
			},
		},
		{ title: "tut.itab.names.title", body: "tut.itab.names.body", touch: "tut.itab.names.touch", target: (rt) => itabButton(rt, '[data-table="names"]') },
		{
			title: "tut.itab.family.title",
			body: "tut.itab.family.body",
			task: "tut.itab.family.task",
			touch: "tut.itab.family.touch",
			// The signs are there in a table of rows.
			enter: (rt) => {
				const m = itab(rt);
				if (m && (m.tableOptions().kids !== "rows" || !m.tableOptions().signs)) m.setTable({ kids: "rows", signs: true });
			},
			target: (rt) => itabButton(rt, '[data-table="signs"]'),
			check: (rt) => !!itab(rt)?.el.querySelector(".opc-imap-kids-dot.is-rows"),
			demo: async (rt) => {
				await openItab(rt);
				const m = itab(rt);
				if (m && !m.el.querySelector(".opc-imap-kids-dot.is-rows")) m.toggleFamily("it-root");
			},
		},
		{ title: "tut.itab.look.title", body: "tut.itab.look.body", touch: "tut.itab.look.touch", target: (rt) => itabButton(rt, '[data-table="options"]') },
		{
			title: "tut.itab.group.title",
			body: "tut.itab.group.body",
			task: "tut.itab.group.task",
			touch: "tut.itab.group.touch",
			check: (rt) => (itab(rt)?.groupsOf("it-cells") ?? 0) > 0,
			demo: async (rt) => {
				await openItab(rt);
				itab(rt)?.groupCards(["it-mem", "it-mit"]);
			},
		},
		{ title: "tut.itab.edit.title", body: "tut.itab.edit.body", touch: "tut.itab.edit.touch" },
	],
};

const paperOf = (rt: TutorialRuntime) => infinitePaperHost.paper?.(rt.canvas) ?? null;
/** Ink drawn deep in the paper (stored at its own scale). */
const deepInk = (rt: TutorialRuntime) => (rt.now().nodes ?? []).some((n) => ((n as Record<string, unknown>)[SCHEMA_KEY] as { kind?: string; inkScale?: number } | undefined)?.inkScale !== undefined);

const infinitePaper: TutorialDefinition = {
	id: "infinite-paper",
	icon: "presentation",
	title: "tut.ipaper.title",
	summary: "tut.ipaper.summary",
	modules: ["infinite-paper", "drawing", "pages", "paper"],
	board: (t) => ({
		nodes: [card("ip-card", t("tut.ipaper.board.card"), 0, 0, 300, 120, { color: "5" })],
		edges: [],
	}),
	steps: [
		{ title: "tut.ipaper.s1.title", body: "tut.ipaper.s1.body" },
		{
			title: "tut.ipaper.open.title",
			body: "tut.ipaper.open.body",
			task: "tut.ipaper.open.task",
			touch: "tut.ipaper.open.touch",
			check: (rt) => !!paperOf(rt),
			demo: (rt) => void rt.command("infinite-paper:toggle"),
		},
		{
			title: "tut.ipaper.cards.title",
			body: "tut.ipaper.cards.body",
			task: "tut.ipaper.cards.task",
			touch: "tut.ipaper.cards.touch",
			check: (rt) => (rt.now().nodes ?? []).some((n) => n.id === "ip-card" && (n.x !== 0 || n.y !== 0)),
			demo: (rt) => paperOf(rt)?.moveCard("ip-card", 160, 80),
		},
		{
			title: "tut.ipaper.connect.title",
			body: "tut.ipaper.connect.body",
			task: "tut.ipaper.connect.task",
			touch: "tut.ipaper.connect.touch",
			check: (rt) => (rt.now().edges ?? []).length > 0,
			demo: (rt) => paperOf(rt)?.demoConnect("ip-card"),
		},
		{
			title: "tut.ipaper.frames.title",
			body: "tut.ipaper.frames.body",
			task: "tut.ipaper.frames.task",
			touch: "tut.ipaper.frames.touch",
			// A card dropped on another's Child choice hangs under it (23 Dec: no groups on the paper any more).
			check: (rt) => {
				const edges = rt.now().edges ?? [];
				const kids = new Set(edges.filter((e) => e.fromNode === "ip-card").map((e) => e.toNode));
				return edges.some((e) => kids.has(e.fromNode));
			},
			demo: (rt) => paperOf(rt)?.demoDrop("ip-card"),
		},
		{
			title: "tut.ipaper.deep.title",
			body: "tut.ipaper.deep.body",
			task: "tut.ipaper.deep.task",
			touch: "tut.ipaper.deep.touch",
			check: (rt) => (paperOf(rt)?.zoomLog10() ?? -Infinity) >= 2,
			demo: (rt) => paperOf(rt)?.flyTo({ cx: 150, cy: 60, z: 200 }),
		},
		{
			title: "tut.ipaper.draw.title",
			body: "tut.ipaper.draw.body",
			task: "tut.ipaper.draw.task",
			touch: "tut.ipaper.draw.touch",
			check: (rt) => deepInk(rt),
			demo: (rt) => paperOf(rt)?.demoStroke(),
		},
		{ title: "tut.ipaper.sheets.title", body: "tut.ipaper.sheets.body" },
		{
			title: "tut.ipaper.link.title",
			body: "tut.ipaper.link.body",
			task: "tut.ipaper.link.task",
			touch: "tut.ipaper.link.touch",
			check: (rt) => (pagesHost.api?.pages(rt.canvas).length ?? 0) > 0,
			demo: (rt) => {
				const p = paperOf(rt);
				const r = p?.el.getBoundingClientRect();
				if (p && r) p.newLinkedPage(r.left + r.width * 0.3, r.top + r.height * 0.3, rt.t("tut.ipaper.link.title"));
			},
		},
		{
			title: "tut.ipaper.note.title",
			body: "tut.ipaper.note.body",
			task: "tut.ipaper.note.task",
			touch: "tut.ipaper.note.touch",
			check: (rt) => (rt.now().nodes ?? []).some((n) => !!(n["x-opc"] as { inkNote?: unknown } | undefined)?.inkNote),
			demo: (rt) => {
				const p = paperOf(rt);
				const r = p?.el.getBoundingClientRect();
				if (p && r) p.stickyAt(r.left + r.width * 0.6, r.top + r.height * 0.4);
			},
		},
		{
			title: "tut.ipaper.graph.title",
			body: "tut.ipaper.graph.body",
			task: "tut.ipaper.graph.task",
			touch: "tut.ipaper.graph.touch",
			check: () => !!document.querySelector(".opc-graph"),
			demo: (rt) => void rt.command("note-graph:open-note-graph"),
		},
		{
			title: "tut.ipaper.words.title",
			body: "tut.ipaper.words.body",
			task: "tut.ipaper.words.task",
			touch: "tut.ipaper.words.touch",
			check: () => !!document.querySelector(".opc-words"),
			demo: (rt) => void rt.command("ink-words:search-notes"),
		},
		{
			title: "tut.ipaper.neat.title",
			body: "tut.ipaper.neat.body",
			task: "tut.ipaper.neat.task",
			touch: "tut.ipaper.neat.touch",
			check: (rt) => (rt.now().nodes ?? []).some((n) => !!(n["x-opc"] as OpcNode | undefined)?.strokes?.some((s) => s.typed || s.neat)),
			demo: (rt) => {
				document.querySelector<HTMLElement>(".opc-words .modal-close-button")?.click();
				// "noon", written by hand, then typed.
				const round = (x: number) => Array.from({ length: 13 }, (_, i) => [x + 14 + 14 * Math.cos((i * Math.PI) / 6), 40 + 18 * Math.sin((i * Math.PI) / 6), 0.5]).flat();
				const arch = (x: number) => [x, 22, 0.5, x, 58, 0.5, x, 32, 0.5, x + 12, 22, 0.5, x + 24, 32, 0.5, x + 24, 58, 0.5];
				const strokes = [arch(10), round(46), round(86), arch(128)].map((pts, i) => ({ id: `tut-noon-${i}`, tool: "pen" as const, color: "#1e1e1e", size: 3, pts }));
				rt.canvas.importData({ nodes: [{ id: "tut-noon", type: "text", text: "", x: 0, y: 420, width: 170, height: 80, "x-opc": { v: 1, kind: "ink", strokes } } as never], edges: [] }, false);
				window.setTimeout(() => inkWordsHost.api?.typeAs(rt.canvas, new Set(strokes.map((s) => s.id)), ["noon"]), 700);
			},
		},
		{
			title: "tut.ipaper.place.title",
			body: "tut.ipaper.place.body",
			task: "tut.ipaper.place.task",
			touch: "tut.ipaper.place.touch",
			check: (rt) => (rt.now().nodes ?? []).some((n) => !!(n["x-opc"] as OpcNode | undefined)?.inkNote?.place),
			demo: (rt) => {
				const paper = infinitePaperHost.paper?.(rt.canvas);
				const r = document.querySelector(".opc-infinite-paper")?.getBoundingClientRect();
				if (!paper || !r) return;
				paper.copyPlace(r.left + r.width * 0.3, r.top + r.height * 0.35);
				window.setTimeout(() => paper.pastePlace(r.left + r.width * 0.65, r.top + r.height * 0.6), 900);
			},
		},
		{
			title: "tut.ipaper.sound.title",
			body: "tut.ipaper.sound.body",
			task: "tut.ipaper.sound.task",
			touch: "tut.ipaper.sound.touch",
			check: (rt) => (rt.now().nodes ?? []).some((n) => !!(n["x-opc"] as OpcNode | undefined)?.inkNote?.sound),
			// A sign like the one a recording leaves: the demo never turns the microphone on.
			demo: (rt) => {
				rt.canvas.importData({ nodes: [{ id: "tut-sound", type: "text", text: "[[Recording.m4a]]", x: 0, y: 520, width: 200, height: 44, "x-opc": { v: 1, inkNote: { link: true, sound: { len: 65 } } } } as never], edges: [] }, false);
			},
		},
		{
			title: "tut.ipaper.handmap.title",
			body: "tut.ipaper.handmap.body",
			task: "tut.ipaper.handmap.task",
			touch: "tut.ipaper.handmap.touch",
			check: (rt) => !!paperOf(rt)?.isHandMap(),
			demo: (rt) => paperOf(rt)?.setHandMap(true),
		},
		{ title: "tut.ipaper.boox.title", body: "tut.ipaper.boox.body", touch: "tut.ipaper.boox.touch" },
		{ title: "tut.ipaper.end.title", body: "tut.ipaper.end.body" },
	],
};

const schemaOf = (rt: TutorialRuntime) => (rt.root() as { schema?: { id: string; kind: string; form?: string; pts?: { x: number; y: number }[] }[] }).schema ?? [];
/** A card on a box's border (its title). */
const titled = (rt: TutorialRuntime) =>
	schemaOf(rt).some((b) => {
		if (b.kind !== "box" || !b.pts) return false;
		const xs = b.pts.map((p) => p.x);
		const top = Math.min(...b.pts.map((p) => p.y));
		return [...rt.canvas.nodes.values()].some((n) => n.y < top && n.y + n.height > top && n.x < Math.max(...xs) && n.x + n.width > Math.min(...xs));
	});

const schemaMode: TutorialDefinition = {
	id: "schema-mode",
	icon: "network",
	title: "tut.schema.title",
	summary: "tut.schema.summary",
	modules: ["infinite-paper", "drawing", "pages", "paper", "canvas-markdown"],
	board: (t) => ({
		nodes: [
			card("sc-a", t("tut.schema.board.a"), 0, 0, 220, 70, { color: "5" }),
			card("sc-b", t("tut.schema.board.b"), 300, 0, 220, 70),
			card("sc-c", t("tut.schema.board.c"), 0, 200, 220, 70),
		],
		edges: [],
	}),
	steps: [
		{ title: "tut.schema.s1.title", body: "tut.schema.s1.body" },
		{
			title: "tut.schema.open.title",
			body: "tut.schema.open.body",
			task: "tut.schema.open.task",
			touch: "tut.schema.open.touch",
			check: (rt) => !!paperOf(rt)?.isSchemaOn(),
			demo: async (rt) => {
				if (!paperOf(rt)) await rt.command("infinite-paper:toggle");
				window.setTimeout(() => paperOf(rt)?.setSchemaOn(true), 300);
			},
		},
		{
			title: "tut.schema.drop.title",
			body: "tut.schema.drop.body",
			task: "tut.schema.drop.task",
			touch: "tut.schema.drop.touch",
			check: (rt) => schemaOf(rt).some((s) => s.kind === "box"),
			demo: (rt) => paperOf(rt)?.schemaDrop(["sc-c"], { kind: "group", target: "sc-a" }),
		},
		{
			title: "tut.schema.border.title",
			body: "tut.schema.border.body",
			task: "tut.schema.border.task",
			touch: "tut.schema.border.touch",
			check: (rt) => schemaOf(rt).some((s) => s.kind === "bar" || s.kind === "link") || schemaOf(rt).filter((s) => s.kind === "box").length > 1 || titled(rt),
			demo: (rt) => {
				const box = schemaOf(rt).find((s) => s.kind === "box");
				if (box) paperOf(rt)?.schemaDrop(["sc-b"], { kind: "title", box: box.id });
			},
		},
		{
			title: "tut.schema.symbols.title",
			body: "tut.schema.symbols.body",
			task: "tut.schema.symbols.task",
			touch: "tut.schema.symbols.touch",
			check: (rt) => schemaOf(rt).some((s) => s.kind === "bar" || s.kind === "conseq" || s.kind === "dots" || s.kind === "head"),
			demo: (rt) => {
				const a = rt.canvas.nodes.get("sc-a");
				if (a) paperOf(rt)?.schemaPlace("arrow", null, { x: a.x + a.width / 2, y: a.y + a.height + 40 });
			},
		},
		{
			title: "tut.schema.edit.title",
			body: "tut.schema.edit.body",
			task: "tut.schema.edit.task",
			touch: "tut.schema.edit.touch",
			check: (rt) => !!activeDocument.querySelector(".opc-schema-sel"),
			demo: (rt) => {
				const s = schemaOf(rt).find((x) => x.kind !== "box") ?? schemaOf(rt)[0];
				if (s) paperOf(rt)?.schemaSelect(s.id);
			},
		},
		{
			title: "tut.schema.pens.title",
			body: "tut.schema.pens.body",
		},
		{
			title: "tut.schema.outline.title",
			body: "tut.schema.outline.body",
			task: "tut.schema.outline.task",
			touch: "tut.schema.outline.touch",
			check: (rt) => !!activeDocument.querySelector(".opc-schema-outline-modal"),
			demo: (rt) => paperOf(rt)?.openSchemaOutline(),
		},
		{ title: "tut.schema.end.title", body: "tut.schema.end.body" },
	],
};

/** The extension's tutorials, the grid's and the column view's among them (worked out with the plugin's original author). */
// ---------- Flash cards (23 Dec, session 13) ----------

const flashEl = (rt: TutorialRuntime) => rt.canvas.wrapperEl.querySelector<HTMLElement>(".opc-fc");

const flash: TutorialDefinition = {
	id: "flashcards",
	icon: "gallery-vertical-end",
	title: "tut.flash.title",
	summary: "tut.flash.summary",
	modules: ["presentation", "flashcards"],
	restoreSettings: [
		{ module: "flashcards", key: "grouping" },
		{ module: "flashcards", key: "order" },
		{ module: "flashcards", key: "layout" },
	],
	board: (t) => ({
		nodes: [
			card("fc-root", t("tut.flash.board.root"), 0, 200, 220, 70, { color: "6" }),
			card("fc-a", t("tut.flash.board.causes"), 320, 60, 200, 60, { color: "1" }),
			card("fc-b", t("tut.flash.board.signs"), 320, 340, 200, 60, { color: "4" }),
			card("fc-a1", t("tut.flash.board.salt"), 620, -60, 260, 60),
			card("fc-a2", t("tut.flash.board.kidney"), 620, 20, 260, 60),
			card("fc-a3", t("tut.flash.board.stress"), 620, 100, 260, 60),
			card("fc-a4", t("tut.flash.board.genes"), 620, 180, 260, 60),
			card("fc-b1", t("tut.flash.board.headache"), 620, 300, 260, 60),
			card("fc-b2", t("tut.flash.board.nose"), 620, 380, 260, 60),
		],
		edges: [
			edge("fc-e1", "fc-root", "right", "fc-a", "left"),
			edge("fc-e2", "fc-root", "right", "fc-b", "left"),
			edge("fc-e3", "fc-a", "right", "fc-a1", "left"),
			edge("fc-e4", "fc-a", "right", "fc-a2", "left"),
			edge("fc-e5", "fc-a", "right", "fc-a3", "left"),
			edge("fc-e6", "fc-a", "right", "fc-a4", "left"),
			edge("fc-e7", "fc-b", "right", "fc-b1", "left"),
			edge("fc-e8", "fc-b", "right", "fc-b2", "left"),
		],
	}),
	steps: [
		{ title: "tut.flash.s1.title", body: "tut.flash.s1.body" },
		{
			title: "tut.flash.open.title",
			body: "tut.flash.open.body",
			task: "tut.flash.open.task",
			touch: "tut.flash.open.touch",
			focus: ["fc-root"],
			check: (rt) => !!flashEl(rt),
			demo: (rt) => {
				rt.select(["fc-root"]);
				rt.command("flashcards:study");
			},
		},
		{
			title: "tut.flash.answer.title",
			body: "tut.flash.answer.body",
			task: "tut.flash.answer.task",
			touch: "tut.flash.answer.touch",
			target: (rt) => flashEl(rt)?.querySelector<HTMLElement>(".opc-fc-show, .opc-fc-answers") ?? null,
			check: (rt) => !!rt.canvas.nodes.get("fc-root") && ["fc-a", "fc-b", "fc-a1", "fc-a2", "fc-a3", "fc-a4", "fc-b1", "fc-b2"].some((id) => {
				const n = rt.canvas.nodes.get(id);
				return !!n && !!(n.unknownData[SCHEMA_KEY] as { flash?: unknown } | undefined)?.flash;
			}),
			demo: async (rt) => {
				if (!flashEl(rt)) {
					rt.select(["fc-root"]);
					rt.command("flashcards:study");
					await rt.wait(500);
				}
				flashEl(rt)?.querySelector<HTMLElement>(".opc-fc-show")?.click();
				await rt.wait(400);
				flashEl(rt)?.querySelector<HTMLElement>(".opc-fc-grade.is-good")?.click();
				await rt.wait(400);
			},
		},
		{
			title: "tut.flash.decks.title",
			body: "tut.flash.decks.body",
			task: "tut.flash.decks.task",
			touch: "tut.flash.decks.touch",
			target: (rt) => flashEl(rt)?.querySelector<HTMLElement>(".opc-fc-next-deck") ?? null,
			check: (rt) => !!flashEl(rt)?.querySelector(".opc-fc-cols"),
			demo: async (rt) => {
				if (!flashEl(rt)) {
					rt.select(["fc-root"]);
					rt.command("flashcards:study");
					await rt.wait(500);
				}
				flashEl(rt)?.querySelector<HTMLElement>(".opc-fc-next-deck")?.click();
				await rt.wait(400);
				flashEl(rt)?.querySelector<HTMLElement>(".opc-fc-layout")?.click();
				await rt.wait(400);
			},
		},
		{ title: "tut.flash.end.title", body: "tut.flash.end.body" },
	],
};

// ---------- Grid pages (23 Dec, session 14) ----------

const gpEl = (rt: TutorialRuntime) => rt.canvas.wrapperEl.querySelector<HTMLElement>(".opc-gp");
const openGp = async (rt: TutorialRuntime) => {
	if (gpEl(rt)) return;
	rt.select(["gp-root"]);
	rt.command("grid-pages:open");
	await rt.wait(500);
};

const gridPages: TutorialDefinition = {
	id: "grid-pages",
	icon: "book-open-text",
	title: "tut.gp.title",
	summary: "tut.gp.summary",
	modules: ["presentation", "grid-pages"],
	restoreSettings: [{ module: "grid-pages", key: "trail" }],
	board: (t) => ({
		nodes: [
			card("gp-root", t("tut.gp.board.root"), 0, 200, 220, 70, { color: "5" }),
			card("gp-a", t("tut.gp.board.valves"), 320, 60, 200, 60),
			card("gp-b", t("tut.gp.board.rhythm"), 320, 200, 200, 60),
			card("gp-c", t("tut.gp.board.vessels"), 320, 340, 200, 60),
			card("gp-a1", t("tut.gp.board.mitral"), 620, 0, 220, 60),
			card("gp-a2", t("tut.gp.board.aortic"), 620, 100, 220, 60),
			card("gp-b1", t("tut.gp.board.sinus"), 620, 220, 220, 60),
		],
		edges: [
			edge("gp-e1", "gp-root", "right", "gp-a", "left"),
			edge("gp-e2", "gp-root", "right", "gp-b", "left"),
			edge("gp-e3", "gp-root", "right", "gp-c", "left"),
			edge("gp-e4", "gp-a", "right", "gp-a1", "left"),
			edge("gp-e5", "gp-a", "right", "gp-a2", "left"),
			edge("gp-e6", "gp-b", "right", "gp-b1", "left"),
		],
	}),
	steps: [
		{ title: "tut.gp.s1.title", body: "tut.gp.s1.body" },
		{
			title: "tut.gp.open.title",
			body: "tut.gp.open.body",
			task: "tut.gp.open.task",
			touch: "tut.gp.open.touch",
			focus: ["gp-root"],
			check: (rt) => !!gpEl(rt),
			demo: (rt) => openGp(rt),
		},
		{
			title: "tut.gp.place.title",
			body: "tut.gp.place.body",
			task: "tut.gp.place.task",
			touch: "tut.gp.place.touch",
			target: (rt) => gpEl(rt)?.querySelector<HTMLElement>('.opc-gp-dot[data-id="gp-a"]') ?? null,
			check: (rt) => !!gpEl(rt)?.querySelector('.opc-gp-layer > .opc-toc[data-grid="gp-a"]'),
			demo: async (rt) => {
				await openGp(rt);
				gpEl(rt)?.querySelector<HTMLElement>('.opc-gp-dot[data-id="gp-a"]')?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, isPrimary: true }));
				activeWindow.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1, isPrimary: true }));
				await rt.wait(400);
			},
		},
		{
			title: "tut.gp.add.title",
			body: "tut.gp.add.body",
			task: "tut.gp.add.task",
			touch: "tut.gp.add.touch",
			target: (rt) => gpEl(rt)?.querySelector<HTMLElement>(".opc-gp-picker-add") ?? gpEl(rt)?.querySelector<HTMLElement>('.opc-gp-plus[data-id="gp-c"]') ?? null,
			check: (rt) => !!gpEl(rt)?.querySelector('.opc-gp-layer > .opc-toc[data-grid="gp-c"]'),
			demo: async (rt) => {
				await openGp(rt);
				gpEl(rt)?.querySelector<HTMLElement>('.opc-gp-plus[data-id="gp-c"]')?.click();
				await rt.wait(500);
				gpEl(rt)?.querySelector<HTMLElement>(".opc-gp-picker-add")?.click();
				await rt.wait(500);
			},
		},
		{
			title: "tut.gp.groups.title",
			body: "tut.gp.groups.body",
			task: "tut.gp.groups.task",
			touch: "tut.gp.groups.touch",
			target: (rt) => gpEl(rt)?.querySelector<HTMLElement>(".opc-gp-style") ?? null,
			check: (rt) => !!gpEl(rt)?.querySelector(".opc-gp-panel"),
			demo: async (rt) => {
				await openGp(rt);
				if (!gpEl(rt)?.querySelector(".opc-gp-panel")) gpEl(rt)?.querySelector<HTMLElement>(".opc-gp-style")?.click();
				await rt.wait(1200);
				// Closed again: it covers the grids of the next steps.
				if (gpEl(rt)?.querySelector(".opc-gp-panel")) gpEl(rt)?.querySelector<HTMLElement>(".opc-gp-style")?.click();
				await rt.wait(200);
			},
		},
		{
			title: "tut.gp.lines.title",
			body: "tut.gp.lines.body",
			task: "tut.gp.lines.task",
			touch: "tut.gp.lines.touch",
			target: (rt) => gpEl(rt)?.querySelector<HTMLElement>(".opc-toc-double") ?? null,
			check: (rt) => !!gpEl(rt)?.querySelector(".opc-toc.is-dividing"),
			demo: async (rt) => {
				await openGp(rt);
				if (!gpEl(rt)?.querySelector(".opc-toc.is-dividing")) gpEl(rt)?.querySelector<HTMLElement>(".opc-toc-double")?.click();
				await rt.wait(1000);
				// Off again: the next steps drag grids.
				if (gpEl(rt)?.querySelector(".opc-toc.is-dividing")) gpEl(rt)?.querySelector<HTMLElement>(".opc-toc-double")?.click();
				await rt.wait(200);
			},
		},
		{
			title: "tut.gp.page.title",
			body: "tut.gp.page.body",
			task: "tut.gp.page.task",
			touch: "tut.gp.page.touch",
			target: (rt) => gpEl(rt)?.querySelector<HTMLElement>('.opc-gp-layer > .opc-toc[data-grid="gp-a"] .opc-gp-send') ?? null,
			check: (rt) => !!gpEl(rt)?.querySelector('.opc-gp-link.is-out[data-to="gp-a"]') && !gpEl(rt)?.querySelector(".opc-gp-line.is-loose"),
			demo: async (rt) => {
				await openGp(rt);
				gpEl(rt)?.querySelector<HTMLElement>('.opc-gp-layer > .opc-toc[data-grid="gp-a"] .opc-gp-send')?.click();
				await rt.wait(700);
				// The last choice: a new page.
				const all = activeDocument.querySelectorAll<HTMLElement>(".menu .menu-item");
				all[all.length - 1]?.click();
				await rt.wait(700);
			},
		},
		{
			title: "tut.gp.move.title",
			body: "tut.gp.move.body",
			task: "tut.gp.move.task",
			touch: "tut.gp.move.touch",
			target: (rt) => gpEl(rt)?.querySelector<HTMLElement>('.opc-gp-layer > .opc-toc[data-grid="gp-a"] .opc-gp-into') ?? null,
			check: (rt) => !!gpEl(rt)?.querySelector('.opc-toc.is-inside[data-grid="gp-a"]'),
			demo: async (rt) => {
				await openGp(rt);
				gpEl(rt)?.querySelector<HTMLElement>('.opc-gp-layer > .opc-toc[data-grid="gp-a"] .opc-gp-into')?.click();
				await rt.wait(400);
			},
		},
		{
			title: "tut.gp.sheet.title",
			body: "tut.gp.sheet.body",
			task: "tut.gp.sheet.task",
			touch: "tut.gp.sheet.touch",
			target: (rt) => gpEl(rt)?.querySelector<HTMLElement>(".opc-gp-single") ?? null,
			check: (rt) => !!gpEl(rt)?.querySelector(".opc-gp-single.is-active"),
			demo: async (rt) => {
				await openGp(rt);
				if (!gpEl(rt)?.querySelector(".opc-gp-single.is-active")) gpEl(rt)?.querySelector<HTMLElement>(".opc-gp-single")?.click();
				await rt.wait(700);
			},
		},
		{
			title: "tut.gp.split.title",
			body: "tut.gp.split.body",
			task: "tut.gp.split.task",
			touch: "tut.gp.split.touch",
			target: (rt) => gpEl(rt)?.querySelector<HTMLElement>(".opc-gp-split") ?? null,
			check: (rt) => !!gpEl(rt)?.querySelector(".opc-gp-split-panel"),
			demo: async (rt) => {
				await openGp(rt);
				if (!gpEl(rt)?.querySelector(".opc-gp-split-panel")) gpEl(rt)?.querySelector<HTMLElement>(".opc-gp-split")?.click();
				await rt.wait(1600);
				// Cancelled: the grids stay where the steps before put them.
				gpEl(rt)?.querySelector<HTMLElement>(".opc-gp-split-cancel")?.click();
				await rt.wait(300);
			},
		},
		{
			title: "tut.gp.map.title",
			body: "tut.gp.map.body",
			task: "tut.gp.map.task",
			touch: "tut.gp.map.touch",
			target: (rt) => gpEl(rt)?.querySelector<HTMLElement>(".opc-gp-to-map") ?? gpEl(rt)?.querySelector<HTMLElement>(".opc-gp-flows") ?? null,
			check: (rt) => !!gpEl(rt)?.querySelector(".opc-gp-flows"),
			demo: async (rt) => {
				await openGp(rt);
				gpEl(rt)?.querySelector<HTMLElement>(".opc-gp-to-map")?.click();
				await rt.wait(1500);
				// The steps after this one work on the sheets.
				gpEl(rt)?.querySelector<HTMLElement>(".opc-gp-to-sheets")?.click();
				await rt.wait(500);
			},
		},
		{
			title: "tut.gp.tree.title",
			body: "tut.gp.tree.body",
			task: "tut.gp.tree.task",
			touch: "tut.gp.tree.touch",
			target: (rt) => gpEl(rt)?.querySelector<HTMLElement>(".opc-gp-flows") ?? gpEl(rt)?.querySelector<HTMLElement>(".opc-gp-to-map") ?? null,
			check: (rt) => !!gpEl(rt)?.querySelector(".opc-gp-flow-panel"),
			demo: async (rt) => {
				await openGp(rt);
				const press = async (sel: string) => {
					gpEl(rt)?.querySelector<HTMLElement>(sel)?.click();
					await rt.wait(900);
				};
				await press(".opc-gp-to-map");
				if (!gpEl(rt)?.querySelector(".opc-gp-flow-panel")) await press(".opc-gp-flows");
				await press('[data-choice="trail-way"]');
				await press('.opc-gp-dot[data-id="gp-a"]');
				await press('[data-choice="trail-all"]');
				// The steps after this one work on the sheets.
				await press(".opc-gp-to-sheets");
			},
		},
		{
			title: "tut.gp.views.title",
			body: "tut.gp.views.body",
			task: "tut.gp.views.task",
			touch: "tut.gp.views.touch",
			target: (rt) => gpEl(rt)?.querySelector<HTMLElement>(".opc-gp-views") ?? null,
			check: (rt) => !!gpEl(rt)?.querySelector(".opc-gp-views-panel"),
			demo: async (rt) => {
				await openGp(rt);
				const press = () => gpEl(rt)?.querySelector<HTMLElement>(".opc-gp-views")?.click();
				if (!gpEl(rt)?.querySelector(".opc-gp-views-panel")) press();
				await rt.wait(1400);
				if (gpEl(rt)?.querySelector(".opc-gp-views-panel")) press();
				await rt.wait(200);
			},
		},
		{
			title: "tut.gp.pen.title",
			body: "tut.gp.pen.body",
			task: "tut.gp.pen.task",
			touch: "tut.gp.pen.touch",
			target: (rt) => gpEl(rt)?.querySelector<HTMLElement>(".opc-gp-pen") ?? null,
			check: (rt) => !!gpEl(rt)?.hasClass("is-inking"),
			demo: async (rt) => {
				await openGp(rt);
				gpEl(rt)?.querySelector<HTMLElement>(".opc-gp-pen")?.click();
				await rt.wait(900);
				// Off again, for the map to be used.
				if (gpEl(rt)?.hasClass("is-inking")) gpEl(rt)?.querySelector<HTMLElement>(".opc-gp-pen")?.click();
				await rt.wait(200);
			},
		},
		{ title: "tut.gp.end.title", body: "tut.gp.end.body" },
	],
};

// ---------- 3D view (23 Dec, session 15) ----------

const spEl = (rt: TutorialRuntime) => rt.canvas.wrapperEl.querySelector<HTMLElement>(".opc-3d");
/** A mode of the 3D view: in the open list, or the button that opens it. */
const spMode = (rt: TutorialRuntime, mode: string) => spEl(rt)?.querySelector<HTMLElement>(`.opc-3d-modes.is-open .opc-3d-to-${mode}`) ?? spEl(rt)?.querySelector<HTMLElement>(".opc-3d-mode") ?? null;
const openSp = async (rt: TutorialRuntime) => {
	if (spEl(rt)) return;
	rt.select([]);
	rt.command("space-3d:open");
	await rt.wait(600);
};

const space3d: TutorialDefinition = {
	id: "space-3d",
	icon: "box",
	title: "tut.sp.title",
	summary: "tut.sp.summary",
	modules: ["presentation", "space-3d"],
	restoreSettings: [
		{ module: "space-3d", key: "mode" },
		{ module: "space-3d", key: "layout" },
		{ module: "space-3d", key: "autoSpin" },
		{ module: "space-3d", key: "faces" },
	],
	board: (t) => ({
		nodes: [
			card("sp-root", t("tut.sp.board.root"), 0, 200, 220, 70, { color: "5" }),
			card("sp-a", t("tut.sp.board.plants"), 320, 60, 200, 60, { color: "4" }),
			card("sp-b", t("tut.sp.board.animals"), 320, 200, 200, 60, { color: "2" }),
			card("sp-c", t("tut.sp.board.fungi"), 320, 340, 200, 60, { color: "6" }),
			card("sp-a1", t("tut.sp.board.trees"), 620, 0, 220, 60),
			card("sp-a2", t("tut.sp.board.flowers"), 620, 80, 220, 60),
			card("sp-b1", t("tut.sp.board.birds"), 620, 180, 220, 60),
			card("sp-b2", t("tut.sp.board.fish"), 620, 260, 220, 60),
		],
		edges: [
			edge("sp-e1", "sp-root", "right", "sp-a", "left"),
			edge("sp-e2", "sp-root", "right", "sp-b", "left"),
			edge("sp-e3", "sp-root", "right", "sp-c", "left"),
			edge("sp-e4", "sp-a", "right", "sp-a1", "left"),
			edge("sp-e5", "sp-a", "right", "sp-a2", "left"),
			edge("sp-e6", "sp-b", "right", "sp-b1", "left"),
			edge("sp-e7", "sp-b", "right", "sp-b2", "left"),
		],
	}),
	steps: [
		{ title: "tut.sp.s1.title", body: "tut.sp.s1.body" },
		{
			title: "tut.sp.open.title",
			body: "tut.sp.open.body",
			task: "tut.sp.open.task",
			touch: "tut.sp.open.touch",
			check: (rt) => !!spEl(rt),
			demo: (rt) => openSp(rt),
		},
		{
			title: "tut.sp.fly.title",
			body: "tut.sp.fly.body",
			task: "tut.sp.fly.task",
			touch: "tut.sp.fly.touch",
			target: (rt) => spEl(rt)?.querySelector<HTMLElement>('.opc-3d-spot[data-id="sp-b"]') ?? null,
			check: (rt) => !!spEl(rt)?.querySelector('.opc-3d-crumb[data-id="sp-b"]'),
			demo: async (rt) => {
				await openSp(rt);
				const el = spEl(rt)?.querySelector<HTMLElement>('.opc-3d-spot[data-id="sp-b"]');
				const stage = spEl(rt)?.querySelector<HTMLElement>(".opc-3d-stage");
				if (!el || !stage) return;
				const r = el.getBoundingClientRect();
				const at = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, pointerId: 7, isPrimary: true };
				stage.dispatchEvent(new PointerEvent("pointerdown", at));
				activeWindow.dispatchEvent(new PointerEvent("pointerup", at));
				await rt.wait(800);
			},
		},
		{
			title: "tut.sp.nav.title",
			body: "tut.sp.nav.body",
			task: "tut.sp.nav.task",
			touch: "tut.sp.nav.touch",
			target: (rt) => spEl(rt)?.querySelector<HTMLElement>(".opc-3d-nav") ?? spEl(rt)?.querySelector<HTMLElement>(".opc-3d-nav-toggle") ?? null,
			// Back: there is somewhere to go forward to again.
			check: (rt) => spEl(rt)?.querySelector<HTMLButtonElement>(".opc-3d-nav-on")?.disabled === false,
			demo: async (rt) => {
				await openSp(rt);
				if (!spEl(rt)?.querySelector(".opc-3d-nav")) spEl(rt)?.querySelector<HTMLElement>(".opc-3d-nav-toggle")?.click();
				spEl(rt)?.querySelector<HTMLElement>(".opc-3d-nav-child")?.click();
				await rt.wait(1200);
				spEl(rt)?.querySelector<HTMLElement>(".opc-3d-nav-back")?.click();
				await rt.wait(1000);
			},
		},
		{
			title: "tut.sp.opt.title",
			body: "tut.sp.opt.body",
			task: "tut.sp.opt.task",
			touch: "tut.sp.opt.touch",
			target: (rt) => spEl(rt)?.querySelector<HTMLElement>('.opc-3d-panel [data-choice="faces-kids"]') ?? spEl(rt)?.querySelector<HTMLElement>(".opc-3d-options") ?? null,
			check: (rt) => !!spEl(rt)?.querySelector('.opc-3d-panel [data-choice="faces-kids"].is-active'),
			demo: async (rt) => {
				await openSp(rt);
				if (!spEl(rt)?.querySelector(".opc-3d-panel")) spEl(rt)?.querySelector<HTMLElement>(".opc-3d-options")?.click();
				await rt.wait(400);
				spEl(rt)?.querySelector<HTMLElement>('.opc-3d-panel [data-choice="faces-kids"]')?.click();
				await rt.wait(900);
			},
		},
		{
			title: "tut.sp.present.title",
			body: "tut.sp.present.body",
			task: "tut.sp.present.task",
			touch: "tut.sp.present.touch",
			target: (rt) => spEl(rt)?.querySelector<HTMLElement>(".opc-3d-present") ?? null,
			check: (rt) => !!spEl(rt)?.querySelector(".opc-3d-present-bar"),
			demo: async (rt) => {
				await openSp(rt);
				if (!spEl(rt)?.querySelector(".opc-3d-present-bar")) spEl(rt)?.querySelector<HTMLElement>(".opc-3d-present")?.click();
				for (let i = 0; i < 2; i++) {
					await rt.wait(1200);
					spEl(rt)?.querySelector<HTMLElement>(".opc-3d-present-next")?.click();
				}
				await rt.wait(1200);
			},
		},
		{
			title: "tut.sp.steps.title",
			body: "tut.sp.steps.body",
			task: "tut.sp.steps.task",
			touch: "tut.sp.steps.touch",
			target: (rt) => spMode(rt, "steps"),
			check: (rt) => !!spEl(rt)?.querySelector(".opc-3d-to-steps.is-active") && (spEl(rt)?.querySelectorAll(".opc-3d-crumb").length ?? 0) > 1,
			demo: async (rt) => {
				await openSp(rt);
				spEl(rt)?.querySelector<HTMLElement>(".opc-3d-to-steps")?.click();
				await rt.wait(1400);
				if (!spEl(rt)?.querySelector(".opc-3d-nav")) spEl(rt)?.querySelector<HTMLElement>(".opc-3d-nav-toggle")?.click();
				for (let i = 0; i < 2; i++) {
					spEl(rt)?.querySelector<HTMLElement>(".opc-3d-nav-child")?.click();
					await rt.wait(1400);
				}
			},
		},
		{
			title: "tut.sp.rooms.title",
			body: "tut.sp.rooms.body",
			task: "tut.sp.rooms.task",
			touch: "tut.sp.rooms.touch",
			target: (rt) => spMode(rt, "rooms"),
			check: (rt) => !!rt.canvas.wrapperEl.querySelector(".opc-3d.is-rooms"),
			demo: async (rt) => {
				await openSp(rt);
				spEl(rt)?.querySelector<HTMLElement>(".opc-3d-to-rooms")?.click();
				await rt.wait(600);
			},
		},
		{
			title: "tut.sp.door.title",
			body: "tut.sp.door.body",
			task: "tut.sp.door.task",
			touch: "tut.sp.door.touch",
			target: (rt) => rt.canvas.wrapperEl.querySelector<HTMLElement>('.opc-3d.is-rooms .opc-room-card[data-id="sp-a"], .opc-3d.is-rooms .opc-3d-back') ?? null,
			check: (rt) => !!rt.canvas.wrapperEl.querySelector('.opc-3d.is-rooms .opc-3d-crumb[data-id="sp-a"]'),
			demo: async (rt) => {
				const rooms = () => rt.canvas.wrapperEl.querySelector<HTMLElement>(".opc-3d.is-rooms");
				if (!rooms()) {
					await openSp(rt);
					spEl(rt)?.querySelector<HTMLElement>(".opc-3d-to-rooms")?.click();
					await rt.wait(600);
				}
				// Back in the first room if needed, then through the door of Plants.
				if (!rooms()?.querySelector('.opc-room-card[data-id="sp-a"]')) {
					rooms()?.querySelector<HTMLElement>(".opc-3d-back")?.click();
					await rt.wait(2600);
				}
				const el = rooms()?.querySelector<HTMLElement>('.opc-room-card[data-id="sp-a"]');
				const stage = rooms()?.querySelector<HTMLElement>(".opc-3d-stage");
				if (!el || !stage) return;
				const r = el.getBoundingClientRect();
				const at = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, pointerId: 8, isPrimary: true };
				el.dispatchEvent(new PointerEvent("pointerdown", at));
				activeWindow.dispatchEvent(new PointerEvent("pointerup", at));
				await rt.wait(2600);
			},
		},
		{
			title: "tut.sp.city.title",
			body: "tut.sp.city.body",
			task: "tut.sp.city.task",
			touch: "tut.sp.city.touch",
			target: (rt) => spMode(rt, "city"),
			check: (rt) => !!spEl(rt)?.querySelector(".opc-3d-to-city.is-active"),
			demo: async (rt) => {
				await openSp(rt);
				spEl(rt)?.querySelector<HTMLElement>(".opc-3d-to-city")?.click();
				await rt.wait(1200);
				spEl(rt)?.querySelector<HTMLElement>(".opc-3d-present")?.click();
				await rt.wait(1200);
				spEl(rt)?.querySelector<HTMLElement>(".opc-3d-present-next")?.click();
				await rt.wait(2200);
			},
		},
		{
			title: "tut.sp.furnished.title",
			body: "tut.sp.furnished.body",
			task: "tut.sp.furnished.task",
			touch: "tut.sp.furnished.touch",
			target: (rt) => spMode(rt, "furnished"),
			check: (rt) => !!spEl(rt)?.querySelector(".opc-3d-to-furnished.is-active"),
			demo: async (rt) => {
				await openSp(rt);
				spEl(rt)?.querySelector<HTMLElement>(".opc-3d-to-furnished")?.click();
				await rt.wait(1200);
				spEl(rt)?.querySelector<HTMLElement>(".opc-3d-present")?.click();
				await rt.wait(1200);
				spEl(rt)?.querySelector<HTMLElement>(".opc-3d-present-next")?.click();
				await rt.wait(2200);
			},
		},
		{
			title: "tut.sp.inside.title",
			body: "tut.sp.inside.body",
			task: "tut.sp.inside.task",
			touch: "tut.sp.inside.touch",
			target: (rt) => spEl(rt)?.querySelector<HTMLElement>(".opc-3d-variant-building") ?? spMode(rt, "furnished"),
			// One place further down the path than the first room.
			check: (rt) => !!spEl(rt)?.querySelector(".opc-3d-to-furnished.is-active") && (spEl(rt)?.querySelectorAll(".opc-3d-crumb").length ?? 0) > 1,
			demo: async (rt) => {
				await openSp(rt);
				spEl(rt)?.querySelector<HTMLElement>(".opc-3d-to-furnished")?.click();
				await rt.wait(1200);
				spEl(rt)?.querySelector<HTMLElement>(".opc-3d-variant-building")?.click();
				await rt.wait(1200);
				if (!spEl(rt)?.querySelector(".opc-3d-nav")) spEl(rt)?.querySelector<HTMLElement>(".opc-3d-nav-toggle")?.click();
				for (let i = 0; i < 2; i++) {
					spEl(rt)?.querySelector<HTMLElement>(".opc-3d-nav-child")?.click();
					await rt.wait(2600);
				}
			},
		},
		{ title: "tut.sp.end.title", body: "tut.sp.end.body" },
	],
};

/** The newest tools and their buttons (2 Jan: he could not find them). Kept up to date with each round. */
const where: TutorialDefinition = {
	id: "where",
	icon: "map-pinned",
	title: "tut.where.title",
	summary: "tut.where.summary",
	modules: ["infinite-paper", "drawing", "reader"],
	board: () => ({ nodes: [], edges: [] }),
	steps: [
		{ title: "tut.where.paper.title", body: "tut.where.paper.body" },
		{ title: "tut.where.lasso.title", body: "tut.where.lasso.body" },
		{ title: "tut.where.reader.title", body: "tut.where.reader.body" },
	],
};

export const EXTENSION_TUTORIALS: readonly TutorialDefinition[] = [where, backups, toc, namedGroups, gridTools, columns, columnsDown, newCards, drawer, reader, infiniteMap, indentTable, infinitePaper, schemaMode, headingStyles, superMarkdown, flash, gridPages, space3d, home];

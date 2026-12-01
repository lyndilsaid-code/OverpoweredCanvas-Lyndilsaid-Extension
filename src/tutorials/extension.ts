/**
 * Tutorials for the features of the Lyndilsaid Extension. They are listed apart from the original
 * Overpowered Canvas tutorials (their own section in the list and in the settings, their own
 * command), so new features are easy to find and to test.
 */
import { backupsHost } from "../modules/backups/api";
import { namedGroupsHost } from "../modules/presentation/named-groups";
import { card, edge, edgesOf, findNode } from "./board";
import { ensureToc, tocCell, tocDragTo, tocEl, tocEnter, tocStored } from "./catalog";
import type { TutorialDefinition, TutorialRuntime } from "./types";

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

/** The name card of the group in the grid of Cells (from the stored arrangement), if it has one. */
const nameCard = (rt: TutorialRuntime) => /"card":"([^"]+)"/.exec(tocStored(rt, "t-cells"))?.[1];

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
			target: (rt) => tocEl(rt)?.querySelector<HTMLElement>(".opc-toc-grip") ?? null,
			enter: (rt) => void cellsGrid(rt),
			check: (rt) => !!nameCard(rt),
			// The same as the menu's "Name this group", for every group of the canvas at once.
			demo: (rt) => void rt.command("named-groups:convert"),
		},
		{
			title: "tut.named.write.title",
			body: "tut.named.write.body",
			task: "tut.named.write.task",
			touch: "tut.named.write.touch",
			target: (rt) => tocEl(rt)?.querySelector<HTMLElement>(".opc-toc-name") ?? null,
			check: (rt) => {
				const id = nameCard(rt);
				const text = id ? findNode(rt.now(), id)?.text : undefined;
				return !!text && text.trim() !== namedGroupsHost.defaultName().trim();
			},
			demo: (rt) => {
				const id = nameCard(rt);
				const node = id ? rt.node(id) : undefined;
				if (node) rt.change(() => node.setData({ ...node.getData(), text: rt.t("tut.named.board.name") }));
			},
		},
		{
			title: "tut.named.level.title",
			body: "tut.named.level.body",
			task: "tut.named.level.task",
			touch: "tut.named.level.touch",
			// The name is a level of the map: Cells → name → Nucleus.
			check: (rt) => {
				const id = nameCard(rt);
				return !!id && !tocEl(rt) && edgesOf(rt.now()).some((e) => e.fromNode === id && e.toNode === "t-nuc");
			},
			demo: (rt) => {
				if (tocEl(rt)) rt.command("presentation:toc");
			},
		},
		{ title: "tut.named.end.title", body: "tut.named.end.body" },
	],
};

export const EXTENSION_TUTORIALS: readonly TutorialDefinition[] = [backups, namedGroups];

/**
 * Tutorials for the features of the Lyndilsaid Extension. They are listed apart from the original
 * Overpowered Canvas tutorials (their own section in the list and in the settings, their own
 * command), so new features are easy to find and to test.
 */
import { backupsHost } from "../modules/backups/api";
import { card, findNode } from "./board";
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

export const EXTENSION_TUTORIALS: readonly TutorialDefinition[] = [backups];

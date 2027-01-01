/**
 * Leaves shown in a floating panel (31 Dec): a real Obsidian view (a canvas, a note, a book) hosted
 * in one of our own elements, outside the workspace's tabs. Obsidian does not list them among its
 * tabs, so the canvas tracker asks here; what is remembered per file (its place, its views) stays
 * the tab's own: a panel never changes it.
 */
import { WorkspaceSplit, type App, type WorkspaceLeaf } from "obsidian";
import { logError } from "./log";

const leaves = new Map<WorkspaceLeaf, HTMLElement>();

export const panelLeaves = (): WorkspaceLeaf[] => [...leaves.keys()];

export const isPanelLeaf = (leaf: unknown): boolean => leaves.has(leaf as WorkspaceLeaf);

/** A canvas shown in a panel, not in a tab. */
export const inPanel = (canvas: { view?: unknown }): boolean => isPanelLeaf((canvas.view as { leaf?: unknown } | undefined)?.leaf);

/** The tab the user is in, also while a panel or a side bar has the focus. */
export const mainLeaf = (app: App): WorkspaceLeaf | null => app.workspace.getMostRecentLeaf();

interface Split {
	containerEl: HTMLElement;
	getRoot(): unknown;
	getContainer(): unknown;
}

/** An empty leaf in `parent`. Throws where Obsidian does not allow it. */
export function openPanelLeaf(app: App, parent: HTMLElement): WorkspaceLeaf {
	const { workspace } = app;
	const root = workspace.rootSplit as unknown as { getContainer?(): unknown };
	const split = new (WorkspaceSplit as unknown as new (ws: unknown, direction: string) => Split)(workspace, "vertical");
	// It counts as part of the main window (its own parents are none).
	split.getRoot = () => root;
	split.getContainer = () => root.getContainer?.() ?? root;
	split.containerEl.addClass("opc-panel-split");
	parent.appendChild(split.containerEl);
	try {
		const leaf = workspace.createLeafInParent(split as unknown as WorkspaceSplit, 0);
		leaves.set(leaf, split.containerEl);
		return leaf;
	} catch (e) {
		split.containerEl.remove();
		throw e;
	}
}

export function closePanelLeaf(app: App, leaf: WorkspaceLeaf): void {
	const el = leaves.get(leaf);
	if (!el) return;
	const { workspace } = app;
	try {
		// The focus goes back to the tab, not to whichever leaf Obsidian finds next.
		const main = mainLeaf(app);
		if ((workspace as unknown as { activeLeaf: unknown }).activeLeaf === leaf && main) workspace.setActiveLeaf(main, { focus: false });
		leaf.detach();
	} catch (e) {
		logError("[overpowered-canvas] panel: closing", e);
	}
	leaves.delete(leaf);
	el.remove();
	panelChanged(app);
}

/** The view in a panel is another one now: who follows the open canvases looks again. */
export const panelChanged = (app: App): void => app.workspace.trigger("layout-change");

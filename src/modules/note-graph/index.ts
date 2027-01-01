import { Notice, TFile } from "obsidian";
import { defineModule } from "../../core/module";
import { buildGraph, readCanvas, readMarkdown, type GraphNote, type NoteGraph, type NoteText } from "./logic";
import { noteGraphHost } from "./api";
import { GraphModal } from "./view";

/** A graph of the vault's notes: linked ones, and ones that say another's title. */
export const noteGraphModule = defineModule({
	id: "note-graph",
	name: "noteGraph.name",
	description: "noteGraph.desc",
	group: "vault",
	defaultEnabled: true,
	defaultSettings: {},

	enable(ctx) {
		const { app, t } = ctx;
		// What each file said when it was last read, so opening the graph again reads only what changed.
		const known = new Map<string, { stamp: string; said: NoteText }>();
		const load = async (mentions: boolean): Promise<NoteGraph> => {
			const files = app.vault.getFiles().filter((f) => f.extension === "canvas" || f.extension === "md");
			const notes: GraphNote[] = [];
			for (let i = 0; i < files.length; i += 40)
				notes.push(
					...(await Promise.all(
						files.slice(i, i + 40).map(async (f) => {
							const stamp = f.stat.mtime ? `${f.stat.mtime} ${f.stat.size}` : "";
							const was = known.get(f.path);
							let said = stamp && was?.stamp === stamp ? was.said : null;
							if (!said) {
								try {
									const text = await app.vault.cachedRead(f);
									said = f.extension === "canvas" ? readCanvas(text) : readMarkdown(text);
									known.set(f.path, { stamp, said });
								} catch {
									said = { links: [], words: [] };
								}
							}
							return { path: f.path, title: f.basename, ...said };
						}),
					)),
				);
			return buildGraph(notes, (link, from) => app.metadataCache.getFirstLinkpathDest(link, from)?.path ?? null, mentions);
		};
		const open = (path?: string) => {
			new GraphModal(app, t, load, path ?? app.workspace.getActiveFile()?.path ?? null, (to) => {
				const file = app.vault.getAbstractFileByPath(to);
				if (file instanceof TFile) void app.workspace.getLeaf(false).openFile(file);
				else new Notice(t("noteGraph.gone"));
			}).open();
		};
		const api = { open };
		noteGraphHost.api = api;
		ctx.addCommand({ id: "open-note-graph", name: t("noteGraph.command"), icon: "waypoints", callback: () => open() });
		ctx.register(() => {
			if (noteGraphHost.api === api) noteGraphHost.api = null;
		});
	},
});

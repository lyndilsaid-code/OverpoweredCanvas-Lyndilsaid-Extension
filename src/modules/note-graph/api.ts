/** What other modules may ask the graph of notes (set while the module is enabled, else null). */
export interface NoteGraphApi {
	/** Opens the graph; `path`: the note it starts from. */
	open(path?: string): void;
}

export const noteGraphHost: { api: NoteGraphApi | null } = { api: null };

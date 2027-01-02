/** The tablet's reader of handwriting, as ink-words wants it: questions go to Android, answers come back by number. */
import type { InkReader } from "../../../src/modules/ink-words/api";

export interface NativeReader {
	readerReady(id: string, lang: string): void;
	readerPrepare(id: string, lang: string): void;
	readerRead(id: string, lang: string, line: string, before: string): void;
}

const waiting = new Map<string, { ok: (text: string) => void; no: (e: Error) => void }>();
let next = 1;

/** What Android answers. */
export function inkRead(id: string, text: string, error: string): void {
	const w = waiting.get(id);
	waiting.delete(id);
	if (error) w?.no(new Error(error));
	else w?.ok(text);
}

const ask = (send: (id: string) => void): Promise<string> =>
	new Promise((ok, no) => {
		const id = String(next++);
		waiting.set(id, { ok, no });
		send(id);
	});

export function makeReader(native: NativeReader, wrote: InkReader["wrote"]): InkReader {
	return {
		ready: async (lang) => (await ask((id) => native.readerReady(id, lang))) === "yes",
		prepare: async (lang) => void (await ask((id) => native.readerPrepare(id, lang))),
		read: (line, lang, before) => ask((id) => native.readerRead(id, lang, JSON.stringify(line), before)),
		...(wrote ? { wrote } : {}),
	};
}

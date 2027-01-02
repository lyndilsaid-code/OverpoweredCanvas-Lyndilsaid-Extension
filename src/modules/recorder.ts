/**
 * Recording from the microphone: the one way for the Super Markdown notes and for the Infinite paper.
 * The sound stays in memory until it is stopped, then `done` gets its bytes and the kind of file.
 */

export type SoundExt = "m4a" | "ogg" | "webm";
export interface Recorder {
	stop(): void;
}

/** What plays on every device comes first. */
const KINDS = ["audio/mp4;codecs=mp4a.40.2", "audio/webm;codecs=opus", "audio/mp4"];

export const soundExt = (type: string): SoundExt => (/mp4|aac|m4a/.test(type) ? "m4a" : /ogg/.test(type) ? "ogg" : "webm");

/** "Recording 2027-01-01 22-30-05.m4a", by the clock of the device. */
export function soundName(ext: SoundExt, at = new Date()): string {
	const two = (n: number) => String(n).padStart(2, "0");
	return `Recording ${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}-${two(at.getMinutes())}-${two(at.getSeconds())}.${ext}`;
}

/** Starts recording; null when there is no microphone, or it may not be used. */
export async function startRecorder(win: Window, done: (data: ArrayBuffer, ext: SoundExt) => void | Promise<void>): Promise<Recorder | null> {
	const media = win.navigator.mediaDevices as MediaDevices | undefined;
	const Rec = (win as unknown as { MediaRecorder?: typeof MediaRecorder }).MediaRecorder;
	if (!media?.getUserMedia || !Rec) return null;
	let stream: MediaStream | null = null;
	try {
		stream = await media.getUserMedia({ audio: true });
		const mimeType = KINDS.find((k) => Rec.isTypeSupported?.(k));
		const rec = new Rec(stream, { audioBitsPerSecond: 64_000, ...(mimeType ? { mimeType } : {}) });
		const chunks: Blob[] = [];
		const tracks = stream.getTracks();
		rec.addEventListener("dataavailable", (e) => e.data.size && chunks.push(e.data));
		rec.addEventListener("stop", () => {
			for (const tr of tracks) tr.stop();
			const type = rec.mimeType || chunks[0]?.type || "audio/webm";
			void new Blob(chunks, { type }).arrayBuffer().then((data) => done(data, soundExt(type)));
		});
		rec.start();
		return { stop: () => rec.state !== "inactive" && rec.stop() };
	} catch {
		for (const tr of stream?.getTracks() ?? []) tr.stop();
		return null;
	}
}

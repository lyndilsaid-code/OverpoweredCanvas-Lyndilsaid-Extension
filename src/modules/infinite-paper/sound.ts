/**
 * Sound on the Infinite paper: one tap records, the sound goes with the attachments and a small
 * microphone on the paper plays it. While it records, each new stroke is marked with its moment, so
 * lassoed handwriting can be listened to from when it was written.
 *
 * A recording goes on over other notes: its strip is on the window, not on a paper.
 */
import { Notice, Platform, setIcon, TFile, type App } from "obsidian";
import type { InkNote, InkSound, Stroke } from "../../data/schema";
import type { I18nKey } from "../../i18n";
import { logError } from "../../core/log";
import { soundName, startRecorder, type Recorder } from "../recorder";
import { clock, SoundMarks } from "./sound-marks";

type Say = (key: I18nKey, vars?: Record<string, string | number>) => string;

interface Running {
	path: string;
	rec: Recorder | null;
	from: number;
	marks: SoundMarks;
	strip: HTMLElement | null;
	timer: number;
	over: () => void;
}
let running: Running | null = null;
let playing: { el: HTMLElement; audio: HTMLAudioElement; url: string; path: string } | null = null;

export const recordingNow = (): string | null => running?.path ?? null;

/** The paper of `path` shows these drawings now. */
export function soundLook(path: string | undefined, page: string, drawings: () => { strokes: Stroke[] }[]): void {
	if (running?.rec && running.path === path) running.marks.look(page, drawings(), (Date.now() - running.from) / 1000);
}

export function stopSound(): void {
	running?.rec?.stop();
}

/** Records for the note `path`; `keep` puts the sign on its paper once the sound is a file. */
export async function recordSound(app: App, t: Say, win: Window, path: string, keep: (file: TFile, sound: InkSound) => Promise<void>, changed: () => void): Promise<void> {
	if (running) return stopSound();
	stopPlaying();
	const marks = new SoundMarks();
	const mine: Running = { path, rec: null, from: Date.now(), marks, strip: null, timer: 0, over: () => undefined };
	running = mine;
	let len = 0;
	const rec = await startRecorder(win, async (data, ext) => {
		mine.over();
		try {
			const file = await app.vault.createBinary(await app.fileManager.getAvailablePathForAttachment(soundName(ext, new Date(mine.from)), path), data);
			await keep(file, { len, ...(Object.keys(marks.said).length ? { said: marks.said } : {}) });
		} catch (e) {
			logError("infinite-paper: sound", e);
			new Notice(t("infinitePaper.sound.lost"));
		}
	});
	if (!rec) {
		running = null;
		new Notice(t("superMd.note.noMic"));
		return changed();
	}
	mine.from = Date.now();
	const body = win.document.body;
	const strip = (mine.strip = body.createDiv({ cls: "opc-sound", attr: { role: "toolbar" } }));
	setIcon(strip.createSpan({ cls: "opc-sound-on" }), "mic");
	const time = strip.createSpan({ cls: "opc-sound-time", text: clock(0) });
	iconButton(strip, "square", t("infinitePaper.sound.stop"), () => stopSound());
	// Now and then: on an e-ink screen every second would be a blink every second.
	mine.timer = win.setInterval(() => time.setText(clock((Date.now() - mine.from) / 1000)), 5000);
	// A tablet gives no sound to an app that is not in front: what there is is kept.
	const away = () => win.document.hidden && Platform.isMobile && stopSound();
	win.document.addEventListener("visibilitychange", away);
	let awake: { release(): Promise<void> } | null = null;
	(win.navigator as unknown as { wakeLock?: { request(kind: "screen"): Promise<{ release(): Promise<void> }> } }).wakeLock?.request("screen").then(
		(l) => (running === mine ? (awake = l) : void l.release()),
		() => undefined,
	);
	mine.rec = { stop: () => ((len = len || Math.max(0.1, Math.round((Date.now() - mine.from) / 100) / 10)), rec.stop()) };
	mine.over = () => {
		len ||= Math.max(0.1, Math.round((Date.now() - mine.from) / 100) / 10);
		win.clearInterval(mine.timer);
		win.document.removeEventListener("visibilitychange", away);
		void awake?.release();
		strip.remove();
		if (running === mine) running = null;
		changed();
	};
	changed();
}

/** Plays a sound in a strip at the bottom, from a moment (s). */
export async function playSound(app: App, t: Say, win: Window, file: TFile | null, note: InkNote, at = 0): Promise<void> {
	stopPlaying();
	if (!(file instanceof TFile)) return void new Notice(t("infinitePaper.sound.gone"));
	const type = { m4a: "audio/mp4", ogg: "audio/ogg" }[file.extension] ?? "audio/webm";
	const url = URL.createObjectURL(new Blob([await app.vault.readBinary(file)], { type }));
	const el = win.document.body.createDiv({ cls: "opc-sound", attr: { role: "toolbar" } });
	const audio = el.createEl("audio");
	playing = { el, audio, url, path: file.path };
	// A sound just recorded does not know how long it is: the note does.
	const len = note.sound?.len ?? 0;
	const play = iconButton(el, "pause", t("infinitePaper.sound.pause"), () => void (audio.paused ? audio.play() : audio.pause()));
	const bar = el.createEl("input", { cls: "opc-sound-bar", type: "range", attr: { min: "0", max: String(len), step: "0.5", "aria-label": t("infinitePaper.sound.where") } });
	const time = el.createSpan({ cls: "opc-sound-time" });
	const speeds = [1, 1.5, 2];
	const speed = iconButton(el, "", t("infinitePaper.sound.speed"), () => {
		audio.playbackRate = speeds[(speeds.indexOf(audio.playbackRate) + 1) % speeds.length]!;
		speed.setText(`${audio.playbackRate}×`);
	});
	speed.setText("1×");
	iconButton(el, "x", t("infinitePaper.sound.close"), stopPlaying);
	let shown = -1;
	const show = (force = false) => {
		const now = Math.floor(audio.currentTime / 2);
		if (now === shown && !force) return;
		shown = now;
		bar.value = String(audio.currentTime);
		time.setText(`${clock(audio.currentTime)} / ${clock(len)}`);
	};
	const state = () => {
		setIcon(play, audio.paused ? "play" : "pause");
		play.setAttribute("aria-label", t(audio.paused ? "infinitePaper.sound.play" : "infinitePaper.sound.pause"));
		show(true);
	};
	for (const e of ["play", "pause", "ended"]) audio.addEventListener(e, state);
	audio.addEventListener("timeupdate", () => show());
	audio.addEventListener("seeked", () => show(true));
	audio.addEventListener("error", () => {
		if (playing?.audio !== audio) return;
		stopPlaying();
		new Notice(t("infinitePaper.sound.broken"));
	});
	bar.addEventListener("change", () => (audio.currentTime = Number(bar.value)));
	audio.src = url;
	if (at > 0) audio.currentTime = at;
	show(true);
	await audio.play().catch(() => state());
}

export function stopPlaying(): void {
	if (!playing) return;
	const { el, audio, url } = playing;
	playing = null;
	audio.pause();
	el.remove();
	URL.revokeObjectURL(url);
}

function iconButton(el: HTMLElement, icon: string, label: string, run: () => void): HTMLElement {
	const b = el.createEl("button", { cls: "clickable-icon opc-paper-button", attr: { "aria-label": label } });
	if (icon) setIcon(b, icon);
	b.addEventListener("click", run);
	return b;
}

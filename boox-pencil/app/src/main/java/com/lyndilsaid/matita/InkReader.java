package com.lyndilsaid.matita;

import android.os.Handler;
import android.os.Looper;

import com.google.android.gms.tasks.Task;
import com.google.mlkit.common.MlKitException;
import com.google.mlkit.common.model.DownloadConditions;
import com.google.mlkit.common.model.RemoteModelManager;
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognition;
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognitionModel;
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognitionModelIdentifier;
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognizer;
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognizerOptions;
import com.google.mlkit.vision.digitalink.recognition.Ink;
import com.google.mlkit.vision.digitalink.recognition.RecognitionContext;
import com.google.mlkit.vision.digitalink.recognition.WritingArea;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashMap;
import java.util.Map;

/**
 * Reads handwriting on the device (Google's ML Kit). The network is used once for each language, to
 * get what it needs to read it; the handwriting itself never leaves the tablet.
 */
final class InkReader {
	/** Answers a question of the page: its number, what it asked for, and what went wrong ("" = nothing). */
	interface Answer {
		void done(String id, String text, String error);
	}

	private static final long READY_MS = 30000, READ_MS = 10000, GET_MS = 180000;
	private final Handler main = new Handler(Looper.getMainLooper());
	private final Map<String, DigitalInkRecognizer> readers = new HashMap<>();
	private final Answer answer;

	InkReader(Answer answer) {
		this.answer = answer;
	}

	private static DigitalInkRecognitionModel model(String lang) throws MlKitException {
		DigitalInkRecognitionModelIdentifier id = DigitalInkRecognitionModelIdentifier.fromLanguageTag(lang);
		if (id == null) throw new IllegalArgumentException("no model for " + lang);
		return DigitalInkRecognitionModel.builder(id).build();
	}

	/** Each question gets one answer, even when the library gives none. */
	private final class Once {
		private final String id;
		private boolean over;
		private final Runnable late = () -> say("", "too long");

		Once(String id, long ms) {
			this.id = id;
			main.postDelayed(late, ms);
		}

		void say(String text, String error) {
			if (over) return;
			over = true;
			main.removeCallbacks(late);
			answer.done(id, text, error);
		}

		<T> void from(Task<T> task, java.util.function.Function<T, String> text) {
			task.addOnSuccessListener(r -> say(text.apply(r), "")).addOnFailureListener(e -> say("", String.valueOf(e)));
		}
	}

	void ready(String id, String lang) {
		// (The library's first answer takes its time.)
		Once once = new Once(id, READY_MS);
		try {
			once.from(RemoteModelManager.getInstance().isModelDownloaded(model(lang)), yes -> yes ? "yes" : "");
		} catch (Exception | LinkageError e) {
			once.say("", String.valueOf(e));
		}
	}

	void prepare(String id, String lang) {
		Once once = new Once(id, GET_MS);
		try {
			once.from(RemoteModelManager.getInstance().download(model(lang), new DownloadConditions.Builder().build()), nothing -> "yes");
		} catch (Exception | LinkageError e) {
			once.say("", String.valueOf(e));
		}
	}

	/** line: {strokes: [[x, y, ...], ...], width, height}; the times are not kept with the strokes. */
	void read(String id, String lang, String line, String before) {
		Once once = new Once(id, READ_MS);
		try {
			JSONObject l = new JSONObject(line);
			JSONArray strokes = l.getJSONArray("strokes");
			Ink.Builder ink = Ink.builder();
			for (int i = 0; i < strokes.length(); i++) {
				JSONArray p = strokes.getJSONArray(i);
				Ink.Stroke.Builder s = Ink.Stroke.builder();
				for (int k = 0; k + 1 < p.length(); k += 2) s.addPoint(Ink.Point.create((float) p.getDouble(k), (float) p.getDouble(k + 1)));
				ink.addStroke(s.build());
			}
			RecognitionContext context = RecognitionContext.builder()
					.setPreContext(before)
					.setWritingArea(new WritingArea((float) l.getDouble("width"), (float) l.getDouble("height")))
					.build();
			DigitalInkRecognizer reader = readers.get(lang);
			if (reader == null) {
				reader = DigitalInkRecognition.getClient(DigitalInkRecognizerOptions.builder(model(lang)).build());
				readers.put(lang, reader);
			}
			once.from(reader.recognize(ink.build(), context), r -> r.getCandidates().isEmpty() ? "" : r.getCandidates().get(0).getText());
		} catch (Exception | LinkageError e) {
			once.say("", String.valueOf(e));
		}
	}
}

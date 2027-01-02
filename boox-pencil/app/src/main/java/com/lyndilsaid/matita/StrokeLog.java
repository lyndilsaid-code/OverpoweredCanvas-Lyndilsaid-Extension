package com.lyndilsaid.matita;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;
import java.util.function.LongFunction;

/**
 * One line for each stroke: who drew it, how late, and in which moment, so that the slow ones can be
 * found among the others. Times are passed in (ms since the tablet started), no Android here.
 *
 * What it can't see is when the ink shows on the panel: only when the pen reached the app and the
 * firmware's reader.
 */
final class StrokeLog {
	/** A stroke is slow past these: the firmware's answer, the age of a position, a halt under a moving pen. */
	static final int ANSWER = 40;
	static final int LATE = 50;
	static final int HALT = 50;
	private static final int WORST = 15;

	private static final class Stroke {
		int number;
		long at;
		long end;
		boolean android;
		boolean firmware;
		/** Our own pencil drew it. */
		boolean own;
		long androidAt;
		long firmwareAt;
		/** Not null: the page draws it, and why. */
		String page;
		int late;
		int halt;
		String moment;
		boolean slow;
		int score;
		String line;
	}

	private final long start;
	private final Consumer<String> events;
	private final LongFunction<String> clock;
	private Stroke now;
	private int count;
	private long lastEnd = -1;
	private long lastMoved = -1;
	private long lastButton = -1;
	private long prevArrival = -1;
	private long prevEvent;
	private final List<Stroke> worst = new ArrayList<>();
	private static final String[] MOMENTS = { "nel primo minuto dall'avvio", "subito dopo aver mosso il foglio", "subito dopo un pulsante", "dopo una pausa di oltre 10 s", "mentre scrivi di seguito" };
	private final int[] total = new int[MOMENTS.length];
	private final int[] slow = new int[MOMENTS.length];

	StrokeLog(long start, Consumer<String> events, LongFunction<String> clock) {
		this.start = start;
		this.events = events;
		this.clock = clock;
	}

	/** The sheet stopped moving under a finger. */
	void moved(long t) {
		lastMoved = t;
	}

	void button(long t) {
		lastButton = t;
	}

	private int momentAt(long t) {
		if (lastMoved >= 0 && t - lastMoved < 2000) return 1;
		if (lastButton >= 0 && t - lastButton < 2000) return 2;
		if (t - start < 60000) return 0;
		if (lastEnd >= 0 && t - lastEnd > 10000) return 3;
		return 4;
	}

	private void open(long t) {
		finish();
		now = new Stroke();
		now.number = ++count;
		now.at = t;
		now.end = t;
		int m = momentAt(t);
		now.moment = MOMENTS[m];
		total[m]++;
		prevArrival = -1;
	}

	/** Android gave the page a press. page: why the page draws this stroke, null when the firmware should. */
	void press(long t, String page) {
		// The other reader may have told of the same stroke just before.
		if (now == null || now.android || t - now.at > 1000) open(t);
		now.android = true;
		now.androidAt = t;
		if (page != null) now.page = page;
	}

	/** The firmware's reader told of a press. */
	void firmware(long t) {
		if (now == null || now.firmware || t - now.at > 1000) open(t);
		now.firmware = true;
		now.firmwareAt = t;
	}

	void own() {
		if (now != null) now.own = true;
	}

	/** The firmware did not take the stroke: the page shows it. */
	void missed() {
		if (now != null) now.page = "il Boox non l'ha preso";
	}

	/** A position arrived at t, made by the pen at made (same clock). Returns the halt it ends, ms. */
	int position(long t, long made) {
		if (now == null) return 0;
		now.end = t;
		now.late = Math.max(now.late, (int) (t - made));
		int halt = 0;
		// A pen held still sends nothing: only what arrived later than it was made is a halt.
		if (prevArrival >= 0) halt = (int) Math.max(0, (t - prevArrival) - (made - prevEvent));
		now.halt = Math.max(now.halt, halt);
		prevArrival = t;
		prevEvent = made;
		return halt;
	}

	/** Ends the stroke, if it has not ended yet, and writes its line. */
	void finish() {
		Stroke s = now;
		if (s == null) return;
		now = null;
		lastEnd = s.end;
		int answer = s.android && s.firmware ? (int) Math.max(0, s.firmwareAt - s.androidAt) : -1;
		List<String> why = new ArrayList<>();
		if (s.page != null) why.add("disegnato dalla pagina: " + s.page);
		if (answer > ANSWER) why.add("il Boox ha risposto tardi");
		if (s.late > LATE) why.add("posizioni arrivate tardi");
		if (s.halt > HALT) why.add("arresto durante il tratto");
		s.slow = !why.isEmpty();
		s.score = Math.max(answer, Math.max(s.late, s.halt)) + (s.page != null ? 100 : 0);
		s.line = "tratto " + s.number + (s.slow ? " LENTO" : " ok") + ", " + (s.page != null ? "pagina" : s.own ? "matita nostra" : s.firmware ? "Boox" : "non si sa chi")
				+ (answer >= 0 ? ", risposta " + answer + " ms" : "") + (s.android ? ", ritardo massimo " + s.late + " ms, arresto massimo " + s.halt + " ms" : "")
				+ ", durata " + (s.end - s.at) + " ms, " + s.moment + (s.slow ? " (" + String.join("; ", why) + ")" : "");
		events.accept(s.line);
		if (!s.slow) return;
		for (int i = 0; i < MOMENTS.length; i++) if (MOMENTS[i].equals(s.moment)) slow[i]++;
		worst.add(s);
		worst.sort((a, b) -> b.score - a.score);
		if (worst.size() > WORST) worst.remove(WORST);
	}

	/** In which moments the slow strokes fall, then the slowest ones with their time. */
	String report() {
		StringBuilder b = new StringBuilder("QUANDO È LENTO (tratti lenti su tutti i tratti)");
		for (int i = 0; i < MOMENTS.length; i++) if (total[i] > 0) b.append("\n- ").append(MOMENTS[i]).append(": ").append(slow[i]).append(" su ").append(total[i]);
		if (count == 0) b.append("\n- nessun tratto ancora");
		if (!worst.isEmpty()) b.append("\n\nI TRATTI PIÙ LENTI");
		for (Stroke s : worst) b.append("\n").append(clock.apply(s.at)).append("  ").append(s.line);
		return b.toString();
	}
}

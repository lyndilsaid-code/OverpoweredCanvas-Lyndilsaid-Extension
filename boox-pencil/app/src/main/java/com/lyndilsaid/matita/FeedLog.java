package com.lyndilsaid.matita;

import java.text.SimpleDateFormat;
import java.util.ArrayDeque;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

/** What each way of drawing cost, kept while the ways are compared, for the log the person shares. */
final class FeedLog {
	private static final class Way {
		int strokes;
		int sends;
		final InkLog.Times lag = new InkLog.Times();
		final InkLog.Times cost = new InkLog.Times();
		final InkLog.Times taken = new InkLog.Times();
		final InkLog.Times[] steps = { new InkLog.Times(), new InkLog.Times(), new InkLog.Times(), new InkLog.Times() };
	}

	private static final String[] STEPS = { "apertura", "copia", "chiusura", "invio" };
	private static final int STALLS = 20;
	/** The moments the pen had to wait, newest last. */
	private final ArrayDeque<String> stalls = new ArrayDeque<>();
	private int stalled;

	private final Map<String, Way> ways = new LinkedHashMap<>();
	private Way way = new Way();

	synchronized void use(String name) {
		way = ways.computeIfAbsent(name, n -> new Way());
	}

	/** lag: from the pen touching the glass to our last command; cost: the commands alone. */
	synchronized void add(boolean up, long lag, long cost) {
		if (up) way.strokes++;
		way.sends++;
		way.lag.add(lag);
		way.cost.add(cost);
	}

	synchronized void steps(long[] micros) {
		for (int i = 0; i < micros.length && i < STEPS.length; i++) way.steps[i].add(micros[i]);
	}

	/** Something took so long that the eye sees it: when, and what. */
	synchronized void stall(String what) {
		stalled++;
		if (stalls.size() == STALLS) stalls.removeFirst();
		stalls.add(new SimpleDateFormat("HH:mm:ss.SSS", Locale.ITALY).format(new Date()) + "  " + what);
	}

	/** From the pen to the moment Android took the picture for the screen. */
	synchronized void taken(long lag) {
		way.taken.add(lag);
	}

	synchronized String text() {
		StringBuilder b = new StringBuilder("\nPROVE\n");
		for (Map.Entry<String, Way> e : ways.entrySet()) {
			Way w = e.getValue();
			if (w.sends == 0) continue;
			b.append(e.getKey()).append(": tratti ").append(w.strokes).append(", invii ").append(w.sends);
			b.append("\n  dalla penna all'ultimo comando: ").append(w.lag);
			b.append("\n  solo i comandi: ").append(w.cost).append('\n');
			if (w.taken.count() > 0) b.append("  dalla penna alla presa in carico dello schermo: ").append(w.taken).append('\n');
			for (int i = 0; i < STEPS.length; i++) {
				if (w.steps[i].count() > 0) b.append("  ").append(STEPS[i]).append(" (in µs, non ms): ").append(w.steps[i]).append('\n');
			}
		}
		if (stalled > 0) {
			b.append("\nBLOCCHI (oltre 80 ms): ").append(stalled).append('\n');
			for (String s : stalls) b.append(s).append('\n');
		}
		return b.toString();
	}
}

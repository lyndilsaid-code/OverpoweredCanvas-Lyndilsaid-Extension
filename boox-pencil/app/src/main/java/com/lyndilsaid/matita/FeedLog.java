package com.lyndilsaid.matita;

import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

/** What each way of drawing cost, kept while the ways are compared, for the log the person shares. */
final class FeedLog {
	private static final class Way {
		int strokes;
		int sends;
		int refused;
		long lines;
		int mostLines;
		final InkLog.Times lag = new InkLog.Times();
		final InkLog.Times cost = new InkLog.Times();
	}

	private final Map<String, Way> ways = new LinkedHashMap<>();
	private Way way = new Way();

	synchronized void use(String name) {
		way = ways.computeIfAbsent(name, n -> new Way());
	}

	/** lag: from the pen touching the glass to our last command; cost: the commands alone. */
	synchronized void add(boolean up, int lines, int reports, long lag, long cost, boolean taken) {
		if (up) way.strokes++;
		way.sends++;
		if (!taken) way.refused++;
		way.lines += lines;
		way.mostLines = Math.max(way.mostLines, lines);
		way.lag.add(lag);
		way.cost.add(cost);
	}

	synchronized String text() {
		StringBuilder b = new StringBuilder("\nPROVE\n");
		for (Map.Entry<String, Way> e : ways.entrySet()) {
			Way w = e.getValue();
			if (w.sends == 0) continue;
			b.append(e.getKey()).append(": tratti ").append(w.strokes).append(", invii ").append(w.sends)
					.append(", rifiutati ").append(w.refused);
			if (w.lines > 0) {
				b.append(String.format(Locale.ITALIAN, ", lineette per invio %.1f (massimo %d)", (float) w.lines / w.sends, w.mostLines));
			}
			b.append("\n  dalla penna all'ultimo comando: ").append(w.lag);
			b.append("\n  solo i comandi: ").append(w.cost).append('\n');
		}
		return b.toString();
	}
}

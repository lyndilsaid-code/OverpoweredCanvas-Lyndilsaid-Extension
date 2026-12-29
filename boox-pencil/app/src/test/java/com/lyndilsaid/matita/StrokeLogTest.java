package com.lyndilsaid.matita;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

public class StrokeLogTest {
	private final List<String> lines = new ArrayList<>();
	private final StrokeLog log = new StrokeLog(0, lines::add, t -> "t" + t);

	/** A stroke of ten positions, 10 ms apart, from t. */
	private void write(long t, long answer) {
		log.press(t, null);
		log.firmware(t + answer);
		for (int i = 1; i <= 10; i++) log.position(t + i * 10 + 3, t + i * 10);
		log.finish();
	}

	@Test
	public void bothReadersMakeOneStroke() {
		write(100000, 8);
		// The firmware may be first.
		log.firmware(101000);
		log.press(101004, null);
		log.finish();
		assertEquals(2, lines.size());
		assertTrue(lines.get(0), lines.get(0).contains("tratto 1 ok, Boox, risposta 8 ms"));
	}

	@Test
	public void aStrokeRightAfterAnotherIsItsOwn() {
		log.press(100000, null);
		log.firmware(100005);
		log.press(100100, null);
		log.firmware(100105);
		log.finish();
		assertEquals(2, lines.size());
	}

	@Test
	public void aPenHeldStillIsNoHalt() {
		log.press(100000, null);
		log.firmware(100005);
		log.position(100013, 100010);
		log.position(100813, 100810);
		log.finish();
		assertTrue(lines.get(0), lines.get(0).contains(" ok"));
	}

	@Test
	public void aHaltUnderAMovingPenIsSlow() {
		log.press(100000, null);
		log.firmware(100005);
		log.position(100013, 100010);
		assertEquals(90, log.position(100123, 100030));
		log.finish();
		assertTrue(lines.get(0), lines.get(0).contains("LENTO") && lines.get(0).contains("arresto durante il tratto"));
	}

	@Test
	public void tellsInWhichMomentsItIsSlow() {
		write(5000, 90);
		write(100000, 5);
		log.moved(101000);
		log.press(101500, "un dito muoveva il foglio");
		log.finish();
		write(104000, 5);
		String r = log.report();
		assertTrue(r, r.contains("nel primo minuto dall'avvio: 1 su 1"));
		assertTrue(r, r.contains("subito dopo aver mosso il foglio: 1 su 1"));
		assertTrue(r, r.contains("mentre scrivi di seguito: 0 su 1"));
		assertTrue(r, r.contains("t5000  tratto 1 LENTO"));
		assertFalse(r, r.contains("t104000"));
	}
}

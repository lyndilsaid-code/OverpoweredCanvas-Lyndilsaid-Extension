package com.lyndilsaid.matita;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.AtomicFile;
import android.util.Base64;
import android.util.Log;

import org.json.JSONArray;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/** The app's own notes, and the notes of the Obsidian vault the person chose. */
final class NoteFiles {
	/** No note is near this; a film chosen by mistake is. */
	private static final int LARGEST = 64 << 20;
	private final ContentResolver resolver;
	private final File folder;

	NoteFiles(Context context) {
		resolver = context.getContentResolver();
		folder = new File(context.getFilesDir(), "notes");
		if (!folder.isDirectory() && !folder.mkdirs()) Log.w(PaperActivity.TAG, "no folder");
	}

	/** Names come from the page: only plain ones, inside the folder. */
	private AtomicFile file(String id) {
		if (!id.matches("[a-z0-9]+\\.(canvas|json)")) throw new IllegalArgumentException(id);
		return new AtomicFile(new File(folder, id));
	}

	String list() {
		flush();
		JSONArray out = new JSONArray();
		String[] names = folder.list();
		if (names != null) for (String n : names) if (n.matches("[a-z0-9]+\\.(canvas|json)")) out.put(n);
		return out.toString();
	}

	/** Told when a note could not be written. */
	Runnable onFailed = () -> {};
	/** Writing waits for the tablet's storage, up to a third of a second: not under the pen. */
	private final ExecutorService writer = Executors.newSingleThreadExecutor();
	private final Map<String, String> waiting = new ConcurrentHashMap<>();

	/** Takes the text and writes it soon after; reading gives it back at once. */
	boolean write(String id, String text) {
		file(id);
		waiting.put(id, text);
		writer.execute(() -> {
			boolean done;
			synchronized (this) {
				String last = waiting.get(id);
				// A later text was written already, or the note is gone.
				if (last == null) return;
				done = writeNow(id, last);
				waiting.remove(id, last);
			}
			if (!done) onFailed.run();
		});
		return true;
	}

	/** Waits until all is written (the app may be closed after). */
	void flush() {
		try {
			writer.submit(() -> {}).get(3, TimeUnit.SECONDS);
		} catch (InterruptedException | ExecutionException | TimeoutException e) {
			Log.w(PaperActivity.TAG, "flush", e);
		}
	}

	String read(String id) {
		String last = waiting.get(id);
		return last != null ? last : readNow(id);
	}

	private synchronized String readNow(String id) {
		try {
			return new String(file(id).readFully(), StandardCharsets.UTF_8);
		} catch (IOException | RuntimeException e) {
			return "";
		}
	}

	private synchronized boolean writeNow(String id, String text) {
		AtomicFile f = null;
		FileOutputStream out = null;
		try {
			f = file(id);
			out = f.startWrite();
			out.write(text.getBytes(StandardCharsets.UTF_8));
			f.finishWrite(out);
			return true;
		} catch (IOException | RuntimeException e) {
			Log.w(PaperActivity.TAG, "write", e);
			if (out != null) f.failWrite(out);
			return false;
		}
	}

	synchronized void remove(String id) {
		waiting.remove(id);
		file(id).delete();
	}

	/** Keeps the right to read and write a chosen file after a restart. */
	boolean keep(Uri uri) {
		try {
			resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
			return true;
		} catch (RuntimeException e) {
			Log.w(PaperActivity.TAG, "keep", e);
			return false;
		}
	}

	String nameOf(Uri uri) {
		try (Cursor c = resolver.query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
			if (c != null && c.moveToFirst() && c.getString(0) != null) return c.getString(0);
		} catch (RuntimeException e) {
			Log.w(PaperActivity.TAG, "name", e);
		}
		String last = uri.getLastPathSegment();
		return last == null ? "Note.canvas" : last.substring(last.lastIndexOf('/') + 1);
	}

	/** null when it cannot be read. */
	String readLink(Uri uri) {
		try (InputStream in = resolver.openInputStream(uri)) {
			if (in == null) return null;
			ByteArrayOutputStream out = new ByteArrayOutputStream();
			byte[] part = new byte[1 << 16];
			for (int n; (n = in.read(part)) > 0; ) {
				out.write(part, 0, n);
				if (out.size() > LARGEST) return null;
			}
			return new String(out.toByteArray(), StandardCharsets.UTF_8);
		} catch (IOException | RuntimeException e) {
			Log.w(PaperActivity.TAG, "read link", e);
			return null;
		}
	}

	/** Writes and reads it again: true only when the note is there whole. */
	boolean writeLink(Uri uri, String text) {
		try (OutputStream out = resolver.openOutputStream(uri, "wt")) {
			if (out == null) return false;
			out.write(text.getBytes(StandardCharsets.UTF_8));
		} catch (IOException | RuntimeException e) {
			Log.w(PaperActivity.TAG, "write link", e);
			return false;
		}
		return text.equals(readLink(uri));
	}

	/** Hands a copy to another app, through the app's own ShareProvider. */
	void share(Activity activity, String name, String base64, String mime) {
		share(activity, name, Base64.decode(base64, Base64.DEFAULT), mime);
	}

	static void share(Activity activity, String name, byte[] bytes, String mime) {
		try {
			String clean = name.replaceAll("[\\\\/:*?\"<>|]", " ").trim();
			File dir = new File(activity.getCacheDir(), "share");
			if (!dir.isDirectory() && !dir.mkdirs()) return;
			File file = new File(dir, clean.isEmpty() || clean.startsWith(".") ? "note.canvas" : clean);
			try (FileOutputStream out = new FileOutputStream(file)) {
				out.write(bytes);
			}
			Uri uri = ShareProvider.uriOf(file.getName());
			Intent send = new Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
			send.setClipData(android.content.ClipData.newRawUri(name, uri));
			activity.startActivity(Intent.createChooser(send, name));
		} catch (IOException | RuntimeException e) {
			Log.w(PaperActivity.TAG, "share", e);
		}
	}
}

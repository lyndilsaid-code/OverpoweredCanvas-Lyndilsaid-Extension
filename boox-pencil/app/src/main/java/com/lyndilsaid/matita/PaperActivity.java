package com.lyndilsaid.matita;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Parcelable;
import android.util.Log;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The sheets: a page (assets/web, built from boox-pencil/web) with the plugin's own Infinite paper,
 * and over it a clear view on which the Boox draws its fast ink.
 */
public class PaperActivity extends Activity {
	static final String TAG = "Fogli";
	private static final int PICK = 1;
	private static final int SAVE = 2;
	private static final int BOOKS = 3;
	/** The page asks for its own files here (web/src/files.ts, FILE_URL): they are read from the app's folder. */
	private static final String FILES_HOST = "app.files";

	private WebView web;
	private PaperInk ink;
	private NoteFiles files;
	private boolean ready;
	/** Handed over by another app before the page was there. */
	private Uri waiting;

	@Override
	protected void onCreate(Bundle state) {
		super.onCreate(state);
		files = new NoteFiles(this);
		files.onFailed = () -> runOnUiThread(() -> call("unsaved"));
		// Over a cable only, for the checks on an emulator.
		if (Build.HARDWARE.contains("ranchu")) WebView.setWebContentsDebuggingEnabled(true);
		web = new WebView(this);
		web.setBackgroundColor(Color.WHITE);
		web.setOverScrollMode(View.OVER_SCROLL_NEVER);
		web.setVerticalScrollBarEnabled(false);
		WebSettings s = web.getSettings();
		s.setJavaScriptEnabled(true);
		s.setDomStorageEnabled(true);
		// Everything the page needs is in the app.
		s.setBlockNetworkLoads(true);
		s.setTextZoom(100);
		web.setWebChromeClient(new WebChromeClient() {
			@Override
			public boolean onConsoleMessage(ConsoleMessage m) {
				Log.println(m.messageLevel() == ConsoleMessage.MessageLevel.ERROR ? Log.WARN : Log.INFO, TAG, m.message() + " @" + m.lineNumber());
				return true;
			}

			@Override
			public void onPermissionRequest(PermissionRequest r) {
				String[] mic = { PermissionRequest.RESOURCE_AUDIO_CAPTURE };
				if (!Arrays.equals(mic, r.getResources())) r.deny();
				else if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) r.grant(mic);
				else {
					if (micAsked != null) micAsked.deny();
					micAsked = r;
					requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, MIC);
				}
			}
		});
		web.setWebViewClient(new WebViewClient() {
			@Override
			public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
				return true;
			}

			@Override
			public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
				if (!FILES_HOST.equals(r.getUrl().getHost())) return null;
				String id = String.valueOf(r.getUrl().getLastPathSegment());
				InputStream in = files.open(id);
				Map<String, String> allow = Collections.singletonMap("Access-Control-Allow-Origin", "*");
				if (in == null) return new WebResourceResponse("text/plain", "utf-8", 404, "Not there", allow, new ByteArrayInputStream(new byte[0]));
				return new WebResourceResponse("application/octet-stream", null, 200, "OK", allow, in);
			}

			@Override
			public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
				// Out of memory: the page starts again (what was drawn is saved as it is drawn).
				recreate();
				return true;
			}
		});
		View over = new View(this);
		FrameLayout root = new FrameLayout(this);
		root.setFitsSystemWindows(true);
		root.addView(web);
		root.addView(over);
		PencilLayer layer = PencilLayer.works() ? new PencilLayer(this) : null;
		if (layer != null) root.addView(layer);
		setContentView(root);
		ink = new PaperInk(this, over, web, layer, getIntent().getBooleanExtra("boox", false), () -> call("show"));
		web.setOnTouchListener((v, e) -> ink.onTouch(e));
		web.setOnHoverListener((v, e) -> {
			ink.onHover(e);
			return false;
		});
		web.addJavascriptInterface(new WebBridge(this, files, ink, new InkReader((id, text, error) -> call("inkRead", id, text, error))), "Native");
		web.loadUrl("file:///android_asset/web/index.html");
		if (state == null) receive(getIntent());
	}

	/** The page is ready for what another app handed over. */
	void onReady() {
		ready = true;
		if (waiting != null) open(waiting);
		waiting = null;
	}

	@Override
	protected void onNewIntent(Intent intent) {
		super.onNewIntent(intent);
		receive(intent);
	}

	private void receive(Intent intent) {
		Uri uri = null;
		if (Intent.ACTION_VIEW.equals(intent.getAction())) uri = intent.getData();
		if (Intent.ACTION_SEND.equals(intent.getAction())) {
			Parcelable p = intent.getParcelableExtra(Intent.EXTRA_STREAM);
			if (p instanceof Uri) uri = (Uri) p;
		}
		if (uri == null) return;
		if (ready) open(uri);
		else waiting = uri;
	}

	void pick() {
		start(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), PICK);
	}

	private static final int MIC = 41;
	/** The page waits for the person's answer about the microphone. */
	private PermissionRequest micAsked;

	@Override
	public void onRequestPermissionsResult(int code, String[] names, int[] results) {
		super.onRequestPermissionsResult(code, names, results);
		PermissionRequest r = micAsked;
		if (code != MIC || r == null) return;
		micAsked = null;
		if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) r.grant(new String[] { PermissionRequest.RESOURCE_AUDIO_CAPTURE });
		else r.deny();
	}

	/** While a recording goes on the screen stays on: a sleeping app gets no sound. */
	void awake(boolean on) {
		if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
		else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
	}

	private String shelf = "";

	void pickBooks(String folder) {
		shelf = folder;
		start(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").putExtra(Intent.EXTRA_MIME_TYPES, new String[] { "application/pdf", "application/epub+zip", "application/octet-stream", "text/markdown", "text/plain" }).putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true), BOOKS);
	}

	/** Copies them in, which takes a while for large ones, and tells the page. */
	private void takeBooks(List<Uri> uris, String folder) {
		copier.execute(() -> {
			JSONArray made = new JSONArray();
			for (Uri uri : uris) {
				String id = files.copyBook(uri);
				String name = files.nameOf(uri);
				String end = id.replaceAll("^.*\\.", ".");
				if (!name.toLowerCase(Locale.ROOT).endsWith(end)) name += end;
				// (Map.of came with Android 11.)
				Map<String, String> one = new HashMap<>();
				one.put("id", id);
				one.put("name", name);
				made.put(new JSONObject(one));
			}
			runOnUiThread(() -> call("books", folder, made.toString()));
		});
	}

	private final ExecutorService copier = Executors.newSingleThreadExecutor();
	private String toSave = "";

	void saveAs(String name, String text) {
		toSave = text;
		// A type Android does not know, or it would add an ending of its own to the name.
		start(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE, name), SAVE);
	}

	private void start(Intent intent, int code) {
		try {
			startActivityForResult(intent, code);
		} catch (RuntimeException e) {
			Log.w(TAG, "no file chooser", e);
			call("failed");
		}
	}

	@Override
	protected void onActivityResult(int code, int result, Intent data) {
		super.onActivityResult(code, result, data);
		Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
		if (code == PICK && uri != null) open(uri);
		if (code == BOOKS && result == RESULT_OK && data != null) {
			List<Uri> uris = new ArrayList<>();
			ClipData many = data.getClipData();
			for (int i = 0; many != null && i < many.getItemCount(); i++) uris.add(many.getItemAt(i).getUri());
			if (uris.isEmpty() && uri != null) uris.add(uri);
			takeBooks(uris, shelf);
		}
		if (code == SAVE) {
			if (uri == null) call("saved", "", "");
			else if (files.keep(uri) && files.writeLink(uri, toSave)) call("saved", uri.toString(), files.nameOf(uri));
			else call("failed");
			toSave = "";
		}
	}

	private void open(Uri uri) {
		if (files.bookKind(uri) != null) {
			takeBooks(Collections.singletonList(uri), "");
			return;
		}
		String text = files.readLink(uri);
		if (text != null && (files.nameOf(uri).endsWith(".highlights.json") || files.nameOf(uri).endsWith(".notes.json"))) {
			call("highlights", files.nameOf(uri), text);
			return;
		}
		if (text == null) {
			call("unreadable");
			return;
		}
		// Another app may lend a file only for now: then it is a copy, not linked to it.
		call("picked", files.keep(uri) ? uri.toString() : "", files.nameOf(uri), text);
	}

	private void call(String what, String... args) {
		StringBuilder js = new StringBuilder("window.appHost&&appHost.").append(what).append('(');
		for (int i = 0; i < args.length; i++) js.append(i > 0 ? "," : "").append(JSONObject.quote(args[i]));
		web.evaluateJavascript(js.append(')').toString(), null);
	}

	@Override
	public void onBackPressed() {
		web.evaluateJavascript("!!(window.appHost&&appHost.back())", done -> {
			if (!"true".equals(done)) moveTaskToBack(true);
		});
	}

	@Override
	protected void onPause() {
		ink.sleep(true);
		call("pause");
		super.onPause();
	}

	@Override
	protected void onStop() {
		super.onStop();
		files.flush();
	}

	@Override
	protected void onResume() {
		super.onResume();
		ink.sleep(false);
	}

	@Override
	public void onWindowFocusChanged(boolean has) {
		super.onWindowFocusChanged(has);
		// The Boox's own panels come over the app without pausing it.
		ink.sleep(!has);
	}

	@Override
	protected void onDestroy() {
		ink.close();
		copier.shutdown();
		web.destroy();
		super.onDestroy();
	}
}

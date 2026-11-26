package app.chatbox.web;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.ProgressBar;

/**
 * ChatBox for Android: a thin, hardened WebView shell around the same web app
 * the browser uses, so every device stays in sync without a second codebase.
 */
public class MainActivity extends Activity {

    private static final String START_URL = "https://chatbox.dpdns.org/chat.html";
    private static final String APP_HOST = "chatbox.dpdns.org";
    private static final int FILE_CHOOSER_REQUEST = 1001;
    private static final int PERMISSION_REQUEST = 1002;

    /* Hosts the app itself talks to. The old build only knew the retired Firebase
       host, so the canonical site's own redirect looked "external" and every tap
       on the icon ended in the system browser. Sign-in also leaves the app host
       (Clerk's frontend API, then Google), so those stay inside the WebView too. */
    private static final String[] IN_APP_HOSTS = {
            APP_HOST,
            "clerk.chatbox.dpdns.org",
            "accounts.google.com",
            "google.com",
            "gstatic.com",
            "googleapis.com",
    };

    private static boolean staysInApp(Uri url) {
        String host = url == null ? null : url.getHost();
        if (host == null) return false;
        for (String allowed : IN_APP_HOSTS) {
            if (host.equals(allowed) || host.endsWith("." + allowed)) return true;
        }
        // Clerk's frontend API is a per-instance subdomain (…clerk.accounts.dev).
        return host.endsWith(".clerk.accounts.dev");
    }

    private WebView webView;
    private ProgressBar progressBar;
    private ValueCallback<Uri[]> fileCallback;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#0b0f1a"));

        webView = new WebView(this);
        webView.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        webView.setBackgroundColor(Color.parseColor("#0b0f1a"));

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        /* Google refuses OAuth in an embedded WebView by looking for the "wv"
           token, and sign-in is the one flow the app cannot hand to the browser
           (the session would land in the browser's cookie jar, not this one).
           Present the plain Chrome UA the same engine already reports, plus an
           app marker so the site can tell the client apart. */
        settings.setUserAgentString(
                settings.getUserAgentString().replace("; wv", "") + " ChatBoxApp/1.1");
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);

        webView.setWebViewClient(new ChatWebViewClient(this));

        webView.setWebChromeClient(new ChatWebChromeClient(this));

        progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progressBar.setLayoutParams(new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 6));
        progressBar.setMax(100);
        progressBar.setProgressTintList(android.content.res.ColorStateList.valueOf(Color.parseColor("#c6ff4f")));
        progressBar.setVisibility(View.GONE);

        root.addView(webView);
        root.addView(progressBar);
        setContentView(root);

        requestAppPermissions();

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            loadStartUrl();
        }
    }

    /** Opens a shared ChatBox link when the app was launched with one. */
    private void loadStartUrl() {
        Uri deepLink = getIntent() != null ? getIntent().getData() : null;
        webView.loadUrl(deepLink != null && APP_HOST.equals(deepLink.getHost())
                ? deepLink.toString() : START_URL);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        Uri deepLink = intent != null ? intent.getData() : null;
        if (deepLink != null && APP_HOST.equals(deepLink.getHost())) {
            webView.loadUrl(deepLink.toString());
        }
    }

    private void requestAppPermissions() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        String[] wanted = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? new String[]{Manifest.permission.RECORD_AUDIO, Manifest.permission.POST_NOTIFICATIONS}
                : new String[]{Manifest.permission.RECORD_AUDIO};
        java.util.List<String> missing = new java.util.ArrayList<>();
        for (String permission : wanted) {
            if (checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) missing.add(permission);
        }
        if (!missing.isEmpty()) {
            requestPermissions(missing.toArray(new String[0]), PERMISSION_REQUEST);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode != FILE_CHOOSER_REQUEST) {
            super.onActivityResult(requestCode, resultCode, data);
            return;
        }
        if (fileCallback == null) return;

        Uri[] result = null;
        if (resultCode == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                int count = data.getClipData().getItemCount();
                result = new Uri[count];
                for (int i = 0; i < count; i += 1) {
                    result[i] = data.getClipData().getItemAt(i).getUri();
                }
            } else if (data.getData() != null) {
                result = new Uri[]{data.getData()};
            }
        }
        fileCallback.onReceiveValue(result);
        fileCallback = null;
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        webView.saveState(outState);
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK && webView.canGoBack()) {
            webView.goBack();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onPause() {
        super.onPause();
        webView.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        webView.onResume();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.loadUrl("about:blank");
            webView.destroy();
        }
        super.onDestroy();
    }

    /** Keeps the app, its sign-in and its redirects inside the WebView.

        Declared static with an explicit host reference: the dexer shipped in
        build-tools 34 (R8 8.2) throws an internal NullPointerException on a
        non-static inner class that extends WebViewClient, which made the
        Gradle-free build fail at the dex step. */
    private static class ChatWebViewClient extends WebViewClient {
        private final MainActivity host;

        ChatWebViewClient(MainActivity host) {
            this.host = host;
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return route(request.getUrl());
        }

        @Override
        @SuppressWarnings("deprecated")
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            return route(Uri.parse(url));
        }

        private boolean route(Uri url) {
            if (staysInApp(url)) return false;
            String scheme = url.getScheme();
            if ("http".equals(scheme) || "https".equals(scheme)) {
                try {
                    host.startActivity(new Intent(Intent.ACTION_VIEW, url));
                } catch (Exception ignored) {
                    // No browser installed: keep the URL inside the app instead.
                    return false;
                }
                return true;
            }
            // mailto:, tel:, intent: and friends belong to the system.
            try {
                host.startActivity(new Intent(Intent.ACTION_VIEW, url));
            } catch (Exception ignored) { /* nothing can handle it */ }
            return true;
        }
    }

    /** Grants mic/camera to the ChatBox origin only, and wires file picking + progress. */
    private static class ChatWebChromeClient extends WebChromeClient {
        private final MainActivity host;

        ChatWebChromeClient(MainActivity host) {
            this.host = host;
        }

        @Override
        public void onPermissionRequest(final PermissionRequest request) {
            Uri origin = Uri.parse(request.getOrigin().toString());
            if (APP_HOST.equals(origin.getHost())) request.grant(request.getResources());
            else request.deny();
        }

        /* window.open(target=_blank) has nowhere to go in a single-window app:
           open it here so a shared link never leaves ChatBox. */
        @Override
        public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture,
                                      android.os.Message resultMsg) {
            WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
            transport.setWebView(view);
            resultMsg.sendToTarget();
            return true;
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                         FileChooserParams params) {
            if (host.fileCallback != null) host.fileCallback.onReceiveValue(null);
            host.fileCallback = callback;
            Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            String[] accept = params.getAcceptTypes();
            intent.setType(accept != null && accept.length > 0 && !accept[0].isEmpty() ? accept[0] : "*/*");
            intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,
                    params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
            try {
                host.startActivityForResult(Intent.createChooser(intent, "Choose a file"), FILE_CHOOSER_REQUEST);
                return true;
            } catch (Exception e) {
                host.fileCallback = null;
                return false;
            }
        }

        @Override
        public void onProgressChanged(WebView view, int progress) {
            if (progress < 100) {
                host.progressBar.setVisibility(View.VISIBLE);
                host.progressBar.setProgress(progress);
            } else {
                host.progressBar.setVisibility(View.GONE);
            }
        }
    }
}

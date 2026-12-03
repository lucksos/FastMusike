package app.musike.android;

import android.Manifest;
import android.app.Activity;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.animation.AlphaAnimation;
import android.view.animation.Animation;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import app.musike.android.shazam.ShazamClient;
import java.util.ArrayList;
import java.util.List;

/**
 * The small card the Quick Settings tile opens over whatever is on screen: listens, then shows the song with
 * Play and Save to playlist. Plain Android views, so it appears at once without starting the app's WebView.
 * Being on screen is what lets Android hand the microphone to the listening service; closing the card early
 * keeps it listening, and the result then arrives as a notification.
 */
public class IdentifyActivity extends Activity implements IdentifyService.Listener {

    private static final int ACCENT = 0xFFC3EC52;
    private static final int INK = 0xFF0B0C0F;
    private static final int CARD = 0xFF17181D;
    private static final int TEXT = 0xFFF2F3F5;
    private static final int TEXT_2 = 0xFFA4A7B0;
    private static final int REQUEST_PERMISSIONS = 1;

    private final Handler main = new Handler(Looper.getMainLooper());
    private boolean resumed;
    private LinearLayout card;
    private ImageView cover;
    private TextView title;
    private TextView subtitle;
    private View pulse;
    private LinearLayout buttons;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        build();
        if (IdentifyService.hasMicPermission(this)) start();
        else askPermissions();
    }

    private void askPermissions() {
        List<String> wanted = new ArrayList<>();
        wanted.add(Manifest.permission.RECORD_AUDIO);
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            wanted.add(Manifest.permission.POST_NOTIFICATIONS);
        }
        requestPermissions(wanted.toArray(new String[0]), REQUEST_PERMISSIONS);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (IdentifyService.hasMicPermission(this)) start();
        else showMessage(getString(R.string.identify_no_permission), null, false);
    }

    private void start() {
        showListening(getString(R.string.identify_listening));
        Intent intent = new Intent(this, IdentifyService.class).setAction(IdentifyService.ACTION_START);
        try {
            if (Build.VERSION.SDK_INT >= 26) startForegroundService(intent);
            else startService(intent);
        } catch (RuntimeException e) {
            showMessage(getString(R.string.identify_error), null, true);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        IdentifyService.listeners.add(this);
    }

    @Override
    protected void onPause() {
        resumed = false;
        IdentifyService.listeners.remove(this);
        super.onPause();
    }

    @Override
    public boolean onState(String state, ShazamClient.Match match) {
        if (!resumed) return false;
        main.post(() -> {
            switch (state) {
                case "listening":
                    showListening(getString(R.string.identify_listening));
                    break;
                case "trying":
                    showListening(getString(R.string.identify_trying));
                    break;
                case "matched":
                    showMatch(match);
                    break;
                case "nomatch":
                    showMessage(getString(R.string.identify_no_match), getString(R.string.identify_no_match_body), true);
                    break;
                case "permission":
                    showMessage(getString(R.string.identify_no_permission), null, false);
                    break;
                case "cancelled":
                    finish();
                    break;
                default:
                    showMessage(getString(R.string.identify_error), null, true);
            }
        });
        return true;
    }

    // ---- Views --------------------------------------------------------------------------------------------------

    private int dp(float v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    private void build() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0x66000000);
        // A tap outside closes the card; listening goes on, and the result comes as a notification.
        root.setOnClickListener(v -> finish());

        card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(20), dp(20), dp(20), dp(16));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(CARD);
        bg.setCornerRadius(dp(24));
        card.setBackground(bg);
        card.setClickable(true);
        card.setElevation(dp(8));

        LinearLayout head = new LinearLayout(this);
        head.setOrientation(LinearLayout.HORIZONTAL);
        head.setGravity(Gravity.CENTER_VERTICAL);

        FrameLayout art = new FrameLayout(this);
        GradientDrawable artBg = new GradientDrawable();
        artBg.setColor(0xFF24262D);
        artBg.setCornerRadius(dp(14));
        art.setBackground(artBg);
        art.setClipToOutline(true);
        cover = new ImageView(this);
        cover.setScaleType(ImageView.ScaleType.CENTER_CROP);
        cover.setVisibility(View.GONE);
        art.addView(cover, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        pulse = new View(this);
        GradientDrawable dot = new GradientDrawable();
        dot.setShape(GradientDrawable.OVAL);
        dot.setColor(ACCENT);
        pulse.setBackground(dot);
        FrameLayout.LayoutParams dotLp = new FrameLayout.LayoutParams(dp(22), dp(22), Gravity.CENTER);
        art.addView(pulse, dotLp);
        head.addView(art, new LinearLayout.LayoutParams(dp(64), dp(64)));

        LinearLayout texts = new LinearLayout(this);
        texts.setOrientation(LinearLayout.VERTICAL);
        texts.setPadding(dp(14), 0, 0, 0);
        title = new TextView(this);
        title.setTextColor(TEXT);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setMaxLines(2);
        title.setEllipsize(TextUtils.TruncateAt.END);
        subtitle = new TextView(this);
        subtitle.setTextColor(TEXT_2);
        subtitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        subtitle.setMaxLines(2);
        subtitle.setEllipsize(TextUtils.TruncateAt.END);
        texts.addView(title);
        texts.addView(subtitle);
        head.addView(texts, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        card.addView(head);

        buttons = new LinearLayout(this);
        buttons.setOrientation(LinearLayout.HORIZONTAL);
        buttons.setGravity(Gravity.END);
        LinearLayout.LayoutParams bLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        bLp.topMargin = dp(16);
        card.addView(buttons, bLp);

        FrameLayout.LayoutParams cardLp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM);
        cardLp.setMargins(dp(12), 0, dp(12), dp(24));
        root.addView(card, cardLp);
        setContentView(root);
    }

    private Button button(String text, boolean primary, View.OnClickListener onClick) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setTextColor(primary ? INK : TEXT);
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(22));
        if (primary) bg.setColor(ACCENT);
        else {
            bg.setColor(Color.TRANSPARENT);
            bg.setStroke(dp(1), 0x33FFFFFF);
        }
        b.setBackground(bg);
        b.setStateListAnimator(null);
        b.setMinHeight(dp(44));
        b.setMinimumHeight(dp(44));
        b.setPadding(dp(18), 0, dp(18), 0);
        b.setOnClickListener(onClick);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(44));
        lp.leftMargin = dp(8);
        b.setLayoutParams(lp);
        return b;
    }

    private void showListening(String text) {
        title.setText(text);
        subtitle.setText(R.string.identify_listening_body);
        cover.setVisibility(View.GONE);
        pulse.setVisibility(View.VISIBLE);
        if (pulse.getAnimation() == null) {
            AlphaAnimation a = new AlphaAnimation(1f, 0.25f);
            a.setDuration(700);
            a.setRepeatMode(Animation.REVERSE);
            a.setRepeatCount(Animation.INFINITE);
            pulse.startAnimation(a);
        }
        buttons.removeAllViews();
        buttons.addView(button(getString(R.string.identify_cancel), false, v -> {
            startService(new Intent(this, IdentifyService.class).setAction(IdentifyService.ACTION_CANCEL));
            finish();
        }));
    }

    private void stopPulse() {
        pulse.clearAnimation();
        pulse.setVisibility(View.GONE);
    }

    private void showMessage(String text, String detail, boolean retry) {
        stopPulse();
        title.setText(text);
        subtitle.setText(detail == null ? "" : detail);
        subtitle.setVisibility(detail == null ? View.GONE : View.VISIBLE);
        buttons.removeAllViews();
        buttons.addView(button(getString(R.string.identify_close), false, v -> finish()));
        if (retry) buttons.addView(button(getString(R.string.identify_again), true, v -> {
            subtitle.setVisibility(View.VISIBLE);
            start();
        }));
    }

    private void showMatch(ShazamClient.Match match) {
        if (match == null) return;
        stopPulse();
        title.setText(match.title);
        StringBuilder sub = new StringBuilder(match.artist);
        if (match.album != null) sub.append(" · ").append(match.album);
        if (match.year != null) sub.append(" · ").append(match.year);
        subtitle.setText(sub);
        subtitle.setVisibility(View.VISIBLE);
        buttons.removeAllViews();
        buttons.addView(button(getString(R.string.identify_close), false, v -> finish()));
        buttons.addView(button(getString(R.string.identify_save), false, v -> openApp("save", match)));
        buttons.addView(button(getString(R.string.identify_play), true, v -> openApp("play", match)));
        new Thread(() -> {
            Bitmap bmp = IdentifyService.downloadCover(match.cover);
            if (bmp != null) main.post(() -> {
                cover.setImageBitmap(bmp);
                cover.setVisibility(View.VISIBLE);
            });
        }, "musike-identify-cover").start();
    }

    private void openApp(String action, ShazamClient.Match match) {
        try {
            IdentifyService.appAction(this, action, match, action.hashCode()).send();
        } catch (PendingIntent.CanceledException ignored) {}
        finish();
    }
}

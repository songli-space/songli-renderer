#!/usr/bin/env node
// Songli video renderer (public). Renders karaoke videos for jobs handed out by the Songli site.
//
// It has no database or storage credentials. It asks the site for work with one shared token
// (RENDER_TOKEN), receives each job with the song's media links and short-lived, single-file
// upload links, renders, uploads to those links, and reports back. Logs never print names,
// song ids or links: this runs on a public repository.
//
//   RENDER_TOKEN=… node render.mjs            (SONGLI_SITE defaults to https://songli.space)
//
// Needs ffmpeg built with libass and, for the designed stills, Playwright's Chromium
// (PLAYWRIGHT_MODULE points at its index.mjs).
import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { renderGenres } from "./genres.mjs";
import { DESIGN_POS, brandOpeningHtml, designFor, designHtml, gradientFor, openingHtml, renderHtmlPngs } from "./designs.mjs";

const SITE = (process.env.SONGLI_SITE || "https://songli.space").replace(/\/$/, "");
const TOKEN = process.env.RENDER_TOKEN?.trim();
if (!TOKEN) {
  console.error("RENDER_TOKEN is not set");
  process.exit(1);
}
const MAX_JOBS = Number(process.env.MAX_JOBS || 6);

// Set per job (marketplace delivery: no site address in the video).
let CLEAN = false;

// x264 "veryfast" at CRF 18: a still background with lyrics loses almost nothing, and it is ~3x faster than "slow".
const FPS = 30, CLIP_SECONDS = 30, HOOK_SECONDS = 2, SHORTS_MAX_SECONDS = 179;
const PINK = "FF8CF7", LILAC = "ABA8FF", NAVY = "1E1B52";
const FONTS = {
  "Anton-Regular.ttf": "https://github.com/google/fonts/raw/main/ofl/anton/Anton-Regular.ttf",
  "Poppins-SemiBold.ttf": "https://github.com/google/fonts/raw/main/ofl/poppins/Poppins-SemiBold.ttf",
  "Poppins-Medium.ttf": "https://github.com/google/fonts/raw/main/ofl/poppins/Poppins-Medium.ttf",
  // The site's body font (brand design, designs.mjs).
  "Lexend.ttf": "https://github.com/google/fonts/raw/main/ofl/lexend/Lexend%5Bwght%5D.ttf",
};


const ffmpeg = (args) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: "inherit" });


// ASS colours are &HAABBGGRR, alpha 00 = opaque.
const assColor = (hex, alpha = "00") => `&H${alpha}${hex.slice(4, 6)}${hex.slice(2, 4)}${hex.slice(0, 2)}`;
const assTime = (s) => {
  const t = Math.max(0, s);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = (t % 60).toFixed(2).padStart(5, "0");
  return `${h}:${String(m).padStart(2, "0")}:${sec}`;
};
const assText = (s) => s.replace(/[{}]/g, "").replace(/\\/g, "");

/** Lines from the word timings. A word ending in a newline closes its line; "[Chorus]" tags are dropped. */
function lyricLines(words) {
  const lines = [];
  let cur = [];
  for (const w of words) {
    const text = String(w.word ?? "").replace(/\[[^\]]*\]\s*/g, "");
    const clean = text.replace(/\s+/g, " ").trim();
    if (clean) cur.push({ text: clean, start: Number(w.startS), end: Number(w.endS) });
    if (/\n/.test(text) && cur.length) { lines.push(cur); cur = []; }
  }
  if (cur.length) lines.push(cur);
  // The aligner gives a line's last word the whole instrumental break after it ("right." 11 s,
  // "Peter!" 6 s in Peter's song), so the karaoke fill crawled through the break and looked out of
  // rhythm. A word lights up for at most MAX_WORD_SECONDS, never past the
  // next word, and at least a beat so it's visible.
  for (const l of lines) {
    l.forEach((w, i) => {
      const nextStart = l[i + 1]?.start ?? Infinity;
      w.end = Math.max(w.start + MIN_WORD_SECONDS, Math.min(w.end, w.start + MAX_WORD_SECONDS, nextStart));
    });
  }
  return lines.filter((l) => l.length).map((l) => ({ words: l, start: l[0].start, end: l[l.length - 1].end }));
}
const MAX_WORD_SECONDS = 1.6, MIN_WORD_SECONDS = 0.12;
/** A gap this long between lines is an instrumental break: the line clears and the next one shows early. */
const BREAK_SECONDS = 3;

/**
 * Where things go per format. "card": blurred cover, rounded cover card, lyrics under it.
 * "full": the cover fills the screen, lyrics on a dark band at the bottom. "wide": 16:9, card left, text right.
 */
const LAYOUTS = {
  // ctaY keeps the site address out of TikTok/Reels overlays: the caption covers roughly the bottom
  // 20% (y > ~1500) and the tab bar the top ~8% (y < ~160), so vertical videos put it at 1450 (card)
  // or 300 (full, where the lower half is text).
  // Instagram's profile grid (and TikTok's) shows the middle 3:4 of a vertical video (y ≈ 240–1680),
  // so the name sits below 240 or the grid cuts it (short names were sliced in half).
  // The name sits ~50px lower so it never touches a crop edge; the card and
  // lyrics follow, and the CTA stays at 1460 (above TikTok/Reels captions).
  card: { W: 1080, H: 1920, x: 540, kickerY: 335, nameY: 460, lyricY: 1270, nextY: 1370, ctaY: 1460, lyricSize: 72, nextSize: 50, margins: [120, 120], card: { C: 640, X: 220, Y: 565 } },
  full: { W: 1080, H: 1920, x: 540, kickerY: 1110, nameY: 1235, lyricY: 1500, nextY: 1625, ctaY: 300, lyricSize: 84, nextSize: 54, margins: [90, 90], band: 1020 },
  wide: { W: 1920, H: 1080, x: 1370, kickerY: 250, nameY: 370, lyricY: 640, nextY: 750, ctaY: 960, lyricSize: 64, nextSize: 44, margins: [860, 90], card: { C: 720, X: 130, Y: 180 } },
};

/** A dated song's day ("MM-DD") shown in the kicker: "NOV 25". */
let SONG_DAY = null;
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const dayLabel = (md) => (/^\d{2}-\d{2}$/.test(md ?? "") ? `${MONTHS[Number(md.slice(0, 2)) - 1]} ${Number(md.slice(3))}` : null);

function buildAss({ name, lines, duration, layout, design = "card" }) {
  // HTML designs (designs.mjs) draw the kicker, name and opening in the still; only lyrics/CTA here.
  const htmlDesign = design !== "card" && layout !== "wide";
  const L = htmlDesign ? { ...LAYOUTS[layout], ...DESIGN_POS[design] } : LAYOUTS[layout];
  const style = (n, font, size, primary, secondary, outline, bold = 0) =>
    `Style: ${n},${font},${size},${primary},${secondary},${assColor(NAVY, "40")},${assColor("000000", "80")},${bold},0,0,0,100,100,0,0,1,${outline},2,5,${L.margins[0]},${L.margins[1]},0,1`;
  const nameSize = name.length > 9 ? 120 : 160;
  const head = [
    "[Script Info]", "ScriptType: v4.00+", `PlayResX: ${L.W}`, `PlayResY: ${L.H}`, "WrapStyle: 0", "ScaledBorderAndShadow: yes", "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    style("Kicker", "Poppins SemiBold", 56, assColor(PINK), assColor(PINK), 0),
    style("Name", "Anton", nameSize, assColor("FFFFFF"), assColor("FFFFFF"), 0),
    style("Lyric", L.lyricFont ?? "Poppins SemiBold", L.lyricSize, assColor("FFFFFF"), assColor("FFFFFF", "90"), 3, L.lyricFont ? -1 : 0),
    style("Next", L.lyricFont ?? "Poppins Medium", L.nextSize, L.lyricFont ? assColor(LILAC) : assColor("FFFFFF", "A0"), L.lyricFont ? assColor(LILAC) : assColor("FFFFFF", "A0"), 0),
    // Site address on an opaque pink pill (BorderStyle 3: the outline colour fills a box).
    `Style: Cta,Poppins SemiBold,${layout === "wide" ? 50 : 58},${assColor(NAVY)},${assColor(NAVY)},${assColor(PINK)},${assColor("000000", "80")},0,0,0,0,100,100,0,0,3,14,0,5,${L.margins[0]},${L.margins[1]},0,1`,
    style("Hook", "Anton", Math.round(nameSize * 1.35), assColor("FFFFFF"), assColor("FFFFFF"), 4),
    style("HookSub", "Poppins SemiBold", 64, assColor(PINK), assColor(PINK), 2),
    "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  const ev = (start, end, st, text) => `Dialogue: 0,${assTime(start)},${assTime(end)},${st},,0,0,0,,${text}`;
  const total = duration + HOOK_SECONDS;
  const cx = layout === "wide" ? L.W / 2 : L.x;
  const out = [
    ...(htmlDesign ? [] : [
      // Hook: big name over the chorus, then the song starts.
      ev(0, HOOK_SECONDS, "Hook", `{\\an5\\pos(${cx},${L.H / 2 - 60})\\fad(150,250)\\t(0,${HOOK_SECONDS * 1000},\\fscx110\\fscy110)}${assText(name.toUpperCase())}`),
      ev(0, HOOK_SECONDS, "HookSub", `{\\an5\\pos(${cx},${L.H / 2 + 110})\\fad(150,250)}THIS ONE'S FOR YOU`),
      ev(HOOK_SECONDS, total, "Kicker", `{\\an5\\pos(${L.x},${L.kickerY})\\fad(400,0)}HAPPY BIRTHDAY${SONG_DAY ? ` · ${SONG_DAY}` : ""}`),
      ev(HOOK_SECONDS, total, "Name", `{\\an5\\pos(${L.x},${L.nameY - (name.length > 9 ? 7 : 0)})\\fad(400,0)}${assText(name.toUpperCase())}`),
    ]),
    // From the first frame (the hook too): the address is the one thing to remember.
    ...(L.htmlCta || CLEAN ? [] : [ev(0, total, "Cta", `{\\an5\\pos(${L.x},${L.ctaY})}Any name · free preview · songli.space`)]),
  ];
  lines.forEach((line, i) => {
    const next = lines[i + 1];
    const prev = lines[i - 1];
    // After a break, the next line appears a second early so it can be read before it's sung.
    const lead = prev && line.start - prev.end > BREAK_SECONDS ? 1.0 : 0.25;
    const start = Math.max(0, line.start - lead) + HOOK_SECONDS;
    const end = (next
      ? (next.start - line.end > BREAK_SECONDS ? line.end + 1.0 : Math.max(line.end, next.start - 0.25))
      : Math.min(duration, line.end + 1.5)) + HOOK_SECONDS;
    let karaoke = "";
    let cursor = start - HOOK_SECONDS;
    for (const w of line.words) {
      const lead = Math.max(0, w.start - cursor);
      if (lead > 0.01) karaoke += `{\\k${Math.round(lead * 100)}}`;
      karaoke += `{\\kf${Math.max(1, Math.round((w.end - w.start) * 100))}}${assText(w.text)} `;
      cursor = w.end;
    }
    out.push(ev(start, end, "Lyric", `{\\an5\\pos(${L.x},${L.lyricY})\\fad(120,120)}${karaoke.trim()}`));
    if (next) out.push(ev(start, end, "Next", `{\\an5\\pos(${L.x},${L.nextY})\\fad(120,120)}${assText(next.words.map((w) => w.text).join(" "))}`));
  });
  return [...head, ...out].join("\n") + "\n";
}

/**
 * Short-clip opening, two variants by seed: "v2" starts on the first chorus line that sings the name,
 * and the card design gets a 1.8 s opening (frame dimmed, the name pops in big); "v1" starts at the
 * chorus. CLIP_HOOK forces one.
 */
const CLIP_HOOK_SECONDS = 1.8;
function clipHookFor(songId) {
  const forced = process.env.CLIP_HOOK?.trim();
  if (forced === "v1" || forced === "v2") return forced;
  return parseInt(songId.replace(/-/g, "").slice(-6, -4), 16) % 2 ? "v2" : "v1";
}

/** v2 clip start (song time): just before the first line from ~the chorus on that sings the name. */
function nameLineStart(lines, name, chorus) {
  const n = name.toLowerCase().replace(/[^a-z]/g, "");
  if (!n) return null;
  const sings = (l) => l.words.some((w) => w.text.toLowerCase().replace(/[^a-z]/g, "").startsWith(n));
  const line = lines.find((l) => l.start >= chorus - 4 && sings(l));
  return line ? Math.max(0, line.start - 0.3) : null;
}

/** The v2 opening over the clip's first seconds (card layout): huge name popping in, then the song. */
function clipHookAss(name) {
  const L = LAYOUTS.card, size = name.length > 9 ? 170 : name.length > 6 ? 220 : 260;
  const end = assTime(CLIP_HOOK_SECONDS), ms = CLIP_HOOK_SECONDS * 1000;
  return [
    "[Script Info]", "ScriptType: v4.00+", `PlayResX: ${L.W}`, `PlayResY: ${L.H}`, "WrapStyle: 0", "ScaledBorderAndShadow: yes", "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Big,Anton,${size},${assColor("FFFFFF")},${assColor("FFFFFF")},${assColor(NAVY, "40")},${assColor("000000", "60")},0,0,0,0,100,100,0,0,1,5,4,5,60,60,0,1`,
    `Style: Sub,Poppins SemiBold,70,${assColor(PINK)},${assColor(PINK)},${assColor(NAVY, "40")},${assColor("000000", "80")},0,0,0,0,100,100,0,0,1,3,2,5,60,60,0,1`,
    "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    `Dialogue: 0,0:00:00.00,${end},Big,,0,0,0,,{\\an5\\pos(540,880)\\fad(0,200)\\fscx55\\fscy55\\t(0,220,\\fscx112\\fscy112)\\t(220,${ms},\\fscx122\\fscy122)}${assText(name.toUpperCase())}`,
    `Dialogue: 0,0:00:00.15,${end},Sub,,0,0,0,,{\\an5\\pos(540,${880 + Math.round(size * 0.75)})\\fad(120,200)}THIS SONG IS FOR YOU`,
  ].join("\n") + "\n";
}

/** The still background of a layout, rendered once. */
function renderStill(layout, at) {
  const L = LAYOUTS[layout];
  const { W, H } = L;
  const bg = `[a]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}`;
  if (layout === "full") {
    ffmpeg([
      "-i", at("cover.jpg"),
      "-filter_complex",
      [
        `[0]split=1[a]`,
        `${bg},eq=brightness=-0.06:saturation=1.1[b0]`,
        `color=c=0x${NAVY}@0.25:s=${W}x${H}[tint]`,
        `[b0][tint]overlay,drawbox=x=0:y=${L.band}:w=${W}:h=${H - L.band}:color=0x${NAVY}@0.78:t=fill`,
      ].join(";"),
      "-frames:v", "1", at(`still-${layout}.png`),
    ]);
    return;
  }
  const R = 56, GLOW = 140, { C, X, Y } = L.card;
  ffmpeg([
    "-i", at("cover.jpg"),
    "-filter_complex",
    [
      `[0]split=3[a][b][c]`,
      `${bg},gblur=sigma=60,eq=brightness=-0.18:saturation=1.15[bg]`,
      `color=c=0x${NAVY}@0.55:s=${W}x${H}[tint]`,
      `[bg][tint]overlay[b1]`,
      `[b]scale=${C}:${C},format=rgba,pad=${C + 2 * GLOW}:${C + 2 * GLOW}:${GLOW}:${GLOW}:color=black@0,gblur=sigma=50,colorchannelmixer=aa=0.8[glow]`,
      `[b1][glow]overlay=${X - GLOW}:${Y - GLOW + 30}[b2]`,
      `[c]scale=${C}:${C},format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(gt(abs(X-W/2),W/2-${R})*gt(abs(Y-H/2),H/2-${R}),if(lte(hypot(abs(X-W/2)-(W/2-${R}),abs(Y-H/2)-(H/2-${R})),${R}),255,0),255)'[cov]`,
      `[b2][cov]overlay=${X}:${Y}`,
    ].join(";"),
    "-frames:v", "1", at(`still-${layout}.png`),
  ]);
}

/** One full video in a layout: still + progress bar + karaoke over hook audio. */
function renderVideo(layout, { name, lines, duration }, at, out, design = "card") {
  const { W, H } = LAYOUTS[layout];
  const htmlDesign = design !== "card" && layout !== "wide";
  // Vertical videos stay Shorts (YouTube: up to 3 minutes): longer songs fade out at 179 s.
  const total = layout === "wide" ? duration + HOOK_SECONDS : Math.min(duration + HOOK_SECONDS, SHORTS_MAX_SECONDS);
  fs.writeFileSync(at(`lyrics-${layout}.ass`), buildAss({ name, lines, duration, layout, design: htmlDesign ? design : "card" }));
  if (!htmlDesign) renderStill(layout, at);
  // HTML designs: the opening still for HOOK_SECONDS, then the design still (both made in main()).
  const inputs = htmlDesign
    ? ["-loop", "1", "-framerate", String(FPS), "-t", String(HOOK_SECONDS), "-i", at("opening.png"), "-loop", "1", "-framerate", String(FPS), "-i", at(`still-${design}.png`)]
    : ["-loop", "1", "-framerate", String(FPS), "-i", at(`still-${layout}.png`)];
  const audioIn = htmlDesign ? 2 : 1;
  ffmpeg([
    ...inputs,
    "-i", at("audio-hook.m4a"),
    "-filter_complex",
    [
      ...(htmlDesign ? ["[0:v]format=yuv420p,setsar=1[o];[1:v]format=yuv420p,setsar=1[m];[o][m]concat=n=2:v=1:a=0[base]"] : ["[0]null[base]"]),
      `color=c=0x${(htmlDesign && DESIGN_POS[design]?.bar) || PINK}:s=${W}x10:r=${FPS}[bar]`,
      `[base][bar]overlay=x='-${W}+${W}*t/${total.toFixed(3)}':y=${H - 10}:shortest=1[v2]`,
      `[v2]ass=${at(`lyrics-${layout}.ass`)}:fontsdir=${at("fonts")}[v]`,
      `[${audioIn}:a]afade=t=out:st=${(total - 2).toFixed(2)}:d=2[a]`,
    ].join(";"),
    "-map", "[v]", "-map", "[a]",
    "-t", total.toFixed(3),
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-r", String(FPS),
    "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart",
    at(out),
  ]);
}


/**
 * Reel cover: the hook frame (the name big in the middle, "THIS ONE'S FOR YOU"). Instagram's
 * profile grid shows only the middle 3:4 of a 9:16 cover, and the name sits right there, so the
 * grid never cuts it (it did with the default frame, where the name is near the top).
 */
function renderCover(layout, name, at) {
  fs.writeFileSync(at(`cover-${layout}.ass`), buildAss({ name, lines: [], duration: 10, layout }));
  if (!fs.existsSync(at(`still-${layout}.png`))) renderStill(layout, at);
  ffmpeg([
    "-loop", "1", "-i", at(`still-${layout}.png`),
    "-vf", `ass=${at(`cover-${layout}.ass`)}:fontsdir=${at("fonts")}`,
    "-ss", "1.2", "-frames:v", "1", "-q:v", "2", at("cover-hd.jpg"),
  ]);
  return at("cover-hd.jpg");
}


// ── Talking to the site ───────────────────────────────────────────────────────────────────────
// Errors never carry URLs or names into the public log.
const scrub = (msg) => String(msg ?? "").replace(/https?:\/\/\S+/g, "<link>").slice(0, 300);

async function api(pathname, body) {
  const res = await fetch(`${SITE}${pathname}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`site ${pathname} answered ${res.status}`);
  return res.json();
}

async function download(url, file) {
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`download failed (${res.status})`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}

/** PUT to a presigned link with exactly the headers the site signed. */
async function put(target, file) {
  const body = fs.readFileSync(file);
  const res = await fetch(target.url, { method: "PUT", headers: { ...target.headers, "Content-Length": String(body.byteLength) }, body, signal: AbortSignal.timeout(300_000) });
  if (!res.ok) throw new Error(`upload failed (${res.status})`);
}

// ── One job ───────────────────────────────────────────────────────────────────────────────────
async function renderJob(job, at) {
  if (job.kind === "genres") {
    const out = await renderGenres(job, at, download);
    await put(job.uploads.video, out.video);
    await put(job.uploads.cover, out.cover);
    return { files: ["video", "cover"] };
  }
  CLEAN = job.mode === "clean";
  const { name, seed, isNameSong } = job;
  fs.mkdirSync(at("fonts"));
  for (const [file, url] of Object.entries(FONTS)) await download(url, at(`fonts/${file}`));
  await download(job.coverUrl, at("cover.jpg"));

  if (job.kind === "cover") {
    await put(job.uploads.cover, renderCover(job.layout ?? "card", name, at));
    return { files: ["cover"] };
  }

  await download(job.audioUrl, at("audio.mp3"));
  const duration = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", at("audio.mp3")]).toString().trim());
  const chorus = Number(job.chorusStart ?? 30);
  const hookFrom = Math.max(0, Math.min(chorus + 1, duration - HOOK_SECONDS - 1));
  ffmpeg([
    "-i", at("audio.mp3"),
    "-filter_complex",
    `[0]atrim=${hookFrom.toFixed(2)}:${(hookFrom + HOOK_SECONDS).toFixed(2)},asetpts=PTS-STARTPTS,afade=t=in:d=0.08,afade=t=out:st=${HOOK_SECONDS - 0.3}:d=0.3[h];[0]asetpts=PTS-STARTPTS[m];[h][m]concat=n=2:v=0:a=1[a]`,
    "-map", "[a]", "-c:a", "aac", "-b:a", "256k", at("audio-hook.m4a"),
  ]);

  SONG_DAY = isNameSong ? dayLabel(job.birthday) : null;
  const layout = "card";
  const design = DESIGN_POS[job.design] || job.design === "card" ? job.design : designFor(seed, isNameSong);
  if (design !== "card") {
    const coverData = `data:image/jpeg;base64,${fs.readFileSync(at("cover.jpg")).toString("base64")}`;
    await renderHtmlPngs([
      { html: designHtml(design, { name, day: SONG_DAY, coverUrl: coverData, gradient: gradientFor(seed) }), out: at(`still-${design}.png`) },
      { html: design === "brand" ? brandOpeningHtml({ name, gradient: gradientFor(seed) }) : openingHtml({ name, coverUrl: coverData }), out: at("opening.png") },
    ]);
  }
  const input = { name, lines: lyricLines(job.words ?? []), duration };
  renderVideo(layout, input, at, "video-hd.mp4", design);
  if (isNameSong) renderVideo("wide", input, at, "video-wide.mp4");

  const clipHook = job.clipHook === "v1" || job.clipHook === "v2" ? job.clipHook : clipHookFor(seed);
  const v2Start = clipHook === "v2" ? nameLineStart(input.lines, name, chorus) : null;
  const clipStart = Math.max(0, Math.min(v2Start ?? chorus - 1, duration - CLIP_SECONDS)) + HOOK_SECONDS;
  const cardHook = clipHook === "v2" && design === "card";
  if (cardHook) fs.writeFileSync(at("clip-hook.ass"), clipHookAss(name));
  ffmpeg([
    "-ss", clipStart.toFixed(2), "-i", at("video-hd.mp4"),
    ...(design !== "card" ? ["-loop", "1", "-t", String(HOOK_SECONDS), "-i", at("opening.png"), "-filter_complex", `[0:v][1:v]overlay=0:0:eof_action=pass:enable='lt(t,${HOOK_SECONDS})'[v]`, "-map", "[v]", "-map", "0:a"] : []),
    ...(cardHook ? ["-filter_complex", `[0:v]drawbox=x=0:y=0:w=iw:h=ih:color=0x${NAVY}@0.72:t=fill:enable='lt(t,${CLIP_HOOK_SECONDS})',ass=${at("clip-hook.ass")}:fontsdir=${at("fonts")}[v]`, "-map", "[v]", "-map", "0:a"] : []),
    "-af", `afade=t=in:d=${v2Start != null ? 0.08 : 0.4},afade=t=out:st=${CLIP_SECONDS - 1.2}:d=1.2`,
    // Output option, after the inputs (as an input option it shortened the opening still instead).
    "-t", String(CLIP_SECONDS),
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart",
    at("clip-hd.mp4"),
  ]);
  const clipSeconds = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", at("clip-hd.mp4")]).toString().trim());
  if (!(clipSeconds > CLIP_SECONDS - 1 && clipSeconds < CLIP_SECONDS + 1)) throw new Error(`clip came out ${clipSeconds.toFixed(1)} s, expected ${CLIP_SECONDS}`);

  const files = [];
  await put(job.uploads.video, at("video-hd.mp4")); files.push("video");
  await put(job.uploads.clip, at("clip-hd.mp4")); files.push("clip");
  if (isNameSong && job.uploads.wide) { await put(job.uploads.wide, at("video-wide.mp4")); files.push("wide"); }
  if (isNameSong && job.uploads.cover) {
    const coverFile = design !== "card" ? (ffmpeg(["-i", at(`still-${design}.png`), "-q:v", "3", at("cover-design.jpg")]), at("cover-design.jpg")) : renderCover(layout, name, at);
    await put(job.uploads.cover, coverFile); files.push("cover");
  }
  return { files, layout, design, clipHook, clipSeconds: Math.round(clipSeconds * 10) / 10 };
}

// ── Main: claim, render, report ───────────────────────────────────────────────────────────────
const { jobs = [] } = await api("/api/render/claim", { max: MAX_JOBS });
console.log(`${jobs.length} job(s)`);
let failed = 0;
for (const [i, job] of jobs.entries()) {
  const started = Date.now();
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "render-"));
  const at = (f) => path.join(work, f);
  try {
    const result = await renderJob(job, at);
    await api("/api/render/done", { token: job.token, ok: true, ...result });
    console.log(`job ${i + 1}/${jobs.length} (${job.kind}): done in ${Math.round((Date.now() - started) / 1000)} s, ${result.files.length} file(s)`);
  } catch (err) {
    failed++;
    console.log(`job ${i + 1}/${jobs.length} (${job.kind}): failed: ${scrub(err?.message ?? err)}`);
    await api("/api/render/done", { token: job.token, ok: false, error: scrub(err?.message ?? err) }).catch(() => null);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
if (failed) process.exit(1);

// "NAME in N genres" marketing video: short parts of several songs for one name, each in a
// different genre, as one branded 9:16 video (genres.html, rendered frame by frame in Chromium).
// The site sends the plan (which seconds of which song, the words to show); nothing is chosen here.
import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FPS = 30;
const ffmpeg = (args) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: "inherit" });

/** Hard cuts with micro-fades, a whoosh on every cut, loudness-normalised. */
function mixAudio(segments, files, out) {
  const args = [];
  segments.forEach((s, i) => args.push("-ss", String(s.a), "-t", String(s.d), "-i", files[i]));
  args.push("-f", "lavfi", "-t", "0.35", "-i", "anoisesrc=color=pink:amplitude=0.6");
  const n = segments.length, fc = [];
  segments.forEach((s, i) => {
    const last = i === n - 1;
    fc.push(`[${i}:a]afade=t=in:d=0.03,afade=t=out:st=${(last ? s.d - 1.4 : s.d - 0.06).toFixed(2)}:d=${last ? 1.4 : 0.06}[a${i}]`);
  });
  fc.push(`${segments.map((_, i) => `[a${i}]`).join("")}concat=n=${n}:v=0:a=1,loudnorm=I=-14:TP=-1.5[m]`);
  fc.push(`[${n}:a]highpass=f=1500,afade=t=in:d=0.12,afade=t=out:st=0.12:d=0.23,volume=0.35,asplit=${n - 1}${segments.slice(1).map((_, i) => `[w${i}]`).join("")}`);
  segments.slice(1).forEach((s, i) => { const ms = Math.round((s.t0 - 0.15) * 1000); fc.push(`[w${i}]adelay=${ms}|${ms}[x${i}]`); });
  fc.push(`[m]${segments.slice(1).map((_, i) => `[x${i}]`).join("")}amix=inputs=${n}:normalize=0[out]`);
  ffmpeg([...args, "-filter_complex", fc.join(";"), "-map", "[out]", "-ar", "44100", out]);
}

/** Renders the job; returns { video, cover } file paths. `download(url, file)` comes from render.mjs. */
export async function renderGenres(job, at, download) {
  const segments = job.segments ?? [];
  if (segments.length < 2) throw new Error("genres job has fewer than 2 parts");
  const files = [];
  for (const [i, s] of segments.entries()) { const f = at(`part-${i}.mp3`); await download(s.audioUrl, f); files.push(f); }
  mixAudio(segments, files, at("mix.wav"));

  // The template reads NAME and SEG from a data file next to it.
  fs.copyFileSync(path.join(HERE, "genres.html"), at("genres.html"));
  fs.copyFileSync(path.join(HERE, "genres-logo.svg"), at("genres-logo.svg"));
  fs.writeFileSync(at("data.js"), `const NAME=${JSON.stringify(job.name)};const SEG=${JSON.stringify(segments.map(({ audioUrl, ...s }) => s))};`);

  const total = Math.round(Number(job.seconds) * FPS);
  fs.mkdirSync(at("frames"));
  const mod = process.env.PLAYWRIGHT_MODULE || "playwright";
  const pw = await import(mod);
  const chromium = pw.chromium ?? pw.default?.chromium;
  // Resumable: a Chromium hiccup restarts the browser and continues from the first missing frame.
  for (let attempt = 0; attempt < 3; attempt++) {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
      await page.goto(`file://${at("genres.html")}?d=data.js`, { waitUntil: "networkidle" });
      await page.evaluate(() => document.fonts.ready);
      for (let f = 0; f < total; f++) {
        const file = at(`frames/f${String(f).padStart(4, "0")}.jpg`);
        if (fs.existsSync(file)) continue;
        await page.evaluate((t) => window.render(t), f / FPS);
        await page.screenshot({ path: file, type: "jpeg", quality: 90, timeout: 60_000 });
      }
      break;
    } catch (err) {
      if (attempt === 2) throw err;
    } finally {
      await browser.close().catch(() => null);
    }
  }
  ffmpeg(["-framerate", String(FPS), "-i", at("frames/f%04d.jpg"), "-i", at("mix.wav"), "-map", "0:v", "-map", "1:a",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-shortest", at("genres.mp4")]);
  // Cover: the hook frame (headline + the name sung), 1.2 s in.
  ffmpeg(["-ss", "1.2", "-i", at("genres.mp4"), "-frames:v", "1", "-q:v", "3", at("genres-cover.jpg")]);
  return { video: at("genres.mp4"), cover: at("genres-cover.jpg") };
}

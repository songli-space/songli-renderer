// Video designs for name songs, mixed by song so their performance can be compared.
//   card     (A) drawn by ffmpeg in render.mjs
//   dated    (B) date chip + dark band behind the lyrics (readable on any cover)
//   festive  (C) gradient name, confetti, white-framed card
//   polaroid (D) the cover as a tilted polaroid with the name written on it
//   brand        the site's hero look
// Non-card designs also get the opening: 2 seconds of a big name at the start of the full video
// and of the short clip. The still parts are HTML rendered in Chromium; the karaoke lyrics, CTA
// and progress bar stay ASS/ffmpeg. The design is stable per song (seed bucket).
import fs from "fs";

export const DESIGNS = ["brand", "card", "dated", "festive", "polaroid"];
/** "brand" (the site's look) gets half the songs. */
const WEIGHTED = ["brand", "brand", "brand", "brand", "card", "dated", "festive", "polaroid"];

/** Lyric/next-line/CTA centres (y, 1080x1920) for the HTML designs; the CTA stays above TikTok/Reels captions (~1500). */
export const DESIGN_POS = {
  // brand: the CTA is part of the still (gradient-border button like the site), so no ASS CTA.
  brand: { lyricY: 1262, nextY: 1352, ctaY: 1462, htmlCta: true, lyricFont: "Lexend", bar: "8985FF" },
  dated: { lyricY: 1268, nextY: 1362, ctaY: 1462 },
  festive: { lyricY: 1272, nextY: 1370, ctaY: 1462 },
  polaroid: { lyricY: 1250, nextY: 1345, ctaY: 1462 },
};

export function designFor(songId, isNameSong) {
  // VIDEO_DESIGN (workflow input) forces a design for a test render, any song.
  const forced = process.env.VIDEO_DESIGN?.trim();
  if (DESIGNS.includes(forced)) return forced;
  if (!isNameSong) return "card";
  const bucket = parseInt(songId.replace(/-/g, "").slice(-4, -2), 16); // its own byte of the seed
  return WEIGHTED[bucket % WEIGHTED.length];
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const CONFETTI = (spots) => spots.map(([x, y, c, r]) => `<span style="left:${x}px;top:${y}px;background:${c};transform:rotate(${r}deg)"></span>`).join("");

function page(body, coverUrl, extraCss = "") {
  return `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Anton&family=Poppins:wght@500;600;700&display=swap" rel="stylesheet">
<style>
  html,body{margin:0;width:1080px;height:1920px;overflow:hidden;background:#120f2e}
  .bg{position:absolute;inset:-80px;background:url('${coverUrl}') center/cover;filter:blur(42px) brightness(.5) saturate(1.2)}
  .tint{position:absolute;inset:0;background:rgba(30,27,82,.35)}
  .c{position:absolute;left:0;right:0;text-align:center;transform:translateY(-50%)}
  .kicker{color:#FF8CF7;font:600 56px Poppins,sans-serif;letter-spacing:2px}
  .name{color:#fff;font-family:Anton,sans-serif;line-height:1}
  .grad{background:linear-gradient(90deg,#FF5EDB,#A56BFF 55%,#6E8BFF);-webkit-background-clip:text;background-clip:text;color:transparent}
  .card{position:absolute;border-radius:56px;background:url('${coverUrl}') center/cover;box-shadow:0 30px 120px rgba(0,0,0,.55)}
  .chip{display:inline-block;background:rgba(255,255,255,.14);border:2px solid rgba(255,255,255,.4);color:#fff;border-radius:999px;font:600 46px Poppins,sans-serif;padding:8px 36px;letter-spacing:1px}
  .band{position:absolute;left:60px;right:60px;border-radius:40px;background:rgba(14,12,40,.66)}
  .confetti span{position:absolute;width:26px;height:46px;border-radius:6px;opacity:.95}
  .polaroid{position:absolute;left:190px;width:700px;height:820px;background:#fff;border-radius:18px;transform:rotate(-3deg);box-shadow:0 40px 120px rgba(0,0,0,.6)}
  .polaroid .ph{position:absolute;left:30px;top:30px;width:640px;height:640px;background:url('${coverUrl}') center/cover;border-radius:6px}
  .polaroid p{position:absolute;left:0;right:0;top:688px;margin:0;text-align:center;font-family:Anton,sans-serif;font-size:96px;color:#1E1B52;line-height:1.05}
  ${extraCss}
</style></head><body><div class="bg"></div><div class="tint"></div>${body}</body></html>`;
}

const nameSize = (name, big = 160, small = 120) => (name.length > 9 ? small : big);

/** The site's three headline gradients (globals.css / designTokens G1-G3); one per song, by id. */
const SITE_GRADIENTS = [
  "linear-gradient(90deg,#E642FF 0%,#6D68FF 100%)",
  "linear-gradient(90deg,#7AC8FF 0%,#97FFC1 100%)",
  "linear-gradient(90deg,#FF5B36 0%,#FF6DF5 100%)",
];
export const gradientFor = (songId) => SITE_GRADIENTS[parseInt(songId.replace(/-/g, "").slice(-6, -4), 16) % 3];

/**
 * Brand: the site's hero as a video. Indigo radial background, "A custom Song /
 * Made for <Name>" in Anton with the name in one of the site's gradients, Lexend body text, and the
 * site's primary button (navy fill, purple gradient border) as the CTA.
 */
function brandPage(body, extraCss = "") {
  return `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Anton&family=Lexend:wght@300;400;600;700&display=swap" rel="stylesheet">
<style>
  html,body{margin:0;width:1080px;height:1920px;overflow:hidden;background:radial-gradient(60% 45% at 50% 42%,#423CB8 0%,#1E1B52 100%);font-family:Lexend,sans-serif;color:#fff}
  .c{position:absolute;left:0;right:0;text-align:center;transform:translateY(-50%)}
  .h{font-family:Anton,sans-serif;line-height:1.02;letter-spacing:.5px}
  .g{-webkit-background-clip:text;background-clip:text;color:transparent}
  .card{position:absolute;left:250px;top:560px;width:580px;height:580px;border-radius:44px;background-size:cover;background-position:center;box-shadow:0 0 0 2px rgba(171,168,255,.35),0 30px 110px rgba(10,8,40,.7)}
  .glow{position:absolute;left:190px;top:520px;width:700px;height:660px;border-radius:50%;filter:blur(90px);opacity:.55}
  .btn{display:inline-block;padding:4px;border-radius:22px;background:linear-gradient(90deg,#E642FF 0%,#6D68FF 100%)}
  .btn span{display:block;background:#1E1B52;border-radius:18px;padding:18px 40px;font:600 46px Lexend,sans-serif;color:#fff;letter-spacing:.3px}
  .chip{display:inline-block;border:2px solid rgba(171,168,255,.6);border-radius:999px;padding:8px 30px;font:600 40px Lexend,sans-serif;color:#ABA8FF;letter-spacing:2px}
  ${extraCss}
</style></head><body>${body}</body></html>`;
}

export function brandHtml({ name, day, coverUrl, gradient }) {
  const N = esc(name);
  const size = name.length > 9 ? 120 : name.length > 6 ? 150 : 176;
  return brandPage(`
    ${day ? `<div class="c" style="top:150px"><span class="chip">BIRTHDAY · ${esc(day)}</span></div>` : ""}
    <div class="c h" style="top:265px;font-size:118px">A custom Song</div>
    <div class="c h fit" style="top:${size > 150 ? 420 : 405}px;font-size:${size}px;white-space:nowrap">Made for <span class="g" style="background-image:${gradient}">${N}</span></div>
    <div class="glow" style="background:${gradient}"></div>
    <div class="card" style="background-image:url('${coverUrl}')"></div>
    <div class="c" style="top:1462px"><span class="btn"><span>Any name · free preview · songli.space</span></span></div>`);
}

/** Brand opening: the hero line alone, big, like the top of the site. */
export function brandOpeningHtml({ name, gradient }) {
  const N = esc(name);
  return brandPage(`
    <div class="c h" style="top:760px;font-size:150px">A custom Song</div>
    <div class="c h" style="top:930px;font-size:150px">Made for your</div>
    <div class="c h g fit" style="top:1120px;font-size:${name.length > 9 ? 170 : 230}px;white-space:nowrap;background-image:${gradient}">${N}</div>`);
}

/** HTML of the still for a design (no lyrics: those are karaoke-animated on top). */
export function designHtml(design, { name, day, coverUrl, gradient }) {
  if (design === "brand") return brandHtml({ name, day, coverUrl, gradient });
  const N = esc(name.toUpperCase());
  if (design === "dated") {
    return page(`
      ${day ? `<div class="c" style="top:265px"><span class="chip">${esc(day)}</span></div>` : ""}
      <div class="c kicker" style="top:${day ? 360 : 330}px">HAPPY BIRTHDAY</div>
      <div class="c name" style="top:${day ? 470 : 450}px;font-size:${nameSize(name)}px">${N}</div>
      <div class="card" style="left:240px;top:570px;width:600px;height:600px"></div>
      <div class="band" style="top:1200px;height:220px"></div>`, coverUrl);
  }
  if (design === "festive") {
    return page(`
      <div class="confetti">${CONFETTI([[90, 220, "#FF8CF7", 20], [960, 260, "#ABA8FF", -30], [150, 1180, "#FFD66B", 45], [900, 1120, "#6EE7F9", -15], [60, 720, "#FFD66B", -40], [1000, 820, "#FF8CF7", 60], [500, 160, "#6EE7F9", 10]])}</div>
      <div class="c kicker" style="top:335px;color:#FFD66B">HAPPY BIRTHDAY${day ? ` · ${esc(day)}` : ""}</div>
      <div class="c name grad" style="top:460px;font-size:${nameSize(name)}px">${N}</div>
      <div class="card" style="left:220px;top:565px;width:640px;height:640px;outline:10px solid rgba(255,255,255,.92);outline-offset:-10px"></div>`, coverUrl);
  }
  if (design === "polaroid") {
    return page(`
      <div class="c kicker" style="top:270px">HAPPY BIRTHDAY${day ? ` · ${esc(day)}` : ""}</div>
      <div class="polaroid" style="top:330px"><div class="ph"></div><p style="font-size:${name.length > 9 ? 72 : 96}px">${N}</p></div>`, coverUrl);
  }
  throw new Error(`no HTML still for design ${design}`);
}

/** The opening (E): confetti + a big gradient name, shown for the first seconds. */
export function openingHtml({ name, coverUrl }) {
  const N = esc(name.toUpperCase());
  return page(`
    <div class="confetti">${CONFETTI([[120, 420, "#FF8CF7", 20], [900, 380, "#ABA8FF", -30], [220, 1350, "#FFD66B", 45], [820, 1420, "#6EE7F9", -15], [520, 300, "#FFD66B", 70], [480, 1500, "#FF8CF7", -60], [80, 900, "#6EE7F9", 30], [980, 1000, "#FFD66B", -20]])}</div>
    <div class="c name grad" style="top:860px;font-size:${name.length > 9 ? 170 : 240}px">${N}</div>
    <div class="c kicker" style="top:1060px;font-size:64px">THIS ONE'S FOR YOU</div>`, coverUrl, ".bg{filter:blur(30px) brightness(.4) saturate(1.4)}");
}

/** Renders HTML strings to 1080x1920 PNGs with Chromium (Playwright, installed by the workflow). */
export async function renderHtmlPngs(items) {
  const mod = process.env.PLAYWRIGHT_MODULE || "playwright";
  const pw = await import(mod);
  const chromium = pw.chromium ?? pw.default?.chromium;
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 })).newPage();
    for (const { html, out } of items) {
      await page.setContent(html, { waitUntil: "networkidle" });
      await page.evaluate(() => document.fonts.ready);
      // .fit lines shrink until they fit the frame with a margin (long names).
      await page.evaluate(() => {
        for (const el of document.querySelectorAll(".fit")) {
          let size = parseFloat(getComputedStyle(el).fontSize);
          const inner = () => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect().width; };
          while (inner() > 980 && size > 40) { size -= 2; el.style.fontSize = `${size}px`; }
        }
      });
      await page.waitForTimeout(300);
      await page.screenshot({ path: out, type: "png" });
      if (!fs.existsSync(out)) throw new Error(`still not written: ${out}`);
    }
  } finally {
    await browser.close();
  }
}

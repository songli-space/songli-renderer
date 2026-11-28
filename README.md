# songli-renderer

Renders the karaoke videos for [Songli](https://songli.space) personalized birthday songs:
a vertical video, a horizontal video, a 30-second clip and a cover, with ffmpeg (libass)
and Chromium for the designed stills.

It holds no database or storage credentials. The Songli site starts the `Render` workflow,
hands out jobs with the media links and short-lived, single-file upload links, and records the
results. Run logs show counts and timings only.

Local run (needs ffmpeg with libass, and Playwright's Chromium for non-card designs):

```bash
RENDER_TOKEN=… node render.mjs
```

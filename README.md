# Instagram Wrapped

A year-end recap of an Instagram account, as shareable slides: posts, views, reach, top posts, DMs, new followers and time spent in the app.

**Try it:** https://recreationdallas.github.io/ig-wrapped/ (tap "See it with sample numbers" for a preview)

It runs entirely in the browser. There is no server, no login and no analytics. Your export, your token and your screenshots are read on your device and never uploaded.

## What you add

Any one of these is enough. Each adds more slides.

| Input | What it gives | Who can use it |
|---|---|---|
| **Instagram download** (ZIP, JSON format) | Posts, reels, stories, likes and comments you gave, saves, DMs, new followers | Any account |
| **Access token** (Instagram's official API) | Views, reach, saves, shares, reel watch time, top posts | Business and Creator accounts |
| **Time spent** (screenshot, Mac file, or typed) | Hours in the app for the year | Anyone |

The app has step-by-step instructions for each one.

## Time spent, and what Apple allows

Apple has no way for a website or a normal app to read Screen Time. The options, from our research in [docs/SCREEN-TIME.md](docs/SCREEN-TIME.md):

1. **Screenshot** (works on a phone). Screenshot the Screen Time page for Instagram and the app reads the daily average off it, on the device.
2. **From a Mac** (most accurate). With *Share Across Devices* on, the iPhone's Screen Time syncs to the Mac. `tools/screentime_export.py` reads it and writes minutes per day:

   ```
   python3 tools/screentime_export.py
   ```

   Terminal needs Full Disk Access (System Settings > Privacy & Security). The file lands in Downloads; add it under *Time spent > From a Mac*.
3. **Type it in.**

Apple keeps about four weeks of history, so the year total is always an estimate: daily average × days so far this year. The slide says so.

## What the numbers mean

- **Views** uses Instagram's account-level total when it is available, otherwise the sum of views on posts made that year. Instagram retired "impressions" in April 2025.
- **Reach** is unique accounts, so it cannot be added up across months. The slide shows the best 30-day window, or the most-seen post.
- **New followers** counts people who followed during the year and still follow. The export does not record people who left.
- **Posts** come from the API when connected (feed posts and reels), otherwise from the export. Stories only come from the export.

## Run it locally

```
python3 -m http.server 4173     # then open http://localhost:4173
npm test                        # 15 tests, no dependencies to install
node tests/sample-export.mjs /tmp/sample 2026   # writes a fake export to try
```

No build step. Plain HTML, CSS and ES modules.

| File | Job |
|---|---|
| `js/export.js` | Reads the Instagram download |
| `js/api.js` | Reads posts and insights from Instagram's API |
| `js/screentime.js` | Screenshot reading, Mac file, year estimate |
| `js/stats.js` | Turns the inputs into the numbers on the slides |
| `js/slides.js` | Draws the slides on a canvas (9:16 story or 4:5 post) |
| `tools/screentime_export.py` | Mac script for Screen Time |

Test hooks: `?demo=1&slide=4&format=post&bare=1` renders one sample slide at full size.

## Status

Tested with generated data: a fake export in Instagram's real file shapes, a stand-in for Instagram's API, a mock Screen Time screenshot, and synthetic copies of Apple's Screen Time files. Not yet run against a real account, a real token, or a real phone screenshot. Expect small fixes on first real use.

## Credits

Slides use Montserrat and IBM Plex Mono (both SIL Open Font License). ZIP reading by [zip.js](https://github.com/gildas-lormeau/zip.js) (BSD-3). Screenshot reading by [tesseract.js](https://github.com/naptha/tesseract.js) (Apache-2.0), loaded only when a screenshot is added. The Screen Time file format was worked out from [screentime-archive](https://github.com/tobias-x/screentime-archive) and [ccl-segb](https://github.com/cclgroupltd/ccl-segb).

Not affiliated with Instagram or Meta. MIT license.

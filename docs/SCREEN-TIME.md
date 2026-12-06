# Getting Screen Time data from Apple

What we looked at in December 2026, and why the app works the way it does.

## Summary

| Route | Works? | Notes |
|---|---|---|
| Screenshot + on-device text reading | Yes | Phone only, any iPhone. One week per screenshot, four weeks available. **Default.** |
| Mac reads the iPhone's synced data | Yes | Real minutes per day. Needs a Mac, Share Across Devices, Full Disk Access. About four weeks kept. |
| Instagram's own "Time spent" screen | Yes | Daily average for the last 7 days. Also works on Android. Screenshot it or type it. |
| Native iOS app with Apple's Screen Time API | No | Apple blocks the data from leaving the app. |
| iOS Shortcuts | No, but | No Screen Time action. Can log app opens going forward. |
| Apple privacy export (privacy.apple.com) | No | Screen Time is not in it. |
| iPhone backup | No | Not a practical route; the usage database is not exposed to users. |
| Instagram data export | No | Time spent is not in the ZIP. |
| Instagram API | No | No time-spent metric. |

Nothing gives a full year. Apple only keeps about four weeks, so a yearly figure is the daily average multiplied out. The only way to get a true year is to start saving it now (see the last section).

## Routes that work

### 1. Screenshot (what the app does by default)

Settings > Screen Time > See All App & Website Activity > Week > Instagram shows "Daily Average" for that week. The app reads the number off the screenshot with tesseract.js, in the browser. The image is never uploaded. The person can swipe back up to four weeks and add each one; the app averages them and always shows the number it read so it can be corrected.

### 2. From a Mac

When Share Across Devices is on, iOS syncs app usage to the person's Mac:

- `~/Library/Biome/streams/restricted/App.InFocus/remote/<device-id>/` holds the iPhone and iPad sessions (macOS 14 and later), in Apple's SEGB file format with one small record per app open and close.
- `~/Library/Application Support/Knowledge/knowledgeC.db` holds the Mac's own usage, and on older macOS the synced devices too.

Both are protected by macOS, so the reader needs Full Disk Access. `tools/screentime_export.py` reads both, keeps only Instagram (`com.burbn.instagram`), and writes seconds per day to a JSON file. This is the same method used by the open-source tools `screentime-archive` and `nichtlegacy/screentime`. Apple does not document these files and has changed them between macOS versions, so this can break with an update.

### 3. Instagram's own number

Instagram > Your activity > Time spent shows a daily average for the last week. It only counts the app on that device.

## Routes that do not work

**A native iOS app.** Apple's Screen Time API (FamilyControls and DeviceActivity) lets an app show usage inside a special report view, but that view runs in a sandbox with no network and no way to write data out. Apple engineers have confirmed on the developer forums that this is on purpose. An app could display the number but never hand it to us. It also needs a special entitlement from Apple.

**Shortcuts.** There is no "get Screen Time" action.

**Exports and backups.** Neither Apple's privacy export nor Instagram's export includes time spent.

## Getting a true full year next time

- Run `tools/screentime_export.py` once a month and keep the files. Twelve files cover the year.
- Or install an archiver such as `screentime-archive`, which saves the data daily.
- Or, phone only: a Shortcuts automation, "When Instagram is opened" and "When Instagram is closed", each appending the time to a note. Rough, but it needs no Mac.

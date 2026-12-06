#!/usr/bin/env python3
"""Export your Instagram Screen Time from a Mac, including time on your iPhone.

Your iPhone's Screen Time reaches your Mac when "Share Across Devices" is on
(Settings > Screen Time on the phone, System Settings > Screen Time on the Mac,
same Apple Account). This script reads Apple's local files and writes one small
JSON file with minutes per day. Nothing is uploaded.

    python3 screentime_export.py

It needs Full Disk Access for the app you run it from (Terminal, iTerm, VS Code):
System Settings > Privacy & Security > Full Disk Access.

Apple keeps roughly four weeks of history, so run it again later to capture more.

Sources read (read-only, copied to a temp folder first):
  ~/Library/Biome/streams/restricted/App.InFocus/remote/<device>/   iPhone and iPad
  ~/Library/Application Support/Knowledge/knowledgeC.db             this Mac, and
                                                                    synced devices on older macOS
"""
import argparse
import json
import os
import shutil
import sqlite3
import struct
import sys
import tempfile
import zlib
from collections import defaultdict
from datetime import datetime, timedelta

APPLE_EPOCH = 978307200  # 2001-01-01 in Unix seconds
MAX_SESSION = 24 * 3600
DEFAULT_APPS = ["com.burbn.instagram"]
HOME = os.path.expanduser("~")
BIOME = os.path.join(HOME, "Library/Biome")
KNOWLEDGE = os.path.join(HOME, "Library/Application Support/Knowledge/knowledgeC.db")

FDA_HELP = """
macOS blocked access to the Screen Time files.

Give Full Disk Access to the app you are running this from:
  1. Open System Settings > Privacy & Security > Full Disk Access
  2. Turn on Terminal (or iTerm / VS Code, whichever you are using)
  3. Quit and reopen that app, then run this script again
"""


# ---- Biome SEGB files ------------------------------------------------------------------

def segb_records(data):
    """Payloads of live, checksum-valid records in a SEGB v2 file (macOS 14+ / iOS 17+).

    Layout: 32-byte header ("SEGB", uint32 entry count, ...), records from byte 32
    (uint32 CRC32, uint32 flag, payload; 4-byte aligned), and a 16-byte-per-entry table
    growing backwards from the end (uint32 end offset, uint32 state, double timestamp).
    """
    if len(data) < 32 or data[:4] != b"SEGB":
        return None
    count = struct.unpack_from("<I", data, 4)[0]
    if count * 16 + 32 > len(data):
        return None
    out = []
    start = 32
    for k in range(count):
        entry = len(data) - 16 * (k + 1)
        end, state = struct.unpack_from("<II", data, entry)
        if end == 0:
            continue
        rec_end = 32 + end
        if rec_end > entry or start + 8 > rec_end:
            break
        if state == 1:
            crc = struct.unpack_from("<I", data, start)[0]
            payload = data[start + 8:rec_end]
            if zlib.crc32(payload) & 0xFFFFFFFF == crc:
                out.append(payload)
        start = (rec_end + 3) & ~3
    return out


def protobuf_fields(data):
    """Minimal protobuf decoder: {field number: [values]}. Returns None if malformed."""
    out = defaultdict(list)
    i, n = 0, len(data)

    def varint():
        nonlocal i
        result = shift = 0
        while i < n:
            b = data[i]
            i += 1
            result |= (b & 0x7F) << shift
            if b < 0x80:
                return result
            shift += 7
            if shift > 63:
                return None
        return None

    while i < n:
        key = varint()
        if key is None:
            return None
        field, wire = key >> 3, key & 7
        if wire == 0:
            v = varint()
            if v is None:
                return None
        elif wire == 1:
            if i + 8 > n:
                return None
            v = struct.unpack_from("<d", data, i)[0]
            i += 8
        elif wire == 2:
            length = varint()
            if length is None or i + length > n:
                return None
            v = data[i:i + length]
            i += length
        elif wire == 5:
            if i + 4 > n:
                return None
            v = None
            i += 4
        else:
            return None
        out[field].append(v)
    return out


def infocus_event(payload):
    """App.InFocus fields: 2 = kind (1 = app), 3 = starting (1) or ending (0),
    4 = timestamp (seconds since 2001), 6 = bundle id."""
    msg = protobuf_fields(payload)
    if not msg:
        return None
    try:
        kind, starting, ts, bundle = msg[2][0], msg[3][0], msg[4][0], msg[6][0]
    except (IndexError, KeyError):
        return None
    if not isinstance(ts, float) or not isinstance(bundle, (bytes, bytearray)):
        return None
    try:
        bundle = bytes(bundle).decode("utf-8")
    except UnicodeDecodeError:
        return None
    return kind, starting == 1, ts + APPLE_EPOCH, bundle


def pair_sessions(events):
    """Pairs start/end events into (bundle, start, end)."""
    open_at = {}
    out = []
    for kind, starting, ts, bundle in events:
        if kind != 1:
            continue
        if starting:
            open_at[bundle] = ts
        else:
            s = open_at.pop(bundle, None)
            if s is not None and ts > s and ts - s <= MAX_SESSION:
                out.append((bundle, s, ts))
    return out


def read_biome(biome_dir, tmp, notes):
    """{device id: [sessions]} for other devices synced to this Mac."""
    remote = os.path.join(biome_dir, "streams/restricted/App.InFocus/remote")
    out = {}
    if not os.path.isdir(remote):
        notes.append("No synced-device folder found. Is Share Across Devices on?")
        return out
    for device in sorted(os.listdir(remote)):
        ddir = os.path.join(remote, device)
        if not os.path.isdir(ddir):
            continue
        segments = sorted((f for f in os.listdir(ddir) if f.isdigit()), key=int)
        events, unsupported = [], 0
        for seg in segments:
            # Copy first: macOS may be appending to the file while we read it.
            copy = os.path.join(tmp, "seg-%s-%s" % (device, seg))
            shutil.copyfile(os.path.join(ddir, seg), copy)
            with open(copy, "rb") as fh:
                records = segb_records(fh.read())
            if records is None:
                unsupported += 1
                continue
            for payload in records:
                ev = infocus_event(payload)
                if ev:
                    events.append(ev)
        if unsupported:
            notes.append("%d file(s) for device %s use a format this script does not read." % (unsupported, device[:8]))
        events.sort(key=lambda e: e[2])
        out[device] = pair_sessions(events)
    return out


def biome_platforms(biome_dir, tmp):
    """{device id: 'iPhone/iPad' | 'Mac'} from Biome's sync database, when present."""
    src = os.path.join(biome_dir, "sync/sync.db")
    out = {}
    try:
        copy = snapshot_sqlite(src, tmp, "sync")
        db = sqlite3.connect(copy)
        for dev, platform in db.execute("SELECT device_identifier, platform FROM DevicePeer WHERE me = 0"):
            out[dev] = {2: "iPhone/iPad", 3: "Mac"}.get(platform, "Other device")
        db.close()
    except Exception:
        pass
    return out


# ---- knowledgeC.db ---------------------------------------------------------------------

def snapshot_sqlite(path, tmp, name):
    """Copies a SQLite database with its -wal and -shm files so we never touch the original."""
    dest = os.path.join(tmp, name + ".db")
    shutil.copyfile(path, dest)
    for ext in ("-wal", "-shm"):
        if os.path.exists(path + ext):
            shutil.copyfile(path + ext, dest + ext)
    return dest


def read_knowledge(path, tmp, notes):
    """{device id or '' for this Mac: [sessions]}"""
    out = defaultdict(list)
    if not os.path.exists(path):
        return out
    copy = snapshot_sqlite(path, tmp, "knowledge")
    db = sqlite3.connect(copy)
    try:
        rows = db.execute(
            "SELECT COALESCE(s.ZDEVICEID, ''), o.ZVALUESTRING, o.ZSTARTDATE, o.ZENDDATE "
            "FROM ZOBJECT o LEFT JOIN ZSOURCE s ON s.Z_PK = o.ZSOURCE "
            "WHERE o.ZSTREAMNAME = '/app/usage' AND o.ZVALUESTRING IS NOT NULL AND o.ZENDDATE > o.ZSTARTDATE"
        )
        for device, bundle, start, end in rows:
            s, e = start + APPLE_EPOCH, end + APPLE_EPOCH
            if e - s <= MAX_SESSION:
                out[device].append((bundle, s, e))
    except sqlite3.Error as err:
        notes.append("Could not read knowledgeC.db: %s" % err)
    finally:
        db.close()
    return out


# ---- Totals ----------------------------------------------------------------------------

def add_by_day(totals, start, end):
    """Adds a session to per-day totals in local time, splitting it at midnight."""
    cur = datetime.fromtimestamp(start)
    stop = datetime.fromtimestamp(end)
    while cur < stop:
        midnight = datetime(cur.year, cur.month, cur.day) + timedelta(days=1)
        piece_end = min(stop, midnight)
        totals[cur.strftime("%Y-%m-%d")] += (piece_end - cur).total_seconds()
        cur = piece_end


def merge_overlaps(sessions):
    """Biome and knowledgeC can both record the same session. Merge overlapping spans."""
    out = []
    for s, e in sorted(sessions):
        if out and s <= out[-1][1]:
            out[-1][1] = max(out[-1][1], e)
        else:
            out.append([s, e])
    return out


def build(biome_dir, knowledge_path, apps):
    notes = []
    wanted = set(a.lower() for a in apps)
    tmp = tempfile.mkdtemp(prefix="ig-screentime-")
    try:
        biome = read_biome(biome_dir, tmp, notes)
        platforms = biome_platforms(biome_dir, tmp)
        knowledge = read_knowledge(knowledge_path, tmp, notes)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    per_device = defaultdict(list)
    names = {}
    for device, sessions in biome.items():
        names[device] = platforms.get(device, "iPhone/iPad")
        per_device[device] += [(s, e) for b, s, e in sessions if b.lower() in wanted]
    for device, sessions in knowledge.items():
        key = device or "this-mac"
        names.setdefault(key, "This Mac" if not device else "Synced device")
        per_device[key] += [(s, e) for b, s, e in sessions if b.lower() in wanted]

    days = []
    devices = []
    for device, sessions in per_device.items():
        merged = merge_overlaps(sessions)
        if not merged:
            continue
        totals = defaultdict(float)
        for s, e in merged:
            add_by_day(totals, s, e)
        devices.append({"name": names[device], "sessions": len(merged), "hours": round(sum(totals.values()) / 3600, 2)})
        for date, seconds in sorted(totals.items()):
            days.append({"date": date, "seconds": round(seconds), "device": names[device]})
    days.sort(key=lambda d: d["date"])
    return {"days": days, "devices": devices, "notes": notes, "devices_seen": len(biome) + len(knowledge)}


def main():
    ap = argparse.ArgumentParser(description="Export Instagram Screen Time to a JSON file.")
    ap.add_argument("--out", default=os.path.join(HOME, "Downloads", "instagram-screentime.json"))
    ap.add_argument("--app", action="append", help="bundle id to count (default: com.burbn.instagram). Repeatable.")
    ap.add_argument("--biome", default=BIOME, help=argparse.SUPPRESS)
    ap.add_argument("--knowledge", default=KNOWLEDGE, help=argparse.SUPPRESS)
    args = ap.parse_args()
    apps = args.app or DEFAULT_APPS

    # macOS reports protected folders as missing, so test for access directly.
    for folder in (os.path.dirname(args.knowledge), os.path.join(args.biome, "streams/restricted")):
        try:
            os.listdir(folder)
        except PermissionError:
            print(FDA_HELP)
            return 1
        except OSError:
            pass

    try:
        result = build(args.biome, args.knowledge, apps)
    except PermissionError:
        print(FDA_HELP)
        return 1

    days = result["days"]
    out = {
        "source": "mac-screentime",
        "apps": apps,
        "generated": datetime.now().isoformat(timespec="seconds"),
        "days": days,
        "devices": result["devices"],
        "notes": result["notes"],
    }
    with open(args.out, "w") as fh:
        json.dump(out, fh, indent=2)

    for note in result["notes"]:
        print("Note: " + note)
    if not days:
        print("\nNo Instagram usage found.")
        if result["devices_seen"] == 0:
            print("No Screen Time data was found at all. Turn on Screen Time and Share Across Devices")
            print("on both the iPhone and this Mac, wait a few hours, and run this again.")
        else:
            print("Screen Time data exists, but none of it is for: " + ", ".join(apps))
        print("Wrote an empty file to " + args.out)
        return 2

    by_date = defaultdict(float)
    for d in days:
        by_date[d["date"]] += d["seconds"]
    first, last = min(by_date), max(by_date)
    span = (datetime.strptime(last, "%Y-%m-%d") - datetime.strptime(first, "%Y-%m-%d")).days + 1
    total = sum(by_date.values())
    per_day = total / 60 / span
    print("\nInstagram, %s to %s (%d days)" % (first, last, span))
    for dev in result["devices"]:
        print("  %-12s %6.1f hours" % (dev["name"], dev["hours"]))
    print("  Total        %6.1f hours" % (total / 3600))
    print("  Average      %dh %02dm per day" % (per_day // 60, per_day % 60))
    print("\nSaved to " + args.out)
    print("Drop that file into the Time spent step, or type in the average above.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

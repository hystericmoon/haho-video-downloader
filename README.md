# Haho Video Downloader

A small desktop app that downloads videos and playlists from many sites. Paste a link, pick video or audio and a quality, press Download. The **Old TV** quality makes files that TVs from about 2013 can play from a USB drive (H.264 and AAC in MP4, up to 1080p), and converts a video when needed. It has a dark glass look, a queue, history, subtitles, cutting a part of a video, and runs on Mac (Apple silicon) and Windows (x64).

Under the hood it uses [yt-dlp](https://github.com/yt-dlp/yt-dlp) and [ffmpeg](https://ffmpeg.org/).

## Install

Get the latest file from the [Releases](https://github.com/hystericmoon/haho-video-downloader/releases) page.

**Mac:** download `Haho-Video-Downloader-<version>-mac-arm64.zip`, unzip it, and move the app to Applications. The app is not signed, so the first time: right-click it and choose **Open**. The Mac app uses yt-dlp and ffmpeg from Homebrew (`brew install yt-dlp ffmpeg`).

**Windows:** run `Haho-Video-Downloader-Setup-<version>.exe`. The installer is not signed, so Windows SmartScreen may warn you: click **More info**, then **Run anyway**. yt-dlp and ffmpeg are included.

## Updates

The app checks for new versions on its own (Settings, App updates). It downloads an update, checks it, and offers **Restart now**. It never restarts while a download is running. The Mac app must be in a folder you can write to (Applications); the update does not work from a disk image. The download tool (yt-dlp) has its own, separate update setting.

## Build

You need Node 22 and npm.

```
npm install
npm run dev            # run with live reload
npm run package        # Mac app in dist/
npm run package:win    # Windows installer in dist/
npm run test:parser    # fast unit tests
npm run test:e2e       # full tests with the real app (slow, needs network). Windows stay invisible; E2E_SHOW=1 shows them
```

## Release

Only the owner does this. With a clean git tree and `gh` signed in:

```
npm run release -- 1.1.0            # bump, test, build, commit, tag, push, create the GitHub release
npm run release -- 1.1.0 --dry-run  # same, but no commit, tag, push or release
```

The release uploads the Mac zip, the Windows installer with its `.blockmap` and `latest.yml`, and `SHA256SUMS.txt`. The app checks the zip against that checksum file before it installs an update.

## License and credits

MIT License, see [LICENSE](LICENSE). Third-party software and licenses are listed in [CREDITS.md](CREDITS.md). The Windows installer bundles a GPL build of ffmpeg.

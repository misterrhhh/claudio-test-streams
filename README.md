# claudio-fake-streams

Local RTSP playground for testing claudio's camera pipeline without a real
event. One mediamtx server publishes the videos in `./videos/` as
`rtsp://localhost:8554/cam1` … `cam10`; claudio's camera pipeline reads them
exactly like it would real RTSP cameras.

## Setup

1. **mediamtx** — download the binary for your platform from
   https://github.com/bluenviron/mediamtx/releases and either:
   - drop the binary in PATH, or
   - put it at `./bin/mediamtx.exe` (Windows) / `./bin/mediamtx` (mac/linux).
2. **ffmpeg** — already required by claudio's server, so it's on PATH if
   claudio runs. Otherwise install it the usual way.

## Run

```sh
node start.mjs
```

You'll see a list of stream URLs. Paste any of them into a Cameras slot in
claudio (Settings → Cameras → URL), then Start. The stream loops forever, so
you can leave it running while iterating on UI.

Ctrl+C stops mediamtx and every ffmpeg.

## Args

- `--videos <dir>` — different folder of videos. Filenames numbered `1.mkv`,
  `2.mp4`, … become `cam1`, `cam2`, …; non-numeric names fall back to
  `cam_<basename>`.
- `--port <n>` — change the RTSP port (default `8554`).
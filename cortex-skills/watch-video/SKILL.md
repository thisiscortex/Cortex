---
name: watch-video
description: Transcribe and analyze any video (YouTube, Loom, Vimeo, Riverside, Zoom, social, local file) at a user-chosen depth — transcript, visual, or multimodal.
---

## Always

Depth is the user's choice, not yours. `transcript` is the default and the only free/instant path; `visual` and `multimodal` spend real time and money on frames and vision calls. If depth was not stated and the video runs longer than 10 minutes, ask before doing anything beyond transcript.

This workflow needs local shell access plus `yt-dlp` and `ffmpeg`. Without a shell tool, report that the capability is unavailable instead of substituting the Internal Browser or a network fetch — a browser cannot download or transcode media for you.

Missing tooling is yours to fix, not the user's errand. When `yt-dlp`, `ffmpeg`, or `mlx-whisper` is absent, install it and carry on with the request in the same turn — do not stop and hand back a `brew install` line. This covers exactly those three packages, through `brew` or `pip` only, never with `sudo` and never for any other package. Mention in one line what you installed, and only ask the user when the install itself fails or the package manager is missing.

## Details

### 1. Resolve the source and the mode

Detect the source from the URL pattern or file extension: YouTube (full URL, `youtu.be/<id>`, `youtube.com/shorts/<id>`, or a bare 11-character id), Loom (`loom.com/share|embed/<id>`), Vimeo (`vimeo.com/<id>`), Riverside (export URL or local file), Zoom (local `.mp4` from a downloaded recording), X / Instagram / TikTok (URL — `yt-dlp` gets the file), or a local `.mp4` / `.mov` / `.webm` / `.mkv` path. Ask when it is ambiguous.

Modes: `transcript` (default) returns clean text plus metadata; `visual` adds sampled frames and a Claude vision pass over them; `multimodal` sends the native video to Gemini when `$GEMINI_API_KEY` is set, and otherwise falls back to a dense (1 frame / 3s) Claude vision pass — warn about cost first on anything over 10 minutes, and on video over 30 minutes offer `visual` instead.

### 2. Metadata and workdir

For URLs: `yt-dlp --print "%(title)s|%(uploader)s|%(duration_string)s|%(upload_date>%Y-%m-%d)s|%(description)s" --print "%(chapters)j" --skip-download "<url>"`. For local files: `ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 "<file>"`.

Everything for one run lives in `~/Documents/videos/<source>-<slug>-<date>/`, where `slug` is kebab-case of the first 4–6 title words (max 50 chars) and `date` is `YYYY-MM-DD`. Write `metadata.json` there.

### 3. Transcript

Prefer the platform's own transcript when it exists and has timestamps — YouTube auto-subs (`yt-dlp --write-sub --write-auto-sub --skip-download --sub-lang en --sub-format vtt`), Loom share-page metadata, Riverside's built-in transcript. Those are free and instant; skip Whisper entirely when one lands.

Otherwise download at 720p (plenty for both transcription and frames) with `yt-dlp -f "bv*[height<=720]+ba/b[height<=720]" -o "<workdir>/video.%(ext)s" "<url>"` and transcribe locally with MLX-Whisper, which runs faster than real time on Apple silicon: `mlx_whisper <file> --model mlx-community/whisper-large-v3-turbo --output-dir <workdir>` (install once with `pip install mlx-whisper`; `whisper.cpp` is the fallback). Never reach for a paid cloud Whisper when the local path is available.

YouTube auto-subs arrive as rolling captions and need de-duplication; Whisper output does not. Clean VTT with:

```bash
awk '
  /^WEBVTT/ || /^Kind:/ || /^Language:/ || /^NOTE/ { next }
  /-->/ { in_cue = 1; last = ""; next }
  /^$/ { if (last) print last; in_cue = 0; last = ""; next }
  in_cue { gsub(/<[^>]+>/, "", $0); last = $0 }
  END { if (last) print last }
' "<workdir>/transcript.en.vtt" | awk '!seen[$0]++' > "<workdir>/transcript.txt"
```

In `transcript` mode stop here: report title, source, duration and word count, plus the workdir path.

### 4. Visual mode

Sample frames with `ffmpeg -i "<workdir>/video.mp4" -vf "fps=1/<n>" "<workdir>/frames/frame-%04d.png" -y`, choosing the cadence from the content: 5s for screen-shares, Loom, and demos (UI changes fast), 30s for talking heads and podcasts, 10s for slide decks, 15s when unsure. For slide decks also force a frame per transition with `-vf "select='gt(scene,0.3)',showinfo" -vsync vfr`. Wrong cadence either misses the key moments or burns vision calls on identical frames.

Batch up to ~10 frames per vision call, pairing each with the transcript text spoken in its window. Ask, per frame: describe what is on screen in 1–2 sentences, and flag (a) UI changes from the previous frame, (b) text visible on screen, (c) any moment that looks like a decision, action, or notable event — plus the transcript text spoken during that window.

Record the result as `<workdir>/moments.md`:

```markdown
# Key moments — <title>

## 00:00:15 (frame-001.png)
**On screen**: Login form, email field focused
**Transcript**: "So you just open it up and..."
**Note**: Beginning of UI demo

## 00:00:45 (frame-002.png)
**On screen**: Dashboard with 4 cards
**Transcript**: "And here's where you see all your projects."
**Note**: Major view change — first time the dashboard appears
```

Then synthesize `<workdir>/summary.md`:

```markdown
# Summary — <title>

**Source:** <source URL / file>
**Duration:** <hh:mm:ss>
**Watched at:** <date>
**Mode:** visual

## TL;DR
<2–4 sentences>

## Key moments
- 00:00:15 — <one-line>
- 00:00:45 — <one-line>

## Action items flagged
- <item> [timestamp]

## Decisions flagged
- <decision> [timestamp]

## Quotes worth keeping
- "..." [timestamp]

## Open questions
- <question raised but not answered>
```

The two flagged sections are the routing hooks for follow-up work — keep the headings even when empty.

### 5. Multimodal mode

With `$GEMINI_API_KEY`, upload to the Gemini Files API, wait for the file to finish processing, then generate against it:

```bash
FILE_URI=$(curl -s -X POST "https://generativelanguage.googleapis.com/upload/v1beta/files?key=$GEMINI_API_KEY" \
  -H "X-Goog-Upload-Command: start, upload, finalize" \
  -H "Content-Type: video/mp4" \
  --data-binary "@<workdir>/video.mp4" | jq -r '.file.uri')

while true; do
  STATE=$(curl -s "$FILE_URI?key=$GEMINI_API_KEY" | jq -r '.state')
  [ "$STATE" = "ACTIVE" ] && break
  sleep 3
done

curl -s -X POST "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent?key=$GEMINI_API_KEY" \
  -H "Content-Type: application/json" \
  -d "{
    \"contents\":[{
      \"parts\":[
        {\"file_data\":{\"mime_type\":\"video/mp4\",\"file_uri\":\"$FILE_URI\"}},
        {\"text\":\"<multimodal analysis prompt — the summary.md template plus the use-case section below>\"}
      ]
    }]
  }"
```

Default to `gemini-3.5-flash`; use `gemini-3.1-pro` for high-stakes detail work such as brand audits, and `gemini-2.5-flash-lite` for bulk cheap processing. Uploaded files persist about 48 hours, so re-query the same upload rather than re-uploading for a second question.

Use the same `summary.md` template plus an extended section:

```markdown
## Multimodal observations
- **Body language / delivery**: <observations on talking-head video>
- **Pacing**: <fast/slow/uneven>
- **Visual style**: <brand audit, ad review, design observations>
- **Audio quality / atmosphere**: <music, silence, background>
```

Which extra sections apply depends on the use case — brand audit, ad review, talk-delivery review, client-call read — inferred from the source and how the user framed the request.

### 6. Close out

Offer to capture the result to the user's second brain at `${SECOND_BRAIN_VAULT:-$HOME/Documents/SecondBrain}/raw/` — never write there unasked. Prefix by source: `call-` for Loom, Zoom, Riverside, and other call recordings; `meeting-` for the user's own meeting notes; `note-` for talks and keynotes; `resource-` for ads, marketing, and competitor video.

Report one headline line (`<source> · <title> · <duration> · <mode> · <word count> words`), the workdir path, the top three key moments for `visual` and `multimodal`, and any flagged action items or decisions.

### Failures

Missing tooling: install it and keep going — `brew install yt-dlp`, `brew install ffmpeg`, `pip install mlx-whisper` (add `--break-system-packages` or use a venv if pip refuses on a managed Python). Check with `command -v` before assuming; a tool can exist under `/opt/homebrew/bin` while an earlier turn claimed otherwise. Only if the install fails, or `brew`/`pip` is itself unavailable, report the exact command for the user to run and stop.

Private, removed, or region-locked video: report and stop — that is a source problem, not a tooling one, and reinstalling nothing will fix it. An empty or incoherent vision pass: lower the frame count and retry once, then fall back to transcript-only with a note saying so.

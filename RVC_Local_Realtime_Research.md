# Research: Local Realtime RVC for the Voice Assistant (Jarvis)

## Goal

Keep the current realtime TTS as is, and use RVC only to change the timbre to
the desired voice.

``` text
Text
  ↓
Streaming TTS
  ↓
PCM Audio Stream
  ↓
RVC Realtime
  ↓
DSP (EQ / Compressor / Reverb)
  ↓
Speaker
```

------------------------------------------------------------------------

# Is RVC realtime?

**Yes.**

Realtime does not mean instantaneous 0 ms processing.

The condition for realtime is:

> **RVC's processing time must be shorter than the duration of the incoming audio.**

Example:

-   TTS produces 100 ms of audio.
-   RVC finishes processing in 30 ms.

=\> The pipeline is still realtime.

If RVC takes 150--200 ms to process 100 ms of audio, the buffer keeps growing
and latency gets larger and larger.

------------------------------------------------------------------------

# What determines latency?

Not just the model.

Latency depends on:

-   GPU / CPU
-   Pitch extractor (RMVPE is usually the heaviest)
-   HuBERT / Content Encoder
-   Generator
-   Audio I/O
-   Buffer size
-   Crossfade

------------------------------------------------------------------------

# Recommended pipeline

``` text
Streaming TTS
        │
        ▼
Resample
        │
        ▼
Ring Buffer
        │
        ▼
Persistent RVC Worker
        │
        ▼
Overlap / Crossfade
        │
        ▼
DSP
        │
        ▼
Output
```

Avoid:

``` text
TTS
 ↓
Export WAV
 ↓
Upload to WebUI
 ↓
Convert
 ↓
Play
```

------------------------------------------------------------------------

# If you want to use your own sample

Process:

``` text
Sample target
      ↓
Clean the data
      ↓
Train RVC
      ↓
Model (.pth + .index)
      ↓
Streaming TTS
      ↓
Realtime RVC
```

## Recommended dataset

-   15--30 minutes of clean voice.
-   A single speaker.
-   No music.
-   No reverb.
-   No heavy DSP.
-   Split into 3--10 second clips.

------------------------------------------------------------------------

# Recommended inference settings

-   F0: RMVPE
-   Pitch: 0
-   Index Rate: 0.35
-   Protect: 0.33
-   RMS Mix: 0.7--0.8
-   Processing Window: 160--200 ms
-   Overlap: 30--50 ms

------------------------------------------------------------------------

# Does it depend on hardware?

Yes.

Examples:

## RTX 4090

-   RVC runs realtime very easily.

## Apple M4 Max

-   Realtime is entirely feasible if optimized.

## Weak machines

If processing is slower than the rate at which audio is produced, latency keeps growing.

------------------------------------------------------------------------

# For your voice assistant

Suggested pipeline:

``` text
Wake Word
      ↓
Streaming STT
      ↓
LLM
      ↓
Streaming TTS
      ↓
Persistent RVC Engine
      ↓
DSP Cinematic
      ↓
Speaker
```

End-to-end target:

-   Around 150--250 ms.

This is very smooth for a voice assistant.

------------------------------------------------------------------------

# Conclusion

## No need to replace the TTS.

Keep the current TTS.

## Just add RVC after the TTS.

RVC only changes:

-   Timbre
-   Voice color
-   Formant

It does not significantly change:

-   Content
-   Pronunciation
-   Speaking speed
-   Intonation

## Do not use the WebUI in production.

Build a **Persistent RVC Engine** that takes the PCM stream directly from the TTS.

This is the best-fitting architecture for a local voice assistant with
near-Jarvis quality.

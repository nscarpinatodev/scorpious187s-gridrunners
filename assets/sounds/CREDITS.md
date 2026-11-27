# Sounds

## Synthesised (`hum.wav`, `whine.wav`, `pulse.wav`, `crash.wav`)

Made by `tools/gen-sounds.mjs`: the bike sounds from sine waves, the crash from held noise and a square wave. No recording or third-party audio is in them.

## Engines (`engine-*.wav`)

Loops cut from recordings in [Sci-fi Sounds](https://kenney.nl/assets/sci-fi-sounds) by Kenney (www.kenney.nl), released into the public domain under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). CC0 asks for no credit; it is given here because the work is his.

| File | Cut from |
|---|---|
| `engine-cycle.wav` | `spaceEngine_002.ogg` |
| `engine-whirr.wav` | `engineCircular_002.ogg` |
| `engine-whirr-high.wav` | `engineCircular_004.ogg` |
| `engine-small.wav` | `spaceEngineSmall_002.ogg` |
| `engine-low.wav` | `spaceEngineLow_004.ogg` |

What was changed: each is 2.5 seconds from the middle of the recording, made mono, with its last 0.35 s cross-faded into the sound that came before its start so that it loops without a click, and levelled. `tools/build-engine-sounds.mjs` is the exact recipe and rebuilds the files from the unpacked pack.

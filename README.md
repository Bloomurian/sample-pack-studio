# Sample Pack Studio

A free Max for Live device that turns the Ableton Live set you have open into a sorted, named sample pack.

It copies the audio your song uses, records your synth and MIDI tracks as audio, sorts everything into folders (kicks, bass, vocals, FX and so on), skips duplicates, and leaves out sounds that look like they came from Splice, Ableton's libraries or similar.

**[Download the latest version](https://github.com/Bloomurian/sample-pack-studio/releases/latest)**

## You need

- Ableton Live 12 Suite, or Live 12 Standard with Max for Live
- A Mac. It was tested on Live 12.4. Windows is untested.

## Set it up

1. Download the zip, unzip it, and keep all the files together in one folder.
2. Save a copy of your set, then open the song in Live.
3. Make a new, empty audio track.
4. Drag `Sample Pack Studio.amxd` from the folder onto that track.

## Make a pack

1. Synth and MIDI tracks are already ticked for recording. Tick or untick any track.
2. Click **Build pack**. The song plays through once for each ticked track, so a 4-minute song with 4 ticked tracks takes about 16 minutes.
3. Find your pack in `Music/Sample Pack Studio`.

Your audio files are copied, never moved or changed.

## Before you share a pack

- Delete `manifest.csv` and `live-manifest.json` from the pack. They list where each file sits on your computer, including your user name.
- Check that you have the right to every sound. The licensed-sound check reads file paths and device names, so it can miss things. It can't tell a factory synth preset from one you made.

## Known limits

- Recorded tracks come out as one full-length file each. They aren't sliced into loops.
- This is an early version. Not tested yet: Windows, Live 12.0 and 12.1, sets that only use Session view, and stopping partway through a recording.

## Tell me how it went

[Leave quick feedback](https://bloomurian.com/sample-pack-studio/#feedback). It takes a few seconds and needs no account. You can also [open an issue](https://github.com/Bloomurian/sample-pack-studio/issues/new). These help most:

1. Which Live version and computer are you on?
2. Did it build a pack? If not, what did it say?
3. What landed in the wrong folder?
4. What would make you use it again?

## Terms

Free to download and use, including for packs you sell. Please don't resell or re-upload the device itself. Copyright 2026 Bloomurian.

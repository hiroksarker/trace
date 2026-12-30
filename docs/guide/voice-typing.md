# Voice typing

[Guide index](README.md) · Before: [Keyboard shortcuts](shortcuts.md) · Next: [Tickets](tickets.md)

Speak, and Trace writes it down: in ticket summaries, descriptions, comments, test steps, results and wiki pages. It knows about
70 languages, Bangla and English among them. The words are worked out on your own device, so your voice is never sent anywhere.

![The microphone on a new ticket's summary, asking which language you will speak](../images/guide/voice-typing.webp)

## Turn it on

A workspace admin opens the gear, then **Features**, and turns on **Voice typing**. It starts off.

## Use it

1. Click in a text box. A microphone shows in its corner.
2. Press it, or <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>D</kbd> (<kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>D</kbd> on a Mac).
3. The first time, choose the language you will speak and press **Start**. It downloads about 35 MB, once for each language on each
   device. Your browser asks whether Trace may use the microphone.
4. Speak. The bubble shows what it hears, and each sentence is written at the cursor when it is finished.
5. Press the red button, the same keys or <kbd>Esc</kbd> to stop.

![Bangla heard while someone speaks](../images/guide/voice-typing-bangla.webp)

To speak another language, press its name in the bubble. One language is heard at a time, though English names inside another
language usually come out well.

## Good to know

- **Read it before you save.** Names, codes and unusual words can come out wrong. <kbd>Ctrl</kbd> <kbd>Z</kbd> takes a sentence back.
- Saving or clicking elsewhere stops it, with what you said so far written down.
- It turns itself off after a minute of silence, and when you go to another tab.
- It works [offline](offline.md) once the language is on your device.
- Browsers only allow a microphone on an `https://` address or on `localhost`.
- There is no microphone on search queries and other boxes for code.

## Why it's there

Testers often have their hands on a phone, and explaining a bug aloud is faster than typing it. Most voice typing sends the sound to
another company. Here it doesn't leave the room, so it can be used for work that is not public.

## Technical notes

| | |
| --- | --- |
| Engine | [tinyasr](https://github.com/dkaraush/tinyasr) (Apache-2.0), as WebAssembly in a worker: `apps/web/src/speech/vendor` |
| Memory | About 120 MB while it is used. It goes five minutes after the last time |
| Voice files | The API downloads them from GitHub when someone first needs them, checks their SHA-256 and keeps them in `TRACE_SPEECH_DIR`. [Settings](../CONFIGURATION.md#voice-typing), also for a server without internet |
| On the device | The browser's Cache Storage, under `trace-speech`. They hold nothing personal, so signing out leaves them |
| Security | The page's Content-Security-Policy stays as strict as it was. `Permissions-Policy` lets Trace's own pages ask for the microphone |
| Web | `apps/web/src/speech`: `VoiceTyping.tsx` (the button and bubble), `recognizer.ts`, `engine.ts`, `microphone.ts`, `field.ts` (writing at the cursor) |
| API | `apps/api/src/speech`; `catalog.ts` lists the languages and files |

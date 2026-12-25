# Harmonic Field

A generative drone instrument built from one root note and its natural overtones, with a visual field that reacts to the sound.

- **Harmonic Field** (`/`): the simple version. 8 moods, Journey, Sleep timer, Pause, Volume and Tone. Keyboard: 1–8 for the buttons, - and = for volume, [ and ] for tone.
- **Studio** (`/studio/`): the performance version. 16 pads (scenes, layers, loops, drone moves plus Shift), 8 knobs, MIDI, and a Screen window for a second display.
- **Sky Drone** (`/sky/`): the drone played by the live weather over Carbondale, CO. Pressure bends the root, wind sets the pulse, clouds darken the tone, evening lowers everything. Weather from Open-Meteo; manual dials if the feed is down.
- **Touch** (`/touch/`): the touch-first version, made for iPad. Spin the orb, play the colour pads, breathe with the room.

Everything runs in the browser. There's no AI inside, no tracking, and no accounts.

## Checks

Every merge to `main` goes live, so run the browser checks first. They need Node 20 or newer and Playwright with Chromium:

```
npm install --global playwright
npx playwright install chromium
node tests/check.mjs
```

- `node tests/check.mjs pause sky` runs only the checks whose name contains one of those words.
- `WORKERS=2 node tests/check.mjs` runs fewer at a time, for a slow computer.
- `BASE=https://harmonicfield.org node tests/check.mjs` runs the same checks against the live site.

The same checks run on every pull request (`.github/workflows/checks.yml`).

## Icons and link pictures

`node tests/make-images.mjs` makes the icons and the pictures shown when `/touch/` and `/sky/` are shared. Run it again when the look of those pages changes. It also needs ImageMagick.

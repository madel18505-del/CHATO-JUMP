# CHATO JUMP

An endless-runner mini-game starring the **CHATO biscuit**, built with plain HTML5, CSS3 and vanilla JavaScript (Canvas). No frameworks, no build step, no backend, no external assets or APIs. It runs on GitHub Pages as-is.

**Controls**

| Device  | Action |
|---------|--------|
| Mobile  | Tap anywhere on the screen to jump |
| Desktop | `SPACE` or `ArrowUp` to jump, `M` mute, `P` / `Esc` pause |

**Features**: running and jumping biscuit animation, snack obstacles (chocolate bars, biscuit stacks, milk cartons, cookie jars), speed that ramps up with your score, bonus chocolates (+20), score and best score saved in `localStorage`, smooth day/night cycle, biscuit-crumb particles, synthesized sound effects and background music with a mute button, pause on tab switch, and portrait-first responsive layout.

## Project structure

```
chato-jump/
├── index.html   # markup, screens (start / game over / pause), HUD
├── style.css    # UI styling (scales with the canvas)
├── game.js      # game engine, rendering, audio, input
├── README.md
└── assets/      # optional: your own CHATO artwork (see below)
```

All paths are relative, so the game works from any GitHub Pages URL.

## Deploy to GitHub Pages

1. Create a new GitHub repository (for example `chato-jump`) and upload all files, keeping `index.html` in the repository root.
2. Open **Settings → Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**, select branch `main` and folder `/ (root)`, then **Save**.
4. After a minute your game is live at `https://<your-username>.github.io/chato-jump/`.

You can also open `index.html` directly in a browser to play locally.

## Using the official CHATO artwork

The mascot, logo, obstacles and scenery are drawn in code, so the game works with zero files. To swap in the real brand art:

1. Export PNGs with transparent backgrounds into `assets/`:
   - `chato-run.png`: the run cycle as **one row of equal-width frames** (default 8 frames). Crop the frames to identical cell sizes, with the feet at the bottom of each cell.
   - `chato-jump.png`: the jumping pose (also used for the game-over fall).
   - `chato-idle.png`: the standing pose shown on the start screen.
   - `chato-logo.png`: the CHATO logo for the start screen.
2. In `game.js`, set `USE_CUSTOM_ART = true` (near the top). If you use a different frame count, change `ART.runSheet.frames`.

Any image that fails to load falls back to the built-in vector art.

## Tuning the game

All difficulty values live in the `CFG` object at the top of `game.js`: start and max speed, jump strength and gravity, bonus value, day/night cycle length and more.

## Notes

- Audio starts after the first tap or key press, as required by mobile browsers. The mute setting is remembered.
- Best score key in `localStorage`: `chatoJump.best`.

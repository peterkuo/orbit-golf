# Orbit Golf

https://peterkuo.github.io/orbit-golf/

**Orbit Golf (`v002 · Beta`)** is a calm, one-thumb gravitational slingshot golf game set in deep space. Pull back anywhere to aim, watch the curved gravity preview arc, and release to bend your probe around planets into the golden wormhole.

## Features

- **Real Newtonian Slingshot Physics**: Deterministic Velocity-Verlet integration (`DT = 1/240s`) around 2–4 planets with equipotential contour rings, slingshot glow, and subtle wormhole capture pull.
- **Daily 3-Hole Challenge**: Deterministic UTC date seed (`Mulberry32`) generates the same 3 verified solvable holes worldwide each day. Every generated hole is verified by an automated aiming sweep to guarantee a Hole-in-One exists.
- **Endless Practice**: Infinite seeded practice holes guaranteed clear of dead-end layouts.
- **URL Ghost Trajectory Challenges (`#g=...`)**: Share your winning angle and power encoded right into the URL fragment. Friends open the same hole and watch your translucent ghost probe replay synchronously.
- **Procedural WebAudio Soundscape**: Aim tension hum, launch pulse, gravity slingshot whoosh, planet impact thud, recall tone, and major-9th sink chord — zero external audio files, with a mute toggle.
- **Offline-First & 18 Languages**: Pure static HTML/CSS/JS, zero external runtime dependencies, standalone downloadable `offline.html`, and complete 18-language support (`zh-TW` / `en` and 16 more).

## Page views

On the official site, [GoatCounter](https://www.goatcounter.com/help/privacy) counts online page visits under the fixed path `/orbit-golf/`. The request uses a fixed title and a random cache buster. It excludes URL parameters, `#g=...` fragments, user input and actions. Local previews, offline launches and downloaded files skip counting.

## Updates and offline use

Browser tabs check for a new release each time you open or reload the page. An installed app keeps a separate copy. Use **? → Check for updates and install** in the installed app to upgrade it. If you have an active hole in progress, reopen the app after finishing. Both modes can use their last complete copy offline.

With the page focused, use Ctrl+S, ⌘S or **? → Download offline HTML** to save a standalone single-file copy that stays pinned to its downloaded version even online.

## Development

Use Node.js 22.15+ or 24+ and Git. Run from the project root.

```sh
node tools/prepare-preview.mjs
node --test tools/verify.mjs
node tools/preview.mjs
```

Open [the preview](http://127.0.0.1:4173/).

## Author and license

I write under the pen name TaiOne, which sounds like Taiwan. If these little tools make your day a bit easier, I hope they’ll bring Taiwan a little closer to your heart.

[MIT License](LICENSE) · [Handoff](docs/HANDOFF.md)

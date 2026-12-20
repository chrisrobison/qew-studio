# Qew v0.5: a DSL for media timelines

Qew describes media over time in a plain text file, compiles it to a renderer-independent timeline, and plays it in
any browser with no build step and no dependencies. Qew is independent of any application. **Qew Studio** adds a visual
timeline editor on top (the text stays the source of truth), and finished work can be exported as a self-contained
HTML page or rendered to a video file, in the browser or with ffmpeg.

```
show "My First Qew"
size 1920x1080
duration 20s

at 0s
  video "media/intro.mp4" on track background duration 8s
  audio "media/music.mp3" on track music volume 0.4 loop
at 1s
  text "HELLO WORLD" on track title
    position center
    size 72
    duration 5s
    fade in 1s out 1s
at 7s
  video "media/scene2.mp4" on track background duration 13s crossfade 1s
at 18s
  fade music to 0 over 2s
```

Scripts can name their values and reuse their parts (`const`, `param`, `sequence`/`use`, and `include` across the CLI, editor and player):

```
const navy "#08204a"
param station "NEWS 24"

sequence lower-third(name, role)
  at 0s
    text $name on track name duration 5s position 5% 80% size 56 color $navy
    text $role on track role duration 5s position 5% 88% size 32

at 4s
  use lower-third("Maya Okafor", "Harbour Authority") as first
```

New to Qew? Start with the **[guide](GUIDE.md)** (a tour of the language for content creators, with a one-page cheat sheet and the common mistakes). The full language and execution model are in **[SPEC.md](SPEC.md)**.

## Run it

```sh
node packages/bin/qew.js studio --open   # Qew Studio at http://127.0.0.1:8080/packages/studio/ (examples gallery at /examples/)
python3 -m http.server 8080              # or any static server (ES modules need http://, not file://): serve the project root
npm test                                 # Node's built-in test runner; no install step, there are no dependencies
```

**Live:** https://chrisrobison.github.io/qew-studio/ (examples gallery and Studio; browser-side thumbnails and render work there, server paths need a local `qew studio`).

Where to start: browse the **[examples gallery](examples/index.html)** (`/examples/`), open one in Studio, change it on the
timeline or in the text, then export HTML or render a video.

## Components

| Path | Role | Depends on |
|---|---|---|
| `packages/core/` | parser, compiler, timeline normalizer, evaluator, audio mixdown, and `edit.js` (text-preserving edit operations used by the editor). `compileTimeline`, `evaluate` | nothing (no DOM) |
| `packages/runtime/player.js` | the one renderer (`QewPlayer`) | `core/evaluator.js`, DOM |
| `packages/runtime/layout.js` | where clips go (shared by the DOM player and the canvas painter) | nothing (pure) |
| `packages/runtime/painter.js` | canvas painter: file renders and in-browser thumbnails | layout, evaluator, `QewPlayer` |
| `packages/runtime/video-render.js`, `mux/` | in-browser video render: WebCodecs + dependency-free WebM/MP4 muxers | painter, core mixdown |
| `packages/runtime/mixer.js` | opt-in Web Audio mixer for `audio` clips | `core/evaluator.js`, Web Audio |
| `packages/runtime/qew-player.js` | `<qew-player>` web component around it | `player.js` (+ core parser only for `.qew` sources) |
| `packages/runtime/offline-audio.js` | decode media to PCM in the browser for the offline mix | core mixdown |
| `packages/export/` | HTML exporter: bundle, assets, zip | core |
| `packages/render/` | offline video render and stills (headless Chrome + ffmpeg) | core, export, runtime |
| `packages/loader/` | the async layer that finds and reads `include`d files (`loadDocument`, `compileProject`; `node.js` adds `compileFile`, which confines includes to a root). The core stays pure and synchronous | core |
| `packages/bin/qew.js` | CLI | export, render, loader |
| `packages/studio/` | Qew Studio: source editor, preview, visual timeline editor (`editor.js`), media/text/component **Library** (`library.js`), properties inspector, export, mixer, thumbnails and render; `server.js` adds the server render/thumbnail paths and the folder listing the Library uses | all of the above |
| `editors/vscode/` | VS Code extension: syntax highlighting, snippets and `#` comment toggling for `.qew` files (see its README to install) | nothing |
| `packages/player/` | the npm package `@qew-studio/qew-player`: `<qew-player>` plus the compiler as one dependency-free file (`dist/`, built by `build.mjs`) | core, runtime (bundled) |
| `packages/playground/` | `<qew-playground>`: editable source, live preview, timeline, experiments and sharing in one element (also a one-file build in `dist/`) | core, runtime, `studio/highlight.js` |
| `examples/` | fifteen example scripts, their media (see `media/CREDITS.md`) and previews, and the gallery page (`index.html`) | core, runtime, playground |
| `docs/` | the language tour: a page of small editable examples built from `<qew-playground>` | playground |

## `<qew-playground>`

Edit and play Qew in the page, with no install: [`packages/playground/`](packages/playground/README.md) is a custom element with a live-compiling editor, preview, compact timeline, guided experiments, sharing and "Open in Studio". The [landing page](https://chrisrobison.github.io/qew-studio/), the [examples gallery](examples/index.html) and the [language tour](docs/index.html) are all built from it.

```html
<script type="module" src="packages/playground/qew-playground.js"></script>
<qew-playground src="examples/first-qew.qew" editable show-timeline show-toolbar></qew-playground>
```

## `<qew-player>`

```html
<script type="module" src="packages/runtime/qew-player.js"></script>
<qew-player src="show.qew" controls autoplay muted loop></qew-player>

<!-- opt-in: controls hidden until playback starts, fade after 2 s idle, back on mouse movement or keyboard focus -->
<qew-player src="show.qew" controls autohide></qew-player>

<qew-player controls>
  <script type="text/qew">
    show "Hello"
    size 640x360
    duration 10s
    at 0s
      text "Hello World" position center size 64 duration 5s fade in 1s
  </script>
</qew-player>
```

```js
const qew = document.querySelector('qew-player');
await qew.load('show.qew');            // or qew.load(timelineObject) / qew.load({ source })
await qew.play(); qew.pause(); qew.seek(5.5);
qew.currentTime; qew.duration; qew.paused; qew.ended; qew.volume; qew.muted;
qew.addEventListener('ready' | 'timeupdate' | 'play' | 'pause' | 'seeked' | 'ended' | 'error' | 'autoplayblocked', e => {});
```

* Attributes: `src`, `controls`, `autohide` (opt-in, needs `controls`: the bar is hidden until playback starts or the pointer moves, fades after 2 s idle while playing, stays up while paused or focused; `autohide="3000"` sets the delay), `autoplay`, `loop`, `muted`, `webaudio` (sample-accurate Web Audio mixer for audio clips). Events also include `stalled` and `resumed`; the controls bar is `part="controls"` for styling.
* **From a CDN or npm:** the `@qew-studio/qew-player` package (`packages/player/`) is this element as one dependency-free file (about 37 KB gzipped) that includes the compiler: `<script src="https://cdn.jsdelivr.net/npm/@qew-studio/qew-player@0.5"></script>`, or `npm install @qew-studio/qew-player` and `import '@qew-studio/qew-player'`. Rebuild it with `node packages/player/build.mjs` (the committed `dist/` is checked by a test).
* Shadow DOM isolates styles; any number of players can share a page. Removing the element releases media and blob URLs.
* Media paths resolve relative to the `.qew` URL (external source) or the document base (inline). `el.baseUrl` and
  `el.assets = { "name.mp4": url }` override this when you supply a precompiled `el.timeline`.
* `error` events carry `{ message, line, fatal }`; a missing media file is non-fatal and the rest keeps playing.
* Autoplay: browsers block unmuted autoplay before a user gesture. The player then pauses and shows a play button.
  Add `muted` to autoplay silently.
* See `examples/embed.html`.

### Live text updates

Declare a `var` and reference it in text, then call `set()` after the player is ready. Included components qualify their variables with the instance name:

```js
const player = document.querySelector('qew-player');
await player.load('examples/broadcast-components.qew');
player.set('guest.name', 'Priya Raman');
player.set('ticker.headline', 'BREAKING: The first ferry is arriving now');
player.get('guest.name');         // 'Priya Raman'
player.variables;                // independent snapshot of every current value
player.addEventListener('variablechange', e => console.log(e.detail)); // { name, value, previous }
```

`set()` updates visible bound text immediately, including while paused, and leaves the clock and media elements running. Each player owns its values; the compiled timeline is reusable and unchanged. Unknown names throw `RangeError`; type mismatches, non-finite numbers, cycles and non-JSON values throw `TypeError`. Use the exact declared variable name (including any component namespace); replace object or array variables as a whole. `const` and `param` are configured through the source/compiler. The playground exposes the same `set`, `get`, `variables` and `variablechange` API.

Try [Broadcast components in the gallery](examples/index.html#pg=broadcast-components): its **Update on air** controls change the active composition, and **Reset live values** restores the example’s defaults. Parameters remain ordinary source edits in Studio.

## Export to HTML

```sh
node packages/bin/qew.js build show.qew -o show.html --embed-assets   # one self-contained file (media as data URLs)
node packages/bin/qew.js build show.qew -o dist/                      # dist/index.html + dist/assets/   (best for video)
node packages/bin/qew.js build show.qew -o show.html                  # show.html + show_assets/
node packages/bin/qew.js build show.qew -o show.html --runtime-url https://host/qew-player.js   # hosted runtime
node packages/bin/qew.js compile show.qew                             # print the Timeline IR
```

Options: `--allow-missing` (warn instead of fail), `--autoplay --loop --muted --controls=false --autohide`, `--seed S`.
Asset paths resolve relative to the `.qew` file; missing files are reported with script line numbers; absolute paths are
refused; media is copied or embedded unmodified (no transcoding). The page contains the compiled timeline and runtime
only: no parser, no source, no network requests. In Studio, **Export HTML** offers the single file or a `.zip`
(`index.html` + `assets/`). Exported pages work in an `<iframe>` and scale to their container, preserving the aspect ratio.

Limits: embedded export inflates media by about 33% (base64) and is meant for small creatives; data-URL media are
turned into blob URLs at load. Autoplay restrictions apply as above. External-runtime mode needs the hosted
`qew-player.js` and its `core/`/`runtime/` modules served together.

## Render to video

```sh
node packages/bin/qew.js render show.qew -o show.mp4          # H.264 + AAC (also .mov, .m4v, .webm)
node packages/bin/qew.js render show.qew -o show.mp4 --fps 60 --crf 16 --no-audio
node packages/bin/qew.js thumb show.qew -t 5s -o frame.png    # a single frame
```

Needs Chrome (`CHROME_BIN`) and ffmpeg (`FFMPEG_BIN`). Frames come from the same `QewPlayer` the browser uses, one exact
frame at a time, and the soundtrack is mixed offline from the same fades, loops, in-points and pan. See SPEC §7.2.

## Examples

Fifteen runnable scripts in [`examples/`](examples/), listed in `examples/index.json` and in Studio's example menu. Media is in `examples/media/`; the photos and video are real stock media (sources and licences in [`examples/media/CREDITS.md`](examples/media/CREDITS.md); the reporter clip is AI-generated), and the stand-in voice and beep audio are regenerated by `examples/media/make-media.sh`.

**Gallery:** open `examples/index.html` (over http, e.g. `/examples/` on `qew studio`) for every example with a preview picture, description and feature tags, filterable by category. Click a picture to play it in place (controls appear while playing and fade when idle); “Open in Studio” deep-links with `?example=`. Previews are `examples/thumbs/*.jpg`; regenerate after changing an example with `node examples/make-thumbs.mjs [name]` (needs Chrome). A new example needs an entry in `examples/index.json` and a preview; a test checks.

| Example | Category | What it shows |
|---|---|---|
| [`first-qew.qew`](examples/first-qew.qew) | Basics | The README example: background video, music, a title and a crossfade. |
| [`titles-and-overlays.qew`](examples/titles-and-overlays.qew) | Basics | Text, images, pools and relative timing, with no video needed. |
| [`media-controls.qew`](examples/media-controls.qew) | Basics | In-points, playback rate, pan and equal-power crossfades. |
| [`signage-menu-board.qew`](examples/signage-menu-board.qew) | Signage | A menu board that rotates panels all day; today's special is picked by the date. |
| [`lobby-kiosk-loop.qew`](examples/lobby-kiosk-loop.qew) | Kiosk | An unattended looping screen: a 30 s cycle repeats with a different tip each time. |
| [`pitch-deck.qew`](examples/pitch-deck.qew) | Presentation | An auto-advancing slide deck: slides chained with after, bullets timed relative to each slide. |
| [`broadcast-components.qew`](examples/broadcast-components.qew) | Broadcast | Multi-file lower thirds, ticker and LIVE bug, with per-instance parameters and gallery controls for live text updates. |
| [`news-lower-thirds.qew`](examples/news-lower-thirds.qew) | Broadcast | Lower-third name cards, a LIVE bug and a scrolling headline ticker over video. |
| [`launch-countdown.qew`](examples/launch-countdown.qew) | Event | A ten-second countdown with beeps and a music bed that swells to liftoff. |
| [`vertical-social-ad.qew`](examples/vertical-social-ad.qew) | Social | A 9:16 promo: card to video crossfades, an in-point, a slow-motion tail and a CTA. |
| [`lyric-video.qew`](examples/lyric-video.qew) | Music | Lyrics timed in bars at 96 bpm with a beat pulse; change bpm and everything re-times. |
| [`photo-slideshow.qew`](examples/photo-slideshow.qew) | Slideshow | Five photos dissolve into each other with captions and an equal-power music fade. |
| [`audio-ducking-mix.qew`](examples/audio-ducking-mix.qew) | Audio | Music ducked under a voice, ping-pong pan, and an equal-power music crossfade. Use the Web Audio mixer. |
| [`qew-in-18-seconds.qew`](examples/qew-in-18-seconds.qew) | Showcase | The flagship, 18 s: Qew explained in Qew. Video and image layers, animated type, ticks pinned to the words, four beats chained with `after`; portrait and square re-cuts are edits to the source. |
| [`rich-media-300x250.qew`](examples/rich-media-300x250.qew) | Advertising | A classic 300×250 rich-media banner as a live composition rather than a prerendered video. Embed it in any page. |

## Qew Studio

```sh
node packages/bin/qew.js studio --open       # serves Studio at http://127.0.0.1:8080/packages/studio/ with all buttons enabled
python3 -m http.server 8080                  # or any static server: everything works except the server-side thumbnail and render paths
```

Source editor with line-numbered errors (click to jump), Compile (⌘/Ctrl+Enter), preview, play/pause, seek bar,
the **timeline editor** (below), active-layer readout, a grouped example menu (kiosk-style examples turn on `loop`),
open/save `.qew`, **Add media** for local files (matched by file name), the **Library** (below), and Export HTML.

### Timeline editor

The core language (clips, tracks, `at` / `after` / `with` timing, fades, pools and the show settings) can be edited visually, and **the `.qew` text stays the source of truth**: each action is a small,
formatting-preserving edit of the text (comments, spacing and your own layout survive), and typing in the text updates the
timeline. Undo/redo (⌘/Ctrl+Z, ⌘/Ctrl+Shift+Z) covers visual edits and each compiled hand edit.

Some constructs are **source-only**: the timeline shows what they produce but you change them in the text. That covers clips generated by `every`, `const` / `param` / `var` values and `$name` references, `sequence` and `use`, include declarations, and the newer `scroll`, `class` and `css` lines. Everything compiles and plays normally; it just has no visual controls yet.

* **Direct manipulation**: drag a clip to move it (snapping to clip edges, the playhead and the ends; hold Shift to bypass) and drop it on another track to change its track; drag the edges to trim (trimming a media clip's start also moves its in-point, so picture and sound stay in sync); **Split** at the playhead (`S`), **Duplicate** (⌘/Ctrl+D), **Delete**, nudge with ←/→ (Shift = 1 s); **+ Text / Image / Video / Audio** add a clip at the playhead; double-click a track name to rename it, ▲▼ reorder track layers; zoom for long timelines.
* **Properties**: select a clip for an inspector with the clip options below, shown only where they apply (content, track, name, duration, fades, crossfade and curve, text styling, position, opacity, fit/size, volume, pan, loop, in-point, speed). An empty field means “not set” and removes the option. With nothing selected it edits the show (title, size, frame rate, duration, tempo) and **pools**.
* **Timing and structure**: change a clip's block between *at a time*, *after a clip*, *with a clip* and *at a clip's start/end ± offset*; give clips names so others can depend on them (dependencies and dependents are outlined in the timeline and linked in the inspector); moving a clip that other clips follow moves them with it. Clips from an `every` block are shown (and selectable) but are edited in the source.
* **Fades and transitions**: drag the dots at a clip's top corners for fade-in/out (or crossfade into the next clip); `fade TRACK to V over T` events appear as ramps on their track: drag to move, drag the right edge to change the length, edit level and track in the inspector; **+ Fade** adds one.

### Library

The **Library** tab beside the source is a shelf of things you can drag into the timeline. Dropping one writes an ordinary clip into the `.qew` text (so it undoes, snaps and edits like everything else).

* **Media**: thumbnails of every image, video (hover to preview) and audio file the project can use, with durations. It lists what the script already references (marked with a dot), files you add, and the media folder next to the script: `qew studio` lists the real folder (to three levels deep), and static hosting such as GitHub Pages uses `examples/library.json` (regenerate it with `node examples/make-library.mjs` after changing `examples/media/`).
* **Components**: reusable lower thirds, a scrolling ticker and a LIVE bug, plus the components already displayed in the project. Drag one onto the timeline, double-click it, press Enter or use its **+** button. Studio writes an `include` and a uniquely named `display`, then opens the instance inspector for parameter edits. Built-ins copy their real `.qew` sources and local assets into a collision-free project folder; later instances reuse those sources. Project tiles reuse your edited sources. Undo/redo covers the insertion, and **Save project** includes all component sources and assets. Imported assets are browser-only until downloaded, so use browser rendering for them.
* **Text styles**: Title, Lower third, Caption, LIVE bug and Ticker line, each a text clip with its styling already written.
* **How to place things**: drag a tile onto a track (it lands at the time under the pointer, snapping to clip edges and the playhead; hold Shift to bypass; audio goes to an audio track even if dropped on a picture track), or double-click / press Enter / use the **+** on a tile to add it at the playhead. Drag images, video or audio **from your desktop** onto the Library or straight onto the timeline to add them (they behave like “Add media” files). Search and the All / Images / Video / Audio / Text / Components filters narrow the shelf.
* A track plays one clip at a time, so dropping onto a time that is already occupied on that track cuts the earlier clip short, exactly as moving a clip there would.

### Editing the text

* **Syntax highlighting** in the source pane (commands, options, times, strings, colours and comments each get a colour; a tab is underlined in red). For VS Code, install the extension in [`editors/vscode/`](editors/vscode/).

### Output and playback

* **Mixer** toggle: plays audio clips through the Web Audio mixer (sample-accurate loops and in-points, working `pan`). Remembered between visits.
* **Thumbnail**: saves the frame at the playhead (or any time you type) as PNG/JPEG. It renders in your browser on a canvas (no server needed); “Server” renders it in headless Chrome for pixel-exact output.
* **Render…**: MP4 or WebM with frame rate, quality and audio choices, a progress bar, Cancel, an inline preview and a download link. **Render with** picks the output path:
  * *This browser*: the browser's own WebCodecs encoder and built-in muxers; no install, works from static hosting and with “Add media” files. Offers the formats this browser can encode (Chrome/Edge: WebM and MP4).
  * *Server (ffmpeg)*: headless Chrome + ffmpeg on the machine running `qew studio`; pixel-exact DOM rendering and H.264/AAC everywhere.

The server paths run on the machine that serves Studio (headless Chrome + ffmpeg), so they need `qew studio`; without it only the in-browser options are offered. Server-side thumbnails and renders resolve media relative to the script's folder on disk, so files added with
“Add media” (which live only in the browser) are not available to them; the in-browser thumbnail and render use them. The server listens on 127.0.0.1 only. It rejects requests whose `Host` is not this server (DNS rebinding), cross-origin browser requests, and POSTs that are not `application/json`; a `base` folder or a media path (`../x.jpg`, or a symlink) that resolves outside its root is refused. It keeps the last three finished renders for download and deletes older ones. See `packages/studio/server.js` for the API.

### Live controls and named states

The **Live** tab generates controls for every declared variable, grouped by component instance. Text applies while you type; finish number and JSON fields to apply them. Checkboxes edit booleans, and list/object fields use JSON. Invalid values stay out of playback. **Reset live values** restores the current source defaults. Ordinary live edits do not change the source or enter source undo history; compatible values survive recompilation, pause, seek and loops.

Give the current look a name, such as “Guest 1” or “Breaking news,” then **Save state**. Select a saved state and **Restore** it without interrupting playback. State values are copied and validated together before applying, so an incompatible state cannot partially change a composition. States persist in browser storage and travel with **Save project** in `<entry>.states.json` (for example, `main.states.json`). **Download states** and **Import states** let you move them separately. Opening a project folder recognizes its state file; a named state is restored only when you choose it. If browser storage is unavailable, use a download or project ZIP to keep the states.

**Make defaults** writes the selected saved state into the main `.qew` file as explicit `initial` values. It selects the edited main file for saving, is an undoable source edit, leaves the values currently on air intact, and keeps shared component files unchanged. The entry file can set different defaults for instances of the same component:

```qew
initial guest.name "Maya Okafor"
initial expert.name "Dr. Ilan Peretz"
initial ticker.headline "BREAKING: The first ferry is arriving now"
```

`initial` takes a JSON value and must be top-level in the main file. It applies after includes and component namespaces have resolved, and rejects unknown variable names or incompatible types. Lists and objects can be written as JSON too. It does not change timing or make other clip properties mutable.

### Output values

HTML export, Thumbnail and Render video each offer **Current live values** (the default) or **Source defaults**. Starting an output captures an independent timeline and local-media URLs; later live edits do not change that job. Browser and server output use the same frozen values. HTML exports start with the captured values and still support `player.set()` afterward. A video renders the full composition with that fixed look; a thumbnail captures the selected time.

The pure `withVariableValues(timeline, values)` helper creates a validated snapshot without modifying its inputs. Node `buildPresentation`, `renderStill` and `renderVideo` also accept a `variables` map for the same behavior. Server render/thumbnail requests validate their `variables` against the compiled source. Browser-only media still require browser output.

### Included files and components

Studio and the browser player load nested `include` files from the same origin, relative to the file containing each include. `include` makes definitions or a component available; `display` places a component instance at the enclosing block’s time.

```qew
include "overlays/lower-third.qew" as lowerThird
at 5s
  display lowerThird as guest
    param name "Maya Okafor"
```

Each displayed instance appears as a collapsed component clip. Click its arrow or clip to expand its child tracks on the parent clock; nested components expand in the same way. Select the component to edit instance timing and parameters in the inspector, or drag it to move it. Double-click the component or click a child clip to open the included file: its timeline uses local time, while the preview continues to show the whole composition. Source edits update every instance, and undo/redo covers the whole project. **Parent timeline** returns to the main file. The source-file selector also lists definitions-only includes, which are edited as text.

**Open project** imports a folder with its relative source and media paths; `main.qew` or `index.qew` at its root is the entry, otherwise the first Qew file is used. **Open .qew** can select several sibling source files. **Save .qew** downloads the active file; **Save project** downloads a ZIP of the source files and referenced local assets. Editing stays in browser memory until downloaded. HTML export and browser/server renders compile the entire project, including edited source buffers. Browser-only media still require browser rendering.

The player resolves all includes before `ready`, then plays one flattened timeline with namespaced tracks and source-relative media. Missing or circular includes report filenames, lines and the include chain. Inline player source resolves includes against `baseUrl` or the document URL. Independent component clocks remain deferred.

Studio panes resize by dragging the dividers beside the sidebar, between Preview and Timeline, and beside the inspector.
Use **Hide sidebar / Show sidebar** to collapse or restore the left side. Sizes and sidebar visibility are saved in the browser.
Focused dividers support arrow keys (Shift for larger steps); double-click a divider to reset its size. On narrow screens,
the sidebar and inspector stack vertically. Timeline track labels stay on two lines, with long names truncated and full names available on hover.

## Keyframe animation

```qew
text "Welcome" duration 4s position center
  animate position
    0s 50% 110%
    2s 50% 50% ease-out
  animate opacity
    0s 0
    1s 1
```

Animate `position` (X% Y%), `scale` (multiplier), `rotation` (degrees), or `opacity` (0–1).
Times are relative to the clip; the easing on a keyframe controls its arrival. Choose `linear` (default),
`ease-in`, `ease-out`, or `ease-in-out`. The first/last value holds outside the keyed range.
Studio’s **Animation** inspector adds and edits keys; selected clips expose draggable timeline diamonds.
Playback, seeking, thumbnails and video renders share the same evaluator. Includes and sequences keep local motion,
and trimming/splitting preserves the original curve. Try [Motion graphics](examples/motion-graphics.qew).
See [SPEC §4.8](SPEC.md#48-keyframe-animation) for positioning and easing details.

## Status

**Implemented and tested** (`npm test`: over 300 tests, including headless-Chrome and ffmpeg integration tests that are skipped when those are not found; set `CHROME_BIN` / `FFMPEG_BIN` to point at them):
language v0.5, Timeline IR 0.5 (players also read 0.2 to 0.4), deterministic evaluator, web renderer with stall handling, opt-in Web Audio mixer,
`<qew-player>`, HTML export (embedded, directory, external runtime), video render and stills (in the browser, or on a server / CLI with ffmpeg), Studio with a visual timeline editor and a drag-and-drop Library.

New in v0.5: `const` / `param` / `var` with typed `$ref` and `${ref}` substitution, `--param` overrides, reusable `sequence` / `use`, `include` and `display` components (via the loader, see below), Timeline IR 0.5 (`variables`, clip `bind` and `file`), the Studio Library (media bin and text styles with drag-and-drop), and a reporter clip in the news lower-thirds example. Additional v0.5 work includes live controls and named states, frozen current-state output, and clip-local keyframe animation for position, scale, rotation and opacity with linear/ease-in/ease-out/ease-in-out interpolation. Remaining proposals are listed in SPEC §9.

New in v0.3: media in-points (`from`), `rate`, `pan`, `curve equal-power`, text `font`/`weight`/`italic`/`outline`,
stall handling, Web Audio mixer, `qew render` / `qew thumb`, in-browser video render, the Studio timeline editor, the examples gallery, `<qew-player autohide>`. **Removed:** the v0.1 compatibility layer (`play`, `background`,
scenes, `for`, bare `fade T`, the `stateAt` facade).

**Known limitations**
* Browser includes must be served over HTTP(S) from the entry file’s origin, or imported together through Studio’s Open project. The pure synchronous `compileTimeline(source)` API still needs an already-loaded document graph; use `compileProject` for fetching includes.
* Live variables bind text content only. The player resets them on timeline load; Studio preserves compatible live overrides across recompiles. Source downloads retain their defaults until **Make defaults** writes the selected state into the main source. Studio outputs default to **Current live values**, with **Source defaults** available as an explicit choice.
* Default audio uses `HTMLMediaElement` (tens of ms of sync jitter); use `webaudio` for sample-accurate audio clips. A video's own sound is always element-based.
* Browser autoplay policy; seeking video with sparse keyframes can be coarse in live playback (offline render waits for exact frames).
* Fades and crossfades are linear (audio can use `curve equal-power`). Text styling is font/weight/italic/outline/size/colour/position.
* Server render is serial and software-encoded; the server renders one video at a time and cannot see browser-only “Add media” files. Browser render needs WebCodecs (Chrome/Edge today; the Render dialog only offers formats the browser can encode), keeps the encoded video in memory, and needs the tab to stay visible.
* Timeline editor: it covers the core language only. Clips generated by an `every` block are selectable but edited in the source, as are `const` / `param` / `var` values and references, `sequence` / `use`, include declarations, and the `scroll`, `class` and `css` options (the inspector has no fields for them).  A track plays one clip at a time, so a clip cut short by the next one is trimmed and split at its compiled end.
* Layout: code lives in `packages/{core,loader,runtime,export,render,bin,studio,player,playground}`; the top level holds `packages/`, `examples/`, `docs/`, `editors/`, `test/` and the documents.

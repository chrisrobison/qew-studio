# Changelog

## Unreleased

* **Resizable Studio workspace:** draggable, keyboard-accessible sidebar, preview/timeline and inspector dividers; collapsible sidebar with saved browser preferences and automatic reopening when revealing source. Preview scales to the available height and composition aspect ratio; narrow screens stack the panes. Wider, two-line timeline labels prevent track metadata from stretching lanes.

* **Keyframe animation:** clip-local `animate position|scale|rotation|opacity` blocks, linear and quadratic ease-in/ease-out/ease-in-out interpolation, deterministic shared evaluation for playback, seeks, thumbnails, HTML and video output. Includes, sequence parameters and repeats retain local motion. Static scale/rotation options are also supported.
* **Animation editing:** Studio inspector controls for keyframe time/value/easing, draggable and keyboard-accessible timeline diamonds, add/delete keys and curves, source-backed undo/redo, and exact curve timing preserved across trims/splits. Added the Motion graphics gallery example, highlighting and VS Code snippets.

* **Studio Live tab:** typed variable controls grouped by component instance, validation, source-default reset, and live overrides preserved across compatible recompiles without restarting unchanged previews.
* **Named states:** save, restore, delete, import and download copied variable maps; persist per project in browser storage and `<entry>.states.json` in project ZIPs. Folder import restores state definitions without automatically applying a look. Restore validates all values before changing playback.
* **Make defaults:** the selected state becomes an undoable main-source edit using `initial NAME JSON`. Entry-file defaults apply after include expansion, support instance-specific values and JSON objects/lists, and leave shared component files and current on-air values intact.
* **Current-state output:** HTML exports, browser/server thumbnails and video renders offer Current live values or Source defaults. Jobs own a frozen timeline and local-media URLs. Added the pure `withVariableValues` helper and `variables` options on Node output functions and server requests; tests compare rendered frames with their captured live-state thumbnails.

* **Live variables:** `set(name, value)`, `get(name)`, `variables` snapshots and `variablechange` on the renderer, player element and playground. Bound text updates in place while media and the clock continue. Values are validated and copied, isolated per player, retained across seeking/looping and reset on load; canvas frames use the current evaluation too.
* **Components shelf:** drag/click reusable lower thirds, scrolling tickers and LIVE bugs into Studio, or reuse an already-displayed project component. Source includes and unique display instances are written into the script with editable parameters; portable source/asset packages, shared edits and project undo are preserved.
* **Broadcast components example:** a multi-file gallery composition uses the same three component sources as the shelf. Its live controls update guest names, role, ticker and LIVE status; source experiments configure instance parameters. Added a rendered thumbnail and tests for file loading, insertion, reuse, parameter editing, runtime isolation and exported bundles.

* Browser includes: `<qew-player>` and `<qew-playground>` load nested same-origin Qew files, compile one parent-clock timeline, and report source-aware include errors. The classic bundles include the loader; HTML exports remain precompiled.
* Studio components: collapsed, expandable groups show nested child tracks. Instance timing and parameter controls edit the parent; opening child source gives a local-time editor and updates all instances. The source-file selector includes definitions-only files, and undo/redo spans the project.
* Studio projects: import folders with relative source/media paths, save the active source, or download all source buffers and referenced local assets as a project ZIP. Server renders and thumbnails receive edited include buffers without writing them to disk.

* **`scroll N`** (text): scrolls a line right to left at N px per second, entering at the right frame edge. The news example's ticker is now one scrolling line instead of fading headlines.
* **`css "file.css"`** (top of the main file, optional, repeatable) and **`class NAME`** on any clip: style clips from your own stylesheet. The file is loaded by the player, copied or embedded by `qew build` / Studio export, and applied in `qew render`, thumbnails and Studio's browser render. Script options win over the class; Qew still owns position, opacity and fades.

## v0.5.0 (2026-12-15)

### Renamed: Cue is now Qew
The project, language and tools were renamed because the old name was already taken. Everything that said `cue` now says `qew`:

| Before | Now |
|---|---|
| Cue, Cue Studio, `cue-studio` | Qew, Qew Studio, `qew-studio` |
| `.cue` files, `text/cue`, `application/cue-timeline+json` | `.qew` files, `text/qew`, `application/qew-timeline+json` |
| `cue build / render / thumb / compile / studio` | `qew build / render / thumb / compile / studio` (`packages/bin/qew.js`) |
| `<cue-player>`, `<cue-playground>`, `CuePlayer`, `CueError` | `<qew-player>`, `<qew-playground>`, `QewPlayer`, `QewError` |
| `@cue-studio/cue-player`, `@cue-studio/cue-playground` | `@qew-studio/qew-player`, `@qew-studio/qew-playground` |
| timeline `format: "cue-timeline"`, share links `#cue=`, `window.cueStudio` | `"qew-timeline"`, `#qew=`, `window.qewStudio` |

Compatibility: players still read timelines whose `format` is `"cue-timeline"` and share links that use `#cue=`. Source files need their extension changed to `.qew`, and the old HTML element, script types and package names are gone. Entries for v0.4.0 and earlier below keep the names they were released under.

v0.5 is about naming and reusing things in a script, and about getting media into a timeline without typing. The larger runtime/animation plan that was sketched for this milestone (regions, independent component timelines, and so on) is deferred, not scheduled; SPEC §9 lists it.

### Language: values, sequences and includes
- `const`, `param` and `var` declarations with `$ref` and `${ref}` references, typed substitution (never textual), nested namespaces, circular and undefined reference errors, parameter defaults and overrides (`compileTimeline(src, { params })`, `qew --param NAME=VALUE`).
- Reusable `sequence NAME(params)` and `use NAME(args) [as INSTANCE]` with per-instance local time origin and namespace.
- `include "file.qew" [as NS]` and `display NS [as INSTANCE]` with per-instance parameters; media resolve relative to the declaring file; circular and missing includes reported with file and line. New async loader layer (`packages/loader`) keeps the core pure; the Node adapter confines includes to an authorized root (realpath, symlink-safe). The CLI and the Studio server use it; Studio's in-browser editor, the playground and `<qew-player>` compile a single script, so `include` is not available there.
- Timeline IR 0.5: `variables`, clip `bind` and `file`; `evaluate(timeline, t, context)` takes runtime variable values. v0.2 to v0.4 timelines still play.

### Studio: Library
- New **Library** tab beside the source: thumbnails of the project's images, video (hover to preview) and audio with durations, a marker on media the script already uses, search and All / Images / Video / Audio / Text filters, and five text styles (Title, Lower third, Caption, LIVE bug, Ticker line).
- **Drag onto the timeline**: a tile dropped on a track becomes a clip at the time under the pointer (snapping, Shift to bypass); audio goes to an audio track even if dropped on a picture track. Double-click, Enter or the **+** on a tile adds it at the playhead. Everything is an ordinary text edit, so undo, snapping and the inspector work as usual.
- **Drop files from the desktop** onto the Library or the timeline to add them (same as **Add media**).
- Media listing: `qew studio` serves `GET /api/library?base=...` (media under the script's folder, three levels deep, no symlinks, confined to the served root); static hosting uses the new `examples/library.json` (`node examples/make-library.mjs` regenerates it; a test checks it is current).
- A drag carries only a tile id that Studio resolves itself, so a foreign page cannot drop text into your script.

### Fixes
- **Media**: Chrome could fail a seek on a small audio or video file served without HTTP range support (GitHub Pages, simple static servers) with "demuxer seek failed", which showed as a spurious "Could not load media" warning on the landing-page demo. The player now waits for an element's metadata before seeking it and reloads an element once or twice after a network-class error before reporting it; missing or undecodable files are still reported immediately.
- **Studio**: the header no longer clips the Compile button or wraps button labels on laptop-width windows; it wraps onto a second row when it has to.

### Examples
- New opening sting `examples/media/qew-overture.mp3` (2.8 s, stereo, 57 KB, converted from the project's `qew-overture.wav`), used in the news lower-thirds and titles examples (the titles example also plays its last two chords as an outro, using `from 1.52s`, so no separate file is needed); credited in `examples/media/CREDITS.md`, listed in the Library via `examples/library.json`.
- The news lower-thirds example now plays over a reporter clip (`examples/media/reporter.mp4`, AI-generated with MiniMax H3 Swift via OpenArt.ai, 864x480; credited in `examples/media/CREDITS.md`).

### Packages
- The three versions (root, player, playground) are 0.5.0 and the bundles in `dist/` are rebuilt. The packages are published under their new names starting at 0.5.0 (`@qew-studio/qew-player`, `@qew-studio/qew-playground`); the CDN snippets point at `@0.5`, so they work once 0.5.0 is on npm. The old `@cue-studio/*` packages stay at 0.4 and should be deprecated in favour of the new ones.

## v0.4.0 (2026-12-13)

### Security and robustness
- **Studio server**: media paths are now confined to the served root. A path such as `../../x.jpg`, or a symlink pointing out of the root, is refused (a render fails with "outside the served folder"; a thumbnail draws the usual missing-media placeholder), as `base` already was. `resolveFromDisk` and the render/export APIs take a new optional `root`; the CLI leaves it unset so your own files keep working.
- **Studio server**: every request must carry this server's own `Host` (defeats DNS rebinding), browser requests with a foreign `Origin` or `Sec-Fetch-Site` are refused, and the POST endpoints accept only `application/json` (415 otherwise). A web page you visit can no longer start a render or read files through the local server.
- **Range requests** (both servers): suffix ranges (`bytes=-500`) now mean the last 500 bytes instead of `0-500`, and a range past the end of the file returns 416 with `Content-Range: bytes */size`. A malformed `%` escape in a URL returns 400 instead of crashing the static server.
- The Studio server keeps only the last three finished renders and deletes older ones; a failed or cancelled render leaves no partial file.

### Studio
- **Compile** (button and Ctrl/Cmd+Enter) now acknowledges itself: the status and the button flash and the status shows the time, so compiling an unchanged script no longer looks like nothing happened.

### CI
- The GitHub Actions workflow now runs `npm test` (with Chrome and ffmpeg, failing if either is missing so browser tests cannot skip silently) on every push and pull request. The Pages deploy runs only from `main` and only after the tests pass.

### Packages
- New npm package **`@cue-studio/cue-playground`** (`packages/playground/`, one classic script, about 36 KB gzipped). The three versions (root, player, playground) move together; a test checks that `dist/` is current and the package contents.

### New since v0.3.1
- **`<cue-playground>`** (`packages/playground/`): an embeddable editor + live preview + compact timeline as one dependency-free custom element. Debounced live compile that keeps the last good preview, `Line N, column M` diagnostics, syntax highlighting, line numbers, auto-indent, undo/redo, highlight of the lines on screen, seekable timeline with transition ramps, play/restart/scrub/mute/loop/fullscreen, Reset / Copy / Download / Share / **Open in Studio** (the edited source travels, via same-origin `localStorage` or a `#cue=` link fragment), guided experiments that edit the source text, lazy start and full cleanup. Link-supplied source cannot load external media until allowed. Standalone classic-script build: `node packages/playground/build.mjs` -> `dist/cue-playground.js`. API reference in `packages/playground/README.md`.
- Landing page: the hero is now a live, editable playground; new "Cue in eighteen seconds" flagship (`examples/cue-in-18-seconds.cue`, with portrait and square variants as explicit source edits).
- Example media is now real: the generated gradient images and the colour-bar test video are replaced by Unsplash photos and two CC0 time-lapse clips (`examples/media/CREDITS.md`).
- Examples gallery is interactive: open any example to edit it, run its suggested experiments (new `experiments` field in `examples/index.json`) and send your version to Studio. Added a live 300x250 banner (`rich-media-300x250.cue`).
- New language tour `docs/` with editable demos for timing, relative timing, names, tracks, transitions, pools, repetition, musical time and audio automation.
- Examples reworked so their experiments work: the slideshow's photos now live until the next one has dissolved in (change `crossfade` in one place); first-cue's first clip has no fixed length; the lyric video states plainly that a `bpm` change does not re-time its soundtrack.
- Studio opens a composition handed over by the playground (`#handoff` or `#cue=`).
- `GUIDE.md`: a guide to the language for content creators, with a one-page cheat sheet and a common-mistakes section; linked from the README and the landing page.
- Syntax highlighting in Studio's source editor (tabs are flagged), and a VS Code extension in `editors/vscode/` (grammar, snippets, comment toggling).

## v0.3.1

- `@cue-studio/cue-player` npm package (`packages/player/`; briefly published as `@cdr420/cue-player`, now deprecated): the `<cue-player>` web component as one dependency-free file that includes the compiler, for CDN use (`<script src="https://cdn.jsdelivr.net/npm/@cue-studio/cue-player@0.3">`) or `import '@cue-studio/cue-player'`. Types included. Build with `node packages/player/build.mjs`.
- Landing page redesign with a live demo (script lines light up as their clips play) and a real Studio screenshot.
- MIT license.

## v0.3.0

**Language and runtime**
- Media in-points (`from`), playback `rate`, audio `pan`, `curve equal-power` for fades and crossfades.
- Text styling: `font`, `weight`, `italic`, `outline`.
- Stall handling: the clock holds while media buffers, with `stalled` / `resumed` events.
- Opt-in Web Audio mixer (`webaudio`) for sample-accurate loops, in-points and pan.
- DOM player fixes: declared track layers now set the stacking order; centered text no longer wraps at half the frame width.
- Removed the v0.1 compatibility layer (`play`, `background`, scenes, `for`, bare `fade T`, `stateAt`).

**Output**
- `cue render` / `cue thumb`: offline video and stills (headless Chrome + ffmpeg), with a shared offline audio mixdown.
- In-browser video render with WebCodecs and built-in WebM/MP4 muxers (no server, no dependencies); canvas painter with pixel-parity tests against the DOM player.
- `cue studio` server for server-side thumbnails and renders.

**Cue Studio**
- Visual timeline editor: drag, trim, split, snap, move between tracks, reorder layers, fade handles and fade events, properties inspector for every option, relative-timing editor, pools, undo/redo. The `.cue` text stays the source of truth (`core/edit.js` makes formatting-preserving edits).
- Mixer toggle, Thumbnail and Render dialogs ("This browser" or "Server").

**Player and examples**
- `<cue-player autohide>`: opt-in controls that hide until playback starts, fade when idle and return on movement; `cue build --autohide`.
- Twelve examples (signage, kiosk, presentation, broadcast, event, social, music, slideshow, audio) and a gallery page with previews.

## v0.2.0
- Timeline IR, deterministic evaluator, `<cue-player>`, HTML export, Studio inspector.

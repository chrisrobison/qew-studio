# Qew v0.5 specification

Qew is a human-readable language for describing media over time. This document defines the language, its
execution model, and the compiled timeline format. Everything in this document is implemented and covered by the tests in this repository, except section 9
(**Proposed**), which is not. Sections marked *v0.5* are new in v0.5; §9 lists what is deliberately left out.

Qew is independent of any application. The core (`packages/core/`) has no DOM, I/O or application dependencies.

## 1. Pipeline

```
.qew source --parse--> AST --compile--> events --normalize--> Timeline IR --evaluate(t)--> state
                                                                  |
                                    <qew-player> / exported HTML / Studio  (one renderer: packages/runtime/player.js)
```

`compileTimeline(source)` runs the whole front half. `evaluate(timeline, t)` is a pure function: the state at
`t` depends only on the timeline and `t`, never on history. Renderers must not derive state any other way.

## 2. Source syntax

* Indentation (spaces only, no tabs) groups lines. A line is a *command*, a *block header*, or a *property*.
* Words are separated by whitespace; `"quoted strings"` use JSON escapes. `# ` (hash + space) starts a comment
  anywhere on a line; `#fff` is a plain word (a color).
* Errors are reported as `Line N: message`. Unknown commands, unknown or inapplicable options, duplicates, bad
  numbers and malformed times are errors; nothing is silently ignored.

### 2.1 Composition settings (top level)

| Line | Meaning | Default |
|---|---|---|
| `show "Title"` | title | `Untitled` |
| `size 1920x1080` | composition size in px; all px values are in this space | `1920x1080` |
| `fps 30` | nominal frame rate (informational for the web renderer) | `30` |
| `duration 20s` | composition length | `120s` |
| `bpm N`, `key X` | tempo (used by `bars` durations); key is informational | `85`, `Am` |
| `seed fixed\|daily\|per-airing\|session` | pool selection mode | `fixed` |
| `track NAME layer N` | explicit stacking order (see 4.3) | by appearance |
| `initial NAME JSON` | entry-file variable default, applied after namespacing; one line per variable (10.7) | declared `var` value |
| `css "file.css"` | optional stylesheet for the web player, exports and file renders; repeatable, main file only. Style clips with `class` | none |

### 2.2 Time values

`500ms`, `1.5s`, `2m`, `1h`, `4 bars` (4/4 at the composition `bpm`). Sub-millisecond values are not rounded.

### 2.3 Blocks and relative timing

```
at 7s                      # absolute: seconds from the start of the enclosing block (0 at top level)
  ...
every 32 bars              # repeat; children run once per period until the composition ends
after NAME [+|- T]         # = at NAME.end
with NAME [+|- T]          # = at NAME.start
at NAME.start|end [+|- T]
```

Blocks nest; `at` offsets add up, and inside `every` an `at` is relative to the start of that iteration. Any clip
or fade may be named with `as NAME`. Names are file-global. `NAME.end` needs a known duration (`duration`, or a
`fade`'s `over`); references may point forward; cycles and unknown names are compile errors; a reference
into a repeat from outside it is an error; a computed start before 0 is an error. All timing resolves to absolute
seconds at compile time.

### 2.4 Clip commands

```
video  "file.mp4" [options]        audio "file.mp3" [options]
image  "file.png" [options]        text  "string"   [options]
video choose POOL ...              text choose POOL ...       # deterministic pick, see 2.6
```

Options may be written inline, as indented property lines under the command, or mixed:

| Option | Applies to | Meaning |
|---|---|---|
| `on track NAME` | all | target track. Defaults: video `background`, audio `music`, image `overlay`, text `text` |
| `as NAME` | all | name for relative timing |
| `duration T` | all | clip length; omitted = until replaced, `stop`, or the end |
| `volume 0..1` | audio, video | base volume (default 1) |
| `loop` | audio, video | loop the media for the clip's lifetime |
| `opacity 0..1` | visuals | base opacity (default 1) |
| `scale N`, `rotation N` | visuals | finite uniform scale ≥ 0 (default 1), rotation in degrees (default 0) |
| `fade in T [out T]`, `fade out T` | all | fade-in / fade-out ramps |
| `crossfade T` | all | overlap with the clip being replaced (4.5); cannot combine with `fade in` |
| `position P` | visuals | `center top bottom left right top-left top-right bottom-left bottom-right`, or `X% Y%` |
| `width N`, `height N` | video, image | px (composition space) or `%` of the frame |
| `fit contain\|cover\|fill` | video, image | how media fills its box (video default `cover`, image `contain`) |
| `size N` | text | font size in px |
| `color C` | text | CSS color (`"#fff"`, `red`, `"rgb(0 0 0)"`) |
| `font "Family"` | text | font family (letters, digits, space and `. , ' -`); falls back to the system UI font |
| `weight normal\|bold\|100..900` | text | font weight (default 700) |
| `italic` | text | italic style |
| `outline C [W]` | text | text outline of colour `C` and width `W` px (default 2); replaces the soft shadow |
| `scroll N` | text | scroll the line right to left at `N` px per second, entering at the right edge when the clip starts (a ticker). No wrapping; `position` sets the vertical place only |
| `class NAME` | all | CSS class(es) for the element, e.g. `class "headline breaking"`. Rules from the `css` file apply to it; properties the script sets explicitly (`size`, `color`, ...) still win, unset ones come from the class. Position, opacity and fades stay under Qew's control |
| `from T` | audio, video | media in-point: the clip starts `T` into the file |
| `rate N` | audio, video | playback rate 0.25..4 (default 1). The clip still lasts `duration` on the timeline |
| `pan -1..1` | audio | stereo position (needs the Web Audio mixer, 6.2) |
| `curve linear\|equal-power` | audio, video | gain curve of fades and crossfades on the sound (default `linear`) |

### 2.5 Other commands

* `fade TRACK to V over T [as NAME]` — automation (4.6). `V` is 0..1.
* `stop` — ends every clip at this instant; clips that would start later are ignored (with a warning).

### 2.6 Pools

`pool NAME` followed by indented quoted strings. `choose POOL` picks `hash(seed:eventId)`, so a given seed and
script always give the same choice, and seeking never changes it.

The `seed` setting chooses the seed string: `fixed` uses a constant, `daily` uses the date, and `per-airing` and `session` use a
single per-script value unless the host passes its own seed (`compileTimeline(source, { seed })`), so today they do not by
themselves vary between plays. Inside `every`, each repeat has its own event id, so each repeat can pick differently.

### 2.7 Removed since v0.2

The v0.1 compatibility layer is gone: `play` (use `audio`), `background` (use `video`/`image`), named scene
presets, `for` (use `duration`), the bare `fade T` shorthand (use `fade in T`), and the `stateAt`/`example` facade.

## 3. Execution model

1. All times are seconds from composition start. `t` is clamped to `[0, duration]`.
2. A clip is **active on the half-open interval `[start, end)`**. At `t = start` it is active; at `t = end` it is
   not. At `t >= duration` the composition has *ended*: nothing is active.
3. State at `t` is a pure function of `(timeline, t)`. Sequential playback and seeking produce identical state.
4. Media position for an active clip is `localTime = t - start`; looping media use `localTime mod mediaDuration`.
   (The core does not know media lengths; renderers apply this.)

## 4. Timeline semantics

### 4.1 Lifetimes

`end = min(start + duration, composition duration, stop time, replacement)`. A clip with no `duration` lives until
it is replaced, a `stop`, or the end of the composition. Clips that start at or after the composition end are
dropped. A clip whose computed length is zero is dropped with a warning.

### 4.2 Replacement

Each track holds at most one clip at a time. A clip starting on a track replaces whatever is active there: the
earlier clip's `end` becomes the new clip's `start` (a hard cut; at that exact instant only the new clip is
active). If an earlier clip had a shorter explicit `duration`, there is simply a gap. Two clips starting at the same instant on one track: the later one in the
script wins and the other is dropped with a warning. Different tracks never interact.

### 4.3 Layering

Tracks are painted in order of **layer**, lowest first (bottom to top). Default layer = order of the track's first
clip in the script (earlier = lower). `track NAME layer N` overrides; ties keep script order. Within a track a later-starting clip paints above an earlier one
(this is what makes crossfades work). Audio is mixed additively; audio clips occupy tracks like any other.

### 4.4 Fades

`fade in D`: gain ramps linearly 0 → 1 over `[start, start + D]`. `fade out D`: 1 → 0 over `[end - D, end]` (anchored to
the clip's *final* end, including a replacement or `stop`). Gain applies to opacity (visuals) and volume (audio, and
the sound of video). Ramps are independent and multiply; if `in + out` exceed the clip length they overlap
and the product applies. At `t = start` the fade-in value is exactly 0.

### 4.5 Crossfade

`crossfade D` on a clip that replaces an active clip `P` on the same track, at time `S`:

* `P` is kept alive until `min(P.end, S + D)` — if `P` had no explicit end it is **extended** past `S` by `D`.
* The incoming clip ramps in over `[S, S+D]` (its `transitions.in` is `crossfade`).
* **Visuals:** `P` stays fully opaque underneath while the incoming clip fades in above it (a true dissolve, with no dip
  through the background). **Audio** (and a video's sound): both sides ramp linearly, out `1 → 0` and in `0 → 1`; with `curve equal-power` on both
  clips the gains follow `sin`/`cos` so total power stays constant through the fade.
* `P` leaves exactly at `S + D`, where the incoming clip reaches gain 1.
* `D` longer than the incoming clip is clamped (warning). If `P` ends before `S + D` by its own `duration`, it ends
  there and the crossfade is shortened (warning). With nothing to cross, `crossfade D` acts as `fade in D`.
* A crossfade replaces the outgoing clip's own `fade out`.

### 4.6 Fade automation

`fade TRACK to V over D` at time `S` binds to the **newest clip alive on `TRACK` at `S`** (`start <= S < end`) and
animates its *level*: audio → absolute volume; visuals → opacity multiplier (and video sound). The ramp starts from the
level at `S` (including an earlier ramp still in progress), is linear over `[S, S+D]`, and holds `V` until the clip
ends. It never carries over to a later clip. A fade with no active clip is dropped with a warning.

### 4.7 Levels

```
audio : volume  = L(t) · g(gIn) · g(gOut)                 L starts at props.volume
video : opacity = props.opacity · L(t) · gIn · gOutVis    L starts at 1;  volume = props.volume · L · g(gIn) · g(gOut)
image, text : opacity = props.opacity · L(t) · gIn · gOutVis
```
`gOutVis` is 1 for a crossfading outgoing visual, otherwise `gOut`. `g` is the identity, or `x → sin(x·π/2)` for `curve equal-power`.

### 4.8 Keyframe animation

Visual clips (text, image, video) accept one indented `animate PROPERTY` block per property. Audio clips do not.

```qew
text "Move" duration 4s position center
  animate position
    0s 50% 110%
    2s 50% 50% ease-out
  animate scale
    0s .5
    2s 1 ease-in-out
  animate rotation
    0s -20
    2s 0
  animate opacity
    0s 0
    1s 1 ease-in
```

Each line is `TIME VALUE [EASING]`; position uses `TIME X% Y% [EASING]`. One or more keyframes are required;
all frame lines in a block have the same indentation. Times are relative to the clip start, use normal Qew units
(including bars at the entry composition BPM), and must be finite and strictly increasing after conversion.
Signed times are accepted, including pre-roll keys before zero. Keys may lie beyond the clip end; they do not extend its lifetime.
Whole-token compile-time `$ref` parameters/constants work in frame times, values and easing names; runtime variables do not.

Scale is a finite nonnegative multiplier; zero hides the geometry. Rotation is finite degrees with explicit unwrapped
values: `0` to `360` makes one turn. Opacity is in [0,1]. Position requires finite percentages, may be offscreen,
and moves the anchor in composition coordinates. The clip's static `position` still determines its box origin and text
alignment, so these do not drift as it moves. Named edge margins apply to static positions; animated coordinates are exact percentages.
Full-frame media move their entire fitted box, with the animated coordinate identifying its center. Scale and rotation
act around the anchor (the center for full-frame media). Rotation is applied after uniform scale. Scrolling text may
animate scale, rotation and opacity; combining `scroll` with animated position is an error.

Easing belongs to the **arriving** keyframe and defaults to `linear`. For segment progress u clamped to [0,1]:
`linear = u`; `ease-in = u²`; `ease-out = 1-(1-u)²`; `ease-in-out = 2u²` below .5, else `1-2(1-u)²`.
The first/last value holds before/after the keyed range; a single key holds throughout. Animated values replace
static values. Opacity then multiplies existing fades and track automation; it does not change audio gain.
The pure evaluator supplies effective `layer.props` plus optional `layer.motion` (position, scale, rotation).
DOM playback, exact seeking, canvas thumbnails and both video render paths use this evaluation, without CSS tween clocks.
Moving or reusing a clip carries its local animation. Start trims and the second half of a split shift all keyframe times,
retaining pre-roll and future keys so an eased segment is preserved exactly.

## 5. The Timeline IR

Plain JSON, `format: "qew-timeline"`, `version: "0.5"` (players also accept 0.2 to 0.4, and the format name `"cue-timeline"` that versions up to 0.4 wrote before the language was renamed Cue to Qew; v0.5 adds `variables` and optional clip fields including `bind`, `file`, `components` and `animations`):

```jsonc
{
  "format": "qew-timeline", "version": "0.5",
  "composition": { "title", "width", "height", "fps", "duration", "bpm", "key", "stopAt": null },
  "variables": { "story.title": { "value": "…", "type": "string" } },               // v0.5: runtime variables, initial values
  "tracks": [ { "id": "background", "layer": 0, "kind": "visual|audio|mixed" } ],   // bottom to top
  "clips": [                                                                         // sorted by start
    { "id", "line", "name?", "track", "type": "video|audio|image|text",
      "source": "path as written|null", "text": "string|null",
      "start": 0, "end": 8,
      "props": { "volume", "loop", "from", "rate", "pan", "curve", "opacity", "fit", "position", "width", "height",
                 "size", "color", "font", "weight", "italic", "outline" },   // only those that apply to the type
      "transitions": { "in": null | {"type": "fade|crossfade", "duration"}, "out": null | {...} },
      "automation": [ { "property": "volume|opacity", "to", "start", "end", "line" } ],
      "bind": [ "literal", { "var": "story.title", "path?": ["member"] } ],   // v0.5, text clips only: template over runtime variables
      "file": "overlays/ticker.qew" } ],                                       // v0.5: declaring file when not the entry file
  "warnings": [ { "line", "message" } ]
}
```

`source` is the path exactly as authored; resolving it (relative to the `.qew` file, the page, or an asset map) is the
renderer's job. A renderer may ignore `warnings`. `evaluate(timeline, t, context?)` (`context = { variables }`, §10.4) returns `{ time, duration, ended, layers }`
with each layer's `opacity`, `volume`, `localTime`, `props`, in paint order.

Animated clips optionally carry `animations: [{ property, line, keyframes: [{ time, value, easing, line }] }]`.
Frame times are clip-local seconds. Values are numbers, or `{x,y}` percentages for position. Unanimated clips omit
this field; static scale/rotation are optional properties with renderer defaults 1/0. Existing IR remains readable.

## 6. Web runtime

`packages/runtime/player.js` (`QewPlayer`) maps `evaluate()` onto `<video>`, `<audio>`, `<img>` and `<div>` elements inside
a fixed-size stage scaled to its container (composition px stay meaningful). Behavior:

* Each frame (requestAnimationFrame): `t = base + (now - wallStart)`, `evaluate`, then update opacity, z-order,
  volume, mount/unmount elements. No state is accumulated between frames, which is why seeking is exact.
* Seeking sets each active media element to its media position (`mediaPosition()`: `from + localTime · rate`; looped media
  wrap within `[from, duration)`); media within 20 ms is untouched.
  While playing, drift under 0.3 s is tolerated and larger drift is corrected. Finished non-looping media hold the last frame.
* Media starting within 3 s is preloaded. Finished clips release their element and source.
* At the end: `ended` fires once, playback stops at `duration`, the stage empties. `play()` after the end restarts.
* **Stalls:** if an active media element has `readyState < 3` while playing, the clock holds (other media pause) and the
  player emits `stalled`; when data arrives it emits `resumed` and continues from the same time. After `stallTimeout`
  (8 s) a clip that still has not loaded is skipped so a dead file cannot freeze the show; `error`/`mediaerror` clips never stall.
* Autoplay blocked: the player pauses and reports `autoplayblocked`; `<qew-player>` shows a play button.

### 6.1 Layout and the canvas painter

`packages/runtime/layout.js` is the single description of where a clip goes: `boxSpec` (full-frame vs anchored box, in
composition pixels), `textSpec` (font, weight, italic, outline or shadow, a width cap of 90% of the frame) and `wrapPlan`
(greedy line breaking like CSS `pre-wrap`). The DOM player turns these into CSS; `packages/runtime/painter.js`
(`CanvasPainter`) turns the same specs into canvas drawing, using the same `evaluate()` state and paint order.
The painter is an **output path** for file renders and thumbnails (`renderStill(timeline, t)` returns an image Blob; a
hidden `QewPlayer.renderAt` makes sure every video is really at time `t` first). Viewing in the browser and in exported HTML
always uses the DOM player. `test/painter.test.mjs` renders the same scripts both ways in Chrome and requires near-identical pixels
(a mean difference under 1 of 255, except sub-pixel glyph advance on soft-wrapped lines).

### 6.2 Web Audio mixer (opt-in)

`QewPlayer` option `webAudio: true` (`<qew-player webaudio>`, `qew build --webaudio`) plays `audio` clips through
`packages/runtime/mixer.js` instead of `<audio>` elements. Each file is fetched and decoded once; each clip is an
`AudioBufferSourceNode` with `loop`/`loopStart = from`/`playbackRate = rate`, a gain node following the evaluator's
volume (smoothed over 10 ms) and a `StereoPannerNode` for `pan`. This gives sample-accurate loops and in-points and
makes `pan` possible. The timeline clock stays authoritative: a voice more than 50 ms from where the timeline says it
should be is restarted. A file that is still decoding holds the clock like buffering media; one that fails to decode
(or times out) falls back to an `<audio>` element. A suspended `AudioContext` (no user gesture yet) reports
`autoplayblocked`. A video's own soundtrack always stays on its `<video>` element.

## 7. Export, embedding and rendering

### 7.1 Export and embedding

* `packages/bin/qew.js build file.qew -o out.html [--embed-assets]` / `-o dist/` / `--runtime-url URL` (see README).
  The exported page contains the Timeline IR and the runtime; no parser and no `.qew` source.
* `<qew-player>` (`packages/runtime/qew-player.js`): `src`, `controls`, `autohide`, `autoplay`, `loop`, `muted`; `autohide` is opt-in and only meaningful with `controls`: the bar stays hidden until playback starts or the pointer moves, fades out after 2 s idle while playing (`autohide="3000"` sets the delay in ms), returns on pointer movement or keyboard focus, and stays visible while paused, stalled or ended (the fade is instant under `prefers-reduced-motion`; the bar is `part="controls"`); inline
  `<script type="text/qew">`; or a compiled `<script type="application/qew-timeline+json">`; or `el.timeline = ir`.
* Exported pages host the same `<qew-player>` element, so the three distribution paths share one renderer.

### 7.2 Offline render (headless Chrome and ffmpeg)

```sh
node packages/bin/qew.js render show.qew -o show.mp4 [--fps N] [--crf N] [--no-audio]   # .mp4 .mov .m4v .webm
node packages/bin/qew.js thumb show.qew -t 5s -o frame.png                                # one frame, .png or .jpg
```

Frames: headless Chrome loads the exported page at exactly the composition size and, for each frame time
`i / fps`, calls `QewPlayer.renderAt(t)`, which draws the state at `t` and resolves only once every visible video is
seeked to its media position and every image is decoded. The screenshot is piped to ffmpeg. This is the same renderer
and the same `evaluate()` as playback, so a rendered frame equals the paused player at that time.
Audio: the mix itself is `packages/core/mixdown.js` (pure; shared with the browser render, which decodes with
`decodeAudioData` in `runtime/offline-audio.js`); `packages/render/audio.js` decodes each audio file and each video's soundtrack
with ffmpeg and mixes the whole timeline at 48 kHz stereo using `clipLevels()` (gain evaluated every 10 ms and interpolated), `mediaPosition()`
(in-point, rate, loop; linear resampling) and `pan` (balance law), then clips at ±1. Files with no audio are skipped
(a warning for `audio` clips). Requires Chrome (`CHROME_BIN`) and ffmpeg (`FFMPEG_BIN`); a `stop` shortens the output.
Memory: decoded audio is held as 32-bit float stereo (about 23 MB per minute per distinct file).

### 7.3 Browser render

`packages/runtime/video-render.js` (`renderVideo(timeline, opts)`, `videoSupport()`) renders a file with no server: the canvas painter
draws each frame from a hidden `QewPlayer.renderAt`, `VideoEncoder` (VP9 or VP8 for WebM; H.264 for MP4) encodes it, the soundtrack
is the same core mixdown encoded with `AudioEncoder` (Opus / AAC), and the dependency-free muxers in `runtime/mux/` write the file
(WebM with SeekHead and Cues; MP4 with `moov` first). Frames are timed `i / fps`, so a render is deterministic and independent of playback speed.
Odd frame sizes are padded to even. `videoSupport()` reports what this browser can encode; unsupported audio codecs drop the sound with a
warning. The tab should stay visible while rendering. The result is a Blob. The Node/ffmpeg renderer (7.2) remains for pixel-exact DOM
output, H.264/AAC on every platform and headless use.

## 8. Studio

### 8.1 Studio server

`qew studio [--port N] [--root DIR] [--open]` serves the project folder and a local API (`packages/studio/server.js`):
`GET /api/capabilities`, `POST /api/thumb {source, base, at, format}` → image, `POST /api/render {source, base, format, fps, crf, audio}`
→ an NDJSON stream of `progress` / `done` / `error` records, and `GET /api/files/NAME` (Range supported) for the result. `base` is the URL
folder the script's media paths are relative to and must stay inside the served root. One render runs at a time (others get 409);
closing the connection cancels it. It binds to 127.0.0.1. Studio's Thumbnail and Render buttons use this API; without it they are disabled.

### 8.2 Timeline editor and the edit engine

Studio's timeline is an editor, but the script remains the single source of truth. `packages/core/edit.js` is a pure
text-to-text edit engine: `outline(text)` finds each line's role (setting, track, pool, block, clip, property line, fade) and
token positions; operations (`setOption`, `setClipContent`, `setClipPool`, `updateFade`, `setBlockTiming`, `moveNode`,
`trimClip`, `splitClip`, `addClip`, `addFade`, `deleteNode`, `duplicateNode`, `setTrackLayer`, `renameTrack`, `setPool`,
`renamePool`, `deletePool`, `setSetting`) change only the characters they must, so comments, spacing, property lines and
line endings are preserved. Each operation re-compiles its result and throws `EditError` instead of turning a valid script into
an invalid one. Moving a clip rewrites the timing of the block it is alone in (`at 4s`, `after intro + 1s`, ...); when the
block holds other items the clip is split into a block of its own, so neighbours stay put. `studio/editor.js` is only UI on
top of this. Notes: a track plays one clip at a time, so a clip's compiled end can be cut short by the next clip on its track;
trimming and splitting use the compiled end. Clips generated by `every` are not edited directly, and the editor has no controls for the v0.5 constructs (`const`, `param`, `var`, `$` references, `sequence`/`use`, include declarations) or for `scroll`, `class` and `css`: these are edited in the source.

The Animation inspector adds a keyframe at the playhead and edits local time, value and incoming easing.
Selected clips expose one timeline lane per animated property. Drag a diamond to retime it (Shift bypasses snapping),
click to seek, or double-click to reveal its source. Focused diamonds accept arrow keys (one frame, Shift = .1s)
and Delete/Backspace to remove that key. Deleting the last key removes its block. Invalid edits leave the source unchanged.
All animation edits use source history and undo/redo, including edits made in a shared component source buffer.

### 8.3 Component groups and source buffers

The compiled timeline optionally carries `components`: `{ id, name, module, file, ownerFile, line, parent, trackPrefix, variablePrefix, params, start, end }`. `id` identifies an expanded occurrence, including repeat iterations; `parent` is its enclosing component ID or null. `file` names the included source, while `ownerFile` and `line` locate its `display` instruction. Bounds use the parent composition clock and the surviving child clips. Each child clip carries its outer-to-inner `components` ID array as well as its source `file` and `line`. Playback continues to use the ordinary flat tracks and clips.

Studio draws expandable component groups from this metadata. Opening a child source presents that instance’s tracks and clips in local time and removes its namespace for editing; the preview stays on the parent clock. A shared source buffer is used by every instance of a file. Project undo/redo snapshots all source buffers. Instance timing and parameter overrides edit the owning `display`, while child edits change the shared included file. Included-file composition settings remain subordinate to the entry file. Source files without a displayed instance are edited in the text panel.

Studio saves individual source files or a project ZIP with relative paths and referenced local assets. Server thumbnail/render requests may carry a `sources` object mapping relative included-file paths to edited source strings. These buffers override disk reads for that render, without writing the include files; their paths remain confined to the served root, including symlink checks. Browser-only media are still unavailable to the server.

## 10. Values, includes and sequences (v0.5, implemented)

### 10.1 `const`, `param`, `var`

```
const navy "#08204a"              # immutable; resolved at compile time
param stationName "NEWS 24"       # configurable per instantiation; a default is optional
var   story.title "Top story"     # mutable at runtime; its initial value goes in the IR
var headlines                     # an indented block is a list ...
  "One"
  "Two"
const brand                       # ... or, with `key value` lines, an object
  name "NEWS 24"
  size 48
```

* Value types: string, number, boolean, color (a `#hex` word or string), time (`5s`, unquoted), list, object. Dotted names
  (`story.title`) form namespaces; a name cannot be both a value and a namespace (`story` and `story.title` conflict).
* References: `$name.path` as a whole token, and `${name.path}` inside a quoted string (`$${` writes a literal `${`).
  They are valid in clip options and content, block times (`at $when`), `use` arguments and `display` parameters.
* **Substitution is typed.** The parser keeps tokens as written; the linker (`core/link.js`) substitutes a *value* into the
  token stream (strings are re-quoted as one token) and re-parses the clip, so a value can never add options or change the line.
  No JavaScript is ever evaluated.
* `const` and `param` values resolve at compile time; a `const` or a default may reference other consts and params but not a `var`.
  Unknown names, circular references, wrong parameter types (`parameter 'size' expects number, got string`), unknown parameter
  overrides and missing required parameters are compile errors with file and line. Every declaration is validated, used or not.
* `var` references are only legal as text content (`text $story.title`, `text "${a}: ${b}"`); the clip then carries a `bind` template and its
  `text` is the initial rendering. Using a `var` elsewhere (a colour, a time) is an error until those properties become animatable bindings.
* Entry-file parameters are overridden with `compileTimeline(src, { params })` or `qew … --param NAME=VALUE`.

### 10.2 Sequences

```
sequence lower-third(name, role)
  at 0s
    text $name on track name duration 5s as who
at 5s
  use lower-third("Christopher Robison", "Host") as host
```

`use` expands the body at the enclosing block's origin (a local time origin), with its parameters bound as constants.
Event names are qualified by the instance (`host.who`); unnamed instances are `lower-third#1`, `#2`, ... Tracks are **not** qualified
by a sequence instance, so successive instances replace each other on a shared track. Names referenced with `after`/`with`/`at NAME.start`
inside a sequence are local to the instance. Sequences may use other sequences (depth limit 32).

### 10.3 Includes, components and the loader

```
include "branding.qew"                          # definitions only: consts, params, vars, sequences, pools are merged in
include "overlays/ticker.qew" as ticker         # a component: namespaced; show it with `display`
at 0s
  display ticker as top                          # one instance; `as` is optional
    param speed 200                              # per-instance parameter override
  display ticker as bottom
```

* Paths resolve relative to the file containing the `include`; **media resolve relative to the file that names them**
  (the IR stores them relative to the entry file, so exports collect every asset unchanged).
* A component instance gets its own namespace: event names, tracks, pools and variables are prefixed by the instance
  (`top.strip`, `top.headlines`), so instances never collide, and `player.set("top.headlines", …)` addresses them. Timeline
  settings (`show`, `size`, `duration`, ...) of an included file are ignored; the entry file's win. `$ns.NAME` reads a component's constants.
* An included file is parsed once per load (cache keyed by canonical path). Circular includes, missing files, and syntax or timing
  errors in included files are reported as `overlays/ticker.qew: Line 12: …`.
* The core stays pure and synchronous: `compileTimeline` throws `has not been loaded` for an unresolved `include`. The async **loader**
  (`packages/loader/loader.js`: `loadDocument`, `compileProject`, `fetchReader`) reads and parses files through a `read(path)` you supply, then
  hands the core a document graph. `packages/loader/node.js` (`compileFile`) reads from disk and confines every include to an authorized
  `root` (default: the entry's folder) with `realpath`, so `..` and symlink escapes are rejected. The CLI (`compile`, `build`, `render`,
  `thumb`) and the Studio server go through it. Studio’s browser editor, the playground and `<qew-player>` also load includes asynchronously. Browser fetches are restricted to HTTP(S) on the entry file’s origin. The player emits `ready` only after the whole document graph compiles; a newer load supersedes an unfinished older load.

### 10.4 Evaluation context

`evaluate(timeline, t, context)`: `context.variables` maps variable names to current values and overrides the IR's initial values. The
result depends only on `(timeline, t, context)`: no clock, DOM or network is consulted, and a context is never retained between calls.
The player supplies its current variable overrides to evaluation. Live text updates through `set` are implemented below; event logs and deterministic replay remain deferred.

### 10.5 Live player variables

`QewPlayer`, `<qew-player>` and `<qew-playground>` expose `set(name, value)`, `get(name)` and a `variables` snapshot. Names must match a declared runtime variable in the IR, including its instance prefix (`guest.name`, `ticker.headline`); object members are replaced by setting the declared object variable as a whole. `set` returns the player for chaining. It throws before changing state for unknown names (`RangeError`) or incompatible types (`TypeError`). Strings represent the language’s string, color and time values; numbers must be finite. Arrays and plain objects must contain finite, acyclic JSON values. Values, snapshots and event payloads are copied at the API boundary.

Updates redraw bound text immediately, without recompiling, replacing media elements or advancing/seeking the clock. Values apply to future clips too, survive pause/seek/loop, and reset on timeline load. Every successful update emits `variablechange` with `{ name, value, previous }`. A player’s overrides never mutate the shared Timeline IR or another player. `evaluate` remains a pure function of its explicit context. The canvas frame source paints that same evaluation result when its player has live overrides.

Runtime changes do not themselves rewrite Qew source or enter source undo history. Studio can freeze them for output or explicitly write a saved state as entry-file initial values (10.7–10.8). Event-log replay remains future work.

### 10.6 Components shelf

Studio’s Library includes built-in lower-third, ticker and LIVE badge components sourced from `examples/components/`, and project tiles for components already displayed in the timeline. Adding one inserts a file include (reused when present) and a uniquely named display at the playhead/drop time. Parameter overrides are written as typed Qew values. Built-ins are packaged with their referenced local sources and assets under a free project path, preserving relative paths; they never overwrite existing source buffers or imported assets. Subsequent instances reuse the imported source, while project tiles reuse the current shared source. A source-file switch while an import loads cancels that insertion. Undo restores the source buffers and instance registry; imported media remain available like other added media.

### 10.7 Entry-file initial values

`initial NAME JSON` is a top-level main-file directive. `NAME` is a complete runtime variable name after component expansion, such as `guest.name` or `top.ticker.headline`. `JSON` is a single-line JSON value: string, finite number, boolean, list, object or null, subject to the variable’s declared type. Quoted strings inside JSON are literal; `${...}` is not interpolated. A `# ` comment outside JSON strings may follow the value. Duplicate names, unknown variables, invalid JSON, incompatible types and use inside included files are errors with source lines.

Initial overrides are applied after all variable bindings have been checked and namespaces expanded. The resulting IR variable values and bound clip text both reflect the overrides. They do not rewrite declarations or affect compile-time constants, parameters, timing or property bindings. This lets an entry file give two instances different defaults while preserving their shared source. Studio’s Make defaults operation updates or appends these lines, preserves other source lines/comments/EOLs, and records a normal source undo step. It preserves the values currently on air; Reset live values then adopts the newly saved defaults.

### 10.8 Studio live controls, states and output snapshots

Studio generates type-appropriate controls grouped by the component’s `variablePrefix` (with top-level variables under Show). Live edits validate before applying. Compatible overrides survive source recompilation; removed variables or incompatible types drop their overrides. Recompiling an unchanged timeline does not recreate its player. Saved states are independent variable maps. Restore validates all supplied entries before applying any, and leaves newly added variables that were not in a saved state unchanged.

State documents use `{ format: "qew-live-states", version: 1, project: ID, states: [{ name, values }] }`. Names are trimmed, nonempty and at most 80 characters; each document has unique names and finite acyclic JSON data. Browser storage is scoped by project identity. Project ZIPs include `<entry>.states.json` beside the entry source; folder import treats this file as authoritative. Standalone state import merges named entries. A stored look does not apply automatically when a project opens. Malformed state data is reported without rewriting source.

`withVariableValues(timeline, values)` returns a deep-copied IR with validated variable initial values and refreshed bound clip text. Studio captures this snapshot plus source buffers, base URL and independent local-media URLs when starting HTML export, a thumbnail or a video. The Current live values/Source defaults selector determines the map. Browser and server render paths consume that same snapshot; the server compiles source and validates the request’s `variables` before freezing it. Node build/render functions accept `variables` as well. The preview can continue changing while an output job retains its captured state. Event-log animation and replay during output remain outside this feature.

## 9. Proposed (not implemented)

* Fade and crossfade curves beyond linear/equal-power; per-clip audio effects; `pan` for a video's soundtrack.
* Text: alignment, background boxes, per-letter animation; interaction triggers.
* **Deferred (not scheduled).** The rest of the original v0.5 plan was set aside to keep the language small: `region` and a shared styling system, shapes, `marquee`, `duration infinite` and recurring schedules, independent component timelines, runtime batch updates, component/trigger APIs and event-log orchestration, `when`/`transition`, clock binding, event-log replay, transparent export, external data/control integrations, and a set of correctness changes. Implemented additions include §4.8 (keyframe animation), §10 (values, sequences, includes, live controls) and the Studio Library.
* Studio: presets of whole sequences (the Components shelf is implemented).
* GIF/image-sequence render targets, hardware-accelerated encoding, parallel frame rendering.
* Uploading browser-only media to the render server; render queues and multiple concurrent renders.


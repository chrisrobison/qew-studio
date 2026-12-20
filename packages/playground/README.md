# `<qew-playground>`

An embeddable Qew editor, live preview and compact timeline in one custom element. It reuses the real compiler
(`core/timeline.js`) and the real renderer (`runtime/player.js`); there is no second engine and no framework. Plain ES
modules, so it works from any static host (GitHub Pages included). All URLs are relative, so repository sub-paths are fine.

**From npm or a CDN** (one classic script, about 45 KB gzipped, compiler and renderer included):

```html
<script src="https://cdn.jsdelivr.net/npm/@qew-studio/qew-playground@0.5"></script>
```

or `npm install @qew-studio/qew-playground` and `import '@qew-studio/qew-playground'`. **From this repository**, as ES modules with no build step:

```html
<script type="module" src="packages/playground/qew-playground.js"></script>

<qew-playground src="examples/first-qew.qew" editable show-timeline show-toolbar autoplay muted></qew-playground>

<qew-playground editable>
  <script type="text/qew">
    show "Hello Qew"
    size 1280x720
    duration 5s
    at 0s
      text "Multimedia as code." duration 4s fade in 500ms out 500ms
  </script>
</qew-playground>
```

## Attributes

| Attribute | Behavior |
|---|---|
| `src` | URL of a `.qew` file. Relative media paths resolve against that file. |
| `editable` | The source can be edited (implies the source pane is shown). |
| `readonly` | Shows the source but blocks edits (wins over `editable`). |
| `show-source` | Show the source pane (read-only unless `editable`). |
| `show-timeline` | Show the compact timeline under the controls. |
| `show-toolbar` | Show Undo/Redo, Reset, Copy, Download, Share and Open in Studio. |
| `poster` | Seconds. Until something has played, show that moment instead of frame 0 (useful when the title fades in after 0 s, and when the browser blocks autoplay). Play starts from the beginning. |
| `autoplay` | Play when first compiled. Browsers only allow this when `muted`. |
| `loop` / `muted` | Loop playback / start muted. Both can be toggled from the control bar. |
| `layout` | `horizontal`, `vertical`, or `auto` (default: side by side when the element is 760px wide or more). |
| `manual` | Do not compile while typing; Run button or Ctrl/⌘+Enter compiles. |
| `webaudio` | Play audio through the Web Audio mixer (needed to hear `pan`). |
| `base` | Base URL for relative media when the source is inline. |
| `seed` | Pool-selection seed (default follows the composition's `seed`). |
| `theme` | `light` for the light palette. |
| `actual-size` | Never scale the preview beyond the composition's pixel size (for banners). |
| `hash` | Opt in to `#qew=…` share links when the element has no `id` (with an `id`, `#pg=ID&qew=…` is used). |
| `studio-url` | Studio URL for "Open in Studio" (default: the Studio next to this package). |

Without `show-toolbar`, `show-timeline` and `editable` the element is just a preview and controls: ideal for small, inline documentation examples.

## JavaScript API

```js
const pg = document.querySelector('qew-playground');
await pg.ready;                 // resolves after the first compile
pg.source = 'show "x"\n…';      // get/set the text; setting compiles immediately
pg.diagnostics;                 // [{ severity: 'error'|'warning'|'info', line, column, message }]
pg.valid;                       // did the current source compile?
pg.timeline;                    // last good timeline (SPEC.md §5), kept while the source has errors
pg.play(); pg.pause(); pg.toggle(); pg.seek(3.5); pg.restart();
pg.set('ticker.headline', 'Breaking news'); // updates bound text without recompiling
pg.get('ticker.headline'); pg.variables;    // values and snapshots are copied
pg.currentTime; pg.duration; pg.paused; pg.loop = true; pg.muted = true;
pg.reset();                     // back to the original source (undoable with Ctrl/⌘+Z)
await pg.compile();             // true on success; async when includes need loading
pg.load('other.qew');           // replace the source from a URL
pg.copy(); pg.download(); await pg.share(); await pg.openInStudio();
pg.experiments = [{ label: 'Longer title', hint: '…', seek: 2, edits: [{ find: 'duration 4s', replace: 'duration 8s', all: false }] }];
```

Events (all `CustomEvent`s): `compile` `{ ok, diagnostics }`, `change` `{ source }`, `diagnostics`, `play`, `pause`, `seeked`, `timeupdate`, `ended`, `mediaerror`, `experiment`, `variablechange` `{ name, value, previous }`, `error`.

Parts for styling: `root toolbar source editor diagnostics view screen controls timeline experiments`. CSS custom properties on the element:
`--bg --pane --edge --fg --fg2 --accent --ok --bad --warn --ed --radius`.

## Behavior

* **Live compile.** Edits are debounced by 300 ms and compiled with the real compiler. Success updates the player and timeline. Failure shows `Line N, column M: message` (the column is best-effort; the compiler reports lines) and keeps the last good preview. A compiled timeline identical to the last one (comment or whitespace edits) does not touch the media. The playhead and play state are preserved across recompiles.
* **Editor.** Syntax highlighting, line numbers, auto-indent, Tab/Shift+Tab, native undo/redo. `Esc` then `Tab` leaves the editor (keyboard-trap safe). The lines belonging to clips on screen at the playhead are highlighted.
* **Timeline.** Tracks as rows (top layer first), clips to scale, fade/crossfade ramps, fade-automation lines. Click or drag to seek; arrow keys / Home / End when focused. Read-only: editing on the timeline belongs to Studio.
* **Guided experiments.** Buttons apply text edits to the source (`find`/`replace`, never hidden state), are undoable, and fail safely if the text they edit is gone. The manifest `examples/index.json` carries each example's `experiments`.
* **Sharing.** `share()` copies `page#pg=ID&qew=z.<deflate+base64url>` (nothing is uploaded; fragments never reach the server). Sources too large for a link (≈12 KB) are downloaded instead. **Open in Studio** passes the *edited* source: same-origin via `localStorage` (any size, one-shot, expires in 2 minutes), otherwise through a `#qew=` fragment, otherwise a download.
* **Untrusted input.** Source from a link is only parsed by the Qew parser or shown as text. Media that points at another origin is **blocked** for link-supplied source until the visitor clicks "Allow external media", so a shared link cannot make your browser contact a third party. `javascript:` media URLs are never loaded.
* **Performance.** Nothing is compiled or loaded until the element is near the viewport; it pauses when scrolled away. Removing the element destroys the player, media elements, audio context, observers and timers.

## Limits

Live updates use declared `var` names, including component prefixes. They persist across pause/seek/loop and reset on a changed timeline. `set()` returns the playground and validates the declared type; unknown names and invalid/non-JSON values throw. The source and share/download links keep their initial values. Top-level entry-file `initial NAME JSON` directives can explicitly set those defaults, including qualified component variables. Studio adds the Live panel, named states and current-value output capture.

Nested includes load relative to each declaring file and must use HTTP(S) on the entry file’s origin. `load()` and `ready` wait for include compilation; the last good preview survives errors. Editing included source files is available in Studio’s source-file selector and component groups.

Changing `bpm` re-times everything written in bars, but a prerecorded soundtrack is a fixed recording: Qew does not time-stretch it. Give the audio clip a `rate` if you want it to follow.

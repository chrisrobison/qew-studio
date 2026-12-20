# @qew-studio/qew-player

`<qew-player>`: a web component that plays **Qew**, a plain-text language for media timelines. One file, no dependencies, no build step.

```html
<script src="https://cdn.jsdelivr.net/npm/@qew-studio/qew-player@0.5"></script>

<qew-player controls autohide>
  <script type="text/qew">
    show "Hello"
    size 1280x720
    duration 6s
    at 0s
      text "Hello, Qew" size 96 weight bold fade in 1s out 1s duration 5s
  </script>
</qew-player>
```

Or point it at a script: `<qew-player src="show.qew" controls autoplay muted loop></qew-player>`.
Install instead of using a CDN: `npm install @qew-studio/qew-player`, then `import '@qew-studio/qew-player'`.

## Attributes and API

`src`, `controls`, `autohide` (opt-in; the bar hides until playback starts and fades when idle), `autoplay`, `loop`, `muted`,
`webaudio`. Methods `load()`, `play()`, `pause()`, `seek(t)`; properties `currentTime`, `duration`, `paused`, `ended`, `volume`,
`timeline`, `assets`, `baseUrl`; events `ready`, `timeupdate`, `play`, `pause`, `seeked`, `ended`, `stalled`, `resumed`, `error`,
`autoplayblocked`, `variablechange`. Media paths resolve relative to the `.qew` URL (or the page for inline scripts). Types are included.

Includes are loaded recursively before `ready`, relative to each declaring file and restricted to the entry file’s HTTP(S) origin. Components are expanded into one parent-clock timeline. For inline source, set `baseUrl` to the source file URL (or a directory URL) before calling `load({ source })`. Include errors carry `message`, `file`, `line` and `fatal`; precompiled timelines need no source files.

Language, editor (Qew Studio), examples and HTML/video export: https://github.com/chrisrobison/qew-studio · https://chrisrobison.github.io/qew-studio/

## Live variables

```js
await player.load('broadcast.qew');
player.set('ticker.headline', 'Breaking news'); // exact declared var name, including its instance prefix
player.get('ticker.headline');
player.variables; // copied snapshot
player.addEventListener('variablechange', e => console.log(e.detail)); // { name, value, previous }
```

Visible text updates immediately without restarting media or changing playback time. Updates persist across seeks and loops, reset on load, and belong only to this player. `set()` returns the player. Unknown names throw `RangeError`; incompatible types and values outside finite, acyclic JSON throw `TypeError`. Object variables are replaced as a whole. Runtime values do not rewrite the compiled timeline or source. Studio can capture them for output or save a named state as source defaults.

Entry sources may set per-instance defaults with `initial ticker.headline "Breaking news"` at top level. This applies after includes are expanded and does not edit the shared component file. `initial` uses JSON values and rejects unknown names or incompatible types. An HTML export captured from Studio starts with the values selected for that export; it remains editable through `set()`.

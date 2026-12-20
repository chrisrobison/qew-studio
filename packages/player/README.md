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
`autoplayblocked`. Media paths resolve relative to the `.qew` URL (or the page for inline scripts). Types are included.

Includes are loaded recursively before `ready`, relative to each declaring file and restricted to the entry file’s HTTP(S) origin. Components are expanded into one parent-clock timeline. For inline source, set `baseUrl` to the source file URL (or a directory URL) before calling `load({ source })`. Include errors carry `message`, `file`, `line` and `fatal`; precompiled timelines need no source files.

Language, editor (Qew Studio), examples and HTML/video export: https://github.com/chrisrobison/qew-studio · https://chrisrobison.github.io/qew-studio/

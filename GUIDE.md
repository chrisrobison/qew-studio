# The Qew guide

A friendly tour of Qew for people who make videos, signage, slideshows and presentations. No programming needed. If you
want the exact rules, they are in the [language spec](SPEC.md); if you just want to look something up, jump to the
[cheat sheet](#cheat-sheet) or [common mistakes](#common-mistakes).

**Quickest way to learn:** open [Qew Studio](packages/studio/) (`node packages/bin/qew.js studio --open`), pick an
example from the menu, change a number, and press <kbd>⌘/Ctrl</kbd>+<kbd>Enter</kbd>. The picture and the timeline
below it update straight away.

Contents: [1. A script is a timeline](#1-a-script-is-a-timeline) · [2. Moments](#2-moments-at) ·
[3. Clips](#3-clips) · [4. Tracks](#4-tracks-the-idea-that-makes-qew-click) · [5. Fades](#5-fades-and-how-long-things-last) ·
[6. Crossfades](#6-crossfades) · [7. Naming and relative timing](#7-naming-things-and-timing-relative-to-them) ·
[8. Repeating](#8-repeating-with-every) · [9. Music and bars](#9-timing-to-music-bars-and-bpm) ·
[10. Changing volume or opacity](#10-changing-a-tracks-level-over-time) · [11. Variety](#11-variety-pools-and-seeds) ·
[12. Names and reuse](#12-names-reusable-pieces-and-includes) · [13. Share it](#13-play-export-and-render) · [Cheat sheet](#cheat-sheet) · [Common mistakes](#common-mistakes)

---

## 1. A script is a timeline

A Qew file (`.qew`) is plain text. It says **what appears, and when**. Everything else (playing it, exporting it,
rendering a video) is done for you.

```qew
show "Hello"
size 1920x1080
duration 10s

at 1s
  text "HELLO WORLD" duration 5s
```

* The first lines are **settings** for the whole show: its title, its size in pixels, and how long it lasts.
* `at 1s` is a **moment**: one second in.
* The indented line under it is a **clip**: some text, shown for five seconds.

**Indentation matters.** Indent with spaces (two is the habit), never tabs. A line indented under another line belongs to it.

**Comments:** a `#` followed by a space starts a note to yourself that Qew ignores. (`#fff` with no space is a colour, not a comment.)

```text
# this whole line is a comment
at 3s   # and so is this part
```

The settings you can put at the top:

| Line | What it does | If you leave it out |
|---|---|---|
| `show "Title"` | names the show | `Untitled` |
| `size 1920x1080` | picture size. Every pixel number in the script uses this size | `1920x1080` |
| `duration 20s` | how long the whole show lasts | **`120s`** (so set this!) |
| `fps 30` | frame rate (mostly for video rendering) | `30` |
| `bpm 96` | tempo, if you time things to music ([section 9](#9-timing-to-music-bars-and-bpm)) | `85` |

## 2. Moments: `at`

Time values are a number plus a unit, **always with the unit**:

| Write | Means |
|---|---|
| `500ms` | half a second |
| `1.5s` | one and a half seconds |
| `2m`, `1h` | minutes, hours |
| `4 bars` | four bars of music ([section 9](#9-timing-to-music-bars-and-bpm)) |

`at` says when its indented lines happen, counted from the start of the show:

```qew
show "Moments"
duration 12s

at 0s
  text "First" duration 3s
at 4s
  text "Second" duration 3s
at 8s
  text "Third" duration 3s
```

You can put several clips under one `at` and they all start together. Moments don't have to be in order, but keeping
them in order makes a script much easier to read.

## 3. Clips

There are four kinds of clip:

```text
video "media/intro.mp4"      audio "media/music.mp3"
image "media/logo.png"       text  "Any words you like"
```

File names are relative to the `.qew` file (in Studio, use **Add media** for files on your computer). Clips are
followed by **options** that say how they look and sound. Put options on the same line, or indented underneath, or a
mix. These two clips are identical:

```text
text "HELLO" position center size 72 color "#ffffff" duration 5s

text "HELLO"
  position center
  size 72
  color "#ffffff"
  duration 5s
```

The options you will use most:

| Option | For | Meaning |
|---|---|---|
| `duration 5s` | anything | how long the clip lasts |
| `position center` | pictures and text | `center top bottom left right top-left top-right bottom-left bottom-right`, or exact `50% 34%` |
| `size 72` | text | letter height in pixels |
| `color "#ffffff"` | text | any CSS colour: `red`, `"#ffcc00"`, `"rgb(0 0 0)"` |
| `width 200` | images and video | width in pixels, or `50%` of the frame |
| `fit cover` | images and video | `cover` fills the frame (crops), `contain` shows it all, `fill` stretches |
| `volume 0.4` | audio and video | 0 is silent, 1 is full |
| `loop` | audio and video | repeat the file for as long as the clip lasts |
| `opacity 0.5` | pictures and text | 0 is invisible, 1 is solid |
| `from 8s` | audio and video | start 8 seconds into the file |

[SPEC §2.4](SPEC.md) lists every option (fonts, outlines, playback rate, stereo pan and more). If you use an option on
a clip it doesn't apply to (say `volume` on text), Qew tells you rather than ignoring it.

## 4. Tracks: the idea that makes Qew click

Every clip sits on a **track**. Think of tracks as lanes in a video editor. Two rules explain almost everything:

1. **A track shows one clip at a time.** When a new clip starts on a track, it **replaces** whatever was there.
2. **Different tracks don't affect each other.** Tracks stack on top of one another, so you can have a video, a logo, and a
   title all visible at once.

You choose the track with `on track NAME`. If you don't, the clip goes on a default track for its kind:

| Kind | Default track |
|---|---|
| `video` | `background` |
| `audio` | `music` |
| `image` | `overlay` |
| `text` | `text` |

Track names are just labels you make up (`title`, `lower`, `voice`, `logo`). Here is a replacement in action:

```qew
show "Replacement"
duration 12s

at 0s
  text "Chapter one" on track title
at 5s
  text "Chapter two" on track title
at 9s
  text "The end" on track subtitle
```

"Chapter two" appears at 5s and **cuts** "Chapter one" off, because they share the `title` track. "The end" is
on its own track, so it appears on top without removing anything. Notice there is no `duration`: a clip with no
duration lasts until it is replaced, stopped, or the show ends.

**Stacking order.** Tracks are drawn bottom to top in the order they first appear in your script, so put the background
first. To take control, declare the order at the top (higher `layer` draws on top):

```text
track background layer 0
track logo layer 5
track title layer 10
```

**Sound works the same way.** Audio clips live on tracks too and are mixed together. Two audio clips on *different* tracks
play at the same time (music and a voice-over); two on the *same* track replace each other.

## 5. Fades, and how long things last

`fade in 1s` brings a clip up from nothing over one second; `fade out 1s` takes it away over the last second. They
work for sound (volume) and pictures (opacity), and you can combine them:

```qew
show "Fades"
duration 10s

at 1s
  text "Fade in, hold, fade out" duration 6s
    fade in 1s out 1s
```

A clip's life ends at the **earliest** of: its `duration` running out, another clip replacing it, a `stop`, or the end
of the show. Fade-out always counts back from the moment the clip actually ends, even if it was replaced early.

`stop` on its own line ends every clip at that moment, and anything scheduled to start later is ignored.

## 6. Crossfades

A `crossfade` makes a clip **dissolve in over the one it replaces**, instead of cutting. The old clip stays solid
underneath while the new one fades in on top.

```qew
show "Crossfade"
duration 20s

at 0s
  video "media/intro.mp4" on track background duration 10s
at 8s
  video "media/scene2.mp4" on track background duration 12s
    crossfade 2s
```

Here the new video starts at 8s and takes 2 seconds to dissolve in, so the intro stays on screen until 10s. The two
clips must be on the **same track**, and a crossfade replaces `fade in` on the same clip (you can't use both).
For audio, the old sound fades out while the new one fades in. Add `curve equal-power` to both clips for a smoother
sound-to-sound blend.

## 7. Naming things, and timing relative to them

Instead of working out times by hand, give a clip a name with `as`, then place other things relative to it:

```qew
show "Relative"
duration 14s

at 1s
  text "Title" as intro on track title duration 4s
after intro
  text "Subtitle" on track title duration 3s
with intro
  text "Presented by us" on track credit position bottom duration 4s
after intro + 1s
  text "One second later" on track note position top duration 2s
```

| Write | Means |
|---|---|
| `after NAME` | when `NAME` ends |
| `with NAME` | when `NAME` starts |
| `after NAME + 1s` / `- 500ms` | a little later / earlier |
| `at NAME.start`, `at NAME.end` | the same thing, spelled out |

Now if you change the title's `duration` or its start, everything attached to it moves too. Names are global in the
file (so each must be unique), and an `after` can point at a clip that appears later in the script. Qew works out the order.

`after NAME` only works if the named clip has a known length, so give it a `duration`.

## 8. Repeating with `every`

`every` repeats everything inside it, over and over, until the show ends. Inside it, `at` counts from the start of
*each* repeat.

```qew
show "Repeating"
duration 2m

every 30s
  text "Welcome!" on track card duration 10s fade in 1s out 1s
  at 15s
    text "Please sign in at the front desk." on track card duration 10s fade in 1s out 1s
```

A 2 minute show with `every 30s` plays the welcome-and-instruction cycle four times. For a screen that runs all day, give it a long `duration`
and turn on looping in the player. See the [kiosk example](examples/lobby-kiosk-loop.qew).

## 9. Timing to music: bars and bpm

If your show follows music, time things in **bars** and set the tempo with `bpm`. At 96 bpm, one 4/4 bar lasts 2.5 seconds.

```qew
show "In time"
bpm 96
duration 4 bars

at 0 bars
  text "One" on track lyric duration 1 bar
at 1 bar
  text "Two" on track lyric duration 1 bar
at 2 bars
  text "Three" on track lyric duration 1 bar
at 3 bars
  text "Four" on track lyric duration 1 bar
```

Change `bpm 96` to `bpm 120` and every line moves to match. Seconds and bars can be mixed freely. See the
[lyric video example](examples/lyric-video.qew).

## 10. Changing a track's level over time

`fade TRACK to VALUE over TIME` smoothly changes the volume (for sound) or opacity (for pictures) of whatever is
currently playing on that track. The classic use is **ducking**: dipping the music under a voice-over.

```qew
show "Ducking"
duration 20s

at 0s
  audio "media/music.mp3" on track music volume 0.8 loop
at 4.5s
  fade music to 0.2 over 500ms
at 5s
  audio "media/voice.mp3" on track voice
at 14s
  fade music to 0.8 over 1s
```

The fade acts on the clip that is playing on that track *at that moment*. It does not carry over to a later clip, and if
nothing is playing there you get a warning. See the [ducking example](examples/audio-ducking-mix.qew).

## 11. Variety: pools and seeds

A **pool** is a list of strings. `choose` picks one:

```qew
show "Tips"
duration 30s
seed per-airing

pool tips
  "Badge in at the turnstile."
  "The café is open until 4 pm."
  "Wi-Fi password is on your badge."

every 10s
  text choose tips on track tip duration 8s fade in 500ms out 500ms
```

Inside an `every` block each repeat can pick a different line, so the example above shows three different tips. The
`seed` line controls how the picks are shuffled:

| Seed | Behaviour |
|---|---|
| `fixed` (default) | the same picks every time |
| `daily` | a different set of picks each day (good for a menu board's "today's special") |
| `per-airing`, `session` | meant for "different each time it is played". Today these give one stable set of picks per script, unless the page or app supplies its own seed |

Whatever the seed, one play-through is always consistent: dragging the playhead around never changes what a moment shows.

## 12. Names, reusable pieces and includes

Once a script grows, you will repeat yourself: the same colour, the same lower-third style, the same station name. Qew lets you name a value once and build reusable pieces.

**Values.** `const` is a fixed value; `param` is a value with a default that can be overridden when you build (`qew build show.qew --param station="NEWS 7"`). Refer to either with `$name`, or inside a quoted string with `${name}`:

```qew
const navy "#08204a"
param station "NEWS 24"
const brand
  size 48

at 0s
  text "${station}: LIVE" color $navy size $brand.size duration 5s
```

A value can never change the structure of the line it lands in (a name that contains `size 999` is just text), and nothing is ever run as code. Misspell a name or make two values refer to each other and you get an error with a line number.

**Sequences.** A `sequence` is a block you can place again and again, with its own inputs. `use` puts it down at the current moment:

```qew
sequence lower-third(name, role)
  at 0s
    text $name on track name position 5% 80% size 56 duration 5s as card
    text $role on track role position 5% 88% size 32 duration 5s

at 4s
  use lower-third("Maya Okafor", "Harbour Authority") as first
at 12s
  use lower-third("Dr. Ilan Peretz", "Transport economist") as second
```

Times inside a sequence are relative to where it is used, so it works at any moment. Two instances share their tracks, so the second replaces the first if they overlap (as with any two clips on one track).

**Includes.** Put shared definitions (your colours, your sequences) in their own file and `include "brand.qew"` at the top of each episode. `include "ticker.qew" as ticker` brings in a whole component, which you show with `display ticker`. Paths are relative to the file that includes them, and media paths are relative to the file that names them. Includes are read by the command line (`qew build`, `qew render`, `qew thumb`); Studio's editor and the web player take a single script, so use `const`, `param` and `sequence` there.

## 13. Play, export, and render

* **Studio** is the workshop: edit the text or drag clips on the timeline (the text is always updated, it is the source of truth).
  Errors and warnings are listed under the editor; click one to jump to its line.
* **The Library** tab beside the source lists your media and some ready-made text styles (title, lower third, caption, LIVE bug, ticker). Drag a tile onto a track, or double-click it to add it at the playhead; you can also drop files from your desktop straight onto the timeline.
* **Export HTML** gives you one self-contained web page, or a page plus a folder of media for big videos.
* **Render** writes an MP4 or WebM video file, in your own browser or on a server with ffmpeg.
* **Embed** with one script tag and a `<qew-player>` element. See the [README](README.md#qew-player).

---

## Cheat sheet

Everything on one page. Times always need a unit. Indent with spaces.

```text
# SETTINGS (top of file)
show "Title"            size 1920x1080         duration 30s (default 120s!)
fps 30                  bpm 96                 seed fixed|daily|per-airing|session
track NAME layer N      (higher layer draws on top)
pool NAME               indented "strings" for  text choose NAME

# WHEN
at 5s                   at 2 bars              at NAME.end - 500ms
after NAME [+/- T]      with NAME [+/- T]      every 30s      (blocks nest)

# CLIPS                 (options inline or indented underneath)
video "f.mp4"  audio "f.mp3"  image "f.png"  text "words"  text choose POOL

# OPTIONS
on track NAME     as NAME        duration T     fade in T out T      crossfade T
position center|top|bottom|left|right|top-left|top-right|bottom-left|bottom-right|X% Y%
volume 0..1       loop           opacity 0..1   from T               rate 0.25..4
width N|N%        height N|N%    fit cover|contain|fill
size N            color "#fff"   font "Name"    weight bold|100..900  italic
outline "#000" 3  pan -1..1      curve linear|equal-power

# OTHER
fade TRACK to 0.2 over 1s       stop            # a comment (note the space after #)
const NAME value   param NAME value        # then $NAME, or ${NAME} inside a string
sequence NAME(a, b) ...   use NAME(x, y)   include "file.qew"   # reuse (include: command line only)
```

Default tracks: `video` → `background`, `audio` → `music`, `image` → `overlay`, `text` → `text`.
Times: `500ms` `1.5s` `2m` `1h` (real time), `4 bars` `1 bar` (music time at `bpm`), `NAME.start` `NAME.end` (a named clip's edges).

**The three rules to remember**

1. A track shows one clip at a time; a new clip **replaces** the old one.
2. A clip with no `duration` lasts until replaced, `stop`, or the end of the show.
3. Different tracks never interact. They stack, bottom to top.

---

## Common mistakes

Qew reports problems as **`Line N: message`**, and Studio lists them under the editor (click one to jump to the line). It
never silently ignores a typo. The most common ones:

| You see | What happened | Fix |
|---|---|---|
| `use spaces, not tabs` | A tab character was used to indent | Indent with spaces. Studio underlines tabs in red. |
| `expected a duration after 'duration'` | A time with no unit: `duration 2` | Add one: `duration 2s` |
| `unknown option 'colour' for 'text'` | Misspelled option | Check the spelling; options are [listed above](#cheat-sheet) |
| `'volume' does not apply to text` | An option used on the wrong kind of clip | Volume is for audio and video; text uses `opacity` |
| `unknown instruction 'play'` | Not a Qew command (`play` was an old name) | Use `audio`, `video`, `image` or `text` |
| `expected 'fade in TIME', 'fade out TIME' or 'fade in TIME out TIME'` | Just `fade 1s` | Say which: `fade in 1s` |
| `unknown event 'intro'` | `after intro` but nothing is `as intro` | Name the clip with `as intro`, and check the spelling |
| `expected center\|top\|… after 'position'` | Position isn't one of the keywords | Use e.g. `top-left`, or numbers like `20% 80%` |
| `duplicate 'duration'` | The same option twice on one clip | Remove one |
| `invalid or unterminated string` | A missing closing `"` | Close the quote. Inside a string, write `\"` for a quote mark |

**Problems that don't produce an error** (so they are easy to miss):

* **Forgetting `duration` at the top.** The show lasts 120 seconds by default, so a 20 second show gets 100 seconds of
  empty tail. Always set it.
* **A clip with no `duration` stays on screen** until something replaces it on that track (or the show ends). If your
  title won't go away, add `duration`, or put the next thing on the same track.
* **Your clip got "replaced" unexpectedly.** Two clips on the same track means the later one wins. Put them on
  different tracks (`on track title`, `on track subtitle`) if you want both visible.
* **Two clips on the same track starting at the same instant:** only the later one in the file is kept, with a warning.
* **"clip has zero length and was dropped".** The clip starts at the same moment it is replaced, or starts at/after the
  end of the show. Move it, or give the other clip a later start.
* **A clip that runs past the end of the show** is simply cut off at the end. That isn't an error.
* **A fade on a track with nothing playing** ("fade targets track 'music' but no clip is active there…") is ignored.
  Start the clip before the fade.
* **`#fff` versus comments.** `# note` (with a space) is a comment; `#fff` is a colour. Colours in quotes work too: `"#fff"`.
* **Can't hear `pan`?** Panning needs the Web Audio mixer: turn on **Mixer** in Studio, or add `webaudio` to `<qew-player>`.
* **Media not found.** Paths are relative to the `.qew` file. In Studio, load files with **Add media** (they match by file name).

## Live controls and saved looks

Open **Live** in Studio to edit declared variables while the composition plays. Save a named state such as “Breaking news,” then select it and press **Restore** to recall those values. This leaves your source untouched. **Save project** includes the state definitions; you can also download/import them separately.

To give a saved state a permanent starting value, choose it and press **Make defaults**. Studio adds explicit entry-file values, so different instances can have different defaults while still sharing a component source. This source edit can be undone. For a simple title, the result looks like:

```qew
show "Saved title"
duration 5s
var headline "Daily update"
initial headline "Breaking news"
at 0s
  text $headline position center size 64 duration 5s
```

Text controls apply as you type. Finish number and JSON fields to apply them; invalid values show an error. Reset uses the source defaults. For export, thumbnails and video, **Current live values** captures the look on screen, while **Source defaults** uses the saved starting values. Later live changes do not alter an output job already in progress.

## Animate a clip

Start with the **Motion graphics** gallery example, or add a block under any visual clip:

```qew
text "Welcome aboard" duration 5s position center
  animate position
    0s 50% 110%
    2s 50% 50% ease-out
  animate scale
    0s .7
    2s 1 ease-out
  animate rotation
    0s -15
    2s 0 ease-in-out
  animate opacity
    0s 0
    1s 1
```

These times count from the clip’s start. At two seconds the title has arrived; it holds there until the clip ends.
Easing is written on the arriving key: `linear` for constant speed, `ease-in` to accelerate, `ease-out` to decelerate,
and `ease-in-out` for a smooth start and finish. Rotation uses degrees; scale 1 is original size; opacity 0 is invisible.
Position is the anchor’s X/Y percentage of the composition. The static `position center` keeps the title centered on it.

In Studio, select the clip and open **Animation**. Choose a property and click **+ Keyframe at playhead**;
move to another time, add a second key, and edit its value and easing. The inspector uses clip-local times,
while diamonds sit at their absolute timeline positions. Drag a diamond to retime it, click to seek, or double-click
to reveal the source line. Arrow keys move a focused diamond one frame; Delete removes that key. Undo restores it.
The source always records the change. To edit shared motion, expand the component and open its source clip.

Moving a clip carries its animation. Trimming or splitting keeps the motion at the same point by shifting keyframe
times; negative keys after a trim are intentional. First and last values hold outside their range, and keys beyond the
end do not make the clip longer. Position animation cannot be combined with `scroll`; scale, rotation and opacity can.
HTML export, thumbnails and video rendering use the same motion seen while scrubbing the preview.

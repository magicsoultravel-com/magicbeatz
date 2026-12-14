# magicbeatz

Standalone step-sequencer console for the **AKAI MPK mini** (MK3 layout:
bottom row P1–4, top row P5–8, K1–K8 knobs, joystick = pitchbend + CC1).

Spun off from guitarsuite — zero suite imports, own `magicbeatz-v1`
storage, own `./assets/*.json` theory data.

## Run

```bash
npm install
npm run dev      # local console
npm run build    # -> dist/ (relative base, host anywhere static)
npm run preview  # serve dist/
npm test         # arrangement engine tests (node:test)
```

No build needed for hacking: `index.html` loads `./src/main.js` as ES
modules, so any static server works too.

## Map

- `src/main.js` → thin boot
- `src/app/console.js` → composition root: shared state wiring, factory instantiation, transport-bar + keyboard/boot glue (~500 lines)
- `src/app/state.js` → singleton `S` (all shared mutable console state) · `src/app/dom.js` → DOM refs · `src/app/prefs.js` → localStorage prefs · `src/app/assets.js` + `esc.js` → theory-data fetch / HTML escaping
- `src/app/project-core.js` → active-pattern/bpm/beats accessors, arranger-lane projection, persist
- `src/app/project-files.js` → project export/import
- `src/app/playback.js` → step transport, playheads, song-step, capture/take commit
- `src/app/session.js` → clip launcher + Arranger timeline painting, live/song mode
- `src/app/grid.js` → step grid + staff view + cell drag · `src/app/step-editor.js` → step inspector + track CRUD
- `src/app/pads.js` → pad grid + bank kits · `src/app/pad-editors.js` → per-pad editor cards
- `src/app/perform-ui.js` → note repeat / arpeggiator + mini keyboard
- `src/app/knobs.js` → knob strip, assign popover, dial drag/wheel/keys
- `src/app/stick-fx.js` → joystick engine (assignable X/Y) + FX strip sliders
- `src/app/midi-in.js` → hardware MIDI routing (learn, pads, keys, knobs, stick)
- `src/app/metronome-ui.js` → beat lights, click voice, count-in, grid/staff toggle
- `src/app/sound-browser.js` → searchable instrument / drum voice / kit modal
- `src/app/track-popover.js` → anchored track inspector (sound · voice · mix · actions)
- `src/sequencer/` → pattern/project/transport (vendored engine)
- `src/audio/` → context / sampler / catalog / routing (no guitar shapes)
- `src/data/instruments.js` → sampled catalog: 130 pitched sounds + 5 drum kits
- `src/theory/` → music + chords (theory triads for named/degree chords)
- `src/pads/model.js` → 8 pads × banks A/B, kit per bank, (channel, note) routing
- `src/pads/keymap.js` → numpad 1–8 → pads P1–P8 (physical `code`, NumLock-agnostic)
- `src/midi/` → connection / firmware SysEx inquiry / note helpers
- `src/keys/perform.js` → note repeat + arpeggiator (rates, arp sequences, perform clock)
- `src/sequencer/metronome.js` → beat/lamp mapping + count-in math (pure)
- `src/sequencer/staff.js` → staff-view grouping + notation layout (pure)
- `src/audio/metronome.js` → the click voice (osc blip on the master bus)
- `src/state/` → store (isolated keys) + settings (knob CCs, octaves)
- `tests/arrangement.test.mjs` → one-bar-slot timeline, length, migration and song-resolution tests
- `tests/arranger.test.mjs` → whole-Grid Arranger layers, layering, migration and serialization tests
- `tests/perform.test.mjs` → repeat/arp rates, arp ordering, pref normalization, step-gate fit tests
- `tests/sampler-step.test.mjs` → gated sample step events (duration/release/unique stopId)
- `tests/metronome.test.mjs` → beat/lamp mapping, count-in plan and pref normalization
- `tests/staff-view.test.mjs` → staff grouping/merging, pitch placement and ledger lines
- `tests/numpad-pads.test.mjs` → numpad → pad shortcut mapping (physical codes, non-pad keys ignored)
- `assets/` → chords/scales/chords-theory JSON

## Sounds

- Keys, tracks and pads use the **Sound Browser** (search by name, category,
  source or tag). No native sound dropdowns.
- Pitched sounds are real smplr samples: Splendid grand, MusyngKite MIDI.js
  soundfonts, electric pianos (Wurlitzer / CP-80 / Pianet / TX81Z), Smolken
  upright bass, and Mellotron tape instruments.
- Drum kits are real sampled machines: Studio RZ-1 (Casio-RZ1), TR-808,
  LM-2 Lo-Fi, Roland CR-8000, MFB-512.
- Bank A defaults to Studio RZ-1; Bank B defaults to TR-808. Each bank and each
  percussion track remembers its kit.
- Samples load lazily on first use. The UI shows queued / loading / ready /
  error; while loading an instrument is silent (never a fake synth fallback).
- Legacy instrument and drum ids migrate automatically, both in pad maps and
  saved projects (`piano` → `grand`, `bass-sub` → `synth-bass-1`,
  `hi-tom` → `tom-high`).


## Pads

- Eight pads per bank (P1–P4 bottom row, P5–P8 top row). Click/tap a pad or
  press **numpad 1–8** — the shortcut reads the physical key, so it works with
  NumLock on or off. It targets the visible bank and takes the exact click
  path: velocity curve/gain, recording capture, note repeat / arp holds, and
  **launch pads** mode (queues clips P1–P8) all behave identically. Releasing
  the key releases the pad's perform hold.
- Text fields keep the numpad for typing, and the focused knob dial keeps
  Home/End/arrows; top-row `1`–`8` still queue clips.

## Keys — note repeat & arpeggiator

Below the keyboard is a collapsible **repeat / arp** drawer (the collapsed bar
shows the live setting, e.g. `repeat · 1/16` or `arp · up/down · 1/16 · 2 oct`).
Both are hold-to-play performance modes on the same pointer / computer-keyboard
/ MIDI input path as normal playing:

- **repeat** — MPC-style note repeat: hold any key (or chord) and it retriggers
  at the selected rate. Releasing the last key stops it.
- **arp** — arpeggiator: hold a chord and its notes cycle in **up**, **down**,
  **up/down** (no repeated turnaround) or **random** (reshuffled per chord)
  order, with 1–3 **oct** layers. **latch** keeps the last chord cycling after
  release; the next press starts a new chord.

Details:

- Rates are tempo-synced (1/4, 1/8, 1/8T, 1/16, 1/16T, 1/32) and follow the
  transport BPM live, including mid-hold changes.
- Every step is its own short note: sounds stop on the audio clock inside the
  sampler (`duration`) with a ~30 ms fade instead of the 300 ms preset release,
  so repeats read as `du-du-du-du` rather than one blurred tone, and a step can
  never cut a later, already-scheduled step of the same pitch (each step has its
  own smplr `stopId`). Synth patches that support sustain are opened and released
  per step the same way.
- **repeat** and **arp** are mutually exclusive; turning one on turns the other
  off. Turning both off while keys are held keeps them sounding as normal
  sustains.
- Both respect the **audition** toggle and capture into the active clip while
  ⏺ record is armed, so repeated/arped notes land on the grid.
- Note and chord pads feed repeat and arp exactly like held keys, so a pad chord
  can seed the arp; drum pads never do (they only ever fire their voice).
- Releases are gated per step (repeat 60%, arp 80%), so nothing sticks: mode
  off, last key up, audition off, octave change or tab blur all stop the run.

## Metronome & count-in

- The transport bar has a **click** button (on by default) and one light per
  beat of the current signature — 4/4 shows 4 lights, 3/4 shows 3, 6/8 shows 6.
  The first light of each bar is the accent. Lights rebuild when `sig` changes.
- Clicks and lights are derived from the 16th-note step counter, so swing never
  moves a beat: the metronome stays exactly on the grid while the hats bounce.
- Pressing **▶** or **⏺** plays a **one-bar count-in** (accent on beat 1) and
  the first played step lands exactly on the count-in's last beat — sample
  accurate, because the transport starts at an absolute AudioContext time.
- **⏺** from a standstill also counts in, and captured hits quantize from that
  downbeat instead of from the press, so a live take lines up with bar 1.
- **■** cancels a count-in in progress. Stopping (or song end) also commits
  whatever was captured, so a take is never lost by hitting stop instead of ⏺.
- Muting silences the click but keeps the lights, and kills clicks already
  scheduled in the lookahead window. The pref persists.

## Recording a take

- **⏺** records pads and keys into the active clip. Arming from a standstill
  counts in and quantizes from that downbeat; arming mid-play keeps the origin
  the running loop handed over, so hits land on the grid you hear.
- Recording over a looping clip **commits every pass**: when the loop wraps, the
  hits of the pass that just ended are written, so the grid fills in while the
  loop keeps running. Hits the perform clock already scheduled for the next pass
  stay buffered — nothing is lost and nothing is written twice.
- **rec** in the transport bar picks what a pass does:
  - `overdub` (default) layers — only the steps a pass touches are rewritten.
  - `replace` clears the rows of the instrument a pass played, at the steps it
    played, so replaying a bar fixes the notes you re-play. It is scoped per
    instrument and all drums count as one instrument, so a keys-only pass never
    erases a drum hit.
- **undo take** in the grid bar rolls the whole take back to how the clip looked
  when you armed it: rows the take created are dropped, the rest get their steps
  back. One level, one clip.
- Repeat/arp runs are captured one pitch row per trigger, each with its own
  instrument. Song mode keeps a single frozen origin for a take, because its
  slots have mixed lengths.

## Tracks

- Fresh projects and every new clip start with an **8-track template**:
  kick, snare, hats, open hat, bass, keys, lead and pad. Existing saved
  projects keep their own track layout.
- Click a track name to open the anchored inspector. It covers the sound/kit,
  voice type, pitch/octave or chord settings, gain, mute/solo, reorder,
  duplicate, clear steps and a two-click delete.
- The inspector follows its row while the grid scrolls, flips above the row
  when there is no space below, and becomes a bottom sheet below 720px.
  Escape and the close button return focus to the row name; clicking away
  closes it without moving focus.


## Grid editing

- **One row per pitch.** A `note` row stores a fixed `{instrument, pitch,
  octave}`, so captured keys open their own row (labelled `C4 · rhodes`) inside
  that instrument's block, highest pitch on top — a played chord shows up as a
  column of lit rows. Replaying a bar rewrites the steps it touches, so a take
  overdubs instead of leaving the first wrong note behind.
- Drum pads map to their voice row (the kick always lands on the kick row), and
  pads mapped to a single note record like a key. Chord pads record as a chord
  column — one hit per sounding pitch.
- Rows are capped at 32 tracks; anything extra is dropped with a notice in the
  grid header. **tidy** removes note rows that hold no steps.
- The **ruler** above the rows numbers each beat and names the chord every
  column spells (`C`, `Am7`, `Fsus4`, …) from theory data, with a plain interval
  fallback, so a stack is readable even without chord tracks.
- **Drag** a lit cell to move that hit inside its row; drag the ruler to move the
  whole column (every row at that step). A drop on an occupied slot swaps the
  two. Dragging never fires the click, so a drag is not also a toggle.
- Clicking a step opens the **step editor** under the grid: a two-octave keyboard
  that toggles pitches in that column (writing the same rows capture writes),
  plus `−8ve` / `+8ve`, copy / paste / clear for the whole column and step
  stepping `◀ ▶`.

## Staff view

- The **staff** button next to the metronome flips the grid pane into a
  read-only score: one staff per instrument instead of one row per pitch.
  Nothing in this view is clickable — switch back to **grid** to edit.
- Note rows are merged by `instrumentId` (bass `C2`, `E2`, `G2` become a single
  bass staff, highest pitch on top), chord tracks keep a staff each and resolve
  their voicing, and every drum voice keeps its own single-line staff.
- Instruments with no steps are dropped, so an empty clip shows a hint instead
  of a wall of blank rows. The head shows the written range (`C4–G4`) or the
  hit count for drums.
- Pitch is placed on five lines centred on the part's own register: sharps and
  flats sit on their letter's line (with an accidental), notes outside the
  staff get ledger lines, and the row grows to fit. Beat/bar rules and the
  playhead line up with the step columns, so staff and grid stay in sync.
- The chosen view is remembered in `magicbeatz-grid-view-v1`.

## Arrangement timeline

- There is **one timeline: the Arranger**. A timeline slot is always **one bar**;
  there is no Looper view and no slots-per-bar control.
- Fresh and reset projects open on a **16-bar** canvas with the starter Grid in
  bar 1 and bars 2–16 empty (rests). The position display opens a length menu
  for **16 / 32 / 64 bars**, and `+bar` / `−bar` grow or trim by one bar. The
  canvas refuses to shrink below the last painted bar, so length changes never
  truncate music. The length and every layer are stored under `magicbeatz-v1`.
- The **Arranger has eight independent lanes**. Every lane is a whole-Grid
  layer: a lane clip stores only a `patternId` and never a track or channel.
  Any Grid can go into any layer, and the same Grid can occupy several layers.
- Every active layer plays its entire Grid, so grids run side-by-side and
  nothing is deduplicated — two layers that both contain a kick play both kicks.
- Editing, renaming, reordering, adding or deleting tracks inside a Grid changes
  that whole Grid everywhere it is used, and never a lane. There is no
  "missing track" state: lanes only ever reference Grids.
- **Click or drag** bars to paint the selected Grid. Clicking a bar that
  already contains that Grid clears it to a rest. Drag painting stays inside
  the layer where the drag started.
- Columns stay at a fixed width: **16 bars fit the visible lane**, and 32/64-bar
  canvases scroll horizontally instead of squeezing tiles. The bar ruler and
  sticky layer labels scroll with the grid.
- **Live** loops the selected edit clip and queues clicked clips at the next
  bar boundary. **Song** follows the whole selected timeline, including empty
  bars. The timeline playhead advances on every 16th-note step and moves
  continuously across the sounding bar.
- In Song mode, all eight layers resolve independently and mix: one layer can
  play a Grid while another layer plays a different Grid. Mute and solo stay
  scoped inside each Grid, so soloing a track in one Grid does not silence the
  other layers. The clip launcher highlights every Grid that is currently
  sounding, and the grid playhead follows the first active layer containing the
  Grid being edited.
- With **loop** off in Song mode, playback stops after the last timeline bar
  (bar 16 by default). With loop on, the whole timeline repeats. Changing the
  length while playing restarts the song loop from bar 1.
- The playhead auto-scrolls the timeline to follow the active bar. Drag-painting
  near the left or right edge also scrolls the timeline.
- **Project version 6.** Bar positions, the timeline length, layer ids and
  Grids round-trip exactly. Loading a v5 project moves its Looper timeline into
  Layer 1 and collapses 2/4-slots-per-bar positions onto their bars. Version 4
  bound lanes to channel ids (a per-track filter); those lanes cannot be
  translated into whole-Grid layers, so they are dropped. Projects with no
  timeline fields get the active Grid on Layer 1 and open on the Arranger;
  explicitly cleared timelines stay cleared. Stale lane clips whose Grid was
  deleted are dropped on load.



## MIDI notes

- Chrome + HTTPS (or localhost) required for Web MIDI.
- Normal playing never asks for SysEx — only the `fw?` button does
  (Device Inquiry, read-only). Denied/blocked states show in the pill.
- CC-learn: hit `learn` on a knob, then twist the hardware knob. Next
  incoming CC binds and is *not* applied (no parameter jumps).
- Pad learn taps the raw MIDI stream before routing, so routing never
  eats the note you're trying to teach.

## Storage

- `magicbeatz-v1` (project) + `magicbeatz-padmap-v1` (pads, schema 3 with
  per-bank kits) — both schema-tagged and migrated in place.
- `magicbeatz-keys-perform-v1` holds the repeat/arp prefs (toggles, rates, arp
  mode, octaves, latch); invalid or hand-edited values fall back to defaults.
- `magicbeatz-metronome-v1` holds just the click toggle ({ enabled }).
- `magicbeatz-grid-view-v1` remembers the grid pane's view ({ mode: 'grid' | 'staff' }).
- One-shot read-only import from legacy `guitarsuite-magicbeatz`, never
  writes back.
- **export** downloads the open project — every Grid, all eight Arranger
  layers, the timeline length, and tempo/song settings — as
  `magicbeatz-<grid>-YYYYMMDD-HHmm.json`. **import** validates the file before
  touching state, then replaces the project and repaints grid + timeline.
  Files carry the same `{ schemaVersion, project }` document as
  `magicbeatz-v1`, so an export envelope, a raw storage payload, a bare v6
  project or a legacy v1 pattern all load; an invalid file leaves the current
  project untouched and the error shows in the grid header.

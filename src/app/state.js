/** Shared mutable console state — single live object imported by every app module.
 * Property writes (S.project = ...) stay visible everywhere, unlike ESM `let`
 * bindings which importers cannot reassign. */
import { loadMbzProject } from '../state/store.js';
import { loadPadMap } from '../pads/model.js';
import { loadKnobMap } from '../params/bindings.js';
import { loadStickMap } from '../params/stick.js';
import { DEFAULT_KEYS_INSTRUMENT } from '../state/settings.js';
import { arrangementBars, arrangerLanesToSlots } from '../sequencer/project.js';
import {
  loadMetronomePrefs, loadGridViewPrefs, loadKeysPerformPref, loadRecordModePref,
} from './prefs.js';

const boot = loadMbzProject();
export const imported = boot.imported;

export const S = {
  project: boot.project,
  padMap: loadPadMap(),
  bank: 'A',
  baseOct: 3,
  audition: true,
  capturing: false,
  recordBuffer: [],
  loopOriginTime: 0,
  // Downbeat of the loop pass the buffered hits belong to. Frozen for the whole
  // take in Song mode, refreshed at every wrap in pattern mode.
  captureOrigin: 0,
  capturePass: 0, // how many passes this take has committed
  captureNotes: 0, // notes written across the whole take
  lastTake: null, // { patternId, written, pass } for the undo button
  takeSnapshot: null, // snapshotTake() at arm time = one-level undo
  captureUiTimer: 0, // coalesces the grid repaint while a take rolls
  // Metronome: audible by default, mutable from the transport bar. The count-in
  // is always one bar of the current signature (see sequencer/metronome.js).
  metronomePrefs: loadMetronomePrefs(),
  countInState: null, // { endsAt, beats, timerId } while the count-in bar runs
  metroDotCount: 0, // lights currently built (= beats in the signature)
  liveClicks: [], // click envelopes scheduled on the audio clock
  // Grid pane view: 'grid' = interactive steps, 'staff' = read-only notation for
  // the same clip (one staff per instrument, see sequencer/staff.js).
  gridView: loadGridViewPrefs().mode,
  selectedCell: null,
  keysCurve: 'linear',
  keysInstrumentId: DEFAULT_KEYS_INSTRUMENT,
  keysPerform: loadKeysPerformPref(),
  recordMode: loadRecordModePref(),
  // Session — clip launcher + Arranger timeline (live / song mode).
  queuedPatternId: null, // clip waiting to start at the next bar boundary
  songPlayingPatternIds: new Set(), // patterns sounding under the current song step
  launchPads: false, // pads P1–P8 queue clips instead of auditioning
  playbackUiActive: false, // playhead guard (transport may self-stop at song end)
  renamePatternId: null, // pattern with an open inline rename editor
  trackPopoverId: null, // channel id with an open track editor
  knobMap: loadKnobMap(),
  stickMap: loadStickMap(),
  joyX: 0,
  joyY: 0,
  knobPopoverKnob: null, // knobId with open assign popover
  knobUiNorm: {}, // knobId -> last norm for dial arcs
  performHolds: new Map(), // holdId -> { pitch, octave, velocity, order }
  performOrder: 0,
  latchedArpNotes: [],
  performIndex: 0,
  arpCache: { key: '', seq: [] },
  heldKeys: new Map(),
  heldPc: new Set(),
  heldNumpadPads: new Map(), // padNum -> bank the key was pressed on
  arrangerLanes: arrangerLanesToSlots(boot.project.arranger, arrangementBars(boot.project)),
  gridNotice: '',
  gridNoticeTimer: 0,
  dragState: null,
  suppressCellClick: false,
  stepClipboard: [],
  editorBaseOct: 3,
  editorColumnKey: '',
  arrangePaint: null, // { value, laneIndex, visited:Set } while dragging across bars
};

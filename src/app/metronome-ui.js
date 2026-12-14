/** Metronome transport-bar UI: beat lights, click voice, one-bar count-in, grid/staff toggle. */
import { S } from './state.js';
import { metroGroupEl, metroBtn, metroDotsEl, staffViewBtn, gridEl } from './dom.js';
import { ensureAudio, getAudioContext } from '../audio/context.js';
import { playMetronomeClick } from '../audio/metronome.js';
import { COUNT_IN_BARS, normalizeMetronomePrefs, countInClickPlan, countInSeconds } from '../sequencer/metronome.js';
import { saveMetronomePrefs, saveGridViewPrefs } from './prefs.js';
import { getBeats } from './project-core.js';

export function createMetronomeUi(deps) {
  const { getBpm, renderGrid, updateVelocityUi } = deps;

/** Paint the staff toggle + the grid pane's view flag (called from renderGrid). */
function renderGridViewButton() {
  const on = S.gridView === 'staff';
  if (staffViewBtn) {
    staffViewBtn.classList.toggle('is-on', on);
    staffViewBtn.setAttribute('aria-pressed', String(on));
    staffViewBtn.title = on
      ? 'Staff view on — click for the step grid'
      : 'Staff view — one staff per instrument, notes placed by pitch';
  }
  gridEl.classList.toggle('is-staff-view', on);
  gridEl.setAttribute('aria-label', on ? 'Staff view — read-only notation' : 'Step sequencer');
}

/** Paint the mute button + one light per beat of the current signature. */
function renderMetronome() {
  const beats = getBeats();
  if (metroDotsEl && S.metroDotCount !== beats) {
    metroDotsEl.innerHTML = '';
    for (let i = 0; i < beats; i += 1) {
      const dot = document.createElement('i');
      dot.className = `mbz-metro-dot${i === 0 ? ' is-accent' : ''}`;
      dot.dataset.beat = String(i);
      metroDotsEl.appendChild(dot);
    }
    S.metroDotCount = beats;
  }
  if (metroBtn) {
    metroBtn.classList.toggle('is-on', S.metronomePrefs.enabled);
    metroBtn.setAttribute('aria-pressed', String(S.metronomePrefs.enabled));
    metroBtn.title = S.metronomePrefs.enabled
      ? 'Metronome click on — click to mute'
      : 'Metronome muted — click to unmute';
  }
  metroGroupEl?.classList.toggle('is-muted', !S.metronomePrefs.enabled);
}

function paintMetronomeBeat(beatIndex) {
  if (!metroDotsEl) return;
  const dots = metroDotsEl.children;
  for (let i = 0; i < dots.length; i += 1) {
    dots[i].classList.toggle('is-lit', i === beatIndex);
  }
}

/** Light the beat on the audio clock, same compensation as the playheads. */
function scheduleMetronomeBeat(when, beatIndex) {
  const delay = Math.max(0, (when - getAudioContext().currentTime) * 1000 - 8);
  window.setTimeout(() => {
    if (!S.playbackUiActive) return;
    paintMetronomeBeat(beatIndex);
  }, delay);
}

function clearMetronomeLights() {
  metroDotsEl?.querySelectorAll('.mbz-metro-dot.is-lit').forEach((dot) => dot.classList.remove('is-lit'));
}

/** One click, tracked so muting can silence an already-scheduled envelope. */
function fireMetronomeClick(when, accent) {
  try {
    const ctx = getAudioContext();
    S.liveClicks = S.liveClicks.filter((c) => c.until > ctx.currentTime);
    const handle = playMetronomeClick(when, { accent });
    if (handle) S.liveClicks.push(handle);
  } catch { /* offline or no gesture yet */ }
}

/** Muting kills clicks already handed to the audio clock (lookahead window). */
function silencePendingClicks() {
  if (!S.liveClicks.length) return;
  const now = getAudioContext().currentTime;
  for (const { gain } of S.liveClicks) {
    try {
      const g = gain.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value, now);
      g.linearRampToValueAtTime(0, now + 0.005);
    } catch { /* ignore */ }
  }
  S.liveClicks = [];
}

/**
 * One bar of count-in: clicks + lights, then the transport starts exactly on
 * the last beat. Returns that absolute AudioContext time (the downbeat).
 */
function startCountIn() {
  const ctx = ensureAudio();
  const bpm = getBpm();
  const beats = getBeats();
  const startAt = ctx.currentTime + 0.08; // small pre-roll so click 1 is never late
  const plan = countInClickPlan(startAt, bpm, beats, COUNT_IN_BARS);
  const endsAt = startAt + countInSeconds(bpm, beats, COUNT_IN_BARS);

  metroGroupEl?.classList.add('is-count-in');
  clearMetronomeLights();
  for (const click of plan) {
    if (S.metronomePrefs.enabled) fireMetronomeClick(click.when, click.accent);
    scheduleMetronomeBeat(click.when, click.beatIndex);
  }

  const timerId = window.setTimeout(() => {
    metroGroupEl?.classList.remove('is-count-in');
    S.countInState = null;
  }, Math.max(0, (endsAt - ctx.currentTime) * 1000));

  S.countInState = { endsAt, beats, timerId };
  return endsAt;
}

function cancelCountIn() {
  if (!S.countInState) return;
  if (S.countInState.timerId != null) window.clearTimeout(S.countInState.timerId);
  S.countInState = null;
  metroGroupEl?.classList.remove('is-count-in');
  clearMetronomeLights();
}

  metroBtn?.addEventListener('click', () => {
    S.metronomePrefs = normalizeMetronomePrefs({ enabled: !S.metronomePrefs.enabled });
    saveMetronomePrefs(S.metronomePrefs);
    if (!S.metronomePrefs.enabled) silencePendingClicks();
    renderMetronome();
  });
  staffViewBtn?.addEventListener('click', () => {
    S.gridView = S.gridView === 'staff' ? 'grid' : 'staff';
    saveGridViewPrefs({ mode: S.gridView });
    if (S.gridView === 'staff') S.trackPopoverId = null;
    renderGrid();
    updateVelocityUi();
  });
  return { renderMetronome, renderGridViewButton, scheduleMetronomeBeat, fireMetronomeClick, clearMetronomeLights, silencePendingClicks, startCountIn, cancelCountIn };
}

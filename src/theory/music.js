export const CHROMATIC = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

const FLAT_TO_SHARP = { Db: 'C#', Eb: 'D#', Gb: 'F#', Ab: 'G#', Bb: 'A#' };
/** Enharmonic spellings that are not simple letter+b flats. */
const ENHARMONIC_TO_SHARP = {
  Cb: 'B',
  Fb: 'E',
  'E#': 'F',
  'B#': 'C',
  ...FLAT_TO_SHARP,
};

export function normalizePitch(note) {
  if (!note || note === 'N/A') return '';
  const trimmed = String(note).trim();
  if (ENHARMONIC_TO_SHARP[trimmed]) return ENHARMONIC_TO_SHARP[trimmed];
  const letter = trimmed.charAt(0).toUpperCase();
  const acc = trimmed.slice(1);
  const key = letter + acc;
  if (ENHARMONIC_TO_SHARP[key]) return ENHARMONIC_TO_SHARP[key];
  if (acc === 'b' && FLAT_TO_SHARP[letter + 'b']) return FLAT_TO_SHARP[letter + 'b'];
  if (acc === '#' && (letter === 'E' || letter === 'B')) return ENHARMONIC_TO_SHARP[letter + '#'];
  return letter + acc;
}

export function pitchToIndex(pitch) {
  return CHROMATIC.indexOf(normalizePitch(pitch));
}

export function getRoot(chord) {
  const match = chord.match(/^[A-G](#|b)?/);
  return match ? match[0] : chord;
}

export function getTheoryNotes(root, intervalsStr) {
  const rootIdx = pitchToIndex(root);
  if (rootIdx < 0) return [];
  return intervalsStr.split(/\s+/).map(Number).map((i) => CHROMATIC[(rootIdx + i) % 12]);
}

function getScaleSemitones(steps) {
  if (!steps?.length) return [0];
  let cumulative = 0;
  const semitones = [0];
  for (const step of steps) {
    cumulative += step;
    semitones.push(cumulative);
  }
  return semitones;
}

/** Pitch classes for each scale degree (closing octave excluded). */
function getScaleNotes(root, steps) {
  const rootIdx = pitchToIndex(root);
  if (rootIdx < 0 || !steps?.length) return [];
  const semis = getScaleSemitones(steps);
  const degreeSemis = semis[semis.length - 1] === 12 ? semis.slice(0, -1) : semis;
  return degreeSemis.map((s) => CHROMATIC[(rootIdx + s) % 12]);
}

function triadQuality(thirdInterval, fifthInterval) {
  if (thirdInterval === 3 && fifthInterval === 6) return 'dim';
  if (thirdInterval === 3 && fifthInterval === 7) return 'min';
  if (thirdInterval === 4 && fifthInterval === 7) return 'maj';
  if (thirdInterval === 4 && fifthInterval === 8) return 'aug';
  return 'maj';
}

function chordSymbol(root, quality) {
  if (quality === 'min') return `${root}m`;
  if (quality === 'dim') return `${root}dim`;
  if (quality === 'aug') return `${root}aug`;
  return root;
}

function romanNumeral(degree, quality) {
  const numerals = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
  let roman = numerals[degree] || String(degree + 1);
  if (quality === 'min') roman = roman.toLowerCase();
  if (quality === 'dim') roman = `${roman.toLowerCase()}°`;
  return roman;
}

/** Diatonic triad on each scale degree (7 degrees; octave not counted). */
export function getDiatonicTriads(root, steps) {
  const notes = getScaleNotes(root, steps);
  if (!notes.length) return [];
  const len = notes.length;

  return notes.map((rootNote, degree) => {
    const thirdNote = notes[(degree + 2) % len];
    const fifthNote = notes[(degree + 4) % len];
    const ri = pitchToIndex(rootNote);
    let ti = pitchToIndex(thirdNote);
    let fi = pitchToIndex(fifthNote);
    if (ti <= ri) ti += 12;
    if (fi <= ti) fi += 12;
    const quality = triadQuality(ti - ri, fi - ri);
    return {
      degree,
      root: rootNote,
      notes: [rootNote, thirdNote, fifthNote],
      quality,
      symbol: chordSymbol(rootNote, quality),
      roman: romanNumeral(degree, quality),
    };
  });
}


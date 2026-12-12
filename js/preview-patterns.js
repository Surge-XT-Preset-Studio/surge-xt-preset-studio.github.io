const DEFAULT_CHANNEL = 0;

function midiNote(note, start, duration, velocity = 96, channel = DEFAULT_CHANNEL) {
  return { note, start, duration, velocity, channel };
}

function chord(notes, start, duration, velocity = 88, strum = 0) {
  return notes.map((note, index) => {
    const offset = index * strum;
    return midiNote(note, start + offset, duration - offset, velocity - index * 2);
  });
}

function sequence(notes, step, duration, velocities = []) {
  return notes.map((note, index) =>
    midiNote(note, index * step, duration, velocities[index % velocities.length] ?? 96),
  );
}

function freezePattern(pattern) {
  return Object.freeze({
    ...pattern,
    notes: Object.freeze(pattern.notes.map((note) => Object.freeze(note))),
  });
}

/**
 * Built-in clips use seconds for `start` and `duration`. Note numbers, channels,
 * and velocities are MIDI values (0–127, 0–15, and 1–127 respectively).
 */
export const PREVIEW_PATTERNS = Object.freeze([
  freezePattern({
    id: 'chords',
    name: 'Chords',
    description: 'Four slow minor-key voicings for pads, sustained synths, and effects.',
    duration: 8,
    notes: [
      ...chord([48, 55, 60, 63, 67], 0, 1.82, 86),
      ...chord([45, 52, 56, 60, 63], 2, 1.82, 84),
      ...chord([51, 58, 63, 67, 70], 4, 1.82, 86),
      ...chord([46, 53, 58, 62, 65], 6, 1.82, 84),
    ],
  }),
  freezePattern({
    id: 'arpeggio',
    name: 'Arpeggio',
    description: 'A rising and falling eighth-note figure for sequenced and polyphonic patches.',
    duration: 4,
    notes: sequence(
      [60, 63, 67, 72, 67, 63, 62, 67, 70, 74, 70, 67, 63, 67, 72, 76],
      0.25,
      0.21,
      [100, 78, 88, 106],
    ),
  }),
  freezePattern({
    id: 'bass',
    name: 'Bass',
    description: 'A syncopated low-register groove with short notes and space for envelope tails.',
    duration: 8,
    notes: [
      midiNote(36, 0, 0.38, 116),
      midiNote(36, 0.75, 0.2, 96),
      midiNote(43, 1.25, 0.34, 106),
      midiNote(36, 2, 0.42, 118),
      midiNote(39, 2.75, 0.2, 100),
      midiNote(43, 3.25, 0.55, 108),
      midiNote(32, 4, 0.38, 118),
      midiNote(32, 4.75, 0.2, 96),
      midiNote(39, 5.25, 0.34, 106),
      midiNote(34, 6, 0.42, 116),
      midiNote(41, 6.75, 0.2, 100),
      midiNote(43, 7.25, 0.5, 110),
    ],
  }),
  freezePattern({
    id: 'lead',
    name: 'Lead',
    description: 'A melodic phrase with held notes and legato-sized gaps for lead and mono patches.',
    duration: 8,
    notes: [
      midiNote(67, 0, 0.42, 108),
      midiNote(70, 0.5, 0.2, 96),
      midiNote(72, 0.75, 0.68, 112),
      midiNote(75, 1.5, 0.42, 106),
      midiNote(74, 2, 0.2, 94),
      midiNote(72, 2.25, 0.2, 96),
      midiNote(70, 2.5, 0.92, 110),
      midiNote(67, 3.5, 0.42, 102),
      midiNote(63, 4, 0.42, 100),
      midiNote(67, 4.5, 0.2, 96),
      midiNote(70, 4.75, 0.68, 112),
      midiNote(74, 5.5, 0.42, 108),
      midiNote(75, 6, 0.2, 96),
      midiNote(77, 6.25, 0.42, 110),
      midiNote(75, 6.75, 0.2, 94),
      midiNote(72, 7, 0.82, 108),
    ],
  }),
  freezePattern({
    id: 'keys',
    name: 'Keys',
    description: 'Lightly strummed extended chords for electric-piano, keys, and harmonic patches.',
    duration: 8,
    notes: [
      ...chord([48, 55, 63, 67, 70, 74], 0, 1.76, 82, 0.018),
      ...chord([45, 52, 60, 63, 67, 72], 2, 1.76, 80, 0.018),
      ...chord([41, 48, 57, 60, 63, 67], 4, 1.76, 82, 0.018),
      ...chord([46, 53, 62, 65, 69, 74], 6, 1.76, 80, 0.018),
    ],
  }),
  freezePattern({
    id: 'pluck',
    name: 'Pluck',
    description: 'Short, accented notes across two octaves for attacks, decays, and plucked timbres.',
    duration: 4,
    notes: sequence(
      [60, 67, 63, 70, 62, 69, 65, 72, 60, 67, 63, 70, 65, 72, 69, 76],
      0.25,
      0.12,
      [116, 84, 96, 108],
    ),
  }),
]);

const PATTERNS_BY_ID = new Map(PREVIEW_PATTERNS.map((pattern) => [pattern.id, pattern]));

export function getPreviewPattern(id) {
  return typeof id === 'string' ? PATTERNS_BY_ID.get(id) : undefined;
}

function resolvePattern(patternOrId) {
  if (typeof patternOrId === 'string') {
    const pattern = getPreviewPattern(patternOrId);
    if (!pattern) {
      throw new RangeError(`Unknown preview pattern: ${patternOrId}`);
    }
    return pattern;
  }
  if (!patternOrId || typeof patternOrId !== 'object') {
    throw new TypeError('A preview pattern object or built-in pattern ID is required.');
  }
  return patternOrId;
}

function assertMidiInteger(value, name, minimum, maximum) {
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(`${name} must be an integer from ${minimum} to ${maximum}.`);
  }
}

/**
 * Compile a clip into integer-frame MIDI events. Events at the same frame are
 * stably ordered with note-offs before note-ons, which makes repeated notes and
 * loop boundaries retrigger instead of leaving a voice held.
 *
 * The returned event frames are relative to the beginning of each clip. An
 * event at `durationFrames` belongs to the end of the current loop and is
 * dispatched before frame zero of the next loop by SurgePreviewEngine.
 */
export function compilePreviewPattern(patternOrId, sampleRate) {
  const pattern = resolvePattern(patternOrId);
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError('sampleRate must be a positive finite number.');
  }
  if (!Number.isFinite(pattern.duration) || pattern.duration <= 0) {
    throw new RangeError('Preview pattern duration must be a positive finite number.');
  }
  if (!Array.isArray(pattern.notes) || pattern.notes.length === 0) {
    throw new RangeError('Preview pattern must contain at least one note.');
  }

  const durationFrames = Math.max(1, Math.round(pattern.duration * sampleRate));
  if (!Number.isSafeInteger(durationFrames)) {
    throw new RangeError('Preview pattern is too long for sample-accurate scheduling.');
  }

  const events = [];
  let sequenceNumber = 0;

  for (const note of pattern.notes) {
    if (!note || typeof note !== 'object') {
      throw new TypeError('Every preview note must be an object.');
    }

    const channel = note.channel ?? DEFAULT_CHANNEL;
    assertMidiInteger(note.note, 'MIDI note', 0, 127);
    assertMidiInteger(channel, 'MIDI channel', 0, 15);
    assertMidiInteger(note.velocity, 'MIDI velocity', 1, 127);

    if (!Number.isFinite(note.start) || note.start < 0 || note.start >= pattern.duration) {
      throw new RangeError('Every preview note must start within the pattern duration.');
    }
    if (!Number.isFinite(note.duration) || note.duration <= 0) {
      throw new RangeError('Every preview note must have a positive finite duration.');
    }
    if (note.start + note.duration > pattern.duration + Number.EPSILON * 16) {
      throw new RangeError('Preview notes may not extend beyond the pattern duration.');
    }

    const noteOnFrame = Math.min(
      durationFrames - 1,
      Math.max(0, Math.round(note.start * sampleRate)),
    );
    let noteOffFrame = Math.min(
      durationFrames,
      Math.max(0, Math.round((note.start + note.duration) * sampleRate)),
    );
    if (noteOffFrame <= noteOnFrame) {
      noteOffFrame = Math.min(durationFrames, noteOnFrame + 1);
    }

    const noteOrder = sequenceNumber;
    events.push({
      frame: noteOnFrame,
      status: 0x90 | channel,
      data1: note.note,
      data2: note.velocity,
      order: sequenceNumber++,
    });
    events.push({
      frame: noteOffFrame,
      status: 0x80 | channel,
      data1: note.note,
      data2: 0,
      order: sequenceNumber++,
    });

    // Keep the original note order as the final stable tie-breaker.
    events[events.length - 2].noteOrder = noteOrder;
    events[events.length - 1].noteOrder = noteOrder;
  }

  events.sort((a, b) => {
    if (a.frame !== b.frame) return a.frame - b.frame;
    const aIsNoteOff = (a.status & 0xf0) === 0x80 || a.data2 === 0;
    const bIsNoteOff = (b.status & 0xf0) === 0x80 || b.data2 === 0;
    if (aIsNoteOff !== bIsNoteOff) return aIsNoteOff ? -1 : 1;
    if (a.noteOrder !== b.noteOrder) return a.noteOrder - b.noteOrder;
    return a.order - b.order;
  });

  return {
    patternId: typeof pattern.id === 'string' ? pattern.id : null,
    duration: pattern.duration,
    durationFrames,
    sampleRate,
    events: events.map(({ frame, status, data1, data2, order }) => ({
      frame,
      status,
      data1,
      data2,
      order,
    })),
  };
}

export function compilePreviewEvents(patternOrId, sampleRate) {
  return compilePreviewPattern(patternOrId, sampleRate).events;
}

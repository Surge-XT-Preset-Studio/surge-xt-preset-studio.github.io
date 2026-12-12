import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PREVIEW_PATTERNS,
  compilePreviewEvents,
  compilePreviewPattern,
  getPreviewPattern,
} from '../js/preview-patterns.js';

const REQUIRED_IDS = ['chords', 'arpeggio', 'bass', 'lead', 'keys', 'pluck'];

function assertEventsSorted(events) {
  for (let index = 1; index < events.length; ++index) {
    const previous = events[index - 1];
    const current = events[index];
    assert.ok(previous.frame <= current.frame, `Event frames go backwards at index ${index}`);
    if (previous.frame !== current.frame) continue;

    const previousIsOff = (previous.status & 0xf0) === 0x80;
    const currentIsOff = (current.status & 0xf0) === 0x80;
    if (previousIsOff !== currentIsOff) {
      assert.ok(previousIsOff, `A note-on precedes a same-frame note-off at index ${index}`);
    } else {
      assert.ok(previous.order <= current.order, `Same-frame events lose their stable order at index ${index}`);
    }
  }
}

test('built-in clips expose all required preview choices and valid MIDI notes', () => {
  assert.ok(Object.isFrozen(PREVIEW_PATTERNS));
  assert.deepEqual(
    REQUIRED_IDS.map((id) => getPreviewPattern(id)?.id),
    REQUIRED_IDS,
  );
  assert.equal(new Set(PREVIEW_PATTERNS.map((pattern) => pattern.id)).size, PREVIEW_PATTERNS.length);

  for (const pattern of PREVIEW_PATTERNS) {
    assert.equal(typeof pattern.name, 'string');
    assert.ok(pattern.name.length > 0);
    assert.equal(typeof pattern.description, 'string');
    assert.ok(pattern.description.length > 20);
    assert.ok(Number.isFinite(pattern.duration) && pattern.duration > 0);
    assert.ok(Array.isArray(pattern.notes) && pattern.notes.length > 0);
    assert.ok(Object.isFrozen(pattern.notes));

    for (const note of pattern.notes) {
      assert.ok(Number.isInteger(note.note) && note.note >= 0 && note.note <= 127);
      assert.ok(Number.isInteger(note.velocity) && note.velocity >= 1 && note.velocity <= 127);
      assert.ok(Number.isInteger(note.channel) && note.channel >= 0 && note.channel <= 15);
      assert.ok(Number.isFinite(note.start) && note.start >= 0);
      assert.ok(Number.isFinite(note.duration) && note.duration > 0);
      assert.ok(note.start + note.duration <= pattern.duration);
    }
  }

  assert.equal(getPreviewPattern('does-not-exist'), undefined);
  assert.equal(getPreviewPattern(null), undefined);
});

test('every built-in clip compiles to ordered integer-frame note-ons and note-offs', () => {
  for (const pattern of PREVIEW_PATTERNS) {
    const schedule = compilePreviewPattern(pattern, 48_000);
    assert.equal(schedule.patternId, pattern.id);
    assert.equal(schedule.duration, pattern.duration);
    assert.equal(schedule.durationFrames, Math.round(pattern.duration * 48_000));
    assert.equal(schedule.sampleRate, 48_000);
    assert.equal(schedule.events.length, pattern.notes.length * 2);
    assertEventsSorted(schedule.events);

    pattern.notes.forEach((note, index) => {
      const noteOn = schedule.events.find((event) => event.order === index * 2);
      const noteOff = schedule.events.find((event) => event.order === index * 2 + 1);
      assert.ok(noteOn, `Missing note-on ${index} in ${pattern.id}`);
      assert.ok(noteOff, `Missing note-off ${index} in ${pattern.id}`);

      assert.equal(noteOn.status, 0x90 | note.channel);
      assert.equal(noteOn.data1, note.note);
      assert.equal(noteOn.data2, note.velocity);
      assert.equal(noteOn.frame, Math.round(note.start * 48_000));

      assert.equal(noteOff.status, 0x80 | note.channel);
      assert.equal(noteOff.data1, note.note);
      assert.equal(noteOff.data2, 0);
      assert.equal(noteOff.frame, Math.round((note.start + note.duration) * 48_000));
      assert.ok(noteOff.frame > noteOn.frame);
      assert.ok(noteOff.frame <= schedule.durationFrames);
    });
  }
});

test('same-frame note-offs precede note-ons and original note order breaks ties', () => {
  const pattern = {
    id: 'retrigger-test',
    duration: 1,
    notes: [
      { note: 60, start: 0, duration: 0.5, velocity: 100, channel: 0 },
      { note: 60, start: 0.5, duration: 0.5, velocity: 110, channel: 0 },
      { note: 64, start: 0.5, duration: 0.25, velocity: 90, channel: 0 },
    ],
  };

  const atBoundary = compilePreviewEvents(pattern, 100).filter((event) => event.frame === 50);
  assert.deepEqual(
    atBoundary.map((event) => [event.status & 0xf0, event.data1]),
    [
      [0x80, 60],
      [0x90, 60],
      [0x90, 64],
    ],
  );
});

test('a note ending on the clip boundary gets a note-off on durationFrames', () => {
  const events = compilePreviewEvents(
    { duration: 2, notes: [{ note: 72, start: 0, duration: 2, velocity: 127 }] },
    44_100,
  );
  assert.deepEqual(
    events.map(({ frame, status }) => ({ frame, kind: status & 0xf0 })),
    [
      { frame: 0, kind: 0x90 },
      { frame: 88_200, kind: 0x80 },
    ],
  );
});

test('frame conversion rounds note boundaries and preserves non-default channels', () => {
  const schedule = compilePreviewPattern(
    { duration: 1, notes: [{ note: 61, start: 0.15, duration: 0.25, velocity: 77, channel: 9 }] },
    10,
  );
  assert.equal(schedule.durationFrames, 10);
  assert.deepEqual(
    schedule.events.map(({ frame, status, data1, data2 }) => ({ frame, status, data1, data2 })),
    [
      { frame: 2, status: 0x99, data1: 61, data2: 77 },
      { frame: 4, status: 0x89, data1: 61, data2: 0 },
    ],
  );
});

test('very short notes still receive a later note-off without crossing the clip end', () => {
  const schedule = compilePreviewPattern(
    { duration: 0.01, notes: [{ note: 60, start: 0, duration: 0.0001, velocity: 90 }] },
    100,
  );
  assert.equal(schedule.durationFrames, 1);
  assert.deepEqual(schedule.events.map((event) => event.frame), [0, 1]);
});

test('compilation is deterministic and does not mutate caller-owned patterns', () => {
  const pattern = {
    id: 'immutable',
    duration: 1,
    notes: [
      { note: 48, start: 0, duration: 0.4, velocity: 90 },
      { note: 55, start: 0.25, duration: 0.5, velocity: 92, channel: 2 },
    ],
  };
  const snapshot = structuredClone(pattern);
  const first = compilePreviewPattern(pattern, 44_100);
  const second = compilePreviewPattern(pattern, 44_100);

  assert.deepEqual(pattern, snapshot);
  assert.deepEqual(first, second);
});

test('invalid patterns and MIDI values fail with useful errors', () => {
  const validNote = { note: 60, start: 0, duration: 0.5, velocity: 100 };
  assert.throws(() => compilePreviewPattern('missing-pattern', 48_000), /Unknown preview pattern/);
  assert.throws(() => compilePreviewPattern({ duration: 1, notes: [validNote] }, 0), /sampleRate/);
  assert.throws(() => compilePreviewPattern({ duration: 0, notes: [validNote] }, 48_000), /duration/);
  assert.throws(() => compilePreviewPattern({ duration: 1, notes: [] }, 48_000), /at least one note/);
  assert.throws(
    () => compilePreviewPattern({ duration: 1, notes: [{ ...validNote, note: 128 }] }, 48_000),
    /MIDI note/,
  );
  assert.throws(
    () => compilePreviewPattern({ duration: 1, notes: [{ ...validNote, velocity: 0 }] }, 48_000),
    /velocity/,
  );
  assert.throws(
    () => compilePreviewPattern({ duration: 1, notes: [{ ...validNote, channel: 16 }] }, 48_000),
    /channel/,
  );
  assert.throws(
    () => compilePreviewPattern({ duration: 1, notes: [{ ...validNote, start: -1 }] }, 48_000),
    /start within/,
  );
  assert.throws(
    () => compilePreviewPattern({ duration: 1, notes: [{ ...validNote, duration: 2 }] }, 48_000),
    /beyond the pattern/,
  );
});

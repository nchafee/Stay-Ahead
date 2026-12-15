import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDays, cleanMeetings } from '../src/meetings.js';

test('reads day names and packed day codes', () => {
  assert.deepEqual(parseDays(['Mon', 'Wed']), [1, 3]);
  assert.deepEqual(parseDays(['MWF']), [1, 3, 5]);
  assert.deepEqual(parseDays('TTh'), [2, 4]);
  assert.deepEqual(parseDays(['TR']), [2, 4]);
  assert.deepEqual(parseDays(['Thursday', 'tuesday']), [2, 4]);
  assert.deepEqual(parseDays(['someday']), []);
});

test('cleans meeting times and drops unusable ones', () => {
  const out = cleanMeetings([
    { days: ['Mon', 'Wed'], start: '9:30', end: '10:45', location: 'Room 204', label: 'Lecture' },
    { days: ['Fri'], start: '2:00 PM', end: '3:50 pm', location: '' },
    { days: ['Mon', 'Wed'], start: '09:30', end: '10:45' }, // duplicate
    { days: ['Tue'], start: 'noon' },                         // no usable time
    { days: [], start: '10:00' },                             // no days
    { days: ['Thu'], start: '11:00', end: '10:00' }           // end before start
  ]);
  assert.deepEqual(out, [
    { days: [1, 3], start: '09:30', end: '10:45', location: 'Room 204', label: 'Lecture' },
    { days: [5], start: '14:00', end: '15:50', location: '', label: '' },
    { days: [4], start: '11:00', end: null, location: '', label: '' }
  ]);
  assert.deepEqual(cleanMeetings(null), []);
});

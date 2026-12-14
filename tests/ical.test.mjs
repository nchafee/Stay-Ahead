// Run with: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseIcs } from '../src/ical.js';

const wrap = body => 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nX-WR-CALNAME:Test Cal\r\n' + body + 'END:VCALENDAR\r\n';
const win = { from: new Date('2026-08-01T00:00:00Z'), to: new Date('2027-06-01T00:00:00Z'), timeZone: 'America/New_York' };

test('Canvas-style assignment (UTC time, course in brackets)', () => {
  const { name, events } = parseIcs(wrap(
    'BEGIN:VEVENT\r\nUID:event-assignment-12345\r\nDTSTART:20260915T035900Z\r\nDTEND:20260915T035900Z\r\n' +
    'SUMMARY:Essay 1 [ENGL 101-03 Fall 2026]\r\nEND:VEVENT\r\n'), win);
  assert.equal(name, 'Test Cal');
  assert.equal(events.length, 1);
  assert.equal(events[0].uid, 'event-assignment-12345');
  assert.equal(events[0].start, '2026-09-15T03:59:00.000Z');
  assert.equal(events[0].title, 'Essay 1 [ENGL 101-03 Fall 2026]');
});

test('all-day event and folded, escaped text', () => {
  const { events } = parseIcs(wrap(
    'BEGIN:VEVENT\r\nUID:a1\r\nDTSTART;VALUE=DATE:20261001\r\nSUMMARY:Band concert\\, gym\r\n  doors at 6\r\nEND:VEVENT\r\n'), win);
  assert.equal(events[0].allDay, true);
  assert.equal(events[0].start, '2026-10-01');
  assert.equal(events[0].end, '2026-10-02');
  assert.equal(events[0].title, 'Band concert, gym doors at 6');
});

test('weekly repeat in a time zone keeps local time across DST, with EXDATE and a moved instance', () => {
  const { events } = parseIcs(wrap(
    'BEGIN:VEVENT\r\nUID:shift\r\nDTSTART;TZID=America/New_York:20261026T170000\r\nDTEND;TZID=America/New_York:20261026T210000\r\n' +
    'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6\r\nEXDATE;TZID=America/New_York:20261028T170000\r\nSUMMARY:Work shift\r\n' +
    'BEGIN:VALARM\r\nACTION:DISPLAY\r\nSUMMARY:ignored\r\nEND:VALARM\r\nEND:VEVENT\r\n' +
    'BEGIN:VEVENT\r\nUID:shift\r\nRECURRENCE-ID;TZID=America/New_York:20261102T170000\r\nDTSTART;TZID=America/New_York:20261102T180000\r\n' +
    'DTEND;TZID=America/New_York:20261102T220000\r\nSUMMARY:Work shift (late)\r\nEND:VEVENT\r\n'), win);
  const starts = events.map(e => e.start + ' ' + e.title);
  assert.deepEqual(starts, [
    '2026-10-26T21:00:00.000Z Work shift',          // EDT, UTC-4
    '2026-11-02T23:00:00.000Z Work shift (late)',   // moved, EST UTC-5
    '2026-11-04T22:00:00.000Z Work shift',          // EST, still 5 pm local
    '2026-11-09T22:00:00.000Z Work shift',
    '2026-11-11T22:00:00.000Z Work shift'
  ]);
  assert.equal(events[0].end, '2026-10-27T01:00:00.000Z');
});

test('floating times use the calendar or browser zone; window and cancelled events are respected', () => {
  const { events } = parseIcs(wrap(
    'BEGIN:VEVENT\r\nUID:f\r\nDTSTART:20260901T090000\r\nDURATION:PT1H\r\nSUMMARY:Practice\r\nEND:VEVENT\r\n' +
    'BEGIN:VEVENT\r\nUID:old\r\nDTSTART:20250101T090000Z\r\nSUMMARY:Too old\r\nEND:VEVENT\r\n' +
    'BEGIN:VEVENT\r\nUID:c\r\nDTSTART:20260902T090000Z\r\nSTATUS:CANCELLED\r\nSUMMARY:Cancelled\r\nEND:VEVENT\r\n'), win);
  assert.equal(events.length, 1);
  assert.equal(events[0].start, '2026-09-01T13:00:00.000Z');
  assert.equal(events[0].end, '2026-09-01T14:00:00.000Z');
});

test('monthly by weekday and daily with UNTIL', () => {
  const { events } = parseIcs(wrap(
    'BEGIN:VEVENT\r\nUID:m\r\nDTSTART:20260908T230000Z\r\nRRULE:FREQ=MONTHLY;BYDAY=2TU;UNTIL=20261231T000000Z\r\nSUMMARY:Club\r\nEND:VEVENT\r\n' +
    'BEGIN:VEVENT\r\nUID:d\r\nDTSTART;VALUE=DATE:20260901\r\nRRULE:FREQ=DAILY;INTERVAL=2;UNTIL=20260907\r\nSUMMARY:Run\r\nEND:VEVENT\r\n'), win);
  assert.deepEqual(events.filter(e => e.title === 'Club').map(e => e.start.slice(0, 10)), ['2026-09-08', '2026-10-13', '2026-11-10', '2026-12-08']);
  assert.deepEqual(events.filter(e => e.title === 'Run').map(e => e.start), ['2026-09-01', '2026-09-03', '2026-09-05', '2026-09-07']);
});

test('endless repeat stops at the window end', () => {
  const { events } = parseIcs(wrap(
    'BEGIN:VEVENT\r\nUID:w\r\nDTSTART:20260901T120000Z\r\nRRULE:FREQ=WEEKLY\r\nSUMMARY:Weekly\r\nEND:VEVENT\r\n'), win);
  assert.ok(events.length > 30 && events.length < 45);
  assert.ok(events.every(e => e.start < '2027-06-01'));
});

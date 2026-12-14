// Reads iCalendar (.ics) feeds, the "calendar link" format that Canvas, Google
// Calendar, BAND and most work-schedule apps can share.
// parseIcs() turns the feed text into a plain list of events inside a date
// window, with repeating events expanded and every time converted to UTC.

const MAX_EVENTS = 1500;
const MAX_REPEATS = 3000; // per repeating event, so a bad rule can't loop forever

// Outlook/Exchange feeds sometimes use Windows zone names instead of IANA ones.
const WINDOWS_ZONES = {
  'Eastern Standard Time': 'America/New_York',
  'Central Standard Time': 'America/Chicago',
  'Mountain Standard Time': 'America/Denver',
  'US Mountain Standard Time': 'America/Phoenix',
  'Pacific Standard Time': 'America/Los_Angeles',
  'Alaskan Standard Time': 'America/Anchorage',
  'Hawaiian Standard Time': 'Pacific/Honolulu',
  'Atlantic Standard Time': 'America/Halifax',
  'GMT Standard Time': 'Europe/London',
  'W. Europe Standard Time': 'Europe/Berlin',
  'Romance Standard Time': 'Europe/Paris',
  'Central European Standard Time': 'Europe/Warsaw',
  'AUS Eastern Standard Time': 'Australia/Sydney',
  'India Standard Time': 'Asia/Kolkata',
  'China Standard Time': 'Asia/Shanghai',
  'Tokyo Standard Time': 'Asia/Tokyo',
  'UTC': 'UTC'
};

const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/**
 * @param {string} text  the .ics file
 * @param {object} opts  { from: Date, to: Date, timeZone: IANA zone for times with no zone }
 * @returns {{ name: string, events: Array<{uid,title,start,end,allDay,location}> }}
 */
export function parseIcs(text, opts = {}) {
  const from = opts.from ? opts.from.getTime() : -Infinity;
  const to = opts.to ? opts.to.getTime() : Infinity;
  const lines = unfold(text);

  let calName = '';
  let calZone = '';
  const vevents = [];
  let cur = null;
  let depth = 0; // ignore VALARM etc. nested inside VEVENT
  for (const line of lines) {
    const p = parseLine(line);
    if (!p) continue;
    if (p.name === 'BEGIN') {
      if (cur) { depth++; continue; }
      if (p.value.toUpperCase() === 'VEVENT') cur = {};
      continue;
    }
    if (p.name === 'END') {
      if (cur && depth) { depth--; continue; }
      if (cur && p.value.toUpperCase() === 'VEVENT') { vevents.push(cur); cur = null; }
      continue;
    }
    if (cur) {
      if (depth) continue;
      if (p.name === 'EXDATE' || p.name === 'RDATE') (cur[p.name] = cur[p.name] || []).push(p);
      else if (!(p.name in cur)) cur[p.name] = p;
    } else if (p.name === 'X-WR-CALNAME') {
      calName = unescapeText(p.value);
    } else if (p.name === 'X-WR-TIMEZONE') {
      calZone = p.value.trim();
    }
  }

  const defaultZone = validZone(calZone) || validZone(opts.timeZone) || 'UTC';

  // Moved or edited single occurrences of a repeating event (RECURRENCE-ID).
  const overridden = new Map(); // uid -> Set of original start times (ms)
  for (const ev of vevents) {
    if (ev['RECURRENCE-ID'] && ev.UID) {
      const t = toTime(ev['RECURRENCE-ID'], defaultZone);
      if (t) {
        if (!overridden.has(ev.UID.value)) overridden.set(ev.UID.value, new Set());
        overridden.get(ev.UID.value).add(t.ms);
      }
    }
  }

  const out = [];
  for (const ev of vevents) {
    if (out.length >= MAX_EVENTS) break;
    if (!ev.DTSTART) continue;
    if (ev.STATUS && ev.STATUS.value.toUpperCase() === 'CANCELLED') continue;
    const start = toTime(ev.DTSTART, defaultZone);
    if (!start) continue;

    let lengthMs;
    const end = ev.DTEND && toTime(ev.DTEND, defaultZone);
    if (end && end.ms >= start.ms) lengthMs = end.ms - start.ms;
    else if (ev.DURATION) lengthMs = parseDuration(ev.DURATION.value);
    if (!(lengthMs >= 0)) lengthMs = start.allDay ? 86400000 : 0;

    const uid = ev.UID ? ev.UID.value.trim() : '';
    const base = {
      title: unescapeText(ev.SUMMARY ? ev.SUMMARY.value : '').trim() || '(No title)',
      location: unescapeText(ev.LOCATION ? ev.LOCATION.value : '').trim(),
      allDay: start.allDay
    };
    const baseUid = uid || hash(base.title + start.ms);

    const push = (ms, key) => {
      if (out.length >= MAX_EVENTS) return;
      if (ms + lengthMs < from || ms > to) return;
      out.push({
        uid: key,
        title: base.title.slice(0, 200),
        location: base.location.slice(0, 200),
        allDay: base.allDay,
        start: base.allDay ? isoDate(ms) : new Date(ms).toISOString(),
        end: base.allDay ? isoDate(ms + Math.max(lengthMs, 86400000)) : new Date(ms + lengthMs).toISOString()
      });
    };

    if (ev['RECURRENCE-ID']) {
      push(start.ms, baseUid + '#' + toTime(ev['RECURRENCE-ID'], defaultZone).ms);
      continue;
    }
    if (!ev.RRULE && !ev.RDATE) {
      push(start.ms, baseUid);
      continue;
    }

    const skip = new Set(overridden.get(uid) || []);
    for (const ex of ev.EXDATE || []) {
      for (const v of ex.value.split(',')) {
        const t = toTime({ params: ex.params, value: v.trim() }, start.zone || defaultZone);
        if (t) skip.add(t.ms);
      }
    }
    const times = ev.RRULE ? expandRule(ev.RRULE.value, start, to) : [start.ms];
    for (const r of ev.RDATE || []) {
      for (const v of r.value.split(',')) {
        const t = toTime({ params: r.params, value: v.trim() }, start.zone || defaultZone);
        if (t) times.push(t.ms);
      }
    }
    for (const ms of times) {
      if (skip.has(ms)) continue;
      push(ms, baseUid + '#' + ms);
    }
  }

  out.sort((a, b) => a.start.localeCompare(b.start));
  return { name: calName.slice(0, 80), events: out };
}

// ---------------------------------------------------------------- lines

function unfold(text) {
  return String(text).replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}

// "DTSTART;TZID=America/New_York:20260901T090000" -> { name, params, value }
function parseLine(line) {
  let i = 0;
  let inQuote = false;
  for (; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQuote = !inQuote;
    else if (ch === ':' && !inQuote) break;
  }
  if (i >= line.length) return null;
  const head = line.slice(0, i);
  const value = line.slice(i + 1);
  const parts = head.split(';');
  const params = {};
  for (const part of parts.slice(1)) {
    const eq = part.indexOf('=');
    if (eq > 0) params[part.slice(0, eq).toUpperCase()] = part.slice(eq + 1).replace(/^"|"$/g, '');
  }
  return { name: parts[0].toUpperCase(), params, value };
}

function unescapeText(s) {
  return String(s).replace(/\\([nN,;\\])/g, (m, c) => (c === 'n' || c === 'N' ? ' ' : c));
}

// ---------------------------------------------------------------- times

// Turns a DTSTART-style property into { ms (UTC), allDay, zone, wall } where
// wall is the local date-time parts, used to repeat events in local time.
function toTime(prop, defaultZone) {
  const v = String(prop.value || '').trim();
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(v);
  if (!m) return null;
  const wall = [+m[1], +m[2], +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)];
  if (!m[4] || (prop.params && prop.params.VALUE === 'DATE')) {
    return { ms: Date.UTC(wall[0], wall[1] - 1, wall[2]), allDay: true, zone: 'UTC', wall };
  }
  if (m[7]) return { ms: Date.UTC(wall[0], wall[1] - 1, wall[2], wall[3], wall[4], wall[5]), allDay: false, zone: 'UTC', wall };
  const zone = validZone(prop.params && prop.params.TZID) || defaultZone;
  return { ms: wallToUtc(wall, zone), allDay: false, zone, wall };
}

const zoneCache = new Map();
function validZone(z) {
  if (!z) return '';
  z = String(z).replace(/^\/+/, '').trim();
  if (WINDOWS_ZONES[z]) z = WINDOWS_ZONES[z];
  if (zoneCache.has(z)) return zoneCache.get(z);
  let ok = '';
  try { new Intl.DateTimeFormat('en-US', { timeZone: z }); ok = z; } catch { ok = ''; }
  zoneCache.set(z, ok);
  return ok;
}

const fmtCache = new Map();
function zoneOffset(ms, zone) {
  if (zone === 'UTC') return 0;
  let f = fmtCache.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
    fmtCache.set(zone, f);
  }
  const p = {};
  for (const part of f.formatToParts(new Date(ms))) p[part.type] = part.value;
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

// Local wall-clock time in a zone -> UTC milliseconds.
function wallToUtc(w, zone) {
  const guess = Date.UTC(w[0], w[1] - 1, w[2], w[3], w[4], w[5]);
  let ms = guess - zoneOffset(guess, zone);
  const again = guess - zoneOffset(ms, zone);
  if (again !== ms) ms = again;
  return ms;
}

function isoDate(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function parseDuration(v) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(v).trim());
  if (!m) return NaN;
  const ms = (((+(m[2] || 0) * 7 + +(m[3] || 0)) * 24 + +(m[4] || 0)) * 60 + +(m[5] || 0)) * 60000 + +(m[6] || 0) * 1000;
  return m[1] === '-' ? NaN : ms;
}

// ---------------------------------------------------------------- repeating events

// Expands an RRULE (daily, weekly, monthly or yearly) into start times, in UTC ms.
// Repeats happen at the same local time in the event's zone, so they stay put across
// daylight-saving changes.
function expandRule(rule, start, until) {
  const r = {};
  for (const part of rule.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) r[part.slice(0, eq).toUpperCase()] = part.slice(eq + 1);
  }
  const freq = (r.FREQ || '').toUpperCase();
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) return [start.ms];
  const interval = Math.max(1, parseInt(r.INTERVAL, 10) || 1);
  const count = r.COUNT ? Math.max(1, parseInt(r.COUNT, 10) || 1) : Infinity;
  let end = until;
  if (r.UNTIL) {
    const u = toTime({ params: {}, value: r.UNTIL }, start.zone);
    if (u) end = Math.min(end, u.allDay ? u.ms + 86399999 : u.ms);
  }
  const byDay = (r.BYDAY || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean)
    .map(s => { const m = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(s); return m ? { n: m[1] ? +m[1] : 0, day: DAY_CODES.indexOf(m[2]) } : null; })
    .filter(Boolean);
  const byMonthDay = (r.BYMONTHDAY || '').split(',').map(s => parseInt(s, 10)).filter(n => n && Math.abs(n) <= 31);

  const [Y, M, D, h, mi, s] = start.wall;
  const toMs = (y, mo, d) => {
    if (start.allDay || start.zone === 'UTC') return Date.UTC(y, mo, d, h, mi, s);
    return wallToUtc([y, mo + 1, d, h, mi, s], start.zone);
  };
  const out = [];
  let made = 0;
  const add = (y, mo, d) => {
    const ms = toMs(y, mo, d);
    if (ms < start.ms) return true;
    if (ms > end || made >= count) return false;
    made++;
    out.push(ms);
    return out.length < MAX_REPEATS;
  };

  if (freq === 'DAILY') {
    for (let i = 0; ; i += interval) {
      const d = new Date(Date.UTC(Y, M - 1, D + i));
      if (!add(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())) break;
    }
  } else if (freq === 'WEEKLY') {
    const days = byDay.length ? byDay.map(b => b.day).sort((a, b) => a - b) : [new Date(Date.UTC(Y, M - 1, D)).getUTCDay()];
    const startDow = new Date(Date.UTC(Y, M - 1, D)).getUTCDay();
    outer:
    for (let w = 0; ; w += interval) {
      for (const dow of days) {
        const d = new Date(Date.UTC(Y, M - 1, D - startDow + w * 7 + dow));
        if (!add(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())) break outer;
      }
    }
  } else {
    const step = freq === 'YEARLY' ? 12 * interval : interval;
    outer2:
    for (let k = 0; ; k += step) {
      const first = new Date(Date.UTC(Y, M - 1 + k, 1));
      const y = first.getUTCFullYear();
      const mo = first.getUTCMonth();
      const daysIn = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
      let dates = [];
      if (byDay.length) {
        for (const b of byDay) {
          const matches = [];
          for (let d = 1; d <= daysIn; d++) if (new Date(Date.UTC(y, mo, d)).getUTCDay() === b.day) matches.push(d);
          if (b.n > 0) { if (matches[b.n - 1]) dates.push(matches[b.n - 1]); }
          else if (b.n < 0) { if (matches[matches.length + b.n]) dates.push(matches[matches.length + b.n]); }
          else dates.push(...matches);
        }
      } else if (byMonthDay.length) {
        dates = byMonthDay.map(n => (n > 0 ? n : daysIn + n + 1)).filter(d => d >= 1 && d <= daysIn);
      } else if (D <= daysIn) {
        dates = [D];
      }
      dates = [...new Set(dates)].sort((a, b) => a - b);
      if (first.getTime() > end) break;
      for (const d of dates) if (!add(y, mo, d)) break outer2;
      if (k > 12 * 60) break; // 60 years
    }
  }
  return out;
}

function hash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return 'h' + (h >>> 0).toString(36);
}

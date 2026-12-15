// Cleans up weekly class meeting times read from a syllabus.

function text(v, max) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

// Weekly class times. Days become numbers (0 = Sunday ... 6 = Saturday), like JavaScript's getDay().
const DAY_NAMES = { su: 0, sun: 0, sunday: 0, m: 1, mo: 1, mon: 1, monday: 1, t: 2, tu: 2, tue: 2, tues: 2, tuesday: 2,
  w: 3, we: 3, wed: 3, wednesday: 3, r: 4, th: 4, thu: 4, thur: 4, thurs: 4, thursday: 4, f: 5, fr: 5, fri: 5, friday: 5,
  s: 6, sa: 6, sat: 6, saturday: 6 };

export function parseDays(list) {
  const days = new Set();
  for (const raw of Array.isArray(list) ? list : [list]) {
    if (typeof raw !== 'string') continue;
    const word = raw.trim().toLowerCase().replace(/\.$/, '');
    if (word in DAY_NAMES) { days.add(DAY_NAMES[word]); continue; }
    // Packed codes such as "MWF", "TR", "TTh", "MW".
    const codes = raw.trim().match(/Th|Tu|Sa|Su|[MTWRFS]/gi);
    if (codes && codes.join('').length === raw.replace(/[\s,/&-]/g, '').length) {
      for (const c of codes) if (c.toLowerCase() in DAY_NAMES) days.add(DAY_NAMES[c.toLowerCase()]);
    }
  }
  return [...days].sort((a, b) => a - b);
}

// "09:30", "9:30", "9:30 AM" or "2 pm" -> "HH:MM" (24-hour), otherwise null.
function cleanTime(v) {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*([ap])?\.?\s*m?\.?$/i.exec(typeof v === 'string' ? v.trim() : '');
  if (!m || (!m[2] && !m[3])) return null;
  let h = +m[1];
  const min = m[2] ? +m[2] : 0;
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    h = h % 12 + (m[3].toLowerCase() === 'p' ? 12 : 0);
  }
  if (h > 23 || min > 59) return null;
  return (h < 10 ? '0' : '') + h + ':' + (min < 10 ? '0' : '') + min;
}

export function cleanMeetings(list) {
  const out = [];
  const seen = new Set();
  for (const m of Array.isArray(list) ? list : []) {
    if (!m || typeof m !== 'object') continue;
    const days = parseDays(m.days);
    const start = cleanTime(m.start);
    let end = cleanTime(m.end);
    if (!days.length || !start) continue;
    if (end && end <= start) end = null;
    const key = days.join(',') + '|' + start;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ days, start, end, location: text(m.location, 60), label: text(m.label, 30) });
    if (out.length >= 6) break;
  }
  return out;
}


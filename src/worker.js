// Stay Ahead: Cloudflare Worker.
// Serves the site from /public, and adds two endpoints:
// - POST /api/syllabus reads a syllabus (file, pasted text or photos) with Workers AI
//   and returns the class details as JSON.
// - POST /api/calendar fetches a calendar link (.ics feed from Canvas, Google Calendar,
//   BAND, work-schedule apps...) and returns its events as JSON. Browsers can't read
//   those links directly because the other sites don't allow it (CORS).
// Nothing sent here is stored.

import { parseIcs } from './ical.js';
import { cleanMeetings } from './meetings.js';

const MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
// Vision model that reads the text out of syllabus photos and screenshots.
const VISION_MODEL = '@cf/google/gemma-4-26b-a4b-it';
const VISION_FALLBACK_MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct'; // tried if the first model reads nothing
const MAX_IMAGES = 12;  // photo pieces; a long screenshot is cut into several in the browser
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;   // per photo, after the browser shrinks it
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_TEXT_CHARS = 45000;              // keeps the prompt inside the model's context window

const SCHEMA = {
  type: 'object',
  properties: {
    className: { type: 'string' },
    categories: {
      type: 'array',
      items: {
        type: 'object',
        properties: { name: { type: 'string' }, weight: { type: 'number' } },
        required: ['name', 'weight']
      }
    },
    absencesAllowed: { type: ['integer', 'null'] },
    penaltyNote: { type: 'string' },
    meetings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          days: { type: 'array', items: { type: 'string' } },
          start: { type: 'string' },
          end: { type: ['string', 'null'] },
          location: { type: 'string' },
          label: { type: 'string' }
        },
        required: ['days', 'start']
      }
    },
    firstDay: { type: ['string', 'null'] },
    lastDay: { type: ['string', 'null'] },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          category: { type: 'string' },
          date: { type: 'string' },
          time: { type: ['string', 'null'] }
        },
        required: ['title', 'category', 'date']
      }
    }
  },
  required: ['className', 'categories', 'absencesAllowed', 'penaltyNote', 'items']
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/syllabus') {
      try {
        return await handleSyllabus(request, env, url);
      } catch (err) {
        console.error('syllabus error', err && err.stack || err);
        return json({ error: 'Something went wrong reading the syllabus. Please try again.' }, 500);
      }
    }
    if (url.pathname === '/api/calendar') {
      try {
        return await handleCalendar(request, url);
      } catch (err) {
        console.error('calendar error', err && err.stack || err);
        return json({ error: 'Something went wrong reading that calendar. Please try again.' }, 500);
      }
    }
    if (url.pathname.startsWith('/api/')) return json({ error: 'Not found' }, 404);
    return env.ASSETS.fetch(request);
  }
};

async function handleSyllabus(request, env, url) {
  if (request.method !== 'POST') return json({ error: 'Use POST.' }, 405);

  // Only accept requests from this site's own pages.
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return json({ error: 'Not allowed.' }, 403);

  if (!env.AI) {
    return json({ error: 'Syllabus reading is not set up yet: the Workers AI binding is missing.' }, 503);
  }

  const length = Number(request.headers.get('Content-Length') || 0);
  if (length > MAX_UPLOAD_BYTES) return json({ error: 'That file is too big. The limit is 10 MB.' }, 413);

  let form;
  try {
    form = await request.formData();
  } catch {
    return json({ error: 'Send the syllabus as a file or as text.' }, 400);
  }

  const today = isDate(form.get('today')) ? form.get('today') : new Date().toISOString().slice(0, 10);
  const semester = String(form.get('semester') || '').slice(0, 80);
  let text = String(form.get('text') || '').trim();
  const file = form.get('file');
  const images = form.getAll('image').filter(isFile);
  let photoText = null; // what was read from photos, sent back so the student can see and fix it
  if (isFile(file) && isImage(file)) images.unshift(file);

  if (!text && images.length) {
    const read = await readImages(env, images);
    if (read.error) return json({ error: read.error }, read.status);
    text = read.text;
    photoText = text.slice(0, 20000);
  } else if (!text && file && typeof file === 'object' && 'arrayBuffer' in file) {
    if (file.size > MAX_UPLOAD_BYTES) return json({ error: 'That file is too big. The limit is 10 MB.' }, 413);
    const name = file.name || 'syllabus';
    if (/\.(txt|md)$/i.test(name) || (file.type || '').startsWith('text/')) {
      text = (await file.text()).trim();
    } else {
      const converted = await env.AI.toMarkdown({ name, blob: new Blob([await file.arrayBuffer()], { type: file.type || undefined }) });
      if (!converted || converted.format === 'error') {
        return json({ error: 'Couldn’t read that file. Try a PDF or Word (.docx) file, or paste the text instead.' }, 422);
      }
      text = String(converted.data || '').trim();
    }
  }

  if (text.replace(/[\s#*|\-_]/g, '').length < 40) {
    return json({ error: images.length
      ? 'Couldn’t make out the syllabus in that photo. Try a sharper, well-lit photo taken straight on, or paste the text instead.'
      : 'No readable text was found. If this is a scanned PDF, take a screenshot or photo of it and use Upload photo instead.',
      photoText }, 422);
  }
  if (text.length > MAX_TEXT_CHARS) text = text.slice(0, MAX_TEXT_CHARS);

  const system = [
    'You extract structured data from a college course syllabus for a student planner.',
    `Today is ${today}.` + (semester ? ` The semester is "${semester}".` : ''),
    'Rules:',
    '- className: the course code and/or short title, e.g. "BIO 101" or "BIO 101: Intro to Biology".',
    '- categories: the graded components and their percentage of the final grade, e.g. Homework 20, Exams 50. Use the syllabus\'s own names. Weights are numbers (20 means 20%). If the syllabus gives points instead of percents, convert to percents of the total. If no grading breakdown is given, return an empty list.',
    '- absencesAllowed: how many absences are allowed before a penalty, as a whole number. Use null if the syllabus does not state a number.',
    '- penaltyNote: one or two short sentences on what happens when the absence limit is passed. Use "" if not stated.',
    '- items: every assignment, quiz, exam, project, paper or other graded deadline that has a specific date. Use the date in YYYY-MM-DD form. Choose the year so the date falls in this semester (near today). time is 24-hour HH:MM if a due time is stated, otherwise null. category must be exactly one of the category names you returned (pick the closest); use "Other" only if there are no categories.',
    '- meetings: when the class meets every week, one entry per meeting pattern. days are day names like "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun" (spell out codes such as MWF, TR or TTh: R and Th mean Thursday). start and end are 24-hour HH:MM (end null if not given). location is the room or "Online" if stated, otherwise "". label is "Lecture", "Lab", "Discussion" or similar if the syllabus separates them, otherwise "". Return an empty list if no meeting times are stated. Office hours are not meetings.',
    '- firstDay and lastDay: the first and last day of classes for this course in YYYY-MM-DD form, if the syllabus states them or its schedule shows them (the first and last dated class session). Use null if unknown.',
    '- Course schedules are often tables with a date on each row and columns such as Quiz, Exam, Assignment, Due or Homework. Every entry in one of those columns is a graded item on that row\'s date: for example a Quiz column entry "Chapter 2" on 8-Sep becomes "Quiz: Chapter 2", and "CA-1" in an assignment column on 3-Sep becomes an item due that day. Use a legend or key in the syllabus to spell out codes, e.g. "CA-1 (Conceptual Assignment)". Dates written like "3-Sep" or "9/3" have no year: add one as described above.',
    '- In items, do not include class meetings, readings, holidays, labs or lecture topics unless they are graded deadlines. Do not invent anything that is not in the syllabus.',
    'Respond with JSON only.'
  ].join('\n');

  const result = await env.AI.run(MODEL, {
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: 'Syllabus:\n\n' + text }
    ],
    response_format: { type: 'json_schema', json_schema: SCHEMA },
    max_tokens: 4096,
    temperature: 0
  });

  let data = result && result.response;
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data.replace(/^```(?:json)?\s*|\s*```$/g, ''));
    } catch {
      return json({ error: 'The AI’s answer couldn’t be read. Please try again, or paste the text instead.' }, 502);
    }
  }
  return json({ class: clean(data), photoText });
}

const MAX_FEED_BYTES = 5 * 1024 * 1024;

// Fetches a calendar link and returns its events from 60 days ago to a year ahead.
// The link is sent in the request body (not the address) because links like Canvas's
// and Google's work like a password.
async function handleCalendar(request, url) {
  if (request.method !== 'POST') return json({ error: 'Use POST.' }, 405);
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return json({ error: 'Not allowed.' }, 403);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Send the calendar link.' }, 400);
  }
  const feed = feedUrl(body && body.url);
  if (!feed) {
    return json({ error: 'That doesn’t look like a calendar link. It should start with https:// or webcal://.' }, 400);
  }

  let res;
  try {
    res = await fetch(feed, {
      headers: { Accept: 'text/calendar, text/plain;q=0.9, */*;q=0.5', 'User-Agent': 'StayAhead-Calendar/1.0' },
      redirect: 'follow',
      signal: AbortSignal.timeout(20000)
    });
  } catch (err) {
    console.log('calendar fetch failed', feed.hostname, err && err.message);
    return json({ error: 'Couldn’t reach that link. Check that it’s copied in full and try again.' }, 502);
  }
  if (res.status === 401 || res.status === 403) {
    return json({ error: 'That calendar is private. Copy its secret or export link instead (see the steps for your app).' }, 422);
  }
  if (res.status === 404 || res.status === 410) {
    return json({ error: 'That link no longer works. It may have been reset. Copy a fresh one from the app.' }, 422);
  }
  if (!res.ok) return json({ error: 'The other app didn’t answer (error ' + res.status + '). Try again later.' }, 502);

  const text = await readLimited(res, MAX_FEED_BYTES);
  if (text === null) return json({ error: 'That calendar is too big to read.' }, 413);
  if (!/BEGIN:VCALENDAR/i.test(text.slice(0, 2000))) {
    return json({ error: 'That link opens a web page, not a calendar feed. Look for a link labeled iCal, .ics, “calendar feed”, “subscribe” or “export”.' }, 422);
  }

  const now = Date.now();
  const { name, events } = parseIcs(text, {
    from: new Date(now - 60 * 86400000),
    to: new Date(now + 366 * 86400000),
    timeZone: typeof body.timeZone === 'string' ? body.timeZone.slice(0, 64) : ''
  });
  return json({ name, events });
}

// Accepts https://, http:// and webcal:// links to public hosts.
function feedUrl(raw) {
  if (typeof raw !== 'string') return null;
  let s = raw.trim();
  if (!s || s.length > 2000) return null;
  s = s.replace(/^webcals?:\/\//i, 'https://');
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  if (!host.includes('.') || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') ||
      /^[\d.]+$/.test(host) || host.startsWith('[')) return null;
  return u;
}

async function readLimited(res, max) {
  const reader = res.body && res.body.getReader();
  if (!reader) return '';
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { reader.cancel(); return null; }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let off = 0;
  for (const c of chunks) { all.set(c, off); off += c.byteLength; }
  return new TextDecoder().decode(all);
}

// Reads the text out of syllabus photos with a vision model, in page order.
async function readImages(env, images) {
  if (images.length > MAX_IMAGES) return { error: 'That’s too much to read at once. Try fewer photos.', status: 413 };
  const content = [{
    type: 'text',
    text: (images.length > 1 ? `These ${images.length} images are pages or pieces of one course syllabus, in order from top to bottom (pieces may overlap a little; don't repeat overlapping lines). ` : 'This image is a course syllabus or class schedule. ') +
      'Transcribe all of the text exactly as written, top to bottom, including headings, legends and keys. ' +
      'For tables: first write the header row, then write every row on its own line as "Header: value | Header: value", ' +
      'including only the cells that have text. If a cell such as a week number spans several rows, repeat it on each row. ' +
      'Include every date, time, percentage and number. Do not summarize, explain or add anything. ' +
      'If there is no readable syllabus text, reply with only: NO_TEXT'
  }];
  for (const img of images) {
    const type = (img.type || '').toLowerCase();
    if (!IMAGE_TYPES.includes(type)) {
      return { error: 'That photo format can’t be read. Use a JPG or PNG (on iPhone, a screenshot of the photo works).', status: 415 };
    }
    if (img.size > MAX_IMAGE_BYTES) return { error: 'That photo is too big. The limit is 5 MB per photo.', status: 413 };
    content.push({ type: 'image_url', image_url: { url: `data:${type};base64,${toBase64(await img.arrayBuffer())}` } });
  }

  let text = '';
  for (const model of [VISION_MODEL, VISION_FALLBACK_MODEL]) {
    try {
      const input = { messages: [{ role: 'user', content }], max_tokens: 8192, temperature: 0 };
      if (model === VISION_MODEL) input.chat_template_kwargs = { enable_thinking: false };
      text = modelText(await env.AI.run(model, input));
      console.log('photo read', model, 'chars', text.length);
    } catch (err) {
      console.error('photo read failed', model, err && err.message || err);
      text = '';
    }
    if (/^NO_TEXT\b/.test(text)) text = '';
    if (text.replace(/[\s#*|\-_]/g, '').length >= 40) break;
  }
  return { text };
}

// Pulls the reply text out of the shapes Workers AI models return.
function modelText(result) {
  if (!result) return '';
  if (typeof result === 'string') return result.trim();
  const msg = result.choices && result.choices[0] && result.choices[0].message;
  let out = msg ? (msg.content || msg.reasoning_content || '') : result.response;
  if (Array.isArray(out)) out = out.map(p => (p && (p.text || p.content)) || '').join('\n');
  return typeof out === 'string' ? out.trim() : '';
}

function isFile(v) {
  return v && typeof v === 'object' && 'arrayBuffer' in v;
}

function isImage(f) {
  return /^image\//i.test(f.type || '') || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name || '');
}

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

// Keep only well-formed fields, so the browser never has to trust the model's output.
function clean(d) {
  const out = { className: '', categories: [], absencesAllowed: null, penaltyNote: '', meetings: [], firstDay: null, lastDay: null, items: [] };
  if (!d || typeof d !== 'object') return out;
  out.className = str(d.className, 80);
  const seen = new Set();
  for (const c of Array.isArray(d.categories) ? d.categories : []) {
    const name = str(c && c.name, 40);
    const weight = Number(c && c.weight);
    if (!name || !isFinite(weight) || weight < 0 || weight > 1000 || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.categories.push({ name, weight: Math.round(weight * 100) / 100 });
    if (out.categories.length >= 20) break;
  }
  const abs = Number(d.absencesAllowed);
  if (d.absencesAllowed !== null && d.absencesAllowed !== '' && isFinite(abs) && abs >= 0 && abs < 100) {
    out.absencesAllowed = Math.floor(abs);
  }
  out.penaltyNote = str(d.penaltyNote, 300);
  out.meetings = cleanMeetings(d.meetings);
  out.firstDay = isDate(str(d.firstDay, 10)) ? str(d.firstDay, 10) : null;
  out.lastDay = isDate(str(d.lastDay, 10)) ? str(d.lastDay, 10) : null;
  if (out.firstDay && out.lastDay && out.lastDay < out.firstDay) out.lastDay = null;
  for (const it of Array.isArray(d.items) ? d.items : []) {
    const title = str(it && it.title, 120);
    const date = str(it && it.date, 10);
    if (!title || !isDate(date)) continue;
    const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(str(it.time, 5)) ? str(it.time, 5) : null;
    out.items.push({ title, category: str(it.category, 40), date, time });
    if (out.items.length >= 150) break;
  }
  return out;
}

function str(v, max) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

function isDate(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === v;
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

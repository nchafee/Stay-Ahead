/* Stay Ahead: semester planner and accountability tracker.
   Plain JavaScript. All data lives in this browser's localStorage. */
(function () {
  'use strict';

  var STORAGE_KEY = 'stayAhead.v1';
  var PERSONAL = '__personal__';
  // Which page this is: home, classes, deadlines, grades, absences, calendar or apps.
  var PAGE = document.body.getAttribute('data-page') || 'home';

  // Kinds of calendar link, guessed from the address. Used for labels only.
  var APPS = {
    canvas: { label: 'Canvas' },
    google: { label: 'Google Calendar' },
    band: { label: 'BAND' },
    work: { label: 'Work schedule' },
    other: { label: 'Calendar link' }
  };

  // ---------------------------------------------------------------- helpers

  function $(sel, root) { return (root || document).querySelector(sel); }

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function uid() {
    try {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') {
        return window.crypto.randomUUID();
      }
    } catch (e) { /* fall through */ }
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10) +
      Math.random().toString(36).slice(2, 10);
  }

  function toNum(value) {
    if (value === null || value === undefined || value === '') return null;
    var n = typeof value === 'number' ? value : parseFloat(value);
    return isFinite(n) ? n : null;
  }

  function str(value) { return typeof value === 'string' ? value : ''; }

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function dateKey(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  function todayKey() { return dateKey(new Date()); }

  var DUE_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

  function parseDue(due) {
    var m = DUE_RE.exec(due || '');
    if (!m) return null;
    return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  }

  function parseDateKey(key) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key || '');
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
  }

  function fmtDue(d) {
    return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) +
      ' · ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }

  function fmtDay(d) {
    return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  }

  function fmtPct(n) {
    var r = Math.round(n * 10) / 10;
    return (r % 1 === 0 ? r.toFixed(0) : r.toFixed(1)) + '%';
  }

  // ---- class meeting times: { days: [1, 3] (0 = Sunday), start: 'HH:MM', end: 'HH:MM' or '', location, label }
  var DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var DAY_PICK = [[1, 'M', 'Monday'], [2, 'T', 'Tuesday'], [3, 'W', 'Wednesday'], [4, 'Th', 'Thursday'], [5, 'F', 'Friday'], [6, 'Sa', 'Saturday'], [0, 'Su', 'Sunday']];
  var TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

  function cleanMeeting(m) {
    if (!m || typeof m !== 'object') return null;
    var days = (Array.isArray(m.days) ? m.days : []).map(Number)
      .filter(function (d, i, arr) { return d >= 0 && d <= 6 && d % 1 === 0 && arr.indexOf(d) === i; })
      .sort(function (a, b) { return a - b; });
    var start = TIME_RE.test(m.start) ? m.start : '';
    var end = TIME_RE.test(m.end) && m.end > start ? m.end : '';
    if (!days.length || !start) return null;
    return { days: days, start: start, end: end, location: str(m.location).slice(0, 60), label: str(m.label).slice(0, 30) };
  }

  function minutes(hhmm) { return +hhmm.slice(0, 2) * 60 + +hhmm.slice(3, 5); }

  function fmtTime(hhmm) {
    var d = new Date(2000, 0, 1, +hhmm.slice(0, 2), +hhmm.slice(3, 5));
    return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }

  // "Mon, Wed · 9:30 AM–10:45 AM · Room 204"
  function meetingText(m) {
    var days = DAY_PICK.filter(function (d) { return m.days.indexOf(d[0]) >= 0; }).map(function (d) { return DAY_SHORT[d[0]]; }).join(', ');
    return (m.label ? m.label + ': ' : '') + days + ' · ' + fmtTime(m.start) + (m.end ? '–' + fmtTime(m.end) : '') + (m.location ? ' · ' + m.location : '');
  }

  function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : /(s|sh|ch|x)$/.test(word) ? 'es' : 's'); }

  function relative(due, now) {
    var diff = due - now;
    var mins = Math.round(Math.abs(diff) / 60000);
    var text;
    if (mins < 60) text = plural(mins, 'minute');
    else if (mins < 60 * 24) text = plural(Math.round(mins / 60), 'hour');
    else text = plural(Math.round(mins / (60 * 24)), 'day');
    return diff < 0 ? 'Overdue by ' + text : 'Due in ' + text;
  }

  // ---------------------------------------------------------------- storage

  function blankState() {
    return { version: 1, semester: '', classes: [], items: [], links: [], setupComplete: false, started: false, reminders: { on: false, time: '19:00' } };
  }

  // Cleans up any data (from storage or an imported file) into a safe shape.
  function normalize(raw) {
    if (!raw || typeof raw !== 'object') throw new Error('Not a Stay Ahead backup.');
    var s = blankState();
    s.semester = str(raw.semester);
    s.setupComplete = !!raw.setupComplete;
    s.started = !!raw.started; // set once the student skips the first-visit question
    // Night-before reminders: on/off and the time of day ("HH:MM").
    var rem = raw.reminders && typeof raw.reminders === 'object' ? raw.reminders : {};
    s.reminders = { on: !!rem.on, time: TIME_RE.test(rem.time) ? rem.time : '19:00' };

    var seen = {};
    s.classes = (Array.isArray(raw.classes) ? raw.classes : [])
      .filter(function (c) { return c && typeof c.name === 'string' && c.name.trim(); })
      .map(function (c) {
        var id = str(c.id) || uid();
        if (seen[id]) id = uid();
        seen[id] = true;
        var allowed = toNum(c.absencesAllowed);
        return {
          id: id,
          name: c.name.trim(),
          categories: (Array.isArray(c.categories) ? c.categories : [])
            .filter(function (x) { return x && typeof x.name === 'string' && x.name.trim(); })
            .map(function (x) { return { name: x.name.trim(), weight: Math.max(0, toNum(x.weight) || 0) }; }),
          absencesAllowed: allowed === null ? null : Math.max(0, Math.floor(allowed)),
          penaltyNote: str(c.penaltyNote),
          absences: (Array.isArray(c.absences) ? c.absences : []).filter(function (a) { return !!parseDateKey(a); }),
          goal: toNum(c.goal),
          meetings: (Array.isArray(c.meetings) ? c.meetings : []).map(cleanMeeting).filter(Boolean).slice(0, 8),
          firstDay: parseDateKey(c.firstDay) ? c.firstDay : '',
          lastDay: parseDateKey(c.lastDay) ? c.lastDay : ''
        };
      });

    var classIds = {};
    s.classes.forEach(function (c) { classIds[c.id] = true; });
    var seenItems = {};
    s.items = (Array.isArray(raw.items) ? raw.items : [])
      .filter(function (it) { return it && typeof it.title === 'string' && parseDue(it.due); })
      .map(function (it) {
        var id = str(it.id) || uid();
        if (seenItems[id]) id = uid();
        seenItems[id] = true;
        var classId = classIds[it.classId] ? it.classId : null;
        return {
          id: id,
          title: it.title,
          classId: classId,
          due: it.due,
          category: classId ? str(it.category) : 'Personal',
          score: classId ? toNum(it.score) : null,
          done: !!it.done,
          // Set on deadlines that came from a connected calendar link.
          src: str(it.src) || undefined,
          extId: str(it.extId) || undefined,
          course: str(it.course) || undefined
        };
      });

    s.links = (Array.isArray(raw.links) ? raw.links : [])
      .filter(function (l) { return l && typeof l.url === 'string' && l.url.trim(); })
      .map(function (l) {
        return {
          id: str(l.id) || uid(),
          app: APPS[l.app] ? l.app : 'other',
          name: str(l.name),
          url: l.url.trim(),
          mode: l.mode === 'deadlines' ? 'deadlines' : 'schedule',
          lastSync: str(l.lastSync),
          error: str(l.error),
          courses: l.courses && typeof l.courses === 'object' && !Array.isArray(l.courses) ? l.courses : {},
          dismissed: (Array.isArray(l.dismissed) ? l.dismissed : []).filter(function (x) { return typeof x === 'string'; }),
          events: (Array.isArray(l.events) ? l.events : []).filter(function (e) {
            return e && typeof e.title === 'string' && typeof e.start === 'string' && typeof e.end === 'string';
          }).slice(0, 1500)
        };
      });

    if (!s.setupComplete && s.semester) s.setupComplete = true;
    return s;
  }

  var storageOK = true;

  function load() {
    try {
      var testKey = STORAGE_KEY + '.test';
      localStorage.setItem(testKey, '1');
      localStorage.removeItem(testKey);
    } catch (e) {
      storageOK = false;
      return blankState();
    }
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return blankState(); // first visit
      return normalize(JSON.parse(raw));
    } catch (e) {
      // Damaged data: start fresh rather than crash.
      return blankState();
    }
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      storageOK = true;
    } catch (e) {
      storageOK = false;
    }
    $('#storage-warning').hidden = storageOK;
  }

  var state = load();

  // ---------------------------------------------------------------- lookups

  function findClass(id) {
    for (var i = 0; i < state.classes.length; i++) if (state.classes[i].id === id) return state.classes[i];
    return null;
  }

  function findItem(id) {
    for (var i = 0; i < state.items.length; i++) if (state.items[i].id === id) return state.items[i];
    return null;
  }

  function className(item) {
    var c = item.classId && findClass(item.classId);
    return c ? c.name : 'Personal';
  }

  // ---------------------------------------------------------------- modal & toast

  var modalReturnFocus = null;
  var modalOnOk = null;

  function confirmInPage(opts) {
    $('#modal-title').textContent = opts.title;
    $('#modal-msg').textContent = opts.message;
    $('#modal-ok').textContent = opts.okLabel || 'OK';
    modalOnOk = opts.onOk;
    modalReturnFocus = document.activeElement;
    $('#modal').hidden = false;
    $('#modal-cancel').focus();
  }

  function closeModal() {
    $('#modal').hidden = true;
    modalOnOk = null;
    if (modalReturnFocus && document.body.contains(modalReturnFocus)) modalReturnFocus.focus();
  }

  $('#modal-cancel').addEventListener('click', closeModal);
  $('#modal-ok').addEventListener('click', function () {
    var fn = modalOnOk;
    closeModal();
    if (fn) fn();
  });
  $('#modal').addEventListener('click', function (e) { if (e.target === this) closeModal(); });
  document.addEventListener('keydown', function (e) {
    if ($('#modal').hidden) return;
    if (e.key === 'Escape') { closeModal(); return; }
    if (e.key === 'Tab') { // keep focus inside the dialog
      var a = $('#modal-cancel'), b = $('#modal-ok');
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); b.focus(); }
      else if (!e.shiftKey && document.activeElement === b) { e.preventDefault(); a.focus(); }
    }
  });

  var toastTimer = null;
  var toastUndo = null;

  function toast(message, undoFn) {
    $('#toast-msg').textContent = message;
    toastUndo = undoFn || null;
    $('#toast-action').hidden = !undoFn;
    $('#toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { $('#toast').hidden = true; toastUndo = null; }, undoFn ? 7000 : 3500);
  }

  $('#toast-action').addEventListener('click', function () {
    if (toastUndo) toastUndo();
    toastUndo = null;
    $('#toast').hidden = true;
  });

  // ---------------------------------------------------------------- setup wizard

  var wiz = null; // { step, semester, classes, form, formError, editing }

  function defaultCategories() {
    return [
      { name: 'Homework', weight: 30 },
      { name: 'Exams', weight: 50 },
      { name: 'Participation', weight: 20 }
    ];
  }

  function emptyForm() {
    return {
      id: null, name: '', categories: defaultCategories(), absencesAllowed: '', penaltyNote: '',
      meetings: [], firstDay: '', lastDay: '',
      found: null, importing: false, importError: '', importNote: '', pasteOpen: false, pasteText: ''
    };
  }

  function startWizard(editing) {
    wiz = {
      step: editing ? 2 : 1,
      editing: !!editing,
      semester: state.semester,
      classes: JSON.parse(JSON.stringify(state.classes)),
      form: editing ? null : emptyForm(),
      formError: '',
      stepError: '',
      pending: {}
    };
    if (editing && !wiz.classes.length) wiz.form = emptyForm();
    showView();
  }

  function weightTotal(categories) {
    return categories.reduce(function (sum, c) { return sum + (toNum(c.weight) || 0); }, 0);
  }

  function renderWizard() {
    var root = $('#setup');
    var step = wiz.step;
    var html = '<div class="wizard">';
    html += '<p class="wizard-step">' + (wiz.editing ? 'Edit setup · ' : '') + 'Step ' + step + ' of 3</p>';
    html += '<div class="progress" aria-hidden="true"><span style="width:' + Math.round(step / 3 * 100) + '%"></span></div>';

    if (step === 1) {
      html += '<h3>What semester is this?</h3>' +
        '<div class="field"><label for="wiz-semester">Semester name</label>' +
        '<input type="text" id="wiz-semester" data-wiz="semester" placeholder="e.g. Spring 2027" value="' + esc(wiz.semester) + '" autocomplete="off">' +
        (wiz.stepError ? '<p class="error">' + esc(wiz.stepError) + '</p>' : '') + '</div>' +
        '<div class="row-actions">' +
        (wiz.editing ? '<button type="button" class="btn" data-action="wiz-cancel">Cancel</button>' : '') +
        '<span class="spacer"></span>' +
        '<button type="button" class="btn btn-primary" data-action="wiz-next">Next</button></div>';
    }

    if (step === 2) {
      html += '<h3>Add your classes</h3>' +
        '<p class="muted small">Add each class with how it is graded and its attendance policy. ' +
        'You can skip this and still track personal deadlines.</p>';

      if (wiz.classes.length) {
        html += '<ul class="class-list">';
        wiz.classes.forEach(function (c) {
          html += '<li><div class="grow"><div class="name">' + esc(c.name) + '</div>' +
            '<div class="muted small">' + esc(c.categories.length ? c.categories.map(function (x) { return x.name + ' ' + x.weight + '%'; }).join(', ') : 'No grade weights yet') +
            ' · ' + (c.absencesAllowed === null ? 'no absence limit' : plural(c.absencesAllowed, 'absence') + ' allowed') +
            (wiz.pending[c.id] && wiz.pending[c.id].length ? ' · ' + plural(wiz.pending[c.id].length, 'due date') + ' to add' : '') + '</div></div>' +
            '<button type="button" class="btn btn-small" data-action="wiz-edit-class" data-id="' + esc(c.id) + '">Edit</button>' +
            '<button type="button" class="icon-btn" data-action="wiz-remove-class" data-id="' + esc(c.id) + '" aria-label="Remove ' + esc(c.name) + '">×</button></li>';
        });
        html += '</ul>';
      }

      if (wiz.form) {
        var f = wiz.form;
        var total = weightTotal(f.categories);
        html += '<div class="class-form"><h4>' + (f.id ? 'Edit class' : 'New class') + '</h4>' +
          syllabusBoxHtml(f) +
          '<div class="field"><label for="cf-name">Class name</label>' +
          '<input type="text" id="cf-name" data-form="name" placeholder="e.g. BIO 101" value="' + esc(f.name) + '" autocomplete="off"></div>' +
          '<fieldset class="field" style="border:0;padding:0;margin:0 0 1rem"><legend style="font-weight:600;font-size:.95rem;margin-bottom:.3rem">Grade weights by category</legend>';
        f.categories.forEach(function (c, i) {
          html += '<div class="cat-row">' +
            '<input type="text" data-cat="' + i + '" data-key="name" value="' + esc(c.name) + '" placeholder="Category" aria-label="Category ' + (i + 1) + ' name">' +
            '<div class="weight-wrap"><input type="number" inputmode="decimal" min="0" max="100" step="any" data-cat="' + i + '" data-key="weight" value="' + esc(c.weight) + '" aria-label="Category ' + (i + 1) + ' weight in percent"></div>' +
            '<button type="button" class="icon-btn" data-action="cf-remove-cat" data-index="' + i + '" aria-label="Remove category ' + (i + 1) + '">×</button></div>';
        });
        html += '<button type="button" class="btn btn-small" data-action="cf-add-cat">+ Add category</button>' +
          '<p class="weight-total ' + (Math.abs(total - 100) < 0.01 ? 'ok' : 'off') + '" id="cf-total" aria-live="polite">' + weightTotalText(total) + '</p>' +
          '</fieldset>' +
          '<div class="field"><label for="cf-abs">Absences allowed</label>' +
          '<input type="number" inputmode="numeric" min="0" step="1" id="cf-abs" data-form="absencesAllowed" value="' + esc(f.absencesAllowed) + '" placeholder="e.g. 3">' +
          '<p class="hint">Leave blank if this class has no absence limit.</p></div>' +
          '<div class="field"><label for="cf-penalty">Penalty for going over (note)</label>' +
          '<textarea id="cf-penalty" data-form="penaltyNote" placeholder="e.g. Each extra absence drops the final grade by 5%">' + esc(f.penaltyNote) + '</textarea></div>' +
          meetingsFormHtml(f) +
          foundItemsHtml(f) +
          (wiz.formError ? '<p class="error" role="alert">' + esc(wiz.formError) + '</p>' : '') +
          '<div class="row-actions">' +
          ((wiz.classes.length || f.id) ? '<button type="button" class="btn" data-action="cf-cancel">Cancel</button>' : '') +
          '<span class="spacer"></span>' +
          '<button type="button" class="btn btn-red" data-action="cf-save">' + (f.id ? 'Save class' : 'Add class') + '</button></div></div>';
      } else {
        html += '<button type="button" class="btn" data-action="wiz-new-class">+ Add a class</button>';
      }

      html += '<div class="row-actions">' +
        '<button type="button" class="btn" data-action="wiz-back">Back</button>' +
        (wiz.editing ? '<button type="button" class="btn" data-action="wiz-cancel">Cancel</button>' : '') +
        '<span class="spacer"></span>' +
        '<button type="button" class="btn btn-primary" data-action="wiz-next">Next</button></div>';
    }

    if (step === 3) {
      html += '<h3>Check everything</h3><div class="review">' +
        '<p><strong>Semester:</strong> ' + esc(wiz.semester) + '</p>';
      if (!wiz.classes.length) {
        html += '<p class="muted">No classes yet. You can still add personal deadlines, and add classes later with “Edit classes”.</p>';
      }
      wiz.classes.forEach(function (c) {
        var t = weightTotal(c.categories);
        html += '<div class="review-card"><p><strong>' + esc(c.name) + '</strong></p>' +
          '<p class="small">' + esc(c.categories.map(function (x) { return x.name + ' ' + x.weight + '%'; }).join(' · ')) + '</p>' +
          (Math.abs(t - 100) >= 0.01 ? '<p class="small" style="color:var(--amber-text)">Weights add to ' + fmtPct(t) + ', so they will be scaled to 100%.</p>' : '') +
          '<p class="small">' + (c.absencesAllowed === null ? 'No absence limit' : plural(c.absencesAllowed, 'absence') + ' allowed') +
          (c.penaltyNote ? ' · ' + esc(c.penaltyNote) : '') + '</p>' +
          (wiz.pending[c.id] && wiz.pending[c.id].length ? '<p class="small"><strong>' + plural(wiz.pending[c.id].length, 'due date') + '</strong> from the syllabus will be added to Assignments.</p>' : '') +
          '</div>';
      });
      html += '</div><div class="row-actions">' +
        '<button type="button" class="btn" data-action="wiz-back">Back</button>' +
        (wiz.editing ? '<button type="button" class="btn" data-action="wiz-cancel">Cancel</button>' : '') +
        '<span class="spacer"></span>' +
        '<button type="button" class="btn btn-red" data-action="wiz-finish">' + (wiz.editing ? 'Save changes' : 'Start using Stay Ahead') + '</button></div>';
    }

    html += '</div>';
    root.innerHTML = html;
  }

  // "Class times" part of the class form: which days, from when to when, and where.
  function meetingsFormHtml(f) {
    var html = '<fieldset class="field meet-set"><legend>Class times</legend>' +
      '<p class="hint" style="margin-top:0">These show on your calendar every week.</p>';
    f.meetings.forEach(function (m, i) {
      html += '<div class="meet-row"><div class="day-picks" role="group" aria-label="Days for class time ' + (i + 1) + '">' +
        DAY_PICK.map(function (d) {
          return '<label class="day-pick"><input type="checkbox" data-meet="' + i + '" data-day="' + d[0] + '"' + (m.days.indexOf(d[0]) >= 0 ? ' checked' : '') +
            ' aria-label="' + d[2] + '"><span aria-hidden="true">' + d[1] + '</span></label>';
        }).join('') + '</div>' +
        '<div class="meet-times">' +
        '<label><span>From</span><input type="time" data-meet="' + i + '" data-key="start" value="' + esc(m.start) + '"></label>' +
        '<label><span>To</span><input type="time" data-meet="' + i + '" data-key="end" value="' + esc(m.end) + '"></label>' +
        '<label class="meet-room"><span>Room</span><input type="text" data-meet="' + i + '" data-key="location" value="' + esc(m.location) + '" placeholder="optional" autocomplete="off"></label>' +
        '<button type="button" class="icon-btn" data-action="cf-remove-meet" data-index="' + i + '" aria-label="Remove class time ' + (i + 1) + '">×</button>' +
        '</div></div>';
    });
    html += '<button type="button" class="btn btn-small" data-action="cf-add-meet">+ Add class time</button>';
    if (f.meetings.length) {
      html += '<div class="meet-dates">' +
        '<label><span>First day</span><input type="date" data-form="firstDay" value="' + esc(f.firstDay) + '"></label>' +
        '<label><span>Last day</span><input type="date" data-form="lastDay" value="' + esc(f.lastDay) + '"></label></div>' +
        '<p class="hint">Leave the dates blank to show the class every week.</p>';
    }
    return html + '</fieldset>';
  }

  function weightTotalText(total) {
    return Math.abs(total - 100) < 0.01
      ? 'Total: 100% ✓'
      : 'Total: ' + fmtPct(total) + ' (should add up to 100%)';
  }

  function focusFirst(root) {
    var el = root.querySelector('input, select, textarea');
    if (el) el.focus();
  }

  function saveClassForm() {
    var f = wiz.form;
    var name = f.name.trim();
    var cats = f.categories
      .map(function (c) { return { name: String(c.name).trim(), weight: toNum(c.weight) }; })
      .filter(function (c) { return c.name || c.weight !== null; });

    if (!name) return 'Give the class a name.';
    // No categories is allowed: the grade weights can be added later (the class card asks for them).
    for (var i = 0; i < cats.length; i++) {
      if (!cats[i].name) return 'Every category needs a name.';
      if (cats[i].weight === null || cats[i].weight < 0) return 'Give "' + cats[i].name + '" a weight of 0 or more.';
    }
    var lower = cats.map(function (c) { return c.name.toLowerCase(); });
    if (lower.some(function (n, idx) { return lower.indexOf(n) !== idx; })) return 'Category names must be different.';
    if (cats.length && weightTotal(cats) <= 0) return 'Weights must add up to more than 0%.';
    var meetings = [];
    for (var j = 0; j < f.meetings.length; j++) {
      var fm = f.meetings[j];
      if (!fm.days.length && !fm.start && !fm.end && !String(fm.location).trim()) continue; // empty row
      if (!fm.days.length) return 'Pick the days for each class time.';
      if (!TIME_RE.test(fm.start)) return 'Give each class time a start time.';
      if (fm.end && fm.end <= fm.start) return 'A class time ends before it starts.';
      meetings.push(cleanMeeting({ days: fm.days, start: fm.start, end: fm.end, location: String(fm.location).trim(), label: fm.label }));
    }
    if (f.firstDay && f.lastDay && f.lastDay < f.firstDay) return 'The last day of class is before the first day.';
    var abs = String(f.absencesAllowed).trim();
    var absNum = abs === '' ? null : toNum(abs);
    if (abs !== '' && (absNum === null || absNum < 0)) return 'Absences allowed must be 0 or more (or blank).';

    var data = {
      name: name,
      categories: cats,
      absencesAllowed: absNum === null ? null : Math.floor(absNum),
      penaltyNote: f.penaltyNote.trim(),
      meetings: meetings,
      firstDay: meetings.length && parseDateKey(f.firstDay) ? f.firstDay : '',
      lastDay: meetings.length && parseDateKey(f.lastDay) ? f.lastDay : ''
    };
    var classId = f.id || uid();
    if (f.id) {
      wiz.classes = wiz.classes.map(function (c) {
        return c.id === f.id ? Object.assign({}, c, data) : c;
      });
    } else {
      wiz.classes.push(Object.assign({ id: classId, absences: [], goal: null }, data));
    }
    if (f.found) {
      wiz.pending[classId] = f.found.filter(function (it) {
        return it.keep && String(it.title).trim() && /^\d{4}-\d{2}-\d{2}$/.test(it.date);
      }).map(function (it) {
        return { title: String(it.title).trim(), date: it.date, time: /^\d{2}:\d{2}$/.test(it.time) ? it.time : '23:59', category: it.category };
      });
    }
    return '';
  }

  function finishWizard() {
    state.semester = wiz.semester.trim();
    state.classes = wiz.classes;
    var added = 0;
    Object.keys(wiz.pending || {}).forEach(function (classId) {
      var c = findClass(classId);
      if (!c) return;
      wiz.pending[classId].forEach(function (it) {
        state.items.push({
          id: uid(),
          title: it.title,
          classId: classId,
          due: it.date + 'T' + it.time,
          category: matchCategory(it.category, c.categories.map(function (x) { return x.name; })),
          score: null,
          done: false
        });
        added++;
      });
    });
    // Deadlines from Canvas that were filed before the class had grade weights get a category now.
    state.items.forEach(function (it) {
      var cl = it.src && it.classId && findClass(it.classId);
      if (cl && cl.categories.length && !cl.categories.some(function (x) { return x.name === it.category; })) {
        it.category = guessCategory(it.title, cl);
      }
    });
    // Items whose class was removed become personal items.
    state.items.forEach(function (it) {
      if (it.classId && !findClass(it.classId)) {
        it.classId = null;
        it.category = 'Personal';
        it.score = null;
      }
    });
    state.setupComplete = true;
    var editing = wiz.editing;
    wiz = null;
    save();
    showView();
    toast(added ? 'Saved. ' + plural(added, 'due date') + ' added from your syllabus.' :
      editing ? 'Changes saved.' : 'You’re set up. Add your first deadline!');
    var t = $('#qa-title');
    if (t && !editing) t.focus();
  }

  function onWizardAction(action, el) {
    if (action === 'wiz-next') {
      if (wiz.step === 1) {
        if (!wiz.semester.trim()) { wiz.stepError = 'Enter a semester name, like “Spring 2027”.'; renderWizard(); focusFirst($('#setup')); return; }
        wiz.stepError = '';
        wiz.step = 2;
        if (!wiz.form && !wiz.classes.length) wiz.form = emptyForm();
      } else if (wiz.step === 2) {
        if (wiz.form && (wiz.form.name.trim() || wiz.form.id)) {
          var err = saveClassForm();
          if (err) { wiz.formError = err; renderWizard(); return; }
        }
        wiz.form = null;
        wiz.formError = '';
        wiz.step = 3;
      }
      renderWizard();
      $('#setup').scrollIntoView({ block: 'start' });
      focusFirst($('#setup'));
      return;
    }
    if (action === 'wiz-back') { wiz.step = Math.max(1, wiz.step - 1); wiz.formError = ''; renderWizard(); return; }
    if (action === 'wiz-cancel') { wiz = null; showView(); return; }
    if (action === 'wiz-finish') { finishWizard(); return; }
    if (action === 'wiz-new-class') { wiz.form = emptyForm(); wiz.formError = ''; renderWizard(); $('#cf-name').focus(); return; }
    if (action === 'wiz-edit-class') {
      var c = wiz.classes.filter(function (x) { return x.id === el.dataset.id; })[0];
      if (!c) return;
      wiz.form = {
        id: c.id,
        name: c.name,
        categories: c.categories.map(function (x) { return { name: x.name, weight: x.weight }; }),
        absencesAllowed: c.absencesAllowed === null ? '' : String(c.absencesAllowed),
        penaltyNote: c.penaltyNote,
        meetings: (c.meetings || []).map(function (m) { return { days: m.days.slice(), start: m.start, end: m.end, location: m.location, label: m.label }; }),
        firstDay: c.firstDay || '',
        lastDay: c.lastDay || '',
        found: null, importing: false, importError: '', importNote: '', pasteOpen: false, pasteText: ''
      };
      wiz.formError = '';
      renderWizard();
      $('#cf-name').focus();
      return;
    }
    if (action === 'wiz-remove-class') {
      var target = wiz.classes.filter(function (x) { return x.id === el.dataset.id; })[0];
      if (!target) return;
      var count = state.items.filter(function (it) { return it.classId === target.id; }).length;
      confirmInPage({
        title: 'Remove ' + target.name + '?',
        message: count
          ? 'Its ' + plural(count, 'assignment') + ' will move to Personal and lose their scores when you save.'
          : 'This class will be removed when you save.',
        okLabel: 'Remove',
        onOk: function () {
          wiz.classes = wiz.classes.filter(function (x) { return x.id !== target.id; });
          delete wiz.pending[target.id];
          if (wiz.form && wiz.form.id === target.id) wiz.form = null;
          renderWizard();
        }
      });
      return;
    }
    if (action === 'cf-add-cat') {
      wiz.form.categories.push({ name: '', weight: '' });
      renderWizard();
      var inputs = document.querySelectorAll('[data-cat][data-key="name"]');
      inputs[inputs.length - 1].focus();
      return;
    }
    if (action === 'cf-add-meet') {
      var prev = wiz.form.meetings[wiz.form.meetings.length - 1];
      wiz.form.meetings.push({ days: [], start: prev ? prev.start : '', end: prev ? prev.end : '', location: prev ? prev.location : '', label: '' });
      renderWizard();
      var picks = document.querySelectorAll('.meet-row');
      var first = picks[picks.length - 1].querySelector('input');
      if (first) first.focus();
      return;
    }
    if (action === 'cf-remove-meet') {
      wiz.form.meetings.splice(+el.dataset.index, 1);
      renderWizard();
      return;
    }
    if (action === 'cf-remove-cat') {
      wiz.form.categories.splice(+el.dataset.index, 1);
      renderWizard();
      return;
    }
    if (action === 'sy-paste-toggle') { wiz.form.pasteOpen = !wiz.form.pasteOpen; renderWizard(); if (wiz.form.pasteOpen) $('#sy-text').focus(); return; }
    if (action === 'sy-read-text') {
      if (wiz.form.pasteText.trim().length < 40) { wiz.form.importError = 'Paste more of the syllabus first.'; renderWizard(); return; }
      readSyllabus(null, wiz.form.pasteText);
      return;
    }
    if (action === 'sy-clear-found') { wiz.form.found = null; wiz.form.importNote = ''; renderWizard(); return; }
    if (action === 'cf-cancel') { wiz.form = null; wiz.formError = ''; renderWizard(); return; }
    if (action === 'cf-save') {
      var e = saveClassForm();
      if (e) { wiz.formError = e; renderWizard(); return; }
      wiz.form = null;
      wiz.formError = '';
      renderWizard();
      toast('Class saved.');
      return;
    }
  }

  // Live-update the wizard's draft as the user types (no re-render, so focus stays put).
  $('#setup').addEventListener('input', function (e) {
    var t = e.target;
    if (!wiz) return;
    if (t.dataset.wiz === 'semester') wiz.semester = t.value;
    if (t.dataset.form && wiz.form) wiz.form[t.dataset.form] = t.value;
    if (t.id === 'sy-text' && wiz.form) wiz.form.pasteText = t.value;
    if (t.dataset.meet !== undefined && wiz.form) {
      var meet = wiz.form.meetings[+t.dataset.meet];
      if (meet && t.dataset.day !== undefined) {
        var dnum = +t.dataset.day;
        meet.days = meet.days.filter(function (x) { return x !== dnum; });
        if (t.checked) meet.days.push(dnum);
      } else if (meet) meet[t.dataset.key] = t.value;
    }
    if (t.dataset.found !== undefined && wiz.form && wiz.form.found) {
      var row = wiz.form.found[+t.dataset.found];
      if (row) row[t.dataset.key] = t.type === 'checkbox' ? t.checked : t.value;
    }
    if (t.dataset.cat !== undefined && wiz.form) {
      wiz.form.categories[+t.dataset.cat][t.dataset.key] = t.value;
      var total = weightTotal(wiz.form.categories);
      var out = $('#cf-total');
      out.textContent = weightTotalText(total);
      out.className = 'weight-total ' + (Math.abs(total - 100) < 0.01 ? 'ok' : 'off');
    }
  });

  $('#setup').addEventListener('change', function (e) {
    var t = e.target;
    if (t.id === 'sy-file' && t.files && t.files[0]) {
      if (isImageFile(t.files[0])) readSyllabusPhotos([t.files[0]]);
      else readSyllabus(t.files[0], null);
    }
    if (t.id === 'sy-photo' && t.files && t.files.length) readSyllabusPhotos(Array.prototype.slice.call(t.files));
    if (t.dataset.meet !== undefined && t.dataset.day !== undefined && wiz && wiz.form) { // same as on input, for older browsers
      var meet = wiz.form.meetings[+t.dataset.meet];
      var dnum = +t.dataset.day;
      if (meet) {
        meet.days = meet.days.filter(function (x) { return x !== dnum; });
        if (t.checked) meet.days.push(dnum);
      }
    }
    if (t.dataset.found !== undefined && t.type === 'checkbox' && wiz && wiz.form && wiz.form.found) {
      wiz.form.found[+t.dataset.found].keep = t.checked;
      var count = wiz.form.found.filter(function (x) { return x.keep; }).length;
      var out = $('#found-count');
      if (out) out.textContent = plural(count, 'due date') + ' selected';
    }
  });

  // ---------------------------------------------------------------- syllabus import (AI, via /api/syllabus)

  var MAX_SYLLABUS_BYTES = 10 * 1024 * 1024;
  var MAX_PHOTOS = 6;
  var PHOTO_MAX_WIDTH = 1600;  // pixels; plenty for reading text, and keeps uploads small
  var PHOTO_PIECE_HEIGHT = 2000; // long screenshots are cut into pieces this tall, so text stays big enough to read
  var MAX_PHOTO_PIECES = 12;    // must match MAX_IMAGES in src/worker.js

  function syllabusBoxHtml(f) {
    if (f.importing) {
      return '<div class="syllabus-box" aria-live="polite"><p class="sy-status"><span class="spinner" aria-hidden="true"></span>' +
        'Reading your syllabus… this can take up to a minute.</p></div>';
    }
    return '<div class="syllabus-box">' +
      '<h5>Fill this in from your syllabus</h5>' +
      '<p class="small">Upload your syllabus and AI fills in the class name, grade weights, absence policy and due dates. You check everything before it’s saved.</p>' +
      '<div class="sy-actions">' +
      '<input type="file" id="sy-file" class="visually-hidden" accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain">' +
      '<label class="btn btn-primary" for="sy-file">Upload syllabus</label>' +
      '<input type="file" id="sy-photo" class="visually-hidden" accept="image/*" multiple>' +
      '<label class="btn" for="sy-photo">Upload photo</label>' +
      '<button type="button" class="btn-link" data-action="sy-paste-toggle" aria-expanded="' + (f.pasteOpen ? 'true' : 'false') + '">' +
      (f.pasteOpen ? 'Hide paste box' : 'Paste text instead') + '</button></div>' +
      (f.pasteOpen ? '<div class="field" style="margin-top:.75rem"><label for="sy-text">Syllabus text</label>' +
        '<textarea id="sy-text" rows="6" placeholder="Paste the whole syllabus here">' + esc(f.pasteText) + '</textarea>' +
        '<div class="row-actions" style="margin-top:.5rem"><button type="button" class="btn btn-primary" data-action="sy-read-text">Read pasted text</button></div></div>' : '') +
      (f.importError ? '<p class="error" role="alert">' + esc(f.importError) + '</p>' : '') +
      (f.importNote ? '<p class="sy-note" role="status">' + esc(f.importNote) + '</p>' : '') +
      '<p class="hint">PDF, Word (.docx), text, or photos and screenshots (up to ' + MAX_PHOTOS + ' pages at once). Your syllabus is sent to Cloudflare’s AI to be read and is not stored.</p>' +
      '</div>';
  }

  function foundItemsHtml(f) {
    if (!f.found) return '';
    var cats = f.categories.map(function (c) { return String(c.name).trim(); }).filter(Boolean);
    if (!f.found.length) {
      return '<div class="found"><h5>Due dates from the syllabus</h5><p class="muted small">No dated assignments were found. You can add them later with + Add on Today.</p></div>';
    }
    var kept = f.found.filter(function (x) { return x.keep; }).length;
    var html = '<div class="found"><div class="found-head"><h5>Due dates from the syllabus</h5>' +
      '<span class="muted small" id="found-count" aria-live="polite">' + plural(kept, 'due date') + ' selected</span></div>' +
      '<p class="muted small">Check the dates. Untick anything you don’t want. They’re added to Assignments when you save.</p><ul class="found-list">';
    f.found.forEach(function (it, i) {
      var opts = cats.map(function (n) { return '<option' + (n === it.category ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('');
      html += '<li class="found-row">' +
        '<label class="check"><input type="checkbox" data-found="' + i + '" data-key="keep"' + (it.keep ? ' checked' : '') + ' aria-label="Keep ' + esc(it.title) + '"></label>' +
        '<div class="found-fields">' +
        '<input type="text" data-found="' + i + '" data-key="title" value="' + esc(it.title) + '" aria-label="Title">' +
        '<div class="found-sub">' +
        '<input type="date" data-found="' + i + '" data-key="date" value="' + esc(it.date) + '" aria-label="Due date for ' + esc(it.title) + '">' +
        '<input type="time" data-found="' + i + '" data-key="time" value="' + esc(it.time) + '" aria-label="Due time for ' + esc(it.title) + '">' +
        (opts ? '<select data-found="' + i + '" data-key="category" aria-label="Category for ' + esc(it.title) + '">' + opts + '</select>' : '') +
        '</div></div></li>';
    });
    return html + '</ul><button type="button" class="btn-link" data-action="sy-clear-found">Discard these due dates</button></div>';
  }

  // Picks the class category that best matches the name the AI gave.
  function matchCategory(name, names) {
    if (!names.length) return name || 'Other';
    var n = String(name || '').trim().toLowerCase();
    var exact = names.filter(function (x) { return x.toLowerCase() === n; })[0];
    if (exact) return exact;
    var stem = function (s) { return s.toLowerCase().replace(/e?s$/, ''); };
    var partial = names.filter(function (x) {
      return n && (stem(x).indexOf(stem(n)) >= 0 || stem(n).indexOf(stem(x)) >= 0);
    })[0];
    return partial || names[0];
  }

  function applyImport(f, c) {
    var isNew = !f.id;
    if (c.className && !f.name.trim()) f.name = c.className;
    var hasCats = f.categories.some(function (x) { return String(x.name).trim(); });
    if (c.categories && c.categories.length && (isNew || !hasCats)) {
      f.categories = c.categories.map(function (x) { return { name: x.name, weight: x.weight }; });
    }
    if (c.absencesAllowed !== null && c.absencesAllowed !== undefined && (isNew || String(f.absencesAllowed).trim() === '')) {
      f.absencesAllowed = String(c.absencesAllowed);
    }
    if (c.penaltyNote && (isNew || !f.penaltyNote.trim())) f.penaltyNote = c.penaltyNote;
    var meets = (c.meetings || []).map(cleanMeeting).filter(Boolean);
    if (meets.length && (isNew || !f.meetings.length)) f.meetings = meets;
    if (c.firstDay && (isNew || !f.firstDay)) f.firstDay = c.firstDay;
    if (c.lastDay && (isNew || !f.lastDay)) f.lastDay = c.lastDay;

    var names = f.categories.map(function (x) { return String(x.name).trim(); }).filter(Boolean);
    var existing = {};
    if (f.id) {
      state.items.forEach(function (it) {
        if (it.classId === f.id) existing[it.title.toLowerCase() + '|' + it.due.slice(0, 10)] = true;
      });
    }
    f.found = (c.items || []).filter(function (it) {
      return !existing[String(it.title).toLowerCase() + '|' + it.date];
    }).map(function (it) {
      return { keep: true, title: it.title, date: it.date, time: it.time || '23:59', category: matchCategory(it.category, names) };
    }).sort(function (a, b) { return (a.date + a.time).localeCompare(b.date + b.time); });

    var parts = [];
    if (c.categories && c.categories.length) parts.push(c.categories.length + (c.categories.length === 1 ? ' grade category' : ' grade categories'));
    if (c.absencesAllowed !== null && c.absencesAllowed !== undefined) parts.push('an absence limit');
    if (meets.length) parts.push('class times');
    parts.push(plural(f.found.length, 'due date'));
    f.importNote = 'Found ' + parts.join(', ') + '. Check everything below, then save.';
    f.importError = '';
  }

  function isImageFile(file) {
    return /^image\//i.test(file.type || '') || /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(file.name || '');
  }

  // Photos: shrink each one in the browser (phone photos are often 5+ MB) and turn it into a JPG,
  // which also converts iPhone HEIC photos where the browser can open them.
  function readSyllabusPhotos(files) {
    var f = wiz && wiz.form;
    if (!f) return;
    if (files.length > MAX_PHOTOS) {
      f.importError = 'Choose up to ' + MAX_PHOTOS + ' photos at a time.';
      renderWizard();
      return;
    }
    if (files.some(function (x) { return !isImageFile(x); })) {
      f.importError = 'Upload photo only takes pictures. Use Upload syllabus for PDF or Word files.';
      renderWizard();
      return;
    }
    f.importing = true;
    f.importError = '';
    f.importNote = '';
    renderWizard();
    Promise.all(files.map(photoToJpegs)).then(function (lists) {
      var blobs = [].concat.apply([], lists);
      f.importing = false;
      if (blobs.length > MAX_PHOTO_PIECES) {
        f.importError = 'That’s too much to read at once. Try fewer photos, or split a very long screenshot into a few shorter ones.';
        if (wiz && wiz.form === f) renderWizard();
        return;
      }
      readSyllabus(null, null, blobs);
    }, function () {
      f.importing = false;
      f.importError = 'Couldn’t open that photo. If it’s an iPhone HEIC photo, take a screenshot of it and upload the screenshot, or use a JPG or PNG.';
      if (wiz && wiz.form === f) renderWizard();
    });
  }

  // Returns one or more JPGs: a normal photo stays one picture; a long screenshot is cut
  // into overlapping pieces from top to bottom, so shrinking it doesn't make the text too small.
  function photoToJpegs(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        try {
          var w = img.naturalWidth, h = img.naturalHeight;
          var scale = Math.min(1, PHOTO_MAX_WIDTH / w);
          var outW = Math.max(1, Math.round(w * scale));
          var outH = Math.max(1, Math.round(h * scale));
          var overlap = 120;
          var tops = [0];
          while (tops[tops.length - 1] + PHOTO_PIECE_HEIGHT < outH) tops.push(tops[tops.length - 1] + PHOTO_PIECE_HEIGHT - overlap);
          URL.revokeObjectURL(url);
          Promise.all(tops.map(function (top) {
            var pieceH = Math.min(PHOTO_PIECE_HEIGHT, outH - top);
            var canvas = document.createElement('canvas');
            canvas.width = outW;
            canvas.height = pieceH;
            var ctx = canvas.getContext('2d');
            ctx.fillStyle = '#fff';   // transparent screenshots become white, not black
            ctx.fillRect(0, 0, outW, pieceH);
            ctx.drawImage(img, 0, top / scale, w, pieceH / scale, 0, 0, outW, pieceH);
            return new Promise(function (res, rej) {
              canvas.toBlob(function (blob) { blob ? res(blob) : rej(new Error('encode')); }, 'image/jpeg', 0.88);
            });
          })).then(resolve, reject);
        } catch (e) { URL.revokeObjectURL(url); reject(e); }
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('decode')); };
      img.src = url;
    });
  }

  function readSyllabus(file, text, photos) {
    var f = wiz && wiz.form;
    if (!f) return;
    if (file && file.size > MAX_SYLLABUS_BYTES) {
      f.importError = 'That file is too big. The limit is 10 MB.';
      renderWizard();
      return;
    }
    var body = new FormData();
    if (photos) photos.forEach(function (p, i) { body.append('image', p, 'page-' + (i + 1) + '.jpg'); });
    else if (file) body.append('file', file, file.name);
    else body.append('text', text);
    body.append('today', todayKey());
    body.append('semester', wiz.semester || '');

    f.importing = true;
    f.importError = '';
    f.importNote = '';
    renderWizard();

    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { if (controller) controller.abort(); }, 120000);

    var finish = function (error, data, photoText) {
      clearTimeout(timer);
      f.importing = false;
      if (error) f.importError = error;
      else applyImport(f, data);
      if (photos && photoText) {
        // Show what was read from the photo, so it can be checked, fixed and read again.
        f.pasteText = photoText;
        f.pasteOpen = true;
        f.importNote = (f.importNote ? f.importNote + ' ' : '') +
          'The text read from your photo is in the box below. If something is missing or wrong, fix it there and tap Read pasted text.';
      }
      if (wiz && wiz.form === f) {
        renderWizard();
        var target = error ? $(photos ? '#sy-photo' : '#sy-file') : $('#cf-name');
        if (target) target.focus();
      }
    };

    fetch('api/syllabus', { method: 'POST', body: body, signal: controller ? controller.signal : undefined })
      .then(function (res) {
        return res.json().catch(function () { return null; }).then(function (json) {
          if (res.ok && json && json.class) return finish(null, json.class, json.photoText);
          if (!json && (res.status === 404 || res.status === 405 || res.status === 501)) {
            return finish('Syllabus reading isn’t available on this copy of the site. You can still fill in the class by hand.');
          }
          finish((json && json.error) || 'Couldn’t read the syllabus. Please try again, or paste the text instead.', null, json && json.photoText);
        });
      })
      .catch(function (err) {
        finish(err && err.name === 'AbortError'
          ? 'That took too long. Try again, or paste just the schedule and grading sections.'
          : 'Couldn’t reach the syllabus reader. Check your connection and try again.');
      });
  }

  $('#setup').addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' || e.target.tagName === 'TEXTAREA') return;
    if (e.target.dataset.wiz === 'semester') { e.preventDefault(); onWizardAction('wiz-next'); }
  });

  // ---------------------------------------------------------------- pages

  var currentTab = PAGE;

  // Three pages: Today (index.html), Calendar and Classes.
  function renderPanel(name) {
    if (name === 'home') renderHome();
    if (name === 'classes') renderClasses();
    if (name === 'calendar') renderCalendar();
  }


  // ---------------------------------------------------------------- today (home page)

  var adding = false;        // the "+ Add" form is open
  var showLater = false;     // show deadlines more than two weeks away
  var showCompleted = false;
  var lastQuickClass = null;
  var SOON_DAYS = 14;

  function isBrandNew() {
    return !state.started && !state.classes.length && !state.items.length && !state.links.length;
  }

  // First visit: one question. Paste a Canvas link, upload a syllabus, or skip.
  function startHtml() {
    return '<div class="start"><h3>Let’s get your semester in.</h3>' +
      '<p>Paste your Canvas calendar link. Your classes and assignments come in by themselves.</p>' +
      '<form id="start-form" class="link-row" novalidate>' +
      '<label for="start-link">Canvas link</label>' +
      '<input type="url" id="start-link" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://yourschool.instructure.com/feeds/…">' +
      '<button type="submit" class="btn btn-red" id="start-submit">Connect Canvas</button>' +
      '<p class="error" id="start-error" role="alert" hidden></p></form>' +
      '<details class="help"><summary>Where do I find this link?</summary>' +
      '<p class="small">On a computer, open Canvas, then <strong>Calendar</strong>, then <strong>Calendar Feed</strong> at the bottom right. Copy the link it shows.</p></details>' +
      '<p class="or"><span>or</span></p>' +
      '<a class="btn btn-outline" href="classes.html#add">Upload a syllabus instead</a>' +
      '<button type="button" class="btn-link skip" data-action="skip-start">Skip for now</button></div>';
  }

  function renderHome() {
    var panel = $('#panel-home');
    if (isBrandNew()) { panel.innerHTML = startHtml(); return; }
    var now = new Date();
    var html = '<div class="today-head"><h3>Today</h3>' +
      '<button type="button" class="btn btn-red" data-action="toggle-add" aria-expanded="' + adding + '">' + (adding ? 'Close' : '+ Add') + '</button></div>';
    if (adding) html += quickAddHtml();

    // Heads-up messages: overdue work and absence limits.
    var open = state.items.filter(function (it) { return !it.done; });
    var overdue = open.filter(function (it) { return parseDue(it.due) < now; }).length;
    var notes = [];
    if (overdue) notes.push('<div class="callout callout-bad"><p>' + plural(overdue, 'thing') + ' overdue.</p></div>');
    var tomorrow = dueTomorrow();
    if (tomorrow.length) {
      notes.push('<div class="callout callout-warn"><p>Due tomorrow: ' + tomorrow.slice(0, 3).map(function (it) { return esc(it.title); }).join(', ') +
        (tomorrow.length > 3 ? ' and ' + (tomorrow.length - 3) + ' more' : '') + '.</p></div>');
    }
    state.classes.forEach(function (c) {
      var st = absenceStatus(c);
      if (st.level === 'one') notes.push('<div class="callout callout-warn"><p>Heads up: 1 absence left in ' + esc(c.name) + '.</p></div>');
      if (st.level === 'zero') notes.push('<div class="callout callout-bad"><p>No absences left in ' + esc(c.name) + '.</p></div>');
      if (st.level === 'over') notes.push('<div class="callout callout-bad"><p>Past the absence limit in ' + esc(c.name) + '.</p></div>');
    });
    html += notes.join('');

    var cutoff = new Date(now.getTime() + SOON_DAYS * 86400000);
    var soon = sortedItems(open.filter(function (it) { return parseDue(it.due) <= cutoff; }));
    var later = sortedItems(open.filter(function (it) { return parseDue(it.due) > cutoff; }));
    var done = sortedItems(state.items.filter(function (it) { return it.done; }));

    html += '<h4 class="section-label">Due soon</h4>';
    html += soon.length ? '<ul class="items">' + soon.map(function (it) { return itemHtml(it, now); }).join('') + '</ul>'
      : '<div class="empty">Nothing due in the next two weeks.' + (state.items.length ? '' : ' Tap <strong>+ Add</strong> to add something.') + '</div>';
    if (later.length) {
      html += showLater
        ? '<h4 class="section-label">Later</h4><ul class="items">' + later.map(function (it) { return itemHtml(it, now); }).join('') + '</ul>'
        : '<button type="button" class="btn-link" data-action="show-later">Show later (' + later.length + ')</button>';
    }
    if (done.length) {
      html += showCompleted
        ? '<h4 class="section-label">Done</h4><ul class="items">' + done.map(function (it) { return itemHtml(it, now); }).join('') + '</ul>'
        : ' <button type="button" class="btn-link" data-action="show-done">Show done (' + done.length + ')</button>';
    }

    if (hasSchedule()) {
      var todaySched = scheduleOn(eventsByDay(), todayKey());
      html += '<h4 class="section-label">Schedule</h4>' +
        (todaySched.length ? scheduleListHtml(todaySched) : '<div class="empty">No classes or events today.</div>');
    }
    html += remindBoxHtml(!!panel.querySelector('.remind-box[open]'));
    panel.innerHTML = html;
  }

  function quickAddHtml() {
    var cls = lastQuickClass && (lastQuickClass === PERSONAL || findClass(lastQuickClass))
      ? lastQuickClass
      : (state.classes[0] ? state.classes[0].id : PERSONAL);
    return '<form class="quick-add" id="quick-add" novalidate><div class="qa-grid">' +
      '<div class="title-field full"><label for="qa-title">What’s due?</label>' +
      '<input type="text" id="qa-title" placeholder="e.g. Lab report 3, Return library book" autocomplete="off" required></div>' +
      '<div class="full"><label for="qa-class">Class</label><select id="qa-class">' + classOptions(cls) + '</select></div>' +
      '<div><label for="qa-date">Date</label><input type="date" id="qa-date" value="' + todayKey() + '" required></div>' +
      '<div><label for="qa-time">Time</label><input type="time" id="qa-time" value="23:59" required></div>' +
      '<div class="add-field full"><button type="submit" class="btn btn-primary">Add</button></div>' +
      '</div><p class="error" id="qa-error" role="alert" hidden></p></form>';
  }

  function addFromQuickForm() {
    var title = $('#qa-title').value.trim();
    var classVal = $('#qa-class').value;
    var date = $('#qa-date').value;
    var time = $('#qa-time').value || '23:59';
    var err = $('#qa-error');
    var problem = !title ? 'Type what’s due.' : !/^\d{4}-\d{2}-\d{2}$/.test(date) ? 'Pick a date.' :
      !/^\d{2}:\d{2}$/.test(time) ? 'Pick a time.' : '';
    if (problem) {
      err.textContent = problem;
      err.hidden = false;
      (!title ? $('#qa-title') : $('#qa-date')).focus();
      return;
    }
    var cls = classVal === PERSONAL ? null : findClass(classVal);
    state.items.push({
      id: uid(),
      title: title,
      classId: cls ? cls.id : null,
      due: date + 'T' + time,
      category: cls ? guessCategory(title, cls) : 'Personal',
      score: null,
      done: false
    });
    state.started = true;
    lastQuickClass = classVal;
    save();
    renderHome();
    toast('Added “' + title + '”.');
    var t = $('#qa-title');
    if (t) t.focus();
  }

  // ---------------------------------------------------------------- reminders
  // The night before something is due, at the time the student picks, a notification
  // lists what's due tomorrow. Browsers only allow this while Stay Ahead is open in a tab
  // (or installed as an app), so the calendar file also gets a night-before alarm for
  // reminders that work with the site closed.

  var REMINDED_KEY = 'stayAhead.remindedFor'; // the date the last reminder went out
  var REMIND_TIMES = ['17:00', '18:00', '19:00', '20:00', '21:00', '22:00'];

  function canNotify() { return 'Notification' in window; }

  function remindersOn() {
    return state.reminders.on && canNotify() && Notification.permission === 'granted';
  }

  function dueTomorrow() {
    var t = new Date();
    var key = dateKey(new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1));
    return sortedItems(state.items.filter(function (it) { return !it.done && it.due.slice(0, 10) === key; }));
  }

  function remindBoxHtml(open) {
    var r = state.reminders;
    var on = remindersOn();
    var times = REMIND_TIMES.indexOf(r.time) >= 0 ? REMIND_TIMES : REMIND_TIMES.concat(r.time).sort();
    var html = '<details class="export-box remind-box"' + (open ? ' open' : '') + '><summary>Reminders: ' +
      (on ? 'on, ' + esc(fmtTime(r.time)) + ' the night before' : 'off') + '</summary>' +
      '<p class="small">Get a heads-up the night before something is due.</p>';
    if (!canNotify()) {
      return html + '<p class="small">This browser can’t show reminders from a website. Put your deadlines on your phone’s calendar instead, and it will remind you the night before.</p>' +
        '<a class="btn btn-primary" href="calendar.html#export">Get the calendar file</a></details>';
    }
    html += '<div class="remind-row"><label for="remind-time">Remind me at</label><select id="remind-time">' +
      times.map(function (t) { return '<option value="' + t + '"' + (t === r.time ? ' selected' : '') + '>' + esc(fmtTime(t)) + '</option>'; }).join('') +
      '</select>';
    if (Notification.permission === 'denied') {
      html += '</div><p class="small">Notifications are blocked for this site. Allow them in your browser’s site settings, then come back.</p>';
    } else {
      html += on
        ? '<button type="button" class="btn" data-action="remind-off">Turn off</button></div>'
        : '<button type="button" class="btn btn-red" data-action="remind-on">Turn on</button></div>';
    }
    return html + '<p class="small muted">These pop up when Stay Ahead is open in a tab. For reminders with the site closed, ' +
      '<a href="calendar.html#export">put your deadlines on your phone’s calendar</a>.</p></details>';
  }

  function turnOnReminders() {
    var done = false;
    var after = function (perm) {
      if (done) return;
      done = true;
      if (perm === 'granted') {
        state.reminders.on = true;
        save();
        registerWorker();
        toast('Reminders on. You’ll hear from Stay Ahead at ' + fmtTime(state.reminders.time) + ' the night before.');
        checkReminders();
      } else {
        toast('Reminders need notifications. Allow them for this site to turn reminders on.');
      }
      renderHome();
    };
    try {
      var p = Notification.requestPermission(after); // older Safari uses the callback
      if (p && p.then) p.then(after);
    } catch (e) { after('default'); }
  }

  function registerWorker() {
    if (!('serviceWorker' in navigator) || location.protocol === 'file:') return null;
    return navigator.serviceWorker.register('sw.js').catch(function () { return null; });
  }

  function showNotice(title, body, tag) {
    var opts = { body: body, tag: tag };
    var plain = function () { try { new Notification(title, opts); } catch (e) { /* not allowed here */ } };
    // Android needs the service worker to show a notification; desktop works either way.
    if (!('serviceWorker' in navigator)) { plain(); return; }
    navigator.serviceWorker.getRegistration().then(function (reg) {
      if (reg && reg.showNotification) reg.showNotification(title, opts).catch(plain);
      else plain();
    }, plain);
  }

  // Runs on load and every minute. Sends at most one reminder per evening, across tabs.
  function checkReminders() {
    if (!remindersOn()) return;
    var now = new Date();
    if (now.getHours() * 60 + now.getMinutes() < minutes(state.reminders.time)) return;
    var today = todayKey();
    var last = null;
    try { last = localStorage.getItem(REMINDED_KEY); } catch (e) { /* ignore */ }
    if (last === today) return;
    var list = dueTomorrow();
    if (!list.length) return;
    try { localStorage.setItem(REMINDED_KEY, today); } catch (e) { /* ignore */ }
    var line = function (it) {
      return it.title + ' · ' + (it.classId ? className(it) + ' · ' : '') + parseDue(it.due).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    };
    var title = list.length === 1 ? 'Due tomorrow: ' + list[0].title : plural(list.length, 'thing') + ' due tomorrow';
    var body = list.length === 1 ? line(list[0]).slice(list[0].title.length + 3)
      : list.slice(0, 4).map(line).join('\n') + (list.length > 4 ? '\n+ ' + (list.length - 4) + ' more' : '');
    showNotice(title, body, 'stay-ahead-' + today);
  }

  // ---------------------------------------------------------------- shared lists

  function classOptions(selected) {
    var html = state.classes.map(function (c) {
      return '<option value="' + esc(c.id) + '"' + (c.id === selected ? ' selected' : '') + '>' + esc(c.name) + '</option>';
    }).join('');
    return html + '<option value="' + PERSONAL + '"' + (selected === PERSONAL ? ' selected' : '') + '>Not for a class (work, personal…)</option>';
  }

  function sortedItems(list) {
    return list.slice().sort(function (a, b) {
      if (a.done !== b.done) return a.done ? 1 : -1;
      var d = parseDue(a.due) - parseDue(b.due);
      return d !== 0 ? d : a.title.localeCompare(b.title);
    });
  }

  function itemHtml(it, now) {
    var due = parseDue(it.due);
    var overdue = !it.done && due < now;
    var soon = !it.done && !overdue && due - now < 48 * 3600 * 1000;
    var cls = 'item' + (it.classId ? '' : ' personal') + (overdue ? ' overdue' : '') + (it.done ? ' done' : '');
    var badge = it.done
      ? '<span class="badge badge-green">Done</span>'
      : '<span class="badge ' + (overdue ? 'badge-red' : soon ? 'badge-amber' : '') + '">' + esc(relative(due, now)) + '</span>';
    var c = it.classId ? findClass(it.classId) : null;
    var html = '<li class="' + cls + '" data-id="' + esc(it.id) + '">' +
      '<label class="check"><input type="checkbox" data-action="toggle-done" data-id="' + esc(it.id) + '"' + (it.done ? ' checked' : '') +
      ' aria-label="Mark ' + esc(it.title) + ' complete"></label>' +
      '<div class="item-body"><div class="item-title">' + esc(it.title) + '</div>' +
      '<div class="item-meta">' + esc(className(it)) + ' · ' + esc(fmtDue(due)) + (it.src ? ' · from ' + esc(sourceLabel(findLink(it.src))) : '') + '</div>' + badge;
    // A score box once it's done or past due, for classes that track grades.
    if (c && c.categories.length && (it.done || overdue || it.score !== null)) {
      html += '<div class="score-edit"><label for="score-' + esc(it.id) + '">Score</label>' +
        '<input type="number" inputmode="decimal" min="0" step="any" id="score-' + esc(it.id) + '" data-score="' + esc(it.id) + '" value="' +
        (it.score === null ? '' : esc(it.score)) + '" placeholder="—"><span>%</span></div>';
    }
    html += '</div><button type="button" class="icon-btn" data-action="delete-item" data-id="' + esc(it.id) + '" aria-label="Delete ' + esc(it.title) + '">×</button></li>';
    return html;
  }

  // ---------------------------------------------------------------- classes page

  var linkFormOpen = false;

  function renderClasses() {
    var panel = $('#panel-classes');
    var html = '';
    if (!state.classes.length) {
      html += '<div class="empty">No classes yet.</div>';
    }
    state.classes.forEach(function (c) {
      var g = gradeStats(c);
      var a = absenceStatus(c);
      var absAlert = a.level === 'one' || a.level === 'zero' || a.level === 'over';
      var dates = c.absences.slice().sort();
      html += '<div class="card class-card"><h4>' + esc(c.name) + '</h4>' +
        (c.meetings.length ? '<ul class="meet-list">' + c.meetings.map(function (m) { return '<li>' + esc(meetingText(m)) + '</li>'; }).join('') + '</ul>' : '') +
        '<div class="class-stats">' +
        '<div class="stat"><span class="num">' + (c.categories.length && g.current !== null ? fmtPct(g.current) : '—') + '</span>' +
        '<span class="lbl">' + (!c.categories.length ? 'Grade: add weights' : c.goal === null ? 'Grade now' : 'Grade now · goal ' + esc(fmtPct(c.goal))) + '</span></div>' +
        '<div class="stat' + (absAlert ? ' alert' : '') + '"><span class="num">' + (a.remaining === null ? '—' : Math.max(0, a.remaining)) + '</span>' +
        '<span class="lbl">' + (a.remaining === null ? 'No absence limit' : 'Absences left') + '</span></div></div>' +
        '<button type="button" class="btn btn-outline wide" data-action="miss-today" data-id="' + esc(c.id) + '">I missed class today</button>';

      // Details stay folded away until needed.
      html += '<details class="more"><summary>Grade goal</summary>';
      if (!c.categories.length) {
        html += '<p class="small">Stay Ahead doesn’t know how this class is graded yet. Choose <strong>Add or edit classes</strong> below, then <strong>Edit</strong> next to ' +
          esc(c.name) + ' and upload the syllabus.</p>';
      } else {
        html += '<div class="goal-row"><div class="field"><label for="goal-' + esc(c.id) + '">Goal grade (%)</label>' +
          '<input type="number" inputmode="decimal" min="0" max="200" step="any" id="goal-' + esc(c.id) + '" data-goal="' + esc(c.id) + '" value="' +
          (c.goal === null ? '' : esc(c.goal)) + '" placeholder="e.g. 90"></div></div>' +
          '<div aria-live="polite" id="goal-msg-' + esc(c.id) + '">' + goalMessage(c, g) + '</div>' +
          '<table class="cat-table"><thead><tr><th>Category</th><th class="num">Weight</th><th class="num">Scored</th><th class="num">Average</th></tr></thead><tbody>' +
          g.rows.map(function (r) {
            return '<tr><td>' + esc(r.name) + '</td><td class="num">' + fmtPct(r.weight) + '</td><td class="num">' + r.scored + ' / ' + r.count +
              '</td><td class="num">' + (r.avg === null ? '—' : fmtPct(r.avg)) + '</td></tr>';
          }).join('') + '</tbody></table>' +
          '<p class="muted small">Enter scores on <a href="index.html">Today</a> once something is done.</p>';
      }
      html += '</details><details class="more"><summary>Absences (' + dates.length + ')</summary>' +
        (c.penaltyNote ? '<p class="small">Policy: ' + esc(c.penaltyNote) + '</p>' : '') +
        (dates.length ? '<ul class="absence-log" aria-label="Logged absences">' + dates.map(function (d) {
          return '<li>' + esc(fmtDay(parseDateKey(d))) +
            '<button type="button" class="icon-btn" data-action="remove-absence" data-id="' + esc(c.id) + '" data-date="' + esc(d) +
            '" aria-label="Remove absence on ' + esc(fmtDay(parseDateKey(d))) + '">×</button></li>';
        }).join('') + '</ul>' : '<p class="muted small">None yet.</p>') +
        '<div class="log-row"><div class="field"><label for="abs-date-' + esc(c.id) + '">Missed another day?</label>' +
        '<input type="date" id="abs-date-' + esc(c.id) + '" value="' + todayKey() + '"></div>' +
        '<button type="button" class="btn" data-action="log-absence" data-id="' + esc(c.id) + '">Add</button></div></details></div>';
    });
    html += '<button type="button" class="btn btn-primary wide" data-action="edit-classes">' + (state.classes.length ? 'Add or edit classes' : '+ Add a class') + ' (upload a syllabus)</button>';

    html += '<div class="linked"><h3>Linked calendars</h3>';
    if (state.links.length) html += '<ul class="link-list">' + state.links.map(linkCardHtml).join('') + '</ul>';
    else html += '<p class="muted small">Bring in Canvas, Google Calendar, BAND or your work schedule.</p>';
    html += linkFormOpen ? linkFormHtml()
      : '<button type="button" class="btn btn-outline" data-action="link-open">Link another calendar</button>';
    html += '</div>';
    panel.innerHTML = html;
  }

  function linkFormHtml() {
    return '<form id="link-form" class="link-row" novalidate>' +
      '<label for="link-url">Calendar link</label>' +
      '<input type="url" id="link-url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://… or webcal://…">' +
      '<div class="row-actions"><button type="submit" class="btn btn-red" id="link-submit">Link it</button>' +
      '<button type="button" class="btn" data-action="link-close">Cancel</button></div>' +
      '<p class="error" id="link-error" role="alert" hidden></p></form>' +
      '<details class="help"><summary>Where do I find a calendar link?</summary>' + LINK_HELP + '</details>';
  }

  var LINK_HELP =
    '<ul class="small help-list">' +
    '<li><strong>Canvas:</strong> on a computer, Calendar, then Calendar Feed (bottom right). Assignments become to-dos.</li>' +
    '<li><strong>Google Calendar:</strong> on a computer, Settings, click your calendar, then copy <em>Secret address in iCal format</em>. Some school accounts hide it.</li>' +
    '<li><strong>BAND:</strong> in the band, Calendar, then Manage Events, then Export Band Calendars.</li>' +
    '<li><strong>Work schedule apps</strong> (When I Work, 7shifts, Deputy, Sling…): look for Calendar sync or Subscribe in your profile or settings.</li>' +
    '<li><strong>Notability</strong> can’t link. Export the note as a PDF and upload it as a syllabus instead.</li>' +
    '</ul><p class="small muted">Treat these links like a password. Stay Ahead keeps them only in this browser.</p>';




  // ---------------------------------------------------------------- my classes


  // ---------------------------------------------------------------- assignments








  // ---------------------------------------------------------------- grade goal

  // Each category's weight is shared equally by the assignments in it.
  // Ungraded assignments, and categories with nothing added yet, count as remaining work.
  function gradeStats(c) {
    var total = weightTotal(c.categories);
    var items = state.items.filter(function (it) { return it.classId === c.id; });
    var earned = 0, graded = 0, unmatched = 0;
    var rows = c.categories.map(function (cat) {
      var inCat = items.filter(function (it) { return it.category === cat.name; });
      var scored = inCat.filter(function (it) { return it.score !== null; });
      var w = total > 0 ? cat.weight / total * 100 : 0;
      var per = inCat.length ? w / inCat.length : 0;
      var avg = scored.length ? scored.reduce(function (s, it) { return s + it.score; }, 0) / scored.length : null;
      earned += scored.reduce(function (s, it) { return s + it.score * per; }, 0) / 100;
      graded += per * scored.length;
      return { name: cat.name, weight: w, count: inCat.length, scored: scored.length, avg: avg };
    });
    items.forEach(function (it) {
      if (!c.categories.some(function (cat) { return cat.name === it.category; })) unmatched++;
    });
    var remaining = Math.max(0, 100 - graded);
    return {
      rows: rows,
      earned: earned,             // percentage points of the final grade already earned
      graded: graded,             // percent of the final grade that has scores
      remaining: remaining,       // percent of the final grade still to come
      current: graded > 0.0001 ? earned / graded * 100 : null,
      unmatched: unmatched
    };
  }

  function goalMessage(c, s) {
    if (c.goal === null) {
      return '<div class="callout callout-info"><p>Enter a goal grade to see what you need on the rest of your work.</p></div>';
    }
    var goal = c.goal;
    if (s.remaining < 0.0001) {
      var final = s.current === null ? 0 : s.current;
      return final >= goal
        ? '<div class="callout callout-ok"><p>Everything is graded. Your final grade of ' + fmtPct(final) + ' meets your ' + fmtPct(goal) + ' goal.</p></div>'
        : '<div class="callout callout-bad"><p>Goal no longer reachable.</p><p>Everything is graded and your final grade is ' + fmtPct(final) + ', below your ' + fmtPct(goal) + ' goal.</p></div>';
    }
    var needed = (goal - s.earned) / s.remaining * 100;
    var best = s.earned + s.remaining;
    if (needed <= 0) {
      return '<div class="callout callout-ok"><p>You’ve already locked in ' + fmtPct(goal) + '.</p><p>Even a 0% on the remaining ' + fmtPct(s.remaining) + ' of the grade keeps you at your goal.</p></div>';
    }
    if (needed > 100) {
      return '<div class="callout callout-bad"><p>Goal no longer reachable.</p><p>Even with 100% on all remaining work (' + fmtPct(s.remaining) +
        ' of the grade), the best you can finish with is ' + fmtPct(best) + '. Ask your instructor about extra credit, or set a new goal.</p></div>';
    }
    var tone = needed > 90 ? 'callout-warn' : 'callout-info';
    return '<div class="callout ' + tone + '"><p>You need an average of ' + fmtPct(needed) + ' on the remaining work.</p><p>Remaining work is ' +
      fmtPct(s.remaining) + ' of your final grade. The highest you can still finish with is ' + fmtPct(best) + '.</p></div>';
  }


  // ---------------------------------------------------------------- absences

  function absenceStatus(c) {
    var used = c.absences.length;
    if (c.absencesAllowed === null) return { used: used, remaining: null, level: 'none' };
    var remaining = c.absencesAllowed - used;
    var level = remaining < 0 ? 'over' : remaining === 0 ? 'zero' : remaining === 1 ? 'one' : 'ok';
    return { used: used, remaining: remaining, level: level };
  }


  // ---------------------------------------------------------------- calendar view

  var calMonth = null; // Date set to the 1st of the shown month
  var calSelected = todayKey();

  var CAL_VIEW_KEY = 'stayAhead.calView';
  var calView = (function () {
    try { var v = localStorage.getItem(CAL_VIEW_KEY); return v === 'week' || v === 'day' ? v : 'month'; } catch (e) { return 'month'; }
  })();
  var HOUR_PX = 48; // height of one hour in the day and week views

  function setCalView(v) {
    calView = v;
    try { localStorage.setItem(CAL_VIEW_KEY, v); } catch (e) { /* ignore */ }
  }

  function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }

  function itemsByDay() {
    var byDay = {};
    state.items.forEach(function (it) {
      var key = it.due.slice(0, 10);
      (byDay[key] = byDay[key] || []).push(it);
    });
    return byDay;
  }

  function renderCalendar() {
    var panel = $('#panel-calendar');
    var now = new Date();
    if (!calMonth) calMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    if (!parseDateKey(calSelected)) calSelected = todayKey();
    var byDay = itemsByDay();
    var evByDay = eventsByDay();
    var sel = parseDateKey(calSelected);

    var title;
    if (calView === 'month') title = calMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    else if (calView === 'week') {
      var ws = addDays(sel, -sel.getDay());
      var we = addDays(ws, 6);
      title = ws.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' – ' +
        we.toLocaleDateString(undefined, ws.getMonth() === we.getMonth() ? { day: 'numeric' } : { month: 'short', day: 'numeric' });
    } else title = sel.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    var unit = calView === 'month' ? 'month' : calView === 'week' ? 'week' : 'day';

    var html = '<div class="view-pick" role="group" aria-label="Calendar view">' +
      [['month', 'Month'], ['week', 'Week'], ['day', 'Day']].map(function (v) {
        return '<button type="button" class="seg' + (v[0] === calView ? ' on' : '') + '" data-action="cal-view" data-view="' + v[0] +
          '" aria-pressed="' + (v[0] === calView) + '">' + v[1] + '</button>';
      }).join('') + '</div>' +
      '<div class="cal-head">' +
      '<button type="button" class="btn btn-small" data-action="cal-prev" aria-label="Previous ' + unit + '">‹</button>' +
      '<h3 aria-live="polite">' + esc(title) + '</h3>' +
      '<button type="button" class="btn btn-small" data-action="cal-today">Today</button>' +
      '<button type="button" class="btn btn-small" data-action="cal-next" aria-label="Next ' + unit + '">›</button></div>';

    if (calView === 'month') html += monthHtml(byDay, evByDay, now);
    else if (calView === 'week') html += weekHtml(byDay, evByDay, now);
    else html += dayHtml(byDay, evByDay, now);

    if (!hasSchedule()) {
      html += '<p class="small muted">Add your class times on <a href="classes.html">Classes</a> (edit a class or upload its syllabus) to see them here.</p>';
    }
    var exportOpen = panel.querySelector('.export-box[open]');
    var oldScroll = panel.querySelector('.tg-scroll');
    var place = calView + calSelected;
    var keepTop = oldScroll && calScrollKey === place ? oldScroll.scrollTop : null;
    html += exportBoxHtml(!!exportOpen || openExportOnce);
    panel.innerHTML = html;
    if (openExportOnce) {
      openExportOnce = false;
      panel.querySelector('.export-box').scrollIntoView({ block: 'start' });
    }
    calScrollKey = place;
    var sc = panel.querySelector('.tg-scroll');
    if (sc) {
      if (keepTop !== null) sc.scrollTop = keepTop;
      else {
        var firstBlock = sc.querySelector('.blk, .now-line');
        if (firstBlock) sc.scrollTop = Math.max(0, firstBlock.offsetTop - HOUR_PX / 2);
      }
    }
  }
  var calScrollKey = '';
  var openExportOnce = location.hash === '#export'; // from the reminders box on Today

  function monthHtml(byDay, evByDay, now) {
    var first = new Date(calMonth.getFullYear(), calMonth.getMonth(), 1);
    var start = addDays(first, -first.getDay());
    var html = '<div class="cal-grid">';
    for (var k = 0; k < 7; k++) {
      html += '<div class="cal-dow" aria-hidden="true">' + esc(addDays(start, k).toLocaleDateString(undefined, { weekday: 'narrow' })) + '</div>';
    }
    for (var i = 0; i < 42; i++) {
      var day = addDays(start, i);
      var key = dateKey(day);
      var items = byDay[key] || [];
      var sched = scheduleOn(evByDay, key);
      var cls = 'cal-day' + (day.getMonth() !== first.getMonth() ? ' other' : '') +
        (key === todayKey() ? ' today' : '') + (key === calSelected ? ' selected' : '');
      var dots = items.slice(0, 4).map(function (it) {
        var overdue = !it.done && parseDue(it.due) < now;
        return '<span class="dot' + (it.done ? ' grey' : overdue ? ' red' : '') + '"></span>';
      }).join('') + sched.slice(0, Math.max(0, 4 - items.length)).map(function (x) {
        return '<span class="dot ' + (x.kind === 'class' ? 'green' : 'blue') + '"></span>';
      }).join('');
      var label = fmtDay(day) + (items.length ? ', ' + plural(items.length, 'item') : '') + (sched.length ? ', ' + plural(sched.length, 'event') : '');
      html += '<button type="button" class="' + cls + '" data-action="cal-day" data-date="' + key + '" aria-label="' + esc(label) + '"' +
        (key === calSelected ? ' aria-pressed="true"' : ' aria-pressed="false"') + '>' +
        '<span>' + day.getDate() + '</span><span class="dots">' + dots + '</span></button>';
    }
    html += '</div>';

    var selItems = sortedItems(byDay[calSelected] || []);
    var selDate = parseDateKey(calSelected);
    html += '<div class="day-list"><div class="day-list-head"><h4>' + esc(selDate.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })) + '</h4>' +
      '<button type="button" class="btn-link" data-action="cal-open-day" data-date="' + calSelected + '">Open day</button></div>' +
      (selItems.length ? '<ul class="items">' + selItems.map(function (it) { return itemHtml(it, now); }).join('') + '</ul>'
        : '<p class="muted">Nothing due this day.</p>');
    var selSched = scheduleOn(evByDay, calSelected);
    if (selSched.length) html += '<h4 class="sched-title">Schedule</h4>' + scheduleListHtml(selSched);
    return html + '</div>';
  }

  function weekDays(byDay, evByDay) {
    var sel = parseDateKey(calSelected);
    var start = addDays(sel, -sel.getDay());
    var days = [];
    for (var i = 0; i < 7; i++) {
      var d = addDays(start, i);
      var key = dateKey(d);
      days.push({ date: d, key: key, items: sortedItems(byDay[key] || []), sched: scheduleOn(evByDay, key) });
    }
    return days;
  }

  function weekHtml(byDay, evByDay, now) {
    var days = weekDays(byDay, evByDay);
    // Big screens: a time grid. Phones: one row per day, which is easier to read.
    var list = '<div class="week-list">' + days.map(function (d) {
      var open = d.items.length || d.sched.length;
      return '<section class="week-day' + (d.key === todayKey() ? ' is-today' : '') + '">' +
        '<button type="button" class="week-day-head" data-action="cal-open-day" data-date="' + d.key + '">' +
        esc(d.date.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })) + '<span aria-hidden="true">›</span></button>' +
        (d.items.length ? '<ul class="items">' + d.items.map(function (it) { return itemHtml(it, now); }).join('') + '</ul>' : '') +
        (d.sched.length ? scheduleListHtml(d.sched) : '') +
        (open ? '' : '<p class="muted small">Nothing planned.</p>') + '</section>';
    }).join('') + '</div>';
    return '<div class="week-grid">' + timeGridHtml(days, now, true) + '</div>' + list;
  }

  function dayHtml(byDay, evByDay, now) {
    var key = calSelected;
    var day = { date: parseDateKey(key), key: key, items: sortedItems(byDay[key] || []), sched: scheduleOn(evByDay, key) };
    var html = '<h4 class="section-label">Due</h4>' +
      (day.items.length ? '<ul class="items">' + day.items.map(function (it) { return itemHtml(it, now); }).join('') + '</ul>'
        : '<p class="muted">Nothing due this day.</p>');
    html += '<h4 class="section-label">Schedule</h4>' + timeGridHtml([day], now, false);
    return html;
  }

  // Hours down the side, one column per day, classes and events placed at their times.
  // In the week view (showDue) deadlines sit in a strip at the top of each day.
  function timeGridHtml(days, now, showDue) {
    var startMin = 8 * 60;
    var endMin = 18 * 60;
    days.forEach(function (d) {
      d.blocks = [];
      d.allDay = [];
      var dayStart = d.date.getTime();
      d.sched.forEach(function (x) {
        if (x.allDay) { d.allDay.push(x); return; }
        var s = Math.max(0, Math.round((x.start - dayStart) / 60000));
        var e = Math.min(1440, Math.round((x.end - dayStart) / 60000));
        if (e - s < 30) e = Math.min(1440, s + 30);
        if (e <= s) return;
        d.blocks.push({ x: x, s: s, e: e });
        startMin = Math.min(startMin, Math.floor(s / 60) * 60);
        endMin = Math.max(endMin, Math.ceil(e / 60) * 60);
      });
      layoutBlocks(d.blocks);
    });
    var height = (endMin - startMin) / 60 * HOUR_PX;
    var cols = 'grid-template-columns:3.4rem repeat(' + days.length + ',minmax(0,1fr))';
    var t = function (d) { return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); };

    var html = '<div class="tg' + (days.length > 1 ? ' tg-week' : '') + '">';
    if (days.length > 1) {
      html += '<div class="tg-row tg-heads" style="' + cols + '"><div></div>' + days.map(function (d) {
        return '<button type="button" class="tg-head' + (d.key === todayKey() ? ' today' : '') + '" data-action="cal-open-day" data-date="' + d.key + '"' +
          ' aria-label="Open ' + esc(d.date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })) + '">' +
          '<span class="tg-dow">' + esc(d.date.toLocaleDateString(undefined, { weekday: 'short' })) + '</span>' +
          '<span class="tg-num">' + d.date.getDate() + '</span></button>';
      }).join('') + '</div>';
    }
    var anyStrip = days.some(function (d) { return d.allDay.length || (showDue && d.items.length); });
    if (anyStrip) {
      html += '<div class="tg-row tg-strip" style="' + cols + '"><div class="tg-gutter-label">' + (showDue ? 'Due' : 'All day') + '</div>' + days.map(function (d) {
        return '<div class="tg-strip-cell">' +
          (showDue ? d.items.map(function (it) {
            var due = parseDue(it.due);
            var overdue = !it.done && due < now;
            return '<div class="chip' + (it.done ? ' done' : overdue ? ' overdue' : '') + '" title="' + esc(it.title + ' · ' + className(it) + ' · ' + fmtDue(due)) + '">' +
              '<span class="chip-time">' + esc(t(due)) + '</span> ' + esc(it.title) + '</div>';
          }).join('') : '') +
          d.allDay.map(function (x) { return '<div class="chip ev" title="' + esc(x.title) + '">' + esc(x.title) + '</div>'; }).join('') +
          '</div>';
      }).join('') + '</div>';
    }

    html += '<div class="tg-scroll"><div class="tg-row tg-body" style="' + cols + '">';
    html += '<div class="tg-hours" style="height:' + height + 'px">';
    for (var m = startMin; m < endMin; m += 60) {
      html += '<span style="top:' + ((m - startMin) / 60 * HOUR_PX) + 'px">' + esc(new Date(2000, 0, 1, m / 60).toLocaleTimeString(undefined, { hour: 'numeric' })) + '</span>';
    }
    html += '</div>';
    days.forEach(function (d) {
      html += '<div class="tg-col' + (d.key === todayKey() ? ' today' : '') + '" style="height:' + height + 'px;background-size:100% ' + HOUR_PX + 'px">';
      d.blocks.forEach(function (b) {
        var x = b.x;
        var top = (b.s - startMin) / 60 * HOUR_PX;
        var h = Math.max(20, (b.e - b.s) / 60 * HOUR_PX - 2);
        var when = t(x.start) + (x.hasEnd ? '–' + t(x.end) : '');
        html += '<div class="blk ' + (x.kind === 'class' ? 'is-class' : 'is-event') + '" style="top:' + top + 'px;height:' + h + 'px;left:calc(' +
          (b.lane / b.lanes * 100) + '% + 1px);width:calc(' + (100 / b.lanes) + '% - 3px)" title="' + esc(x.title + ' · ' + when + (x.meta ? ' · ' + x.meta : '')) + '">' +
          '<span class="blk-title">' + esc(x.title) + '</span><span class="blk-meta">' + esc(when) + (x.meta ? ' · ' + esc(x.meta) : '') + '</span></div>';
      });
      if (d.key === todayKey()) {
        var nowMin = now.getHours() * 60 + now.getMinutes();
        if (nowMin >= startMin && nowMin <= endMin) {
          html += '<div class="now-line" style="top:' + ((nowMin - startMin) / 60 * HOUR_PX) + 'px" aria-hidden="true"></div>';
        }
      }
      html += '</div>';
    });
    html += '</div></div>';
    if (days.length === 1 && !days[0].blocks.length && !days[0].allDay.length) {
      html += '<p class="muted small tg-empty">No classes or events this day.</p>';
    }
    return html + '</div>';
  }

  // Side by side lanes for things that overlap.
  function layoutBlocks(blocks) {
    blocks.sort(function (a, b) { return a.s - b.s || b.e - a.e; });
    var group = null;
    var groupEnd = -1;
    blocks.forEach(function (b) {
      if (!group || b.s >= groupEnd) { group = { lanes: [], items: [] }; groupEnd = -1; }
      var lane = -1;
      for (var i = 0; i < group.lanes.length; i++) if (group.lanes[i] <= b.s) { lane = i; break; }
      if (lane < 0) { lane = group.lanes.length; group.lanes.push(0); }
      group.lanes[lane] = b.e;
      b.lane = lane;
      b.group = group;
      group.items.push(b);
      groupEnd = Math.max(groupEnd, b.e);
    });
    blocks.forEach(function (b) { b.lanes = b.group.lanes.length; delete b.group; });
  }

  // Class meetings on one day.
  function classesOn(day) {
    var key = dateKey(day);
    var dow = day.getDay();
    var out = [];
    state.classes.forEach(function (c) {
      if (!c.meetings.length || (c.firstDay && key < c.firstDay) || (c.lastDay && key > c.lastDay)) return;
      c.meetings.forEach(function (m) {
        if (m.days.indexOf(dow) < 0) return;
        var s = minutes(m.start);
        var e = m.end ? minutes(m.end) : s + 60;
        out.push({
          kind: 'class',
          title: c.name + (m.label ? ' ' + m.label : ''),
          start: new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, s),
          end: new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, e),
          allDay: false,
          hasEnd: !!m.end,
          meta: m.location
        });
      });
    });
    return out;
  }

  // Everything scheduled on a day: class times plus linked-calendar events, in time order.
  function scheduleOn(evByDay, key) {
    var list = classesOn(parseDateKey(key)).concat((evByDay[key] || []).map(function (x) {
      var e = x.e;
      return {
        kind: 'event', title: e.title, start: eventStart(e), end: eventEnd(e), allDay: e.allDay, hasEnd: e.end !== e.start,
        meta: linkName(x.link) + (e.location ? ' · ' + e.location : '')
      };
    }));
    list.sort(function (a, b) {
      if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
      return a.start - b.start;
    });
    return list;
  }

  function hasSchedule() {
    return state.links.length > 0 || state.classes.some(function (c) { return c.meetings.length > 0; });
  }

  function scheduleListHtml(list) {
    var t = function (d) { return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); };
    return '<ul class="events">' + list.map(function (x) {
      var when = x.allDay ? 'All day' : t(x.start) + (x.hasEnd ? '–' + t(x.end) : '');
      return '<li class="event' + (x.kind === 'class' ? ' is-class' : '') + '"><span class="event-time">' + esc(when) + '</span>' +
        '<span class="event-body"><span class="event-title">' + esc(x.title) + '</span>' +
        (x.meta ? '<span class="item-meta">' + esc(x.meta) + '</span>' : '') + '</span></li>';
    }).join('') + '</ul>';
  }

  function exportBoxHtml(open) {
    var anyMeetings = state.classes.some(function (c) { return c.meetings.length; });
    return '<details class="export-box"' + (open ? ' open' : '') + '><summary>Put these on your phone’s calendar</summary>' +
      '<p class="small">Download one calendar file with your deadlines' + (anyMeetings ? ' and class times' : '') +
      '. Deadlines get two reminders: the night before at ' + esc(fmtTime(state.reminders.time)) + ' and 1 hour before.</p>' +
      (anyMeetings ? '<label class="check-inline"><input type="checkbox" id="ics-classes" checked> Include class times (repeat every week)</label>' : '') +
      '<label class="check-inline"><input type="checkbox" id="ics-skip-done"> Leave out completed items</label>' +
      (state.items.some(function (it) { return it.src; })
        ? '<label class="check-inline"><input type="checkbox" id="ics-skip-linked" checked> Leave out things from linked calendars (they’re already in those apps)</label>' : '') +
      '<div class="row-actions" style="margin-top:.4rem"><button type="button" class="btn btn-primary" data-action="export-ics">Download calendar file</button></div>' +
      '<h4 class="how-title">Then add it to your calendar</h4>' +
      '<div class="how-grid">' +
      '<div class="how"><h5>iPhone or Mac</h5><ol>' +
      '<li>Open the file you downloaded.</li>' +
      '<li>Tap <strong>Add All</strong>.</li></ol></div>' +
      '<div class="how"><h5>Google Calendar</h5><p class="small muted">Use a computer for this one.</p><ol>' +
      '<li>Go to <strong>calendar.google.com</strong>.</li>' +
      '<li>Click the gear, then <strong>Settings</strong>.</li>' +
      '<li>Click <strong>Import &amp; export</strong> on the left.</li>' +
      '<li>Pick the file, then click <strong>Import</strong>.</li></ol>' +
      '<p class="small muted">Google may drop the reminders.</p></div>' +
      '<div class="how"><h5>Outlook</h5><ol>' +
      '<li>Click <strong>Add calendar</strong>.</li>' +
      '<li>Click <strong>Upload from file</strong>.</li>' +
      '<li>Pick the file, then click <strong>Import</strong>.</li></ol>' +
      '<p class="small muted">On a Windows PC you can just double-click the file.</p></div>' +
      '</div>' +
      '<p class="small muted">Downloading again later? Delete the old events first, or you may see doubles.</p></details>';
  }

  // ---------------------------------------------------------------- connected apps (calendar links)

  // A calendar link is an .ics address that another app shares. The Worker fetches it
  // (POST /api/calendar) because browsers can't read other sites' feeds directly.
  // Links and the events they bring in are saved only in this browser, like everything else.
  var REFRESH_AFTER_MS = 2 * 3600 * 1000;
  var syncing = {};

  function findLink(id) {
    return state.links.filter(function (l) { return l.id === id; })[0] || null;
  }

  // Short source name for list rows: "Canvas" rather than the calendar's full name.
  function sourceLabel(l) {
    return l && l.app !== 'other' ? APPS[l.app].label : linkName(l);
  }

  function linkName(l) {
    return l ? (l.name || APPS[l.app].label) : 'a linked calendar';
  }



  function linkCardHtml(l) {
    var count = l.mode === 'deadlines'
      ? state.items.filter(function (it) { return it.src === l.id; }).length
      : 0;
    var upcoming = l.events.filter(function (e) { return eventEnd(e) >= new Date(); }).length;
    var parts = [];
    if (l.mode === 'deadlines') parts.push(plural(count, 'to-do'));
    if (l.events.length) parts.push(plural(upcoming, 'upcoming event'));
    var when = syncing[l.id] ? 'Updating…' : l.lastSync ? 'Updated ' + agoText(new Date(l.lastSync)) : 'Not updated yet';
    var html = '<li class="card link-card"><div class="link-card-head"><div>' +
      '<h4>' + esc(linkName(l)) + '</h4>' +
      '<p class="muted small">' + (parts.length ? esc(parts.join(', ')) + ' · ' : '') + esc(when) + '</p></div>' +
      '<div class="row-actions"><button type="button" class="btn btn-small" data-action="link-refresh" data-id="' + esc(l.id) + '"' + (syncing[l.id] ? ' disabled' : '') + '>Refresh</button>' +
      '<button type="button" class="btn btn-small" data-action="link-remove" data-id="' + esc(l.id) + '">Unlink</button></div></div>';
    if (l.error) html += '<p class="error small">' + esc(l.error) + '</p>';

    var courses = Object.keys(l.courses || {}).sort();
    if (l.mode === 'deadlines' && courses.length) {
      html += '<details class="course-map"' + (l.justAdded ? ' open' : '') + '><summary>Match courses to your classes</summary>' +
        '<p class="small muted">Stay Ahead guessed which of your classes each course is. Change any that are wrong. Assignment categories are a guess from the title.</p>' +
        '<div class="course-rows">' + courses.map(function (name) {
          var current = mappedClass(l, name);
          return '<label class="course-row"><span>' + esc(name) + '</span><select data-link="' + esc(l.id) + '" data-course="' + esc(name) + '">' +
            classOptions(current ? current.id : PERSONAL) + '</select></label>';
        }).join('') + '</div></details>';
    }
    return html + '</li>';
  }

  function agoText(d) {
    var mins = Math.round((new Date() - d) / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return plural(mins, 'minute') + ' ago';
    if (mins < 60 * 24) return plural(Math.round(mins / 60), 'hour') + ' ago';
    return fmtDay(d);
  }

  function appFor(url) {
    if (/instructure\.com|canvas|\/feeds\/calendars\//i.test(url)) return 'canvas';
    if (/google\.com/i.test(url)) return 'google';
    if (/band\.us/i.test(url)) return 'band';
    return 'other';
  }

  // Links a calendar from either form (first visit or Classes page).
  function addLink(url, input, err, btn, idleLabel) {
    var problem = !url ? 'Paste the link first.' :
      !/^(https?|webcals?):\/\/[^\s]+\.[^\s]+/i.test(url) ? 'That doesn’t look like a link. It should start with https:// or webcal://.' :
      state.links.some(function (l) { return l.url === url; }) ? 'That calendar is already linked.' : '';
    if (problem) { err.textContent = problem; err.hidden = false; input.focus(); return; }
    var app = appFor(url);
    var link = { id: uid(), app: app, name: '', url: url, mode: app === 'canvas' ? 'deadlines' : 'schedule', lastSync: '', error: '', courses: {}, dismissed: [], events: [] };
    btn.disabled = true;
    btn.textContent = 'Linking…';
    fetchLink(link).then(function (data) {
      state.links.push(link);
      state.started = true;
      createdClasses = 0;
      var added = applyEvents(link, data);
      var made = createdClasses;
      linkFormOpen = false;
      save();
      showView();
      toast(connectedMessage(link, added, data.events.length) +
        (made ? ' Made ' + plural(made, 'class') + ' from your Canvas courses.' : ''));
    }, function (message) {
      btn.disabled = false;
      btn.textContent = idleLabel;
      err.textContent = message;
      err.hidden = false;
    });
  }

  function connectedMessage(link, added, total) {
    if (!total) return 'Linked ' + linkName(link) + ', but it has nothing from the last 2 months or the next year.';
    return 'Linked ' + linkName(link) + '. ' + (link.mode === 'deadlines'
      ? plural(added, 'to-do') + ' added' + (link.events.length ? ' and ' + plural(link.events.length, 'event') + ' put on your calendar' : '') + '.'
      : plural(link.events.length, 'event') + ' put on your calendar.');
  }

  // Resolves with { name, events } or rejects with a message for the student.
  function fetchLink(link) {
    if (location.protocol === 'file:') return Promise.reject('Connecting apps only works on the live site, not when the page is opened as a file.');
    var tz = '';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { /* ignore */ }
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { if (controller) controller.abort(); }, 45000);
    return fetch('/api/calendar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: link.url, timeZone: tz }),
      signal: controller ? controller.signal : undefined
    }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (json) {
        clearTimeout(timer);
        if (!res.ok || !json || !Array.isArray(json.events)) {
          throw (json && json.error) || 'Couldn’t read that calendar right now. Try again in a minute.';
        }
        return json;
      });
    }, function () {
      clearTimeout(timer);
      throw 'Couldn’t reach Stay Ahead. Check your internet connection and try again.';
    });
  }

  function syncLink(link) {
    if (syncing[link.id]) return Promise.resolve();
    syncing[link.id] = true;
    return fetchLink(link).then(function (data) {
      // Data may have been reloaded from another tab meanwhile: work on the current copy.
      var cur = findLink(link.id);
      if (cur) { applyEvents(cur, data); save(); }
    }, function (message) {
      var cur = findLink(link.id);
      if (cur) { cur.error = String(message); cur.lastSync = new Date().toISOString(); save(); }
    }).then(function () {
      delete syncing[link.id];
    });
  }

  // Refreshes links that haven't been updated lately (or all of them when asked).
  function refreshLinks(all) {
    if (location.protocol === 'file:' || !state.links.length) return;
    var due = state.links.filter(function (l) {
      return all || !l.lastSync || new Date() - new Date(l.lastSync) > REFRESH_AFTER_MS;
    });
    if (!due.length) return;
    if (PAGE === 'classes' && !wiz) renderClasses();
    due.reduce(function (p, l) { return p.then(function () { return syncLink(l); }); }, Promise.resolve())
      .then(function () {
        var active = document.activeElement;
        if (wiz || $('#tool').hidden) return;
        if (active && active.matches('input, select, textarea') && $('#panel-' + PAGE).contains(active)) return;
        renderPanel(currentTab);
      });
  }

  // Puts a feed's events into Stay Ahead. Returns how many new deadlines were added.
  var createdClasses = 0; // counted by applyEvents for the "connected" message

  function applyEvents(link, data) {
    link.lastSync = new Date().toISOString();
    link.error = '';
    if (!link.name && data.name) link.name = String(data.name).slice(0, 60);
    var events = data.events.filter(function (e) { return e && e.uid && e.title && e.start && e.end; });
    if (link.mode !== 'deadlines') {
      link.events = events.map(slimEvent);
      return 0;
    }

    // Canvas feeds mix assignments with class events; only assignments become deadlines.
    var isCanvas = events.some(function (e) { return /^event-assignment-/.test(e.uid); });
    var due = events.filter(function (e) { return !isCanvas || /^event-(assignment|quiz|discussion)/.test(e.uid); });
    link.events = isCanvas ? events.filter(function (e) { return due.indexOf(e) < 0; }).map(slimEvent) : [];

    var mine = {};
    state.items.forEach(function (it) { if (it.src === link.id) mine[it.extId] = it; });
    var seen = {};
    var added = 0;
    due.forEach(function (e) {
      seen[e.uid] = true;
      var m = /^(.*?)\s*\[([^\]]+)\]\s*$/.exec(e.title);
      var title = (m && m[1] ? m[1] : e.title).slice(0, 150);
      var course = m ? m[2].trim().slice(0, 80) : '';
      var dueAt = eventDueKey(e);
      var it = mine[e.uid];
      if (it) {
        it.title = title;
        it.due = dueAt;
        return;
      }
      if (link.dismissed.indexOf(e.uid) >= 0) return;
      if (course && !(course in link.courses)) link.courses[course] = guessClassId(course, true);
      var cls = course ? mappedClass(link, course) : guessClass(title);
      state.items.push({
        id: uid(),
        title: title,
        classId: cls ? cls.id : null,
        due: dueAt,
        category: cls ? guessCategory(title, cls) : 'Personal',
        score: null,
        done: false,
        src: link.id,
        extId: e.uid,
        course: course || undefined
      });
      added++;
    });

    // Remove deadlines the other app deleted, unless the student already used them.
    var windowStart = new Date(Date.now() - 55 * 86400000);
    state.items = state.items.filter(function (it) {
      if (it.src !== link.id || seen[it.extId]) return true;
      return it.done || it.score !== null || parseDue(it.due) < windowStart;
    });
    return added;
  }

  function slimEvent(e) {
    return { uid: String(e.uid).slice(0, 200), title: String(e.title), location: e.location ? String(e.location) : '', allDay: !!e.allDay, start: e.start, end: e.end };
  }

  // Local "YYYY-MM-DDTHH:MM" due time; all-day items are due at 11:59 pm.
  function eventDueKey(e) {
    if (e.allDay) return e.start.slice(0, 10) + 'T23:59';
    var d = new Date(e.start);
    return dateKey(d) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function eventStart(e) { return e.allDay ? parseDateKey(e.start) : new Date(e.start); }
  function eventEnd(e) { return e.allDay ? parseDateKey(e.end) : new Date(e.end); }

  // Course names look like "BIO 101-02 Fall 2026"; class names like "BIO 101".
  function squash(s) { return String(s).toLowerCase().replace(/[^a-z0-9]/g, ''); }

  // Finds the class a Canvas course belongs to. With create, makes a new class when none fits.
  function guessClassId(course, create) {
    var c = guessClass(course);
    if (c) return c.id;
    if (!create) return PERSONAL;
    c = { id: uid(), name: shortCourseName(course), categories: [], absencesAllowed: null, penaltyNote: '', absences: [], goal: null, meetings: [], firstDay: '', lastDay: '' };
    state.classes.push(c);
    state.setupComplete = true;
    createdClasses++;
    if (!state.semester) {
      var term = /\b(Fall|Spring|Summer|Winter)\s+(\d{4})\b/i.exec(course);
      if (term) state.semester = term[1].charAt(0).toUpperCase() + term[1].slice(1).toLowerCase() + ' ' + term[2];
    }
    return c.id;
  }

  // "BIO 101-02 Fall 2026" -> "BIO 101"; otherwise the name without the term.
  function shortCourseName(course) {
    var code = /^([A-Za-z]{2,5})\s*-?\s*(\d{2,4}[A-Za-z]?)\b/.exec(course.trim());
    if (code) return code[1].toUpperCase() + ' ' + code[2].toUpperCase();
    var name = course.replace(/\b(Fall|Spring|Summer|Winter)\s+\d{4}\b/ig, '').replace(/\s*[-(]\s*$/, '').trim();
    return (name || course).slice(0, 60);
  }

  function guessClass(text) {
    var t = squash(text);
    if (!t) return null;
    var best = null;
    var bestLen = 0;
    state.classes.forEach(function (c) {
      var code = /^([A-Za-z]{2,5})\s*-?\s*(\d{2,4}[A-Za-z]?)/.exec(c.name.trim());
      var keys = [squash(c.name.split(':')[0])];
      if (code) keys.push(squash(code[1] + code[2]));
      keys.forEach(function (k) {
        if (k.length >= 3 && t.indexOf(k) >= 0 && k.length > bestLen) { best = c; bestLen = k.length; }
      });
    });
    return best;
  }

  function mappedClass(link, course) {
    var id = link.courses[course];
    return id && id !== PERSONAL ? findClass(id) : null;
  }

  var CATEGORY_WORDS = [
    [/\b(quiz|quizzes)\b/, ['quiz']],
    [/\b(exam|midterm|final|test)\b/, ['exam', 'test', 'midterm']],
    [/\b(essay|paper|writing|draft)\b/, ['paper', 'essay', 'writing']],
    [/\blab\b/, ['lab']],
    [/\b(discussion|post|reply|forum)\b/, ['discussion', 'participation']],
    [/\bproject\b/, ['project']],
    [/\b(homework|hw|assignment|problem set|worksheet)\b/, ['homework', 'assignment']]
  ];

  function guessCategory(title, cls) {
    var names = cls.categories.map(function (x) { return x.name; });
    if (!names.length) return 'Other';
    var t = title.toLowerCase();
    var byName = names.filter(function (n) { var st = n.toLowerCase().replace(/e?s$/, ''); return st.length >= 3 && t.indexOf(st) >= 0; })[0];
    if (byName) return byName;
    for (var i = 0; i < CATEGORY_WORDS.length; i++) {
      if (!CATEGORY_WORDS[i][0].test(t)) continue;
      var hit = names.filter(function (n) {
        var ln = n.toLowerCase();
        return CATEGORY_WORDS[i][1].some(function (w) { return ln.indexOf(w) >= 0; });
      })[0];
      if (hit) return hit;
    }
    var other = names.filter(function (n) { return /other|misc/i.test(n); })[0];
    return other || matchCategory('homework', names);
  }

  function mapCourse(linkId, course, value) {
    var link = findLink(linkId);
    if (!link) return;
    link.courses[course] = value;
    var cls = value === PERSONAL ? null : findClass(value);
    var moved = 0;
    state.items.forEach(function (it) {
      if (it.src !== link.id || it.course !== course) return;
      it.classId = cls ? cls.id : null;
      it.category = cls ? guessCategory(it.title, cls) : 'Personal';
      if (!cls) it.score = null;
      moved++;
    });
    save();
    toast(plural(moved, 'deadline') + ' moved to ' + (cls ? cls.name : 'Personal') + '.');
  }

  function onLinkAction(action, el) {
    if (action === 'link-open' || action === 'link-close') {
      linkFormOpen = action === 'link-open';
      renderClasses();
      var u = $('#link-url');
      if (u) u.focus();
      return;
    }
    var link = findLink(el.dataset.id);
    if (action === 'link-refresh-all') {
      refreshLinks(true);
      return;
    }
    if (!link) return;
    if (action === 'link-refresh') {
      var p = syncLink(link);
      renderPanel(currentTab);
      p.then(function () {
        renderPanel(currentTab);
        var cur = findLink(link.id);
        toast(cur && cur.error ? 'Couldn’t update ' + linkName(cur) + '.' : 'Updated ' + linkName(cur) + '.');
      });
      return;
    }
    if (action === 'link-remove') {
      var keep = state.items.filter(function (it) { return it.src === link.id && (it.done || it.score !== null); }).length;
      var drop = state.items.filter(function (it) { return it.src === link.id; }).length - keep;
      confirmInPage({
        title: 'Unlink ' + linkName(link) + '?',
        message: (drop ? plural(drop, 'deadline') + ' it added will be removed' + (keep ? ', and the ' + keep + ' you finished or scored will stay' : '') + '. '
          : 'Its events will be removed from your calendar. ') + 'You can link it again any time.',
        okLabel: 'Unlink',
        onOk: function () {
          state.links = state.links.filter(function (l) { return l.id !== link.id; });
          state.items = state.items.filter(function (it) {
            if (it.src !== link.id) return true;
            if (it.done || it.score !== null) { delete it.src; delete it.extId; delete it.course; return true; }
            return false;
          });
          save();
          renderPanel(currentTab);
          toast('Unlinked.');
        }
      });
    }
  }

  // Schedule events (not deadlines) from all links, grouped by local day.
  function eventsByDay() {
    var byDay = {};
    state.links.forEach(function (l) {
      l.events.forEach(function (e) {
        var s = eventStart(e);
        var end = eventEnd(e);
        if (!s || !end) return;
        var day = new Date(s.getFullYear(), s.getMonth(), s.getDate());
        for (var i = 0; i < 14; i++) { // a long event shows on each day, up to two weeks
          (byDay[dateKey(day)] = byDay[dateKey(day)] || []).push({ e: e, link: l });
          day.setDate(day.getDate() + 1);
          if (day >= end) break;
        }
      });
    });
    Object.keys(byDay).forEach(function (k) {
      byDay[k].sort(function (a, b) {
        if (a.e.allDay !== b.e.allDay) return a.e.allDay ? -1 : 1;
        return eventStart(a.e) - eventStart(b.e);
      });
    });
    return byDay;
  }

  // ---------------------------------------------------------------- .ics export

  function icsEscape(text) {
    return String(text)
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\r\n|\r|\n/g, '\\n');
  }

  // Fold lines longer than 75 octets (RFC 5545 §3.1), never splitting a UTF-8 character.
  function icsFold(line) {
    var enc = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
    var bytes = function (s) { return enc ? enc.encode(s).length : unescape(encodeURIComponent(s)).length; };
    if (bytes(line) <= 75) return line;
    var out = [];
    var cur = '';
    var len = 0;
    var limit = 75;
    Array.from(line).forEach(function (ch) {
      var b = bytes(ch);
      if (len + b > limit) {
        out.push(cur);
        cur = ' ' + ch;
        len = 1 + b;
      } else {
        cur += ch;
        len += b;
      }
    });
    out.push(cur);
    return out.join('\r\n');
  }

  function icsUtc(d) {
    return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + 'T' +
      pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + 'Z';
  }

  function icsLocal(d) {
    return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + 'T' + pad(d.getHours()) + pad(d.getMinutes()) + '00';
  }

  var ICS_DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

  // One weekly repeating event per class time. Times are "floating" (no time zone), so each
  // calendar app shows them at the same clock time the student typed.
  function meetingEvents(classes, stamp) {
    var lines = [];
    classes.forEach(function (c) {
      var from = parseDateKey(c.firstDay) || (function () { var t = new Date(); return addDays(new Date(t.getFullYear(), t.getMonth(), t.getDate()), -t.getDay()); })();
      var until = parseDateKey(c.lastDay) || addDays(from, 16 * 7 - 1); // no last day given: one 16-week semester
      c.meetings.forEach(function (m, i) {
        var first = from;
        for (var k = 0; k < 7 && m.days.indexOf(first.getDay()) < 0; k++) first = addDays(first, 1);
        if (first > until) return;
        var s = minutes(m.start);
        var e = m.end ? minutes(m.end) : s + 60;
        var start = new Date(first.getFullYear(), first.getMonth(), first.getDate(), 0, s);
        var end = new Date(first.getFullYear(), first.getMonth(), first.getDate(), 0, e);
        var summary = c.name + (m.label ? ' ' + m.label : '');
        lines.push(
          'BEGIN:VEVENT',
          'UID:' + icsEscape(c.id + '-time-' + i) + '@stay-ahead',
          'DTSTAMP:' + stamp,
          'DTSTART:' + icsLocal(start),
          'DTEND:' + icsLocal(end),
          'RRULE:FREQ=WEEKLY;BYDAY=' + m.days.map(function (d) { return ICS_DAYS[d]; }).join(',') +
            ';UNTIL=' + dateKey(until).replace(/-/g, '') + 'T235959',
          'SUMMARY:' + icsEscape(summary),
          (m.location ? 'LOCATION:' + icsEscape(m.location) : ''),
          'DESCRIPTION:' + icsEscape('Class time\nFrom Stay Ahead'),
          'CATEGORIES:' + icsEscape(c.name),
          'END:VEVENT'
        );
      });
    });
    return lines.filter(Boolean);
  }

  // How long before a deadline the night-before alarm goes off, as an iCalendar duration.
  // A relative alarm works in more calendar apps than one set to a fixed date and time.
  function nightBefore(due) {
    var t = state.reminders.time;
    var at = new Date(due.getFullYear(), due.getMonth(), due.getDate() - 1, +t.slice(0, 2), +t.slice(3, 5));
    return '-PT' + Math.round((due - at) / 60000) + 'M';
  }

  function buildIcs(items, classes) {
    var stamp = icsUtc(new Date());
    var lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Stay Ahead//Semester Planner//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-CALNAME:' + icsEscape('Stay Ahead' + (state.semester ? ' – ' + state.semester : ''))
    ];
    items.forEach(function (it) {
      var due = parseDue(it.due);
      var end = new Date(due.getTime() + 15 * 60000);
      var cname = className(it);
      var summary = it.classId ? it.title + ' (' + cname + ')' : it.title;
      var desc = (it.classId ? 'Class: ' + cname + '\nCategory: ' + it.category : 'Personal item') +
        '\nDue: ' + fmtDue(due) + (it.done ? '\nStatus: completed' : '') + '\nFrom Stay Ahead';
      lines.push(
        'BEGIN:VEVENT',
        'UID:' + icsEscape(it.id) + '@stay-ahead',
        'DTSTAMP:' + stamp,
        'DTSTART:' + icsUtc(due),
        'DTEND:' + icsUtc(end),
        'SUMMARY:' + icsEscape(summary),
        'DESCRIPTION:' + icsEscape(desc),
        'CATEGORIES:' + icsEscape(it.classId ? cname : 'Personal'),
        'TRANSP:TRANSPARENT',
        'BEGIN:VALARM',
        'ACTION:DISPLAY',
        'DESCRIPTION:' + icsEscape('Due tomorrow: ' + summary),
        'TRIGGER:' + nightBefore(due),
        'END:VALARM',
        'BEGIN:VALARM',
        'ACTION:DISPLAY',
        'DESCRIPTION:' + icsEscape('Due in 1 hour: ' + summary),
        'TRIGGER:-PT1H',
        'END:VALARM',
        'END:VEVENT'
      );
    });
    lines = lines.concat(meetingEvents(classes || [], stamp));
    lines.push('END:VCALENDAR');
    return lines.map(icsFold).join('\r\n') + '\r\n';
  }

  function slug(text) {
    return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'semester';
  }

  function download(filename, content, type) {
    var blob = new Blob([content], { type: type });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function exportIcs() {
    var skipDone = $('#ics-skip-done') && $('#ics-skip-done').checked;
    var skipLinked = $('#ics-skip-linked') && $('#ics-skip-linked').checked;
    var withClasses = $('#ics-classes') && $('#ics-classes').checked;
    var items = sortedItems(state.items.filter(function (it) { return !(skipDone && it.done) && !(skipLinked && it.src); }));
    var classes = withClasses ? state.classes.filter(function (c) { return c.meetings.length; }) : [];
    if (!items.length && !classes.length) { toast('There’s nothing to export yet. Add a deadline first.'); return; }
    download('stay-ahead-' + slug(state.semester) + '.ics', buildIcs(items, classes), 'text/calendar;charset=utf-8');
    toast('Calendar file downloaded' + (items.length ? ' with ' + plural(items.length, 'deadline') : '') +
      (classes.length ? (items.length ? ' and ' : ' with ') + 'class times for ' + plural(classes.length, 'class') : '') + '.');
  }

  // ---------------------------------------------------------------- backup

  function exportBackup() {
    var payload = { app: 'stay-ahead', exportedAt: new Date().toISOString(), data: state };
    download('stay-ahead-backup-' + slug(state.semester) + '-' + todayKey() + '.json', JSON.stringify(payload, null, 2), 'application/json');
    toast('Backup downloaded.');
  }

  function importBackupFile(file) {
    var reader = new FileReader();
    reader.onload = function () {
      var incoming;
      try {
        var parsed = JSON.parse(String(reader.result));
        incoming = normalize(parsed && parsed.app === 'stay-ahead' && parsed.data ? parsed.data : parsed);
        if (!incoming.semester && !incoming.classes.length && !incoming.items.length) throw new Error('empty');
      } catch (e) {
        toast('That file isn’t a Stay Ahead backup.');
        return;
      }
      confirmInPage({
        title: 'Replace your data with this backup?',
        message: '“' + (incoming.semester || 'Untitled semester') + '”: ' + (incoming.classes.length === 1 ? '1 class' : incoming.classes.length + ' classes') + ' and ' +
          plural(incoming.items.length, 'item') + '. Everything currently on this device will be replaced.',
        okLabel: 'Replace',
        onOk: function () {
          state = incoming;
          state.setupComplete = true;
          wiz = null;
          save();
          showView();
          toast('Backup imported.');
        }
      });
    };
    reader.onerror = function () { toast('Couldn’t read that file.'); };
    reader.readAsText(file);
  }

  var importInput = $('#import-file');
  if (importInput) importInput.addEventListener('change', function () {
    var file = this.files && this.files[0];
    if (file) importBackupFile(file);
    this.value = '';
  });

  // ---------------------------------------------------------------- global events

  var app = $('#app');

  app.addEventListener('click', function (e) {
    var el = e.target.closest('[data-action]');
    if (!el || !app.contains(el)) return;
    var action = el.dataset.action;

    if (action.indexOf('wiz-') === 0 || action.indexOf('cf-') === 0 || action.indexOf('sy-') === 0) { onWizardAction(action, el); return; }

    if (action === 'toggle-done') {
      var it = findItem(el.dataset.id);
      if (!it) return;
      it.done = el.checked;
      save();
      renderPanel(currentTab);
      if (it.done) toast('Nice! “' + it.title + '” is done.');
      return;
    }
    if (action === 'delete-item') {
      var idx = state.items.findIndex(function (x) { return x.id === el.dataset.id; });
      if (idx < 0) return;
      var removed = state.items.splice(idx, 1)[0];
      var fromLink = removed.src && findLink(removed.src);
      if (fromLink && removed.extId) fromLink.dismissed.push(removed.extId); // don't bring it back on the next refresh
      save();
      renderPanel(currentTab);
      toast('Deleted “' + removed.title + '”.', function () {
        state.items.splice(Math.min(idx, state.items.length), 0, removed);
        if (fromLink) fromLink.dismissed = fromLink.dismissed.filter(function (x) { return x !== removed.extId; });
        save();
        renderPanel(currentTab);
      });
      return;
    }
    if (action === 'log-absence') {
      var c = findClass(el.dataset.id);
      var input = $('#abs-date-' + CSS.escape(c.id));
      var d = input && input.value;
      if (!parseDateKey(d)) { toast('Pick the date you missed.'); return; }
      c.absences.push(d);
      save();
      renderPanel(currentTab);
      var st = absenceStatus(c);
      toast(st.remaining === null ? 'Absence logged.' :
        st.remaining < 0 ? 'Logged. You are past the absence limit for ' + c.name + '.' :
          'Logged. ' + plural(st.remaining, 'absence') + ' left in ' + c.name + '.');
      return;
    }
    if (action === 'remove-absence') {
      var cl = findClass(el.dataset.id);
      var i = cl.absences.indexOf(el.dataset.date);
      if (i < 0) return;
      cl.absences.splice(i, 1);
      save();
      renderPanel(currentTab);
      toast('Absence removed.', function () { cl.absences.push(el.dataset.date); save(); renderPanel(currentTab); });
      return;
    }
    if (action === 'cal-prev' || action === 'cal-next') {
      var step = action === 'cal-next' ? 1 : -1;
      if (calView === 'month') {
        calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + step, 1);
      } else {
        var moved = addDays(parseDateKey(calSelected), step * (calView === 'week' ? 7 : 1));
        calSelected = dateKey(moved);
        calMonth = new Date(moved.getFullYear(), moved.getMonth(), 1);
      }
      renderCalendar();
      return;
    }
    if (action === 'cal-today') {
      var nowDay = new Date();
      calSelected = todayKey();
      calMonth = new Date(nowDay.getFullYear(), nowDay.getMonth(), 1);
      renderCalendar();
      return;
    }
    if (action === 'cal-view') {
      setCalView(el.dataset.view);
      if (calView === 'month') {
        var sd = parseDateKey(calSelected);
        calMonth = new Date(sd.getFullYear(), sd.getMonth(), 1);
      }
      renderCalendar();
      var on = document.querySelector('[data-action="cal-view"][data-view="' + calView + '"]');
      if (on) on.focus();
      return;
    }
    if (action === 'cal-open-day') {
      calSelected = el.dataset.date;
      var od = parseDateKey(calSelected);
      calMonth = new Date(od.getFullYear(), od.getMonth(), 1);
      setCalView('day');
      renderCalendar();
      $('#panel-calendar').scrollIntoView({ block: 'start' });
      return;
    }
    if (action === 'cal-day') {
      calSelected = el.dataset.date;
      var day = parseDateKey(calSelected);
      if (day.getMonth() !== calMonth.getMonth()) calMonth = new Date(day.getFullYear(), day.getMonth(), 1);
      renderCalendar();
      var btn = document.querySelector('[data-action="cal-day"][data-date="' + calSelected + '"]');
      if (btn) btn.focus();
      return;
    }
    if (action === 'export-ics') { exportIcs(); return; }
    if (action === 'remind-on') { turnOnReminders(); return; }
    if (action === 'remind-off') { state.reminders.on = false; save(); renderHome(); toast('Reminders off.'); return; }
    if (action === 'toggle-add') { adding = !adding; renderHome(); if (adding) $('#qa-title').focus(); return; }
    if (action === 'show-later') { showLater = true; renderHome(); return; }
    if (action === 'show-done') { showCompleted = true; renderHome(); return; }
    if (action === 'skip-start') { state.started = true; save(); adding = true; renderHome(); $('#qa-title').focus(); return; }
    if (action === 'miss-today') {
      var mc = findClass(el.dataset.id);
      if (!mc) return;
      var today = todayKey();
      if (mc.absences.indexOf(today) >= 0) { toast('Already logged for today.'); return; }
      mc.absences.push(today);
      save();
      renderClasses();
      var ms = absenceStatus(mc);
      toast(ms.remaining === null ? 'Absence logged.' : ms.remaining < 0 ? 'Logged. You’re past the absence limit for ' + mc.name + '.' :
        'Logged. ' + plural(ms.remaining, 'absence') + ' left in ' + mc.name + '.',
        function () { mc.absences = mc.absences.filter(function (d, i, arr) { return !(d === today && arr.indexOf(d) === i); }); save(); renderClasses(); });
      return;
    }
    if (action.indexOf('link-') === 0) { onLinkAction(action, el); return; }
    if (action === 'edit-classes') { startWizard(true); $('#setup').scrollIntoView({ block: 'start' }); return; }
    if (action === 'export-backup') { exportBackup(); return; }
    if (action === 'import-backup') { $('#import-file').click(); return; }
    if (action === 'new-semester') {
      confirmInPage({
        title: 'Start a new semester?',
        message: 'This permanently clears all classes, assignments, grades and absences on this device. Export a backup first if you want to keep them.',
        okLabel: 'Clear everything',
        onOk: function () {
          state = blankState();
          try { localStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignore */ }
          save();
          showView();
          toast('Cleared. Let’s set up your new semester.');
        }
      });
    }
  });

  app.addEventListener('submit', function (e) {
    if (e.target.id === 'quick-add') { e.preventDefault(); addFromQuickForm(); }
    if (e.target.id === 'link-form') { e.preventDefault(); addLink($('#link-url').value.trim(), $('#link-url'), $('#link-error'), $('#link-submit'), 'Link it'); }
    if (e.target.id === 'start-form') { e.preventDefault(); addLink($('#start-link').value.trim(), $('#start-link'), $('#start-error'), $('#start-submit'), 'Connect Canvas'); }
  });

  app.addEventListener('change', function (e) {
    var t = e.target;
    if (t.dataset.course) { mapCourse(t.dataset.link, t.dataset.course, t.value); return; }
    if (t.id === 'remind-time') {
      if (!TIME_RE.test(t.value)) return;
      state.reminders.time = t.value;
      try { localStorage.removeItem(REMINDED_KEY); } catch (err) { /* ignore */ }
      save();
      renderHome();
      toast('Reminder time: ' + fmtTime(t.value) + ' the night before.');
      return;
    }
    if (t.dataset.score) {
      var it = findItem(t.dataset.score);
      if (!it) return;
      var v = t.value.trim() === '' ? null : toNum(t.value);
      if (v !== null && v < 0) v = null;
      it.score = v;
      save();
      toast(v === null ? 'Score cleared.' : 'Score saved: ' + fmtPct(v));
      return;
    }
  });

  // Goal grade updates live as you type.
  app.addEventListener('input', function (e) {
    var t = e.target;
    if (t.id === 'qa-title' || t.id === 'qa-date') { var err = $('#qa-error'); if (err) err.hidden = true; }
    if (t.id === 'link-url' || t.id === 'start-link') { var lerr = $(t.id === 'link-url' ? '#link-error' : '#start-error'); if (lerr) lerr.hidden = true; }
    if (!t.dataset.goal) return;
    var c = findClass(t.dataset.goal);
    if (!c) return;
    var v = t.value.trim() === '' ? null : toNum(t.value);
    c.goal = v;
    save();
    $('#goal-msg-' + CSS.escape(c.id)).innerHTML = goalMessage(c, gradeStats(c));
  });

  // ---------------------------------------------------------------- view switching

  function showView() {
    $('#storage-warning').hidden = storageOK;
    var setup = $('#setup');
    var tool = $('#tool');
    var head = $('#tool-head');
    // classes.html#add (from the first-visit question) opens the class setup steps.
    if (wiz || (PAGE === 'classes' && location.hash === '#add' && !state.classes.length)) {
      if (!wiz) startWizardSilently();
      setup.hidden = false;
      tool.hidden = true;
      renderWizard();
    } else {
      setup.hidden = true;
      tool.hidden = false;
      if (head) head.hidden = !state.semester && !state.classes.length;
      $('#semester-name').textContent = state.semester || 'Untitled semester';
      renderPanel(PAGE);
    }
  }

  function startWizardSilently() {
    wiz = { step: 1, editing: false, semester: state.semester, classes: JSON.parse(JSON.stringify(state.classes)), form: emptyForm(), formError: '', stepError: '', pending: {} };
  }

  // Refresh "due in…" labels every minute while the page is open.
  setInterval(function () {
    if (!$('#tool').hidden && !document.activeElement.matches('input, select, textarea')) renderPanel(currentTab);
    checkReminders();
  }, 60000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) checkReminders(); });

  // Keep pages open in other tabs in step: when one page saves, the others reload the data.
  window.addEventListener('storage', function (e) {
    if (e.key !== STORAGE_KEY || wiz) return;
    state = load();
    showView();
  });

  // Exposed for testing in the browser console; not used by the page.
  window.StayAhead = { checkReminders: checkReminders, dueTomorrow: dueTomorrow, buildIcs: buildIcs, icsEscape: icsEscape, icsFold: icsFold, gradeStats: gradeStats, applyEvents: applyEvents };

  showView();
  refreshLinks(false);
  if (remindersOn()) registerWorker();
  checkReminders();
})();

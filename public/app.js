/* Stay Ahead: semester planner and accountability tracker.
   Plain JavaScript. All data lives in this browser's localStorage. */
(function () {
  'use strict';

  var STORAGE_KEY = 'stayAhead.v1';
  var PERSONAL = '__personal__';
  // Which page this is: home, classes, deadlines, grades, absences or calendar.
  var PAGE = document.body.getAttribute('data-page') || 'home';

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

  function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }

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
    return { version: 1, semester: '', classes: [], items: [], setupComplete: false };
  }

  // Cleans up any data (from storage or an imported file) into a safe shape.
  function normalize(raw) {
    if (!raw || typeof raw !== 'object') throw new Error('Not a Stay Ahead backup.');
    var s = blankState();
    s.semester = str(raw.semester);
    s.setupComplete = !!raw.setupComplete;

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
          goal: toNum(c.goal)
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
          done: !!it.done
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
            '<div class="muted small">' + esc(c.categories.map(function (x) { return x.name + ' ' + x.weight + '%'; }).join(', ')) +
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
    if (!cats.length) return 'Add at least one grade category.';
    for (var i = 0; i < cats.length; i++) {
      if (!cats[i].name) return 'Every category needs a name.';
      if (cats[i].weight === null || cats[i].weight < 0) return 'Give "' + cats[i].name + '" a weight of 0 or more.';
    }
    var lower = cats.map(function (c) { return c.name.toLowerCase(); });
    if (lower.some(function (n, idx) { return lower.indexOf(n) !== idx; })) return 'Category names must be different.';
    if (weightTotal(cats) <= 0) return 'Weights must add up to more than 0%.';
    var abs = String(f.absencesAllowed).trim();
    var absNum = abs === '' ? null : toNum(abs);
    if (abs !== '' && (absNum === null || absNum < 0)) return 'Absences allowed must be 0 or more (or blank).';

    var data = {
      name: name,
      categories: cats,
      absencesAllowed: absNum === null ? null : Math.floor(absNum),
      penaltyNote: f.penaltyNote.trim()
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
      return '<div class="found"><h5>Due dates from the syllabus</h5><p class="muted small">No dated assignments were found. You can add them later on the Deadlines page.</p></div>';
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
    if (c.categories && c.categories.length && isNew) {
      f.categories = c.categories.map(function (x) { return { name: x.name, weight: x.weight }; });
    }
    if (c.absencesAllowed !== null && c.absencesAllowed !== undefined && (isNew || String(f.absencesAllowed).trim() === '')) {
      f.absencesAllowed = String(c.absencesAllowed);
    }
    if (c.penaltyNote && (isNew || !f.penaltyNote.trim())) f.penaltyNote = c.penaltyNote;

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

  function renderPanel(name) {
    if (name === 'home') renderHome();
    if (name === 'classes') renderClasses();
    if (name === 'deadlines') renderAssignments();
    if (name === 'grades') renderGrades();
    if (name === 'absences') renderAbsences();
    if (name === 'calendar') renderCalendar();
  }

  // Shown on every page except My Classes until the first class is set up.
  function renderSetupNeeded() {
    var panel = $('#panel-' + PAGE);
    if (!panel) return;
    panel.innerHTML = PAGE === 'home'
      ? '<div class="welcome"><h3>Welcome!</h3><p>Start by adding your classes. You can upload each syllabus and Stay Ahead will pull out the grade weights, absence policy and due dates for you.</p>' +
        '<a class="btn btn-red" href="classes.html">Set up my classes</a></div>'
      : '<div class="empty"><p>First, add your classes. This page will fill in once they’re set up.</p>' +
        '<a class="btn btn-red" href="classes.html">Set up my classes</a></div>';
  }

  // ---------------------------------------------------------------- home

  function renderHome() {
    var panel = $('#panel-home');
    var now = new Date();
    var open = state.items.filter(function (it) { return !it.done; });
    var overdue = open.filter(function (it) { return parseDue(it.due) < now; }).length;
    var weekEnd = new Date(now.getTime() + 7 * 24 * 3600 * 1000);
    var thisWeek = open.filter(function (it) { var d = parseDue(it.due); return d >= now && d <= weekEnd; }).length;
    var absenceAlerts = state.classes.filter(function (c) { var l = absenceStatus(c).level; return l === 'one' || l === 'zero' || l === 'over'; }).length;
    var upcoming = sortedItems(open).slice(0, 5);

    var html = '<div class="stats home-stats">' +
      '<div class="stat' + (overdue ? ' alert' : '') + '"><span class="num">' + overdue + '</span><span class="lbl">Overdue</span></div>' +
      '<div class="stat"><span class="num">' + thisWeek + '</span><span class="lbl">Due this week</span></div>' +
      '<div class="stat' + (absenceAlerts ? ' alert' : '') + '"><span class="num">' + absenceAlerts + '</span><span class="lbl">Absence warnings</span></div></div>';

    html += '<div class="list-head"><h3>Coming up next</h3><a class="btn-link" href="deadlines.html">See all deadlines</a></div>';
    html += upcoming.length
      ? '<ul class="items">' + upcoming.map(function (it) { return itemHtml(it, now); }).join('') + '</ul>'
      : '<div class="empty">Nothing to do right now. Add deadlines on the <a href="deadlines.html">Deadlines</a> page.</div>';

    html += '<h3 class="home-links-title">Go to</h3><ul class="page-cards">' +
      pageCard('classes.html', 'My Classes', plural(state.classes.length, 'class') + '. Edit classes, upload a syllabus, back up your data.') +
      pageCard('deadlines.html', 'Deadlines', plural(open.length, 'thing') + ' to do. Add new deadlines and enter scores.') +
      pageCard('grades.html', 'Grade Goals', 'See your current grade and what you need to hit your goal.') +
      pageCard('absences.html', 'Absences', 'Log missed classes and see how many you have left.') +
      pageCard('calendar.html', 'Calendar', 'See deadlines by month and add reminders to your phone.') +
      '</ul>';
    panel.innerHTML = html;
  }

  function pageCard(href, title, text) {
    return '<li><a class="page-card" href="' + href + '"><span class="page-card-title">' + esc(title) + ' →</span>' +
      '<span class="page-card-text">' + esc(text) + '</span></a></li>';
  }

  // ---------------------------------------------------------------- my classes

  function renderClasses() {
    var panel = $('#panel-classes');
    var html = '<h3>Your classes</h3>';
    if (!state.classes.length) {
      html += '<div class="empty">No classes yet. Choose “Edit classes” below to add one.</div>';
    } else {
      html += '<ul class="my-classes">' + state.classes.map(function (c) {
        var cats = c.categories.map(function (x) { return x.name + ' ' + fmtPct(x.weight); }).join(' · ');
        var count = state.items.filter(function (it) { return it.classId === c.id; }).length;
        return '<li class="card"><h4>' + esc(c.name) + '</h4>' +
          '<p class="small">' + esc(cats || 'No grade categories') + '</p>' +
          '<p class="muted small">' + plural(count, 'deadline') +
          ' · Absences allowed: ' + (c.absencesAllowed === null ? 'no limit set' : c.absencesAllowed) +
          (c.goal === null ? '' : ' · Goal: ' + esc(fmtPct(c.goal))) + '</p></li>';
      }).join('') + '</ul>';
      html += '<p class="next-step">Next: add what’s due on the <a href="deadlines.html">Deadlines</a> page.</p>';
    }
    panel.innerHTML = html;
  }

  // ---------------------------------------------------------------- assignments

  var showCompleted = false;
  var lastQuickClass = null;

  function categoryOptions(classId, selected) {
    var c = classId && classId !== PERSONAL ? findClass(classId) : null;
    var names = c ? c.categories.map(function (x) { return x.name; }) : ['Personal'];
    return names.map(function (n) {
      return '<option' + (n === selected ? ' selected' : '') + '>' + esc(n) + '</option>';
    }).join('');
  }

  function classOptions(selected) {
    var html = state.classes.map(function (c) {
      return '<option value="' + esc(c.id) + '"' + (c.id === selected ? ' selected' : '') + '>' + esc(c.name) + '</option>';
    }).join('');
    return html + '<option value="' + PERSONAL + '"' + (selected === PERSONAL ? ' selected' : '') + '>Personal (work, library, applications…)</option>';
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
    var html = '<li class="' + cls + '" data-id="' + esc(it.id) + '">' +
      '<label class="check"><input type="checkbox" data-action="toggle-done" data-id="' + esc(it.id) + '"' + (it.done ? ' checked' : '') +
      ' aria-label="Mark ' + esc(it.title) + ' complete"></label>' +
      '<div class="item-body"><div class="item-title">' + esc(it.title) + '</div>' +
      '<div class="item-meta">' + esc(className(it)) + (it.classId ? ' · ' + esc(it.category) : '') + '</div>' +
      '<div class="item-meta">' + esc(fmtDue(due)) + '</div>' + badge;
    if (it.classId) {
      html += '<div class="score-edit"><label for="score-' + esc(it.id) + '">Score</label>' +
        '<input type="number" inputmode="decimal" min="0" step="any" id="score-' + esc(it.id) + '" data-score="' + esc(it.id) + '" value="' +
        (it.score === null ? '' : esc(it.score)) + '" placeholder="—"><span>%</span></div>';
    }
    html += '</div><button type="button" class="icon-btn" data-action="delete-item" data-id="' + esc(it.id) + '" aria-label="Delete ' + esc(it.title) + '">×</button></li>';
    return html;
  }

  function renderAssignments() {
    var panel = $('#panel-deadlines');
    var now = new Date();
    var cls = lastQuickClass && (lastQuickClass === PERSONAL || findClass(lastQuickClass))
      ? lastQuickClass
      : (state.classes[0] ? state.classes[0].id : PERSONAL);

    var html = '<form class="quick-add" id="quick-add" novalidate>' +
      '<h3>Quick add a deadline</h3><div class="qa-grid">' +
      '<div class="title-field full"><label for="qa-title">What’s due?</label>' +
      '<input type="text" id="qa-title" placeholder="e.g. Lab report 3, Return library book" autocomplete="off" required></div>' +
      '<div><label for="qa-class">Class</label><select id="qa-class">' + classOptions(cls) + '</select></div>' +
      '<div><label for="qa-cat">Category</label><select id="qa-cat">' + categoryOptions(cls) + '</select></div>' +
      '<div><label for="qa-date">Due date</label><input type="date" id="qa-date" value="' + todayKey() + '" required></div>' +
      '<div><label for="qa-time">Time</label><input type="time" id="qa-time" value="23:59" required></div>' +
      '<div' + (cls === PERSONAL ? ' hidden' : '') + ' id="qa-score-wrap"><label for="qa-score">Score % (optional)</label>' +
      '<input type="number" inputmode="decimal" min="0" step="any" id="qa-score" placeholder="—"></div>' +
      '<div class="add-field"><button type="submit" class="btn btn-red">Add</button></div>' +
      '</div><p class="error" id="qa-error" role="alert" hidden></p></form>';

    var visible = sortedItems(state.items.filter(function (it) { return showCompleted || !it.done; }));
    var doneCount = state.items.filter(function (it) { return it.done; }).length;
    var overdueCount = state.items.filter(function (it) { return !it.done && parseDue(it.due) < now; }).length;

    html += '<div class="list-head"><h3>To do' + (overdueCount ? ' <span class="badge badge-red">' + overdueCount + ' overdue</span>' : '') + '</h3>' +
      '<label class="check-inline"><input type="checkbox" id="show-completed"' + (showCompleted ? ' checked' : '') + '> Show completed (' + doneCount + ')</label></div>';

    if (!state.items.length) {
      html += '<div class="empty">No deadlines yet. Add your first one above. It takes about 10 seconds.</div>';
    } else if (!visible.length) {
      html += '<div class="empty">All caught up! 🎉 Nothing left to do.</div>';
    } else {
      html += '<ul class="items">' + visible.map(function (it) { return itemHtml(it, now); }).join('') + '</ul>';
    }
    panel.innerHTML = html;
  }

  function addFromQuickForm() {
    var title = $('#qa-title').value.trim();
    var classVal = $('#qa-class').value;
    var date = $('#qa-date').value;
    var time = $('#qa-time').value || '23:59';
    var category = $('#qa-cat').value;
    var scoreRaw = $('#qa-score').value;
    var err = $('#qa-error');

    var problem = !title ? 'Type what’s due.' : !/^\d{4}-\d{2}-\d{2}$/.test(date) ? 'Pick a due date.' :
      !/^\d{2}:\d{2}$/.test(time) ? 'Pick a time.' : '';
    var score = toNum(scoreRaw);
    if (!problem && scoreRaw !== '' && (score === null || score < 0)) problem = 'Score must be a number, 0 or more.';
    if (problem) {
      err.textContent = problem;
      err.hidden = false;
      (!title ? $('#qa-title') : !date ? $('#qa-date') : $('#qa-score')).focus();
      return;
    }

    var isPersonal = classVal === PERSONAL;
    state.items.push({
      id: uid(),
      title: title,
      classId: isPersonal ? null : classVal,
      due: date + 'T' + time,
      category: isPersonal ? 'Personal' : category,
      score: isPersonal ? null : score,
      done: false
    });
    lastQuickClass = classVal;
    save();
    renderAssignments();
    toast('Added “' + title + '”.');
    $('#qa-title').focus();
  }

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

  function renderGrades() {
    var panel = $('#panel-grades');
    if (!state.classes.length) {
      panel.innerHTML = '<div class="empty">Add a class on the <a href="classes.html">My Classes</a> page to track grades.</div>';
      return;
    }
    var html = '<h3>Grade goal</h3><p class="muted small">Enter scores on the <a href="deadlines.html">Deadlines</a> page. Each category’s weight is split evenly across its assignments. ' +
      'Ungraded assignments, and categories with nothing added yet, count as remaining work.</p>';
    state.classes.forEach(function (c) {
      var s = gradeStats(c);
      html += '<div class="card"><h4>' + esc(c.name) + '</h4>' +
        '<p class="muted small" style="margin:0">Current grade</p>' +
        '<p class="big-grade">' + (s.current === null ? '—' : fmtPct(s.current)) + '</p>' +
        '<p class="muted small" style="margin:.2rem 0 0">' + (s.current === null ? 'No scores entered yet.' : fmtPct(s.graded) + ' of the final grade has been scored.') + '</p>' +
        '<table class="cat-table"><thead><tr><th>Category</th><th class="num">Weight</th><th class="num">Scored</th><th class="num">Average</th></tr></thead><tbody>' +
        s.rows.map(function (r) {
          return '<tr><td>' + esc(r.name) + '</td><td class="num">' + fmtPct(r.weight) + '</td><td class="num">' + r.scored + ' / ' + r.count +
            '</td><td class="num">' + (r.avg === null ? '—' : fmtPct(r.avg)) + '</td></tr>';
        }).join('') + '</tbody></table>' +
        (s.unmatched ? '<p class="small" style="color:var(--amber-text)">' + plural(s.unmatched, 'assignment') + ' use a category this class no longer has and are not counted.</p>' : '') +
        '<div class="goal-row"><div class="field"><label for="goal-' + esc(c.id) + '">Goal grade (%)</label>' +
        '<input type="number" inputmode="decimal" min="0" max="200" step="any" id="goal-' + esc(c.id) + '" data-goal="' + esc(c.id) + '" value="' +
        (c.goal === null ? '' : esc(c.goal)) + '" placeholder="e.g. 90"></div></div>' +
        '<div aria-live="polite" id="goal-msg-' + esc(c.id) + '">' + goalMessage(c, s) + '</div></div>';
    });
    panel.innerHTML = html;
  }

  // ---------------------------------------------------------------- absences

  function absenceStatus(c) {
    var used = c.absences.length;
    if (c.absencesAllowed === null) return { used: used, remaining: null, level: 'none' };
    var remaining = c.absencesAllowed - used;
    var level = remaining < 0 ? 'over' : remaining === 0 ? 'zero' : remaining === 1 ? 'one' : 'ok';
    return { used: used, remaining: remaining, level: level };
  }

  function renderAbsences() {
    var panel = $('#panel-absences');
    if (!state.classes.length) {
      panel.innerHTML = '<div class="empty">Add a class on the <a href="classes.html">My Classes</a> page to track absences.</div>';
      return;
    }
    var html = '<h3>Absences</h3>';
    state.classes.forEach(function (c) {
      var s = absenceStatus(c);
      var warn = '';
      var penalty = c.penaltyNote ? '<p>Penalty: ' + esc(c.penaltyNote) + '</p>' : '';
      if (s.level === 'one') warn = '<div class="callout callout-warn" role="status"><p>⚠ Only 1 absence left in ' + esc(c.name) + '.</p>' + penalty + '</div>';
      if (s.level === 'zero') warn = '<div class="callout callout-bad" role="status"><p>⚠ No absences left. The next one goes past the limit.</p>' + penalty + '</div>';
      if (s.level === 'over') warn = '<div class="callout callout-bad" role="status"><p>⛔ Limit passed by ' + plural(-s.remaining, 'absence') + '.</p>' + penalty + '</div>';

      var dates = c.absences.slice().sort();
      html += '<div class="card"><h4>' + esc(c.name) + '</h4>' +
        '<div class="stats">' +
        '<div class="stat"><span class="num">' + (c.absencesAllowed === null ? '—' : c.absencesAllowed) + '</span><span class="lbl">Allowed</span></div>' +
        '<div class="stat"><span class="num">' + s.used + '</span><span class="lbl">Used</span></div>' +
        '<div class="stat' + (s.level === 'one' || s.level === 'zero' || s.level === 'over' ? ' alert' : '') + '"><span class="num">' +
        (s.remaining === null ? '—' : Math.max(0, s.remaining)) + '</span><span class="lbl">Remaining</span></div></div>' +
        (c.absencesAllowed === null ? '<p class="muted small">No absence limit set for this class.</p>' : '') +
        (s.level === 'ok' && c.penaltyNote ? '<p class="muted small">Policy: ' + esc(c.penaltyNote) + '</p>' : '') +
        warn +
        '<div class="log-row" style="margin-top:.75rem"><div class="field"><label for="abs-date-' + esc(c.id) + '">Date missed</label>' +
        '<input type="date" id="abs-date-' + esc(c.id) + '" value="' + todayKey() + '"></div>' +
        '<button type="button" class="btn btn-red" data-action="log-absence" data-id="' + esc(c.id) + '">Log absence</button></div>' +
        (dates.length ? '<ul class="absence-log" aria-label="Logged absences">' + dates.map(function (d) {
          return '<li>' + esc(fmtDay(parseDateKey(d))) +
            '<button type="button" class="icon-btn" data-action="remove-absence" data-id="' + esc(c.id) + '" data-date="' + esc(d) +
            '" aria-label="Remove absence on ' + esc(fmtDay(parseDateKey(d))) + '">×</button></li>';
        }).join('') + '</ul>' : '') +
        '</div>';
    });
    panel.innerHTML = html;
  }

  // ---------------------------------------------------------------- calendar view

  var calMonth = null; // Date set to the 1st of the shown month
  var calSelected = todayKey();

  function renderCalendar() {
    var panel = $('#panel-calendar');
    var now = new Date();
    if (!calMonth) calMonth = new Date(now.getFullYear(), now.getMonth(), 1);

    var byDay = {};
    state.items.forEach(function (it) {
      var key = it.due.slice(0, 10);
      (byDay[key] = byDay[key] || []).push(it);
    });

    var first = new Date(calMonth.getFullYear(), calMonth.getMonth(), 1);
    var start = new Date(first);
    start.setDate(1 - first.getDay());
    var monthLabel = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

    var html = '<div class="cal-head">' +
      '<button type="button" class="btn btn-small" data-action="cal-prev" aria-label="Previous month">‹</button>' +
      '<h3 aria-live="polite">' + esc(monthLabel) + '</h3>' +
      '<button type="button" class="btn btn-small" data-action="cal-next" aria-label="Next month">›</button></div>' +
      '<div class="cal-grid">';
    var dows = [];
    for (var k = 0; k < 7; k++) {
      var dd = new Date(start);
      dd.setDate(start.getDate() + k);
      dows.push(dd.toLocaleDateString(undefined, { weekday: 'narrow' }));
    }
    html += dows.map(function (d) { return '<div class="cal-dow" aria-hidden="true">' + esc(d) + '</div>'; }).join('');

    for (var i = 0; i < 42; i++) {
      var day = new Date(start);
      day.setDate(start.getDate() + i);
      var key = dateKey(day);
      var items = byDay[key] || [];
      var cls = 'cal-day' + (day.getMonth() !== first.getMonth() ? ' other' : '') +
        (key === todayKey() ? ' today' : '') + (key === calSelected ? ' selected' : '');
      var dots = items.slice(0, 4).map(function (it) {
        var overdue = !it.done && parseDue(it.due) < now;
        return '<span class="dot' + (it.done ? ' grey' : overdue ? ' red' : '') + '"></span>';
      }).join('');
      var label = fmtDay(day) + (items.length ? ', ' + plural(items.length, 'item') : '');
      html += '<button type="button" class="' + cls + '" data-action="cal-day" data-date="' + key + '" aria-label="' + esc(label) + '"' +
        (key === calSelected ? ' aria-pressed="true"' : ' aria-pressed="false"') + '>' +
        '<span>' + day.getDate() + '</span><span class="dots">' + dots + '</span></button>';
    }
    html += '</div>';

    var selItems = sortedItems(byDay[calSelected] || []);
    var selDate = parseDateKey(calSelected);
    html += '<div class="day-list"><h4>' + esc(selDate ? selDate.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }) : '') + '</h4>' +
      (selItems.length ? '<ul class="items">' + selItems.map(function (it) { return itemHtml(it, now); }).join('') + '</ul>'
        : '<p class="muted">Nothing due this day.</p>') + '</div>';

    html += '<div class="export-box"><h3>Add to Apple Calendar or Outlook</h3>' +
      '<p class="small">Download a calendar file with all your assignments and personal deadlines. Each one gets two reminders: 1 day before and 1 hour before.</p>' +
      '<label class="check-inline"><input type="checkbox" id="ics-skip-done"> Leave out completed items</label>' +
      '<div class="row-actions" style="margin-top:.4rem"><button type="button" class="btn btn-primary" data-action="export-ics">Download calendar (.ics)</button></div>' +
      '<p class="small muted" style="margin-top:.75rem">iPhone/Mac: open the file and choose <strong>Add All</strong>. Outlook: <strong>Add calendar → Upload from file</strong> ' +
      '(or double-click the file in Outlook for Windows). Re-importing after changes may create duplicates in some apps.</p></div>';

    panel.innerHTML = html;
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

  function buildIcs(items) {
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
        'TRIGGER:-P1D',
        'END:VALARM',
        'BEGIN:VALARM',
        'ACTION:DISPLAY',
        'DESCRIPTION:' + icsEscape('Due in 1 hour: ' + summary),
        'TRIGGER:-PT1H',
        'END:VALARM',
        'END:VEVENT'
      );
    });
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
    var items = sortedItems(state.items.filter(function (it) { return !(skipDone && it.done); }));
    if (!items.length) { toast('There’s nothing to export yet. Add a deadline first.'); return; }
    download('stay-ahead-' + slug(state.semester) + '.ics', buildIcs(items), 'text/calendar;charset=utf-8');
    toast('Calendar file downloaded with ' + plural(items.length, 'event') + '.');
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
      save();
      renderPanel(currentTab);
      toast('Deleted “' + removed.title + '”.', function () {
        state.items.splice(Math.min(idx, state.items.length), 0, removed);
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
      renderAbsences();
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
      renderAbsences();
      toast('Absence removed.', function () { cl.absences.push(el.dataset.date); save(); renderAbsences(); });
      return;
    }
    if (action === 'cal-prev' || action === 'cal-next') {
      calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + (action === 'cal-next' ? 1 : -1), 1);
      renderCalendar();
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
  });

  app.addEventListener('change', function (e) {
    var t = e.target;
    if (t.id === 'qa-class') {
      $('#qa-cat').innerHTML = categoryOptions(t.value);
      $('#qa-score-wrap').hidden = t.value === PERSONAL;
      return;
    }
    if (t.id === 'show-completed') { showCompleted = t.checked; renderAssignments(); return; }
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
    if (wiz || (!state.setupComplete && PAGE === 'classes')) {
      if (!wiz) startWizardSilently();
      setup.hidden = false;
      tool.hidden = true;
      renderWizard();
    } else {
      setup.hidden = true;
      tool.hidden = false;
      if (head) head.hidden = !state.setupComplete;
      $('#semester-name').textContent = state.semester || 'Untitled semester';
      if (state.setupComplete) renderPanel(PAGE);
      else renderSetupNeeded();
    }
  }

  function startWizardSilently() {
    wiz = { step: 1, editing: false, semester: state.semester, classes: [], form: emptyForm(), formError: '', stepError: '', pending: {} };
  }

  // Refresh "due in…" labels every minute while the page is open.
  setInterval(function () {
    if (!$('#tool').hidden && state.setupComplete && !document.activeElement.matches('input, select, textarea')) renderPanel(currentTab);
  }, 60000);

  // Keep pages open in other tabs in step: when one page saves, the others reload the data.
  window.addEventListener('storage', function (e) {
    if (e.key !== STORAGE_KEY || wiz) return;
    state = load();
    showView();
  });

  // Exposed for testing in the browser console; not used by the page.
  window.StayAhead = { buildIcs: buildIcs, icsEscape: icsEscape, icsFold: icsFold, gradeStats: gradeStats };

  showView();
})();

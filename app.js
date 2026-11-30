/* ============================================================
   Kugoo · Накопления — v2
   Логика: журнал смен, доля друга в дуо, цель, прогноз
   ============================================================ */
(function () {
  'use strict';

  var LS_KEY = 'kugoo.v2';
  var OLD_KEY = 'kugoo_final';
  var THEME_KEY = 'kugoo.theme';

  var MONTHS = ['январь','февраль','март','апрель','май','июнь','июль','август','сентябрь','октябрь','ноябрь','декабрь'];
  var MONTHS_GEN = ['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];
  var MONTHS_SHORT = ['янв','фев','мар','апр','май','июн','июл','авг','сен','окт','ноя','дек'];
  var WEEKDAYS = ['пн','вт','ср','чт','пт','сб','вс'];
  var WEEKDAYS_FULL = ['воскресенье','понедельник','вторник','среда','четверг','пятница','суббота'];

  /* ---------- утилиты ---------- */
  var nf = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
  var nf1 = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
  function uid() { return 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(n) {
    var v = Math.round(num(n));
    return nf.format(v) + '\u00A0₽';
  }
  function moneyShort(n) {
    var v = Math.round(num(n));
    if (Math.abs(v) >= 1000000) return nf1.format(v / 1000000) + ' млн';
    if (Math.abs(v) >= 10000) return Math.round(v / 1000) + ' тыс';
    return nf.format(v);
  }
  function signed(n) {
    var v = Math.round(num(n));
    return (v > 0 ? '+' : v < 0 ? '−' : '') + nf.format(Math.abs(v)) + '\u00A0₽';
  }

  function today() { var d = new Date(); d.setHours(0, 0, 0, 0); return d; }
  function iso(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function fromISO(s) {
    var p = String(s || '').split('-');
    if (p.length !== 3) return today();
    var d = new Date(+p[0], +p[1] - 1, +p[2]);
    return isNaN(d.getTime()) ? today() : d;
  }
  function daysBetween(a, b) { return Math.round((b - a) / 864e5); }
  function weekStart(d) {
    var x = new Date(d.getTime());
    x.setHours(0, 0, 0, 0);
    x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
    return x;
  }
  function plural(n, one, few, many) {
    var a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return many;
    if (b > 1 && b < 5) return few;
    if (b === 1) return one;
    return many;
  }
  function humanDate(s) {
    var d = fromISO(s);
    return d.getDate() + ' ' + MONTHS_GEN[d.getMonth()] + ' ' + d.getFullYear();
  }

  /* ---------- состояние ---------- */
  var DEFAULTS = {
    goal: 120000,
    deadline: '2027-10-20',
    start: 0,
    mode: 'duo',
    cutType: 'first',
    cut: 2500,
    cutPercent: 50,
    shiftsPerWeek: 2,
    rate: 700,
    perDay: 20,
    calcDate: '',
    entries: []
  };

  var state = load();
  var ui = {
    view: 'dash',
    calMonth: new Date(today().getFullYear(), today().getMonth(), 1),
    query: '',
    sort: 'new',
    month: 'all'
  };

  function load() {
    var s = JSON.parse(JSON.stringify(DEFAULTS));
    var raw = null;
    try { raw = localStorage.getItem(LS_KEY); } catch (e) { raw = null; }

    if (raw) {
      try {
        var o = JSON.parse(raw);
        Object.keys(DEFAULTS).forEach(function (k) {
          if (o[k] !== undefined && o[k] !== null) s[k] = o[k];
        });
        if (!Array.isArray(s.entries)) s.entries = [];
        s.entries = s.entries.filter(function (e) { return e && e.date; }).map(normalizeEntry);
        return s;
      } catch (e) { /* битые данные — пробуем старый формат */ }
    }

    // миграция со старой версии
    try {
      var old = JSON.parse(localStorage.getItem(OLD_KEY) || 'null');
      if (old && old.data) {
        s.goal = num(old.goal) || s.goal;
        s.deadline = old.dl || s.deadline;
        s.start = num(old.start);
        s.shiftsPerWeek = clamp(num(old.pw) || 2, 1, 7);
        s.cut = num(old.cut);
        s.entries = Object.keys(old.data).sort().map(function (d) {
          var total = num(old.data[d]);
          return normalizeEntry({
            id: uid(), date: d, total: total, mode: 'duo',
            cut: Math.min(total, num(old.cut)),
            note: (old.notes && old.notes[d]) || ''
          });
        });
        save();
      }
    } catch (e) { /* ignore */ }

    return s;
  }

  function normalizeEntry(e) {
    var total = Math.max(0, num(e.total));
    var mode = e.mode === 'solo' ? 'solo' : 'duo';
    var cut = mode === 'solo' ? 0 : clamp(num(e.cut), 0, total);
    return {
      id: e.id || uid(),
      date: /^\d{4}-\d{2}-\d{2}$/.test(e.date) ? e.date : iso(today()),
      total: total,
      mode: mode,
      cut: cut,
      note: String(e.note || '').slice(0, 160)
    };
  }

  function save() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) { /* нет места */ }
  }

  /* ---------- расчёты ---------- */
  function mineOf(e) {
    if (!e) return 0;
    if (e.mode === 'solo') return Math.max(0, num(e.total));
    return Math.max(0, num(e.total) - clamp(num(e.cut), 0, num(e.total)));
  }
  function friendOf(e) { return Math.max(0, num(e.total) - mineOf(e)); }

  function cutFromSettings(total) {
    if (state.mode === 'solo') return 0;
    if (state.cutType === 'percent') return Math.round(total * clamp(num(state.cutPercent), 0, 100) / 100);
    return Math.min(total, Math.max(0, num(state.cut)));
  }

  function stats() {
    var list = state.entries.slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    var saved = num(state.start), duoTotal = 0, friendTotal = 0, best = null, zeros = 0;
    var byDate = {};

    list.forEach(function (e) {
      var m = mineOf(e);
      saved += m;
      duoTotal += num(e.total);
      friendTotal += friendOf(e);
      if (m <= 0) zeros++;
      if (!best || m > best.mine) best = { mine: m, date: e.date };
      byDate[e.date] = (byDate[e.date] || 0) + m;
    });

    var goal = Math.max(1, num(state.goal));
    var left = Math.max(0, goal - saved);
    var pct = clamp(saved / goal * 100, 0, 100);

    var deadline = fromISO(state.deadline);
    var daysLeft = Math.max(0, daysBetween(today(), deadline));
    var pw = clamp(num(state.shiftsPerWeek) || 1, 1, 7);
    var shiftsLeft = Math.max(0, Math.floor(daysLeft / 7 * pw));
    var norm = shiftsLeft > 0 ? left / shiftsLeft : left;
    var normDuo = norm + (state.mode === 'duo' ? (state.cutType === 'percent' ? 0 : num(state.cut)) : 0);

    var n = list.length;
    var avgMine = n ? (saved - num(state.start)) / n : 0;
    var avgDuo = n ? duoTotal / n : 0;

    var shiftsNeeded = avgMine > 0 ? Math.ceil(left / avgMine) : 0;
    var weeksNeeded = avgMine > 0 ? shiftsNeeded / pw : 0;
    var finish = avgMine > 0 && left > 0 ? new Date(today().getTime() + Math.round(weeksNeeded * 7) * 864e5) : (left <= 0 ? today() : null);
    var onTrack = finish ? finish <= deadline : null;

    var now = today();
    var monthKey = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
    var monthSum = 0, weekSum = 0, last7 = new Date(now.getTime() - 6 * 864e5);

    var ws = weekStart(now);
    var weekShifts = 0, weekEarned = 0, prevWeekEarned = 0;
    var prevStart = new Date(ws.getTime() - 7 * 864e5);

    list.forEach(function (e) {
      var m = mineOf(e);
      if (e.date.slice(0, 7) === monthKey) monthSum += m;
      var d = fromISO(e.date);
      if (d >= last7 && d <= now) weekSum += m;
      if (d >= ws && d <= now) { weekShifts++; weekEarned += m; }
      else if (d >= prevStart && d < ws) prevWeekEarned += m;
    });

    /* серия: сколько последних смен подряд дали результат */
    var streak = 0;
    for (var si = list.length - 1; si >= 0; si--) {
      if (mineOf(list[si]) > 0) streak++;
      else break;
    }

    /* лучшая неделя за всё время */
    var weekMap = {};
    list.forEach(function (e) {
      var k = iso(weekStart(fromISO(e.date)));
      weekMap[k] = (weekMap[k] || 0) + mineOf(e);
    });
    var bestWeek = 0, bestWeekKey = null;
    Object.keys(weekMap).forEach(function (k) {
      if (weekMap[k] > bestWeek) { bestWeek = weekMap[k]; bestWeekKey = k; }
    });

    var weekPlan = pw;
    var weekPct = weekPlan > 0 ? clamp(weekShifts / weekPlan * 100, 0, 100) : 0;

    return {
      list: list, byDate: byDate, saved: saved, goal: goal, left: left, pct: pct,
      duoTotal: duoTotal, friendTotal: friendTotal, mineTotal: saved - num(state.start),
      n: n, zeros: zeros, best: best,
      daysLeft: daysLeft, shiftsLeft: shiftsLeft, norm: norm, normDuo: normDuo,
      avgMine: avgMine, avgDuo: avgDuo, shiftsNeeded: shiftsNeeded,
      finish: finish, onTrack: onTrack, deadline: deadline,
      monthSum: monthSum, weekSum: weekSum,
      weekShifts: weekShifts, weekEarned: weekEarned, weekPlan: weekPlan,
      weekPct: weekPct, prevWeekEarned: prevWeekEarned,
      streak: streak, bestWeek: bestWeek, bestWeekKey: bestWeekKey,
      hasEntryToday: !!state.entries.some(function (e) { return e.date === iso(now); })
    };
  }

  /* ---------- тосты ---------- */
  var toastEl = $('#toast'), toastTimer = null;
  function toast(msg, action) {
    toastEl.innerHTML = '<span>' + esc(msg) + '</span>';
    if (action && action.label) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = action.label;
      b.addEventListener('click', function () {
        action.run();
        toastEl.classList.remove('show');
      });
      toastEl.appendChild(b);
    }
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, action ? 6000 : 2600);
  }

  /* ---------- иконки ---------- */
  function icon(name, cls) {
    return '<svg class="ic' + (cls ? ' ' + cls : '') + '" aria-hidden="true"><use href="#i-' + name + '"/></svg>';
  }

  /* ============================================================
     РЕНДЕР: ОБЗОР
     ============================================================ */
  function viewDash() {
    var s = stats();
    var leftPct = 100 - s.pct;
    var ring = 2 * Math.PI * 74;

    var html = '';

    /* HERO */
    html += '<section class="card hero">' +
      '<div class="hero-main">' +
        '<span class="eyebrow">' + icon('target') + 'Цель · ' + money(s.goal) + '</span>' +
        '<div class="hero-num">' + money(s.saved) + '</div>' +
        '<div class="hero-sub">' + (s.left > 0
          ? 'Осталось накопить <b>' + money(s.left) + '</b>'
          : 'Цель закрыта — можно ставить новую') + '</div>' +
        '<div class="progress"><span style="width:' + s.pct.toFixed(2) + '%"></span></div>' +
        '<div class="pills">' +
          '<span class="pill accent">' + icon('calendar') + 'до <b>' + humanDate(state.deadline) + '</b></span>' +
          '<span class="pill">' + icon('clock') + '<b>' + s.shiftsLeft + '</b>&nbsp;' + plural(s.shiftsLeft, 'смена', 'смены', 'смен') + ' осталось</span>' +
          '<span class="pill">' + icon('trend') + 'норма <b>' + money(s.norm) + '</b>/смена</span>' +
          (s.onTrack === null ? '' : s.onTrack
            ? '<span class="pill green">' + icon('check') + 'идёшь по графику</span>'
            : '<span class="pill red">' + icon('alert') + 'отстаёшь от графика</span>') +
        '</div>' +
      '</div>' +
      '<div class="ring">' +
        '<svg viewBox="0 0 174 174" aria-hidden="true">' +
          '<circle class="ring-bg" cx="87" cy="87" r="74"/>' +
          '<circle class="ring-fg" cx="87" cy="87" r="74" stroke-dasharray="' + ring.toFixed(1) + '" stroke-dashoffset="' + (ring * (1 - s.pct / 100)).toFixed(1) + '"/>' +
        '</svg>' +
        '<div class="ring-center"><b>' + Math.round(s.pct) + '%</b><span>накоплено</span></div>' +
      '</div>' +
    '</section>';

    /* KPI */
    var kpis = [
      {
        icon: 'wallet', tone: 't-orange', label: 'Осталось накопить',
        val: money(s.left), small: true,
        sub: s.left > 0 ? 'это ' + Math.round(leftPct) + '% пути' : 'цель достигнута'
      },
      {
        icon: 'trend', tone: 't-green', label: 'Средний за смену',
        val: money(s.avgMine), small: true,
        sub: 'за ' + s.n + ' ' + plural(s.n, 'смену', 'смены', 'смен') + ' · вдвоём ' + moneyShort(s.avgDuo)
      },
      {
        icon: 'target', tone: 't-cyan', label: 'Норма за смену',
        val: money(s.norm), small: true,
        sub: 'нужно, чтобы успеть к сроку' + (state.mode === 'duo' ? ' · вдвоём ' + moneyShort(s.normDuo) : '')
      },
      {
        icon: 'users', tone: 't-violet', label: 'Друг забрал',
        val: money(s.friendTotal), small: true,
        sub: 'из ' + moneyShort(s.duoTotal) + ' общего заработка'
      },
      {
        icon: 'clock', tone: 't-cyan', label: 'Смен осталось',
        val: String(s.shiftsLeft),
        sub: s.daysLeft + ' ' + plural(s.daysLeft, 'день', 'дня', 'дней') + ' до дедлайна'
      },
      {
        icon: 'check', tone: 't-green', label: 'Смен сделано',
        val: String(s.n),
        sub: s.zeros ? s.zeros + ' ' + plural(s.zeros, 'нулевая', 'нулевые', 'нулевых') : 'все с результатом'
      },
      {
        icon: 'trophy', tone: 't-orange', label: 'Лучшая смена',
        val: s.best ? money(s.best.mine) : '—', small: true,
        sub: s.best ? humanDate(s.best.date) : 'ещё нет данных'
      },
      {
        icon: 'sparkles', tone: 't-violet', label: 'Прогноз финиша',
        val: s.finish ? (s.left <= 0 ? 'Готово' : humanDate(iso(s.finish)).replace(' ' + s.finish.getFullYear(), '')) : '—',
        sub: s.left <= 0 ? 'цель закрыта' : (s.avgMine > 0 ? '≈ ' + s.shiftsNeeded + ' ' + plural(s.shiftsNeeded, 'смена', 'смены', 'смен') : 'добавь первую смену')
      }
    ];

    html += '<section class="kpis">' + kpis.map(function (k) {
      return '<article class="kpi">' +
        '<div class="kpi-top"><span class="kpi-ico ' + k.tone + '">' + icon(k.icon) + '</span></div>' +
        '<div class="kpi-label">' + esc(k.label) + '</div>' +
        '<div class="kpi-val' + (k.small ? ' small' : '') + '">' + k.val + '</div>' +
        '<div class="kpi-sub">' + k.sub + '</div>' +
      '</article>';
    }).join('') + '</section>';

    /* CHART + DUO */
    html += '<div class="dash-grid">';

    html += '<section class="card">' +
      '<div class="card-head">' +
        '<div><h2>Динамика накоплений</h2><p>Как растёт твоя доля по сменам</p></div>' +
        '<div class="head-actions"><span class="pill">' + icon('trend') + 'за всё время <b>' + signed(s.mineTotal) + '</b></span></div>' +
      '</div>' + chart(s) +
    '</section>';

    var minePct = s.duoTotal > 0 ? (s.mineTotal / s.duoTotal * 100) : 0;

    /* неделя */
    var weekCard = '<section class="card">' +
      '<div class="card-head">' +
        '<div><h2>Эта неделя</h2><p>Пн–Вс · план ' + s.weekPlan + ' ' + plural(s.weekPlan, 'смена', 'смены', 'смен') + '</p></div>' +
        '<div class="head-actions">' +
          (s.streak >= 2
            ? '<span class="pill accent">' + icon('flame') + 'серия <b>' + s.streak + '</b></span>'
            : '') +
        '</div>' +
      '</div>' +
      '<div class="week-top">' +
        '<b>' + s.weekShifts + '</b><span>из ' + s.weekPlan + '</span>' +
        '<em class="' + (s.weekShifts >= s.weekPlan ? 'up' : '') + '">' +
          (s.weekShifts >= s.weekPlan ? 'план выполнен' : 'осталось ' + (s.weekPlan - s.weekShifts)) +
        '</em>' +
      '</div>' +
      '<div class="progress"><span style="width:' + s.weekPct.toFixed(0) + '%"></span></div>' +
      '<div class="split-legend">' +
        '<div class="row"><i class="legend-dot g"></i>Заработано <b>' + money(s.weekEarned) + '</b></div>' +
        '<div class="row"><i class="legend-dot v"></i>Среднее за смену <b>' +
          (s.weekShifts ? money(s.weekEarned / s.weekShifts) : '—') + '</b></div>' +
        '<div class="row"><i class="legend-dot" style="background:var(--fa)"></i>Прошлая неделя <b>' + money(s.prevWeekEarned) + '</b></div>' +
      '</div>' +
    '</section>';

    var duoCard = '<section class="card">' +
      '<div class="card-head"><div><h2>Дуо-режим</h2><p>Как делится заработок</p></div></div>' +
      (s.duoTotal > 0
        ? '<div class="split-bar">' +
            '<span class="mine" style="width:' + minePct.toFixed(1) + '%"></span>' +
            '<span class="friend" style="width:' + (100 - minePct).toFixed(1) + '%"></span>' +
          '</div>' +
          '<div class="split-legend">' +
            '<div class="row"><i class="legend-dot g"></i>Тебе <b>' + money(s.mineTotal) + '</b></div>' +
            '<div class="row"><i class="legend-dot v"></i>Другу <b>' + money(s.friendTotal) + '</b></div>' +
            '<div class="row"><i class="legend-dot" style="background:var(--fa)"></i>Всего вдвоём <b>' + money(s.duoTotal) + '</b></div>' +
          '</div>'
        : '<div class="empty" style="padding:26px 12px">' +
            '<span class="empty-ico">' + icon('users') + '</span>' +
            '<b>Пока нет дуо-смен</b>' +
            '<p>Добавь первую запись — и увидишь, сколько забирает друг.</p>' +
          '</div>') +
      '<div class="duo-example">' +
        (state.cutType === 'percent'
          ? 'Сейчас: друг забирает <b>' + num(state.cutPercent) + '%</b> с каждой смены.'
          : 'Сейчас: друг забирает <b>' + money(state.cut) + '</b> с каждой смены.') +
        ' Например, смена на <b>' + money(3000) + '</b> → тебе <b>' + money(3000 - cutFromSettings(3000)) + '</b>.' +
      '</div>' +
    '</section>';

    html += '<div class="stack">' + weekCard + duoCard + '</div>';

    html += '</div>';

    /* RECENT */
    var recent = s.list.slice(-5).reverse();
    html += '<section class="card">' +
      '<div class="card-head">' +
        '<div><h2>Последние смены</h2><p>' + (s.n ? 'Всего записей: ' + s.n : 'Журнал пока пуст') + '</p></div>' +
        '<div class="head-actions">' +
          '<button class="btn sm" data-view="journal">Весь журнал' + icon('arrow-right') + '</button>' +
          '<button class="btn sm primary" data-act="add">' + icon('plus') + 'Добавить</button>' +
        '</div>' +
      '</div>' +
      (recent.length
        ? '<div class="recent-list">' + recent.map(entryRow).join('') + '</div>'
        : '<div class="empty">' +
            '<span class="empty-ico">' + icon('journal') + '</span>' +
            '<b>Журнал пуст</b>' +
            '<p>Нажми «Добавить» или «+» у нужного дня в календаре — каждая смена попадёт в журнал.</p>' +
            '<button class="btn primary" data-act="add">' + icon('plus') + 'Первая запись</button>' +
          '</div>') +
    '</section>';

    return html;
  }

  /* ---------- график ---------- */
  function chart(s) {
    if (!s.list.length) {
      return '<div class="chart-empty">' + icon('trend') +
        '<span>Добавь смену — здесь появится график роста</span></div>';
    }

    var W = 640, H = 230, pl = 52, pr = 14, pt = 18, pb = 30;
    var pts = [];
    var acc = num(state.start);
    var first = fromISO(s.list[0].date);
    var startX = new Date(first.getTime() - 864e5);
    pts.push({ t: startX.getTime(), v: acc });
    s.list.forEach(function (e) {
      acc += mineOf(e);
      pts.push({ t: fromISO(e.date).getTime(), v: acc });
    });

    var t0 = pts[0].t, t1 = pts[pts.length - 1].t;
    if (t1 === t0) t1 = t0 + 864e5;
    var maxV = Math.max.apply(null, pts.map(function (p) { return p.v; }));
    var yMax = Math.max(maxV * 1.12, 1000);
    var goalY = num(state.goal);

    function X(t) { return pl + (t - t0) / (t1 - t0) * (W - pl - pr); }
    function Y(v) { return H - pb - (v / yMax) * (H - pt - pb); }

    var line = pts.map(function (p, i) { return (i ? 'L' : 'M') + X(p.t).toFixed(1) + ' ' + Y(p.v).toFixed(1); }).join(' ');
    var area = line + ' L' + X(t1).toFixed(1) + ' ' + (H - pb) + ' L' + X(t0).toFixed(1) + ' ' + (H - pb) + ' Z';

    var grid = '';
    for (var i = 0; i <= 3; i++) {
      var v = yMax * i / 3, y = Y(v);
      grid += '<line class="grid-line" x1="' + pl + '" y1="' + y.toFixed(1) + '" x2="' + (W - pr) + '" y2="' + y.toFixed(1) + '"/>';
      grid += '<text class="axis" x="' + (pl - 8) + '" y="' + (y + 3.5).toFixed(1) + '" text-anchor="end">' + moneyShort(v) + '</text>';
    }

    var goalLine = '';
    if (goalY <= yMax) {
      goalLine = '<line class="goal-line" x1="' + pl + '" y1="' + Y(goalY).toFixed(1) + '" x2="' + (W - pr) + '" y2="' + Y(goalY).toFixed(1) + '"/>' +
        '<text class="axis" x="' + (W - pr) + '" y="' + (Y(goalY) - 6).toFixed(1) + '" text-anchor="end" fill="var(--green)">цель</text>';
    }

    var last = pts[pts.length - 1];
    var labels = '<text class="axis" x="' + pl + '" y="' + (H - 8) + '" text-anchor="start">' +
      first.getDate() + ' ' + MONTHS_SHORT[first.getMonth()] + '</text>' +
      '<text class="axis" x="' + (W - pr) + '" y="' + (H - 8) + '" text-anchor="end">' +
      fromISO(s.list[s.list.length - 1].date).getDate() + ' ' + MONTHS_SHORT[fromISO(s.list[s.list.length - 1].date).getMonth()] + '</text>';

    var dots = pts.map(function (p) {
      return '<circle class="dot" cx="' + X(p.t).toFixed(1) + '" cy="' + Y(p.v).toFixed(1) + '" r="3"/>';
    }).join('');

    return '<div class="chart"><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="График накоплений">' +
      '<defs><linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">' +
        '<stop offset="0" stop-color="#ffb020" stop-opacity=".30"/>' +
        '<stop offset="1" stop-color="#ffb020" stop-opacity="0"/>' +
      '</linearGradient></defs>' +
      grid + goalLine +
      '<path class="area" d="' + area + '"/>' +
      '<path class="line" d="' + line + '"/>' +
      dots +
      '<circle cx="' + X(last.t).toFixed(1) + '" cy="' + Y(last.v).toFixed(1) + '" r="5" fill="#ffb020" opacity=".25"/>' +
      labels +
    '</svg></div>';
  }

  /* ---------- строка записи ---------- */
  function entryRow(e) {
    var d = fromISO(e.date);
    var mine = mineOf(e);
    var friend = friendOf(e);
    return '<div class="entry" data-entry="' + esc(e.id) + '">' +
      '<div class="date-badge"><b>' + d.getDate() + '</b><span>' + MONTHS_SHORT[d.getMonth()] + '</span></div>' +
      '<div class="entry-main">' +
        '<div class="entry-note">' + (e.note ? esc(e.note) : (e.mode === 'solo' ? 'Смена соло' : 'Смена вдвоём')) + '</div>' +
        '<div class="entry-meta">' +
          '<span class="tag ' + (e.mode === 'solo' ? 'solo' : 'duo') + '">' + (e.mode === 'solo' ? 'соло' : 'дуо') + '</span>' +
          '<span>всего ' + money(e.total) + '</span>' +
          (e.mode === 'duo' ? '<i class="sep"></i><span>другу ' + money(friend) + '</span>' : '') +
          '<i class="sep"></i><span>' + humanDate(e.date) + '</span>' +
        '</div>' +
      '</div>' +
      '<div class="entry-amt"><b>' + (mine > 0 ? '+' : '') + money(mine) + '</b><span>тебе</span></div>' +
      '<div class="entry-actions">' +
        '<button class="icon-btn" data-dup="' + esc(e.id) + '" aria-label="Повторить смену" title="Повторить сегодня">' + icon('copy') + '</button>' +
        '<button class="icon-btn" data-edit="' + esc(e.id) + '" aria-label="Изменить" title="Изменить">' + icon('pencil') + '</button>' +
        '<button class="icon-btn danger" data-del="' + esc(e.id) + '" aria-label="Удалить" title="Удалить">' + icon('trash') + '</button>' +
      '</div>' +
    '</div>';
  }

  /* ============================================================
     РЕНДЕР: ЖУРНАЛ
     ============================================================ */
  function journalData() {
    var s = stats();
    var all = s.list.slice().reverse();

    /* какие месяцы вообще есть в журнале */
    var months = [], seenM = {};
    all.forEach(function (e) {
      var k = e.date.slice(0, 7);
      if (!seenM[k]) { seenM[k] = 1; months.push(k); }
    });
    months.sort().reverse();

    if (ui.month !== 'all' && months.indexOf(ui.month) < 0) ui.month = 'all';

    var q = ui.query.trim().toLowerCase();
    var list = all.filter(function (e) {
      if (ui.month !== 'all' && e.date.slice(0, 7) !== ui.month) return false;
      if (!q) return true;
      return (e.note || '').toLowerCase().indexOf(q) > -1 ||
        e.date.indexOf(q) > -1 ||
        String(e.total).indexOf(q) > -1;
    });

    if (ui.sort === 'old') list.reverse();
    else if (ui.sort === 'sum') list.sort(function (a, b) { return mineOf(b) - mineOf(a); });

    return { s: s, all: all, months: months, list: list, q: q };
  }

  function viewJournal() {
    var d = journalData();
    var s = d.s, months = d.months, q = d.q, list = d.list, all = d.all;

    var html = '<section class="card">' +
      '<div class="card-head">' +
        '<div><h2>Журнал смен</h2><p>Все собранные средства по датам</p></div>' +
        '<div class="head-actions">' +
          '<div class="search">' + icon('search') +
            '<input type="search" id="jSearch" placeholder="Поиск по журналу" value="' + esc(ui.query) + '">' +
          '</div>' +
          '<button class="btn primary" data-act="add">' + icon('plus') + 'Добавить</button>' +
        '</div>' +
      '</div>' +
      '<div class="jsum">' +
        '<span class="pill green">' + icon('wallet') + 'тебе <b>' + money(s.saved) + '</b></span>' +
        '<span class="pill">' + icon('coins') + 'всего вдвоём <b>' + money(s.duoTotal) + '</b></span>' +
        '<span class="pill accent">' + icon('users') + 'другу <b>' + money(s.friendTotal) + '</b></span>' +
        '<span class="pill">' + icon('journal') + '<b>' + s.n + '</b>&nbsp;' + plural(s.n, 'запись', 'записи', 'записей') + '</span>' +
      '</div>';

    /* панель инструментов: месяцы показываем, только когда есть из чего выбирать */
    if (all.length) {
      html += '<div class="filters">' +
        (months.length > 1
          ? '<button class="chip' + (ui.month === 'all' ? ' on' : '') + '" data-month="all">Все</button>' +
            months.map(function (k) {
              var y = +k.slice(0, 4), m = +k.slice(5, 7) - 1;
              return '<button class="chip' + (ui.month === k ? ' on' : '') + '" data-month="' + k + '">' +
                MONTHS_SHORT[m] + ' ' + String(y).slice(2) + '</button>';
            }).join('')
          : '') +
        '<div class="filters-spacer"></div>' +
        '<label class="sort">' + icon('sort') +
          '<select id="jSort">' +
            '<option value="new"' + (ui.sort === 'new' ? ' selected' : '') + '>Сначала новые</option>' +
            '<option value="old"' + (ui.sort === 'old' ? ' selected' : '') + '>Сначала старые</option>' +
            '<option value="sum"' + (ui.sort === 'sum' ? ' selected' : '') + '>По сумме</option>' +
          '</select>' +
        '</label>' +
        '<button class="btn sm" data-act="csv" title="Скачать CSV">' + icon('table') + '</button>' +
        '<button class="btn sm" data-act="print" title="Печать отчёта">' + icon('printer') + '</button>' +
      '</div>';
    }

    html += '<div id="jList">' + journalList(list, q) + '</div>';
    html += '</section>';
    return html;
  }

  function journalList(list, q) {
    if (!list.length) {
      var emptySearch = q || ui.month !== 'all';
      return '<div class="empty">' +
        '<span class="empty-ico">' + icon(emptySearch ? 'search' : 'journal') + '</span>' +
        '<b>' + (emptySearch ? 'Ничего не найдено' : 'Журнал пуст') + '</b>' +
        '<p>' + (emptySearch
          ? 'Попробуй другой запрос или сбрось фильтр месяца.'
          : 'Добавь первую смену — сумма, режим и комментарий сохранятся здесь.') + '</p>' +
        (emptySearch
          ? '<button class="btn" data-month="all">Сбросить фильтр</button>'
          : '<button class="btn primary" data-act="add">' + icon('plus') + 'Добавить запись</button>') +
      '</div>';
    }

    var groups = {};
    list.forEach(function (e) {
      var k = e.date.slice(0, 7);
      (groups[k] = groups[k] || []).push(e);
    });

    /* при сортировке по сумме или «сначала старые» группировка по месяцам
       ломала бы порядок — показываем плоский список */
    if (ui.sort !== 'new') {
      return '<div class="month-head"><b>Все записи</b>' +
        '<span>' + list.length + ' ' + plural(list.length, 'смена', 'смены', 'смен') + '</span>' +
        '<span class="sum">+' + money(list.reduce(function (a, e) { return a + mineOf(e); }, 0)) + '</span></div>' +
        list.map(entryRow).join('');
    }

    return Object.keys(groups).sort().reverse().map(function (k) {
      var arr = groups[k];
      var sum = arr.reduce(function (a, e) { return a + mineOf(e); }, 0);
      var y = +k.slice(0, 4), m = +k.slice(5, 7) - 1;
      return '<div class="month-head"><b>' + MONTHS[m] + ' ' + y + '</b>' +
        '<span>' + arr.length + ' ' + plural(arr.length, 'смена', 'смены', 'смен') + '</span>' +
        '<span class="sum">+' + money(sum) + '</span></div>' +
        arr.map(entryRow).join('');
    }).join('');
  }

  /* обновляем только список — поиск не теряет фокус */
  function refreshJournalList() {
    var box = $('#jList');
    if (!box) return;
    var d = journalData();
    box.innerHTML = journalList(d.list, d.q);
    bindEntries();
  }

  /* ============================================================
     РЕНДЕР: КАЛЕНДАРЬ
     ============================================================ */
  function viewCalendar() {
    var s = stats();
    var y = ui.calMonth.getFullYear(), m = ui.calMonth.getMonth();
    var first = new Date(y, m, 1);
    var offset = (first.getDay() + 6) % 7;
    var days = new Date(y, m + 1, 0).getDate();
    var tKey = iso(today());

    var monthTotal = 0, monthCount = 0;
    s.list.forEach(function (e) {
      if (e.date.slice(0, 7) === y + '-' + String(m + 1).padStart(2, '0')) {
        monthTotal += mineOf(e);
        monthCount++;
      }
    });

    var cells = '';
    for (var i = 0; i < offset; i++) cells += '<div class="cal-day blank"></div>';

    for (var d = 1; d <= days; d++) {
      var dt = new Date(y, m, d);
      var key = iso(dt);
      var dow = dt.getDay();
      var isWe = dow === 0 || dow === 6;
      var sum = s.byDate[key] || 0;
      var has = Object.prototype.hasOwnProperty.call(s.byDate, key);
      var cls = 'cal-day' + (isWe ? ' we' : '') + (key === tKey ? ' today' : '') + (has ? ' has' : '');
      cells += '<button type="button" class="' + cls + '" data-day="' + key + '" aria-label="' + humanDate(key) + '">' +
        (has ? '<i class="dot"></i>' : '') +
        '<span class="d">' + d + '</span>' +
        (has ? '<span class="amt">+' + money(sum) + '</span>' : '') +
      '</button>';
    }

    var html = '<section class="card">' +
      '<div class="cal-head">' +
        '<button class="icon-btn" data-cal="prev" aria-label="Предыдущий месяц">' + icon('chevron-left') + '</button>' +
        '<div class="cal-title">' + MONTHS[m] + ' ' + y + '</div>' +
        '<button class="icon-btn" data-cal="next" aria-label="Следующий месяц">' + icon('chevron-right') + '</button>' +
        '<button class="btn sm" data-cal="today">Сегодня</button>' +
        '<div style="margin-left:auto;display:flex;gap:8px;flex-wrap:wrap">' +
          '<span class="pill green">' + icon('wallet') + 'за месяц <b>' + money(monthTotal) + '</b></span>' +
          '<span class="pill">' + icon('journal') + '<b>' + monthCount + '</b>&nbsp;' + plural(monthCount, 'смена', 'смены', 'смен') + '</span>' +
        '</div>' +
      '</div>' +
      '<div class="cal-grid">' + WEEKDAYS.map(function (w) { return '<div class="cal-dow">' + w + '</div>'; }).join('') + cells + '</div>' +
      '<div class="cal-legend">' +
        '<span><i class="l-green"></i>есть запись</span>' +
        '<span><i class="l-orange"></i>сегодня</span>' +
        '<span><i class="l-cyan"></i>выходной</span>' +
        '<span style="margin-left:auto">Нажми на день, чтобы добавить или изменить смену</span>' +
      '</div>' +
    '</section>';
    return html;
  }

  /* ============================================================
     РЕНДЕР: КАЛЬКУЛЯТОР ЗАКАЗОВ
     ============================================================ */
  function calcData() {
    var s = stats();
    var rate = Math.max(1, Math.round(num(state.rate) || 700));
    var perDay = Math.max(1, Math.round(num(state.perDay) || 20));
    var perDaySum = rate * perDay;

    /* сколько заказов и дней до цели */
    var ordersNeeded = s.left > 0 ? Math.ceil(s.left / rate) : 0;
    var daysNeeded = ordersNeeded > 0 ? Math.ceil(ordersNeeded / perDay) : 0;
    var finish = daysNeeded > 0 ? new Date(today().getTime() + daysNeeded * 864e5) : today();

    /* что будет к выбранной дате */
    var dateStr = /^\d{4}-\d{2}-\d{2}$/.test(state.calcDate || '') ? state.calcDate : '';
    var target = dateStr ? fromISO(dateStr) : new Date(today().getTime() + 30 * 864e5);
    var days = Math.max(0, daysBetween(today(), target));
    var ordersToDate = days * perDay;
    var sumToDate = ordersToDate * rate;
    var overGoal = sumToDate - s.left;
    var dateOrdersForGoal = s.left > 0 ? Math.ceil(s.left / rate) : 0;

    return {
      s: s, rate: rate, perDay: perDay, perDaySum: perDaySum,
      ordersNeeded: ordersNeeded, daysNeeded: daysNeeded, finish: finish,
      dateStr: dateStr, target: target, days: days,
      ordersToDate: ordersToDate, sumToDate: sumToDate, overGoal: overGoal,
      dateOrdersForGoal: dateOrdersForGoal,
      finshOk: finish <= s.deadline,
      monthSum: days > 0 ? perDaySum * 30 : 0
    };
  }

  function viewCalc() {
    var c = calcData();
    var s = c.s;

    var html = '';

    /* HERO: ставка и заказы в день */
    html += '<section class="card calc-hero">' +
      '<div class="calc-head">' +
        '<span class="eyebrow">' + icon('calc') + 'Калькулятор заказов</span>' +
        '<div class="calc-rate"><b id="calcRateVal">' + money(c.rate) + '</b><span>за заказ</span></div>' +
      '</div>' +
      '<div class="form-grid calc-inputs">' +
        '<label class="field"><span>Ставка за заказ, ₽</span>' +
          '<input type="number" id="f-rate" min="1" step="50" inputmode="numeric" value="' + c.rate + '">' +
        '</label>' +
        '<label class="field"><span>Заказов в день</span>' +
          '<input type="number" id="f-perDay" min="1" max="200" step="1" inputmode="numeric" value="' + c.perDay + '">' +
        '</label>' +
      '</div>' +
      '<div class="pills">' +
        '<span class="pill green">' + icon('coins') + 'в день <b>' + money(c.perDaySum) + '</b></span>' +
        '<span class="pill">' + icon('trend') + 'в месяц <b>' + money(c.perDaySum * 30) + '</b></span>' +
        '<span class="pill accent">' + icon('target') + 'цель <b>' + money(s.goal) + '</b></span>' +
      '</div>' +
    '</section>';

    /* KPI по цели */
    html += '<section class="kpis" id="calcKpis">' + calcKpisHTML(c) + '</section>';

    /* Что будет к дате */
    html += '<section class="card">' +
      '<div class="card-head">' +
        '<div><h2>Сколько заработаю к дате</h2><p>Поставь день — покажу сумму и заказы</p></div>' +
      '</div>' +
      '<div class="form-grid" style="max-width:420px">' +
        '<label class="field"><span>Работаю до</span>' +
          '<input type="date" id="f-calcDate" value="' + iso(c.target) + '">' +
        '</label>' +
      '</div>' +
      '<div class="calc-out" id="calcOut">' + calcOutHTML(c) + '</div>' +
    '</section>';

    /* Пример */
    html += '<section class="card">' +
      '<div class="card-head"><div><h2>Как это посчитано</h2><p>Простая арифметика</p></div></div>' +
      '<div class="set-note calc-note">' +
        'Один заказ — <b>' + money(c.rate) + '</b>. За день выходит <b>' + c.perDay + ' × ' +
        money(c.rate) + ' = ' + money(c.perDaySum) + '</b>.<br>' +
        'До цели <b>' + money(s.left) + '</b> нужно <b>' + c.ordersNeeded + '</b> ' +
        plural(c.ordersNeeded, 'заказ', 'заказа', 'заказов') + ' — это <b>' + c.daysNeeded + '</b> ' +
        plural(c.daysNeeded, 'день', 'дня', 'дней') + ' работы.<br>' +
        'Если работать в дуо, друг забирает <b>' + money(state.cut) + '</b> за смену — ' +
        'тогда в день тебе останется примерно <b>' +
        money(Math.max(0, c.perDaySum - (state.mode === 'duo' ? num(state.cut) : 0))) + '</b>.' +
      '</div>' +
    '</section>';

    return html;
  }

  function calcKpisHTML(c) {
    return kpiCard('package', 't-orange', 'Заказов до цели',
        String(c.ordersNeeded), 'по ' + money(c.rate) + ' за штуку') +
      kpiCard('clock', 't-cyan', 'Дней работы',
        String(c.daysNeeded), 'по ' + c.perDay + ' ' + plural(c.perDay, 'заказу', 'заказа', 'заказов') + ' в день') +
      kpiCard('calendar', 't-green', 'Дата финиша',
        c.daysNeeded > 0 ? humanDate(iso(c.finish)) : 'Готово',
        c.daysNeeded > 0
          ? (c.finshOk ? 'успеваешь к дедлайну' : 'позже дедлайна ' + humanDate(state.deadline))
          : 'цель уже закрыта', true) +
      kpiCard('wallet', 't-violet', 'Заработаешь за день',
        money(c.perDaySum), c.perDay + ' ' + plural(c.perDay, 'заказ', 'заказа', 'заказов') + ' × ' + money(c.rate), true);
  }

  function calcOutHTML(c) {
    var rows = [
      { icon: 'package', label: 'Заказов за ' + c.days + ' ' + plural(c.days, 'день', 'дня', 'дней'), val: String(c.ordersToDate) },
      { icon: 'wallet', label: 'Заработаешь', val: money(c.sumToDate), tone: 'ok' },
      { icon: 'target', label: c.overGoal >= 0 ? 'Сверх цели' : 'Не хватит до цели',
        val: money(Math.abs(c.overGoal)), tone: c.overGoal >= 0 ? 'ok' : 'bad' }
    ];

    var status = c.overGoal >= 0
      ? 'Цель закрыта и ещё ' + money(c.overGoal) + ' сверху'
      : 'До цели не хватает ' + money(-c.overGoal);

    return '<div class="calc-rows">' + rows.map(function (r) {
      return '<div class="calc-row">' +
        '<span class="calc-row-ico">' + icon(r.icon) + '</span>' +
        '<span class="calc-row-label">' + r.label + '</span>' +
        '<b class="' + (r.tone === 'ok' ? 'ok-t' : r.tone === 'bad' ? 'bad-t' : '') + '">' + r.val + '</b>' +
      '</div>';
    }).join('') + '</div>' +
    '<div class="calc-status ' + (c.overGoal >= 0 ? 'good' : 'warn') + '">' + status + '</div>';
  }

  function kpiCard(ico, tone, label, val, sub, small) {
    return '<article class="kpi">' +
      '<div class="kpi-top"><span class="kpi-ico ' + tone + '">' + icon(ico) + '</span></div>' +
      '<div class="kpi-label">' + esc(label) + '</div>' +
      '<div class="kpi-val' + (small ? ' small' : '') + '">' + val + '</div>' +
      '<div class="kpi-sub">' + sub + '</div>' +
    '</article>';
  }

  function refreshCalc() {
    var c = calcData();
    var out = $('#calcOut');
    if (out) out.innerHTML = calcOutHTML(c);
    var kp = $('#calcKpis');
    if (kp) kp.innerHTML = calcKpisHTML(c);
    var rateEl = $('#calcRateVal');
    if (rateEl) rateEl.textContent = money(c.rate);
  }

  /* ============================================================
     РЕНДЕР: НАСТРОЙКИ
     ============================================================ */
  function viewSettings() {
    var s = stats();
    var theme = getTheme();

    var html = '<div class="set-grid">';

    /* цель и суммы */
    html += '<section class="card">' +
      '<div class="card-head"><div><h2>Цель и суммы</h2><p>Сколько копим и к какому сроку</p></div></div>' +
      '<div class="form-grid">' +
        field('goal', 'Цель, ₽', 'number', state.goal, '120000') +
        field('start', 'Уже накоплено, ₽', 'number', state.start, '0') +
        field('deadline', 'Дедлайн', 'date', state.deadline, '') +
        '<div class="field"><span>Смен в неделю</span>' +
          '<select id="f-shiftsPerWeek">' + [1,2,3,4,5,6,7].map(function (n) {
            return '<option value="' + n + '"' + (num(state.shiftsPerWeek) === n ? ' selected' : '') + '>' + n + ' ' + plural(n, 'смена', 'смены', 'смен') + '</option>';
          }).join('') + '</select>' +
          '<small>Нужно для расчёта нормы и прогноза</small>' +
        '</div>' +
      '</div>' +
      '<div class="set-note">' +
        'Осталось накопить: <b class="hl">' + money(s.left) + '</b><br>' +
        'Норма за смену: <b>' + money(s.norm) + '</b> · смен осталось: <b>' + s.shiftsLeft + '</b>' +
      '</div>' +
    '</section>';

    /* дуо */
    html += '<section class="card">' +
      '<div class="card-head"><div><h2>Дуо и доли</h2><p>Сколько друг забирает с каждой смены</p></div></div>' +
      '<div class="field" style="margin-bottom:12px"><span>Режим по умолчанию</span>' +
        '<div class="seg" data-seg="mode">' +
          '<button type="button" data-val="duo"' + (state.mode === 'duo' ? ' class="on"' : '') + '>Дуо</button>' +
          '<button type="button" data-val="solo"' + (state.mode === 'solo' ? ' class="on"' : '') + '>Соло</button>' +
        '</div>' +
      '</div>' +
      '<div class="field" style="margin-bottom:12px"><span>Друг забирает</span>' +
        '<div class="seg" data-seg="cutType">' +
          '<button type="button" data-val="first"' + (state.cutType === 'first' ? ' class="on"' : '') + '>Первые ₽</button>' +
          '<button type="button" data-val="percent"' + (state.cutType === 'percent' ? ' class="on"' : '') + '>Процент</button>' +
        '</div>' +
      '</div>' +
      '<div class="form-grid">' +
        (state.cutType === 'percent'
          ? field('cutPercent', 'Процент другу, %', 'number', state.cutPercent, '50')
          : field('cut', 'Сумма другу, ₽', 'number', state.cut, '2500')) +
        '<div class="field"><span>Пример</span>' +
          '<div class="set-note" style="margin:0;padding:10px 12px">' +
            'Смена ' + money(3000) + ' →<br>тебе <b class="hl">' + money(3000 - cutFromSettings(3000)) + '</b>, другу ' + money(cutFromSettings(3000)) +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="set-note">Каждая запись хранит свою долю — если поменяешь настройку, старые смены не пересчитаются.</div>' +
    '</section>';

    /* оформление */
    html += '<section class="card">' +
      '<div class="card-head"><div><h2>Оформление</h2><p>Тема интерфейса</p></div></div>' +
      '<div class="field"><span>Тема</span>' +
        '<div class="seg" data-seg="theme">' +
          '<button type="button" data-val="auto"' + (theme === 'auto' ? ' class="on"' : '') + '>Авто</button>' +
          '<button type="button" data-val="dark"' + (theme === 'dark' ? ' class="on"' : '') + '>Тёмная</button>' +
          '<button type="button" data-val="light"' + (theme === 'light' ? ' class="on"' : '') + '>Светлая</button>' +
        '</div>' +
      '</div>' +
      '<div class="set-note">Тема «Авто» подстраивается под настройки устройства.</div>' +
    '</section>';

    /* данные */
    html += '<section class="card">' +
      '<div class="card-head"><div><h2>Данные</h2><p>Резервная копия и сброс</p></div></div>' +
      '<div class="data-row">' + icon('journal') + '<span>Записей в журнале</span><b style="margin-left:auto">' + s.n + '</b></div>' +
      '<div class="data-row">' + icon('wallet') + '<span>Накоплено всего</span><b style="margin-left:auto">' + money(s.saved) + '</b></div>' +
      '<div class="data-row">' + icon('monitor') + '<span>Хранилище</span><b style="margin-left:auto">' + (storageOk() ? 'локально, в браузере' : 'недоступно') + '</b></div>' +
      '<div class="set-actions">' +
        '<button class="btn" data-act="export">' + icon('download') + 'Экспорт JSON</button>' +
        '<button class="btn" data-act="csv">' + icon('table') + 'Экспорт CSV</button>' +
        '<button class="btn" data-act="print">' + icon('printer') + 'Отчёт на печать</button>' +
        '<button class="btn" data-act="import">' + icon('upload') + 'Импорт</button>' +
        '<button class="btn danger" data-act="reset">' + icon('refresh') + 'Сбросить всё</button>' +
      '</div>' +
    '</section>';

    html += '</div>';
    return html;
  }

  function field(id, label, type, value, ph) {
    return '<label class="field"><span>' + esc(label) + '</span>' +
      '<input type="' + type + '" id="f-' + id + '" value="' + esc(value) + '"' +
      (type === 'number' ? ' inputmode="numeric" min="0" step="any"' : '') +
      (ph ? ' placeholder="' + esc(ph) + '"' : '') + '>' +
    '</label>';
  }

  /* ============================================================
     РЕНДЕР ОБОЛОЧКИ
     ============================================================ */
  var TITLES = {
    dash: ['Обзор', 'Прогресс, смены и прогноз'],
    journal: ['Журнал', 'Все собранные средства'],
    calendar: ['Календарь', 'Смены по дням'],
    calc: ['Калькулятор', 'Сколько заказов и когда финиш'],
    settings: ['Настройки', 'Цель, суммы и доли']
  };

  function render() {
    var view = $('#view');
    var s = stats();

    $('#pageTitle').textContent = TITLES[ui.view][0];
    $('#pageSub').textContent = TITLES[ui.view][1];

    $$('.nav-item').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-view') === ui.view);
    });

    $('#navCount').textContent = s.n;
    $('#sideLeft').textContent = money(s.left);
    $('#sidePct').textContent = Math.round(s.pct) + '%';
    $('#sideBar').style.width = s.pct.toFixed(1) + '%';

    if (ui.view === 'journal') view.innerHTML = viewJournal();
    else if (ui.view === 'calendar') view.innerHTML = viewCalendar();
    else if (ui.view === 'calc') view.innerHTML = viewCalc();
    else if (ui.view === 'settings') view.innerHTML = viewSettings();
    else view.innerHTML = viewDash();

    if (ui.view === 'journal') {
      var inp = $('#jSearch');
      if (inp) {
        inp.addEventListener('input', function () {
          ui.query = inp.value;
          refreshJournalList();
        });
      }
      var sortSel = $('#jSort');
      if (sortSel) {
        sortSel.addEventListener('change', function () {
          ui.sort = sortSel.value;
          refreshJournalList();
        });
      }
    }

    bindEntries();
  }

  function bindEntries() {
    $$('[data-entry]').forEach(function (row) {
      row.addEventListener('click', function (ev) {
        if (ev.target.closest('[data-edit],[data-del],[data-dup]')) return;
        openEntry(row.getAttribute('data-entry'));
      });
    });
  }

  /* ============================================================
     МОДАЛКА ЗАПИСИ
     ============================================================ */
  var modalRoot = $('#modalRoot');
  var editing = null;

  function openEntry(idOrDate) {
    var existing = null;
    if (idOrDate) {
      existing = state.entries.filter(function (e) { return e.id === idOrDate; })[0] || null;
    }
    editing = existing ? existing.id : null;

    var date = existing ? existing.date : (typeof idOrDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(idOrDate) ? idOrDate : iso(today()));
    var total = existing ? existing.total : '';
    var mode = existing ? existing.mode : (state.mode === 'solo' ? 'solo' : 'duo');
    var cut = existing ? existing.cut : '';

    var d = fromISO(date);

    modalRoot.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="mTitle">' +
      '<div class="modal-head">' +
        '<div><h3 id="mTitle">' + (existing ? 'Изменить смену' : 'Новая смена') + '</h3>' +
        '<p>' + WEEKDAYS_FULL[d.getDay()] + ', ' + humanDate(date) + '</p></div>' +
        '<button class="icon-btn" data-close aria-label="Закрыть">' + icon('x') + '</button>' +
      '</div>' +

      '<div class="field"><span>Заработано</span>' +
        '<div class="amount-input"><input type="text" inputmode="decimal" id="mTotal" placeholder="0" value="' + (total === '' ? '' : nf.format(total)) + '"><em>₽</em></div>' +
        '<div class="quick">' + [1500, 2000, 2500, 3000, 3500, 4000, 5000].map(function (v) {
          return '<button type="button" data-quick="' + v + '">' + nf.format(v) + '</button>';
        }).join('') + '</div>' +
      '</div>' +

      '<div class="form-grid">' +
        '<label class="field"><span>Дата</span><input type="date" id="mDate" value="' + esc(date) + '"></label>' +
        '<div class="field"><span>Режим</span>' +
          '<div class="seg" data-seg="mMode">' +
            '<button type="button" data-val="duo"' + (mode === 'duo' ? ' class="on"' : '') + '>Дуо</button>' +
            '<button type="button" data-val="solo"' + (mode === 'solo' ? ' class="on"' : '') + '>Соло</button>' +
          '</div>' +
        '</div>' +
      '</div>' +

      '<div class="field" id="mCutWrap"' + (mode === 'solo' ? ' style="display:none"' : '') + '>' +
        '<span>Друг забирает, ₽</span>' +
        '<input type="text" inputmode="numeric" id="mCut" value="' + (cut === '' ? '' : nf.format(cut)) + '" placeholder="' + nf.format(state.cut) + '">' +
      '</div>' +

      '<div class="field"><span>Комментарий</span>' +
        '<input type="text" id="mNote" maxlength="160" placeholder="район, часы, погода…" value="' + esc(existing ? existing.note : '') + '">' +
      '</div>' +

      '<div class="preview" id="mPreview"></div>' +

      '<div class="modal-actions">' +
        '<button class="btn primary" data-save>' + icon('check') + 'Сохранить</button>' +
        (existing ? '<button class="btn danger" data-remove>' + icon('trash') + 'Удалить</button>' : '') +
        '<button class="btn ghost" data-close>Отмена</button>' +
      '</div>' +
    '</div>';

    modalRoot.classList.add('open');
    document.body.style.overflow = 'hidden';

    var totalEl = $('#mTotal'), cutEl = $('#mCut'), noteEl = $('#mNote'), dateEl = $('#mDate');

    function readTotal() { return Math.max(0, Math.round(parseNum(totalEl.value))); }
    function readCut() {
      var raw = cutEl.value.trim();
      if (!raw) return cutFromSettings(readTotal());
      return Math.max(0, Math.round(parseNum(raw)));
    }

    function syncCutDefault() {
      if (mode === 'solo') return;
      if (!cutEl.dataset.touched) cutEl.value = nf.format(cutFromSettings(readTotal()));
    }

    function preview() {
      var t = readTotal();
      var c = mode === 'solo' ? 0 : Math.min(t, readCut());
      var mine = Math.max(0, t - c);
      var left = Math.max(0, num(state.goal) - (num(state.start) + state.entries.reduce(function (a, e) {
        return a + (e.id === editing ? 0 : mineOf(e));
      }, 0)));
      var after = Math.max(0, left - mine);
      $('#mPreview').innerHTML =
        '<div class="row total"><span>Всего за смену</span><b>' + money(t) + '</b></div>' +
        (mode === 'duo' ? '<div class="row friend"><span>Другу</span><b>' + money(c) + '</b></div>' : '') +
        '<div class="row mine"><span>Тебе</span><b>' + money(mine) + '</b></div>' +
        '<div class="row left"><span>Осталось до цели</span><b>' + money(after) + '</b></div>';
    }

    totalEl.addEventListener('input', function () {
      var v = parseNum(totalEl.value);
      totalEl.value = v ? nf.format(v) : '';
      syncCutDefault();
      preview();
    });
    cutEl.addEventListener('input', function () {
      cutEl.dataset.touched = '1';
      var v = parseNum(cutEl.value);
      cutEl.value = v ? nf.format(v) : '';
      preview();
    });
    noteEl.addEventListener('input', preview);
    dateEl.addEventListener('change', preview);

    $$('[data-quick]', modalRoot).forEach(function (b) {
      b.addEventListener('click', function () {
        totalEl.value = nf.format(+b.getAttribute('data-quick'));
        syncCutDefault();
        preview();
      });
    });

    $$('[data-seg="mMode"] button', modalRoot).forEach(function (b) {
      b.addEventListener('click', function () {
        mode = b.getAttribute('data-val');
        $$('[data-seg="mMode"] button', modalRoot).forEach(function (x) { x.classList.toggle('on', x === b); });
        $('#mCutWrap').style.display = mode === 'solo' ? 'none' : '';
        if (mode === 'duo') { cutEl.dataset.touched = ''; syncCutDefault(); }
        preview();
      });
    });

    $$('[data-close]', modalRoot).forEach(function (b) { b.addEventListener('click', closeModal); });
    modalRoot.addEventListener('mousedown', function (ev) {
      if (ev.target === modalRoot) closeModal();
    });

    $('[data-save]', modalRoot).addEventListener('click', function () {
      var t = readTotal();
      if (!t) { toast('Введи сумму за смену'); totalEl.focus(); return; }
      var c = mode === 'solo' ? 0 : Math.min(t, readCut());
      var data = normalizeEntry({
        id: editing || uid(),
        date: dateEl.value || iso(today()),
        total: t,
        mode: mode,
        cut: c,
        note: noteEl.value.trim()
      });

      if (editing) {
        state.entries = state.entries.map(function (e) { return e.id === editing ? data : e; });
      } else {
        state.entries.push(data);
      }
      save();
      closeModal();
      render();
      toast(editing ? 'Смена обновлена' : 'Записано · тебе ' + money(mineOf(data)));
    });

    var rm = $('[data-remove]', modalRoot);
    if (rm) rm.addEventListener('click', function () {
      removeEntry(editing);
      closeModal();
    });

    preview();
    setTimeout(function () { totalEl.focus(); }, 80);
  }

  function parseNum(v) {
    var s = String(v == null ? '' : v).replace(/[^\d,.\-]/g, '').replace(',', '.');
    var n = parseFloat(s);
    return isFinite(n) ? n : 0;
  }

  function closeModal() {
    modalRoot.classList.remove('open');
    modalRoot.innerHTML = '';
    document.body.style.overflow = '';
    editing = null;
  }

  function removeEntry(id) {
    var idx = state.entries.findIndex(function (e) { return e.id === id; });
    if (idx < 0) return;
    var removed = state.entries[idx];
    state.entries.splice(idx, 1);
    save();
    render();
    toast('Запись удалена', {
      label: 'Отменить',
      run: function () {
        state.entries.push(removed);
        save();
        render();
        toast('Восстановлено');
      }
    });
  }

  /* повторить смену сегодняшним днём */
  function duplicateEntry(id) {
    var src = state.entries.filter(function (e) { return e.id === id; })[0];
    if (!src) return;
    var copy = normalizeEntry({
      id: uid(),
      date: iso(today()),
      total: src.total,
      mode: src.mode,
      cut: src.cut,
      note: src.note
    });
    state.entries.push(copy);
    save();
    render();
    toast('Смена повторена · тебе ' + money(mineOf(copy)));
  }

  /* ============================================================
     ТЕМА
     ============================================================ */
  function getTheme() {
    try { return localStorage.getItem(THEME_KEY) || 'auto'; } catch (e) { return 'auto'; }
  }

  function applyTheme(pref) {
    var resolved = pref;
    if (pref === 'auto') {
      resolved = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    }
    document.documentElement.setAttribute('data-theme', resolved);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', resolved === 'light' ? '#f5f2ec' : '#07080b');
    var btn = $('#themeBtn');
    if (btn) btn.innerHTML = icon(resolved === 'light' ? 'moon' : 'sun');
    try { localStorage.setItem(THEME_KEY, pref); } catch (e) { /* ignore */ }
  }

  /* ============================================================
     ЭКСПОРТ / ИМПОРТ
     ============================================================ */
  function exportJSON() {
    var payload = {
      app: 'kugoo-tracking',
      version: 2,
      exportedAt: new Date().toISOString(),
      goal: state.goal,
      deadline: state.deadline,
      start: state.start,
      mode: state.mode,
      cutType: state.cutType,
      cut: state.cut,
      cutPercent: state.cutPercent,
      shiftsPerWeek: state.shiftsPerWeek,
      entries: state.entries
    };
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'kugoo-' + iso(today()) + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1500);
    toast('Файл выгружен');
  }

  /* CSV для Excel: BOM + точка с запятой */
  function exportCSV() {
    var s = stats();
    var rows = [
      ['Дата', 'Всего за смену', 'Другу', 'Тебе', 'Режим', 'Комментарий'],
      ['', '', '', '', '', ''],
      ['Итого', s.duoTotal, s.friendTotal, s.mineTotal, '', ''],
      ['Цель', s.goal, 'Осталось', s.left, '', '']
    ];
    var body = s.list.slice().sort(function (a, b) { return a.date < b.date ? -1 : 1; }).map(function (e) {
      return [e.date, num(e.total), friendOf(e), mineOf(e), e.mode === 'solo' ? 'соло' : 'дуо', e.note || ''];
    });

    var all = rows.slice(0, 1).concat(body).concat(rows.slice(1));
    var csv = '\uFEFF' + all.map(function (r) {
      return r.map(function (c) {
        return '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"';
      }).join(';');
    }).join('\r\n');

    download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'kugoo-' + iso(today()) + '.csv');
    toast('CSV выгружен · ' + s.n + ' ' + plural(s.n, 'запись', 'записи', 'записей'));
  }

  function download(blob, name) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1500);
  }

  /* отчёт для печати / PDF */
  function printReport() {
    var s = stats();
    var box = $('#printReport');
    if (!box) {
      box = document.createElement('div');
      box.id = 'printReport';
      box.className = 'print-only';
      document.body.appendChild(box);
    }
    box.innerHTML =
      '<h1>Kugoo · отчёт о накоплениях</h1>' +
      '<p class="pr-date">Сформирован ' + humanDate(iso(today())) + '</p>' +
      '<table class="pr-table">' +
        '<tr><td>Цель</td><td>' + money(s.goal) + '</td></tr>' +
        '<tr><td>Накоплено</td><td>' + money(s.saved) + '</td></tr>' +
        '<tr><td>Осталось</td><td>' + money(s.left) + '</td></tr>' +
        '<tr><td>Прогресс</td><td>' + Math.round(s.pct) + '%</td></tr>' +
        '<tr><td>Дедлайн</td><td>' + humanDate(state.deadline) + '</td></tr>' +
        '<tr><td>Смен всего</td><td>' + s.n + '</td></tr>' +
        '<tr><td>Средний заработок за смену</td><td>' + money(s.avgMine) + '</td></tr>' +
        '<tr><td>Норма за смену</td><td>' + money(s.norm) + '</td></tr>' +
        '<tr><td>Другу отдано</td><td>' + money(s.friendTotal) + '</td></tr>' +
      '</table>' +
      '<h2>Журнал смен</h2>' +
      '<table class="pr-table pr-log">' +
        '<thead><tr><th>Дата</th><th>Всего</th><th>Другу</th><th>Тебе</th><th>Комментарий</th></tr></thead>' +
        '<tbody>' + (s.list.length
          ? s.list.slice().sort(function (a, b) { return a.date < b.date ? -1 : 1; }).map(function (e) {
              return '<tr><td>' + humanDate(e.date) + '</td><td>' + money(e.total) + '</td><td>' +
                money(friendOf(e)) + '</td><td>' + money(mineOf(e)) + '</td><td>' + esc(e.note || '—') + '</td></tr>';
            }).join('')
          : '<tr><td colspan="5">Записей нет</td></tr>') +
        '</tbody>' +
      '</table>';

    document.body.classList.add('printing');
    var cleanup = function () {
      document.body.classList.remove('printing');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    setTimeout(function () {
      window.print();
      setTimeout(cleanup, 1500);
    }, 60);
  }

  function importJSON(file) {
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var o = JSON.parse(String(reader.result));
        if (Array.isArray(o)) o = { entries: o };
        if (!o || (!o.entries && !o.data)) throw new Error('bad');
        if (o.data) {
          var cut = num(o.cut);
          state.entries = Object.keys(o.data).map(function (d) {
            var t = num(o.data[d]);
            return normalizeEntry({ id: uid(), date: d, total: t, mode: 'duo', cut: Math.min(t, cut), note: '' });
          });
        } else {
          state.entries = (o.entries || []).map(normalizeEntry);
        }
        if (o.goal != null) state.goal = Math.max(1, num(o.goal));
        if (o.deadline) state.deadline = o.deadline;
        if (o.start != null) state.start = Math.max(0, num(o.start));
        if (o.mode) state.mode = o.mode === 'solo' ? 'solo' : 'duo';
        if (o.cutType) state.cutType = o.cutType === 'percent' ? 'percent' : 'first';
        if (o.cut != null) state.cut = Math.max(0, num(o.cut));
        if (o.cutPercent != null) state.cutPercent = clamp(num(o.cutPercent), 0, 100);
        if (o.shiftsPerWeek != null) state.shiftsPerWeek = clamp(num(o.shiftsPerWeek) || 2, 1, 7);
        save();
        render();
        toast('Импортировано записей: ' + state.entries.length);
      } catch (e) {
        toast('Не получилось прочитать файл');
      }
    };
    reader.readAsText(file);
  }

  function storageOk() {
    try { localStorage.setItem('__t', '1'); localStorage.removeItem('__t'); return true; } catch (e) { return false; }
  }

  /* сброс: меняем состояние на месте, чтобы не плодить «залипшие» ссылки */
  function resetState() {
    var fresh = JSON.parse(JSON.stringify(DEFAULTS));
    Object.keys(state).forEach(function (k) { if (!(k in fresh)) delete state[k]; });
    Object.keys(fresh).forEach(function (k) { state[k] = fresh[k]; });
    state.entries = [];
  }

  /* ============================================================
     СОБЫТИЯ
     ============================================================ */
  function setView(v) {
    if (!TITLES[v]) v = 'dash';
    ui.view = v;
    closeSidebar();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    render();
  }

  function closeSidebar() {
    $('#sidebar').classList.remove('open');
    $('#scrim').classList.remove('on');
  }

  document.addEventListener('click', function (ev) {
    var t = ev.target;

    var nav = t.closest('[data-view]');
    if (nav) { ev.preventDefault(); setView(nav.getAttribute('data-view')); return; }

    if (t.closest('[data-act="add"]')) { openEntry(null); return; }

    var edit = t.closest('[data-edit]');
    if (edit) { openEntry(edit.getAttribute('data-edit')); return; }

    var del = t.closest('[data-del]');
    if (del) { removeEntry(del.getAttribute('data-del')); return; }

    var day = t.closest('[data-day]');
    if (day) { openDay(day.getAttribute('data-day')); return; }

    var monthBtn = t.closest('[data-month]');
    if (monthBtn) {
      ui.month = monthBtn.getAttribute('data-month');
      $$('.filters [data-month]').forEach(function (b) {
        b.classList.toggle('on', b.getAttribute('data-month') === ui.month);
      });
      refreshJournalList();
      return;
    }

    var dup = t.closest('[data-dup]');
    if (dup) { duplicateEntry(dup.getAttribute('data-dup')); return; }

    var cal = t.closest('[data-cal]');
    if (cal) {
      var act = cal.getAttribute('data-cal');
      if (act === 'prev') ui.calMonth = new Date(ui.calMonth.getFullYear(), ui.calMonth.getMonth() - 1, 1);
      else if (act === 'next') ui.calMonth = new Date(ui.calMonth.getFullYear(), ui.calMonth.getMonth() + 1, 1);
      else ui.calMonth = new Date(today().getFullYear(), today().getMonth(), 1);
      render();
      return;
    }

    var seg = t.closest('.seg button');
    if (seg) {
      var wrap = seg.closest('.seg');
      var key = wrap.getAttribute('data-seg');
      var val = seg.getAttribute('data-val');
      if (key === 'theme') {
        applyTheme(val);
        $$('.seg[data-seg="theme"] button').forEach(function (b) { b.classList.toggle('on', b === seg); });
        return;
      }
      if (key === 'mode') state.mode = val === 'solo' ? 'solo' : 'duo';
      if (key === 'cutType') state.cutType = val === 'percent' ? 'percent' : 'first';
      save();
      render();
      return;
    }

    var actBtn = t.closest('[data-act]');
    if (actBtn) {
      var a = actBtn.getAttribute('data-act');
      if (a === 'export') exportJSON();
      else if (a === 'csv') exportCSV();
      else if (a === 'print') printReport();
      else if (a === 'import') $('#importFile').click();
      else if (a === 'reset') {
        if (confirm('Удалить все записи и настройки? Это нельзя отменить.')) {
          resetState();
          save();
          render();
          toast('Всё сброшено');
        }
      }
    }
  });

  function openDay(key) {
    var same = state.entries.filter(function (e) { return e.date === key; });
    openEntry(same.length ? same[same.length - 1].id : key);
  }

  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape') {
      if (modalRoot.classList.contains('open')) closeModal();
      else closeSidebar();
    }
    if (ev.key === 'Enter' && modalRoot.classList.contains('open')) {
      if (ev.target.tagName === 'INPUT') {
        ev.preventDefault();
        var saveBtn = $('[data-save]', modalRoot);
        if (saveBtn) saveBtn.click();
      }
    }
    if (ev.key === 'n' && !ev.ctrlKey && !ev.metaKey && !modalRoot.classList.contains('open')) {
      var tag = (document.activeElement && document.activeElement.tagName) || '';
      if (tag !== 'INPUT' && tag !== 'TEXTAREA') { ev.preventDefault(); openEntry(null); }
    }
  });

  /* настройки — изменение полей */
  document.addEventListener('change', function (ev) {
    var id = ev.target.id || '';
    if (id.indexOf('f-') !== 0) return;
    var key = id.slice(2);
    var val = ev.target.value;

    if (key === 'goal') state.goal = Math.max(1, Math.round(parseNum(val)));
    else if (key === 'start') state.start = Math.max(0, Math.round(parseNum(val)));
    else if (key === 'deadline') state.deadline = /^\d{4}-\d{2}-\d{2}$/.test(val) ? val : state.deadline;
    else if (key === 'cut') state.cut = Math.max(0, Math.round(parseNum(val)));
    else if (key === 'cutPercent') state.cutPercent = clamp(parseNum(val), 0, 100);
    else if (key === 'shiftsPerWeek') state.shiftsPerWeek = clamp(Math.round(parseNum(val)) || 2, 1, 7);
    else if (key === 'rate') state.rate = Math.max(1, Math.round(parseNum(val)) || 700);
    else if (key === 'perDay') state.perDay = clamp(Math.round(parseNum(val)) || 20, 1, 200);
    else if (key === 'calcDate') state.calcDate = /^\d{4}-\d{2}-\d{2}$/.test(val) ? val : '';
    else return;

    save();
    render();
  });

  /* калькулятор — живой пересчёт без потери фокуса */
  document.addEventListener('input', function (ev) {
    var id = ev.target.id || '';
    if (id !== 'f-rate' && id !== 'f-perDay' && id !== 'f-calcDate') return;
    var val = ev.target.value;
    if (id === 'f-rate') state.rate = Math.max(1, Math.round(parseNum(val)) || 700);
    else if (id === 'f-perDay') state.perDay = clamp(Math.round(parseNum(val)) || 1, 1, 200);
    else state.calcDate = /^\d{4}-\d{2}-\d{2}$/.test(val) ? val : '';
    refreshCalc();
    save();
  });

  /* импорт */
  $('#importFile').addEventListener('change', function (ev) {
    var f = ev.target.files && ev.target.files[0];
    if (f) importJSON(f);
    ev.target.value = '';
  });

  /* меню / сайдбар */
  $('#menuBtn').addEventListener('click', function () {
    $('#sidebar').classList.add('open');
    $('#scrim').classList.add('on');
  });
  $('#scrim').addEventListener('click', closeSidebar);

  /* тема */
  $('#themeBtn').addEventListener('click', function () {
    var cur = document.documentElement.getAttribute('data-theme');
    applyTheme(cur === 'dark' ? 'light' : 'dark');
  });

  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', function () {
    if (getTheme() === 'auto') applyTheme('auto');
  });

  /* PWA install */
  var deferred = null;
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferred = e;
    $('#installBtn').hidden = false;
  });
  $('#installBtn').addEventListener('click', function () {
    if (!deferred) { toast('Меню браузера → «Установить приложение»'); return; }
    deferred.prompt();
    deferred.userChoice.then(function () { deferred = null; $('#installBtn').hidden = true; });
  });

  /* ============================================================
     СТАРТ
     ============================================================ */
  applyTheme(getTheme());
  render();

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    // регистрируем сразу, а не после load: иначе первый визит остаётся без офлайна
    navigator.serviceWorker.register('sw.js').catch(function () { /* офлайн-режим недоступен */ });
  }

  // отладочный доступ
  window.__kugoo = {
    get state() { return state; },
    get ui() { return ui; },
    stats: stats,
    render: render,
    reset: resetState
  };
})();

/* ============================================================
   OZON · смены и заказы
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
  var nf2 = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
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
  /* есть ли в сумме копейки */
  function hasCents(v) { return Math.abs(num(v) - Math.round(num(v))) > 0.004; }

  function money(n) {
    var v = num(n);
    /* копейки показываем, когда они есть: 1 834,09 ₽ */
    if (hasCents(v)) return nf2.format(v) + '\u00A0₽';
    return nf.format(Math.round(v)) + '\u00A0₽';
  }
  /* сумма для CSV и выгрузок: число с копейками, без знака ₽ */
  function csvNum(v) {
    var n2 = num(v);
    if (!n2) return '0';
    if (hasCents(n2)) return String(Math.round(n2 * 100) / 100).replace('.', ',');
    return String(Math.round(n2));
  }

  /* сумма для поля ввода: без знака ₽, копейки только если есть */
  function moneyInput(v) {
    var n2 = num(v);
    if (!n2) return '';
    if (hasCents(n2)) return nf2.format(n2);
    return nf.format(Math.round(n2));
  }
  function moneyShort(n) {
    var v = Math.round(num(n));
    if (Math.abs(v) >= 1000000) return nf1.format(v / 1000000) + ' млн';
    if (Math.abs(v) >= 10000) return Math.round(v / 1000) + ' тыс';
    return nf.format(v);
  }
  function signed(n) {
    var v = num(n);
    var body = hasCents(v) ? nf2.format(Math.abs(v)) : nf.format(Math.round(Math.abs(v)));
    return (v > 0 ? '+' : v < 0 ? '−' : '') + body + '\u00A0₽';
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
    deadline: '2027-02-25',
    start: 0,
    mode: 'duo',
    cutType: 'first',
    cut: 2500,
    cutPercent: 50,
    shiftsPerWeek: 2,
    rate: 700,
    perDay: 20,
    calcDate: '',
    /* план по дням недели: пн..вс — сколько заказов за день */
    plan: [1, 1, 1, 1, 2, 3, 3],
    planOn: false,
    countOrders: true,
    scanPhotos: true,
    autoOcr: true,
    notifyOrders: false,
    /* подсказка «с чего начать» на обзоре — её можно скрыть */
    checklistHidden: false,
    /* смена закрывается сама в 23:59:59, все заказы за день уходят в накопления */
    autoClose: true,
    /* только локально: не ходим в интернет за метро и т.п. */
    localOnly: true,
    /* вид маршрута в Яндекс.Картах: auto / pedestrian / bicycle */
    routeMode: 'auto',
    entries: [],
    orders: [],
    /* снятия из копилки: { id, date, amount, note } — с label «Снято» */
    withdrawals: [],
    /* прибавления: { id, date, amount, from, note } — деньги, которые
       пришли не заказом (чаевые, перевод, возврат). Идут и в копилку,
       и в смену того дня, когда их записали. */
    deposits: []
  };

  /* оплата заказа: да / нет / частично (сколько осталось доплатить).
     Объявлено до load(): он вызывает normalizeOrder при первом чтении. */
  var PAID_STATES = ['no', 'yes', 'partial'];
  var PAID_LABEL = { no: 'не оплачен', yes: 'оплачен', partial: 'не полностью' };

  var state = load();
  var ui = {
    view: 'dash',
    calMonth: new Date(today().getFullYear(), today().getMonth(), 1),
    query: '',
    sort: 'new',
    month: 'all',
    orderQuery: '',
    orderFilter: 'all'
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

        /* Чистка старых дублей: раньше приход за день создавал пустую
           смену, а закрытие смены добавляло рядом вторую — в журнале
           появлялись две строки на один день. Пустые строки убираем,
           если в этот день есть настоящая смена. */
        /* Один день — одна смена. Раньше ручное закрытие и автозакрытие
           могли создать две строки на один день. Склеиваем записи с
           одинаковой датой, режимом и долей: суммы складываются,
           заказы переносят ссылку на общую смену. */
        var shiftMap = {};
        var byDay = {};
        s.entries.forEach(function (e) { (byDay[e.date] = byDay[e.date] || []).push(e); });
        Object.keys(byDay).forEach(function (day) {
          var list = byDay[day];
          if (list.length < 2) return;
          var groups = {};
          list.forEach(function (e) {
            var key = e.mode + '|' + (e.mode === 'solo' ? 0 : e.cut);
            (groups[key] = groups[key] || []).push(e);
          });
          Object.keys(groups).forEach(function (gkey) {
            var arr = groups[gkey];
            if (arr.length < 2) return;
            var keep = arr[0];
            var notes = [];
            arr.forEach(function (e) {
              if (e !== keep) {
                keep.total = num(keep.total) + num(e.total);
                shiftMap[e.id] = keep.id;
              }
              var t = String(e.note || '').trim();
              if (t && notes.indexOf(t) < 0) notes.push(t);
            });
            keep.note = notes.join(' · ').slice(0, 160);
          });
        });
        if (Object.keys(shiftMap).length) {
          var keepIds = {};
          Object.keys(shiftMap).forEach(function (oldId) { keepIds[shiftMap[oldId]] = true; });
          s.entries = s.entries.filter(function (e) {
            return !shiftMap[e.id] || keepIds[e.id];
          });
        }
        if (!Array.isArray(s.orders)) s.orders = [];
        s.orders = s.orders.filter(function (o) { return o && o.id; }).map(normalizeOrder);
        if (Object.keys(shiftMap).length) {
          s.orders.forEach(function (o) {
            if (o.shiftId && shiftMap[o.shiftId]) o.shiftId = shiftMap[o.shiftId];
          });
          /* заметку склеенной смены строим по её заказам */
          s.entries.forEach(function (e) {
            if (!keepIds[e.id]) return;
            var linked = s.orders.filter(function (o) { return o.shiftId === e.id; });
            if (linked.length) {
              e.note = 'Смена · ' + linked.length + ' ' + plural(linked.length, 'заказ', 'заказа', 'заказов') +
                ' № ' + linked.map(function (o) { return o.number || '—'; }).slice(0, 8).join(', ');
            }
          });
          s._migratedShiftMerge = true;
        }

        /* снятия из копилки */
        if (!Array.isArray(s.withdrawals)) s.withdrawals = [];
        s.withdrawals = s.withdrawals
          .filter(function (w) { return w && num(w.amount) > 0; })
          .map(normalizeWithdrawal);

        /* прибавления денег: чаевые, переводы, возвраты */
        if (!Array.isArray(s.deposits)) s.deposits = [];
        s.deposits = s.deposits
          .filter(function (d) { return d && num(d.amount) > 0; })
          .map(normalizeDeposit);

        /* старые чаевые привязываем к заказу по номеру из заметки —
           тогда на карточке видно «чаевые +X», и их можно поправить */
        var depLinked = 0;
        s.deposits.forEach(function (d) {
          if (d.orderId) return;
          if (!/чаев/i.test(d.from || '') || !d.note) return;
          var mm = String(d.note).match(/№\s*([^\s,;]+)/);
          if (!mm) return;
          var ord = s.orders.filter(function (o) { return String(o.number || '') === mm[1]; })[0];
          if (ord) { d.orderId = ord.id; depLinked++; }
        });
        if (depLinked) s._migratedDepositOrder = true;

        /* план по дням недели: ровно 7 чисел */
        if (!Array.isArray(s.plan) || s.plan.length !== 7) s.plan = DEFAULTS.plan.slice();
        s.plan = s.plan.map(function (n) { return clamp(Math.round(num(n)), 0, 50); });

        /* автозакрытие смены включено, если явно не выключили */
        s.autoClose = s.autoClose !== false;
        /* локальный режим включён по умолчанию: из сети ничего не тянем */
        s.localOnly = s.localOnly !== false;
        s.routeMode = ['auto', 'pedestrian', 'bicycle'].indexOf(s.routeMode) > -1 ? s.routeMode : 'auto';

        /* Миграция: раньше дедлайн по умолчанию был 20.10.2027.
           Если пользователь его не менял руками — переносим на 25.02.2027. */
        if (o.deadlineMigrated !== true) {
          if (s.deadline === '2027-10-20') {
            s.deadline = DEFAULTS.deadline;
            s.deadlineMigrated = true;
            saveSoon();
          } else {
            s.deadlineMigrated = true;
          }
        }
        if (s._migratedShiftMerge || s._migratedDepositOrder) {
          delete s._migratedShiftMerge;
          delete s._migratedDepositOrder;
          saveSoon();
        }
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

  /* «в пути» остался только в старых данных — в интерфейсе его нет */
  var ORDER_STATUSES = ['new', 'done'];
  var STATUS_LABEL = { new: 'в работе', done: 'выдан', transit: 'в работе' };

  /* снятие денег из копилки */
  function normalizeWithdrawal(w) {
    return {
      id: w.id || uid(),
      date: /^\d{4}-\d{2}-\d{2}$/.test(w.date) ? w.date : iso(today()),
      amount: Math.max(0, num(w.amount)),
      note: String(w.note || '').slice(0, 120)
    };
  }

  /* прибавление денег: не заказ, а перевод / чаевые / возврат */
  function normalizeDeposit(d) {
    return {
      id: d.id || uid(),
      date: /^\d{4}-\d{2}-\d{2}$/.test(d.date) ? d.date : iso(today()),
      amount: Math.max(0, num(d.amount)),
      from: String(d.from || '').slice(0, 80),
      note: String(d.note || '').slice(0, 120),
      /* если приход — чаевые за конкретный заказ, помним его */
      orderId: String(d.orderId || '').slice(0, 60)
    };
  }

  /* чаевые конкретного заказа (по приходам с orderId) */
  function tipOfOrder(orderId) {
    if (!orderId) return 0;
    var sum = 0;
    (state.deposits || []).forEach(function (d) {
      if (d && d.orderId === orderId) sum += num(d.amount);
    });
    return sum;
  }

  /* сколько прибавлено за конкретный день */
  function depositsOf(dayKey) {
    var sum = 0;
    (state.deposits || []).forEach(function (d) {
      if (d && d.date === dayKey) sum += num(d.amount);
    });
    return sum;
  }

  /* сколько снято за конкретный день */
  function withdrawnOf(dayKey) {
    var sum = 0;
    (state.withdrawals || []).forEach(function (w) {
      if (w && w.date === dayKey) sum += num(w.amount);
    });
    return sum;
  }

  /* Кто «держит» дневные приход и расход: первая запись этого дня.
     Так деньги дня попадают в одну строку, а не дублируются в каждой. */
  function dayOwnerId(dayKey) {
    for (var i = 0; i < state.entries.length; i++) {
      var en = state.entries[i];
      if (en && en.date === dayKey) return en.id;
    }
    return '';
  }

  /* День смены заказа: день, в который его добавили. Дата накладной
     может быть вчерашней (предзаказ) — тогда заказ всё равно идёт
     в сегодняшнюю смену. У старых заказов поля нет — берём дату. */
  function shiftDayOf(o) {
    if (!o) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(o.shiftDay || '')) return o.shiftDay;
    if (/^\d{4}-\d{2}-\d{2}$/.test(o.date || '')) return o.date;
    return '';
  }

  /* сколько за этот день уже выдано, но смена ещё не закрыта */
  function pendingOf(dayKey) {
    if (state.countOrders === false) return 0;
    var sum = 0;
    state.orders.forEach(function (o) {
      if (o && shiftDayOf(o) === dayKey && o.status === 'done' && !o.logged) sum += num(o.amount);
    });
    return sum;
  }

  /* «мои» деньги смены с учётом прибавлений и снятий этого дня.
     Смена — это живой день: пришло 500 ₽ — смена выросла,
     сняли 300 ₽ — смена уменьшилась. В минус уйти можно: день, где
     потратили больше, чем заработали, так и показываем — иначе сумма
     дней перестаёт сходиться с копилкой. Выданные, но ещё не
     закрытые заказы тоже уже деньги этого дня. */
  function mineOfDay(e) {
    if (!e) return 0;
    var mine = mineOf(e);
    if (e.id === dayOwnerId(e.date)) {
      mine += depositsOf(e.date) - withdrawnOf(e.date) + pendingOf(e.date);
    }
    return mine;
  }

  /* сумма заказа для оплаты: итого по накладной, иначе доставка */
  function orderSum(o) {
    if (!o) return 0;
    var t = num(o.total);
    return t > 0 ? t : num(o.amount);
  }

  function normalizeOrder(o) {
    var phones = String(o.phone || '').replace(/[^\d+]/g, '');
    var status = o.status === 'done' || o.done ? 'done' : 'new';
    /* у заказов из старых версий поля оплаты нет — считаем оплаченными,
       иначе после обновления вся история разом станет «долгом» */
    var paid = PAID_STATES.indexOf(o.paid) > -1 ? o.paid : 'yes';
    /* копейки сохраняем: 1 834,09 ₽ — это настоящая сумма из накладной */
    var due = Math.max(0, num(o.due));
    /* «оплачен» и «не оплачен» не держат остаток — он только у частичной оплаты */
    if (paid !== 'partial') due = 0;
    return {
      id: o.id || uid(),
      number: String(o.number || o.orderNumber || '').slice(0, 40),
      date: /^\d{4}-\d{2}-\d{2}$/.test(o.date) ? o.date : iso(today()),
      /* День смены. Обычно совпадает с датой заказа, но накладная может
         быть вчерашней, а добавили её сегодня (предзаказ) — тогда заказ
         считается в сегодняшнюю смену. Пусто — значит «как date». */
      shiftDay: /^\d{4}-\d{2}-\d{2}$/.test(o.shiftDay) ? o.shiftDay : '',
      customer: String(o.customer || '').slice(0, 80),
      phone: phones.slice(0, 20),
      address: String(o.address || '').slice(0, 500),
      metro: String(o.metro || '').slice(0, 60),
      amount: Math.max(0, num(o.amount)),
      total: Math.max(0, num(o.total)),
      paid: paid,
      due: due,
      /* сколько фото было у заказа (подсказка из старых файлов) */
      photosWanted: Math.max(0, Math.round(num(o.photosWanted))),
      note: String(o.note || '').slice(0, 240),
      photos: Array.isArray(o.photos) ? o.photos.filter(function (p) { return typeof p === 'string'; }).slice(0, 12) : [],
      status: status,
      done: status === 'done',
      logged: !!o.logged,
      /* ссылка на смену, в которую вошёл заказ — иначе после перезагрузки
         смена теряет свои заказы */
      shiftId: String(o.shiftId || '').slice(0, 60),
      ocrText: String(o.ocrText || '').slice(0, 4000),
      created: num(o.created) || Date.now(),
      /* время сохранения неизвестно (заказ из старого файла) */
      createdApprox: !!o.createdApprox
    };
  }

  /* сколько ещё должны по заказу */
  function orderDebt(o) {
    if (!o) return 0;
    if (o.paid === 'yes') return 0;
    if (o.paid === 'partial') return Math.max(0, num(o.due));
    return orderSum(o);          // «не оплачен» — должны всю сумму
  }

  function save() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) { /* нет места */ }
    autoSnapshot();
    if (window.KugooSync && window.KugooSync.enabled()) schedulePush();
  }

  /* отложенная запись — нужна во время load(), когда state ещё не присвоен */
  function saveSoon() {
    setTimeout(function () { save(); }, 0);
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

  /* ============================================================
     ПРОГНОЗ: успеваешь ли к дедлайну
     Здесь считаются ВСЕ шаги, и ровно эти же числа показывает
     окно «как считается». Никаких скрытых допущений:
       1. осталось   = цель − накоплено
       2. смен до конца срока = дней до дедлайна × смен в неделю / 7
       3. средний за смену = сумма моих долей / число смен
       4. норма за смену = осталось / смен до конца срока
       5. смен нужно = осталось / средний (округление вверх)
       6. прогноз финиша = сегодня + смен нужно × 7 / смен в неделю дней
       7. успеваешь, если смен нужно ≤ смен до конца срока
     ============================================================ */
  function forecast(base) {
    base = base || {};

    var goal = Math.max(1, base.goal != null ? num(base.goal) : num(state.goal));
    var savedNow = base.saved != null ? num(base.saved) : stats().saved;
    var left = base.left != null ? Math.max(0, num(base.left)) : Math.max(0, goal - savedNow);

    var todayD = today();
    var dl = fromISO(state.deadline);
    var daysLeft = Math.max(0, daysBetween(todayD, dl));

    var pw = clamp(num(state.shiftsPerWeek) || 1, 1, 7);

    /* сколько смен успеешь сделать до дедлайна */
    var shiftsLeft = Math.max(0, Math.floor(daysLeft * pw / 7));

    /* средний заработок за смену — по сменам из журнала */
    var n = base.n != null ? num(base.n) : stats().n;
    var mineTotal = base.mineTotal != null ? num(base.mineTotal) : stats().mineTotal;
    var avg = n > 0 ? mineTotal / n : 0;

    /* сколько нужно зарабатывать за смену, чтобы успеть */
    var needPerShift = shiftsLeft > 0 ? left / shiftsLeft : left;

    /* сколько смен нужно при текущем среднем */
    var shiftsNeeded = left <= 0 ? 0 : (avg > 0 ? Math.ceil(left / avg) : null);

    /* дата финиша: смены раскладываем по календарю с темпом pw в неделю */
    var finishDays = null, finish = null;
    if (left <= 0) {
      finishDays = 0;
      finish = todayD;
    } else if (shiftsNeeded != null) {
      finishDays = Math.ceil(shiftsNeeded * 7 / pw);
      finish = new Date(todayD.getTime() + finishDays * 864e5);
    }

    /* вердикт */
    var verdict;
    if (left <= 0) verdict = 'done';            // цель уже закрыта
    else if (n === 0 || avg <= 0) verdict = 'nodata';  // нет смен — нечего прогнозировать
    else if (daysLeft <= 0) verdict = 'late';   // дедлайн прошёл, а цель не закрыта
    else if (shiftsNeeded <= shiftsLeft) verdict = 'ok';
    else verdict = 'behind';

    /* насколько не хватает */
    var deficitShifts = 0;     // смен не хватает
    var deficitMoney = 0;      // денег не хватает при текущем темпе
    var extraPerShift = 0;     // насколько поднять средний заработок
    if (verdict === 'behind') {
      deficitShifts = shiftsNeeded - shiftsLeft;
      deficitMoney = Math.max(0, Math.round(left - avg * shiftsLeft));
      extraPerShift = Math.max(0, needPerShift - avg);
    }

    /* сколько заработаешь до дедлайна, если темп не изменится */
    var projected = Math.round(avg * shiftsLeft);

    return {
      goal: goal, saved: savedNow, left: left,
      daysLeft: daysLeft, pw: pw, shiftsLeft: shiftsLeft,
      n: n, mineTotal: mineTotal, avg: avg,
      needPerShift: needPerShift, shiftsNeeded: shiftsNeeded,
      finish: finish, finishDays: finishDays, deadline: dl,
      verdict: verdict, deficitShifts: deficitShifts,
      deficitMoney: deficitMoney, extraPerShift: extraPerShift,
      projected: projected
    };
  }

  function stats() {
    /* защита от битых данных: пустые записи не должны ронять весь экран */
    var list = state.entries.filter(Boolean).slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    var earned = num(state.start), duoTotal = 0, friendTotal = 0, best = null, zeros = 0;
    var byDate = {};
    var shiftDay = {};      // день -> сумма смен (только заработок, без приходов/расходов)
    var shiftDates = {};    // даты, где была настоящая смена (total > 0 или есть заметка)

    list.forEach(function (e) {
      var m = mineOf(e);
      earned += m;
      duoTotal += num(e.total);
      friendTotal += friendOf(e);
      if (num(e.total) > 0 || String(e.note || '').trim()) shiftDates[e.date] = true;
      shiftDay[e.date] = (shiftDay[e.date] || 0) + m;
      byDate[e.date] = (byDate[e.date] || 0) + m;
    });

    Object.keys(shiftDay).forEach(function (d) {
      if (!shiftDates[d]) return;
      if (shiftDay[d] <= 0) zeros++;
      if (!best || shiftDay[d] > best.mine) best = { mine: shiftDay[d], date: d };
    });

    /* приходы и снятия — по своим датам; день с одними расходами тоже
       попадает в календарь и в итоги, даже если смены в тот день не было */
    (state.deposits || []).forEach(function (d) {
      if (d && d.date) byDate[d.date] = (byDate[d.date] || 0) + num(d.amount);
    });
    (state.withdrawals || []).forEach(function (w) {
      if (w && w.date) byDate[w.date] = (byDate[w.date] || 0) - num(w.amount);
    });

    /* приходы и снятия за всё время */
    var deposited = 0, withdrawn = 0;
    (state.deposits || []).forEach(function (d) { if (d) deposited += num(d.amount); });
    (state.withdrawals || []).forEach(function (w) { if (w) withdrawn += num(w.amount); });

    /* заказы: выданные сразу идут в накопления,
       но после «закрыть смену» они живут уже в журнале — иначе двойной счёт */
    var entriesSum = earned;                 // только смены, без заказов
    var ordersDoneSum = 0;                   // все выданные за всё время (для витрины)
    var ordersDoneCount = 0, ordersActiveCount = 0;
    var shiftSum = 0, shiftCount = 0;        // выданные, но ещё не в журнале

    state.orders.forEach(function (o) {
      if (!o) return;
      if (o.status === 'done') {
        ordersDoneCount++;
        ordersDoneSum += num(o.amount);
        if (!o.logged) {
          shiftSum += num(o.amount);
          shiftCount++;
          /* выданные, но ещё не сведённые в смену — тоже деньги этого дня */
          var sday = shiftDayOf(o);
          if (state.countOrders !== false && sday) {
            byDate[sday] = (byDate[sday] || 0) + num(o.amount);
          }
        }
      } else {
        ordersActiveCount++;
      }
    });
    if (state.countOrders !== false) earned += shiftSum;

    /* заработано = смены + заказы + приходы; копилка = заработано − снятия.
       В минус копилка не уходит: снять больше, чем есть, нельзя. */
    var gross = earned + deposited;
    var saved = Math.max(0, gross - withdrawn);
    var goal = Math.max(1, num(state.goal));
    var left = Math.max(0, goal - saved);
    var pct = clamp(saved / goal * 100, 0, 100);

    var n = list.length;                 // записей в журнале
    var shiftDays = Object.keys(shiftDates).length;   // смен (дней с заработком)
    var avgMine = shiftDays ? (entriesSum - num(state.start)) / shiftDays : 0;
    var avgDuo = shiftDays ? duoTotal / shiftDays : 0;

    /* все прогнозные числа считает одна функция — чтобы окно
       «как считается» показывало ровно то же самое */
    var f = forecast({
      goal: goal, saved: saved, left: left,
      n: shiftDays, mineTotal: entriesSum - num(state.start)
    });

    var deadline = f.deadline;
    var daysLeft = f.daysLeft;
    var pw = f.pw;
    var shiftsLeft = f.shiftsLeft;
    var norm = f.needPerShift;
    var normDuo = norm + (state.mode === 'duo' ? (state.cutType === 'percent' ? 0 : num(state.cut)) : 0);
    var shiftsNeeded = f.shiftsNeeded == null ? 0 : f.shiftsNeeded;
    var finish = f.finish;
    var onTrack = (f.verdict === 'done' || f.verdict === 'ok') ? true
      : (f.verdict === 'behind' || f.verdict === 'late') ? false
      : null;

    var now = today();
    var monthKey = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
    var monthSum = 0, weekSum = 0, last7 = new Date(now.getTime() - 6 * 864e5);

    var ws = weekStart(now);
    var weekShifts = 0, weekEarned = 0, prevWeekEarned = 0;
    var prevStart = new Date(ws.getTime() - 7 * 864e5);

    /* итоги недели и месяца — из тех же дневных сумм, что видны в журнале */
    Object.keys(byDate).forEach(function (k) {
      var v = byDate[k];
      var d = fromISO(k);
      if (k.slice(0, 7) === monthKey) monthSum += v;
      if (d >= last7 && d <= now) weekSum += v;
      if (d >= ws && d <= now) weekEarned += v;
      else if (d >= prevStart && d < ws) prevWeekEarned += v;
    });

    Object.keys(shiftDates).forEach(function (dk) {
      var d = fromISO(dk);
      if (d >= ws && d <= now) weekShifts++;
    });

    /* серия: сколько последних смен (дней) подряд дали результат */
    var streak = 0;
    var lastShiftDays = Object.keys(shiftDates).sort();
    for (var si = lastShiftDays.length - 1; si >= 0; si--) {
      if ((shiftDay[lastShiftDays[si]] || 0) > 0) streak++;
      else break;
    }

    /* лучшая неделя за всё время */
    var weekMap = {};
    Object.keys(byDate).forEach(function (dk) {
      var k = iso(weekStart(fromISO(dk)));
      weekMap[k] = (weekMap[k] || 0) + byDate[dk];
    });
    var bestWeek = 0, bestWeekKey = null;
    Object.keys(weekMap).forEach(function (k) {
      if (weekMap[k] > bestWeek) { bestWeek = weekMap[k]; bestWeekKey = k; }
    });

    var weekPlan = pw;
    var weekPct = weekPlan > 0 ? clamp(weekShifts / weekPlan * 100, 0, 100) : 0;

    return {
      list: list, byDate: byDate, saved: saved, goal: goal, left: left, pct: pct,
      gross: gross, withdrawn: withdrawn, withdrawals: state.withdrawals || [],
      deposits: state.deposits || [], deposited: deposited,
      entriesSum: entriesSum, ordersDoneSum: ordersDoneSum,
      ordersDoneCount: ordersDoneCount, ordersActiveCount: ordersActiveCount,
      shiftSum: shiftSum, shiftCount: shiftCount,
      duoTotal: duoTotal, friendTotal: friendTotal, mineTotal: entriesSum - num(state.start),
      n: n, zeros: zeros, best: best,
      daysLeft: daysLeft, shiftsLeft: shiftsLeft, norm: norm, normDuo: normDuo,
      avgMine: avgMine, avgDuo: avgDuo, shiftsNeeded: shiftsNeeded,
      finish: finish, onTrack: onTrack, deadline: deadline,
      /* полный разбор прогноза — для окна «как считается» */
      forecast: f,
      monthSum: monthSum, weekSum: weekSum,
      weekShifts: weekShifts, weekEarned: weekEarned, weekPlan: weekPlan,
      weekPct: weekPct, prevWeekEarned: prevWeekEarned,
      shiftDays: shiftDays, shiftDates: shiftDates, shiftDay: shiftDay,
      streak: streak, bestWeek: bestWeek, bestWeekKey: bestWeekKey,
      hasEntryToday: !!state.entries.some(function (e) { return e.date === iso(now); })
    };
  }

  /* ============================================================
     «КАК СЧИТАЕТСЯ»
     Каждое число в приложении можно раскрыть: откуда оно взялось.
     Шаги строятся из тех же самых значений, что и на экране,
     поэтому объяснение всегда совпадает с цифрой.
     ============================================================ */

  function fmtN(n) { return nf.format(Math.round(num(n))); }
  function fmtM(n) { return money(n); }
  function fmtPct(n) { return Math.round(num(n) * 10) / 10 + '%'; }

  function step(label, formula, value) {
    return { label: label, formula: formula, value: value };
  }

  /* собираем объяснение по ключу метрики */
  function explainData(key) {
    var s = stats();
    var f = s.forecast;
    var st = state;
    var pw = f.pw;

    function ratio(a, b) { return b > 0 ? a / b : 0; }

    if (key === 'saved') {
      var inJournal = s.entriesSum;
      var fromOrders = s.shiftSum;
      return {
        title: 'Накоплено',
        intro: 'Сколько денег уже отложено к цели.',
        steps: [
          step('Смены в журнале', 'сумма твоих долей по всем сменам', fmtM(inJournal - num(st.start))),
          step('Начальная сумма', 'что было отложено до приложения', fmtM(num(st.start))),
          step('Закрытые заказы', 'выданы, но ещё не вошли в смену', fmtM(fromOrders)),
          step('Приходы', 'чаевые, переводы, возвраты (раздел «Расходы»)', '+' + fmtM(s.deposited)),
          step('Снятия из копилки', 'то, что ты забрал (раздел «Расходы»)', '−' + fmtM(s.withdrawn)),
          step('Итого накоплено', fmtN(inJournal - num(st.start)) + ' + ' + fmtN(num(st.start)) +
            ' + ' + fmtN(fromOrders) + ' + ' + fmtN(s.deposited) + ' − ' + fmtN(s.withdrawn), fmtM(s.saved))
        ],
        result: { label: 'Накоплено', value: fmtM(s.saved) },
        note: 'Снятие не уводит в минус: если забрать больше, чем накоплено, накопленное станет 0.'
      };
    }

    if (key === 'left') {
      return {
        title: 'Осталось накопить',
        intro: 'Сколько ещё нужно отложить, чтобы закрыть цель.',
        steps: [
          step('Цель', 'из настроек', fmtM(f.goal)),
          step('Уже накоплено', 'смены + закрытые заказы − снятия', fmtM(f.saved)),
          step('Осталось', fmtN(f.goal) + ' − ' + fmtN(f.saved), fmtM(f.left))
        ],
        result: { label: 'Осталось накопить', value: fmtM(f.left) },
        note: f.left <= 0 ? 'Цель уже закрыта — можно поставить новую в настройках.' : ''
      };
    }

    if (key === 'pct') {
      return {
        title: 'Прогресс к цели',
        intro: 'Какая часть пути уже пройдена.',
        steps: [
          step('Накоплено', 'текущая сумма', fmtM(f.saved)),
          step('Цель', 'из настроек', fmtM(f.goal)),
          step('Прогресс', fmtN(f.saved) + ' / ' + fmtN(f.goal) + ' × 100', Math.round(f.saved / f.goal * 100) + '%')
        ],
        result: { label: 'Пройдено пути', value: Math.round(f.saved / f.goal * 100) + '%' },
        note: 'Кольцо на главной показывает этот же процент.'
      };
    }

    if (key === 'avg') {
      return {
        title: 'Средний заработок за смену',
        intro: 'Сколько в среднем остаётся тебе за одну смену.',
        steps: [
          step('Смен в журнале', 'дни со сменами', fmtN(f.n)),
          step('Сумма твоих долей', 'по всем сменам', fmtM(f.mineTotal)),
          step('Средний', fmtN(f.mineTotal) + ' / ' + fmtN(f.n), fmtM(f.avg))
        ],
        result: { label: 'Средний за смену', value: fmtM(f.avg) },
        note: 'Считаются только смены из журнала. Заказы, закрытые сегодня, но ещё не сведённые в смену, в средний не входят — они прибавятся, когда закроешь смену.'
      };
    }

    if (key === 'norm') {
      return {
        title: 'Норма за смену',
        intro: 'Сколько нужно делать за смену, чтобы успеть ровно к дедлайну.',
        steps: [
          step('Осталось накопить', 'цель минус накоплено', fmtM(f.left)),
          step('Смен до дедлайна', f.daysLeft + ' дн × ' + pw + ' смен в неделю / 7', fmtN(f.shiftsLeft)),
          step('Норма', fmtN(f.left) + ' / ' + fmtN(f.shiftsLeft), fmtM(f.needPerShift))
        ],
        result: { label: 'Нужно за смену', value: fmtM(f.needPerShift) },
        note: 'Это средний минимум. Если делать больше — закроешь цель раньше дедлайна.'
      };
    }

    if (key === 'shiftsLeft') {
      return {
        title: 'Смен осталось',
        intro: 'Сколько смен ты успеешь сделать до дедлайна.',
        steps: [
          step('Сегодня', humanDate(iso(today())), ''),
          step('Дедлайн', humanDate(st.deadline), fmtN(f.daysLeft) + ' дн'),
          step('Смен в неделю', 'из настроек', String(pw)),
          step('Смен осталось', fmtN(f.daysLeft) + ' × ' + pw + ' / 7', fmtN(f.shiftsLeft))
        ],
        result: { label: 'Смен до дедлайна', value: fmtN(f.shiftsLeft) },
        note: 'Поменять «смен в неделю» можно в настройках — от этого зависят норма и прогноз.'
      };
    }

    if (key === 'finish') {
      if (f.left <= 0) {
        return {
          title: 'Прогноз финиша',
          intro: 'Цель уже закрыта.',
          steps: [step('Накоплено', 'больше или равно цели', fmtM(f.saved))],
          result: { label: 'Финиш', value: 'сегодня' },
          note: 'Можно поставить новую цель в настройках.'
        };
      }
      if (f.verdict === 'nodata') {
        return {
          title: 'Прогноз финиша',
          intro: 'Пока не по чему прогнозировать.',
          steps: [step('Смен в журнале', 'нужна хотя бы одна', fmtN(f.n))],
          result: { label: 'Прогноз', value: '—' },
          note: 'Добавь первую смену — и появится прогноз.'
        };
      }
      return {
        title: 'Прогноз финиша',
        intro: 'Когда закроешь цель, если средний заработок не изменится.',
        steps: [
          step('Осталось накопить', 'цель минус накоплено', fmtM(f.left)),
          step('Средний за смену', 'по журналу смен', fmtM(f.avg)),
          step('Смен нужно', fmtN(f.left) + ' / ' + fmtN(f.avg) + ' (вверх)', fmtN(f.shiftsNeeded)),
          step('Дней нужно', fmtN(f.shiftsNeeded) + ' × 7 / ' + pw, fmtN(f.finishDays)),
          step('Финиш', 'сегодня + ' + fmtN(f.finishDays) + ' дн', humanDate(iso(f.finish)))
        ],
        result: { label: 'Прогноз финиша', value: humanDate(iso(f.finish)) },
        note: 'Дедлайн — ' + humanDate(st.deadline) + '. ' +
          (f.verdict === 'ok'
            ? 'Прогноз раньше дедлайна — успеваешь.'
            : 'Прогноз позже дедлайна — не успеваешь на ' + fmtN(f.deficitShifts) + ' смен.')
      };
    }

    if (key === 'onTrack') {
      if (f.verdict === 'done') {
        return {
          title: 'Успеваешь к дедлайну?',
          intro: 'Цель уже закрыта — успел.',
          steps: [step('Накоплено', 'цель достигнута', fmtM(f.saved))],
          result: { label: 'Результат', value: 'успеваешь' },
          note: ''
        };
      }
      if (f.verdict === 'nodata') {
        return {
          title: 'Успеваешь к дедлайну?',
          intro: 'Недостаточно данных для ответа.',
          steps: [step('Смен в журнале', 'нужна хотя бы одна', fmtN(f.n))],
          result: { label: 'Результат', value: 'не знаю' },
          note: 'Добавь смену — появится точный ответ.'
        };
      }
      var ok = f.verdict === 'ok';
      var steps = [
        step('Дедлайн', humanDate(st.deadline), fmtN(f.daysLeft) + ' дн'),
        step('Смен успеешь', fmtN(f.daysLeft) + ' × ' + pw + ' / 7', fmtN(f.shiftsLeft)),
        step('Смен нужно', fmtN(f.left) + ' / ' + fmtN(f.avg) + ' (вверх)', fmtN(f.shiftsNeeded)),
        step('Сравнение', fmtN(f.shiftsNeeded) + (ok ? ' ≤ ' : ' > ') + fmtN(f.shiftsLeft),
          ok ? 'успеваешь' : 'не успеваешь')
      ];
      if (!ok) {
        steps.push(step('Не хватает смен', fmtN(f.shiftsNeeded) + ' − ' + fmtN(f.shiftsLeft), fmtN(f.deficitShifts)));
        steps.push(step('Не хватает денег', 'при текущем темпе', fmtM(f.deficitMoney)));
        steps.push(step('Нужно за смену', fmtM(f.needPerShift) + ' вместо ' + fmtM(f.avg),
          '+' + fmtM(f.extraPerShift)));
      }
      return {
        title: 'Успеваешь к дедлайну?',
        intro: 'Сравниваем, сколько смен нужно, и сколько ты успеешь сделать до дедлайна.',
        steps: steps,
        result: { label: 'Результат', value: ok ? 'успеваешь' : 'не успеваешь', bad: !ok },
        note: ok
          ? 'При среднем ' + fmtM(f.avg) + ' за смену цель закроется примерно ' + humanDate(iso(f.finish)) + ' — раньше дедлайна.'
          : 'Чтобы успеть, нужно поднять средний заработок за смену до ' + fmtM(f.needPerShift) + ' (сейчас ' + fmtM(f.avg) + ').'
      };
    }

    if (key === 'ordersDone') {
      return {
        title: 'Заказы закрыли',
        intro: 'Сколько заказов ты уже выдал и сколько они принесли.',
        steps: [
          step('Закрытых заказов', 'из всех заказов', s.ordersDoneCount + ' из ' + (s.ordersDoneCount + s.ordersActiveCount)),
          step('Сумма доставки', 'по закрытым заказам', fmtM(s.ordersDoneSum)),
          step('Ещё не в смене', 'закрыты, но смена не закрыта', fmtM(s.shiftSum))
        ],
        result: { label: 'Заработано на заказах', value: fmtM(s.ordersDoneSum) },
        note: 'Заказ считается закрытым, когда ты нажал «Закрыть заказ». Сумма идёт в накопления сразу.'
      };
    }

    if (key === 'friend') {
      var cutMode = st.cutType === 'percent'
        ? 'процент от смены (' + num(st.cutPercent) + '%)'
        : 'фиксированная сумма (' + fmtM(st.cut) + ')';
      return {
        title: 'Друг забрал',
        intro: 'Сколько из общего заработка ушло другу в режиме «Дуо».',
        steps: [
          step('Общий заработок', 'сумма всех смен вдвоём', fmtM(s.duoTotal)),
          step('Твоя доля', 'что осталось тебе', fmtM(s.mineTotal)),
          step('Друг забрал', fmtN(s.duoTotal) + ' − ' + fmtN(s.mineTotal), fmtM(s.friendTotal)),
          step('Как делите', 'из настроек', cutMode)
        ],
        result: { label: 'Друг забрал', value: fmtM(s.friendTotal) },
        note: st.mode === 'solo'
          ? 'Сейчас режим «Соло» — друг ничего не забирает.'
          : 'В режиме «Дуо» друг забирает ' + cutMode + '.'
      };
    }

    if (key === 'best') {
      return {
        title: 'Лучшая смена',
        intro: 'Самая удачная смена по твоей доле.',
        steps: [
          step('Как считаем', 'максимум твоей доли среди смен', ''),
          step('Смен просмотрено', 'все смены в журнале', fmtN(f.n)),
          step('Лучшая', s.best ? humanDate(s.best.date) : 'ещё нет данных', s.best ? fmtM(s.best.mine) : '—')
        ],
        result: { label: 'Лучшая смена', value: s.best ? fmtM(s.best.mine) : '—' },
        note: 'Сравниваются только твои доли — то, что осталось после вычета другу.'
      };
    }

    if (key === 'week') {
      var ws = weekStart(today());
      var we = new Date(ws.getTime() + 6 * 864e5);
      var weekAvg = s.weekShifts > 0 ? s.weekEarned / s.weekShifts : 0;
      return {
        title: 'Эта неделя',
        intro: 'Смены с понедельника по сегодня.',
        steps: [
          step('Неделя', 'Пн–Вс', humanDate(iso(ws)).replace(' ' + ws.getFullYear(), '') + ' — ' + humanDate(iso(we))),
          step('Смен сделано', 'из плана в настройках', s.weekShifts + ' из ' + s.weekPlan),
          step('Заработано', 'твоя доля за неделю', fmtM(s.weekEarned)),
          step('Среднее за смену', fmtN(s.weekEarned) + ' / ' + fmtN(s.weekShifts), fmtM(weekAvg))
        ],
        result: { label: 'Заработано за неделю', value: fmtM(s.weekEarned) },
        note: 'План «смен в неделю» меняется в настройках. Прошлая неделя: ' + fmtM(s.prevWeekEarned) + '.'
      };
    }

    if (key === 'streak') {
      return {
        title: 'Серия',
        intro: 'Сколько смен подряд ты не уходишь с нулём.',
        steps: [
          step('Как считаем', 'идём с последней смены назад, пока доля больше 0', ''),
          step('Смен подряд с результатом', 'сейчас', fmtN(s.streak)),
          step('Всего смен', 'в журнале', fmtN(f.n))
        ],
        result: { label: 'Серия', value: fmtN(s.streak) },
        note: s.zeros ? 'Нулевых смен за всё время: ' + s.zeros + '.' : 'Нулевых смен нет — отличный темп.'
      };
    }

    if (key === 'plan') {
      var days = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
      var planSteps = (st.plan || []).map(function (n2, i) {
        return step(days[i], n2 + ' × ' + fmtM(st.rate), fmtM(num(n2) * num(st.rate)));
      });
      var totalOrders = (st.plan || []).reduce(function (a, x) { return a + num(x); }, 0);
      return {
        title: 'План по дням недели',
        intro: 'Сколько заказов в какой день ты планируешь.',
        steps: planSteps.concat([
          step('Заказов в неделю', 'сумма по дням', fmtN(totalOrders)),
          step('Доход в неделю', fmtN(totalOrders) + ' × ' + fmtM(st.rate), fmtM(totalOrders * num(st.rate)))
        ]),
        result: { label: 'План на неделю', value: fmtM(totalOrders * num(st.rate)) },
        note: 'Ставка за заказ — ' + fmtM(st.rate) + '. Меняется в настройках.'
      };
    }

    if (key === 'debt') {
      var parts = state.orders.map(function (o) {
        var d = orderDebt(o);
        return d > 0 ? { o: o, d: d } : null;
      }).filter(Boolean);
      var debtSteps = parts.slice(0, 8).map(function (x) {
        return step('Заказ ' + (x.o.number ? '№ ' + x.o.number : '—'),
          x.o.paid === 'partial' ? 'не полностью оплачен' : 'не оплачен',
          fmtM(x.d));
      });
      if (!debtSteps.length) debtSteps = [step('Долгов нет', 'все заказы оплачены', fmtM(0))];
      return {
        title: 'Долги клиентов',
        intro: 'Сколько денег тебе ещё должны по заказам.',
        steps: debtSteps,
        result: { label: 'Должны', value: fmtM(totalDebt()) },
        note: '«Не оплачен» — должны всю сумму заказа. «Не полностью» — только остаток. «Оплачен» — 0.'
      };
    }

    if (key === 'goal') {
      return {
        title: 'Цель',
        intro: 'Сумма, которую ты копишь.',
        steps: [
          step('Цель', 'из настроек', fmtM(f.goal)),
          step('Дедлайн', 'к какой дате', humanDate(st.deadline)),
          step('Дней осталось', 'до дедлайна', fmtN(f.daysLeft))
        ],
        result: { label: 'Цель', value: fmtM(f.goal) },
        note: 'Цель и дедлайн меняются в настройках.'
      };
    }

    if (key === 'calcOrders' || key === 'calcDays' || key === 'calcFinish' || key === 'calcDay') {
      var c = calcData();
      var rateTxt = fmtM(c.rate);
      var perDayTxt = fmtM(c.perDaySum);

      if (key === 'calcDay') {
        return {
          title: 'Заработаешь за день',
          intro: 'Сколько выходит за один день работы.',
          steps: [
            step('Ставка за заказ', 'из калькулятора', rateTxt),
            step('Заказов в день', 'из калькулятора', String(c.perDay)),
            step('За день', c.perDay + ' × ' + rateTxt, perDayTxt)
          ],
          result: { label: 'За день', value: perDayTxt },
          note: 'В дуо друг забирает ' + fmtM(st.cut) + ' за смену — тебе останется меньше.'
        };
      }
      if (key === 'calcOrders') {
        return {
          title: 'Заказов до цели',
          intro: 'Сколько заказов осталось сделать.',
          steps: [
            step('Осталось накопить', 'цель минус накоплено', fmtM(c.s.left)),
            step('Ставка за заказ', 'из калькулятора', rateTxt),
            step('Заказов нужно', fmtN(c.s.left) + ' / ' + fmtN(c.rate) + ' (вверх)', String(c.ordersNeeded))
          ],
          result: { label: 'Заказов до цели', value: String(c.ordersNeeded) },
          note: 'Считается по ставке за заказ, без учёта чаевых.'
        };
      }
      if (key === 'calcDays') {
        return {
          title: 'Дней работы',
          intro: 'Сколько дней придётся работать.',
          steps: [
            step('Заказов до цели', 'осталось / ставка', String(c.ordersNeeded)),
            step('Заказов в день', 'из калькулятора', String(c.perDay)),
            step('Дней нужно', fmtN(c.ordersNeeded) + ' / ' + fmtN(c.perDay) + ' (вверх)', String(c.daysNeeded))
          ],
          result: { label: 'Дней работы', value: String(c.daysNeeded) },
          note: 'Если работать без выходных по ' + c.perDay + ' ' +
            plural(c.perDay, 'заказу', 'заказа', 'заказов') + ' в день.'
        };
      }
      return {
        title: 'Дата финиша',
        intro: 'Когда закроешь цель при этом темпе.',
        steps: [
          step('Дней работы', 'из калькулятора', String(c.daysNeeded)),
          step('Сегодня', '', humanDate(iso(today()))),
          step('Финиш', 'сегодня + ' + fmtN(c.daysNeeded) + ' дн',
            c.daysNeeded > 0 ? humanDate(iso(c.finish)) : 'цель уже закрыта'),
          step('Дедлайн', 'из настроек', humanDate(st.deadline))
        ],
        result: { label: 'Финиш', value: c.daysNeeded > 0 ? humanDate(iso(c.finish)) : 'Готово', bad: !c.finshOk && c.daysNeeded > 0 },
        note: c.daysNeeded > 0
          ? (c.finshOk
              ? 'Успеваешь к дедлайну.'
              : 'Позже дедлайна — нужно больше заказов в день или выше ставка.')
          : 'Цель уже закрыта.'
      };
    }

    if (key === 'ordersNeed') {
      var rate = Math.max(1, num(st.rate) || 700);
      var need = Math.ceil(s.left / rate);
      return {
        title: 'Заказов до цели',
        intro: 'Сколько заказов осталось развезти, чтобы закрыть цель.',
        steps: [
          step('Осталось накопить', 'цель минус накопленное', fmtM(s.left)),
          step('Ставка за заказ', 'из настроек', fmtM(rate)),
          step('Делёж', 'остаток ÷ ставка', fmtN(s.left) + ' ÷ ' + fmtN(rate)),
          step('Округляем вверх', 'половину заказа не считаем', String(need))
        ],
        result: { label: 'Заказов', value: String(need) },
        note: 'Если работаешь вдвоём, до тебя доходит не вся ставка — тогда ориентируйся на «Осталось накопить».'
      };
    }

    return null;
  }

  function openExplain(key) {
    var d = explainData(key);
    if (!d) return;

    var stepsHTML = d.steps.map(function (st) {
      return '<div class="calc-row">' +
        '<span class="calc-label">' + esc(st.label) + '</span>' +
        (st.formula ? '<span class="calc-formula">' + esc(st.formula) + '</span>' : '') +
        (st.value ? '<b class="calc-val">' + esc(st.value) + '</b>' : '') +
      '</div>';
    }).join('');

    modalRoot.innerHTML = '<div class="modal explain-modal" role="dialog" aria-modal="true" aria-labelledby="expTitle">' +
      '<div class="modal-head">' +
        '<div><h3 id="expTitle">Как считается</h3><p>' + esc(d.title) + '</p></div>' +
        '<button class="icon-btn" data-close aria-label="Закрыть">' + icon('x') + '</button>' +
      '</div>' +
      (d.intro ? '<div class="exp-intro">' + esc(d.intro) + '</div>' : '') +
      '<div class="calc-list">' + stepsHTML + '</div>' +
      '<div class="calc-result' + (d.result.bad ? ' bad' : '') + '">' +
        '<span>' + esc(d.result.label) + '</span>' +
        '<b>' + esc(d.result.value) + '</b>' +
      '</div>' +
      (d.note ? '<div class="set-note">' + d.note + '</div>' : '') +
      '<div class="modal-actions">' +
        '<button class="btn primary" data-close>Понятно</button>' +
      '</div>' +
    '</div>';

    modalRoot.classList.add('open');
    document.body.style.overflow = 'hidden';

    /* окно обязано закрываться: крестик, «Понятно», клик по фону и Esc.
       Слушатели вешаем один раз на сам контейнер, а не на каждое открытие. */
    function onExplainKey(e) {
      if (e.key !== 'Escape') return;
      closeExplain();
    }
    function closeExplain() {
      document.removeEventListener('keydown', onExplainKey);
      modalRoot.classList.remove('open');
      modalRoot.innerHTML = '';
      document.body.style.overflow = '';
    }
    window.__closeExplain = closeExplain;

    $$('[data-close]', modalRoot).forEach(function (b) {
      b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); closeExplain(); });
    });
    modalRoot.addEventListener('click', function onBackdrop(e) {
      if (e.target !== modalRoot) return;
      modalRoot.removeEventListener('click', onBackdrop);
      closeExplain();
    });
    document.addEventListener('keydown', onExplainKey);
  }

  /* маленькая кнопка «как считается» */
  function infoBtn(key, title) {
    return '<button type="button" class="info-btn" data-info="' + esc(key) + '" ' +
      'aria-label="Как считается" title="' + esc(title || 'Как это считается') + '">' +
      icon('info') + '</button>';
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

  /* ---------- кастомное подтверждение вместо окна браузера ---------- */
  function ask(opts) {
    return new Promise(function (resolve) {
      var old = $('#askRoot');
      if (old) old.remove();

      var root = document.createElement('div');
      root.id = 'askRoot';
      root.className = 'ask-root';
      root.innerHTML =
        '<div class="ask-card" role="dialog" aria-modal="true">' +
          '<div class="ask-ico ' + (opts.danger ? 'danger' : '') + '">' +
            icon(opts.icon || (opts.danger ? 'alert' : 'check')) +
          '</div>' +
          '<h3>' + esc(opts.title || 'Подтвердить') + '</h3>' +
          (opts.text ? '<p>' + esc(opts.text) + '</p>' : '') +
          '<div class="ask-actions">' +
            '<button type="button" class="btn ghost" data-ask="no">' +
              esc(opts.cancel || 'Отмена') + '</button>' +
            '<button type="button" class="btn ' + (opts.danger ? 'danger' : 'primary') + '" data-ask="yes">' +
              esc(opts.ok || 'Да') + '</button>' +
          '</div>' +
        '</div>';

      document.body.appendChild(root);
      requestAnimationFrame(function () { root.classList.add('on'); });

      function done(v) {
        root.classList.remove('on');
        setTimeout(function () { root.remove(); }, 180);
        resolve(v);
      }

      root.addEventListener('click', function (e) {
        if (e.target === root) { done(false); return; }
        var b = e.target.closest('[data-ask]');
        if (!b) return;
        done(b.getAttribute('data-ask') === 'yes');
      });

      document.addEventListener('keydown', function esc2(e) {
        if (e.key === 'Escape') { document.removeEventListener('keydown', esc2); done(false); }
      });
    });
  }

  /* ============================================================
     ПАКЕТНАЯ ЗАГРУЗКА НАКЛАДНЫХ
     Пользователь выбирает сразу несколько фото (галерея/файлы),
     каждое распознаётся и превращается в отдельный заказ.
     Всё происходит на устройстве, без сервера.
     ============================================================ */
  var batchRunning = false;
  var batchCancel = false;

  function batchScoreParsed(p) {
    if (!p) return 0;
    var sc = 0;
    if (p.number) sc += 2;
    if (p.date) sc += 1;
    if (num(p.total) > 0) sc += 2;
    if (p.deliveryFound && num(p.amount) > 0) sc += 1;
    if (p.phone) sc += 1;
    if (p.customer) sc += 2;
    if (p.address && p.address.length > 5) sc += 3;
    return sc;
  }

  /* Оценка одного прохода OCR: чем больше полей и чем они надёжнее,
     тем выше. Нужна только для ранней остановки и выбора текста. */
  function invoiceOcrScore(p) {
    if (!p) return 0;
    var sc = 0;
    if (p.number) sc += /^\d{4,8}$/.test(p.number) ? 2 : 1;
    if (p.date) sc += 1;
    if (num(p.total) > 0) sc += 3;
    if (p.deliveryFound && num(p.amount) > 0) sc += 3;
    if (p.phone) sc += 2;
    var A = window.KugooAddr;
    var nm = p.customer ? (A && A.cleanPersonName ? A.cleanPersonName(p.customer) : p.customer) : '';
    if (nm) sc += 2;
    if (p.address && p.address.length > 5 && /\d/.test(p.address) && /[А-Яа-яЁё]{3,}/.test(p.address)) sc += 3;
    return sc;
  }

  /* ============================================================
     РАСПОЗНАВАНИЕ НАКЛАДНОЙ В НЕСКОЛЬКО ПРОХОДОВ
     Разные фото по-разному читаются после разной подготовки:
       • классика (серое + контраст) — ровные сканы;
       • адаптивный порог — фото с экрана/бликами;
       • без подготовки — бледные и мятые листы;
       • поворот 90/180/270 — снимки «боком» и вверх ногами.
     Все результаты собираются в один: номер/адрес/имя/сумма берутся
     из того прохода, где поле прочитано лучше всего.
     ============================================================ */
  function runInvoiceOcr(file, scanBlob, rate, onProgress) {
    rate = Math.round(rate) || 700;
    var prepC = (window.KugooScan && window.KugooScan.ocrPrepClassic) || null;
    var prepA = (window.KugooScan && window.KugooScan.ocrPrep) || null;
    var initial = [];
    if (prepC && prepA) {
      initial.push({ src: file, prep: prepC });       // ровный скан
      initial.push({ src: file, prep: prepA });       // фото с экрана
      initial.push({ src: scanBlob, prep: prepC });   // после «сканирования»
      initial.push({ src: scanBlob, prep: null });    // бледный/мятый лист
      initial.push({ src: file, prep: null });        // оригинал
    } else {
      initial.push({ src: file, prep: null });
    }

    var cands = [];
    var stopped = false;

    function notify(m, passIdx) {
      if (!onProgress || !m) return;
      if (m.status === 'loading tesseract core') onProgress('Загружаю OCR (один раз)…', 25);
      else if (m.status === 'initializing tesseract') onProgress('Готовлю распознавание…', 30);
      else if (m.status === 'loading language traineddata') onProgress('Загружаю русский язык…', 35);
      else if (m.status === 'recognizing text') {
        var pct = 40 + Math.round((m.progress || 0) * 45);
        onProgress((passIdx ? 'Уточняю распознавание… ' : 'Распознаю текст… ') + pct + '%', pct);
      }
    }

    function runList(list) {
      var chain = Promise.resolve();
      list.forEach(function (pass, idx) {
        chain = chain.then(function () {
          if (stopped) return;
          var ready;
          if (pass.rotate && window.KugooScan && window.KugooScan.rotate) {
            ready = window.KugooScan.rotate(pass.src, pass.rotate).then(function (b) {
              return pass.prep ? pass.prep(b, 1400).catch(function () { return b; }) : b;
            });
          } else {
            ready = pass.prep
              ? pass.prep(pass.src, 1400).catch(function () { return pass.src; })
              : Promise.resolve(pass.src);
          }
          return ready.then(function (img) {
            return window.KugooOcr.recognize(img, function (m) { notify(m, idx); });
          }).then(function (res) {
            var parsed = window.KugooOcr.parse(res.text, rate);
            var sc = invoiceOcrScore(parsed);
            cands.push({ parsed: parsed, text: res.text, score: sc });
            /* Останавливаемся, только когда прочитано всё важное:
               если в накладной есть доставка, нужен проход, где найдена
               её сумма; иначе легко получить 700 вместо 800/1000. */
            var bigTotal = num(parsed.total) > rate * 1.5;
            var goodAddr = parsed.address && parsed.address.length > 15 &&
              /[А-Яа-яЁё]{3,}/.test(parsed.address) && /\d/.test(parsed.address);
            var goodName = !!(parsed.customer && window.KugooAddr && window.KugooAddr.cleanPersonName && window.KugooAddr.cleanPersonName(parsed.customer));
            if (sc >= 14 && goodAddr && goodName && (parsed.deliveryFound || !bigTotal)) stopped = true;
          }).catch(function () { /* один проход не удался — пробуем следующий */ });
        });
      });
      return chain;
    }

    return runList(initial).then(function () {
      var bestScore = 0;
      cands.forEach(function (c) { if (c.score > bestScore) bestScore = c.score; });
      /* поворот: только если обычные проходы почти ничего не прочитали */
      if (!stopped && bestScore < 8 && window.KugooScan && window.KugooScan.rotate) {
        return runList([
          { src: file, prep: null, rotate: 270 },
          { src: file, prep: null, rotate: 90 },
          { src: file, prep: null, rotate: 180 }
        ]);
      }
    }).then(function () {
      if (!cands.length) {
        return { parsed: window.KugooOcr.parse('', rate), text: '', score: 0, passes: 0 };
      }
      var sorted = cands.slice().sort(function (a, b) { return b.score - a.score; });
      var top = sorted[0];
      var merged = window.KugooOcr.merge ? window.KugooOcr.merge(cands, rate) : top.parsed;
      return { parsed: merged, text: merged.text || top.text, score: top.score, passes: cands.length };
    });
  }

  /* номер из накладной: без хвостов вроде «, ДО 10:05» */
  function batchCleanNumber(v) {
    var t = String(v || '').trim();
    if (!t) return '';
    var m = t.match(/^[0-9][0-9A-Za-zА-Яа-яЁё\-\/]{1,39}/);
    if (m) return m[0];
    if (t.length <= 24 && !/\s/.test(t)) return t;
    return '';
  }

  /* локальное определение метро: из текста адреса или прошлых заказов */
  function batchGuessMetro(address) {
    var a = String(address || '');
    if (!a) return '';
    if (window.KugooMetro && window.KugooMetro.fromAddress) {
      var r = window.KugooMetro.fromAddress(a);
      if (r && r.name) return r.name;
    } else if (window.KugooMetro && window.KugooMetro.fromText) {
      var r0 = window.KugooMetro.fromText(a);
      if (r0 && r0.name) return r0.name;
    }
    function na(x) {
      return String(x || '').toLowerCase().replace(/[.,;]/g, ' ').replace(/\s+/g, ' ').trim();
    }
    var key = na(a);
    if (key.length < 6) return '';
    var hit = state.orders.filter(function (o) { return o.metro && na(o.address) === key; })[0];
    if (hit) return hit.metro;
    var pref = key.slice(0, 14);
    var near = state.orders.filter(function (o) {
      return o.metro && na(o.address).indexOf(pref) === 0;
    })[0];
    return near ? near.metro : '';
  }

  function batchReadInvoice(file, onProgress) {
    var useScan = state.scanPhotos !== false;
    var useOcr = state.autoOcr !== false;
    var scanP = useScan && window.KugooScan
      ? window.KugooScan.enhance(file).catch(function () { return null; })
      : Promise.resolve(null);
    return scanP.then(function (scan) {
      var blob = scan ? scan.blob : file;
      if (!useOcr || !window.KugooOcr) {
        return { blob: blob, scan: scan, text: '', parsed: null };
      }
      return runInvoiceOcr(file, blob, num(state.rate) || 700, onProgress).then(function (r) {
        return { blob: blob, scan: scan, text: r.text || '', parsed: r.parsed || null };
      });
    });
  }

  function batchRowHTML(idx, text, stateCls) {
    return '<div class="batch-item ' + stateCls + '" data-batch-row="' + idx + '">' +
      '<span class="bi-ico">' + (stateCls === 'ok' ? icon('check') : stateCls === 'skip' ? icon('x') : stateCls === 'fail' ? icon('alert') : icon('image')) + '</span>' +
      '<span class="bi-text">' + esc(text) + '</span>' +
    '</div>';
  }

  function batchOpenPanel(total) {
    modalRoot.innerHTML = '<div class="modal batch-modal" role="dialog" aria-modal="true" aria-labelledby="batchTitle">' +
      '<div class="modal-head">' +
        '<div><h3 id="batchTitle">Загрузка накладных</h3>' +
        '<p id="batchSub">Обрабатываю 0 из ' + total + '</p></div>' +
        '<button type="button" class="icon-btn" data-batch-stop aria-label="Остановить">' + icon('x') + '</button>' +
      '</div>' +
      '<div class="batch-progress"><span id="batchBar" style="width:0%"></span></div>' +
      '<div class="batch-current" id="batchCurrent">Готовлю…</div>' +
      '<div class="batch-list" id="batchList"></div>' +
      '<div class="modal-actions">' +
        '<button type="button" class="btn ghost" data-batch-stop>Остановить</button>' +
      '</div>' +
    '</div>';
    modalRoot.classList.add('open');
    document.body.style.overflow = 'hidden';
    $$('[data-batch-stop]', modalRoot).forEach(function (b) {
      b.addEventListener('click', function () {
        batchCancel = true;
        var c = $('#batchCurrent');
        if (c) c.textContent = 'Останавливаю после текущего фото…';
      });
    });
  }

  function batchSetProgress(done, total, label, pct) {
    var sub = $('#batchSub');
    if (sub) sub.textContent = 'Обрабатываю ' + Math.min(done + 1, total) + ' из ' + total;
    var cur = $('#batchCurrent');
    if (cur) cur.textContent = label;
    var bar = $('#batchBar');
    if (bar) bar.style.width = Math.max(0, Math.min(100, done / Math.max(1, total) * 100 + (pct || 0) / Math.max(1, total))) + '%';
  }

  function batchFinish(results, total) {
    batchRunning = false;
    var added = results.filter(function (r) { return r.status === 'added'; });
    var dup = results.filter(function (r) { return r.status === 'duplicate'; });
    var bad = results.filter(function (r) { return r.status === 'error'; });
    var need = added.filter(function (r) { return r.check; });

    var html = '<div class="modal batch-modal" role="dialog" aria-modal="true" aria-labelledby="batchTitle">' +
      '<div class="modal-head">' +
        '<div><h3 id="batchTitle">Готово</h3>' +
        '<p>Добавлено ' + added.length + ' из ' + total + (dup.length ? ' · пропущено дублей ' + dup.length : '') +
          (bad.length ? ' · ошибок ' + bad.length : '') + '</p></div>' +
        '<button type="button" class="icon-btn" data-batch-close aria-label="Закрыть">' + icon('x') + '</button>' +
      '</div>' +
      '<div class="batch-list">' +
        results.map(function (r) {
          var label = r.status === 'added'
            ? ('№ ' + (r.number || 'без номера') + ' · ' + (r.customer || 'без имени') + ' · ' + money(r.total || r.amount || 0) +
                (r.check ? ' · проверьте' : ''))
            : r.status === 'duplicate'
              ? ('№ ' + r.number + ' — уже есть, пропущен')
              : ('Не удалось: ' + r.fileName);
          return batchRowHTML(0, label, r.status === 'added' ? (r.check ? 'skip' : 'ok') : r.status === 'duplicate' ? 'skip' : 'fail');
        }).join('') +
      '</div>' +
      (need.length ? '<div class="set-note">' + icon('alert') + ' У ' + need.length + ' накладных распознано мало данных — проверь номер, сумму и адрес в заказах.</div>' : '') +
      '<div class="modal-actions">' +
        '<button type="button" class="btn primary" data-batch-open>' + icon('package') + 'Открыть заказы</button>' +
        '<button type="button" class="btn ghost" data-batch-close>Закрыть</button>' +
      '</div>' +
    '</div>';
    modalRoot.innerHTML = html;

    $$('[data-batch-close]', modalRoot).forEach(function (b) { b.addEventListener('click', closeModal); });
    var openBtn = $('[data-batch-open]', modalRoot);
    if (openBtn) openBtn.addEventListener('click', function () {
      closeModal();
      ui.view = 'orders';
      ui.orderFilter = 'all';
      ui.orderQuery = '';
      render();
      toast('Накладные добавлены в заказы');
    });
  }

  function batchProcessOne(file, idx, total) {
    batchSetProgress(idx, total, file.name || ('фото ' + (idx + 1)), 0);
    return batchReadInvoice(file, function (label, pct) {
      batchSetProgress(idx, total, label, pct || 0);
    }).then(function (r) {
      var parsed = r.parsed || {};
      var fromAddr = splitBuyer(parsed.address || '');
      var cleanName = cleanPersonName(parsed.customer) || fromAddr.name;
      var cleanAddr = cleanAddress(parsed.address);
      var phoneVal = parsed.phone || fromAddr.phone;
      var invoiceTotal = num(parsed.total) || 0;
      var rate = Math.round(num(state.rate) || 700);
      var deliveryRaw = num(parsed.amount);
      /* доставка — только разумная сумма из строки «Доставка»;
         70 вместо 700, огромная сумма или итог вместо доставки — ошибка OCR */
      var deliveryAmount = (deliveryRaw > 0 && deliveryRaw >= rate * 0.4 &&
        deliveryRaw <= rate * 2.5 &&
        !(invoiceTotal > rate * 1.5 && deliveryRaw >= invoiceTotal - 0.01) &&
        (!invoiceTotal || deliveryRaw <= invoiceTotal + 0.01)) ? deliveryRaw : rate;
      var number = batchCleanNumber(parsed.number);
      var date = parsed.date || iso(today());

      /* если такой номер уже есть — не плодим дубль */
      if (number && state.orders.some(function (o) {
        return String(o.number || '').toLowerCase() === number.toLowerCase();
      })) {
        return { status: 'duplicate', number: number, fileName: file.name || 'фото' };
      }

      var orderId = 'o' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      return window.KugooPhotos.save(r.blob, { order: orderId }, {
        prepared: !!r.scan,
        width: r.scan ? r.scan.width : 0,
        height: r.scan ? r.scan.height : 0,
        scan: false
      }).then(function (rec) {
        var sparse = batchScoreParsed(parsed) < 5;
        var order = normalizeOrder({
          id: orderId,
          number: number,
          date: date,
          shiftDay: iso(today()),
          customer: cleanName,
          phone: phoneVal,
          address: cleanAddr,
          metro: batchGuessMetro(cleanAddr),
          amount: deliveryAmount,
          total: invoiceTotal,
          paid: 'no',
          due: 0,
          note: sparse ? 'Проверить накладную' : '',
          photos: [rec.id],
          status: 'new',
          ocrText: r.text || '',
          created: Date.now()
        });
        state.orders.push(order);
        save();
        return {
          status: 'added', number: number, customer: cleanName,
          total: invoiceTotal, amount: deliveryAmount,
          check: sparse || !number,
          fileName: file.name || 'фото'
        };
      });
    }).catch(function (err) {
      return { status: 'error', fileName: file.name || 'фото', error: err && err.message };
    });
  }

  function handleBatchFiles(fileList) {
    if (batchRunning) { toast('Загрузка уже идёт'); return; }
    if (!window.KugooPhotos || !window.KugooPhotos.available) {
      toast('Браузер не поддерживает хранение фото');
      return;
    }
    var files = Array.prototype.slice.call(fileList || []).filter(function (f) {
      return /^image\//.test(f.type || '');
    }).slice(0, 50);
    if (!files.length) { toast('Выбери фото накладных'); return; }

    batchRunning = true;
    batchCancel = false;
    batchOpenPanel(files.length);

    var results = [];
    var chain = Promise.resolve();
    files.forEach(function (file, idx) {
      chain = chain.then(function () {
        if (batchCancel) {
          results.push({ status: 'error', fileName: file.name || 'фото', error: 'остановлено' });
          return;
        }
        return batchProcessOne(file, idx, files.length).then(function (res) {
          results.push(res);
          var list = $('#batchList');
          if (list) {
            var label = res.status === 'added'
              ? ('№ ' + (res.number || 'без номера') + ' · ' + (res.customer || 'без имени') + ' · ' + money(res.total || res.amount || 0))
              : res.status === 'duplicate' ? ('№ ' + res.number + ' — уже есть') : ('Не удалось: ' + res.fileName);
            list.insertAdjacentHTML('beforeend', batchRowHTML(idx, label, res.status === 'added' ? 'ok' : res.status === 'duplicate' ? 'skip' : 'fail'));
            var cur = $('#batchCurrent');
            if (cur) cur.scrollIntoView && cur.scrollIntoView({ block: 'nearest' });
          }
        });
      });
    });

    chain.then(function () {
      render();
      batchFinish(results, files.length);
    });
  }

  function startBatchUpload() {
    if (batchRunning) { toast('Загрузка уже идёт'); return; }
    var input = $('#batchInput');
    if (!input) {
      input = document.createElement('input');
      input.type = 'file';
      input.id = 'batchInput';
      input.accept = 'image/*';
      input.multiple = true;
      input.hidden = true;
      input.style.display = 'none';
      document.body.appendChild(input);
      input.addEventListener('change', function () {
        var list = Array.prototype.slice.call(input.files || []);
        input.value = '';
        handleBatchFiles(list);
      });
    }
    input.click();
  }

  /* ---------- выбор: новую смену или новый заказ ---------- */
  function openCreateChooser(presetDate) {
    var date = presetDate || iso(today());
    var hasDay = state.entries.some(function (e) { return e.date === date; });

    var sheet = openSheet(
      '<div class="quick-head"><b>Что добавить?</b>' +
        '<button type="button" class="icon-btn" data-sheetclose aria-label="Закрыть">' + icon('x') + '</button>' +
      '</div>' +
      '<div class="quick-grid">' +
        '<button type="button" class="quick-tile" data-create="shift">' +
          '<span class="qt-ico t-orange">' + icon('journal') + '</span>' +
          '<span class="qt-body"><b>Смену</b><small>' +
            (hasDay ? 'на этот день уже есть' : 'итог дня') + '</small></span>' +
        '</button>' +
        '<button type="button" class="quick-tile" data-create="order">' +
          '<span class="qt-ico t-green">' + icon('package') + '</span>' +
          '<span class="qt-body"><b>Заказ</b><small>с фото накладной</small></span>' +
        '</button>' +
        '<button type="button" class="quick-tile" data-create="deposit">' +
          '<span class="qt-ico t-cyan">' + icon('coins') + '</span>' +
          '<span class="qt-body"><b>Приход</b><small>чаевые, перевод</small></span>' +
        '</button>' +
        '<button type="button" class="quick-tile" data-create="spend">' +
          '<span class="qt-ico t-red">' + icon('minus') + '</span>' +
          '<span class="qt-body"><b>Расход</b><small>взять из копилки</small></span>' +
        '</button>' +
        '<button type="button" class="quick-tile qt-wide" data-create="batch">' +
          '<span class="qt-ico t-violet">' + icon('upload') + '</span>' +
          '<span class="qt-body"><b>Накладные</b><small>сразу несколько фото — каждое станет заказом</small></span>' +
        '</button>' +
      '</div>' +
      '<button type="button" class="quick-cancel" data-sheetclose>Отмена</button>',
      { id: 'createRoot' }
    );

    sheet.box.addEventListener('click', function (e) {
      if (e.target.closest('[data-sheetclose]')) { sheet.close(); return; }
      var b = e.target.closest('[data-create]');
      if (!b) return;
      var what = b.getAttribute('data-create');
      sheet.close();
      if (what === 'shift') openEntry(date);
      else if (what === 'order') openOrder(null, date);
      else if (what === 'batch') startBatchUpload();
      else if (what === 'deposit') openDeposit();
      else if (what === 'spend') openSpend();
    });
  }

  /* ---------- список станций метро с поиском ---------- */
  function openMetroList(onPick) {
    var old = $('#metroRoot');
    if (old) old.remove();

    var all = (window.KugooMetro && window.KugooMetro.list) ? window.KugooMetro.list() : [];

    var root = document.createElement('div');
    root.id = 'metroRoot';
    root.className = 'ask-root metro-root';
    root.innerHTML =
      '<div class="ask-card metro-card" role="dialog" aria-modal="true">' +
        '<div class="metro-head">' +
          '<div class="search grow">' + icon('search') +
            '<input type="search" id="metroSearch" placeholder="Найти станцию" autocomplete="off">' +
          '</div>' +
          '<button type="button" class="icon-btn" data-metro-close aria-label="Закрыть">' + icon('x') + '</button>' +
        '</div>' +
        '<div class="metro-list" id="metroList"></div>' +
      '</div>';

    document.body.appendChild(root);
    requestAnimationFrame(function () { root.classList.add('on'); });

    var listEl = root.querySelector('#metroList');

    function paint(q) {
      var query = String(q || '').toLowerCase().trim();
      var items = all.filter(function (s) {
        return !query || s.name.toLowerCase().indexOf(query) > -1;
      }).slice(0, 60);

      listEl.innerHTML = items.length
        ? items.map(function (s) {
            return '<button type="button" class="metro-row" data-metro="' + esc(s.name) + '">' +
              '<span class="mr-ico">' + icon('metro') + '</span>' +
              '<span class="mr-name">' + esc(s.name) + '</span>' +
              '<span class="mr-line">' + esc(s.line) + '</span>' +
            '</button>';
          }).join('')
        : '<div class="metro-empty">Станция не нашлась</div>';
    }

    paint('');

    function close() {
      root.classList.remove('on');
      setTimeout(function () { root.remove(); }, 180);
    }

    root.addEventListener('click', function (e) {
      if (e.target === root || e.target.closest('[data-metro-close]')) { close(); return; }
      var b = e.target.closest('[data-metro]');
      if (!b) return;
      var name = b.getAttribute('data-metro');
      close();
      onPick(name);
    });

    var searchEl = root.querySelector('#metroSearch');
    if (searchEl) {
      searchEl.addEventListener('input', function () { paint(searchEl.value); });
      setTimeout(function () { searchEl.focus(); }, 220);
    }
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
        '<span class="eyebrow">' + icon('target') + 'Цель · ' + money(s.goal) +
          infoBtn('goal', 'Как считается цель') + '</span>' +
        '<div class="hero-num">' + money(s.saved) + '</div>' +
        '<div class="hero-sub">' + (s.left > 0
          ? 'Осталось накопить <b>' + money(s.left) + '</b>' + infoBtn('left', 'Как считается остаток')
          : 'Цель закрыта — можно ставить новую') + '</div>' +
        '<div class="hero-bar">' +
          '<div class="progress"><span style="width:' + s.pct.toFixed(2) + '%"></span></div>' +
        '</div>' +
        '<div class="pills">' +
          '<button type="button" class="pill pill-btn" data-info="shiftsLeft" title="Как считается">' +
            icon('calendar') + 'до <b>' + humanDate(state.deadline) + '</b>' + icon('info') + '</button>' +
          '<button type="button" class="pill pill-btn" data-info="shiftsLeft" title="Как считается">' +
            icon('clock') + '<b>' + s.shiftsLeft + '</b>&nbsp;' + plural(s.shiftsLeft, 'смена', 'смены', 'смен') + ' осталось' +
            icon('info') + '</button>' +
          '<button type="button" class="pill pill-btn" data-info="norm" title="Как считается">' +
            icon('trend') + 'норма <b>' + money(s.norm) + '</b>/смена' + icon('info') + '</button>' +
          (s.onTrack === null
            ? '<button type="button" class="pill pill-btn" data-info="onTrack" title="Как считается">' +
                icon('alert') + 'мало данных для прогноза' + icon('info') + '</button>'
            : s.onTrack
              ? '<button type="button" class="pill green pill-btn" data-info="onTrack" title="Как считается">' +
                  icon('check') + 'идёшь по графику' + icon('info') + '</button>'
              : '<button type="button" class="pill red pill-btn" data-info="onTrack" title="Как считается">' +
                  icon('alert') + 'отстаёшь от графика' + icon('info') + '</button>') +
          (totalDebt() > 0
            ? '<button type="button" class="pill red pill-btn" data-act="goto-debt">' +
                icon('debt') + 'должны <b>' + money(totalDebt()) + '</b></button>'
            : '') +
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

    /* С ЧЕГО НАЧАТЬ: подсказка, пока данных мало */
    var steps = [
      {
        done: state.goal !== DEFAULTS.goal || state.deadline !== DEFAULTS.deadline,
        title: 'Поставь цель и срок',
        hint: 'сумма и дата, к которой копишь',
        icon: 'target',
        act: 'check-goal'
      },
      {
        done: s.n > 0,
        title: 'Запиши первую смену',
        hint: 'сколько заработал за день',
        icon: 'journal',
        act: 'check-entry'
      },
      {
        done: state.orders.length > 0,
        title: 'Добавь заказ',
        hint: 'можно сразу с фото накладной',
        icon: 'package',
        act: 'check-order'
      }
    ];
    var doneCount = steps.filter(function (x) { return x.done; }).length;

    if (!state.checklistHidden && doneCount < steps.length) {
      html += '<section class="checklist">' +
        '<div class="cl-head">' +
          '<div><b>С чего начать</b><span>' +
            (doneCount === 0 ? 'Три шага — и приложение начнёт считать'
              : 'Осталось ' + (steps.length - doneCount) + ' ' + plural(steps.length - doneCount, 'шаг', 'шага', 'шагов')) +
          '</span></div>' +
          '<div class="cl-actions">' +
            '<span class="cl-count">' + doneCount + ' / ' + steps.length + '</span>' +
            '<button type="button" class="icon-btn" data-act="check-hide" aria-label="Скрыть">' + icon('x') + '</button>' +
          '</div>' +
        '</div>' +
        '<div class="cl-steps">' +
          steps.map(function (st) {
            return '<button type="button" class="cl-step' + (st.done ? ' done' : '') + '" data-act="' + st.act + '">' +
              '<span class="cl-mark">' + (st.done ? icon('check') : icon(st.icon)) + '</span>' +
              '<span><span class="cl-title">' + st.title + '</span>' +
                '<span class="cl-hint">' + st.hint + '</span></span>' +
              (st.done ? '' : icon('chevron-right')) +
            '</button>';
          }).join('') +
        '</div>' +
      '</section>';
    }

    /* KPI */
    var kpis = [
      {
        icon: 'wallet', tone: 't-orange', label: 'Осталось накопить', info: 'left',
        val: money(s.left), small: true,
        sub: s.left > 0 ? 'это ' + Math.round(leftPct) + '% пути' : 'цель достигнута'
      },
      {
        icon: 'package', tone: 't-green', label: 'Заказы закрыли', info: 'ordersDone',
        val: money(s.ordersDoneSum), small: true,
        sub: s.ordersDoneCount
          ? s.ordersDoneCount + ' ' + plural(s.ordersDoneCount, 'заказ', 'заказа', 'заказов') + ' из ' + (s.ordersDoneCount + s.ordersActiveCount) +
            (state.countOrders === false ? ' · не в счёте' : '')
          : 'выполни заказ — сумма придёт сюда'
      },
      {
        icon: 'trend', tone: 't-cyan', label: 'Средний за смену', info: 'avg',
        val: money(s.avgMine), small: true,
        sub: 'за ' + s.shiftDays + ' ' + plural(s.shiftDays, 'смену', 'смены', 'смен') + ' · вдвоём ' + moneyShort(s.avgDuo)
      },
      {
        icon: 'target', tone: 't-cyan', label: 'Норма за смену', info: 'norm',
        val: money(s.norm), small: true,
        sub: 'нужно, чтобы успеть к сроку' + (state.mode === 'duo' ? ' · вдвоём ' + moneyShort(s.normDuo) : '')
      },
      {
        icon: 'users', tone: 't-violet', label: 'Друг забрал', info: 'friend',
        val: money(s.friendTotal), small: true,
        sub: 'из ' + moneyShort(s.duoTotal) + ' общего заработка'
      },
      {
        icon: 'clock', tone: 't-cyan', label: 'Смен осталось', info: 'shiftsLeft',
        val: String(s.shiftsLeft),
        sub: s.daysLeft + ' ' + plural(s.daysLeft, 'день', 'дня', 'дней') + ' до дедлайна'
      },
      {
        icon: 'check', tone: 't-green', label: 'Смен сделано', info: 'streak',
        val: String(s.shiftDays),
        sub: s.zeros ? s.zeros + ' ' + plural(s.zeros, 'нулевой', 'нулевые', 'нулевых') + ' день' : 'все с результатом'
      },
      {
        icon: 'trophy', tone: 't-orange', label: 'Лучшая смена', info: 'best',
        val: s.best ? money(s.best.mine) : '—', small: true,
        sub: s.best ? humanDate(s.best.date) : 'ещё нет данных'
      },
      {
        icon: 'sparkles', tone: 't-violet', label: 'Прогноз финиша', info: 'finish',
        val: s.finish ? (s.left <= 0 ? 'Готово' : humanDate(iso(s.finish)).replace(' ' + s.finish.getFullYear(), '')) : '—',
        sub: s.left <= 0 ? 'цель закрыта' : (s.avgMine > 0 ? '≈ ' + s.shiftsNeeded + ' ' + plural(s.shiftsNeeded, 'смена', 'смены', 'смен') : 'добавь первую смену')
      },
      {
        icon: 'route', tone: 't-green', label: 'Заказов до цели', info: 'ordersNeed',
        val: s.left <= 0 ? '0' : String(Math.ceil(s.left / Math.max(1, num(state.rate) || 700))),
        sub: s.left <= 0
          ? 'цель уже закрыта'
          : 'по ' + moneyShort(num(state.rate) || 700) + ' за заказ'
      }
    ];

    html += '<section class="kpis">' + kpis.map(function (k) {
      return '<article class="kpi">' +
        '<div class="kpi-top">' +
          '<span class="kpi-ico ' + k.tone + '">' + icon(k.icon) + '</span>' +
          (k.info ? infoBtn(k.info, 'Как считается «' + k.label + '»') : '') +
        '</div>' +
        '<div class="kpi-label">' + esc(k.label) + '</div>' +
        '<div class="kpi-val' + (k.small ? ' small' : '') + '">' + k.val + '</div>' +
        '<div class="kpi-sub">' + k.sub + '</div>' +
      '</article>';
    }).join('') + '</section>';

    /* СЕГОДНЯ: быстрый взгляд на текущий день + поделиться итогом */
    var todayKey = iso(today());
    var todayEarned = s.byDate[todayKey] || 0;
    var todayOrders = state.orders.filter(function (o) {
      return shiftDayOf(o) === todayKey && o.status === 'done';
    }).length;
    var todayTips = depositsOf(todayKey);
    var todaySpent = withdrawnOf(todayKey);

    html += '<section class="today-strip">' +
      '<div class="ts-main">' +
        '<span class="ts-label">' + icon('sun') + 'Сегодня</span>' +
        '<b class="ts-sum">' + (todayEarned > 0 ? '+' : '') + money(todayEarned) + '</b>' +
        '<span class="ts-meta">' +
          todayOrders + ' ' + plural(todayOrders, 'заказ', 'заказа', 'заказов') +
          (todayTips > 0 ? ' · чаевые ' + money(todayTips) : '') +
          (todaySpent > 0 ? ' · расход ' + money(todaySpent) : '') +
        '</span>' +
      '</div>' +
      '<div class="ts-actions">' +
        '<button type="button" class="btn sm" data-act="share-day" title="Скопировать итог дня">' +
          icon('copy') + 'Поделиться' +
        '</button>' +
        '<button type="button" class="btn sm primary" data-act="deposit-add">' +
          icon('plus') + 'Приход' +
        '</button>' +
      '</div>' +
    '</section>';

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
            ? '<button type="button" class="pill accent pill-btn" data-info="streak" title="Как считается">' +
                icon('flame') + 'серия <b>' + s.streak + '</b></button>'
            : '') +
          infoBtn('week', 'Как считается «Эта неделя»') +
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
      '<div class="card-head"><div><h2>Дуо-режим</h2><p>Как делится заработок</p></div>' +
        '<div class="head-actions">' + infoBtn('friend', 'Как делится заработок') + '</div>' +
      '</div>' +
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

    /* АКТИВНЫЕ ЗАКАЗЫ — быстрый доступ с обзора */
    var activeOrders = state.orders.filter(function (o) { return !o.done; });
    if (state.orders.length) {
      html += '<section class="card">' +
        '<div class="card-head">' +
          '<div><h2>Заказы в работе</h2><p>' +
            (activeOrders.length ? activeOrders.length + ' ' + plural(activeOrders.length, 'заказ ждёт', 'заказа ждут', 'заказов ждут') : 'все выполнены') +
          '</p></div>' +
          '<div class="head-actions">' +
            '<button class="btn sm" data-view="orders">Все заказы' + icon('arrow-right') + '</button>' +
            '<button class="btn sm primary" data-act="add-order">' + icon('plus') + 'Заказ</button>' +
          '</div>' +
        '</div>' +
        (activeOrders.length
          ? '<div class="orders">' + activeOrders.slice(0, 4).map(orderCard).join('') + '</div>'
          : '<div class="empty" style="padding:22px 12px">' +
              '<span class="empty-ico">' + icon('check') + '</span>' +
              '<b>Все заказы выполнены</b>' +
              '<p>Красавчик. Новые появятся здесь.</p>' +
            '</div>') +
      '</section>';
    }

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
    var keys = Object.keys(s.byDate).sort();
    var pts = [];
    var acc = num(state.start);
    var first = fromISO(keys[0] || s.list[0].date);
    var startX = new Date(first.getTime() - 864e5);
    pts.push({ t: startX.getTime(), v: acc });
    keys.forEach(function (k) {
      acc += s.byDate[k];
      pts.push({ t: fromISO(k).getTime(), v: acc });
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
        '<stop offset="0" stop-color="var(--accent-2)" stop-opacity=".30"/>' +
        '<stop offset="1" stop-color="var(--accent-2)" stop-opacity="0"/>' +
      '</linearGradient></defs>' +
      grid + goalLine +
      '<path class="area" d="' + area + '"/>' +
      '<path class="line" d="' + line + '"/>' +
      dots +
      '<circle cx="' + X(last.t).toFixed(1) + '" cy="' + Y(last.v).toFixed(1) + '" r="5" fill="var(--accent-2)" opacity=".25"/>' +
      labels +
    '</svg></div>';
  }

  /* ---------- строка записи ---------- */
  function entryRow(e) {
    var d = fromISO(e.date);

    /* день без смены: только приход и/или расход */
    if (e.dayOnly) {
      var dp = depositsOf(e.date);
      var wd = withdrawnOf(e.date);
      var pd = pendingOf(e.date);
      var net = dp - wd + pd;
      var who = [];
      if (pd) who.push('Заказы без смены');
      if (dp) who.push('Приход за день');
      if (wd) who.push('Расходы за день');
      var chips = '';
      if (pd) chips += '<span class="day-plus">заказы +' + money(pd) + '</span>';
      if (dp) chips += (chips ? '<i class="sep"></i>' : '') + '<span class="day-plus">приход +' + money(dp) + '</span>';
      if (wd) chips += (chips ? '<i class="sep"></i>' : '') + '<span class="day-minus">расход −' + money(wd) + '</span>';
      return '<div class="entry day-only">' +
        '<div class="date-badge"><b>' + d.getDate() + '</b><span>' + MONTHS_SHORT[d.getMonth()] + '</span></div>' +
        '<div class="entry-main">' +
          '<div class="entry-note">' + who.join(' · ') + '</div>' +
          '<div class="entry-meta">' + chips +
            '<i class="sep"></i><span>' + humanDate(e.date) + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="entry-amt"><b>' + (net > 0 ? '+' : '') + money(net) + '</b><span>за день</span></div>' +
        '<div class="entry-actions"></div>' +
      '</div>';
    }

    var mine = mineOfDay(e);
    var friend = friendOf(e);
    var isOwner = e.id === dayOwnerId(e.date);
    var plus = isOwner ? depositsOf(e.date) : 0;
    var minus = isOwner ? withdrawnOf(e.date) : 0;
    return '<div class="entry" data-entry="' + esc(e.id) + '">' +
      '<div class="date-badge"><b>' + d.getDate() + '</b><span>' + MONTHS_SHORT[d.getMonth()] + '</span></div>' +
      '<div class="entry-main">' +
        '<div class="entry-note">' + (e.note ? esc(e.note) : (e.mode === 'solo' ? 'Смена соло' : 'Смена вдвоём')) + '</div>' +
        '<div class="entry-meta">' +
          '<span class="tag ' + (e.mode === 'solo' ? 'solo' : 'duo') + '">' + (e.mode === 'solo' ? 'соло' : 'дуо') + '</span>' +
          '<span>всего ' + money(e.total) + '</span>' +
          (e.mode === 'duo' ? '<i class="sep"></i><span>другу ' + money(friend) + '</span>' : '') +
          (plus > 0 ? '<i class="sep"></i><span class="day-plus">приход +' + money(plus) + '</span>' : '') +
          (minus > 0 ? '<i class="sep"></i><span class="day-minus">расход −' + money(minus) + '</span>' : '') +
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

    /* Бывает, что в день были только траты или только приход, а смены
       не было. Такой день тоже должен быть в журнале — иначе сумма
       строк не сходится с итогом месяца. Показываем его строкой без
       кнопок редактирования. */
    var covered = {};
    s.list.forEach(function (e) { covered[e.date] = true; });
    Object.keys(s.byDate).forEach(function (k) {
      if (covered[k]) return;
      if (!s.byDate[k]) return;
      all.push({
        id: 'day-' + k, date: k, total: 0, mode: 'solo', cut: 0,
        note: '', dayOnly: true, created: 0
      });
    });
    all.sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return (b.created || 0) - (a.created || 0);
    });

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
      if (e.dayOnly) return e.date.indexOf(q) > -1 || ('приход расход').indexOf(q) > -1;
      return (e.note || '').toLowerCase().indexOf(q) > -1 ||
        e.date.indexOf(q) > -1 ||
        String(e.total).indexOf(q) > -1;
    });

    if (ui.sort === 'old') list.reverse();
    else if (ui.sort === 'sum') list.sort(function (a, b) {
      var av = a.dayOnly ? (s.byDate[a.date] || 0) : mineOfDay(a);
      var bv = b.dayOnly ? (s.byDate[b.date] || 0) : mineOfDay(b);
      return bv - av;
    });

    return { s: s, all: all, months: months, list: list, q: q };
  }

  /* ---------- панель смены в журнале ---------- */
  function shiftPanelHTML() {
    var pending = state.orders.filter(function (o) { return o.status === 'done' && !o.logged; });
    if (!pending.length) return '';

    var sum = pending.reduce(function (a, o) { return a + num(o.amount); }, 0);
    var n = pending.length;
    var enough = n >= 3;

    return '<div class="shift-panel' + (enough ? ' ready' : '') + '" id="shiftPanel">' +
      '<div class="sp-head">' +
        '<span class="sp-ico">' + icon('journal') + '</span>' +
        '<div class="sp-title">' +
          '<b>Смена не закрыта</b>' +
          '<span>' + n + ' ' + plural(n, 'заказ', 'заказа', 'заказов') + ' · ' + money(sum) + '</span>' +
        '</div>' +
      '</div>' +
      '<div class="sp-orders">' +
        pending.slice(0, 10).map(function (o) {
          return '<span class="sp-order">' +
            (o.number ? '№ ' + esc(o.number) : 'без №') +
            (o.metro ? ' · ' + esc(o.metro) : '') +
          '</span>';
        }).join('') +
        (n > 10 ? '<span class="sp-order more">и ещё ' + (n - 10) + '</span>' : '') +
      '</div>' +
      '<div class="sp-foot">' +
        '<button type="button" class="btn primary block" data-act="shift-close">' +
          icon('check') + 'Закрыть смену · ' + money(sum) +
        '</button>' +
        (enough
          ? '<div class="sp-note">' + icon('check') + 'Заказов достаточно — можно закрывать</div>'
          : '<div class="sp-note warn">' + icon('alert') +
              'Меньше 3 заказов. Закрыть можно, но обычно смену закрывают, когда заказов 3 и больше.</div>') +
      '</div>' +
    '</div>';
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
          infoBtn('saved', 'Как считается «тебе»') +
          '<button class="btn primary" data-act="add">' + icon('plus') + 'Добавить</button>' +
        '</div>' +
      '</div>' +
      '<div class="jsum">' +
        '<button type="button" class="pill green pill-btn" data-info="saved" title="Как считается">' +
          icon('wallet') + 'тебе <b>' + money(s.saved) + '</b>' + icon('info') + '</button>' +
        '<button type="button" class="pill pill-btn" data-info="friend" title="Как считается">' +
          icon('coins') + 'всего вдвоём <b>' + money(s.duoTotal) + '</b>' + icon('info') + '</button>' +
        '<button type="button" class="pill accent pill-btn" data-info="friend" title="Как считается">' +
          icon('users') + 'другу <b>' + money(s.friendTotal) + '</b>' + icon('info') + '</button>' +
        '<span class="pill">' + icon('journal') + '<b>' + s.n + '</b>&nbsp;' + plural(s.n, 'запись', 'записи', 'записей') + '</span>' +
      '</div>';

    /* панель смены: выданные заказы, которые ещё не в журнале */
    html += shiftPanelHTML();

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

    var st = stats();
    var monthSumOf = function (mk) {
      var v = 0;
      Object.keys(st.byDate).forEach(function (dk) { if (dk.slice(0, 7) === mk) v += st.byDate[dk]; });
      return v;
    };

    /* при сортировке по сумме или «сначала старые» группировка по месяцам
       ломала бы порядок — показываем плоский список */
    if (ui.sort !== 'new') {
      var flat = 0;
      list.forEach(function (e) {
        flat += e.dayOnly ? (st.byDate[e.date] || 0) : mineOfDay(e);
      });
      var flatCnt = list.filter(function (e) { return !e.dayOnly; }).length;
      return '<div class="month-head"><b>Все записи</b>' +
        '<span>' + flatCnt + ' ' + plural(flatCnt, 'смена', 'смены', 'смен') + '</span>' +
        '<span class="sum">' + signed(flat) + '</span></div>' +
        list.map(entryRow).join('');
    }

    return Object.keys(groups).sort().reverse().map(function (k) {
      var arr = groups[k];
      var sum = monthSumOf(k);
      var cnt = arr.filter(function (e) { return !e.dayOnly; }).length;
      var y = +k.slice(0, 4), m = +k.slice(5, 7) - 1;
      return '<div class="month-head"><b>' + MONTHS[m] + ' ' + y + '</b>' +
        '<span>' + cnt + ' ' + plural(cnt, 'смена', 'смены', 'смен') + '</span>' +
        '<span class="sum">' + signed(sum) + '</span></div>' +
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
    var mk = y + '-' + String(m + 1).padStart(2, '0');
    Object.keys(s.byDate).forEach(function (dk) {
      if (dk.slice(0, 7) === mk) monthTotal += s.byDate[dk];
    });
    s.list.forEach(function (e) { if (e.date.slice(0, 7) === mk) monthCount++; });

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
        (has ? '<span class="amt">' + signed(sum) + '</span>' : '') +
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

    /* План по дням недели */
    html += '<section class="card" id="planCard">' +
      '<div class="card-head">' +
        '<div><h2>План по дням</h2><p>Сколько заказов в какой день недели</p></div>' +
        '<button class="btn sm primary" data-act="plan-recalc">' +
          icon('refresh') + 'Пересчитать' +
        '</button>' +
      '</div>' +
      '<div class="plan-grid">' +
        WEEKDAYS.map(function (wd, i) {
          return '<label class="plan-day' + (state.plan[i] ? ' on' : '') + '">' +
            '<span class="pd-name">' + wd + '</span>' +
            '<input type="number" class="pd-input" id="f-plan' + i + '" min="0" max="50" step="1" ' +
              'inputmode="numeric" value="' + state.plan[i] + '">' +
            '<span class="pd-sum">' + (state.plan[i] ? money(state.plan[i] * c.rate) : '—') + '</span>' +
          '</label>';
        }).join('') +
      '</div>' +
      '<div class="plan-total" id="planTotal">' + planTotalHTML(c.rate) + '</div>' +
      '<div id="planNote">' + planNoteHTML(c.rate) + '</div>' +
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

  /* ---------- план по дням недели ---------- */
  function planWeekOrders() {
    return (state.plan || []).reduce(function (a, n) { return a + num(n); }, 0);
  }

  function planTotalHTML(rate) {
    var n = planWeekOrders();
    var sum = n * (num(rate) || 700);
    return '<span>' + icon('calendar') + 'за неделю</span>' +
      '<b>' + n + ' ' + plural(n, 'заказ', 'заказа', 'заказов') + '</b>' +
      '<b class="hl">' + money(sum) + '</b>';
  }

  function planNoteHTML(rate) {
    var n = planWeekOrders();
    var perWeek = n * (num(rate) || 700);
    var left = stats().left;

    if (!n) return '<div class="set-note warn">Поставь хотя бы один заказ в неделю</div>';
    if (left <= 0) return '<div class="set-note">Цель уже закрыта — можно ставить новую</div>';

    var weeks = Math.ceil(left / perWeek);
    var perDay = Math.round(perWeek / 7);
    return '<div class="set-note">' +
      'При таком плане выходит <b>' + money(perDay) + '</b> в день, ' +
      '<b>' + money(perWeek) + '</b> в неделю.<br>' +
      'Цель ' + money(left) + ' закроется за <b>' + weeks + '</b> ' +
      plural(weeks, 'неделю', 'недели', 'недель') +
      ' — это примерно <b>' + planFinishDate(rate) + '</b>.' +
    '</div>';
  }

  /* когда закроется цель при текущем плане */
  function planFinishDate(rate) {
    var left = stats().left;
    var perWeek = planWeekOrders() * (num(rate) || 700);
    if (perWeek <= 0) return '—';
    var weeks = Math.ceil(left / perWeek);
    var d = today();
    d.setDate(d.getDate() + weeks * 7);
    return humanDate(iso(d));
  }

  function calcKpisHTML(c) {    return kpiCard('package', 't-orange', 'Заказов до цели',
        String(c.ordersNeeded), 'по ' + money(c.rate) + ' за штуку', false, 'calcOrders') +
      kpiCard('clock', 't-cyan', 'Дней работы',
        String(c.daysNeeded), 'по ' + c.perDay + ' ' + plural(c.perDay, 'заказу', 'заказа', 'заказов') + ' в день', false, 'calcDays') +
      kpiCard('calendar', 't-green', 'Дата финиша',
        c.daysNeeded > 0 ? humanDate(iso(c.finish)) : 'Готово',
        c.daysNeeded > 0
          ? (c.finshOk ? 'успеваешь к дедлайну' : 'позже дедлайна ' + humanDate(state.deadline))
          : 'цель уже закрыта', true, 'calcFinish') +
      kpiCard('wallet', 't-violet', 'Заработаешь за день',
        money(c.perDaySum), c.perDay + ' ' + plural(c.perDay, 'заказ', 'заказа', 'заказов') + ' × ' + money(c.rate), true, 'calcDay');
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

  function kpiCard(ico, tone, label, val, sub, small, info) {
    return '<article class="kpi">' +
      '<div class="kpi-top">' +
        '<span class="kpi-ico ' + tone + '">' + icon(ico) + '</span>' +
        (info ? infoBtn(info, 'Как считается «' + label + '»') : '') +
      '</div>' +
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

  /* пересчёт плана по дням без перерисовки всего экрана */
  function refreshPlan() {
    var c = calcData();
    var grid = $('.plan-grid');
    if (!grid) return;

    (state.plan || []).forEach(function (n, i) {
      var input = $('#f-plan' + i);
      var cell = input ? input.closest('.plan-day') : null;
      if (!cell) return;
      cell.classList.toggle('on', n > 0);
      var sumEl = cell.querySelector('.pd-sum');
      if (sumEl) sumEl.textContent = n ? money(n * c.rate) : '—';
    });

    var total = $('#planTotal');
    if (total) total.innerHTML = planTotalHTML(c.rate);

    var note = $('#planNote');
    if (note) note.innerHTML = planNoteHTML(c.rate);
  }

  /* ============================================================
     РЕНДЕР: ЗАКАЗЫ (адреса, телефоны, фото накладных)
     ============================================================ */
  function orderStats() {
    /* в работе — сверху, выданные — ниже; внутри по дате (свежие первыми) */
    var list = state.orders.slice().sort(function (a, b) {
      if (a.status !== b.status) return a.status === 'done' ? 1 : -1;
      return a.date < b.date ? 1 : a.date > b.date ? -1 : 0;
    });
    var done = 0, sumDone = 0, sumAll = 0, photos = 0, shiftSum = 0, shiftCount = 0, debt = 0;
    list.forEach(function (o) {
      if (o.status === 'done') {
        done++;
        sumDone += num(o.amount);
        if (!o.logged) { shiftSum += num(o.amount); shiftCount++; }
      }
      sumAll += num(o.amount);
      photos += o.photos.length;
      debt += orderDebt(o);
    });
    return {
      list: list, total: list.length, done: done,
      active: list.length - done, sumDone: sumDone, sumAll: sumAll, photos: photos,
      shiftSum: shiftSum, shiftCount: shiftCount, debt: Math.round(debt)
    };
  }

  function filteredOrders() {
    var s = orderStats();
    var q = ui.orderQuery.trim().toLowerCase();
    var list = s.list.filter(function (o) {
      if (ui.orderFilter === 'active' && o.status === 'done') return false;
      if (ui.orderFilter === 'done' && o.status !== 'done') return false;
      if (ui.orderFilter === 'debt' && orderDebt(o) <= 0) return false;
      if (ui.orderFilter === 'today' && shiftDayOf(o) !== iso(today())) return false;
      if (!q) return true;
      var hay = [o.customer, o.address, o.metro, o.phone, o.note, o.date, o.number].join(' ').toLowerCase();
      return hay.indexOf(q) > -1;
    });
    return { s: s, list: list, q: q };
  }

  /* ---------- маршрут дня: все активные заказы одной ссылкой ----------
     Яндекс.Карты строят маршрут только когда точек ДВЕ и больше.
     Если своё местоположение неизвестно — стартом становится первый
     адрес, иначе ссылка «rtext=~адрес» открывает карту без маршрута. */
  /* Активные заказы с адресом. Сегодняшние — первыми; порядок можно
     поменять в окне «Маршрут дня» (ui.routeIds). */
  function dayRoutePoints() {
    var todayKey = iso(today());
    var active = state.orders.filter(function (o) {
      return o.status !== 'done' && o.address;
    });

    active.sort(function (a, b) {
      var at = shiftDayOf(a) === todayKey ? 0 : 1;
      var bt = shiftDayOf(b) === todayKey ? 0 : 1;
      if (at !== bt) return at - bt;
      return (a.created || 0) - (b.created || 0) || (a.date < b.date ? -1 : 1);
    });

    if (ui.routeIds && ui.routeIds.length) {
      var ordered = [];
      ui.routeIds.forEach(function (id) {
        var o = active.filter(function (x) { return x.id === id; })[0];
        if (o && ordered.indexOf(o) < 0) ordered.push(o);
      });
      active.forEach(function (o) { if (ordered.indexOf(o) < 0) ordered.push(o); });
      return ordered;
    }
    return active;
  }

  function routeStartPos() {
    var p = readPos();
    return p && isFinite(p.lat) && isFinite(p.lon) ? p : null;
  }

  /* Ссылка на маршрут в Яндекс.Картах.
     rtt=auto — на машине/скутере (для курьера), pedestrian/bicycle — по выбору.
     Без координат старт — первый адрес: Яндексу нужны минимум две точки,
     поэтому для одного адреса открываем карточку места. */
  function dayRouteUrl(orders, pos, mode) {
    var list = (orders || []).filter(function (o) { return o.address; });
    if (!list.length) return '';

    var p = pos || routeStartPos();
    var from = p ? p.lat.toFixed(6) + ',' + p.lon.toFixed(6) : '';
    var m = mode || state.routeMode || 'auto';
    if (['auto', 'pedestrian', 'bicycle'].indexOf(m) < 0) m = 'auto';

    /* Яндекс принимает до 10 точек; если старт — координаты, адресов 9 */
    var maxAddr = from ? 9 : 10;
    var slice = list.slice(0, maxAddr);
    var addrs = slice.map(function (o) { return encodeURIComponent(mapAddress(o.address)); });

    var chain;
    if (from && addrs.length) {
      chain = from + '~' + addrs.join('~');
    } else if (addrs.length >= 2) {
      chain = addrs.join('~');
    } else {
      return mapUrl(list[0].address);
    }

    return 'https://yandex.ru/maps/?rtext=' + chain + '&rtt=' + m + '&z=14';
  }

  function routeBarHTML() {
    var pts = dayRoutePoints();
    if (!pts.length) return '';

    var sum = pts.reduce(function (a, o) { return a + num(o.amount); }, 0);
    return '<div class="route-bar">' +
      '<span class="rb-ico">' + icon('route') + '</span>' +
      '<div class="rb-text">' +
        '<b>Маршрут дня</b>' +
        '<span>' + pts.length + ' ' + plural(pts.length, 'адрес', 'адреса', 'адресов') + ' · ' + money(sum) + '</span>' +
      '</div>' +
      '<button type="button" class="btn sm primary" data-dayroute>' +
        icon('map') + 'Построить' +
      '</button>' +
    '</div>';
  }

  function routeShortAddr(address) {
    var A = window.KugooAddr;
    return (A && A.addressForCopy) ? A.addressForCopy(address) : String(address || '').trim();
  }

  function openRouteInYandex() {
    var pts = dayRoutePoints();
    if (!pts.length) { toast('Нет активных заказов с адресом'); return; }
    var url = dayRouteUrl(pts, null, state.routeMode || 'auto');
    if (!url) { toast('Не получилось собрать маршрут'); return; }
    closeModal();
    var w = window.open(url, '_blank', 'noopener');
    if (!w) window.location.href = url;
  }

  function moveRouteStop(id, dir) {
    var ids = dayRoutePoints().map(function (o) { return o.id; });
    var i = ids.indexOf(id);
    var j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return;
    var t = ids[i]; ids[i] = ids[j]; ids[j] = t;
    ui.routeIds = ids;
    renderRouteModal();
  }

  function renderRouteModal() {
    var pts = dayRoutePoints();
    if (!pts.length) { closeModal(); toast('Нет активных заказов с адресом'); return; }
    var sum = pts.reduce(function (a, o) { return a + num(o.amount); }, 0);
    var mode = ['auto', 'pedestrian', 'bicycle'].indexOf(state.routeMode) > -1 ? state.routeMode : 'auto';
    var p = routeStartPos();
    var limit = p ? 9 : 10;
    var extra = pts.length - limit;

    var stops = pts.map(function (o, i) {
      var addr = String(o.address || '');
      return '<div class="route-stop" data-rid="' + esc(o.id) + '">' +
        '<div class="rs-top">' +
          '<span class="rs-num">' + (i + 1) + '</span>' +
          '<div class="rs-main">' +
            '<b>' + (o.number ? '№ ' + esc(o.number) : 'без номера') + '</b>' +
            '<span>' + esc(o.customer || 'Без имени') + ' · ' + money(o.amount) + '</span>' +
          '</div>' +
          '<div class="rs-move">' +
            (i > 0 ? '<button type="button" data-route-up="' + esc(o.id) + '" aria-label="Выше" title="Выше">' + icon('chevron-up') + '</button>' : '') +
            (i < pts.length - 1 ? '<button type="button" data-route-down="' + esc(o.id) + '" aria-label="Ниже" title="Ниже">' + icon('chevron-down') + '</button>' : '') +
          '</div>' +
        '</div>' +
        '<div class="rs-addr">' + icon('pin') + '<span>' + esc(addr) + '</span></div>' +
        '<div class="rs-actions">' +
          (o.phone ? '<a class="oa-btn call" href="tel:' + esc(telHref(o.phone)) + '">' + icon('phone') + 'Позвонить</a>' : '') +
          '<a class="oa-btn" href="' + esc(mapUrl(o.address)) + '" target="_blank" rel="noopener">' + icon('pin') + 'Карта</a>' +
        '</div>' +
      '</div>';
    }).join('');

    modalRoot.innerHTML = '<div class="modal route-modal" role="dialog" aria-modal="true" aria-labelledby="rtTitle">' +
      '<div class="modal-head">' +
        '<div><h3 id="rtTitle">Маршрут дня</h3>' +
        '<p>' + pts.length + ' ' + plural(pts.length, 'адрес', 'адреса', 'адресов') + ' · ' + money(sum) +
          (p ? ' · старт от твоего местоположения' : ' · старт с первого адреса') + '</p></div>' +
        '<button type="button" class="icon-btn" data-close aria-label="Закрыть">' + icon('x') + '</button>' +
      '</div>' +

      '<div class="route-mode">' +
        '<button type="button" class="' + (mode === 'auto' ? 'on' : '') + '" data-rmode="auto">' + icon('car') + 'Авто</button>' +
        '<button type="button" class="' + (mode === 'pedestrian' ? 'on' : '') + '" data-rmode="pedestrian">' + icon('walk') + 'Пешком</button>' +
        '<button type="button" class="' + (mode === 'bicycle' ? 'on' : '') + '" data-rmode="bicycle">' + icon('bike') + 'Вело</button>' +
      '</div>' +

      '<div class="route-stops">' + stops + '</div>' +
      (extra > 0
        ? '<div class="set-note">' + icon('alert') + ' Яндекс.Карты принимают до ' + limit + ' точек. В маршрут попадут первые ' + limit + '; остальные ' + extra + ' можно отложить или убрать из списка.</div>'
        : '') +
      '<div class="modal-actions">' +
        '<button type="button" class="btn primary" data-route-open>' + icon('map') +
          (pts.length > 1 ? 'Открыть в Яндекс.Картах' : 'Открыть адрес на карте') + '</button>' +
        '<button type="button" class="btn" data-route-copy>' + icon('copy') + 'Скопировать адреса</button>' +
        '<button type="button" class="btn" data-route-share>' + icon('share') + 'Поделиться</button>' +
        '<button type="button" class="btn ghost" data-close>Закрыть</button>' +
      '</div>' +
    '</div>';

    modalRoot.classList.add('open');
    document.body.style.overflow = 'hidden';

    $$('[data-close]', modalRoot).forEach(function (b) { b.addEventListener('click', closeModal); });
    $$('[data-route-up]', modalRoot).forEach(function (b) {
      b.addEventListener('click', function () { moveRouteStop(b.getAttribute('data-route-up'), -1); });
    });
    $$('[data-route-down]', modalRoot).forEach(function (b) {
      b.addEventListener('click', function () { moveRouteStop(b.getAttribute('data-route-down'), 1); });
    });
    $$('[data-rmode]', modalRoot).forEach(function (b) {
      b.addEventListener('click', function () {
        state.routeMode = b.getAttribute('data-rmode');
        if (['auto', 'pedestrian', 'bicycle'].indexOf(state.routeMode) < 0) state.routeMode = 'auto';
        save();
        renderRouteModal();
      });
    });
    var openBtn = $('[data-route-open]', modalRoot);
    if (openBtn) openBtn.addEventListener('click', openRouteInYandex);
    function routeText() {
      var lines = ['Маршрут дня · ' + pts.length + ' ' + plural(pts.length, 'адрес', 'адреса', 'адресов')];
      pts.forEach(function (o, i) {
        lines.push((i + 1) + '. ' + (o.number ? '№ ' + o.number + ' · ' : '') +
          routeShortAddr(o.address) + (o.phone ? ' · ' + formatPhone(o.phone) : ''));
      });
      return lines.join('\n');
    }
    var copyBtn = $('[data-route-copy]', modalRoot);
    if (copyBtn) copyBtn.addEventListener('click', function () {
      var text = pts.map(function (o) { return routeShortAddr(o.address); }).filter(Boolean).join('\n');
      if (!text) { toast('Нет адресов для копирования'); return; }
      copyText(text, function () {
        toast('Адреса скопированы · ' + pts.length);
      }, function () { toast('Не удалось скопировать'); });
    });
    var shareBtn = $('[data-route-share]', modalRoot);
    if (shareBtn) shareBtn.addEventListener('click', function () {
      var text = routeText();
      if (window.OzonNative && window.OzonNative.shareText) {
        try { window.OzonNative.shareText(text); return; } catch (e) {}
      }
      if (navigator.share) {
        navigator.share({ title: 'Маршрут дня', text: text }).catch(function () {});
        return;
      }
      copyText(text, function () { toast('Маршрут скопирован — вставь в чат'); }, function () {
        toast('Не удалось поделиться');
      });
    });
  }

  /* «Маршрут дня»: сначала показываем список остановок и настройки,
     потом открываем Яндекс.Карты. Так видно порядок и можно его поправить. */
  function openDayRoute() {
    var pts = dayRoutePoints();
    if (!pts.length) { toast('Нет активных заказов с адресом'); return; }
    /* сохраняем порядок, который пользователь уже настроил */
    var ids = pts.map(function (o) { return o.id; });
    if (!ui.routeIds || !ui.routeIds.length) {
      ui.routeIds = ids;
    } else {
      ui.routeIds = ui.routeIds.filter(function (id) { return ids.indexOf(id) > -1; })
        .concat(ids.filter(function (id) { return ui.routeIds.indexOf(id) < 0; }));
    }
    renderRouteModal();
  }

  function routeUrl(address, pos) {
    var dest = mapAddress(address);
    var p = pos || readPos();
    var from = p && isFinite(p.lat) && isFinite(p.lon)
      ? p.lat.toFixed(6) + ',' + p.lon.toFixed(6)
      : '';
    var m = ['auto', 'pedestrian', 'bicycle'].indexOf(state.routeMode) > -1 ? state.routeMode : 'auto';
    return 'https://yandex.ru/maps/?rtext=' + from + '~' +
      encodeURIComponent(dest) + '&rtt=' + m + '&z=16';
  }

  function viewOrders() {
    var d = filteredOrders();
    var s = d.s;

    var html = '<section class="card">' +
      '<div class="card-head compact">' +
        '<div class="search grow">' + icon('search') +
          '<input type="search" id="oSearch" placeholder="Поиск по заказам" value="' + esc(ui.orderQuery) + '">' +
        '</div>' +
        '<button type="button" class="btn sm batch-entry" data-act="batch-upload" title="Загрузить несколько накладных сразу">' +
          icon('upload') + 'Накладные</button>' +
      '</div>' +
      '<div class="jsum">' +
        '<span class="pill">' + icon('package') + 'всего <b>' + s.total + '</b></span>' +
        '<span class="pill accent">' + icon('clock') + 'в работе <b>' + s.active + '</b></span>' +
        '<span class="pill green">' + icon('check') + 'выдано <b>' + s.done + '</b></span>' +
        '<span class="pill">' + icon('camera') + 'фото <b>' + s.photos + '</b></span>' +
        (s.sumDone > 0
          ? '<button type="button" class="pill green pill-btn" data-info="ordersDone" title="Как считается">' +
              icon('wallet') + 'заработано <b>' + money(s.sumDone) + '</b>' + icon('info') + '</button>'
          : '') +
        (s.shiftCount > 0
          ? '<button type="button" class="pill accent pill-btn" data-info="ordersDone" title="Как считается">' +
              icon('flame') + 'не в смене <b>' + money(s.shiftSum) + '</b>' + icon('info') + '</button>'
          : '') +
        (s.debt > 0
          ? '<button type="button" class="pill red pill-btn" data-info="debt" title="Как считается">' +
              icon('debt') + 'должны <b>' + money(s.debt) + '</b>' + icon('info') + '</button>'
          : '') +
      '</div>';

    if (s.total > 0) {
      html += '<div class="filters">' +
        '<button class="chip' + (ui.orderFilter === 'all' ? ' on' : '') + '" data-ofilter="all">Все</button>' +
        '<button class="chip' + (ui.orderFilter === 'today' ? ' on' : '') + '" data-ofilter="today">Сегодня</button>' +
        '<button class="chip' + (ui.orderFilter === 'active' ? ' on' : '') + '" data-ofilter="active">В работе</button>' +
        '<button class="chip' + (ui.orderFilter === 'done' ? ' on' : '') + '" data-ofilter="done">Выданные</button>' +
        (s.debt > 0
          ? '<button class="chip red' + (ui.orderFilter === 'debt' ? ' on' : '') + '" data-ofilter="debt">' +
              'Должны · ' + money(s.debt) + '</button>'
          : '') +
        '<div class="filters-spacer"></div>' +
        (s.shiftCount > 0
          ? '<button class="btn sm" data-act="goto-shift" title="Открыть смену">' +
              icon('journal') + 'Смена · ' + s.shiftCount + '</button>'
          : '') +
        '<button class="btn sm" data-act="print-orders" title="Печать заказов">' + icon('printer') + '</button>' +
        '<button class="btn sm" data-act="csv-orders" title="Скачать сводку">' + icon('download') + '</button>' +
      '</div>' +
      routeBarHTML() +
      '';
    }

    html += '<div id="ordersList">' + ordersListHTML(d) + '</div>';
    html += '</section>';
    return html;
  }

  function ordersListHTML(d) {
    if (!d.list.length) {
      var searching = d.q || ui.orderFilter !== 'all';
      return '<div class="empty">' +
        '<span class="empty-ico">' + icon(searching ? 'search' : 'package') + '</span>' +
        '<b>' + (searching ? 'Ничего не найдено' : 'Заказов пока нет') + '</b>' +
        '<p>' + (searching
          ? 'Попробуй другой запрос или сбрось фильтр.'
          : 'Добавь заказ: адрес, телефон заказчика и фото накладной — всё будет под рукой.') + '</p>' +
        (searching
          ? '<button class="btn" data-ofilter="all">Сбросить фильтр</button>'
          : '<button class="btn primary" data-act="add-order">' + icon('plus') + 'Первый заказ</button>') +
      '</div>';
    }

    /* группировка по датам: ключ — ISO, чтобы порядок был правильный */
    var byDate = {};
    d.list.forEach(function (o) {
      var key = o.date || iso(today());
      if (!byDate[key]) byDate[key] = [];
      byDate[key].push(o);
    });

    var html = '';
    Object.keys(byDate).sort().reverse().forEach(function (key) {
      var dayOrders = byDate[key];
      var daySum = dayOrders.reduce(function (a, o) { return a + num(o.amount); }, 0);
      html += '<div class="orders-day">' +
        '<h3 class="day-title">' + humanDate(key) +
          '<span class="day-count">' + dayOrders.length + '</span>' +
          (daySum > 0 ? '<span class="day-sum">' + money(daySum) + '</span>' : '') +
        '</h3>' +
        '<div class="orders">' + dayOrders.map(orderCard).join('') + '</div>' +
      '</div>';
    });
    return html;
  }

  /* обновляем только список — поле поиска не теряет фокус */
  function refreshOrdersList() {
    var box = $('#ordersList');
    if (!box) return;
    var d = filteredOrders();
    box.innerHTML = ordersListHTML(d);
    hydrateThumbs();
  }

  /* значок оплаты: нажал — переключил «оплачен / не оплачен» */
  function payChipHTML(o) {
    var paid = o.paid || 'no';
    var sum = orderSum(o);

    if (paid === 'yes') {
      return '<button type="button" class="pay-chip yes" data-pay="' + esc(o.id) + '" ' +
        'title="Нажми, чтобы отметить «не оплачен»">' +
        icon('check') + '<span>оплачен</span></button>';
    }
    if (paid === 'partial') {
      var due = num(o.due);
      return '<button type="button" class="pay-chip partial" data-pay="' + esc(o.id) + '" ' +
        'title="Нажми, чтобы отметить «оплачен полностью»">' +
        icon('cash') + '<span>доплатить ' + money(due) + '</span></button>';
    }
    return '<button type="button" class="pay-chip no" data-pay="' + esc(o.id) + '" ' +
      'title="Нажми, чтобы отметить «оплачен»">' +
      icon('x') + '<span>не оплачен' + (sum > 0 ? ' · ' + money(sum) : '') + '</span></button>';
  }

  function orderCard(o) {
    var firstPhoto = o.photos[0];
    var hasPhone = o.phone.replace(/\D/g, '').length >= 5;
    var st = o.status || 'new';
    var num = o.number ? '№ ' + esc(o.number) : 'без номера';
    var sday = shiftDayOf(o);
    var sdayDiff = sday && sday !== o.date;
    var sdayLabel = sdayDiff ? (fromISO(sday).getDate() + ' ' + MONTHS_SHORT[fromISO(sday).getMonth()]) : '';
    var tip = tipOfOrder(o.id);

    return '<article class="order-card st-' + st + '" data-order="' + esc(o.id) + '">' +

      /* кликабельная часть — открывает подробности (только чтение) */
      '<div class="order-main" data-odetail="' + esc(o.id) + '">' +
        '<div class="order-thumb' + (firstPhoto ? '' : ' no-photo') + '" data-thumb="' + esc(firstPhoto || '') + '"' +
          (firstPhoto ? ' data-open-photo="' + esc(firstPhoto) + '" role="button" tabindex="0" title="Открыть накладную"' : '') + '>' +
          (firstPhoto
            ? '<span class="thumb-load">' + icon('camera') + '</span>'
            : icon('package')) +
          (o.photos.length > 1 ? '<span class="photo-count">' + icon('camera') + o.photos.length + '</span>' : '') +
          (st === 'done' ? '<span class="status-mark">' + icon('check') + '</span>' : '') +
        '</div>' +
        '<div class="order-body">' +
          '<div class="order-top">' +
            '<span class="order-num' + (o.number ? '' : ' empty') + '">' + num + '</span>' +
            '<span class="order-amt">' + (o.amount > 0 ? money(o.amount) : '') + '</span>' +
          '</div>' +
          (o.total > 0 && o.total !== o.amount
            ? '<div class="order-total">' +
                '<span>итого по накладной</span>' +
                '<b>' + money(o.total) + '</b>' +
              '</div>'
            : '') +
          '<b class="order-name">' + (o.customer ? esc(o.customer) : 'Без имени') + '</b>' +
          (o.metro
            ? '<div class="order-line order-metro">' + icon('metro') + '<span>м. ' + esc(o.metro) + '</span></div>'
            : '') +
          (o.address
            ? '<div class="order-line order-addr-line">' + icon('pin') + '<span>' + esc(o.address) + '</span></div>'
            : '') +
          (o.phone
            ? '<div class="order-line">' + icon('phone') + '<span>' + esc(formatPhone(o.phone)) + '</span></div>'
            : '') +
          (o.note
            ? '<div class="order-line order-note">' + icon('journal') + '<span>' + esc(o.note) + '</span></div>'
            : '') +
          payChipHTML(o) +
          '<div class="order-meta">' +
            '<span>' + humanDate(o.date) + '</span>' +
            (sdayDiff ? '<span class="tag" title="Заказ засчитан в смену этого дня">смена ' + esc(sdayLabel) + '</span>' : '') +
            '<span class="tag st-' + st + '">' + STATUS_LABEL[st] + '</span>' +
            (o.logged ? '<span class="tag st-log">в смене</span>' : '') +
            (tip > 0 ? '<span class="tag tip-tag" title="Чаевые по заказу">чаевые +' + money(tip) + '</span>' : '') +
          '</div>' +
        '</div>' +
      '</div>' +

      /* все действия — всегда на виду */
      '<div class="order-actions">' +
        (o.photos.length
          ? '<button type="button" class="oa-btn photo" data-open-photo="' + esc(o.photos[0]) + '" title="Открыть накладную">' +
              icon('camera') + (o.photos.length > 1 ? 'Накладные ' + o.photos.length : 'Накладная') +
            '</button>'
          : '') +
        (hasPhone
          ? '<a class="oa-btn call" href="tel:' + esc(telHref(o.phone)) + '">' + icon('phone') + 'Позвонить</a>'
          : '') +
        (o.address
          ? '<a class="oa-btn" href="' + esc(mapUrl(o.address)) + '" target="_blank" rel="noopener" title="Открыть адрес на карте">' + icon('pin') + 'Карта</a>'
          : '') +
        (o.address
          ? '<a class="oa-btn" href="' + esc(routeUrl(o.address)) + '" data-route="' + esc(o.address) + '" target="_blank" rel="noopener" title="Маршрут на транспорте от меня">' + icon('route') + 'Маршрут</a>'
          : '') +
        (o.address
          ? '<button type="button" class="oa-btn" data-ocopy="' + esc(o.id) + '" title="Копировать адрес">' + icon('copy') + 'Адрес</button>'
          : '') +
        '<span class="oa-spacer"></span>' +
        (orderDebt(o) > 0
          ? '<button type="button" class="oa-btn remind" data-remind="' + esc(o.id) + '" title="Напомнить клиенту о долге">' +
              icon('bell') + 'Напомнить</button>'
          : '') +
        (st === 'done'
          ? '<button type="button" class="oa-btn tip-btn" data-tip-add="' + esc(o.id) + '" title="Добавить или изменить чаевые">' +
              icon('cash') + (tip > 0 ? 'Чаевые ' + money(tip) : 'Чаевые') + '</button>'
          : '') +
        '<button type="button" class="icon-btn" data-oedit="' + esc(o.id) + '" aria-label="Изменить" title="Изменить">' + icon('pencil') + '</button>' +
        '<button type="button" class="icon-btn danger" data-odel="' + esc(o.id) + '" aria-label="Удалить" title="Удалить">' + icon('trash') + '</button>' +
      '</div>' +

      (st !== 'done'
        ? '<button type="button" class="done-btn close-order" data-ostatus="done" data-id="' + esc(o.id) + '">' +
            icon('x') + 'Закрыть заказ</button>'
        : (o.logged
            ? ''
            : '<button type="button" class="undo-btn" data-ostatus="new" data-id="' + esc(o.id) + '">' +
                icon('refresh') + 'Вернуть в работу</button>')) +
    '</article>';
  }

  
  /* ---------- адрес для карты ----------
     Картам нужна только улица, номер дома и корпус/строение.
     Квартира, подъезд, этаж, офис и прочее только мешают поиску,
     поэтому вырезаем их перед подстановкой в ссылку. */
  var MAP_ADDR_HINT = /(ул\.|улиц|просп|пр-т|проспект|пер\.|переул|шоссе|ш\.|наб\.|набережн|бульвар|б-р|проезд|пл\.|площад|мкр|микрорайон|д\.\s*\d|дом\s*\d|корп|строен|стр\.|г\.\s*[А-ЯЁ]|город|пос\.|посёлок|дер\.|деревн|обл\.|област|р-н|район)/i;

  /* служебные части адреса: картам они не нужны и только путают поиск.
     «корпус» и «строение» сюда НЕ входят — они как раз нужны. */
  var MAP_DROP = 'кв\\.?|квартира|кварт\\.?|офис|оф\\.?|помещение|пом\\.?|комната|комн\\.?|апартаменты|подъезд|под\\.|этаж|эт\\.?|домофон|домоф\\.?|лифт';

  /* убрать лишние запятые, точки и пробелы */
  function tidyAddr(s) {
    return String(s || '')
      .replace(/\s*,\s*,+/g, ',')
      .replace(/\s*,\s*\./g, ',')
      .replace(/\s*\.\s*\./g, '.')
      .replace(/\s{2,}/g, ' ')
      .replace(/^[\s,.;:]+/, '')
      .replace(/[\s,.;:]+$/, '')
      .trim();
  }

  /* город и область: без них карты находят одноимённую улицу в другом
     регионе — «Дубнинская» есть и в Москве, и в Электроуглях */
  var CITY_WORDS = /(?:москв|московск|санкт-петербург|петербург|ленинградск|спб|казан|новосибирск|екатеринбург|нижн\w*\s+новгород|самар|омск|ростов|уфа|красноярск|воронеж|пермь|волгоград|краснодар|саратов|тюмен|тольятти|ижевск|барнаул|ульяновск|иркутск|хабаровск|ярославл|владивосток|махачкал|томск|оренбург|кемеров|новокузнецк|рязан|астрахан|набережн|пенз|липецк|чебоксар|калининград|курск|улан-удэ|ставропол|магнитогорск|сочи|твер|брянск|белгород|сургут|архангельск|калуг|смоленск|курган|орёл|орел|череповец|вологда|саранск|владикавказ|мурманск|тамбов|грозный|якутск|кострома|петрозаводск|нижневартовск|новороссийск|химки|подольск|королёв|королев|мытищи|люберц|красногорск|электроугли|ногинск|сергиев|обл\.?|област|край|республик|респ\.?)/i;

  /* без города Яндекс ищет по всей стране и может открыть другой регион */
  function withCity(s) {
    if (!s) return s;
    if (CITY_WORDS.test(s)) return s;
    return 'Москва, ' + s;
  }

  function mapAddress(address) {
    var s = String(address || '').trim();
    if (!s) return '';

    /* скобки целиком: «(м. Лубянка)», «(2 этаж)» */
    s = s.replace(/\([^)]*\)/g, ' ');

    var prev;
    do {
      prev = s;

      /* 1. «подъезд 1», «этаж 13», «кв 85» — слово, потом номер */
      s = s.replace(new RegExp('(?:^|[\\s,;.(])(' + MAP_DROP + ')\\s*№?\\s*\\d+[\\wА-Яа-яЁё\\-\\/]*', 'gi'), ' ');

      /* 2. «1 подъезд», «13 этаж», «85 кв» — номер, потом слово.
            Номер дома не трогаем: это первый номер в адресе.
            «Дубнинская 44 подъезд» → 44 остаётся, «подъезд» уйдёт ниже. */
      var firstNum = s.search(/\d/);
      s = s.replace(
        new RegExp('(?:^|[\\s,;.(])(\\d+[а-яёa-z]?)\\s*-?\\s*(?:й|я|ый|ой)?\\s*(' + MAP_DROP + ')(?=[\\s,.;:)\\]]|$)', 'gi'),
        function (match, num, word, offset) {
          var numStart = offset + (/^[\s,;.(]/.test(match) ? 1 : 0);
          if (numStart <= firstNum) return match;   // это номер дома — не трогаем
          return ' ';
        }
      );

      /* 3. одиночные служебные слова без номера */
      s = s.replace(new RegExp('(?:^|[\\s,;.(])(' + MAP_DROP + ')(?=[\\s,.;:)\\]]|$)', 'gi'), ' ');

      s = tidyAddr(s);
    } while (s !== prev);

    /* в начале не должно быть имени: «Иван Петров, ул. Ленина 5» */
    var comma = s.indexOf(',');
    if (comma > 0) {
      var head = s.slice(0, comma).trim();
      var tail = s.slice(comma + 1).trim();
      var nameLike = head.length <= 40 && !/\d/.test(head) && !MAP_ADDR_HINT.test(head) &&
        !/^(?:г\.|город|москва|санкт|петербург)/i.test(head);
      if (nameLike && MAP_ADDR_HINT.test(tail)) s = tail;
    }

    s = tidyAddr(s);

    /* если после чистки ничего не осталось — отдаём исходный адрес */
    if (s.length < 3) return String(address || '').trim();

    return withCity(s).slice(0, 220);
  }

  /* ---------- где я сейчас ----------
     Яндекс.Карты строят маршрут только когда известны ОБЕ точки.
     Ссылка вида «rtext=~адрес» просто открывает карту без маршрута,
     поэтому запоминаем координаты телефона и подставляем их началом. */
  var POS_KEY = 'kugoo.pos';
  var POS_TTL = 10 * 60 * 1000;      // 10 минут — дальше обновляем

  function readPos() {
    try {
      var o = JSON.parse(localStorage.getItem(POS_KEY) || 'null');
      if (!o || !isFinite(o.lat) || !isFinite(o.lon)) return null;
      return o;
    } catch (e) { return null; }
  }

  var posBusy = false, posWaiters = [];

  function getPos(cb) {
    var cached = readPos();
    if (cached && Date.now() - (cached.at || 0) < POS_TTL) {
      if (cb) cb(cached);
      return;
    }
    if (!navigator.geolocation) {
      if (cb) cb(cached);
      return;
    }
    if (posBusy) {
      if (cb) posWaiters.push(cb);
      return;
    }
    posBusy = true;
    if (cb) posWaiters.push(cb);

    navigator.geolocation.getCurrentPosition(function (p) {
      var o = { lat: p.coords.latitude, lon: p.coords.longitude, at: Date.now() };
      try { localStorage.setItem(POS_KEY, JSON.stringify(o)); } catch (e) { /* приватный режим */ }
      posBusy = false;
      var ws = posWaiters; posWaiters = [];
      ws.forEach(function (f) { if (f) f(o); });
    }, function () {
      posBusy = false;
      var ws = posWaiters; posWaiters = [];
      ws.forEach(function (f) { if (f) f(cached); });
    }, { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 });
  }

  /* подставляем координаты во все ссылки «Маршрут» на странице */
  function refreshRouteLinks(pos) {
    var p = pos || readPos();
    if (!p) return;
    $$('[data-route]').forEach(function (a) {
      a.setAttribute('href', routeUrl(a.getAttribute('data-route'), p));
    });
  }

  /* ---------- ссылки на карты ----------
     «Карта» — поиск по адресу (улица, дом, корпус, строение).
     «Маршрут» — от моего местоположения до адреса; вид маршрута
     (авто / пешком / вело) берётся из настроек маршрута. */
  function mapUrl(address) {
    return 'https://yandex.ru/maps/?text=' + encodeURIComponent(mapAddress(address)) + '&z=16';
  }

  /* нижняя шторка выбора источника фото */
  function openPhotoSource(onPick) {
    var old = $('#photoSource');
    if (old) old.remove();

    var sheet = document.createElement('div');
    sheet.id = 'photoSource';
    sheet.className = 'src-sheet';
    sheet.innerHTML =
      '<div class="src-card">' +
        '<div class="src-head">Откуда взять фото?</div>' +
        '<button type="button" class="src-item" data-src="camera">' +
          '<span class="src-ico">' + icon('camera') + '</span>' +
          '<span><b>Камера</b><small>сфотографировать накладную</small></span>' +
        '</button>' +
        '<button type="button" class="src-item" data-src="gallery">' +
          '<span class="src-ico">' + icon('image') + '</span>' +
          '<span><b>Галерея</b><small>выбрать готовое фото</small></span>' +
        '</button>' +
        '<button type="button" class="src-item" data-src="files">' +
          '<span class="src-ico">' + icon('upload') + '</span>' +
          '<span><b>Файлы</b><small>проводник на телефоне</small></span>' +
        '</button>' +
        '<button type="button" class="src-cancel" data-src="cancel">Отмена</button>' +
      '</div>';

    document.body.appendChild(sheet);
    requestAnimationFrame(function () { sheet.classList.add('on'); });

    function close() {
      sheet.classList.remove('on');
      setTimeout(function () { sheet.remove(); }, 200);
    }

    sheet.addEventListener('click', function (e) {
      if (e.target === sheet) { close(); return; }
      var b = e.target.closest('[data-src]');
      if (!b) return;
      var how = b.getAttribute('data-src');
      close();
      if (how !== 'cancel') onPick(how);
    });
  }

  /* короткий адрес для свёрнутой строки */
  function shortAddress(a) {
    var s = String(a || '').trim();
    if (s.length <= 34) return s;
    var cut = s.slice(0, 34);
    var sp = cut.lastIndexOf(' ');
    return (sp > 18 ? cut.slice(0, sp) : cut).replace(/[,\s]+$/, '') + '…';
  }

  /* телефон в виде, который понимает звонилка */
  function telHref(phone) {
    var d = String(phone || '').replace(/\D/g, '');
    if (d.length === 11 && d[0] === '8') d = '7' + d.slice(1);
    if (d.length === 10) d = '7' + d;
    return d ? '+' + d : '';
  }

  function formatPhone(p) {
    var d = String(p || '').replace(/\D/g, '');
    if (d.length === 11 && (d[0] === '7' || d[0] === '8')) {
      return '+7 (' + d.slice(1, 4) + ') ' + d.slice(4, 7) + '-' + d.slice(7, 9) + '-' + d.slice(9, 11);
    }
    if (d.length === 10) {
      return '+7 (' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6, 8) + '-' + d.slice(8, 10);
    }
    return p;
  }

  /* подгружаем картинки из IndexedDB после рендера */
  var thumbCache = {};
  function hydrateThumbs() {
    if (!window.KugooPhotos) return;
    $$('[data-thumb]').forEach(function (el) {
      var id = el.getAttribute('data-thumb');
      if (!id) return;
      if (thumbCache[id]) {
        el.innerHTML = '<img src="' + thumbCache[id] + '" alt="Накладная">';
        return;
      }
      window.KugooPhotos.get(id).then(function (rec) {
        if (!rec || !rec.blob) { el.classList.add('no-photo'); return; }
        var url = URL.createObjectURL(rec.blob);
        thumbCache[id] = url;
        el.innerHTML = '<img src="' + url + '" alt="Накладная">';
        el.classList.remove('no-photo');
      }).catch(function () { /* нет фото */ });
    });
  }

  /* ============================================================
     РЕНДЕР: НАСТРОЙКИ
     ============================================================ */
  /* ---------- снять деньги из копилки ----------
     Нельзя снять больше, чем накоплено: в минус копилка не уходит. */
  function openSpend() {
    var s = stats();
    if (s.saved <= 0) { toast('Снимать нечего — в копилке пусто'); return; }

    modalRoot.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="spTitle">' +
      '<div class="modal-head">' +
        '<div><h3 id="spTitle">Снять из копилки</h3>' +
        '<p>В копилке сейчас ' + money(s.saved) + '</p></div>' +
        '<button class="icon-btn" data-close aria-label="Закрыть">' + icon('x') + '</button>' +
      '</div>' +

      '<div class="field"><span>Сумма, ₽</span>' +
        '<div class="amount-input"><input type="text" inputmode="numeric" id="spAmount" placeholder="0" value=""><em>₽</em></div>' +
        '<small class="hint" id="spHint">Можно снять не больше ' + money(s.saved) + '</small>' +
      '</div>' +

      '<div class="quick">' +
        [Math.round(s.saved * 0.25), Math.round(s.saved * 0.5), s.saved]
          .filter(function (v, i, arr) { return v > 0 && arr.indexOf(v) === i; })
          .map(function (v) {
            return '<button type="button" data-spquick="' + v + '">' + nf.format(v) + '</button>';
          }).join('') +
      '</div>' +

      '<div class="form-grid">' +
        '<label class="field"><span>Дата</span>' +
          '<input type="date" id="spDate" value="' + iso(today()) + '">' +
        '</label>' +
        '<label class="field"><span>Куда</span>' +
          '<input type="text" id="spNote" maxlength="120" placeholder="на что потратил">' +
        '</label>' +
      '</div>' +

      '<div class="modal-actions">' +
        '<button class="btn primary" data-spsave>' + icon('minus') + 'Снять</button>' +
        '<button class="btn ghost" data-close>Отмена</button>' +
      '</div>' +
    '</div>';

    modalRoot.classList.add('open');
    document.body.style.overflow = 'hidden';

    var amountEl = $('#spAmount');
    var hintEl = $('#spHint');

    function refreshHint() {
      var v = Math.round(parseNum(amountEl.value));
      if (!v) { hintEl.innerHTML = 'Можно снять не больше ' + money(s.saved); return; }
      if (v > s.saved) {
        hintEl.innerHTML = '<b>Больше, чем есть</b> — максимум ' + money(s.saved);
      } else {
        hintEl.innerHTML = 'Останется в копилке ' + money(s.saved - v);
      }
    }

    amountEl.addEventListener('input', function () {
      var v = parseNum(amountEl.value);
      amountEl.value = v ? nf.format(v) : '';
      refreshHint();
    });

    $$('[data-spquick]', modalRoot).forEach(function (b) {
      b.addEventListener('click', function () {
        amountEl.value = nf.format(+b.getAttribute('data-spquick'));
        refreshHint();
      });
    });

    $$('[data-close]', modalRoot).forEach(function (b) { b.addEventListener('click', closeModal); });

    $('[data-spsave]', modalRoot).addEventListener('click', function () {
      var v = Math.round(parseNum(amountEl.value));
      if (v <= 0) { toast('Введи сумму'); amountEl.focus(); return; }

      /* главное правило: не больше накопленного */
      if (v > s.saved) {
        toast('Максимум ' + money(s.saved) + ' — больше в копилке нет');
        amountEl.value = nf.format(s.saved);
        refreshHint();
        return;
      }

      var w = normalizeWithdrawal({
        date: $('#spDate').value || iso(today()),
        amount: v,
        note: $('#spNote').value.trim()
      });

      state.withdrawals.push(w);
      save();
      closeModal();
      render();
      toast('Снято ' + money(v) + ' · в копилке ' + money(s.saved - v));
    });
  }

  /* ---------- «Поделиться»: короткий итог дня в буфер ----------
     Одна кнопка — готовый текст для чата с другом или менеджером. */
  function shareDay() {
    var dayKey = iso(today());
    var earned = stats().byDate[dayKey] || 0;
    var orders = state.orders.filter(function (o) { return shiftDayOf(o) === dayKey && o.status === 'done'; });
    var sumOrders = orders.reduce(function (a, o) { return a + num(o.amount); }, 0);
    var tips = depositsOf(dayKey);
    var spent = withdrawnOf(dayKey);
    var st = stats();

    var lines = [];
    lines.push('OZON · ' + humanDate(dayKey));
    lines.push('Заработал: ' + money(earned));
    if (orders.length) {
      lines.push('Заказов: ' + orders.length + ' · ' + money(sumOrders));
    }
    if (tips > 0) lines.push('Чаевые: +' + money(tips));
    if (spent > 0) lines.push('Расход: −' + money(spent));
    lines.push('В копилке: ' + money(st.saved) + ' из ' + money(st.goal));
    if (st.left > 0) lines.push('До цели: ' + money(st.left));

    var text = lines.join('\n');

    var done = function () {
      toast('Итог дня скопирован — вставь в чат', { label: 'Готово' });
    };
    var fail = function () {
      ask({
        title: 'Итог дня',
        text: text.replace(/\n/g, '<br>'),
        ok: 'Закрыть',
        icon: 'copy'
      });
    };

    if (window.OzonNative && window.OzonNative.shareText) {
      try { window.OzonNative.shareText(text); return; } catch (e) {}
    }
    copyText(text, done, fail);
  }

  /* ---------- праздник, когда цель закрыта ----------
     Показываем один раз за сессию: короткое поздравление и конфетти. */
  var goalCelebrated = false;

  function celebrateGoal() {
    if (goalCelebrated) return;
    var s = stats();
    if (s.left > 0) return;
    if (s.saved <= 0) return;

    goalCelebrated = true;
    confettiBurst();
    toast('Цель закрыта! ' + money(s.saved) + ' — можно ставить новую', { label: 'Ура' });
  }

  /* конфетти в фирменных цветах: без библиотек, только canvas */
  function confettiBurst() {
    if (document.getElementById('confetti')) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    var c = document.createElement('canvas');
    c.id = 'confetti';
    c.className = 'confetti';
    document.body.appendChild(c);

    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var W = window.innerWidth, H = window.innerHeight;
    c.width = W * dpr;
    c.height = H * dpr;
    c.style.width = W + 'px';
    c.style.height = H + 'px';
    var ctx = c.getContext('2d');
    ctx.scale(dpr, dpr);

    var colors = ['#0b8a56', '#f0117e', '#7a3bff', '#ffc14d', '#3ddc97'];
    var parts = [];
    for (var i = 0; i < 110; i++) {
      parts.push({
        x: W / 2 + (Math.random() - 0.5) * W * 0.5,
        y: H * 0.28 + Math.random() * 40,
        vx: (Math.random() - 0.5) * 7,
        vy: -4 - Math.random() * 7,
        r: 3 + Math.random() * 5,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.3,
        col: colors[(Math.random() * colors.length) | 0],
        life: 1
      });
    }

    var start = performance.now();
    function frame(t) {
      var dt = Math.min(40, t - start);
      start = t;
      ctx.clearRect(0, 0, W, H);
      var alive = 0;
      parts.forEach(function (p) {
        p.vy += 0.16 * (dt / 16);
        p.vx *= 0.995;
        p.x += p.vx * (dt / 16);
        p.y += p.vy * (dt / 16);
        p.rot += p.vr;
        p.life -= 0.0055 * (dt / 16);
        if (p.life <= 0 || p.y > H + 40) return;
        alive++;
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, p.life));
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.col;
        ctx.fillRect(-p.r, -p.r * 0.6, p.r * 2, p.r * 1.2);
        ctx.restore();
      });
      if (alive > 0) requestAnimationFrame(frame);
      else { c.remove(); }
    }
    requestAnimationFrame(frame);
    setTimeout(function () { if (c.parentNode) c.remove(); }, 6000);
  }

  /* ============================================================
     БЫСТРЫЕ ДЕЙСТВИЯ
     Одна кнопка «Добавить» и одно меню «Ещё» — чтобы не держать
     пять разных кнопок в шапке и не искать нужную по разделам.
     ============================================================ */
  function openSheet(html, opts) {
    opts = opts || {};
    var back = document.createElement('div');
    back.className = 'sheet-back';
    var box = document.createElement('div');
    box.className = 'quick-sheet';
    if (opts.id) box.id = opts.id;
    /* содержимое живёт в карточке — она центрируется и не растягивается
       на весь широкий экран */
    var inner = document.createElement('div');
    inner.className = 'quick-inner';
    inner.innerHTML = html;
    box.appendChild(inner);
    document.body.appendChild(back);
    document.body.appendChild(box);

    requestAnimationFrame(function () {
      back.classList.add('open');
      box.classList.add('open');
      if (opts.id) box.classList.add('on');
    });

    var closed = false;
    function close() {
      if (closed) return;
      closed = true;
      back.classList.remove('open');
      box.classList.remove('open');
      document.removeEventListener('keydown', onKey);
      setTimeout(function () {
        if (back.parentNode) back.remove();
        if (box.parentNode) box.remove();
      }, 260);
    }
    function onKey(e) { if (e.key === 'Escape') close(); }

    document.addEventListener('keydown', onKey);
    back.addEventListener('click', close);

    return { box: box, close: close };
  }

  function openMenu() {
    var items = [
      { act: 'export', icon: 'table', label: 'Экспорт CSV', hint: 'смены в таблицу' },
      { act: 'print-orders', icon: 'printer', label: 'Печать списка', hint: 'заказы и накладные' },
      { act: 'backup', icon: 'download', label: 'Резервная копия', hint: 'всё, включая фото' },
      { act: 'import', icon: 'upload', label: 'Импорт из файла', hint: 'восстановить из копии' },
      { act: 'snap-now', icon: 'sparkles', label: 'Точка возврата', hint: 'сохранить сейчас' },
      { act: 'photo-check', icon: 'image', label: 'Проверить фото', hint: 'потерянные снимки' }
    ];

    var sheet = openSheet(
      '<div class="quick-head"><b>Ещё</b>' +
        '<button type="button" class="icon-btn" data-sheetclose aria-label="Закрыть">' + icon('x') + '</button>' +
      '</div>' +
      '<div class="menu-list">' +
        items.map(function (it) {
          return '<button type="button" class="menu-row" data-act="' + it.act + '">' +
            '<span class="qt-ico t-muted">' + icon(it.icon) + '</span>' +
            '<span class="qt-body"><b>' + it.label + '</b><small>' + it.hint + '</small></span>' +
            icon('chevron-right') +
          '</button>';
        }).join('') +
      '</div>' +
      '<button type="button" class="quick-cancel" data-sheetclose>Отмена</button>'
    );

    sheet.box.addEventListener('click', function (e) {
      if (e.target.closest('[data-sheetclose]')) sheet.close();
      else if (e.target.closest('[data-act]')) sheet.close();
    });
  }

  /* ---------- ПРИХОД: деньги пришли не заказом ----------
     Чаевые, перевод от друга, возврат, продажа чего-то — всё, что
     добавилось в копилку. Сумма идёт и в копилку, и в смену этого дня. */
  function openDeposit() {
    var s = stats();
    var dayKey = iso(today());
    var shift = state.entries.filter(function (e) { return e.date === dayKey; })[0];
    var shiftMine = shift ? mineOfDay(shift) : 0;

    modalRoot.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="dpTitle">' +
      '<div class="modal-head">' +
        '<div><h3 id="dpTitle">Приход</h3>' +
        '<p>Деньги не за заказ: чаевые, перевод, возврат</p></div>' +
        '<button class="icon-btn" data-close aria-label="Закрыть">' + icon('x') + '</button>' +
      '</div>' +

      '<div class="field"><span>Сколько пришло, ₽</span>' +
        '<div class="amount-input"><input type="text" inputmode="decimal" id="dpAmount" placeholder="0" value=""><em>₽</em></div>' +
        '<small class="hint" id="dpHint"></small>' +
      '</div>' +

      '<div class="quick">' +
        [100, 200, 500, 1000].map(function (v) {
          return '<button type="button" data-dpquick="' + v + '">' + nf.format(v) + '</button>';
        }).join('') +
      '</div>' +

      '<div class="form-grid">' +
        '<label class="field"><span>Дата</span>' +
          '<input type="date" id="dpDate" value="' + dayKey + '">' +
        '</label>' +
        '<label class="field"><span>Откуда</span>' +
          '<input type="text" id="dpFrom" maxlength="80" placeholder="чаевые, перевод…">' +
        '</label>' +
      '</div>' +

      '<label class="field"><span>Заметка</span>' +
        '<input type="text" id="dpNote" maxlength="120" placeholder="необязательно">' +
      '</label>' +

      '<div class="modal-actions">' +
        '<button class="btn primary" data-dpsave>' + icon('plus') + 'Добавить</button>' +
        '<button class="btn ghost" data-close>Отмена</button>' +
      '</div>' +
    '</div>';

    modalRoot.classList.add('open');
    document.body.style.overflow = 'hidden';

    var amountEl = $('#dpAmount');
    var hintEl = $('#dpHint');

    function refreshHint() {
      var v = parseNum(amountEl.value);
      var dEl = $('#dpDate');
      var key = dEl ? dEl.value : dayKey;
      var shiftNow = state.entries.filter(function (e) { return e.date === key; })[0];
      var base = shiftNow ? mineOfDay(shiftNow) : 0;
      if (!v) {
        hintEl.innerHTML = base > 0
          ? 'В смене за этот день' + '\u00A0' + money(base) + ' — прибавление войдёт в неё'
          : 'Смена за этот день появится сама и будет равна этой сумме';
        return;
      }
      hintEl.innerHTML = 'Смена станет' + '\u00A0' + money(base + v) +
        ' · в копилке' + '\u00A0' + money(s.saved + v);
    }

    amountEl.addEventListener('input', function () {
      var v = parseNum(amountEl.value);
      amountEl.value = moneyInput(v);
      refreshHint();
    });
    var dateEl = $('#dpDate');
    if (dateEl) dateEl.addEventListener('change', refreshHint);

    $$('[data-dpquick]', modalRoot).forEach(function (b) {
      b.addEventListener('click', function () {
        amountEl.value = nf.format(+b.getAttribute('data-dpquick'));
        refreshHint();
      });
    });

    $$('[data-close]', modalRoot).forEach(function (b) { b.addEventListener('click', closeModal); });
    refreshHint();

    $('[data-dpsave]', modalRoot).addEventListener('click', function () {
      var v = parseNum(amountEl.value);
      if (v <= 0) { toast('Введи сумму'); amountEl.focus(); return; }

      var d = normalizeDeposit({
        date: $('#dpDate').value || iso(today()),
        amount: v,
        from: $('#dpFrom').value.trim(),
        note: $('#dpNote').value.trim()
      });

      state.deposits.push(d);
      ensureShiftForDay(d.date);
      save();
      closeModal();
      render();
      toast('Прибавлено ' + money(v) + ' · копилка ' + money(stats().saved));
    });
  }

  /* день без смены: заводим запись, чтобы приход попал в смену,
     а не только в общий счёт */
  function ensureShiftForDay(dayKey) {
    var has = state.entries.some(function (e) {
      return e && e.date === dayKey;
    });
    if (has) return null;

    var entry = normalizeEntry({
      date: dayKey,
      total: 0,
      mode: 'solo',
      cut: 0,
      note: ''
    });
    state.entries.push(entry);
    return entry;
  }

  /* Пустая смена за день: создаётся, когда деньги пришли без заказов.
     Если потом смену закрывают, сумма должна лечь В НЕЁ, а не рядом —
     иначе в журнале две строки на один день. */
  function placeholderForDay(dayKey) {
    var list = state.entries.filter(function (e) {
      return e && e.date === dayKey && num(e.total) === 0 && !String(e.note || '').trim();
    });
    return list.length ? list[0] : null;
  }

  /* ============================================================
     РЕНДЕР: РАСХОДЫ
     ============================================================ */
  function viewSpend() {
    var s = stats();
    var ws = s.withdrawals.slice().sort(function (a, b) {
      return a.date < b.date ? 1 : a.date > b.date ? -1 : 0;
    });

    /* сколько снимали за последние 30 дней */
    var monthAgo = new Date(today().getTime() - 30 * 864e5);
    var last30 = 0;
    ws.forEach(function (w) { if (fromISO(w.date) >= monthAgo) last30 += num(w.amount); });

    var html = '<div class="spend-page">';

    /* главная карточка */
    html += '<section class="card spend-hero">' +
      '<div class="sh-top">' +
        '<div class="sh-main">' +
          '<span class="sh-label">Сейчас в копилке</span>' +
          '<b class="sh-sum">' + money(s.saved) + '</b>' +
          '<span class="sh-sub">из ' + money(s.goal) + ' · осталось ' + money(s.left) + '</span>' +
        '</div>' +
        '<button class="btn primary sh-btn" data-act="spend-add"' +
          (s.saved <= 0 ? ' disabled' : '') + '>' +
          icon('minus') + 'Снять' +
        '</button>' +
      '</div>' +

      '<div class="progress"><span style="width:' + s.pct.toFixed(1) + '%"></span></div>' +

      '<div class="spend-summary">' +
        '<div class="ss-item">' +
          '<span>Заработано всего</span>' +
          '<b>' + money(s.gross) + '</b>' +
        '</div>' +
        '<div class="ss-item minus">' +
          '<span>Снято</span>' +
          '<b>' + (s.withdrawn > 0 ? '−' + money(s.withdrawn) : '—') + '</b>' +
        '</div>' +
        '<div class="ss-item total">' +
          '<span>В копилке</span>' +
          '<b>' + money(s.saved) + '</b>' +
        '</div>' +
      '</div>' +

      (last30 > 0
        ? '<div class="set-note">За последние 30 дней снято <b>' + money(last30) + '</b></div>'
        : '') +
    '</section>';

    /* — куда уходят деньги: по неделям и самые крупные траты за 30 дней — */
    if (ws.length) {
      var byWeek = {};
      ws.forEach(function (w) {
        var wk = iso(weekStart(fromISO(w.date)));
        byWeek[wk] = (byWeek[wk] || 0) + num(w.amount);
      });
      var wkStart = weekStart(today());
      var weeks = [];
      for (var wi = 5; wi >= 0; wi--) {
        var wd = new Date(wkStart.getFullYear(), wkStart.getMonth(), wkStart.getDate() - wi * 7);
        var wkKey = iso(wd);
        weeks.push({ key: wkKey, sum: byWeek[wkKey] || 0 });
      }
      var maxWeek = Math.max.apply(null, weeks.map(function (x) { return x.sum; }).concat([1]));
      var big = ws.filter(function (w) { return fromISO(w.date) >= monthAgo; })
        .slice().sort(function (a, b) { return num(b.amount) - num(a.amount); }).slice(0, 5);

      html += '<section class="card" id="whereCard">' +
        '<div class="card-head"><div><h2>Куда уходят деньги</h2>' +
          '<p>Траты по неделям · за 30 дней снято ' + money(last30) + '</p></div></div>' +
        '<div class="sw-weeks">' + weeks.map(function (w) {
          var d0 = fromISO(w.key);
          var pct = w.sum ? Math.max(6, Math.round(w.sum / maxWeek * 100)) : 0;
          return '<div class="sw-week' + (w.sum ? '' : ' zero') + '" title="Неделя с ' + humanDate(w.key) + '">' +
            '<span class="sw-bar"><i style="height:' + pct + '%"></i></span>' +
            '<b>' + (w.sum ? moneyShort(w.sum) : '—') + '</b>' +
            '<small>' + d0.getDate() + '.' + String(d0.getMonth() + 1).padStart(2, '0') + '</small>' +
          '</div>';
        }).join('') + '</div>' +
        (big.length
          ? '<div class="sw-big"><h3>Самые крупные траты за 30 дней</h3>' + big.map(function (w) {
              var d2 = fromISO(w.date);
              return '<div class="sw-big-row">' +
                '<span>' + d2.getDate() + ' ' + MONTHS_SHORT[d2.getMonth()] + '</span>' +
                '<span class="sw-note">' + esc(w.note || 'Снятие') + '</span>' +
                '<b>−' + money(w.amount) + '</b>' +
              '</div>';
            }).join('') + '</div>'
          : '') +
      '</section>';
    }

    /* история */
    html += '<section class="card" id="spendCard">' +
      '<div class="card-head">' +
        '<div><h2>История снятий</h2><p>' +
          (ws.length ? plural(ws.length, 'снятие', 'снятия', 'снятий') : 'Пока ничего не снимали') +
        '</p></div>' +
      '</div>';

    if (ws.length) {
      html += '<div class="spend-list">' + ws.map(function (w) {
        return '<div class="spend-row">' +
          '<span class="sr-date">' + humanDate(w.date) + '</span>' +
          '<span class="sr-note">' + esc(w.note || 'Снятие') + '</span>' +
          '<b class="sr-amt">−' + money(w.amount) + '</b>' +
          '<button type="button" class="icon-btn danger" data-spend-del="' + esc(w.id) + '" ' +
            'aria-label="Вернуть" title="Вернуть в копилку">' + icon('x') + '</button>' +
        '</div>';
      }).join('') + '</div>' +
      '<div class="spend-foot">' +
        '<span>Итого снято: <b>−' + money(s.withdrawn) + '</b></span>' +
      '</div>';
    } else {
      html += '<div class="empty">' +
        '<span class="empty-ico">' + icon('wallet') + '</span>' +
        '<b>Снятий пока не было</b>' +
        '<p>Если потратил из копилки — нажми «Снять». Сумма вычтется из накопленного, ' +
          'но в минус уйти не даст.</p>' +
        (s.saved > 0
          ? '<button class="btn primary" data-act="spend-add">' + icon('minus') + 'Снять</button>'
          : '') +
      '</div>';
    }

    html += '</section>';

    /* приходы: деньги, которые пришли не заказом */
    var deps = (state.deposits || []).slice().sort(function (a, b) {
      return a.date < b.date ? 1 : a.date > b.date ? -1 : 0;
    });

    html += '<section class="card" id="depositCard">' +
      '<div class="card-head">' +
        '<div><h2>Приходы</h2><p>' +
          (deps.length ? plural(deps.length, 'прибавление', 'прибавления', 'прибавлений') : 'Чаевые, переводы, возвраты') +
        '</p></div>' +
        '<div class="head-actions">' +
          '<button class="btn sm primary" data-act="deposit-add">' + icon('plus') + 'Добавить</button>' +
        '</div>' +
      '</div>';

    if (deps.length) {
      html += '<div class="spend-list">' + deps.map(function (d) {
        return '<div class="dep-row">' +
          '<span class="dep-ico">' + icon('cash') + '</span>' +
          '<div class="dep-body">' +
            '<b>' + esc(d.from || 'Приход') + '</b>' +
            '<small>' + humanDate(d.date) + (d.note ? ' · ' + esc(d.note) : '') + '</small>' +
          '</div>' +
          '<span class="dep-amt">+' + money(d.amount) + '</span>' +
          '<button type="button" class="icon-btn danger" data-dep-del="' + esc(d.id) + '" ' +
            'aria-label="Убрать" title="Убрать приход">' + icon('x') + '</button>' +
        '</div>';
      }).join('') + '</div>' +
      '<div class="spend-foot">' +
        '<span>Итого пришло: <b>+' + money(s.deposited) + '</b></span>' +
      '</div>';
    } else {
      html += '<div class="empty">' +
        '<span class="empty-ico">' + icon('cash') + '</span>' +
        '<b>Приходов пока нет</b>' +
        '<p>Дали чаевые, перевели деньги, вернули долг — запиши здесь. ' +
          'Сумма попадёт и в копилку, и в смену этого дня.</p>' +
        '<button class="btn primary" data-act="deposit-add">' + icon('plus') + 'Добавить приход</button>' +
      '</div>';
    }

    html += '</section>';

    /* как это работает */
    html += '<section class="card">' +
      '<div class="card-head"><div><h2>Как это работает</h2><p>Правила снятий и приходов</p></div></div>' +
      '<div class="set-note">' +
        'Снятие уменьшает накопленное и увеличивает «Осталось».<br>' +
        'Снятие в тот же день уменьшает и саму смену — в журнале видно «расход −…».<br>' +
        'Снять больше, чем есть в копилке, нельзя — приложение не даст уйти в минус.<br>' +
        'Снятие можно вернуть — сумма снова станет накопленной.<br>' +
        'Приход (чаевые, перевод, возврат) работает наоборот: прибавляется и к копилке, и к смене этого дня.' +
      '</div>' +
    '</section>';

    html += '</div>';
    return html;
  }

  function viewSettings() {
    var s = stats();
    var theme = getTheme();

    var html = '<div class="set-grid">';

    /* тема и цвет */
    var acc = getAccent();
    html += '<section class="card">' +
      '<div class="card-head"><div><h2>Тема и цвет</h2><p>Оформление под себя</p></div></div>' +
      '<div class="field" style="margin-bottom:14px"><span>Тема</span>' +
        '<div class="seg" data-seg="theme">' +
          '<button type="button" data-val="auto"' + (theme === 'auto' ? ' class="on"' : '') + '>Как в телефоне</button>' +
          '<button type="button" data-val="dark"' + (theme === 'dark' ? ' class="on"' : '') + '>Тёмная</button>' +
          '<button type="button" data-val="light"' + (theme === 'light' ? ' class="on"' : '') + '>Светлая</button>' +
        '</div>' +
      '</div>' +

      '<div class="field"><span>Цвет акцента</span>' +
        '<div class="accent-pick">' +
          '<label class="ap-swatch" style="--sw:' + (acc.a || '#0b8a56') + '">' +
            '<input type="color" id="f-accA" value="' + (acc.a || '#0b8a56') + '">' +
            '<span class="ap-dot"></span>' +
            '<small>первый</small>' +
          '</label>' +
          '<label class="ap-swatch" style="--sw:' + (acc.b || '#12a86b') + '">' +
            '<input type="color" id="f-accB" value="' + (acc.b || '#12a86b') + '">' +
            '<span class="ap-dot"></span>' +
            '<small>второй</small>' +
          '</label>' +
          '<div class="ap-preview"><span>градиент</span></div>' +
        '</div>' +
        '<div class="accent-presets">' +
          ['#0b8a56|#12a86b|Зелёный (по умолчанию)',
           '#111820|#35414f|Графит',
           '#0e7490|#0ea5a5|Бирюзовый',
           '#6d4aff|#a78bfa|Фиолетовый',
           '#c2185b|#e8578f|Малиновый',
           '#b45309|#d97706|Янтарный',
           '#b91c1c|#e02424|Красный',
           '#1d4ed8|#3b82f6|Синий',
           '#0b8a56|#7c8794|Спокойный'
          ].map(function (p) {
            var parts = p.split('|');
            return '<button type="button" class="ap-preset" data-accent="' + parts[0] + '|' + parts[1] + '"' +
              ' style="--pa:' + parts[0] + ';--pb:' + parts[1] + '" title="' + parts[2] + '">' +
              '<span></span></button>';
          }).join('') +
          '<button type="button" class="ap-preset reset" data-accent="reset" title="Сбросить">' +
            icon('refresh') + '</button>' +
        '</div>' +
        '<div class="accent-code">' +
          '<label>первый <input type="text" id="f-accHexA" maxlength="7" value="' + (acc.a || '#0b8a56') + '" placeholder="#0b8a56"></label>' +
          '<label>второй <input type="text" id="f-accHexB" maxlength="7" value="' + (acc.b || '#12a86b') + '" placeholder="#12a86b"></label>' +
        '</div>' +
      '</div>' +
    '</section>';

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

    /* расходы живут в отдельной вкладке — здесь только ссылка */
    html += '<section class="card">' +
      '<div class="card-head"><div><h2>Расходы</h2><p>Снять деньги из копилки</p></div></div>' +
      '<div class="set-note" style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">' +
        '<span>Снято: <b>' + (s.withdrawn > 0 ? '−' + money(s.withdrawn) : '—') + '</b> · ' +
        'в копилке: <b class="hl">' + money(s.saved) + '</b></span>' +
        '<button class="btn sm" data-view="spend">' + icon('wallet') + 'Открыть расходы</button>' +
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

    /* заказы и сканер */
    html += '<section class="card">' +
      '<div class="card-head"><div><h2>Заказы</h2><p>Как учитывать и обрабатывать</p></div></div>' +
      '<div class="field" style="margin-bottom:12px"><span>Выполненные заказы</span>' +
        '<div class="seg" data-seg="countOrders">' +
          '<button type="button" data-val="on"' + (state.countOrders !== false ? ' class="on"' : '') + '>В накопления</button>' +
          '<button type="button" data-val="off"' + (state.countOrders === false ? ' class="on"' : '') + '>Отдельно</button>' +
        '</div>' +
      '</div>' +
      '<div class="field" style="margin-bottom:12px"><span>Сканирование фото</span>' +
        '<div class="seg" data-seg="scanPhotos">' +
          '<button type="button" data-val="on"' + (state.scanPhotos !== false ? ' class="on"' : '') + '>Включено</button>' +
          '<button type="button" data-val="off"' + (state.scanPhotos === false ? ' class="on"' : '') + '>Выключено</button>' +
        '</div>' +
      '</div>' +
      '<div class="field"><span>Распознавание текста</span>' +
        '<div class="seg" data-seg="autoOcr">' +
          '<button type="button" data-val="on"' + (state.autoOcr !== false ? ' class="on"' : '') + '>Автоматически</button>' +
          '<button type="button" data-val="off"' + (state.autoOcr === false ? ' class="on"' : '') + '>Вручную</button>' +
        '</div>' +
      '</div>' +
      '<div class="field" style="margin-top:12px"><span>Уведомление в шторке</span>' +
        '<div class="seg" data-seg="notifyOrders">' +
          '<button type="button" data-val="on"' + (notifWanted() ? ' class="on"' : '') + '>Включено</button>' +
          '<button type="button" data-val="off"' + (!notifWanted() ? ' class="on"' : '') + '>Выключено</button>' +
        '</div>' +
      '</div>' +
      '<div class="set-note">' +
        'Постоянное уведомление в шторке телефона: список заказов в работе и кнопка ' +
        '<b>«Выдан»</b> прямо в уведомлении — не открывая приложение. ' +
        'Работает на Android и в установленном приложении. ' +
        (notifSupport
          ? (notifPermission() === 'denied'
              ? '<br><b>Сейчас запрещено в настройках браузера</b> — разреши уведомления для этого сайта.'
              : notifPermission() === 'granted'
                ? '<br>Разрешение выдано.'
                : '<br>При включении браузер спросит разрешение.')
          : '<br><b>Этот браузер не поддерживает уведомления.</b>') +
      '</div>' +
      '<div class="field" style="margin-top:14px"><span>Закрывать смену в конце дня</span>' +
        '<div class="seg" data-seg="autoClose">' +
          '<button type="button" data-val="on"' + (state.autoClose !== false ? ' class="on"' : '') + '>В 23:59</button>' +
          '<button type="button" data-val="off"' + (state.autoClose === false ? ' class="on"' : '') + '>Вручную</button>' +
        '</div>' +
      '</div>' +
      '<div class="set-note">' +
        'В <b>23:59:59</b> все заказы за сегодня закроются сами, сложатся в одну ' +
        'запись журнала и уйдут в накопления. Если приложение было закрыто — ' +
        'закроется при следующем запуске. Отменить можно кнопкой в уведомлении.' +
      '</div>' +
      '<div class="set-note">' +
        'Сканирование обрезает поля, выравнивает фон и повышает резкость — фото выглядит как скан.<br>' +
        'Распознавание вытаскивает из накладной номер, адрес, телефон и сумму. ' +
        'Работает прямо в браузере, первый запуск грузит движок (~6 МБ) и потом работает офлайн.' +
      '</div>' +
    '</section>';

    /* оформление */
    html += '<section class="card">' +
      '<div class="card-head"><div><h2>Оформление</h2><p>Тема и цвет акцента</p></div></div>' +
      '<div class="field" style="margin-bottom:14px"><span>Тема</span>' +
        '<div class="seg" data-seg="theme">' +
          '<button type="button" data-val="auto"' + (theme === 'auto' ? ' class="on"' : '') + '>Авто</button>' +
          '<button type="button" data-val="dark"' + (theme === 'dark' ? ' class="on"' : '') + '>Тёмная</button>' +
          '<button type="button" data-val="light"' + (theme === 'light' ? ' class="on"' : '') + '>Светлая</button>' +
        '</div>' +
      '</div>' +
      '<div class="set-note">Тема «Авто» подстраивается под настройки устройства.</div>' +
    '</section>';

    /* локально и офлайн */
    html += '<section class="card" id="localCard">' +
      '<div class="card-head"><div><h2>Локально и офлайн</h2><p>Данные и распознавание остаются на устройстве</p></div>' +
        '<span class="pill green">' + icon('check') + 'всё локально</span></div>' +
      '<div class="field" style="margin-bottom:10px"><span>Поиск метро</span>' +
        '<div class="seg" data-seg="localOnly">' +
          '<button type="button" data-val="on"' + (state.localOnly !== false ? ' class="on"' : '') + '>Только локально</button>' +
          '<button type="button" data-val="off"' + (state.localOnly === false ? ' class="on"' : '') + '>Искать в интернете</button>' +
        '</div>' +
      '</div>' +
      '<div class="set-note">' +
        'Записи, заказы, фото, настройки и бэкапы хранятся только в этом браузере/приложении — ' +
        'на сервер ничего не уходит. Распознавание накладных (OCR) работает офлайн: движок лежит рядом с приложением.<br>' +
        'В локальном режиме метро определяется по тексту адреса, названию улицы и прошлым заказам, без запросов в интернет. ' +
        'Кнопки «Карта» и «Маршрут» откроют Яндекс.Карты — это единственное действие, которому нужна сеть.' +
      '</div>' +
      (!window.OzonNative
        ? '<div class="set-actions" style="margin-top:12px">' +
            '<a class="btn primary" href="ozon-smeny-v5.6.apk" download>' + icon('download') + 'Скачать APK для Android</a>' +
          '</div>' +
          '<div class="set-note">' +
            '<b>APK работает полностью офлайн.</b> Это отдельное приложение: данные браузера и приложения не связаны. ' +
            'Перед переездом скачай здесь бэкап (Настройки → «Скачать бэкап с фото»), а в APK загрузи его через «Загрузить бэкап». ' +
            'Видео/аудио-уведомления и печать в APK не поддерживаются — для них остаётся сайт.' +
          '</div>'
        : '') +
    '</section>';

    /* сервер: в APK его нет — там всё локально и без интернета */
    if (!window.OzonNative) {
    var sc = syncInfo() || { url: '', token: '', lastPush: 0, lastPull: 0, auto: true };
    var online = syncState.status !== 'error' && !!syncState.at;
    html += '<section class="card" id="serverCard">' +
      '<div class="card-head"><div><h2>Облако (необязательно)</h2><p>Синхронизация между устройствами — по желанию; по умолчанию всё локально</p></div>' +
        (syncOn()
          ? '<span class="sync-dot ' + (syncState.status === 'error' ? 'err' : online ? 'ok' : 'idle') + '">' +
              (syncState.status === 'error' ? 'нет связи' : online ? 'на связи' : 'проверяю') +
            '</span>'
          : '') +
      '</div>' +
      '<div class="form-grid">' +
        '<label class="field"><span>Адрес сервера</span>' +
          '<input type="url" id="srvUrl" placeholder="https://sync.логин.workers.dev" value="' + esc(sc.url) + '">' +
        '</label>' +
        '<label class="field"><span>Ключ доступа</span>' +
          '<div class="key-row">' +
            '<input type="text" id="srvToken" placeholder="нажми «Создать ключ»" value="' + esc(sc.token) + '">' +
            '<button type="button" class="btn sm" data-act="new-token" title="Создать новый ключ">' + icon('refresh') + '</button>' +
          '</div>' +
        '</label>' +
      '</div>' +
      '<div class="set-actions">' +
        '<button class="btn primary" data-act="sync-connect">' + icon('cloud') + (syncOn() ? 'Переподключить' : 'Подключить') + '</button>' +
        (syncOn()
          ? '<button class="btn" data-act="sync-now">' + icon('upload') + 'Отправить сейчас</button>' +
            '<button class="btn" data-act="sync-pull">' + icon('download') + 'Загрузить с сервера</button>' +
            '<button class="btn ghost" data-act="sync-off">' + icon('x') + 'Отключить</button>'
          : '') +
      '</div>' +
      (syncOn()
        ? '<div class="data-row">' + icon('cloud') + '<span>Последняя отправка</span><b style="margin-left:auto">' +
            (sc.lastPush ? new Date(sc.lastPush).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—') + '</b></div>' +
          '<div class="field" style="margin-top:10px"><span>Автосохранение на сервер</span>' +
            '<div class="seg" data-seg="syncAuto">' +
              '<button type="button" data-val="on"' + (sc.auto !== false ? ' class="on"' : '') + '>Включено</button>' +
              '<button type="button" data-val="off"' + (sc.auto === false ? ' class="on"' : '') + '>Вручную</button>' +
            '</div>' +
          '</div>'
        : '') +
      '<div class="set-note">' +
        'Приложение работает без сервера, но тогда данные живут только в этом браузере. ' +
        'С сервером они сохраняются удалённо и открываются на любом устройстве по тому же ключу.<br>' +
        '<b>Ключ — это пароль.</b> Никому не передавай: кто знает ключ, видит твои заказы. ' +
        'Папку <code>server/</code> можно поднять у себя или развернуть на Cloudflare Workers — ' +
        'инструкция в <code>server/README.md</code>.' +
      '</div>' +
    '</section>';
    }

    /* как всё считается — справочник по каждому числу */
    var refRows = [
      ['wallet', 'Накоплено', 'saved'],
      ['target', 'Осталось накопить', 'left'],
      ['trend', 'Прогресс к цели', 'pct'],
      ['coins', 'Средний за смену', 'avg'],
      ['target', 'Норма за смену', 'norm'],
      ['clock', 'Смен осталось', 'shiftsLeft'],
      ['sparkles', 'Прогноз финиша', 'finish'],
      ['alert', 'Успеваешь к дедлайну', 'onTrack'],
      ['package', 'Заказы закрыли', 'ordersDone'],
      ['users', 'Друг забрал', 'friend'],
      ['trophy', 'Лучшая смена', 'best'],
      ['calendar', 'Эта неделя', 'week'],
      ['flame', 'Серия', 'streak'],
      ['percent', 'План по дням', 'plan'],
      ['debt', 'Долги клиентов', 'debt'],
      ['clock', 'Калькулятор: дней работы', 'calcDays'],
      ['calendar', 'Калькулятор: дата финиша', 'calcFinish']
    ];
    html += '<section class="card" id="explainCard">' +
      '<div class="card-head"><div><h2>Как всё считается</h2>' +
        '<p>Нажми на i у любого числа — покажу формулу с твоими цифрами</p></div></div>' +
      '<div class="ref-list">' +
        refRows.map(function (r) {
          return '<button type="button" class="ref-row" data-info="' + esc(r[2]) + '">' +
            '<span class="ref-ico">' + icon(r[0]) + '</span>' +
            '<span class="ref-name">' + esc(r[1]) + '</span>' +
            icon('info') +
          '</button>';
        }).join('') +
      '</div>' +
      '<div class="set-note">' +
        'Все числа считаются из твоих смен, заказов, снятий и настроек. ' +
        'Окно «как считается» показывает каждый шаг с подставленными значениями — ' +
        'можно проверить вручную.' +
      '</div>' +
    '</section>';

    /* данные */
    var snaps = snapshots();
    var st = ui.photoStats || null;
    html += '<section class="card" id="dataCard">' +
      '<div class="card-head"><div><h2>Данные</h2><p>Резервная копия и сброс</p></div></div>' +
      '<div class="data-row">' + icon('journal') + '<span>Записей в журнале</span><b style="margin-left:auto">' + s.n + '</b></div>' +
      '<div class="data-row">' + icon('package') + '<span>Заказов</span><b style="margin-left:auto">' + state.orders.length + '</b></div>' +
      '<div class="data-row">' + icon('wallet') + '<span>Накоплено всего</span><b style="margin-left:auto">' + money(s.saved) + '</b></div>' +
      '<div class="data-row">' + icon('image') + '<span>Фото в хранилище</span><b style="margin-left:auto">' +
        (st ? st.inDb + ' · ' + Math.round(st.bytes / 1024) + ' КБ' : 'проверяю…') + '</b></div>' +
      (st && st.orphans
        ? '<div class="data-row warn">' + icon('alert') + '<span>Фото без заказа</span>' +
            '<b style="margin-left:auto">' + st.orphans + '</b></div>'
        : '') +
      '<div class="data-row">' + icon('monitor') + '<span>Хранилище</span><b style="margin-left:auto">' + (storageOk() ? 'локально, в браузере' : 'недоступно') + '</b></div>' +
      '<div class="set-actions">' +
        '<button class="btn primary" data-act="backup">' + icon('download') + 'Скачать бэкап с фото</button>' +
        '<button class="btn" data-act="csv">' + icon('table') + 'Экспорт CSV</button>' +
        '<button class="btn" data-act="print">' + icon('printer') + 'Отчёт на печать</button>' +
        '<button class="btn" data-act="import">' + icon('upload') + 'Восстановить из файла</button>' +
        '<button class="btn danger" data-act="reset">' + icon('refresh') + 'Сбросить всё</button>' +
      '</div>' +
      '<div class="set-note">' +
        'Бэкап — один файл со всеми сменами, заказами и <b>самими фото накладных</b>. ' +
        'Его можно перенести на другой телефон или компьютер и загрузить обратно.' +
      '</div>' +

      /* спасение фото */
      '<div class="rescue-box">' +
        '<div class="rescue-head">' + icon('image') + '<b>Потерялись фото?</b></div>' +
        '<p>Фото хранятся отдельно от заказов. Если связь потерялась — файлы обычно целы, ' +
          'их можно привязать обратно.</p>' +
        '<div class="set-actions">' +
          '<button class="btn" data-act="photo-rescue">' + icon('sparkles') + 'Найти и привязать фото</button>' +
          (st && st.orphans
            ? '<button class="btn primary" data-act="photo-orphans">' + icon('image') + 'Привязать вручную · ' + st.orphans + '</button>'
            : '') +
          '<button class="btn" data-act="photo-check">' + icon('search') + 'Проверить хранилище</button>' +
        '</div>' +
      '</div>' +

      (snaps.length
        ? '<div class="snaps">' +
            '<div class="snaps-head">Точки возврата <span class="snaps-count">' + snaps.length + '</span></div>' +
            snaps.map(function (sn) {
              return '<div class="snap-row">' +
                '<span class="snap-when">' + snapTime(sn.at) + '</span>' +
                '<span class="snap-what">' + (sn.entries || []).length + ' смен · ' +
                  (sn.orders || []).length + ' заказов' +
                  (sn.reason ? ' · ' + esc(sn.reason) : '') + '</span>' +
                '<button class="btn sm" data-snap="' + sn.at + '">Вернуть</button>' +
              '</div>';
            }).join('') +
            '<div class="set-note">Сохраняются автоматически при каждом изменении, ' +
              'последние ' + BAK_MAX + '. Откат тоже сохраняется — можно вернуться назад.</div>' +
            '<div class="set-actions" style="margin-top:10px">' +
              '<button class="btn" data-act="snap-now">' + icon('check') + 'Сохранить точку сейчас</button>' +
              '<button class="btn" data-act="snap-export">' + icon('download') + 'Скачать точки файлом</button>' +
            '</div>' +
          '</div>'
        : '<div class="set-actions" style="margin-top:10px">' +
            '<button class="btn" data-act="snap-now">' + icon('check') + 'Сохранить точку возврата</button>' +
          '</div>') +
    '</section>';

    /* подсказки */
    html += '<section class="card">' +
      '<div class="card-head"><div><h2>Подсказки</h2><p>Помощь на главном экране</p></div></div>' +
      '<div class="set-note">' +
        (state.checklistHidden
          ? 'Список «С чего начать» скрыт.'
          : 'Список «С чего начать» показывается на обзоре, пока не сделаны три первых шага.') +
      '</div>' +
      '<div class="set-actions" style="margin-top:10px">' +
        '<button class="btn" data-act="check-show">' + icon('list-check') + 'Показать подсказку</button>' +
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
    orders: ['Заказы', 'Адреса, телефоны и накладные'],
    spend: ['Расходы', 'Сколько сняли из копилки'],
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
    var navO = $('#navOrders');
    if (navO) navO.textContent = state.orders.filter(function (o) { return !o.done; }).length;
    $('#sideLeft').textContent = money(s.left);
    $('#sidePct').textContent = Math.round(s.pct) + '%';
    $('#sideBar').style.width = s.pct.toFixed(1) + '%';

    if (ui.view === 'journal') view.innerHTML = viewJournal();
    else if (ui.view === 'calendar') view.innerHTML = viewCalendar();
    else if (ui.view === 'orders') view.innerHTML = viewOrders();
    else if (ui.view === 'spend') view.innerHTML = viewSpend();
    else if (ui.view === 'calc') view.innerHTML = viewCalc();
    else if (ui.view === 'settings') view.innerHTML = viewSettings();
    else view.innerHTML = viewDash();

    /* в настройках показываем, сколько фото реально лежит в хранилище */
    if (ui.view === 'settings' && !ui.photoStats) {
      photoStats().then(function (st) {
        ui.photoStats = st;
        if (ui.view === 'settings') render();
      }).catch(function () {});
    }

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

    if (ui.view === 'orders') {
      hydrateThumbs();
      /* заранее узнаём, где я — чтобы «Маршрут» сразу строил путь */
      if (!readPos()) getPos(refreshRouteLinks);
    }
    if (ui.view === 'dash' && state.orders.length) {
      hydrateThumbs();
    }

    updateBell();
    renderNotifications();
    renderDock();
    renderSyncBar();
    syncNotif();

    /* кнопка «Закрыть смену» в сайдбаре — только когда заказов 3 и больше */
    var shiftBtn = $('#sideShiftBtn');
    if (shiftBtn) {
      var pendingShift = state.orders.filter(function (o) { return o.status === 'done' && !o.logged; });
      if (pendingShift.length >= 3) {
        var psum = pendingShift.reduce(function (a, o) { return a + num(o.amount); }, 0);
        shiftBtn.hidden = false;
        shiftBtn.querySelector('span').textContent = 'Закрыть смену · ' + money(psum);
      } else {
        shiftBtn.hidden = true;
      }
    }

    bindEntries();

    /* цель закрыта — поздравляем один раз */
    if (ui.view === 'dash') celebrateGoal();
  }

  function bindEntries() {
    $$('[data-entry]').forEach(function (row) {
      row.addEventListener('click', function (ev) {
        if (ev.target.closest('[data-edit],[data-del],[data-dup]')) return;
        /* клик по записи — просмотр; правка через карандашик */
        openEntryView(row.getAttribute('data-entry'));
      });
    });
  }

  /* ============================================================
     МОДАЛКА ЗАПИСИ
     ============================================================ */
  var modalRoot = $('#modalRoot');
  var editing = null;

  /* быстрые суммы: кратные ставке из настроек (700 → 700, 1400, 2100…) */
  function quickAmounts() {
    var rate = Math.max(1, Math.round(num(state.rate) || 700));
    var out = [];
    for (var i = 1; i <= 5; i++) out.push(rate * i);
    return out;
  }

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
        '<div class="quick">' + quickAmounts().map(function (v) {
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

      '<div class="preview" id="mPreview"></div>' +

      '<div class="modal-actions">' +
        '<button class="btn primary" data-save>' + icon('check') + 'Сохранить</button>' +
        (existing ? '<button class="btn danger" data-remove>' + icon('trash') + 'Удалить</button>' : '') +
        '<button class="btn ghost" data-close>Отмена</button>' +
      '</div>' +
    '</div>';

    modalRoot.classList.add('open');
    document.body.style.overflow = 'hidden';

    var totalEl = $('#mTotal'), cutEl = $('#mCut'), dateEl = $('#mDate');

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
        note: existing ? existing.note : ''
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

  /* ============================================================
     МОДАЛКА ЗАКАЗА
     ============================================================ */
  var orderEditing = null;
  /* id, под которым заказ будет сохранён. Для нового заказа выдаём сразу,
     чтобы фото накладной запомнили, к какому заказу относятся. */
  var orderFormId = null;
  var orderPhotos = [];     // id фото, привязанных к форме
  var newPhotoIds = [];     // добавленные в этой сессии — удаляем при отмене
  var activeVoiceStop = null;   // остановка диктовки при закрытии формы

  /* ---------- просмотр заказа: только чтение ---------- */
  function openOrderView(id) {
    var o = state.orders.filter(function (x) { return x.id === id; })[0];
    if (!o) return;

    var hasPhone = o.phone.replace(/\D/g, '').length >= 5;
    var st = o.status || 'new';

    function row(ico, label, value, extra) {
      if (!value) return '';
      return '<div class="ov-row">' +
        '<span class="ov-ico">' + icon(ico) + '</span>' +
        '<span class="ov-label">' + esc(label) + '</span>' +
        '<span class="ov-value">' + esc(value) + (extra || '') + '</span>' +
      '</div>';
    }

    modalRoot.innerHTML = '<div class="modal modal-view" role="dialog" aria-modal="true" aria-labelledby="ovTitle">' +
      '<div class="modal-head">' +
        '<div><h3 id="ovTitle">' + (o.number ? 'Заказ № ' + esc(o.number) : 'Заказ') + '</h3>' +
          '<p>' + humanDate(o.date) + ' · ' + STATUS_LABEL[st] + (o.logged ? ' · в смене' : '') + '</p></div>' +
        '<button class="icon-btn" data-close aria-label="Закрыть">' + icon('x') + '</button>' +
      '</div>' +

      (o.amount > 0
        ? '<div class="ov-amount"><span>Сумма заказа</span><b>' + money(o.amount) + '</b></div>'
        : '') +

      '<div class="ov-list">' +
        row('journal', 'Заказчик', o.customer) +
        (tipOfOrder(o.id) > 0 ? row('cash', 'Чаевые', '+' + money(tipOfOrder(o.id))) : '') +
        row('metro', 'Метро', o.metro) +
        row('pin', 'Адрес', o.address) +
        row('phone', 'Телефон', formatPhone(o.phone)) +
        row('coins', 'Доставка', o.amount > 0 ? money(o.amount) : '') +
        (o.total > 0 && o.total !== o.amount ? row('wallet', 'Итого', money(o.total)) : '') +
        row('cash', 'Оплата',
          o.paid === 'yes' ? 'оплачен полностью'
            : o.paid === 'partial' ? 'не полностью · доплатить ' + money(num(o.due))
            : 'не оплачен' + (orderSum(o) > 0 ? ' · ' + money(orderSum(o)) : ''),
          '<button type="button" class="ov-pay-edit" data-ovpay="' + esc(o.id) + '">изменить</button>') +
        row('journal', 'Заметка', o.note) +
      '</div>' +

      (o.photos.length
        ? '<div class="field"><span>Фото накладной</span><div class="ov-photos" id="ovPhotos">' +
            o.photos.map(function (pid) {
              return '<figure class="ov-photo" data-open-photo="' + esc(pid) + '">' +
                '<span class="photo-load">' + icon('image') + '</span></figure>';
            }).join('') +
          '</div></div>'
        : '') +

      '<div class="ov-actions">' +
        (hasPhone ? '<a class="btn primary" href="tel:' + esc(telHref(o.phone)) + '">' + icon('phone') + 'Позвонить</a>' : '') +
        (o.address ? '<a class="btn" href="' + esc(mapUrl(o.address)) + '" target="_blank" rel="noopener">' + icon('map') + 'На карте</a>' : '') +
        (o.address ? '<a class="btn" href="' + esc(routeUrl(o.address)) + '" data-route="' + esc(o.address) + '" target="_blank" rel="noopener">' + icon('route') + 'Маршрут</a>' : '') +
        (o.address ? '<button class="btn" data-ocopy="' + esc(o.id) + '">' + icon('copy') + 'Адрес</button>' : '') +
      '</div>' +

      '<div class="modal-actions">' +
        '<button class="btn" data-oedit="' + esc(o.id) + '">' + icon('pencil') + 'Изменить</button>' +
        (st !== 'done'
          ? '<button class="btn danger block" data-ostatus="done" data-id="' + esc(o.id) + '">' + icon('x') + 'Закрыть заказ</button>'
          : '') +
        '<button class="btn ghost" data-close>Закрыть</button>' +
      '</div>' +
    '</div>';

    modalRoot.classList.add('open');
    document.body.style.overflow = 'hidden';

    /* маршрут из просмотра тоже должен знать, где я */
    if (!readPos()) getPos(refreshRouteLinks);

    /* грузим миниатюры накладных */
    o.photos.forEach(function (pid) {
      window.KugooPhotos.get(pid).then(function (rec) {
        var fig = $('.ov-photo[data-open-photo="' + pid + '"]');
        if (!fig || !rec || !rec.blob) return;
        var url = URL.createObjectURL(rec.blob);
        fig.innerHTML = '<img src="' + url + '" alt="Накладная">';
      }).catch(function () {});
    });

    $$('[data-close]', modalRoot).forEach(function (b) {
      b.addEventListener('click', closeViewModal);
    });
    modalRoot.addEventListener('mousedown', function (ev) {
      if (ev.target === modalRoot) closeViewModal();
    });
  }

  function closeViewModal() {
    if (modalRoot._onPaste) {
      document.removeEventListener('paste', modalRoot._onPaste);
      modalRoot._onPaste = null;
    }
    modalRoot.classList.remove('open');
    modalRoot.innerHTML = '';
    document.body.style.overflow = '';
  }

  /* ---------- разбор строки «Покупатель: Имя, Адрес, тел. +7…» ----------
     Вся логика живёт в addr.js (window.KugooAddr) — она общая с ocr.js,
     чтобы скан и ручной ввод разбирали адрес одинаково. */
  var addr = window.KugooAddr || {};

  function extractPhone(s) { return addr.extractPhone ? addr.extractPhone(s) : { phone: '', rest: String(s || '') }; }
  function stripPhoneLabel(s) { return addr.stripPhoneLabel ? addr.stripPhoneLabel(s) : String(s || ''); }
  function looksLikePersonName(s) { return addr.looksLikePersonName ? addr.looksLikePersonName(s) : false; }
  function isCityPart(s) { return addr.isCityPart ? addr.isCityPart(s) : false; }

  /* { name, address, phone } — имя, адрес и телефон по отдельности */
  function splitBuyer(raw) {
    if (addr.splitBuyer) return addr.splitBuyer(raw);
    return { name: '', address: String(raw || ''), phone: '' };
  }

  function cleanPersonName(v) {
    if (addr.cleanPersonName) return addr.cleanPersonName(v);
    return String(v || '').trim().slice(0, 80);
  }

  /* адрес: только адрес — имя и телефон вырезаны */
  function cleanAddress(v) {
    if (addr.cleanAddress) return addr.cleanAddress(v);
    return String(v || '').trim().slice(0, 240);
  }

  function openOrder(id, presetDate) {
    var existing = id ? state.orders.filter(function (o) { return o.id === id; })[0] : null;
    orderEditing = existing ? existing.id : null;
    orderPhotos = existing ? existing.photos.slice() : [];
    newPhotoIds = [];

    var o = existing || normalizeOrder({
      date: presetDate || iso(today()),
      shiftDay: presetDate || iso(today()),
      paid: 'no'
    });
    /* у нового заказа id уже есть — фото должны знать его сразу */
    orderFormId = existing ? existing.id : o.id;
    var d = fromISO(o.date);

    modalRoot.innerHTML = '<div class="modal modal-wide" role="dialog" aria-modal="true" aria-labelledby="oTitle">' +
      '<div class="modal-head">' +
        '<div><h3 id="oTitle">' + (existing ? 'Заказ' : 'Новый заказ') + '</h3>' +
        '<p>' + WEEKDAYS_FULL[d.getDay()] + ', ' + humanDate(o.date) + '</p></div>' +
        '<button class="icon-btn" data-close aria-label="Закрыть">' + icon('x') + '</button>' +
      '</div>' +

      (existing
        ? ''
        : '<div class="new-order-status">' + icon('clock') + 'Новый заказ всегда «в работе»</div>') +

      /* фото */
      '<div class="field"><span>Фото накладной</span>' +
        '<div class="dropzone" id="dropZone" tabindex="0" role="button">' +
          '<span class="dz-ico">' + icon('camera') + '</span>' +
          '<b>Добавить накладную</b>' +
          '<small>Камера, галерея или файл</small>' +
          '<input type="file" id="photoInput" accept="image/*" capture="environment" multiple hidden>' +
        '</div>' +
        '<div class="voice-row">' +
          '<button type="button" class="voice-btn" data-voice>' + icon('mic') +
            '<span>Продиктовать накладную</span></button>' +
        '</div>' +
        '<div class="voice-box" id="voiceBox" hidden>' +
          '<div class="voice-head">' +
            '<span class="voice-pulse"></span>' +
            '<b id="voiceState">Слушаю…</b>' +
            '<button type="button" class="icon-btn" data-voice-stop aria-label="Остановить">' + icon('stop') + '</button>' +
          '</div>' +
          '<div class="voice-text" id="voiceText"></div>' +
        '</div>' +
        '<div class="photo-grid" id="photoGrid"></div>' +
        '<div class="ocr-box" id="ocrBox" hidden>' +
          '<div class="ocr-head">' +
            '<span class="ocr-spin"></span>' +
            '<b id="ocrText">Готовлю скан…</b>' +
          '</div>' +
          '<div class="ocr-bar"><span id="ocrBar" style="width:0%"></span></div>' +
          '<div class="ocr-found" id="ocrFound"></div>' +
        '</div>' +
      '</div>' +

      '<div class="form-grid">' +
        '<label class="field"><span>Номер заказа</span>' +
          '<input type="text" id="oNumber" maxlength="40" placeholder="например 001234" value="' + esc(o.number) + '">' +
        '</label>' +
        '<label class="field"><span>Дата</span>' +
          '<input type="date" id="oDate" value="' + esc(o.date) + '">' +
        '</label>' +
      '</div>' +

      '<label class="field"><span>День смены</span>' +
        '<input type="date" id="oShiftDay" value="' + esc(o.shiftDay || o.date) + '">' +
        '<small class="hint">В какой день засчитать заказ. Накладная может быть вчерашней — предзаказ уйдёт в смену этого дня.</small>' +
      '</label>' +

      '<div class="form-grid">' +
        '<label class="field"><span>Заказчик</span>' +
          '<input type="text" id="oCustomer" maxlength="80" placeholder="Имя" value="' + esc(o.customer) + '">' +
        '</label>' +
        '<label class="field"><span>Телефон</span>' +
          '<input type="tel" id="oPhone" maxlength="20" inputmode="tel" placeholder="+7 999 123-45-67" value="' + esc(o.phone) + '">' +
        '</label>' +
      '</div>' +

      '<label class="field"><span>Адрес</span>' +
        '<input type="text" id="oAddress" maxlength="500" placeholder="улица, дом, квартира" value="' + esc(o.address) + '">' +
      '</label>' +

      '<label class="field"><span>Метро <em class="auto-mark">само</em></span>' +
        '<div class="metro-wrap">' +
          '<input type="text" id="oMetro" maxlength="60" placeholder="определится по адресу" value="' + esc(o.metro) + '" autocomplete="off">' +
          '<button type="button" class="metro-pick" data-act="metro-list" aria-label="Выбрать станцию" title="Выбрать из списка">' + icon('search') + '</button>' +
        '</div>' +
        '<small class="hint" id="oMetroHint">ближайшая станция подставится по адресу</small>' +
      '</label>' +

      '<div class="form-grid">' +
        '<label class="field"><span>Доставка, ₽</span>' +
          '<input type="text" id="oAmount" inputmode="decimal" placeholder="0" value="' +
            moneyInput(o.amount || Math.round(num(state.rate) || 700)) + '">' +
        '</label>' +
        '<label class="field"><span>Итого по накладной, ₽</span>' +
          '<input type="text" id="oTotal" inputmode="decimal" placeholder="из накладной" value="' + moneyInput(o.total) + '">' +
        '</label>' +
      '</div>' +

      /* оплата: да / нет / частично */
      '<div class="field pay-field"><span>Оплата</span>' +
        '<div class="seg pay-seg" data-seg="oPaid">' +
          '<button type="button" data-val="no"' + (o.paid === 'no' ? ' class="on"' : '') + '>' +
            icon('x') + 'не оплачен</button>' +
          '<button type="button" data-val="yes"' + (o.paid === 'yes' ? ' class="on"' : '') + '>' +
            icon('check') + 'оплачен</button>' +
          '<button type="button" data-val="partial"' + (o.paid === 'partial' ? ' class="on"' : '') + '>' +
            icon('cash') + 'не полностью</button>' +
        '</div>' +
        '<div class="pay-due" id="payDue"' + (o.paid === 'partial' ? '' : ' hidden') + '>' +
          '<label class="field"><span>Сколько осталось доплатить, ₽</span>' +
            '<input type="text" id="oDue" inputmode="decimal" placeholder="0" value="' + moneyInput(o.due) + '">' +
          '</label>' +
        '</div>' +
      '</div>' +

      (existing
        ? '<div class="field"><span>Статус</span>' +
            '<div class="seg" data-seg="oStatus">' +
              '<button type="button" data-val="new"' + (o.status !== 'done' ? ' class="on"' : '') + '>в работе</button>' +
              '<button type="button" data-val="done"' + (o.status === 'done' ? ' class="on"' : '') + '>выдан</button>' +
            '</div>' +
          '</div>'
        : '') +

      '<div class="modal-actions">' +
        '<button class="btn primary" data-osave>' + icon('check') + 'Сохранить</button>' +
        (existing ? '<button class="btn danger" data-oremove>' + icon('trash') + 'Удалить</button>' : '') +
        '<button class="btn ghost" data-close>Отмена</button>' +
      '</div>' +
    '</div>';

    modalRoot.classList.add('open');
    document.body.style.overflow = 'hidden';

    var dropZone = $('#dropZone');
    var input = $('#photoInput');

    function renderPhotos() {
      var grid = $('#photoGrid');
      if (!orderPhotos.length) { grid.innerHTML = ''; return; }
      grid.innerHTML = orderPhotos.map(function (pid, i) {
        return '<figure class="photo-item" data-pid="' + esc(pid) + '">' +
          '<span class="photo-load">' + icon('image') + '</span>' +
          '<button type="button" class="photo-del" data-pdel="' + esc(pid) + '" aria-label="Удалить фото">' + icon('x') + '</button>' +
        '</figure>';
      }).join('');
      orderPhotos.forEach(function (pid) {
        window.KugooPhotos.get(pid).then(function (rec) {
          if (!rec || !rec.blob) return;
          var fig = $('[data-pid="' + pid + '"]');
          if (!fig) return;
          var url = URL.createObjectURL(rec.blob);
          fig.innerHTML = '<img src="' + url + '" alt="Накладная" data-open-photo="' + esc(pid) + '">' +
            '<button type="button" class="photo-del" data-pdel="' + esc(pid) + '" aria-label="Удалить фото">' + icon('x') + '</button>';
        }).catch(function () { /* ignore */ });
      });
    }

    /* ---------- скан + распознавание ---------- */
    var orderStatus = o.status || 'new';
    var ocrTextAll = o.ocrText || '';
    var autoFilled = {};
    var touched = {};
    var ocrSetting = false;

    /* что человек поправил руками — OCR это не трогает; а вот поля,
       которые просто заполнены значением по умолчанию (дата — сегодня),
       распознавание может заменить на то, что в накладной */
    function onFormInput(e) {
      var t = e.target;
      if (!t || !t.id || ocrSetting) return;
      touched['#' + t.id] = true;
      autoFilled['#' + t.id] = false;
    }
    if (modalRoot) {
      if (modalRoot.__ocrInputHandler) modalRoot.removeEventListener('input', modalRoot.__ocrInputHandler);
      modalRoot.__ocrInputHandler = onFormInput;
      modalRoot.addEventListener('input', onFormInput);
    }

    function ocrBox() { return $('#ocrBox'); }

    function setOcrProgress(label, pct) {
      var box = ocrBox();
      if (!box) return;
      box.hidden = false;
      var t = $('#ocrText');
      if (t) t.textContent = label;
      var bar = $('#ocrBar');
      if (bar) bar.style.width = Math.max(0, Math.min(100, pct)) + '%';
    }

  function setField(sel, value, force) {
      var el = $(sel);
      if (!el || value === '' || value === 0 || value === null || value === undefined) return false;
      var str = String(value);
      var isAuto = autoFilled[sel];
      /* не затираем только то, что человек ввёл сам; значение
         по умолчанию (например, дата «сегодня») заменить можно */
      if (!force && el.value && !isAuto && touched[sel]) return false;
      el.value = str;
      ocrSetting = true;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      ocrSetting = false;
      autoFilled[sel] = true;
      return true;
    }

    function applyParsed(p) {
      var found = [];

      /* если адрес пришёл вместе с именем и телефоном — разбираем на части */
      var fromAddr = splitBuyer(p.address || '');

      /* заказчик — только имя, без адреса и мусора */
      var cleanName = cleanPersonName(p.customer) || fromAddr.name;
      if (cleanName && setField('#oCustomer', cleanName)) found.push('заказчик ' + cleanName);
      if (p.number && setField('#oNumber', p.number)) found.push('номер ' + p.number);

      var phoneVal = p.phone || fromAddr.phone;
      if (phoneVal && setField('#oPhone', phoneVal)) found.push('телефон');

      /* адрес — только адрес, без имени и телефона */
      var cleanAddr = cleanAddress(p.address);
      if (cleanAddr && setField('#oAddress', cleanAddr)) found.push('адрес');

      /* «Итого» — это сумма по накладной (товары + доставка), а не заработок */
      var invoiceTotal = num(p.total) > 0 ? num(p.total) : 0;
      if (invoiceTotal && setField('#oTotal', moneyInput(invoiceTotal))) {
        found.push('итого ' + money(invoiceTotal));
      }

      /* заработок — сумма из строки «Доставка»; если её нет — ставка */
      var rate = Math.round(num(state.rate) || 700);
      var deliveryRaw = num(p.amount);
      var deliveryAmount = (deliveryRaw > 0 && deliveryRaw >= rate * 0.4 &&
        deliveryRaw <= rate * 2.5 &&
        !(invoiceTotal > rate * 1.5 && deliveryRaw >= invoiceTotal - 0.01) &&
        (!invoiceTotal || deliveryRaw <= invoiceTotal + 0.01)) ? deliveryRaw : rate;
      var amountEl = $('#oAmount');
      if (amountEl) {
        amountEl.value = moneyInput(deliveryAmount);
        amountEl.dispatchEvent(new Event('input', { bubbles: true }));
        found.push('доставка ' + money(deliveryAmount));
      }

      if (p.date && setField('#oDate', p.date)) found.push('дата');

      var box = $('#ocrFound');
      if (box) {
        box.innerHTML = found.length
          ? '<b>' + icon('sparkles') + 'Распознано:</b> ' + esc(found.join(' · '))
          : '<b>' + icon('alert') + '</b> Текст прочитан, но поля не нашлись — заполни вручную.';
      }
      var head = $('#ocrText');
      if (head) head.textContent = found.length
        ? 'Готово — проверь поля'
        : 'Скан готов, поля не распознаны';
      var spin = $('.ocr-spin');
      if (spin) spin.classList.add('done');
      var bar = $('#ocrBar');
      if (bar) bar.style.width = '100%';
    }

    function processFile(file) {
      var useScan = state.scanPhotos !== false;
      var useOcr = state.autoOcr !== false;

      setOcrProgress(useScan ? 'Обрезаю и осветляю…' : 'Загружаю фото…', 8);

      var scanP = useScan && window.KugooScan
        ? window.KugooScan.enhance(file).catch(function () { return null; })
        : Promise.resolve(null);

      return scanP.then(function (scan) {
        var blob = scan ? scan.blob : file;
        setOcrProgress(useOcr ? 'Ищу текст на фото…' : 'Сохраняю…', useOcr ? 16 : 90);

        return window.KugooPhotos.save(blob, { order: orderFormId }, {
          prepared: !!scan,
          width: scan ? scan.width : 0,
          height: scan ? scan.height : 0,
          scan: false
        }).then(function (rec) {
          orderPhotos.push(rec.id);
          newPhotoIds.push(rec.id);
          renderPhotos();

          if (!useOcr || !window.KugooOcr) {
            setOcrProgress('Скан сохранён', 100);
            return rec;
          }

          setOcrProgress('Распознаю текст…', 22);
          return runInvoiceOcr(file, blob, num(state.rate) || 700, function (label, pct) {
            setOcrProgress(label, pct);
          }).then(function (r) {
            ocrTextAll = (ocrTextAll ? ocrTextAll + '\n\n' : '') + (r.text || '');
            applyParsed(r.parsed || {});
            return rec;
          }).catch(function () {
            var head = $('#ocrText');
            if (head) head.textContent = 'Не удалось распознать — заполни вручную';
            var spin = $('.ocr-spin');
            if (spin) spin.classList.add('done');
          });
        });
      }).catch(function () {
        var head = $('#ocrText');
        if (head) head.textContent = 'Не удалось обработать фото';
      });
    }

    function addFiles(files) {
      if (!files || !files.length) return;
      if (!window.KugooPhotos || !window.KugooPhotos.available) {
        toast('Браузер не поддерживает хранение фото');
        return;
      }
      var room = 12 - orderPhotos.length;
      if (room <= 0) { toast('Максимум 12 фото на заказ'); return; }
      var list = Array.prototype.slice.call(files).filter(function (f) {
        return /^image\//.test(f.type || '');
      }).slice(0, room);

      if (!list.length) { toast('Это не изображения'); return; }

      /* обрабатываем по очереди: скан → сохранение → OCR */
      var chain = Promise.resolve();
      list.forEach(function (f) {
        chain = chain.then(function () { return processFile(f); });
      });

      chain.then(function () {
        toast(list.length === 1 ? 'Накладная добавлена' : 'Накладных добавлено: ' + list.length);
      });
    }

    /* выбор источника: камера, галерея или файлы */
    var input = $('#photoInput');

    function pickPhoto() {
      openPhotoSource(function (how) {
        /* на мобильном capture работает только если input уже есть на странице */
        if (how === 'camera') {
          input.setAttribute('capture', 'environment');
          input.removeAttribute('multiple');
        } else {
          input.removeAttribute('capture');
          input.setAttribute('multiple', '');
        }
        input.click();
      });
    }

    dropZone.addEventListener('click', pickPhoto);
    dropZone.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickPhoto(); }
    });
    input.addEventListener('change', function () {
      addFiles(input.files);
      input.value = '';
      /* сбрасываем атрибуты, чтобы следующий выбор был с дефолтными */
      input.removeAttribute('capture');
      input.setAttribute('multiple', '');
    });

    ['dragenter', 'dragover'].forEach(function (ev) {
      dropZone.addEventListener(ev, function (e) {
        e.preventDefault(); e.stopPropagation();
        dropZone.classList.add('over');
      });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      dropZone.addEventListener(ev, function (e) {
        e.preventDefault(); e.stopPropagation();
        dropZone.classList.remove('over');
      });
    });
    dropZone.addEventListener('drop', function (e) {
      if (e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files);
    });

    /* ---------- диктовка накладной голосом ----------
       Продиктовал текст накладной — он распознаётся тем же разбором,
       что и скан, и поля заполняются сами. Работает в Chrome/Android. */
    var recog = null, voiceOn = false, voiceFinal = '';

    /* движок ищем в момент старта: так работает и после обновления браузера */
    function speechEngine() {
      return window.SpeechRecognition || window.webkitSpeechRecognition || null;
    }

    function voiceBox() { return $('#voiceBox'); }
    function voiceTextEl() { return $('#voiceText'); }
    function voiceStateEl() { return $('#voiceState'); }

    function voiceSet(text) {
      var st = voiceStateEl();
      if (st) st.textContent = text;
    }

    function voiceStop() {
      if (recog) {
        try { recog.stop(); } catch (e) { /* уже остановлен */ }
      }
      voiceOn = false;
      var box = voiceBox();
      if (box) box.classList.remove('listening');
      var btn = $('[data-voice]', modalRoot);
      if (btn) {
        btn.classList.remove('on');
        btn.innerHTML = icon('mic') + '<span>Продиктовать накладную</span>';
      }
    }

    function voiceFinish() {
      var text = (voiceFinal || '').trim();
      voiceStop();
      if (!text) {
        toast('Ничего не расслышал — попробуй ещё раз');
        return;
      }

      var rate = Math.round(num(state.rate) || 700);
      var parsed = window.KugooOcr ? window.KugooOcr.parse(text, rate) : {};
      applyParsed(parsed);

      var box = voiceBox();
      if (box) {
        box.hidden = false;
        box.classList.remove('listening');
      }
      voiceSet('Готово — проверь поля');
      var t = voiceTextEl();
      if (t) t.textContent = text;
      toast('Накладная записана голосом');
    }

    function voiceStart() {
      var SR = speechEngine();
      if (!SR) {
        toast('Браузер не поддерживает диктовку. Открой в Chrome');
        return;
      }
      if (voiceOn) { voiceStop(); return; }

      voiceFinal = '';
      recog = new SR();
      recog.lang = 'ru-RU';
      recog.continuous = true;
      recog.interimResults = true;
      recog.maxAlternatives = 1;

      recog.onstart = function () {
        voiceOn = true;
        var box = voiceBox();
        if (box) { box.hidden = false; box.classList.add('listening'); }
        var t = voiceTextEl();
        if (t) t.textContent = '';
        voiceSet('Слушаю… говори адрес, имя и телефон');
        var btn = $('[data-voice]', modalRoot);
        if (btn) {
          btn.classList.add('on');
          btn.innerHTML = icon('stop') + '<span>Остановить</span>';
        }
      };

      recog.onresult = function (e) {
        var interim = '';
        for (var i = e.resultIndex; i < e.results.length; i++) {
          var r = e.results[i];
          if (r.isFinal) voiceFinal += r[0].transcript + ' ';
          else interim += r[0].transcript;
        }
        var t = voiceTextEl();
        if (t) t.textContent = (voiceFinal + interim).trim();
      };

      recog.onerror = function (e) {
        voiceOn = false;
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
          voiceSet('Нет доступа к микрофону');
          toast('Разреши микрофон в браузере');
        } else if (e.error === 'no-speech') {
          voiceSet('Не слышно — попробуй ближе к микрофону');
        } else {
          voiceSet('Не получилось распознать');
        }
        voiceStop();
      };

      recog.onend = function () {
        /* остановилось само (тишина) — забираем что услышали */
        if (voiceOn) voiceFinish();
        else voiceStop();
      };

      try { recog.start(); } catch (e) { toast('Не удалось включить микрофон'); }
    }

    var voiceBtn = $('[data-voice]', modalRoot);
    if (voiceBtn) {
      voiceBtn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        voiceStart();
      });
    }
    var voiceStopBtn = $('[data-voice-stop]', modalRoot);
    if (voiceStopBtn) {
      voiceStopBtn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        voiceFinish();
      });
    }
    activeVoiceStop = voiceStop;

    function onPaste(e) {
      if (!modalRoot.classList.contains('open')) return;
      var items = (e.clipboardData && e.clipboardData.items) || [];
      var files = [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.indexOf('image') === 0) {
          var f = items[i].getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length) { e.preventDefault(); addFiles(files); }
    }
    document.addEventListener('paste', onPaste);
    modalRoot._onPaste = onPaste;

    modalRoot.addEventListener('click', function (e) {
      var pd = e.target.closest('[data-pdel]');
      if (pd) {
        var pid = pd.getAttribute('data-pdel');
        orderPhotos = orderPhotos.filter(function (x) { return x !== pid; });
        var ni = newPhotoIds.indexOf(pid);
        if (ni > -1) { newPhotoIds.splice(ni, 1); window.KugooPhotos.del(pid).catch(function () {}); }
        renderPhotos();
        return;
      }
      var op = e.target.closest('[data-open-photo]');
      if (op) { openPhotoViewer(op.getAttribute('data-open-photo')); return; }
    });

    $$('[data-close]', modalRoot).forEach(function (b) {
      b.addEventListener('click', function () { cancelOrder(); });
    });
    modalRoot.addEventListener('mousedown', function (ev) {
      if (ev.target === modalRoot) cancelOrder();
    });

    /* доставка по умолчанию — ставка из настроек, её можно изменить вручную */
    var amountEl = $('#oAmount');
    if (amountEl && !amountEl.value) amountEl.value = nf.format(Math.round(num(state.rate) || 700));

    /* выбор станции из списка — если авто не сработало */
    var metroPick = $('.metro-pick', modalRoot);
    if (metroPick) {
      metroPick.addEventListener('click', function () {
        openMetroList(function (name) {
          if (metroEl) { metroEl.value = name; metroEl.dispatchEvent(new Event('change', { bubbles: true })); }
        });
      });
    }

    /* метро подставляется само: из адреса или из прошлых заказов */
    var addrEl = $('#oAddress');
    var metroEl = $('#oMetro');

    function normAddr(s) {
      return String(s || '').toLowerCase()
        .replace(/[.,;]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    }

    function guessMetro(address) {
      var a = String(address || '');
      /* 1. прямо в адресе написано «м. Лубянка» или «метро Лубянка» */
      var m = a.match(/(?:^|[\s,(])(?:м|метро)[.\s]+([А-ЯЁA-Z][А-Яа-яЁёA-Za-z\-\s]{2,28})/);
      if (m) {
        return m[1].replace(/\s*[.,)].*$/, '').trim();
      }

      /* 2. такой же адрес уже был — берём метро оттуда */
      var key = normAddr(a);
      if (key.length < 6) return '';

      var hit = state.orders.filter(function (o) {
        return o.metro && normAddr(o.address) === key;
      })[0];
      if (hit) return hit.metro;

      /* 3. похожий адрес: совпадает улица и дом */
      var parts = key.match(/^(.{8,})/);
      if (parts) {
        var pref = parts[1].slice(0, 14);
        var near = state.orders.filter(function (o) {
          return o.metro && normAddr(o.address).indexOf(pref) === 0;
        })[0];
        if (near) return near.metro;
      }

      /* 4. локально: станция называется как улица в адресе */
      if (window.KugooMetro && window.KugooMetro.fromAddress) {
        var la = window.KugooMetro.fromAddress(a);
        if (la && la.name) return la.name;
      }
      return '';
    }

    function autoMetro() {
      if (!addrEl || !metroEl) return;
      if (metroEl.value.trim()) return;           // уже заполнено — не трогаем
      var addr = addrEl.value.trim();
      if (addr.length < 5) return;

      /* 1. быстрые локальные варианты: текст адреса или прошлые заказы */
      var g = guessMetro(addr);
      if (g) { setMetro(g); return; }

      /* 2. настоящий поиск: адрес → координаты → ближайшая станция.
         В локальном режиме (по умолчанию) в сеть не ходим — станцию
         можно выбрать из списка или вписать руками. */
      if (state.localOnly !== false) {
        var hintLocal = $('#oMetroHint');
        if (hintLocal) hintLocal.textContent = 'локально: выбери станцию из списка или впиши вручную';
        metroEl.placeholder = 'например Лубянка';
        return;
      }
      if (!window.KugooMetro) return;

      metroEl.classList.add('searching');
      metroEl.placeholder = 'ищу метро…';

      window.KugooMetro.detect(addr).then(function (res) {
        metroEl.classList.remove('searching');
        metroEl.placeholder = 'например Лубянка';
        if (!res || !res.name) return;
        if (metroEl.value.trim()) return;   // успели ввести вручную
        setMetro(res.name, res.km);
      }).catch(function () {
        metroEl.classList.remove('searching');
        metroEl.placeholder = 'например Лубянка';
      });
    }

    function setMetro(name, km) {
      if (!metroEl) return;
      metroEl.value = name;
      metroEl.classList.add('autofilled');
      setTimeout(function () { metroEl.classList.remove('autofilled'); }, 1400);

      var hint = $('#oMetroHint');
      if (hint) {
        hint.textContent = km > 0
          ? 'ближайшая станция · ' + km + ' км от адреса'
          : 'определено по адресу';
      }
    }

    if (addrEl) {
      addrEl.addEventListener('blur', autoMetro);
      addrEl.addEventListener('change', autoMetro);
    }

    $$('[data-seg="oStatus"] button', modalRoot).forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        orderStatus = b.getAttribute('data-val');
        $$('[data-seg="oStatus"] button', modalRoot).forEach(function (x) {
          x.classList.toggle('on', x === b);
        });
        if (orderStatus === 'done') {
          toast('Выдан — сумма сразу пойдёт в накопления');
        }
      });
    });

    /* ---------- оплата ---------- */
    var payState = o.paid || 'no';

    function paintPay() {
      var wrap = $('#payDue');
      if (wrap) wrap.hidden = payState !== 'partial';
      $$('[data-seg="oPaid"] button', modalRoot).forEach(function (x) {
        x.classList.toggle('on', x.getAttribute('data-val') === payState);
      });

      /* при переходе на «не полностью» подставляем всю сумму заказа */
      if (payState === 'partial') {
        var dueEl = $('#oDue');
        if (dueEl && !parseNum(dueEl.value)) {
          var sum = parseNum($('#oTotal').value) || parseNum($('#oAmount').value);
          if (sum > 0) dueEl.value = moneyInput(sum);
        }
      }
    }

    $$('[data-seg="oPaid"] button', modalRoot).forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        payState = b.getAttribute('data-val');
        paintPay();
        if (payState === 'yes') toast('Отмечено: оплачен полностью');
        else if (payState === 'partial') toast('Укажи, сколько осталось доплатить');
      });
    });

    var dueInput = $('#oDue');
    if (dueInput) {
      dueInput.addEventListener('input', function () {
        var v = parseNum(dueInput.value);
        dueInput.value = v ? moneyInput(v) : '';
      });
    }
    paintPay();

    $('[data-osave]', modalRoot).addEventListener('click', function () {
      var amount = Math.max(0, parseNum($('#oAmount').value));
      var totalEl = $('#oTotal');
      var total = totalEl ? Math.max(0, parseNum(totalEl.value)) : 0;
      var data = normalizeOrder({
        id: orderFormId || ('o' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)),
        number: $('#oNumber').value.trim(),
        date: $('#oDate').value || iso(today()),
        shiftDay: ($('#oShiftDay') && $('#oShiftDay').value) || iso(today()),
        customer: $('#oCustomer').value.trim(),
        phone: $('#oPhone').value.trim(),
        address: $('#oAddress').value.trim(),
        metro: $('#oMetro').value.trim(),
        amount: amount,
        total: total,
        paid: payState,
        due: payState === 'partial' ? Math.max(0, parseNum($('#oDue').value)) : 0,
        note: existing ? existing.note : '',
        photos: orderPhotos,
        status: orderStatus,
        logged: existing ? existing.logged : false,
        shiftId: existing ? existing.shiftId : '',
        ocrText: ocrTextAll,
        created: existing ? existing.created : Date.now()
      });

      if (!data.customer && !data.address && !data.phone && !data.number && !orderPhotos.length) {
        toast('Заполни хотя бы адрес или добавь фото');
        return;
      }

      if (orderEditing) {
        state.orders = state.orders.map(function (x) { return x.id === orderEditing ? data : x; });
      } else {
        state.orders.push(data);
      }
      save();
      finishOrderModal();
      render();
      toast(orderEditing ? 'Заказ обновлён' : 'Заказ добавлен');
    });

    var rm = $('[data-oremove]', modalRoot);
    if (rm) rm.addEventListener('click', function () {
      removeOrder(orderEditing);
      finishOrderModal();
    });

    renderPhotos();
    setTimeout(function () { $('#oCustomer').focus(); }, 80);
  }

  function finishOrderModal() {
    if (activeVoiceStop) { try { activeVoiceStop(); } catch (e) {} activeVoiceStop = null; }
    if (modalRoot._onPaste) {
      document.removeEventListener('paste', modalRoot._onPaste);
      modalRoot._onPaste = null;
    }
    closeModal();
    orderEditing = null;
    orderFormId = null;
    orderPhotos = [];
    newPhotoIds = [];
  }

  function cancelOrder() {
    // фото, добавленные в отменённой форме, не должны остаться мусором
    newPhotoIds.forEach(function (pid) {
      window.KugooPhotos.del(pid).catch(function () {});
    });
    newPhotoIds = [];
    finishOrderModal();
  }

  function removeOrder(id) {
    var idx = state.orders.findIndex(function (o) { return o.id === id; });
    if (idx < 0) return;
    var removed = state.orders[idx];
    state.orders.splice(idx, 1);
    save();
    render();
    toast('Заказ удалён', {
      label: 'Отменить',
      run: function () {
        state.orders.push(removed);
        save();
        render();
        toast('Восстановлено');
      }
    });
  }

  /* «Выдан»: заказ закрывается, деньги сразу идут в накопления */
  /* закрыл заказ = выдал его и получил деньги.
     Поэтому любой переход в «выдан» автоматически делает заказ оплаченным. */
  function markOrderPaid(o) {
    if (!o) return false;
    var changed = o.paid !== 'yes' || num(o.due) !== 0;
    o.paid = 'yes';
    o.due = 0;
    return changed;
  }

  function setOrderStatus(id, status) {
    if (['new', 'done'].indexOf(status) < 0) return;
    var o = state.orders.filter(function (x) { return x.id === id; })[0];
    if (!o) return;
    var was = o.status;
    if (was === status) return;

    /* запоминаем оплату, чтобы «Отменить» вернуло как было */
    var prevPaid = o.paid, prevDue = num(o.due);

    o.status = status;
    o.done = status === 'done';
    if (status !== 'done') o.logged = false;
    var paidNow = status === 'done' ? markOrderPaid(o) : false;
    save();
    render();

    var after = stats();
    if (status === 'done') {
      toast('Выдан · +' + money(o.amount) +
        (paidNow ? ' · отмечен оплаченным' : '') +
        '. Осталось ' + money(after.left), {
        label: 'Отменить',
        run: function () {
          o.status = was;
          o.done = was === 'done';
          o.paid = prevPaid;
          o.due = prevDue;
          if (was !== 'done') o.logged = false;
          save();
          render();
          toast('Вернул в работу');
        }
      });
      /* сразу спрашиваем про чаевые — это тоже деньги за смену */
      openTips(o);
    } else {
      toast('Вернул в работу · минус ' + money(o.amount) + ' из накоплений');
    }
  }

  /* ---------- чаевые после закрытия заказа ----------
     Спрашиваем один раз и коротко: дали или нет и сколько.
     Сумма уходит в приход этого дня, то есть и в копилку, и в смену. */
  function openTips(order) {
    /* Чаевые — часть денег того дня, к которому относится заказ.
       Раньше они всегда падали на сегодня, и старые заказы
       раздували сегодняшнюю смену. */
    var dayKey = shiftDayOf(order) || iso(today());
    var existingTips = (state.deposits || []).filter(function (d) {
      return d && order.id && d.orderId === order.id;
    });
    var hadTip = existingTips.reduce(function (a, d) { return a + num(d.amount); }, 0);

    modalRoot.innerHTML = '<div class="modal tips-modal" role="dialog" aria-modal="true" aria-labelledby="tpTitle">' +
      '<div class="modal-head">' +
        '<div><h3 id="tpTitle">' + (hadTip > 0 ? 'Чаевые по заказу' : 'Дали чаевые?') + '</h3>' +
        '<p>' + esc(order.number ? 'Заказ № ' + order.number : 'Заказ') +
          (order.customer ? ' · ' + esc(order.customer) : '') +
          ' · ' + humanDate(dayKey) + '</p></div>' +
        '<button class="icon-btn" data-close aria-label="Закрыть">' + icon('x') + '</button>' +
      '</div>' +

      '<div class="tips-choices">' +
        '<button type="button" class="tips-choice" data-tip="no">' +
          icon('x') + '<b>Нет</b><span>без чаевых</span></button>' +
        '<button type="button" class="tips-choice' + (hadTip > 0 ? ' on' : '') + '" data-tip="yes">' +
          icon('cash') + '<b>Да</b><span>указать сумму</span></button>' +
      '</div>' +

      '<div class="tips-amount" id="tipAmountBox">' +
        '<div class="field"><span>Сколько дали, ₽</span>' +
          '<div class="amount-input"><input type="text" inputmode="decimal" id="tpAmount" placeholder="0" value="' + (hadTip > 0 ? moneyInput(hadTip) : '') + '"><em>₽</em></div>' +
        '</div>' +
        '<div class="quick">' +
          [50, 100, 200, 300, 500].map(function (v) {
            return '<button type="button" data-tpquick="' + v + '">' + nf.format(v) + '</button>';
          }).join('') +
        '</div>' +
      '</div>' +

      '<div class="modal-actions">' +
        '<button class="btn primary" data-tpsave>' + icon('check') + 'Готово</button>' +
        '<button class="btn ghost" data-close>Пропустить</button>' +
      '</div>' +
    '</div>';

    modalRoot.classList.add('open');
    document.body.style.overflow = 'hidden';

    var mode = 'yes';
    var amountEl = $('#tpAmount');
    var box = $('#tipAmountBox');

    $$('[data-tip]', modalRoot).forEach(function (b) {
      b.addEventListener('click', function () {
        mode = b.getAttribute('data-tip');
        $$('[data-tip]', modalRoot).forEach(function (x) {
          x.classList.toggle('on', x === b);
        });
        box.hidden = mode !== 'yes';
        if (mode === 'yes') setTimeout(function () { amountEl.focus(); }, 60);
      });
    });

    $$('[data-tpquick]', modalRoot).forEach(function (b) {
      b.addEventListener('click', function () {
        amountEl.value = nf.format(+b.getAttribute('data-tpquick'));
      });
    });

    amountEl.addEventListener('input', function () {
      var v = parseNum(amountEl.value);
      amountEl.value = moneyInput(v);
    });

    function finish(saveTip) {
      if (saveTip) {
        var v = mode === 'yes' ? parseNum(amountEl.value) : 0;
        if (v > 0 || existingTips.length) {
          /* перезаписываем чаевые заказа: одна сумма, без задвоений */
          state.deposits = (state.deposits || []).filter(function (d) {
            return !(d && order.id && d.orderId === order.id);
          });
          if (v > 0) {
            state.deposits.push(normalizeDeposit({
              date: dayKey,
              amount: v,
              from: 'чаевые',
              note: order.number ? 'Заказ № ' + order.number : '',
              orderId: order.id || ''
            }));
            ensureShiftForDay(dayKey);
            toast('Чаевые ' + (hadTip > 0 ? 'обновлены · ' : '+') + money(v) + ' · ' + humanDate(dayKey) + ' · в копилке ' + money(stats().saved));
          } else {
            toast('Чаевые убраны · ' + humanDate(dayKey));
          }
          cleanupEmptyDay(dayKey);
          save();
          render();
        }
      }
      closeModal();
    }

    $$('[data-close]', modalRoot).forEach(function (b) {
      b.addEventListener('click', function () { finish(false); });
    });
    $('[data-tpsave]', modalRoot).addEventListener('click', function () { finish(true); });

    setTimeout(function () { amountEl.focus(); }, 120);
  }

  /* Закрыть смену: все выданные заказы складываются в одну запись журнала.
     Быстро (из сайдбара) — только если заказов 3 и больше.
     Меньше — через раздел «Смены», там же и подтверждение. */
  /* Найти смену этого дня, в которую можно дописать новые заказы:
     сначала пустую заготовку (её создал приход), потом обычную соло-смену.
     Так ручное закрытие и автозакрытие дают одну строку на день. */
  function dayShiftForAppend(dayKey) {
    var list = state.entries.filter(function (e) { return e && e.date === dayKey; });
    var ph = list.filter(function (e) {
      return num(e.total) === 0 && !String(e.note || '').trim();
    })[0];
    if (ph) return ph;
    return list.filter(function (e) {
      return e.mode === 'solo' && num(e.cut) === 0;
    })[0] || null;
  }

  /* Если в дне осталась только пустая заготовка смены — убираем её. */
  function cleanupEmptyDay(dayKey) {
    var hasOrders = state.orders.some(function (o) { return shiftDayOf(o) === dayKey; });
    var hasMoney = depositsOf(dayKey) > 0 || withdrawnOf(dayKey) > 0;
    if (hasOrders || hasMoney) return;
    state.entries = state.entries.filter(function (e) {
      return !(e && e.date === dayKey && num(e.total) === 0 && !String(e.note || '').trim());
    });
  }

  /* заметка смены по всем заказам, которые в неё вошли */
  function shiftNoteFromOrders(entryId) {
    var linked = state.orders.filter(function (o) { return o.shiftId === entryId; });
    if (!linked.length) return '';
    return 'Смена · ' + linked.length + ' ' + plural(linked.length, 'заказ', 'заказа', 'заказов') +
      ' № ' + linked.map(function (o) { return o.number || '—'; }).slice(0, 8).join(', ');
  }

  /* Добавить заказы в смену дня. Возвращает всё, чтобы можно было отменить. */
  function appendOrdersToShift(dayKey, list) {
    var sum = list.reduce(function (acc, o) { return acc + num(o.amount); }, 0);
    if (sum <= 0) return null;

    var target = dayShiftForAppend(dayKey);
    var id;
    var prevTotal = 0, prevNote = '';
    if (target) {
      id = target.id;
      prevTotal = num(target.total);
      prevNote = target.note || '';
      target.total = num(target.total) + sum;
      target.mode = 'solo';
      target.cut = 0;
    } else {
      id = uid();
      state.entries.push(normalizeEntry({
        id: id, date: dayKey, total: sum, mode: 'solo', cut: 0, note: ''
      }));
    }

    var orderIds = [];
    list.forEach(function (o) {
      o.logged = true;
      o.shiftId = id;
      orderIds.push(o.id);
    });

    var entry = state.entries.filter(function (e) { return e.id === id; })[0];
    if (entry) {
      var linkedNote = shiftNoteFromOrders(id);
      entry.note = linkedNote || prevNote;
    }

    return {
      id: id, sum: sum, count: list.length, dayKey: dayKey,
      orderIds: orderIds, merged: !!target,
      prevTotal: prevTotal, prevNote: prevNote
    };
  }

  /* Отменить добавление заказов в смену (кнопка «Отменить» в тосте). */
  function undoShiftAppend(item) {
    if (!item) return;
    item.orderIds.forEach(function (oid) {
      var o = state.orders.filter(function (x) { return x.id === oid; })[0];
      if (o) { o.logged = false; delete o.shiftId; }
    });
    if (!item.merged) {
      state.entries = state.entries.filter(function (e) { return e.id !== item.id; });
      return;
    }
    var entry = state.entries.filter(function (e) { return e.id === item.id; })[0];
    if (!entry) return;
    entry.total = Math.max(0, num(entry.total) - item.sum);
    var linkedNote = shiftNoteFromOrders(item.id);
    entry.note = linkedNote || item.prevNote || '';
  }

  function closeShift(fromJournal) {
    var pending = state.orders.filter(function (o) { return o.status === 'done' && !o.logged; });
    if (!pending.length) { toast('Нет выданных заказов для смены'); return; }

    if (pending.length < 3 && !fromJournal) {
      goToShiftPanel();
      return;
    }

    /* Смена — это день, а не момент нажатия «Закрыть». Если виснут
       заказы разных дат (вчерашние и сегодняшние), каждый день уходит
       в свою смену. Внутри дня всё складывается в одну строку. */
    var byDay = {};
    pending.forEach(function (o) {
      var k = shiftDayOf(o) || iso(today());
      (byDay[k] = byDay[k] || []).push(o);
    });
    var days = Object.keys(byDay).sort();

    var created = [];
    var totalSum = 0;
    days.forEach(function (dayKey) {
      var res = appendOrdersToShift(dayKey, byDay[dayKey]);
      if (res) { created.push(res); totalSum += res.sum; }
    });

    if (!created.length) { toast('У выданных заказов нет суммы'); return; }

    save();
    render();

    toast('Смена закрыта · ' + money(totalSum) + ' в журнале', {
      label: 'Отменить',
      run: function () {
        created.forEach(undoShiftAppend);
        save();
        render();
        toast('Смена отменена, заказы вернулись в работу');
      }
    });
  }

  /* ============================================================
     АВТОЗАКРЫТИЕ СМЕНЫ В 23:59:59
     В конце дня все заказы за этот день закрываются сами,
     складываются в одну запись журнала и уходят в накопления.
     Если приложение было закрыто — догоняем при следующем запуске.
     ============================================================ */

  /* закрыть все незакрытые заказы одного дня */
  function autoCloseDay(dayKey, opts) {
    opts = opts || {};
    var list = state.orders.filter(function (o) {
      return shiftDayOf(o) === dayKey && !o.logged;
    });
    if (!list.length) return null;

    var sum = list.reduce(function (acc, o) { return acc + num(o.amount); }, 0);
    if (sum <= 0) {
      /* заказы без суммы — просто помечаем, чтобы не висели вечно */
      list.forEach(function (o) { o.logged = true; });
      return null;
    }

    var res = appendOrdersToShift(dayKey, list);
    list.forEach(function (o) {
      if (o.status !== 'done') { o.status = 'done'; o.done = true; }
      markOrderPaid(o);          // закрытый заказ = оплачен
    });

    return res;
  }

  /* догнать пропущенные дни: приложение могло быть закрыто в 23:59.
     Догоняем только последние дни — старые заказы человек закрывает сам,
     иначе автозакрытие «съест» всю историю при первом запуске. */
  var CATCHUP_DAYS = 3;

  function autoCloseCatchUp() {
    if (state.autoClose === false) return 0;

    var todayKey = iso(today());
    var from = new Date(today());
    from.setDate(from.getDate() - CATCHUP_DAYS);
    var fromKey = iso(from);

    var days = {};
    state.orders.forEach(function (o) {
      var sd = shiftDayOf(o);
      if (o.logged || !sd) return;
      if (sd >= todayKey) return;              // сегодняшний день закроет таймер
      if (sd < fromKey) return;                // слишком старая история — не трогаем
      days[sd] = true;
    });

    var keys = Object.keys(days).sort();
    if (!keys.length) return 0;

    var total = 0, closed = 0;
    keys.forEach(function (k) {
      var res = autoCloseDay(k, { auto: true });
      if (res) { total += res.sum; closed++; lastAutoClosed.push(res); }
    });
    if (lastAutoClosed.length > 14) lastAutoClosed = lastAutoClosed.slice(-14);

    if (closed) {
      save();
      render();
      toast('Закрыто ' + closed + ' ' + plural(closed, 'смена', 'смены', 'смен') +
        ' за прошлые дни · ' + money(total), {
        label: 'Отменить',
        run: undoLastAutoClose
      });
    }
    return closed;
  }

  /* отмена последнего автозакрытия — записи помечаются как авто */
  var lastAutoClosed = [];

  function undoLastAutoClose() {
    if (!lastAutoClosed.length) { toast('Нечего отменять'); return; }
    lastAutoClosed.forEach(function (item) {
      if (typeof item === 'string') {
        state.entries = state.entries.filter(function (e) { return e.id !== item; });
        state.orders.forEach(function (o) {
          if (o.shiftId === item) { o.logged = false; delete o.shiftId; }
        });
      } else {
        undoShiftAppend(item);
      }
    });
    lastAutoClosed = [];
    save();
    render();
    toast('Автозакрытие отменено, заказы вернулись');
  }
  var autoCloseTimer = null;

  function msUntilEndOfDay() {
    var now = new Date();
    var end = new Date(now.getTime());
    end.setHours(23, 59, 59, 0);
    var ms = end.getTime() - now.getTime();
    if (ms <= 0) ms += 86400000;     // уже наступило — ждём следующий день
    return ms;
  }

  function scheduleAutoClose() {
    if (autoCloseTimer) { clearTimeout(autoCloseTimer); autoCloseTimer = null; }
    if (state.autoClose === false) return;

    autoCloseTimer = setTimeout(function () {
      var todayKey = iso(today());
      var res = autoCloseDay(todayKey, { auto: true });
      if (res) {
        lastAutoClosed.push(res);
        if (lastAutoClosed.length > 14) lastAutoClosed.shift();
        save();
        render();
        toast('Смена закрыта автоматически · ' + money(res.sum) + ' в накоплениях', {
          label: 'Отменить',
          run: undoLastAutoClose
        });
      }
      scheduleAutoClose();       // сразу планируем следующий день
    }, msUntilEndOfDay());

    /* таймер не должен держать вкладку в фоне */
    if (autoCloseTimer && autoCloseTimer.unref) autoCloseTimer.unref();
  }

  /* вернулись в приложение после полуночи — догоняем */
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && state.autoClose !== false) {
      autoCloseCatchUp();
      scheduleAutoClose();
    }
  });

  /* отправить в раздел «Смены» — там кнопка закрытия всегда доступна */
  function goToShiftPanel() {    ui.view = 'journal';
    ui.showShiftPanel = true;
    render();
    setTimeout(function () {
      var p = $('#shiftPanel');
      if (p) p.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 120);
  }

  /* переключение статуса прямо из карточки */
  function toggleOrderStatus(id) {
    var o = state.orders.filter(function (x) { return x.id === id; })[0];
    if (!o) return;
    setOrderStatus(id, o.status === 'done' ? 'new' : 'done');
  }

  /* оплата одним нажатием: не оплачен ⇄ оплачен.
     «Не полностью» ставится в форме — там же указывается остаток. */
  function toggleOrderPaid(id) {
    var o = state.orders.filter(function (x) { return x.id === id; })[0];
    if (!o) return;

    if (o.paid === 'yes') {
      o.paid = 'no';
      o.due = 0;
      save();
      render();
      toast('Отмечено: не оплачен');
      return;
    }

    /* было «не полностью» — спрашиваем, закрыть ли остаток */
    if (o.paid === 'partial' && num(o.due) > 0) {
      ask({
        title: 'Доплатили?',
        text: 'Отметить заказ полностью оплаченным? Остаток был ' + money(num(o.due)) + '.',
        ok: 'Да, оплачен',
        icon: 'cash'
      }).then(function (yes) {
        if (!yes) { openOrder(id); return; }
        o.paid = 'yes';
        o.due = 0;
        save();
        render();
        toast('Оплачен полностью');
      });
      return;
    }

    o.paid = 'yes';
    o.due = 0;
    save();
    render();
    toast('Отмечено: оплачен');
  }

  /* напомнить клиенту о долге: копируем готовый текст или шлём в мессенджер */
  function remindAboutDebt(id) {
    var o = state.orders.filter(function (x) { return x.id === id; })[0];
    if (!o) return;
    var debt = orderDebt(o);
    if (debt <= 0) { toast('По этому заказу долга нет'); return; }

    var parts = [];
    if (o.customer) parts.push(o.customer);
    parts.push('Заказ' + (o.number ? ' № ' + o.number : '') +
      ' от ' + humanDate(o.date) + ': осталось доплатить ' + money(debt) + '.');
    var text = parts.join(', ');

    var tel = String(o.phone || '').replace(/\D/g, '');
    var wa = tel ? 'https://wa.me/' + (tel.length === 11 ? tel : '7' + tel.slice(-10)) +
      '?text=' + encodeURIComponent(text) : '';

    var old = $('#remindRoot');
    if (old) old.remove();

    var root = document.createElement('div');
    root.id = 'remindRoot';
    root.className = 'ask-root';
    root.innerHTML =
      '<div class="ask-card remind-card" role="dialog" aria-modal="true">' +
        '<div class="create-head">' +
          '<span class="create-ico">' + icon('bell') + '</span>' +
          '<h3>Напомнить о долге</h3>' +
          '<p>' + esc(o.customer || 'Клиент') + ' · ' + money(debt) + '</p>' +
        '</div>' +
        '<div class="remind-text">' + esc(text) + '</div>' +
        '<div class="modal-actions">' +
          '<button type="button" class="btn primary" data-remind-copy>' + icon('copy') + 'Копировать</button>' +
          (wa ? '<a class="btn" href="' + esc(wa) + '" target="_blank" rel="noopener">' + icon('phone') + 'WhatsApp</a>' : '') +
          '<button type="button" class="btn ghost" data-remind-close>Закрыть</button>' +
        '</div>' +
      '</div>';

    document.body.appendChild(root);
    requestAnimationFrame(function () { root.classList.add('on'); });

    function close() {
      root.classList.remove('on');
      setTimeout(function () { root.remove(); }, 180);
    }

    root.querySelector('[data-remind-close]').addEventListener('click', close);
    root.addEventListener('click', function (e) { if (e.target === root) close(); });
    root.querySelector('[data-remind-copy]').addEventListener('click', function () {
      copyText(text, function () { toast('Текст скопирован'); }, function () {
        toast('Не удалось скопировать');
      });
    });
  }

  /* сколько всего должны клиенты */
  function totalDebt() {
    var sum = 0;
    state.orders.forEach(function (o) { sum += orderDebt(o); });
    return Math.max(0, sum);
  }

  function copyOrderField(id) {
    var o = state.orders.filter(function (x) { return x.id === id; })[0];
    if (!o) return;
    /* копируем только адрес до корпуса: улица/шоссе/проезд/проспект,
       дом и корпус; подъезд/этаж/квартира/ориентиры не нужны */
    var text = (window.KugooAddr && window.KugooAddr.addressForCopy)
      ? window.KugooAddr.addressForCopy(o.address)
      : String(o.address || '').trim();
    if (!text) { toast('В заказе нет адреса'); return; }
    copyText(text, function () {
      toast('Адрес скопирован: ' + text.slice(0, 60));
    }, function () { toast('Не удалось скопировать'); });
  }

  /* просмотр фото */
  function openPhotoViewer(pid) {
    if (!window.KugooPhotos) return;
    window.KugooPhotos.get(pid).then(function (rec) {
      if (!rec || !rec.blob) return;
      var url = URL.createObjectURL(rec.blob);
      var box = document.createElement('div');
      box.className = 'lightbox';
      box.innerHTML = '<img src="' + url + '" alt="Накладная"><button class="lightbox-close" aria-label="Закрыть">' + icon('x') + '</button>';
      document.body.appendChild(box);
      function shut() {
        URL.revokeObjectURL(url);
        box.remove();
        document.removeEventListener('keydown', onKey);
      }
      function onKey(e) { if (e.key === 'Escape') shut(); }
      box.addEventListener('click', function (e) {
        if (e.target === box || e.target.closest('.lightbox-close')) shut();
      });
      document.addEventListener('keydown', onKey);
    });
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
     КОМАНДНАЯ ПАЛИТРА (Ctrl+K)
     ============================================================ */
  var PALETTE_ITEMS = [
    { id: 'v-dash', icon: 'dash', title: 'Обзор', hint: 'прогресс и прогноз', run: function () { setView('dash'); } },
    { id: 'v-journal', icon: 'journal', title: 'Журнал', hint: 'все смены', run: function () { setView('journal'); } },
    { id: 'v-calendar', icon: 'calendar', title: 'Календарь', hint: 'смены по дням', run: function () { setView('calendar'); } },
    { id: 'v-orders', icon: 'package', title: 'Заказы', hint: 'адреса и накладные', run: function () { setView('orders'); } },
    { id: 'v-calc', icon: 'calc', title: 'Калькулятор', hint: 'сколько заказов до цели', run: function () { setView('calc'); } },
    { id: 'v-settings', icon: 'settings', title: 'Настройки', hint: 'цель и суммы', run: function () { setView('settings'); } },
    { id: 'a-shift', icon: 'plus', title: 'Добавить смену', hint: 'новая запись в журнал', run: function () { openEntry(null); } },
    { id: 'a-order', icon: 'package', title: 'Добавить заказ', hint: 'адрес, телефон, фото', run: function () { openOrder(null); } },
    { id: 'a-csv', icon: 'table', title: 'Скачать CSV смен', hint: 'для Excel', run: exportCSV },
    { id: 'a-csv-o', icon: 'table', title: 'Скачать CSV заказов', hint: 'для Excel', run: exportOrdersCSV },
    { id: 'a-print', icon: 'printer', title: 'Печать сводки', hint: 'с накладными или без', run: function () { openExportDialog('print'); } },
    { id: 'a-print-o', icon: 'printer', title: 'Скачать сводку', hint: 'накладные текстом или картинкой', run: function () { openExportDialog('download'); } },
    { id: 'a-export', icon: 'download', title: 'Экспорт JSON', hint: 'резервная копия', run: exportJSON },
    { id: 'a-theme', icon: 'moon', title: 'Сменить тему', hint: 'тёмная / светлая', run: function () {
      var cur = document.documentElement.getAttribute('data-theme');
      applyTheme(cur === 'dark' ? 'light' : 'dark');
      var segs = $$('.seg[data-seg="theme"] button');
      segs.forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-val') === (cur === 'dark' ? 'light' : 'dark')); });
      toast('Тема: ' + (cur === 'dark' ? 'светлая' : 'тёмная'));
    } }
  ];

  function openPalette() {
    if ($('#palette')) return;
    var box = document.createElement('div');
    box.id = 'palette';
    box.className = 'palette-root';
    box.innerHTML = '<div class="palette" role="dialog" aria-modal="true" aria-label="Команды">' +
      '<div class="palette-input">' + icon('search') +
        '<input type="text" id="palInput" placeholder="Что сделать? Начни печатать…" autocomplete="off">' +
        '<kbd>Esc</kbd>' +
      '</div>' +
      '<div class="palette-list" id="palList"></div>' +
      '<div class="palette-foot"><span><kbd>↑</kbd><kbd>↓</kbd> выбор</span><span><kbd>Enter</kbd> выполнить</span></div>' +
    '</div>';
    document.body.appendChild(box);
    document.body.style.overflow = 'hidden';

    var input = $('#palInput');
    var listEl = $('#palList');
    var active = 0;
    var shown = PALETTE_ITEMS.slice();

    function renderList() {
      if (!shown.length) {
        listEl.innerHTML = '<div class="palette-empty">Ничего не нашлось</div>';
        return;
      }
      listEl.innerHTML = shown.map(function (it, i) {
        return '<button type="button" class="palette-item' + (i === active ? ' on' : '') + '" data-pi="' + i + '">' +
          '<span class="pi-ico">' + icon(it.icon) + '</span>' +
          '<span class="pi-text"><b>' + esc(it.title) + '</b><small>' + esc(it.hint) + '</small></span>' +
        '</button>';
      }).join('');
    }

    function filter() {
      var q = input.value.trim().toLowerCase();
      shown = !q ? PALETTE_ITEMS.slice() : PALETTE_ITEMS.filter(function (it) {
        return (it.title + ' ' + it.hint).toLowerCase().indexOf(q) > -1;
      });
      active = 0;
      renderList();
    }

    function runAt(i) {
      var it = shown[i];
      if (!it) return;
      closePalette();
      setTimeout(function () { it.run(); }, 40);
    }

    function closePalette() {
      document.body.style.overflow = '';
      box.remove();
      document.removeEventListener('keydown', onKey, true);
    }
    box._close = closePalette;

    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); closePalette(); return; }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        active = Math.min(shown.length - 1, active + 1);
        renderList();
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        active = Math.max(0, active - 1);
        renderList();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        runAt(active);
      }
    }
    document.addEventListener('keydown', onKey, true);
    box.addEventListener('mousedown', function (e) {
      if (e.target === box) closePalette();
    });

    input.addEventListener('input', filter);
    listEl.addEventListener('click', function (e) {
      var b = e.target.closest('[data-pi]');
      if (b) runAt(+b.getAttribute('data-pi'));
    });

    renderList();
    setTimeout(function () { input.focus(); }, 50);
  }


  /* ============================================================
     ЦЕНТР УВЕДОМЛЕНИЙ (колокольчик в сайдбаре)
     ============================================================ */
  function activeOrders() {
    return state.orders.filter(function (o) { return o.status !== 'done'; });
  }

  function updateBell() {
    var badge = $('#bellBadge');
    if (!badge) return;
    var n = activeOrders().length;
    if (n > 0) {
      badge.hidden = false;
      badge.textContent = n > 99 ? '99+' : String(n);
    } else {
      badge.hidden = true;
    }
  }

  function notifItemHTML(o) {
    var st = o.status || 'new';
    var title = o.number ? '№ ' + o.number : (o.customer || 'Заказ');
    var hasPhone = o.phone.replace(/\D/g, '').length >= 5;
    return '<div class="notif-item st-' + st + '" data-order="' + esc(o.id) + '">' +
      '<div class="notif-line1">' +
        '<b>' + esc(title) + '</b>' +
        (o.amount > 0 ? '<span class="notif-amt">' + money(o.amount) + '</span>' : '') +
      '</div>' +
      (o.customer || o.metro
        ? '<div class="notif-who">' +
            (o.customer ? esc(o.customer) : '') +
            (o.metro ? (o.customer ? ' · ' : '') + 'м. ' + esc(o.metro) : '') +
          '</div>'
        : '') +
      (o.address ? '<div class="notif-addr">' + esc(o.address) + '</div>' : '') +
      '<div class="notif-btns">' +
        (hasPhone
          ? '<a class="st-btn call" href="tel:' + esc(telHref(o.phone)) + '">' + icon('phone') + 'Позвонить</a>'
          : '') +
        (st === 'done'
          ? '<button type="button" class="st-btn" data-ostatus="new" data-id="' + esc(o.id) + '">' + icon('refresh') + 'Вернуть</button>'
          : '<button type="button" class="st-btn done" data-ostatus="done" data-id="' + esc(o.id) + '">' + icon('check') + 'Выдан</button>') +
      '</div>' +
    '</div>';
  }

  function renderNotifications() {
    var box = $('#notifList');
    if (!box) return;
    var list = state.orders.slice().sort(function (a, b) {
      if (a.status !== b.status) return a.status === 'done' ? 1 : -1;
      return a.date < b.date ? 1 : a.date > b.date ? -1 : 0;
    });
    box.innerHTML = list.length
      ? list.slice(0, 60).map(notifItemHTML).join('')
      : '<div class="notif-empty">Пока нет заказов.<br>Добавь первый — он появится здесь.</div>';

    var s = stats();
    var sum = $('#notifSum');
    if (sum) {
      sum.innerHTML =
        '<span class="pill green">' + icon('wallet') + 'накоплено <b>' + money(s.saved) + '</b></span>' +
        '<span class="pill accent">' + icon('target') + 'осталось <b>' + money(s.left) + '</b></span>';
    }
    var cnt = $('#notifCount');
    if (cnt) {
      var a = activeOrders().length;
      cnt.textContent = a > 0 ? a + ' ' + plural(a, 'заказ', 'заказа', 'заказов') + ' в работе' : 'все выданы';
    }
  }

  function openNotifications() {
    if ($('#notifDrawer')) { closeNotifications(); return; }

    var scrim = document.createElement('div');
    scrim.id = 'notifScrim';
    scrim.className = 'notif-scrim';
    scrim.addEventListener('click', closeNotifications);

    var drawer = document.createElement('aside');
    drawer.id = 'notifDrawer';
    drawer.className = 'notif-drawer';
    drawer.innerHTML =
      '<div class="notif-head">' +
        '<div><h3>Уведомления</h3><p id="notifCount">—</p></div>' +
        '<button class="icon-btn" id="notifClose" aria-label="Закрыть">' + icon('x') + '</button>' +
      '</div>' +
      '<div class="notif-sum" id="notifSum"></div>' +
      '<div class="notif-list" id="notifList"></div>' +
      '<div class="notif-foot">' +
        '<button class="btn primary block" data-act="add-order">' + icon('plus') + 'Новый заказ</button>' +
      '</div>';

    document.body.appendChild(scrim);
    document.body.appendChild(drawer);

    $('#notifClose').addEventListener('click', closeNotifications);
    renderNotifications();
  }

  function closeNotifications() {
    var d = $('#notifDrawer');
    var s = $('#notifScrim');
    if (d) d.remove();
    if (s) s.remove();
  }

  /* ============================================================
     ПЛАВАЮЩИЙ ДОК — заказы в работе всегда на виду
     ============================================================ */
  function dockOrders() {
    return state.orders.filter(function (o) { return o.status !== 'done'; });
  }

  function dockItemHTML(o) {
    var hasPhone = o.phone.replace(/\D/g, '').length >= 5;
    var title = o.number ? '№ ' + o.number : 'Без номера';
    return '<div class="dock-item" data-order="' + esc(o.id) + '">' +
      '<button type="button" class="dock-open" data-odetail="' + esc(o.id) + '">' +
        '<span class="dock-line">' +
          '<b class="dock-num">' + esc(title) + '</b>' +
          '<span class="dock-amt">' + (o.amount > 0 ? money(o.amount) : '—') + '</span>' +
        '</span>' +
        (o.metro || o.customer || o.address
          ? '<span class="dock-sub">' +
              (o.metro ? '<span class="dock-metro">' + icon('metro') + esc(o.metro) + '</span>' : '') +
              (o.customer ? '<span class="dock-who">' + esc(o.customer) + '</span>' : '') +
              (o.address ? '<span class="dock-addr">' + esc(shortAddress(o.address)) + '</span>' : '') +
            '</span>'
          : '') +
      '</button>' +
      '<div class="dock-btns">' +
        (hasPhone
          ? '<a class="dock-btn call" href="tel:' + esc(telHref(o.phone)) + '">' + icon('phone') + 'Позвонить</a>'
          : '') +
        '<button type="button" class="dock-btn close-order" data-ostatus="done" data-id="' + esc(o.id) + '">' +
          icon('x') + 'Закрыть заказ</button>' +
      '</div>' +
    '</div>';
  }

  function renderDock() {
    var dock = $('#dock');
    if (!dock) return;

    var list = dockOrders();
    var pending = state.orders.filter(function (o) { return o.status === 'done' && !o.logged; });
    var pendingSum = pending.reduce(function (a, o) { return a + num(o.amount); }, 0);

    /* док живёт, пока есть работа: заказы в пути или незакрытая смена */
    if (!list.length && !pending.length) {
      dock.hidden = true;
      dock.innerHTML = '';
      document.body.classList.remove('has-dock');
      document.body.style.removeProperty('--dock-h');
      return;
    }

    document.body.classList.add('has-dock');

    var sum = list.reduce(function (a, o) { return a + num(o.amount); }, 0);
    /* по умолчанию развёрнут: заказы должны быть видны сразу */
    var collapsed = ui.dockCollapsed === true;

    dock.hidden = false;
    dock.className = 'dock' + (collapsed ? ' collapsed' : '') + (list.length ? '' : ' is-empty');

    var head = '<button type="button" class="dock-head" data-dockhead aria-expanded="' + (!collapsed) + '">' +
        '<span class="dock-badge">' + (list.length || icon('check')) + '</span>' +
        '<span class="dock-title">' +
          (list.length
            ? '<b>' + list.length + ' ' + plural(list.length, 'заказ', 'заказа', 'заказов') + '</b>' +
              '<span>' + money(sum) + '</span>'
            : '<b>Все заказы выданы</b><span>' + (pending.length ? 'закрой смену · ' + money(pendingSum) : 'можно закрыть смену') + '</span>') +
        '</span>' +
        (list.length
          ? ''
          : '') +
        '<span class="dock-chev">' + icon('chevron-down') + '</span>' +
      '</button>';

    var body = '<div class="dock-body">' +
        (list.length
          ? list.map(dockItemHTML).join('')
          : '<div class="dock-empty">Нет заказов в работе</div>') +
        (pending.length > 0
          ? '<button type="button" class="dock-shift" data-act="goto-shift">' +
              icon('journal') + 'Смена: ' + pending.length + ' ' +
              plural(pending.length, 'заказ', 'заказа', 'заказов') + ' · ' + money(pendingSum) +
            '</button>'
          : '') +
      '</div>';

    dock.innerHTML = '<div class="dock-inner">' + head + body + '</div>';

    /* высоту дока отдаём в CSS — чтобы тост вставал ровно над ним */
    requestAnimationFrame(function () {
      var h = dock.getBoundingClientRect().height;
      document.body.style.setProperty('--dock-h', Math.round(h) + 'px');
    });
  }

  /* свернуть / развернуть док */
  function toggleDock() {
    ui.dockCollapsed = ui.dockCollapsed !== true;
    renderDock();
  }

  /* одна кнопка — выдать все заказы сразу */
  function doneAllOrders() {
    var list = dockOrders();
    if (!list.length) return;
    var ids = list.map(function (o) { return o.id; });
    var sum = list.reduce(function (a, o) { return a + num(o.amount); }, 0);

    /* запоминаем оплату для отмены */
    var prev = {};
    list.forEach(function (o) {
      prev[o.id] = { paid: o.paid, due: num(o.due) };
      o.status = 'done';
      o.done = true;
      o.logged = false;
      markOrderPaid(o);          // выдан = оплачен
    });
    save();
    render();

    toast('Выдано ' + ids.length + ' ' + plural(ids.length, 'заказ', 'заказа', 'заказов') +
      ' · +' + money(sum) + ' · отмечены оплаченными', {
      label: 'Отменить',
      run: function () {
        state.orders.forEach(function (o) {
          if (ids.indexOf(o.id) > -1) {
            o.status = 'new';
            o.done = false;
            o.logged = false;
            if (prev[o.id]) { o.paid = prev[o.id].paid; o.due = prev[o.id].due; }
          }
        });
        save();
        render();
        toast('Вернул в работу');
      }
    });
  }

  /* ============================================================
     СИНХРОНИЗАЦИЯ С СЕРВЕРОМ
     ============================================================ */
  var pushTimer = null;
  var syncState = { busy: false, status: 'idle', error: '', at: 0 };

  function syncInfo() {
    if (!window.KugooSync) return null;
    return window.KugooSync.settings();
  }

  function syncOn() {
    return !!(window.KugooSync && window.KugooSync.enabled());
  }

  function setSyncState(s) {
    Object.assign(syncState, s);
    renderSyncBar();
  }

  /* тихая плашка о состоянии синхронизации */
  function renderSyncBar() {
    /* подвал честно говорит, где лежат данные */
    var foot = $('#footStorage');
    if (foot) {
      foot.textContent = syncOn()
        ? (syncState.status === 'error' ? 'Сервер недоступен — данные в браузере' : 'Данные на сервере и в браузере')
        : 'Данные хранятся в этом браузере';
    }

    var bar = $('#syncBar');
    if (!bar) return;
    if (!syncOn()) { bar.hidden = true; return; }
    bar.hidden = false;

    var txt = 'Синхронизировано';
    var cls = 'ok';
    if (syncState.busy) { txt = 'Сохраняю на сервер…'; cls = 'busy'; }
    else if (syncState.status === 'error') { txt = 'Не отправлено: ' + (syncState.error || 'ошибка'); cls = 'err'; }
    else if (syncState.status === 'dirty') { txt = 'Есть несохранённое'; cls = 'dirty'; }
    else if (syncState.at) {
      var d = Math.round((Date.now() - syncState.at) / 1000);
      txt = 'На сервере · ' + (d < 60 ? 'только что' : d < 3600 ? Math.floor(d / 60) + ' мин назад' : Math.floor(d / 3600) + ' ч назад');
    }

    bar.className = 'sync-bar ' + cls;
    bar.innerHTML = icon('cloud') + '<span>' + esc(txt) + '</span>' +
      '<button type="button" class="btn sm" data-act="sync-now">Отправить</button>';
  }

  /* собрать бэкап и отправить */
  function syncNow(manual) {
    if (!syncOn()) {
      if (manual) toast('Сначала подключи сервер в настройках');
      return Promise.resolve(false);
    }
    if (syncState.busy) return Promise.resolve(false);

    setSyncState({ busy: true, error: '' });
    return collectBackup().then(function (data) {
      return window.KugooSync.push(data);
    }).then(function (res) {
      setSyncState({ busy: false, status: 'ok', at: Date.now(), error: '' });
      if (manual) toast('Сохранено на сервер · ' + new Date().toLocaleTimeString('ru-RU').slice(0, 5));
      return true;
    }).catch(function (e) {
      setSyncState({ busy: false, status: 'error', error: e.message || 'сеть' });
      if (manual) toast('Сервер недоступен: ' + (e.message || 'проверь адрес'));
      return false;
    });
  }

  /* отложенная отправка после изменения */
  function schedulePush() {
    if (!syncState) return;          // ещё не инициализировано
    if (!syncOn()) return;
    var cfg = syncInfo();
    if (cfg && cfg.auto === false) { setSyncState({ status: 'dirty' }); return; }
    setSyncState({ status: 'dirty' });
    clearTimeout(pushTimer);
    pushTimer = setTimeout(function () { syncNow(false); }, 2500);
  }

  /* если свернули приложение или уходим со страницы — отправляем сразу,
     не дожидаясь таймера (в фоне браузер тормозит таймеры) */
  function flushPush() {
    if (!syncOn() || !syncState || !syncState.status || syncState.status !== 'dirty') return;
    clearTimeout(pushTimer);
    syncNow(false);
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') flushPush();
    /* вернулись в приложение — если уведомление смахнули, показываем снова */
    else if (document.visibilityState === 'visible') restoreNotif();
  });
  window.addEventListener('pagehide', flushPush);
  window.addEventListener('beforeunload', flushPush);

  /* восстановить уведомление, если его случайно смахнули */
  function restoreNotif() {
    if (!notifWanted() || notifPermission() !== 'granted') return;
    if (!('serviceWorker' in navigator)) return;

    navigator.serviceWorker.ready.then(function (reg) {
      return reg.getNotifications({ tag: 'kugoo-orders' }).then(function (list) {
        var alive = list.some(function (n) { return n.tag === 'kugoo-orders'; });
        if (alive) return;
        var orders = dockOrders();
        if (!orders.length) return;
        notifSig = '';                       // заставляем пересобрать
        syncNotif(true);
      });
    }).catch(function () {});
  }

  /* забрать с сервера */
  function syncPull(manual) {
    if (!syncOn()) { if (manual) toast('Сначала подключи сервер в настройках'); return; }
    setSyncState({ busy: true, error: '' });

    window.KugooSync.pull().then(function (data) {
      if (!data || !data.entries && !data.orders) throw new Error('На сервере пусто');
      applyServerBackup(data).then(function () {
        setSyncState({ busy: false, status: 'ok', at: Date.now() });
        toast('Загружено с сервера · смен ' + state.entries.length + ', заказов ' + state.orders.length);
      });
    }).catch(function (e) {
      setSyncState({ busy: false, status: 'error', error: e.message });
      if (manual) toast('Не удалось загрузить: ' + (e.message || ''));
    });
  }

  /* применить бэкап, пришедший с сервера (включая фото) */
  function applyServerBackup(o) {
    var jobs = [];
    var photoMap = (o.photos && typeof o.photos === 'object') ? o.photos : null;
    var src = o.settings ? Object.assign({}, o.settings, o) : o;

    state.entries = (o.entries || []).map(normalizeEntry);
    if (src.goal != null) state.goal = Math.max(1, num(src.goal));
    if (src.deadline) state.deadline = src.deadline;
    if (src.start != null) state.start = Math.max(0, num(src.start));
    if (src.mode) state.mode = src.mode === 'solo' ? 'solo' : 'duo';
    if (src.cutType) state.cutType = src.cutType === 'percent' ? 'percent' : 'first';
    if (src.cut != null) state.cut = Math.max(0, num(src.cut));
    if (src.cutPercent != null) state.cutPercent = clamp(num(src.cutPercent), 0, 100);
    if (src.shiftsPerWeek != null) state.shiftsPerWeek = clamp(num(src.shiftsPerWeek) || 2, 1, 7);
    if (src.localOnly != null) state.localOnly = src.localOnly !== false;

    state.orders = (o.orders || []).map(function (x) {
      var copy = Object.assign({}, x);
      var keep = [];
      if (photoMap && Array.isArray(copy.photos)) {
        copy.photos.forEach(function (pid) {
          if (photoMap[pid]) { keep.push(pid); jobs.push({ pid: pid, data: photoMap[pid] }); }
        });
      }
      copy.photos = keep;
      return normalizeOrder(copy);
    });

    if (!jobs.length || !window.KugooPhotos) {
      save();
      render();
      return Promise.resolve();
    }

    var chain = Promise.resolve();
    jobs.forEach(function (job) {
      chain = chain.then(function () {
        return window.KugooPhotos.save(dataURLToBlob(job.data), { restored: true }, { prepared: true })
          .then(function (rec) {
            state.orders.forEach(function (ord) {
              ord.photos = ord.photos.map(function (p) { return p === job.pid ? rec.id : p; });
            });
          }).catch(function () {});
      });
    });

    return chain.then(function () { save(); render(); });
  }

  /* подключить сервер */
  function connectServer(url, token) {
    if (!window.KugooSync) { toast('Модуль синхронизации не загрузился'); return; }
    var clean = String(url || '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(clean)) {
      toast('Адрес должен начинаться с https://');
      return;
    }
    window.KugooSync.save({ url: clean, token: String(token || '').trim() });

    setSyncState({ busy: true, status: 'idle', error: '' });
    window.KugooSync.health().then(function () {
      setSyncState({ busy: false, status: 'ok' });
      toast('Сервер на связи — сохраняю данные');
      return syncNow(true);
    }).catch(function (e) {
      setSyncState({ busy: false, status: 'error', error: e.message });
      toast('Не удалось подключиться: ' + (e.message || ''));
    });
  }

  /* ============================================================
     УВЕДОМЛЕНИЕ В ШТОРКЕ (Android / iOS / десктоп)
     Постоянная плашка со списком заказов и кнопкой «Выдан».
     ============================================================ */
  var notifSupport = (typeof Notification !== 'undefined') && 'serviceWorker' in navigator;

  function notifPermission() {
    if (!notifSupport) return 'none';
    return Notification.permission;   // granted | denied | default
  }

  function notifWanted() {
    return state.notifyOrders === true;
  }

  /* запрос разрешения — только по нажатию, иначе браузер блокирует */
  function enableNotif() {
    if (!notifSupport) {
      toast('Этот браузер не умеет уведомления. Установи приложение на телефон.');
      return;
    }
    if (Notification.permission === 'granted') {
      state.notifyOrders = true;
      save();
      render();
      syncNotif(true);
      toast('Уведомление включено — оно будет висеть в шторке');
      return;
    }
    if (Notification.permission === 'denied') {
      toast('Уведомления запрещены. Разреши их в настройках браузера для этого сайта.');
      return;
    }

    Notification.requestPermission().then(function (p) {
      if (p === 'granted') {
        state.notifyOrders = true;
        save();
        render();
        syncNotif(true);
        toast('Готово — уведомление теперь в шторке');
      } else {
        toast('Без разрешения уведомление не показать');
      }
    }).catch(function () {
      toast('Не удалось запросить разрешение');
    });
  }

  function disableNotif() {
    state.notifyOrders = false;
    save();
    render();
    pushNotif([], 0);
    toast('Уведомление убрано из шторки');
  }

  /* отправить список заказов в service worker */
  function pushNotif(list, sum) {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.ready.then(function (reg) {
      var payload = {
        type: 'notif-show',
        orders: list.map(function (o) {
          return {
            id: o.id,
            number: o.number || '',
            metro: o.metro || '',
            address: shortAddress(o.address || ''),
            amount: o.amount > 0 ? money(o.amount) : '—'
          };
        }),
        sum: money(sum)
      };
      if (reg.active) reg.active.postMessage(payload);
    }).catch(function () { /* нет service worker — не страшно */ });
  }

  /* обновить уведомление под текущее состояние */
  var notifSig = '';

  function syncNotif(force) {
    if (!notifWanted() || notifPermission() !== 'granted') return;

    var list = dockOrders();
    var sum = list.reduce(function (a, o) { return a + num(o.amount); }, 0);

    /* шлём в шторку только когда список реально изменился —
       иначе уведомление дёргалось бы и вибрировало на каждый рендер */
    var sig = list.map(function (o) {
      return o.id + ':' + o.number + ':' + o.amount + ':' + o.metro + ':' + o.address;
    }).join('|') + '#' + sum;

    if (!force && sig === notifSig) return;
    notifSig = sig;

    pushNotif(list, sum);
    if (force && !list.length) toast('Заказов в работе нет — уведомление скрыто');
  }

  /* пришло нажатие «Выдан» из шторки */
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', function (ev) {
      var d = ev.data || {};
      if (d.type === 'order-done' && d.id) {
        setOrderStatus(d.id, 'done');
        syncNotif();
      }
    });
  }

  /* запуск по ссылке из уведомления: ?done=<id> */
  function handleNotifLink() {
    var m = location.search.match(/[?&]done=([^&]+)/);
    if (m) {
      var id = decodeURIComponent(m[1]);
      try { history.replaceState(null, '', location.pathname); } catch (e) { /* ignore */ }
      setTimeout(function () {
        var o = state.orders.filter(function (x) { return x.id === id; })[0];
        if (!o) return;
        if (o.status !== 'done') setOrderStatus(id, 'done');
        else toast('Этот заказ уже выдан');
      }, 900);
      return;
    }
    goFromLink();
  }

  /* быстрые ссылки из меню иконки на Android: ?go=orders&add=order */
  function goFromLink() {
    var q = location.search;
    var view = (q.match(/[?&]go=([a-z]+)/) || [])[1];
    var add = (q.match(/[?&]add=([a-z]+)/) || [])[1];
    if (!view && !add) return;

    try { history.replaceState(null, '', location.pathname); } catch (e) { /* ignore */ }

    if (view && TITLES[view]) ui.view = view;
    render();

    if (add === 'entry') setTimeout(function () { openEntry(null); }, 400);
    else if (add === 'order') setTimeout(function () { openOrder(null); }, 400);
  }

  /* ============================================================
     ТЕМА
     ============================================================ */
  function getTheme() {
    try {
      var t = localStorage.getItem(THEME_KEY);
      if (t === 'dark' || t === 'light' || t === 'auto') return t;
      /* по умолчанию — светлая бумажная тема */
      return 'light';
    } catch (e) { return 'light'; }
  }

  /* ---------- свой цвет акцента ----------
     Пользователь задаёт два цвета градиента через палитру.
     Храним в localStorage, применяем как CSS-переменные. */
  var ACCENT_KEY = 'kugoo.accent';

  function getAccent() {
    try {
      var raw = JSON.parse(localStorage.getItem(ACCENT_KEY) || 'null');
      if (raw && raw.a && raw.b) return raw;
    } catch (e) {}
    return { a: '', b: '' };      /* пусто = фирменный синий OZON */
  }

  function hexToRgb(hex) {
    var m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(String(hex || ''));
    return m
      ? { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16) }
      : null;
  }

  function applyAccent(acc) {
    var root = document.documentElement;
    var a = acc && acc.a ? hexToRgb(acc.a) : null;
    var b = acc && acc.b ? hexToRgb(acc.b) : null;

    if (!a) {
      root.style.removeProperty('--accent');
      root.style.removeProperty('--accent-2');
      root.style.removeProperty('--accent-soft');
      root.style.removeProperty('--accent-ink');
      return;
    }

    root.style.setProperty('--accent', acc.a);
    root.style.setProperty('--accent-2', acc.b || acc.a);
    root.style.setProperty('--accent-soft',
      'rgba(' + a.r + ',' + a.g + ',' + a.b + ',.14)');
    /* тёмный или светлый текст поверх акцента */
    var lum = (0.299 * a.r + 0.587 * a.g + 0.114 * a.b) / 255;
    root.style.setProperty('--accent-ink', lum > 0.6 ? '#1a0d02' : '#ffffff');

    try { localStorage.setItem(ACCENT_KEY, JSON.stringify(acc)); } catch (e) {}
  }

  function applyTheme(pref) {
    var mode = pref === 'dark' || pref === 'light' ? pref : 'auto';
    var resolved = mode;
    if (mode === 'auto') {
      resolved = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    }
    document.documentElement.setAttribute('data-theme', resolved);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', resolved === 'light' ? '#f6f7f9' : '#0e1116');
    var btn = $('#themeBtn');
    if (btn) btn.innerHTML = icon(resolved === 'light' ? 'moon' : 'sun');
    try { localStorage.setItem(THEME_KEY, mode); } catch (e) { /* ignore */ }
  }

  /* ============================================================
     ЭКСПОРТ / ИМПОРТ
     ============================================================ */
  function exportJSON() {
    /* «Экспорт JSON» больше не отдельный облегчённый формат:
       раньше он писал photos: <число> и фото в него не попадали,
       из-за чего такой файл нельзя было считать бэкапом.
       Теперь это тот же полный бэкап с фото. */
    exportBackup();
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

  /* копирование текста: в браузере — Clipboard API, в APK — нативный мост */
  function copyText(text, ok, fail) {
    if (window.OzonNative && window.OzonNative.copyText) {
      try { window.OzonNative.copyText(String(text)); if (ok) ok(); return; } catch (e) {}
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(String(text)).then(function () { if (ok) ok(); }).catch(function () { if (fail) fail(); });
    } else if (fail) fail();
  }

  function download(blob, name) {
    /* В APK браузерного скачивания нет — отдаём файл нативному мосту. */
    if (window.OzonNative && window.OzonNative.saveFile) {
      var fr = new FileReader();
      var texty = /^(text\/|application\/json)/i.test(blob.type || '') || /\.(json|csv|html|txt)$/i.test(name);
      fr.onload = function () {
        try {
          var data = String(fr.result || '');
          if (!texty) data = data.slice(data.indexOf(',') + 1);
          window.OzonNative.saveFile(name, data, blob.type || 'application/octet-stream');
          toast('Файл сохранён: ' + name);
        } catch (e) { toast('Не удалось сохранить файл'); }
      };
      if (texty) fr.readAsText(blob);
      else fr.readAsDataURL(blob);
      return;
    }
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1500);
  }

  /* CSV заказов */
  function exportOrdersCSV() {
    var list = filteredOrders().list;
    if (!list.length) { toast('Заказов нет'); return; }

    var rows = [['№ заказа', 'Дата', 'Заказчик', 'Телефон', 'Адрес', 'Метро', 'Сумма', 'Оплата', 'Долг', 'Статус', 'В смене', 'Фото', 'Заметка']];
    list.forEach(function (o) {
      rows.push([
        o.number, o.date, o.customer, formatPhone(o.phone), o.address, o.metro, csvNum(o.amount),
        PAID_LABEL[o.paid] || 'не оплачен', csvNum(orderDebt(o)),
        STATUS_LABEL[o.status] || 'в работе', o.logged ? 'да' : 'нет', o.photos.length, o.note
      ]);
    });
    var doneSum = list.reduce(function (a, o) { return a + (o.status === 'done' ? num(o.amount) : 0); }, 0);
    rows.push([]);
    rows.push(['Итого', list.length, '', '', '', '', csvNum(list.reduce(function (a, o) { return a + num(o.amount); }, 0)), '', '', '', '']);
    rows.push(['Выдано (в накоплениях)', list.filter(function (o) { return o.status === 'done'; }).length, '', '', '', '', csvNum(doneSum), '', '', '', '']);
    rows.push(['Ещё не в смене', list.filter(function (o) { return o.status === 'done' && !o.logged; }).length, '', '', '', '',
      csvNum(list.reduce(function (a, o) { return a + (o.status === 'done' && !o.logged ? num(o.amount) : 0); }, 0)), '', '', '', '']);
    rows.push(['Должны клиенты', '', '', '', '', '', csvNum(totalDebt()), '', '', '', '']);

    /* смены и снятия — чтобы сводка была полной */
    var s = stats();
    if (s.list.length) {
      rows.push([]);
      rows.push(['СМЕНЫ']);
      rows.push(['Дата', 'Режим', 'Всего', 'Другу', 'Тебе', 'Заметка']);
      var tAll = 0, tMine = 0;
      s.list.forEach(function (e) {
        var mine = mineOfDay(e);
        tAll += num(e.total);
        tMine += mine;
        rows.push([e.date, e.mode === 'solo' ? 'соло' : 'дуо', num(e.total), friendOf(e), mine, e.note || '']);
      });
      rows.push(['Итого смен', s.list.length, tAll, '', tMine, '']);
    }

    if (s.withdrawals.length) {
      rows.push([]);
      rows.push(['СНЯТИЯ ИЗ КОПИЛКИ']);
      rows.push(['Дата', 'Куда', 'Сумма']);
      var wSum = 0;
      s.withdrawals.forEach(function (w) { wSum += num(w.amount); rows.push([w.date, w.note || '', num(w.amount)]); });
      rows.push(['Итого снято', '', wSum]);
    }

    rows.push([]);
    rows.push(['НАКОПЛЕНО', s.saved, 'ЦЕЛЬ', s.goal, 'ОСТАЛОСЬ', s.left]);

    var csv = '\uFEFF' + rows.map(function (r) {
      return r.map(function (c) {
        return '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"';
      }).join(';');
    }).join('\r\n');

    download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'kugoo-zakazy-' + iso(today()) + '.csv');
    toast('CSV заказов · ' + list.length);
  }

  /* ============================================================
     ВЫГРУЗКА СВОДКИ: с накладными или без, скачать или напечатать
     intent: 'download' | 'print'
     ============================================================ */
  function openExportDialog(intent) {
    intent = intent === 'print' ? 'print' : 'download';

    var orders = state.orders;
    if (!orders.length && !state.entries.length) { toast('Пока нечего выгружать'); return; }

    var withPhotos = orders.filter(function (o) { return o.photos.length; }).length;
    var includeInv = false;
    var invMode = 'text';

    var old = $('#exportRoot');
    if (old) old.remove();

    var root = document.createElement('div');
    root.id = 'exportRoot';
    root.className = 'ask-root export-root';
    root.innerHTML =
      '<div class="ask-card export-card" role="dialog" aria-modal="true">' +
        '<div class="create-head">' +
          '<span class="create-ico">' + icon(intent === 'print' ? 'printer' : 'download') + '</span>' +
          '<h3>' + (intent === 'print' ? 'Печать сводки' : 'Скачать сводку') + '</h3>' +
          '<p>Смены, заказы и итоги одним документом</p>' +
        '</div>' +

        '<div class="exp-step">' +
          '<div class="exp-label">Накладные</div>' +
          '<div class="exp-seg" data-exp-inv-seg>' +
            '<button type="button" class="on" data-exp-inv="no">' + icon('table') + 'Без накладных</button>' +
            '<button type="button" data-exp-inv="yes"' + (withPhotos ? '' : ' disabled') + '>' +
              icon('camera') + 'С накладными' +
            '</button>' +
          '</div>' +
          (withPhotos
            ? '<div class="exp-note">Накладных с фото: ' + withPhotos + '</div>'
            : '<div class="exp-note">Накладных с фото пока нет</div>') +
        '</div>' +

        '<div class="exp-step exp-mode-step" hidden>' +
          '<div class="exp-label">Как показать накладные</div>' +
          '<div class="exp-seg" data-exp-mode-seg>' +
            '<button type="button" class="on" data-exp-mode="text">' + icon('journal') + 'Текстом</button>' +
            '<button type="button" data-exp-mode="image">' + icon('image') + 'Изображением</button>' +
          '</div>' +
          '<div class="exp-note" id="expModeNote">Красиво оформленный текст, как документ</div>' +
        '</div>' +

        '<div class="exp-preview" id="expPreview">' +
          '<b>CSV</b> — таблица для Excel, без накладных' +
        '</div>' +

        '<div class="modal-actions">' +
          (intent === 'print'
            ? '<button type="button" class="btn primary" data-exp-print>' + icon('printer') + 'Печать</button>' +
              '<button type="button" class="btn" data-exp-go>' + icon('download') + 'Скачать</button>'
            : '<button type="button" class="btn primary" data-exp-go>' + icon('download') + 'Скачать</button>' +
              '<button type="button" class="btn" data-exp-print>' + icon('printer') + 'Печать</button>') +
          '<button type="button" class="btn ghost" data-exp-cancel>Отмена</button>' +
        '</div>' +
      '</div>';

    document.body.appendChild(root);
    requestAnimationFrame(function () { root.classList.add('on'); });

    var modeStep = root.querySelector('.exp-mode-step');
    var noteEl = root.querySelector('#expModeNote');
    var previewEl = root.querySelector('#expPreview');

    function paint() {
      modeStep.hidden = !includeInv;

      if (!includeInv) {
        previewEl.innerHTML = '<b>CSV</b> — таблица для Excel, без накладных';
      } else if (invMode === 'text') {
        previewEl.innerHTML = '<b>HTML</b> — сводка и накладные текстом, как документ';
        noteEl.textContent = 'Красиво оформленный текст, как документ';
      } else {
        previewEl.innerHTML = '<b>HTML</b> — сводка и накладные картинками';
        noteEl.textContent = 'Сканы накладных, как они отсканированы';
      }
    }

    root.querySelectorAll('[data-exp-inv]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (b.disabled) return;
        includeInv = b.getAttribute('data-exp-inv') === 'yes';
        root.querySelectorAll('[data-exp-inv]').forEach(function (x) { x.classList.toggle('on', x === b); });
        paint();
      });
    });

    root.querySelectorAll('[data-exp-mode]').forEach(function (b) {
      b.addEventListener('click', function () {
        invMode = b.getAttribute('data-exp-mode');
        root.querySelectorAll('[data-exp-mode]').forEach(function (x) { x.classList.toggle('on', x === b); });
        paint();
      });
    });

    function close() {
      root.classList.remove('on');
      setTimeout(function () { root.remove(); }, 180);
    }

    root.querySelector('[data-exp-cancel]').addEventListener('click', close);
    root.addEventListener('click', function (e) { if (e.target === root) close(); });

    function busy(btn, text) {
      if (btn) { btn.disabled = true; btn.innerHTML = icon('clock') + text; }
    }
    function idle(btn, text, ic) {
      if (btn) { btn.disabled = false; btn.innerHTML = icon(ic) + text; }
    }

    /* скачать */
    root.querySelector('[data-exp-go]').addEventListener('click', function () {
      var btn = this;
      if (!includeInv) {
        close();
        exportOrdersCSV();
        return;
      }

      busy(btn, 'Собираю…');

      buildSummaryHTML(invMode).then(function (blob) {
        download(blob, 'kugoo-svodka-' + iso(today()) + '.html');
        close();
        toast('Сводка с накладными · ' + (invMode === 'text' ? 'текстом' : 'изображениями'));
      }).catch(function () {
        idle(btn, 'Скачать', 'download');
        toast('Не удалось собрать файл');
      });
    });

    /* напечатать */
    root.querySelector('[data-exp-print]').addEventListener('click', function () {
      var btn = this;
      busy(btn, 'Готовлю…');

      buildSummaryHTML(includeInv ? invMode : null).then(function (blob) {
        return blob.text();
      }).then(function (html) {
        close();
        printHTML(html);
      }).catch(function () {
        idle(btn, 'Печать', 'printer');
        toast('Не удалось подготовить печать');
      });
    });

    paint();
  }

  /* печать готового HTML через скрытый iframe */
  function printHTML(html) {
    var old = $('#printFrame');
    if (old) old.remove();

    var frame = document.createElement('iframe');
    frame.id = 'printFrame';
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none';
    document.body.appendChild(frame);

    var doc = frame.contentWindow.document;
    doc.open();
    doc.write(html);
    doc.close();

    var done = false;
    var cleanup = function () {
      if (done) return;
      done = true;
      setTimeout(function () { if (frame.parentNode) frame.remove(); }, 400);
    };

    var go = function () {
      try {
        frame.contentWindow.focus();
        frame.contentWindow.print();
      } catch (e) {
        toast('Браузер не дал открыть печать');
      }
      setTimeout(cleanup, 1200);
    };

    /* ждём картинки, иначе накладные напечатаются пустыми */
    var imgs = Array.prototype.slice.call(doc.images || []);
    var left = imgs.length;
    if (!left) { setTimeout(go, 220); return; }

    var tick = function () { if (--left <= 0) go(); };
    imgs.forEach(function (im) {
      if (im.complete) { tick(); return; }
      im.addEventListener('load', tick);
      im.addEventListener('error', tick);
    });
    setTimeout(go, 3000);   /* страховка */
  }

  /* сводка целиком + накладные в конце */
  function buildSummaryHTML(invMode) {
    var s = stats();
    var orders = state.orders.slice().sort(function (a, b) {
      return a.date < b.date ? 1 : a.date > b.date ? -1 : 0;
    });
    var shifts = s.list.slice().reverse();

    var css = [
      '*{box-sizing:border-box}',
      'body{margin:0;padding:28px 22px;font-family:"Segoe UI",Arial,sans-serif;',
      '  color:#1b2130;background:#fff;font-size:13px;line-height:1.5}',
      '.wrap{max-width:900px;margin:0 auto}',
      'h1{font-size:24px;margin:0 0 4px;letter-spacing:-.02em}',
      '.sub{color:#6b7280;font-size:12px;margin-bottom:22px}',
      '.cards{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:26px}',
      '.card{flex:1;min-width:150px;border:1px solid #e5e7eb;border-radius:12px;padding:12px 14px;background:#fafafa}',
      '.card span{display:block;font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:#6b7280;font-weight:700}',
      '.card b{display:block;font-size:18px;margin-top:3px}',
      '.card.green b{color:#12854b}',
      '.card.red b{color:#c81e3c}',
      'h2{font-size:15px;margin:26px 0 10px;padding-bottom:6px;border-bottom:2px solid #1b2130}',
      'table{width:100%;border-collapse:collapse;font-size:11.5px}',
      'th{text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.04em;',
      '  color:#6b7280;border-bottom:1px solid #d1d5db;padding:7px 6px;font-weight:700}',
      'td{padding:6px;border-bottom:1px solid #eef0f3;vertical-align:top}',
      'tr.total td{font-weight:800;border-top:2px solid #1b2130;border-bottom:0}',
      '.num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}',
      '.pay-yes{color:#12854b;font-weight:700}',
      '.pay-no{color:#c81e3c;font-weight:700}',
      '.pay-partial{color:#b06f00;font-weight:700}',
      '.inv-page{page-break-before:always;padding-top:10px}',
      '.inv{margin:0 auto 26px;max-width:640px;border:1px solid #d1d5db;border-radius:10px;',
      '  padding:22px 26px;background:#fff;page-break-inside:avoid}',
      '.inv-head{text-align:center;border-bottom:1px solid #e5e7eb;padding-bottom:12px;margin-bottom:14px}',
      '.inv-title{font-size:15px;font-weight:800;text-transform:uppercase;letter-spacing:.06em}',
      '.inv-meta{font-size:12px;color:#4b5563;margin-top:4px}',
      '.inv-body{white-space:pre-wrap;font-family:"Consolas","Courier New",monospace;font-size:11.5px;line-height:1.65}',
      '.inv-fields{font-size:12px;margin-bottom:10px}',
      '.inv-fields div{margin-bottom:2px}',
      '.inv-fields b{display:inline-block;min-width:96px;color:#6b7280;font-weight:700;font-size:10.5px;text-transform:uppercase}',
      '.inv-img{display:block;max-width:100%;margin:0 auto;border:1px solid #e5e7eb;border-radius:8px}',
      '.inv-empty{color:#9ca3af;font-style:italic;font-size:12px}',
      '@media print{body{padding:0}.inv-page{page-break-before:always}}'
    ].join('');

    var out = [];
    out.push('<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8">');
    out.push('<meta name="viewport" content="width=device-width,initial-scale=1">');
    out.push('<title>OZON · сводка ' + humanDate(iso(today())) + '</title>');
    out.push('<style>' + css + '</style></head><body><div class="wrap">');

    out.push('<h1>OZON · сводка</h1>');
    out.push('<div class="sub">' + humanDate(iso(today())) + ' · смен: ' + shifts.length +
      ' · заказов: ' + orders.length + '</div>');

    /* итоги */
    out.push('<div class="cards">');
    out.push('<div class="card green"><span>Накоплено</span><b>' + money(s.saved) + '</b></div>');
    out.push('<div class="card"><span>Цель</span><b>' + money(s.goal) + '</b></div>');
    out.push('<div class="card"><span>Осталось</span><b>' + money(s.left) + '</b></div>');
    out.push('<div class="card"><span>Дедлайн</span><b>' + humanDate(state.deadline) + '</b></div>');
    if (s.withdrawn > 0) {
      out.push('<div class="card red"><span>Снято</span><b>−' + money(s.withdrawn) + '</b></div>');
    }
    out.push('</div>');

    /* смены */
    if (shifts.length) {
      out.push('<h2>Смены</h2><table><thead><tr>' +
        '<th>Дата</th><th>Режим</th><th class="num">Всего</th><th class="num">Другу</th>' +
        '<th class="num">Тебе</th><th>Заметка</th></tr></thead><tbody>');
      var tAll = 0, tMine = 0;
      shifts.forEach(function (e) {
        var mine = mineOfDay(e);
        tAll += num(e.total);
        tMine += mine;
        out.push('<tr><td>' + humanDate(e.date) + '</td>' +
          '<td>' + (e.mode === 'solo' ? 'соло' : 'дуо') + '</td>' +
          '<td class="num">' + money(e.total) + '</td>' +
          '<td class="num">' + money(friendOf(e)) + '</td>' +
          '<td class="num">' + money(mine) + '</td>' +
          '<td>' + esc(e.note || '') + '</td></tr>');
      });
      out.push('<tr class="total"><td colspan="2">Итого</td>' +
        '<td class="num">' + money(tAll) + '</td><td class="num"></td>' +
        '<td class="num">' + money(tMine) + '</td><td></td></tr>');
      out.push('</tbody></table>');
    }

    /* заказы */
    if (orders.length) {
      out.push('<h2>Заказы</h2><table><thead><tr>' +
        '<th>№</th><th>Дата</th><th>Заказчик</th><th>Телефон</th><th>Адрес</th><th>Метро</th>' +
        '<th class="num">Доставка</th><th class="num">Итого</th><th>Оплата</th><th>Статус</th></tr></thead><tbody>');
      var oSum = 0;
      orders.forEach(function (o) {
        oSum += num(o.amount);
        var payTxt = o.paid === 'yes' ? 'оплачен'
          : o.paid === 'partial' ? 'не полностью · долг ' + money(num(o.due))
          : 'не оплачен' + (orderSum(o) > 0 ? ' · ' + money(orderSum(o)) : '');
        out.push('<tr><td>' + esc(o.number || '—') + '</td>' +
          '<td>' + humanDate(o.date) + '</td>' +
          '<td>' + esc(o.customer || '') + '</td>' +
          '<td>' + esc(formatPhone(o.phone)) + '</td>' +
          '<td>' + esc(o.address || '') + '</td>' +
          '<td>' + esc(o.metro || '') + '</td>' +
          '<td class="num">' + (o.amount ? money(o.amount) : '') + '</td>' +
          '<td class="num">' + (o.total ? money(o.total) : '') + '</td>' +
          '<td class="pay-' + esc(o.paid || 'no') + '">' + esc(payTxt) + '</td>' +
          '<td>' + (STATUS_LABEL[o.status] || 'в работе') + '</td></tr>');
      });
      out.push('<tr class="total"><td colspan="6">Итого доставка</td>' +
        '<td class="num">' + money(oSum) + '</td><td colspan="3"></td></tr>');
      if (totalDebt() > 0) {
        out.push('<tr class="total"><td colspan="8">Должны клиенты</td>' +
          '<td class="num">' + money(totalDebt()) + '</td><td></td></tr>');
      }
      out.push('</tbody></table>');
    }

    /* приходы */
    if (s.deposits.length) {
      out.push('<h2>Приходы</h2><table><thead><tr>' +
        '<th>Дата</th><th>Откуда</th><th>Заметка</th><th class="num">Сумма</th></tr></thead><tbody>');
      var dSum = 0;
      s.deposits.slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; }).forEach(function (d) {
        dSum += num(d.amount);
        out.push('<tr><td>' + humanDate(d.date) + '</td>' +
          '<td>' + esc(d.from || '—') + '</td>' +
          '<td>' + esc(d.note || '') + '</td>' +
          '<td class="num">+' + money(d.amount) + '</td></tr>');
      });
      out.push('<tr class="total"><td colspan="3">Итого пришло</td>' +
        '<td class="num">+' + money(dSum) + '</td></tr>');
      out.push('</tbody></table>');
    }

    /* снятия */
    if (s.withdrawals.length) {
      out.push('<h2>Снятия из копилки</h2><table><thead><tr>' +
        '<th>Дата</th><th>Куда</th><th class="num">Сумма</th></tr></thead><tbody>');
      var wSum = 0;
      s.withdrawals.slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; }).forEach(function (w) {
        wSum += num(w.amount);
        out.push('<tr><td>' + humanDate(w.date) + '</td><td>' + esc(w.note || '—') + '</td>' +
          '<td class="num">−' + money(w.amount) + '</td></tr>');
      });
      out.push('<tr class="total"><td colspan="2">Итого снято</td>' +
        '<td class="num">−' + money(wSum) + '</td></tr>');
      out.push('</tbody></table>');
    }

    /* накладные в конце */
    var withPhotos = orders.filter(function (o) { return o.photos.length; });
    if (invMode && withPhotos.length) {
      out.push('<div class="inv-page"><h1>Накладные</h1>' +
        '<div class="sub">' + withPhotos.length + ' ' +
        plural(withPhotos.length, 'заказ', 'заказа', 'заказов') + ' с фото</div></div>');
    }

    var head = out.join('');
    var tail = '</div></body></html>';

    if (!invMode || !withPhotos.length) {
      return Promise.resolve(new Blob([head + tail], { type: 'text/html;charset=utf-8' }));
    }

    /* собираем накладные по очереди */
    var chain = Promise.resolve('');
    withPhotos.forEach(function (o) {
      chain = chain.then(function (acc) {
        return invoiceHTML(o, invMode).then(function (h) { return acc + h; });
      });
    });

    return chain.then(function (invHTML) {
      return new Blob([head + invHTML + tail], { type: 'text/html;charset=utf-8' });
    });
  }

  /* одна накладная: текстом или картинкой */
  function invoiceHTML(o, mode) {
    var title = 'Накладная';
    var meta = [];
    if (o.number) meta.push('№ ' + o.number);
    if (o.date) meta.push('от ' + humanDate(o.date));

    var head = '<div class="inv-head">' +
      '<div class="inv-title">' + esc(title) + '</div>' +
      (meta.length ? '<div class="inv-meta">' + esc(meta.join(' ')) + '</div>' : '') +
    '</div>';

    var fields = '<div class="inv-fields">';
    if (o.customer) fields += '<div><b>Заказчик</b>' + esc(o.customer) + '</div>';
    if (o.phone) fields += '<div><b>Телефон</b>' + esc(formatPhone(o.phone)) + '</div>';
    if (o.address) fields += '<div><b>Адрес</b>' + esc(o.address) + '</div>';
    if (o.metro) fields += '<div><b>Метро</b>' + esc(o.metro) + '</div>';
    if (o.amount) fields += '<div><b>Доставка</b>' + money(o.amount) + '</div>';
    if (o.total) fields += '<div><b>Итого</b>' + money(o.total) + '</div>';
    fields += '</div>';

    if (mode === 'text') {
      var txt = String(o.ocrText || '').trim();
      var body = txt
        ? '<div class="inv-body">' + esc(txt) + '</div>'
        : '<div class="inv-empty">Текст накладной не распознан — есть только фото.</div>';
      return Promise.resolve('<div class="inv">' + head + fields + body + '</div>');
    }

    /* изображением: берём уже обработанные сканы.
       Поворачиваем вертикальные фото в горизонталь — отчёт должен
       читаться как альбом, а не как стопка повёрнутых страниц. */
    var imgs = [];
    var chain = Promise.resolve();
    o.photos.forEach(function (pid) {
      chain = chain.then(function () {
        return window.KugooPhotos.get(pid).then(function (rec) {
          if (!rec || !rec.blob) return null;
          return landscapeDataURL(rec.blob).then(function (url) { imgs.push(url); });
        }).catch(function () { return null; });
      });
    });

    return chain.then(function () {
      var body = imgs.length
        ? imgs.map(function (u) { return '<img class="inv-img" src="' + u + '" alt="Накладная">'; }).join('')
        : '<div class="inv-empty">Фото накладной не найдено.</div>';
      return '<div class="inv">' + head + fields + body + '</div>';
    });
  }


  function importJSON(file) {
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var o = JSON.parse(String(reader.result));
        if (Array.isArray(o)) o = { entries: o };
        if (!o || (!o.entries && !o.data)) throw new Error('bad');

        var isFull = o.kind === 'full-backup' || (o.photos && typeof o.photos === 'object' && !Array.isArray(o.photos));
        var src = o.settings ? Object.assign({}, o.settings, o) : o;

        /* страховка: сохраняем текущее состояние, чтобы импорт можно было откатить */
        forceSnapshot('перед восстановлением из файла');

        if (o.data) {
          var cut = num(o.cut);
          state.entries = Object.keys(o.data).map(function (d) {
            var t = num(o.data[d]);
            return normalizeEntry({ id: uid(), date: d, total: t, mode: 'duo', cut: Math.min(t, cut), note: '' });
          });
        } else {
          state.entries = (o.entries || []).map(normalizeEntry);
        }
        if (src.goal != null) state.goal = Math.max(1, num(src.goal));
        if (src.deadline) state.deadline = src.deadline;
        if (src.start != null) state.start = Math.max(0, num(src.start));
        if (src.mode) state.mode = src.mode === 'solo' ? 'solo' : 'duo';
        if (src.cutType) state.cutType = src.cutType === 'percent' ? 'percent' : 'first';
        if (src.cut != null) state.cut = Math.max(0, num(src.cut));
        if (src.cutPercent != null) state.cutPercent = clamp(num(src.cutPercent), 0, 100);
        if (src.shiftsPerWeek != null) state.shiftsPerWeek = clamp(num(src.shiftsPerWeek) || 2, 1, 7);
        if (src.rate != null) state.rate = Math.max(1, num(src.rate) || 700);
        if (src.perDay != null) state.perDay = clamp(num(src.perDay) || 20, 1, 200);
        if (src.countOrders != null) state.countOrders = src.countOrders !== false;

        /* остальные настройки: план, распознавание, уведомления, автозакрытие */
        if (Array.isArray(src.plan) && src.plan.length === 7) {
          state.plan = src.plan.map(function (n) { return clamp(Math.round(num(n)), 0, 50); });
        }
        if (src.planOn != null) state.planOn = src.planOn === true;
        if (src.calcDate != null) state.calcDate = String(src.calcDate || '');
        if (src.scanPhotos != null) state.scanPhotos = src.scanPhotos !== false;
        if (src.autoOcr != null) state.autoOcr = src.autoOcr !== false;
        if (src.notifyOrders != null) state.notifyOrders = src.notifyOrders === true;
        if (src.autoClose != null) state.autoClose = src.autoClose !== false;
        if (src.localOnly != null) state.localOnly = src.localOnly !== false;
        if (src.routeMode && ['auto', 'pedestrian', 'bicycle'].indexOf(src.routeMode) > -1) state.routeMode = src.routeMode;

        /* оформление: тема и свой цвет акцента */
        var look = o.appearance || {};
        if (look.theme === 'dark' || look.theme === 'light' || look.theme === 'auto') {
          applyTheme(look.theme);
        }
        if (look.accent && (look.accent.a || look.accent.b)) {
          applyAccent({ a: String(look.accent.a || ''), b: String(look.accent.b || '') });
        } else if (look.accent) {
          applyAccent({ a: '', b: '' });
        }

        /* фото из полного бэкапа: восстанавливаем по тем же id */
        var photoMap = isFull ? o.photos : null;
        var photoJobs = [];

        /* что уже привязано сейчас — пригодится, если в файле только
           количество фото (старый «Экспорт JSON» писал photos: <число>) */
        var hadPhotos = {};
        state.orders.forEach(function (o) {
          hadPhotos[o.id] = (o.photos || []).slice();
        });

        if (Array.isArray(o.orders)) {
          state.orders = o.orders.map(function (x) {
            var copy = Object.assign({}, x);
            var keep = [];

            if (Array.isArray(copy.photos)) {
              /* массив id: оставляем те, что реально есть в файле или в хранилище */
              copy.photos.forEach(function (pid) {
                if (typeof pid !== 'string') return;
                if (photoMap && photoMap[pid]) {
                  keep.push(pid);
                  photoJobs.push({ pid: pid, data: photoMap[pid] });
                } else if (!photoMap) {
                  keep.push(pid);          // id без содержимого — привяжем, если файл есть
                }
              });
            } else if (typeof copy.photos === 'number' && copy.photos > 0) {
              /* старый формат: только число. Запоминаем, сколько фото было нужно —
                 по этому подскажем, к каким заказам привязать найденные файлы. */
              copy.photosWanted = Math.min(12, Math.round(copy.photos));
              if (hadPhotos[copy.id] && hadPhotos[copy.id].length) {
                keep = hadPhotos[copy.id].slice();
              }
            } else if (hadPhotos[copy.id] && hadPhotos[copy.id].length) {
              keep = hadPhotos[copy.id].slice();
            }

            copy.photos = keep;
            /* у старых файлов нет времени сохранения — ставим полдень даты
               заказа и помечаем, чтобы не гадать по нему */
            if (!num(copy.created)) {
              var dd = fromISO(copy.date);
              if (dd && !isNaN(dd.getTime())) {
                dd.setHours(12, 0, 0, 0);
                copy.created = dd.getTime();
                copy.createdApprox = true;
              }
            }
            return normalizeOrder(copy);
          });
        }

        /* снятия из копилки */
        if (Array.isArray(src.withdrawals)) {
          state.withdrawals = src.withdrawals
            .filter(function (w) { return w && num(w.amount) > 0; })
            .map(normalizeWithdrawal);
        }

        /* приходы: чаевые, переводы, возвраты */
        if (Array.isArray(src.deposits)) {
          state.deposits = src.deposits
            .filter(function (d) { return d && num(d.amount) > 0; })
            .map(normalizeDeposit);
        }

        /* сохраняем данные сразу, не дожидаясь восстановления фото:
           даже если закрыть приложение посреди импорта, записи не потеряются */
        save();

        var restorePhotos = function () {
          if (!photoJobs.length || !window.KugooPhotos) return Promise.resolve(0);
          var done = 0;
          var chain = Promise.resolve();
          photoJobs.forEach(function (job) {
            chain = chain.then(function () {
              var blob = dataURLToBlob(job.data);
              var meta = { restored: true };
              if (o.photoMeta && o.photoMeta[job.pid] && o.photoMeta[job.pid].order) {
                meta.order = o.photoMeta[job.pid].order;
              }
              return window.KugooPhotos.save(blob, meta, { prepared: true })
                .then(function (rec) {
                  /* id мог измениться — подменяем в заказах */
                  state.orders.forEach(function (o2) {
                    o2.photos = o2.photos.map(function (p) { return p === job.pid ? rec.id : p; });
                  });
                  done++;
                }).catch(function () {});
            });
          });
          return chain.then(function () { return done; });
        };

        restorePhotos().then(function (restored) {
          /* фото могли остаться в хранилище без связи — привязываем обратно */
          return rescuePhotos({ time: false }).then(function (r) {
            return { restored: restored, rescued: r.relinked };
          }).catch(function () { return { restored: restored, rescued: 0 }; });
        }).then(function (res) {
          invalidatePhotoStats();
          save();
          render();
          var photosTxt = res.restored ? ', фото ' + res.restored : '';
          if (res.rescued) photosTxt += ', вернул связь с фото ' + res.rescued;
          toast('Восстановлено · записей ' + state.entries.length +
            ', заказов ' + state.orders.length + photosTxt);
        });
      } catch (e) {
        toast('Не получилось прочитать файл');
      }
    };
    reader.readAsText(file);
  }

  function storageOk() {
    try { localStorage.setItem('__t', '1'); localStorage.removeItem('__t'); return true; } catch (e) { return false; }
  }

  /* ============================================================
     СПАСЕНИЕ ФОТО
     Фото накладных лежат в IndexedDB отдельно от заказов.
     Если связь «заказ → фото» потерялась (импорт старого JSON,
     сбой, сброс настроек) — сами файлы обычно остаются на месте.
     Их можно привязать обратно: у каждого фото записан id заказа
     (meta.order), а если его нет — подбираем по времени создания.
     ============================================================ */

  /* пересчитать статистику фото при следующем показе настроек */
  function invalidatePhotoStats() { ui.photoStats = null; }

  /* все id фото, которые уже привязаны к заказам */
  function linkedPhotoIds() {    var set = {};
    state.orders.forEach(function (o) {
      (o.photos || []).forEach(function (p) { set[p] = true; });
    });
    return set;
  }

  /* сколько фото в хранилище, сколько привязано, сколько потеряно */
  function photoStats() {
    if (!window.KugooPhotos) return Promise.resolve({ inDb: 0, linked: 0, orphans: 0, bytes: 0 });
    return window.KugooPhotos.all().then(function (all) {
      var linked = linkedPhotoIds();
      var bytes = 0, orphans = 0, linkedCount = 0;
      all.forEach(function (rec) {
        bytes += rec.blob ? rec.blob.size : 0;
        if (linked[rec.id]) linkedCount++;
        else orphans++;
      });
      return { inDb: all.length, linked: linkedCount, orphans: orphans, bytes: bytes };
    }).catch(function () {
      return { inDb: 0, linked: 0, orphans: 0, bytes: 0 };
    });
  }

  /* привязать фото к заказу без дублей */
  function attachPhoto(orderId, pid) {
    var o = state.orders.filter(function (x) { return x.id === orderId; })[0];
    if (!o) return false;
    if (!Array.isArray(o.photos)) o.photos = [];
    if (o.photos.indexOf(pid) > -1) return false;
    if (o.photos.length >= 12) return false;
    o.photos.push(pid);
    return true;
  }

  /* подобрать заказ по времени: фото сделано чуть раньше, чем сохранён заказ */
  function guessOrderForPhoto(rec) {
    var madeAt = num(rec.created);
    if (!madeAt) return null;
    var best = null, bestDiff = Infinity;
    state.orders.forEach(function (o) {
      /* у заказов из старых файлов время неизвестно — по нему не гадаем */
      if (o.createdApprox) return;
      var at = num(o.created);
      if (!at) return;
      var diff = at - madeAt;               // заказ сохраняют ПОСЛЕ фото
      if (diff < -60000 || diff > 3 * 3600000) return;   // от -1 мин до 3 ч
      if (diff < bestDiff) { bestDiff = diff; best = o; }
    });
    return best;
  }

  /* один подбор для фото: сначала по дате, потом по времени */
  function guessOrderForRecord(rec) {
    return guessOrderByDate(rec) || guessOrderForPhoto(rec);
  }

  /* сколько фото было у заказа: из старого файла приходит только число */
  function photosWanted(o) {
    var w = num(o && o.photosWanted);
    if (w > 0) return w;
    return (o && o.photos ? o.photos.length : 0);
  }

  /* заказу ещё нужно фото? */
  function orderNeedsPhoto(o) {
    var want = photosWanted(o);
    if (!want) return false;                     // неизвестно — не угадываем
    return (o.photos || []).length < want;
  }

  /* подбор по дате: фото сделано в тот же день, что и заказ.
     Это самый надёжный признак — дата заказа есть всегда, а точное
     время сохранения у старых файлов теряется. */
  function guessOrderByDate(rec) {
    var madeAt = num(rec.created);
    if (!madeAt) return null;
    var day = iso(new Date(madeAt));
    var same = state.orders.filter(function (o) {
      return o.date === day && orderNeedsPhoto(o);
    });
    if (!same.length) return null;

    /* при равных шансах берём тот, у кого сохранение ближе по времени,
       а если времени нет — тот, где не хватает больше всего фото */
    same.sort(function (a, b) {
      var da = num(a.created) ? Math.abs(num(a.created) - madeAt) : Infinity;
      var db = num(b.created) ? Math.abs(num(b.created) - madeAt) : Infinity;
      if (da !== db) return da - db;
      return (photosWanted(b) - (b.photos || []).length) - (photosWanted(a) - (a.photos || []).length);
    });
    return same[0];
  }

  /**
   * Ищем потерянные фото и привязываем.
   * exact — по записанному id заказа (надёжно),
   * byTime — по времени создания (подсказка, применяем только при opts.time=true)
   */
  function rescuePhotos(opts) {
    opts = opts || {};
    if (!window.KugooPhotos) return Promise.resolve({ inDb: 0, relinked: 0, byTime: 0, left: 0 });

    return window.KugooPhotos.all().then(function (all) {
      var linked = linkedPhotoIds();
      var orphans = all.filter(function (rec) { return !linked[rec.id]; });

      var byExact = 0, byTime = 0;
      var rest = [];

      /* 1) точное совпадение по meta.order — безопасно */
      orphans.forEach(function (rec) {
        var oid = rec.meta && rec.meta.order;
        if (oid && attachPhoto(oid, rec.id)) byExact++;
        else rest.push(rec);
      });

      /* 2) по дате и времени — только если попросили явно */
      var stillLeft = [];
      rest.forEach(function (rec) {
        if (!opts.time) { stillLeft.push(rec); return; }
        var guess = guessOrderForRecord(rec);
        if (guess && attachPhoto(guess.id, rec.id)) byTime++;
        else stillLeft.push(rec);
      });

      var result = {
        inDb: all.length,
        relinked: byExact,
        byTime: byTime,
        left: stillLeft.length,
        orphans: stillLeft
      };

      if (byExact || byTime) { invalidatePhotoStats(); save(); render(); }
      return result;
    });
  }

  /* ручная привязка: список потерянных фото и выбор заказа */
  function openOrphanPhotos() {
    if (!window.KugooPhotos) { toast('Хранилище фото недоступно'); return; }

    window.KugooPhotos.all().then(function (all) {
      var linked = linkedPhotoIds();
      var orphans = all.filter(function (rec) { return !linked[rec.id]; });

      if (!orphans.length) {
        toast('Потерянных фото нет — всё на месте');
        return;
      }

      orphans.sort(function (a, b) { return num(b.created) - num(a.created); });

      var rows = orphans.map(function (rec, i) {
        var when = rec.created ? humanDate(iso(new Date(rec.created))) + ', ' +
          new Date(rec.created).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : '—';
        var guess = guessOrderForRecord(rec);
        var guessTxt = guess
          ? 'похоже на заказ ' + (guess.number ? '№ ' + guess.number : 'без номера') + ' · ' + humanDate(guess.date)
          : 'заказ не определён — выбери вручную';
        var guessBtn = guess
          ? '<button type="button" class="btn sm primary" data-orphan-guess="' + esc(rec.id) + '" ' +
              'data-orphan-to="' + esc(guess.id) + '">К № ' + esc(guess.number || '—') + '</button>'
          : '';
        return '<div class="orphan-row" data-orphan="' + esc(rec.id) + '">' +
          '<div class="orphan-thumb" data-orphan-view="' + esc(rec.id) + '">' + icon('image') + '</div>' +
          '<div class="orphan-info">' +
            '<b>' + esc(when) + '</b>' +
            '<small>' + esc(guessTxt) + '</small>' +
          '</div>' +
          '<div class="orphan-acts">' + guessBtn +
            '<button type="button" class="btn sm" data-orphan-pick="' + esc(rec.id) + '">Выбрать</button>' +
          '</div>' +
        '</div>';
      }).join('');

      modalRoot.innerHTML = '<div class="modal modal-wide" role="dialog" aria-modal="true" aria-labelledby="orTitle">' +
        '<div class="modal-head">' +
          '<div><h3 id="orTitle">Потерянные фото</h3>' +
            '<p>Найдено ' + orphans.length + ' ' + plural(orphans.length, 'фото', 'фото', 'фото') +
            ' без заказа</p></div>' +
          '<button class="icon-btn" data-close aria-label="Закрыть">' + icon('x') + '</button>' +
        '</div>' +
        '<div class="set-note" style="margin-bottom:12px">' +
          'Файлы целы — потерялась только связь с заказом. Выбери заказ для каждого фото.' +
        '</div>' +
        '<div class="orphan-list">' + rows + '</div>' +
        '<div class="modal-actions">' +
          '<button type="button" class="btn primary" data-orphan-auto>' + icon('sparkles') + 'Подобрать автоматически</button>' +
          '<button type="button" class="btn ghost" data-close>Закрыть</button>' +
        '</div>' +
      '</div>';

      modalRoot.classList.add('open');
      document.body.style.overflow = 'hidden';

      /* миниатюры */
      orphans.forEach(function (rec) {
        var box = $('[data-orphan="' + rec.id + '"] .orphan-thumb');
        if (!box) return;
        var src = rec.thumb || rec.blob;
        if (!src) return;
        var url = URL.createObjectURL(src);
        box.innerHTML = '<img src="' + url + '" alt="Фото">';
        box.setAttribute('data-orphan-view', rec.id);
      });

      $('[data-orphan-auto]', modalRoot).addEventListener('click', function () {
        rescuePhotos({ time: true }).then(function (r) {
          closeModal();
          toast('Привязано ' + (r.relinked + r.byTime) + ' фото' +
            (r.left ? ' · осталось ' + r.left : ''), { label: 'Проверить', run: openOrphanPhotos });
        });
      });
    });
  }

  /* выбор заказа для конкретного фото */
  function pickOrderForPhoto(pid) {
    var list = state.orders.slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; });
    if (!list.length) { toast('Заказов нет — сначала восстанови бэкап'); return; }

    var rows = list.map(function (o) {
      return '<button type="button" class="pick-row" data-pick-order="' + esc(o.id) + '" data-pick-photo="' + esc(pid) + '">' +
        '<span class="pick-num">' + esc(o.number ? '№ ' + o.number : '—') + '</span>' +
        '<span class="pick-who">' + esc(o.customer || o.address || 'без имени') + '</span>' +
        '<span class="pick-date">' + humanDate(o.date) + '</span>' +
        '<span class="pick-cnt">' + (o.photos || []).length + ' фото</span>' +
      '</button>';
    }).join('');

    var old = $('#pickRoot');
    if (old) old.remove();

    var root = document.createElement('div');
    root.id = 'pickRoot';
    root.className = 'ask-root';
    root.innerHTML = '<div class="ask-card pick-card" role="dialog" aria-modal="true">' +
      '<div class="create-head"><span class="create-ico">' + icon('image') + '</span>' +
        '<h3>К какому заказу?</h3><p>Выбери заказ для этого фото</p></div>' +
      '<div class="pick-list">' + rows + '</div>' +
      '<div class="modal-actions"><button type="button" class="btn ghost" data-pick-close>Отмена</button></div>' +
    '</div>';

    document.body.appendChild(root);
    requestAnimationFrame(function () { root.classList.add('on'); });

    function close() {
      root.classList.remove('on');
      setTimeout(function () { root.remove(); }, 180);
    }

    root.addEventListener('click', function (e) {
      var pick = e.target.closest('[data-pick-order]');
      if (pick) {
        var oid = pick.getAttribute('data-pick-order');
        if (attachPhoto(oid, pid)) {
          save();
          render();
          toast('Фото привязано к заказу');
        } else {
          toast('Не удалось — в заказе уже 12 фото');
        }
        close();
        setTimeout(function () { if ($('#orTitle')) openOrphanPhotos(); }, 250);
        return;
      }
      if (e.target === root || e.target.closest('[data-pick-close]')) close();
    });
  }

  /* ============================================================
     РЕЗЕРВНЫЕ КОПИИ
     ============================================================ */
  var BAK_KEY = 'kugoo.bak';
  /* снимков много: нужный «как было утром» не должен вытесняться */
  var BAK_MAX = 40;

  function blobToDataURL(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result)); };
      r.onerror = function () { reject(new Error('read')); };
      r.readAsDataURL(blob);
    });
  }

  function dataURLToBlob(url) {
    var parts = String(url).split(',');
    var mime = (parts[0].match(/:(.*?);/) || [])[1] || 'image/jpeg';
    var bin = atob(parts[1] || '');
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }

  /* фото горизонтально: вертикальный снимок накладной поворачиваем на 90°.
     Короткая сторона становится шириной — так все страницы отчёта
     одинаковой ориентации и не «прыгают» при прокрутке. */
  function landscapeDataURL(blob) {
    return new Promise(function (resolve) {
      var fail = function () { blobToDataURL(blob).then(resolve).catch(function () { resolve(''); }); };

      if (!window.createImageBitmap || !document.createElement('canvas').getContext) return fail();

      createImageBitmap(blob).then(function (bmp) {
        try {
          var portrait = bmp.height > bmp.width;
          if (!portrait) {
            var w0 = bmp.width, h0 = bmp.height;
            bmp.close && bmp.close();
            return blobToDataURL(blob).then(resolve).catch(function () { resolve(''); });
          }

          /* длинную сторону ограничиваем: отчёт не должен весить десятки мегабайт */
          var longSide = Math.min(2200, bmp.height);
          var scale = longSide / bmp.height;
          var w = Math.round(bmp.height * scale);
          var h = Math.round(bmp.width * scale);

          var canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          var ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);

          /* поворот на 90° по часовой стрелке */
          ctx.translate(w / 2, h / 2);
          ctx.rotate(Math.PI / 2);
          ctx.drawImage(bmp, -bmp.width * scale / 2, -bmp.height * scale / 2,
                        bmp.width * scale, bmp.height * scale);

          bmp.close && bmp.close();
          resolve(canvas.toDataURL('image/jpeg', 0.82));
        } catch (e) {
          fail();
        }
      }).catch(fail);
    });
  }

  /* полный бэкап: настройки + смены + заказы + сами фото.
     Берём ВСЕ фото из хранилища, включая ещё не привязанные —
     иначе бэкап снова окажется неполным. */
  function collectBackup(onStep) {
    var photos = {};
    var meta = {};

    /* сначала читаем хранилище целиком, потом собираем список id —
       иначе не привязанные фото в бэкап не попадут */
    var start = window.KugooPhotos
      ? window.KugooPhotos.all().catch(function () { return []; })
      : Promise.resolve([]);

    return start.then(function (all) {
      var ids = [];
      state.orders.forEach(function (o) {
        (o.photos || []).forEach(function (p) { if (ids.indexOf(p) < 0) ids.push(p); });
      });
      (all || []).forEach(function (rec) {
        if (ids.indexOf(rec.id) < 0) ids.push(rec.id);
        meta[rec.id] = rec.meta || null;
      });

      var chain = Promise.resolve();
      ids.forEach(function (pid, i) {
        chain = chain.then(function () {
          if (onStep) onStep(i + 1, ids.length);
          return window.KugooPhotos.get(pid).then(function (rec) {
            if (rec && rec.blob) return blobToDataURL(rec.blob).then(function (d) { photos[pid] = d; });
          }).catch(function () { /* пропускаем битое фото */ });
        });
      });

      return chain.then(function () {
        return {
          app: 'ozon-tracking',
          version: 8,
          kind: 'full-backup',
          exportedAt: new Date().toISOString(),
          /* ВСЕ настройки: и суммы, и вид, и поведение приложения.
             Бэкап должен возвращать приложение ровно таким, каким оно было. */
          settings: {
            goal: state.goal, deadline: state.deadline, start: state.start,
            mode: state.mode, cutType: state.cutType, cut: state.cut,
            cutPercent: state.cutPercent, shiftsPerWeek: state.shiftsPerWeek,
            rate: state.rate, perDay: state.perDay,
            countOrders: state.countOrders !== false,
            plan: (state.plan || []).slice(),
            planOn: state.planOn === true,
            calcDate: state.calcDate || '',
            scanPhotos: state.scanPhotos !== false,
            autoOcr: state.autoOcr !== false,
            notifyOrders: state.notifyOrders === true,
            autoClose: state.autoClose !== false,
            localOnly: state.localOnly !== false,
            routeMode: state.routeMode || 'auto'
          },
          /* оформление хранится отдельно от данных — тоже сохраняем */
          appearance: {
            theme: getTheme(),
            accent: getAccent()
          },
          entries: state.entries,
          orders: state.orders,
          /* деньги, пришедшие не заказом, и снятия из копилки */
          deposits: state.deposits || [],
          withdrawals: state.withdrawals || [],
          photos: photos,
          /* к какому заказу относилось фото — пригодится при восстановлении */
          photoMeta: meta
        };
      });
    });
  }

  function exportBackup() {
    if (!state.entries.length && !state.orders.length) { toast('Пока нечего сохранять'); return; }
    toast('Готовлю бэкап с фото…');
    collectBackup().then(function (data) {
      var n = Object.keys(data.photos).length;
      download(new Blob([JSON.stringify(data)], { type: 'application/json' }),
        'kugoo-backup-' + iso(today()) + '.json');
      toast('Бэкап готов · заказов ' + state.orders.length + ', фото ' + n);
    }).catch(function () {
      toast('Не удалось собрать бэкап');
    });
  }

  /* автоснимок в браузере — на случай ошибки или сбоя.
     Храним много снимков: раньше их было всего 3, и нужный
     («как было в 10:00») успевал вытесниться. */
  function makeSnapshot(reason) {
    return {
      at: Date.now(),
      reason: reason || '',
      entries: JSON.parse(JSON.stringify(state.entries)),
      orders: JSON.parse(JSON.stringify(state.orders)),
      goal: state.goal, deadline: state.deadline, start: state.start
    };
  }

  function writeSnapshots(list) {
    /* не даём localStorage разрастись: держим не больше ~3 МБ */
    var LIMIT = 3 * 1024 * 1024;
    var out = list.slice(0, BAK_MAX);
    while (out.length > 1) {
      var size = JSON.stringify(out).length;
      if (size <= LIMIT) break;
      out = out.slice(0, out.length - 1);
    }
    try {
      localStorage.setItem(BAK_KEY, JSON.stringify(out));
      return true;
    } catch (e) {
      /* нет места — оставляем только свежие */
      try {
        localStorage.setItem(BAK_KEY, JSON.stringify(out.slice(0, 3)));
        return true;
      } catch (e2) { return false; }
    }
  }

  function autoSnapshot() {
    if (!state.entries.length && !state.orders.length) return;
    try {
      var raw = localStorage.getItem(BAK_KEY);
      var list = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(list)) list = [];

      var snap = makeSnapshot('');

      /* не плодим одинаковые снимки */
      if (list.length) {
        var last = list[0];
        if (JSON.stringify({ e: last.entries, o: last.orders }) === JSON.stringify({ e: snap.entries, o: snap.orders })) return;
      }
      list.unshift(snap);
      writeSnapshots(list);
    } catch (e) { /* нет места — молча пропускаем */ }
  }

  /* принудительный снимок: перед импортом, сбросом, восстановлением */
  function forceSnapshot(reason) {
    try {
      var raw = localStorage.getItem(BAK_KEY);
      var list = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(list)) list = [];
      list.unshift(makeSnapshot(reason));
      return writeSnapshots(list);
    } catch (e) { return false; }
  }

  function snapshots() {
    try {
      var list = JSON.parse(localStorage.getItem(BAK_KEY) || '[]');
      return Array.isArray(list) ? list : [];
    } catch (e) { return []; }
  }

  function restoreSnapshot(at) {
    var list = snapshots();
    var snap = list.filter(function (s) { return s.at === at; })[0];
    if (!snap) { toast('Снимок не найден'); return; }

    /* текущее состояние тоже сохраняем — чтобы откат был обратим */
    forceSnapshot('перед откатом');

    state.entries = (snap.entries || []).map(normalizeEntry);
    state.orders = (snap.orders || []).map(normalizeOrder);
    if (snap.goal) state.goal = snap.goal;
    if (snap.deadline) state.deadline = snap.deadline;
    if (snap.start != null) state.start = snap.start;

    save();
    render();

    /* фото могли отвязаться — возвращаем связь */
    rescuePhotos({ time: false }).then(function (r) {
      toast('Восстановлено · записей ' + state.entries.length +
        ', заказов ' + state.orders.length + (r.relinked ? ', фото ' + r.relinked : ''));
    });
  }

  /* точное время снимка: 07.12, 10:04 */
  function snapTime(at) {
    var d = new Date(at);
    var dd = String(d.getDate()).padStart(2, '0');
    var mm = String(d.getMonth() + 1).padStart(2, '0');
    var hh = String(d.getHours()).padStart(2, '0');
    var mi = String(d.getMinutes()).padStart(2, '0');
    return dd + '.' + mm + ', ' + hh + ':' + mi;
  }

  /* сброс: меняем состояние на месте, чтобы не плодить «залипшие» ссылки.
     Фото в хранилище НЕ удаляем — их можно привязать заново,
     а стереть можно отдельной кнопкой. */
  function resetState() {
    /* перед сбросом обязательно оставляем точку возврата */
    forceSnapshot('перед сбросом');
    var fresh = JSON.parse(JSON.stringify(DEFAULTS));
    Object.keys(state).forEach(function (k) { if (!(k in fresh)) delete state[k]; });
    Object.keys(fresh).forEach(function (k) { state[k] = fresh[k]; });
    state.entries = [];
    state.orders = [];
    thumbCache = {};
    invalidatePhotoStats();
  }

  /* отдельное осознанное удаление самих фото */
  function clearPhotoStore() {
    if (!window.KugooPhotos) return Promise.resolve(0);
    return window.KugooPhotos.count().then(function (n) {
      return window.KugooPhotos.clear().then(function () {
        thumbCache = {};
        return n;
      });
    }).catch(function () { return 0; });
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

    /* «как считается» — маленькая кнопка с i */
    var infoEl = t.closest('[data-info]');
    if (infoEl) {
      ev.preventDefault();
      ev.stopPropagation();
      openExplain(infoEl.getAttribute('data-info'));
      return;
    }

    /* «Построить маршрут дня» — сначала узнаём, где я */
    var dayRouteBtn = t.closest('[data-dayroute]');
    if (dayRouteBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      openDayRoute();
      return;
    }

    /* «Маршрут» на заказе: без координат ссылка не построит маршрут */
    var routeLink = t.closest('[data-route]');
    if (routeLink && !readPos()) {
      ev.preventDefault();
      ev.stopPropagation();
      var routeAddr = routeLink.getAttribute('data-route');
      toast('Определяю, где ты…');
      getPos(function (pos) {
        if (pos && isFinite(pos.lat) && isFinite(pos.lon)) {
          window.open(routeUrl(routeAddr, pos), '_blank', 'noopener');
        } else {
          /* геолокация недоступна — показываем хотя бы адрес на карте */
          toast('Нет доступа к геолокации — открываю адрес на карте');
          window.open(mapUrl(routeAddr), '_blank', 'noopener');
        }
      });
      return;
    }

    var nav = t.closest('[data-view]');
    if (nav) { ev.preventDefault(); setView(nav.getAttribute('data-view')); return; }

    if (t.closest('[data-act="add"]')) {
      closeNotifications();
      /* в «Заказах» плюс всегда создаёт заказ, в «Сменах» — смену.
         На остальных экранах сначала спрашиваем, что создаём. */
      if (ui.view === 'orders') openOrder(null);
      else if (ui.view === 'journal') openEntry(null);
      else openCreateChooser();
      return;
    }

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

    /* ---------- заказы ---------- */
    if (t.closest('[data-act="add-order"]')) { closeNotifications(); openOrder(null); return; }

    /* док: свернуть/развернуть и «выдать все» */
    if (t.closest('[data-dockhead]')) { toggleDock(); return; }
    if (t.closest('[data-dockall]')) { doneAllOrders(); return; }

    /* маршрут: если координаты ещё не известны — определяем и открываем.
       Яндекс без начальной точки маршрут не строит, поэтому она нужна. */
    var routeLink = t.closest('[data-route]');
    if (routeLink && !readPos()) {
      ev.preventDefault();
      var routeAddr = routeLink.getAttribute('data-route');
      toast('Определяю, где ты…');
      getPos(function (p) {
        var url = routeUrl(routeAddr, p);
        var w = window.open(url, '_blank', 'noopener');
        if (!w) window.location.href = url;
        if (!p) toast('Разреши геолокацию — маршрут построится от тебя');
      });
      return;
    }

    /* накладная: открыть фото из карточки или просмотра */
    var openPh = t.closest('[data-open-photo]');
    if (openPh) {
      openPhotoViewer(openPh.getAttribute('data-open-photo'));
      return;
    }

    /* оплата: нажал на значок — переключил.
       Проверяем ДО клика по карточке, иначе откроется просмотр. */
    var payBtn = t.closest('[data-pay]');
    if (payBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      toggleOrderPaid(payBtn.getAttribute('data-pay'));
      return;
    }

    var ovPay = t.closest('[data-ovpay]');
    if (ovPay) {
      ev.preventDefault();
      ev.stopPropagation();
      closeViewModal();
      openOrder(ovPay.getAttribute('data-ovpay'));
      return;
    }

    /* адрес: клик по карточке открывает подробности, а не редактирование */
    var oDetail = t.closest('[data-odetail]');
    if (oDetail) {
      openOrderView(oDetail.getAttribute('data-odetail'));
      return;
    }

    var oEdit = t.closest('[data-oedit]');
    if (oEdit) {
      closeNotifications();
      if ($('.modal-view')) closeViewModal();
      openOrder(oEdit.getAttribute('data-oedit'));
      return;
    }

    /* вернуть снятие обратно в копилку */
    var spDel = t.closest('[data-spend-del]');
    if (spDel) {
      var wId = spDel.getAttribute('data-spend-del');
      var w = state.withdrawals.filter(function (x) { return x.id === wId; })[0];
      ask({
        title: 'Вернуть в копилку?',
        text: (w ? money(w.amount) : 'Эта сумма') + ' снова станет накопленной.',
        ok: 'Вернуть',
        icon: 'wallet'
      }).then(function (yes) {
        if (!yes) return;
        state.withdrawals = state.withdrawals.filter(function (x) { return x.id !== wId; });
        save();
        render();
        toast('Возвращено в копилку');
      });
      return;
    }

    /* убрать приход */
    var dpDel = t.closest('[data-dep-del]');
    if (dpDel) {
      var dId = dpDel.getAttribute('data-dep-del');
      var dp = (state.deposits || []).filter(function (x) { return x.id === dId; })[0];
      ask({
        title: 'Убрать приход?',
        text: (dp ? money(dp.amount) : 'Эта сумма') + ' исчезнет из копилки и из смены этого дня.',
        ok: 'Убрать',
        icon: 'trash'
      }).then(function (yes) {
        if (!yes) return;
        state.deposits = (state.deposits || []).filter(function (x) { return x.id !== dId; });
        save();
        render();
        toast('Приход убран');
      });
      return;
    }

    var oDel = t.closest('[data-odel]');
    if (oDel) {
      var delId = oDel.getAttribute('data-odel');
      var delO = state.orders.filter(function (x) { return x.id === delId; })[0];
      ask({
        title: 'Удалить заказ?',
        text: (delO && delO.number ? 'Заказ № ' + delO.number : 'Этот заказ') +
          ' удалится вместе с фото. Отменить будет нельзя.',
        ok: 'Удалить',
        danger: true,
        icon: 'trash'
      }).then(function (yes) { if (yes) removeOrder(delId); });
      return;
    }

    var oCopy = t.closest('[data-ocopy]');
    if (oCopy) { copyOrderField(oCopy.getAttribute('data-ocopy')); return; }

    var remindBtn = t.closest('[data-remind]');
    if (remindBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      remindAboutDebt(remindBtn.getAttribute('data-remind'));
      return;
    }

    /* чаевые по заказу: добавить или изменить позже */
    var tipBtn = t.closest('[data-tip-add]');
    if (tipBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      var tipOrder = state.orders.filter(function (x) { return x.id === tipBtn.getAttribute('data-tip-add'); })[0];
      if (tipOrder) openTips(tipOrder);
      return;
    }

    /* привязка потерянного фото к заказу */
    var orphanGuess = t.closest('[data-orphan-guess]');
    if (orphanGuess) {
      ev.preventDefault();
      ev.stopPropagation();
      var gPid = orphanGuess.getAttribute('data-orphan-guess');
      var gOid = orphanGuess.getAttribute('data-orphan-to');
      if (attachPhoto(gOid, gPid)) {
        invalidatePhotoStats();
        save();
        render();
        toast('Фото привязано к заказу');
        setTimeout(function () { if ($('#orTitle')) openOrphanPhotos(); }, 250);
      } else {
        toast('В заказе уже 12 фото');
      }
      return;
    }

    var orphanPick = t.closest('[data-orphan-pick]');
    if (orphanPick) {
      ev.preventDefault();
      ev.stopPropagation();
      pickOrderForPhoto(orphanPick.getAttribute('data-orphan-pick'));
      return;
    }

    var orphanView = t.closest('[data-orphan-view]');
    if (orphanView) {
      ev.preventDefault();
      ev.stopPropagation();
      openPhotoViewer(orphanView.getAttribute('data-orphan-view'));
      return;
    }

    var snapBtn = t.closest('[data-snap]');
    if (snapBtn) {
      restoreSnapshot(Number(snapBtn.getAttribute('data-snap')));
      return;
    }

    var oFilter = t.closest('[data-ofilter]');
    if (oFilter) {
      ui.orderFilter = oFilter.getAttribute('data-ofilter');
      $$('.filters [data-ofilter]').forEach(function (b) {
        b.classList.toggle('on', b.getAttribute('data-ofilter') === ui.orderFilter);
      });
      refreshOrdersList();
      return;
    }

    var oSt = t.closest('[data-ostatus]');
    if (oSt) {
      var wasInView = !!$('.modal-view');
      setOrderStatus(oSt.getAttribute('data-id'), oSt.getAttribute('data-ostatus'));
      if (wasInView) closeViewModal();
      return;
    }

    var oCard = t.closest('[data-order]');
    if (oCard) {
      /* кнопки внутри карточки и дока обрабатываются отдельно */
      if (t.closest('.order-actions') || t.closest('a') || t.closest('.dock-btns') ||
          t.closest('[data-dockhead]') || t.closest('[data-ostatus]')) return;
      closeNotifications();
      openOrderView(oCard.getAttribute('data-order'));
      return;
    }

    var cal = t.closest('[data-cal]');
    if (cal) {
      var act = cal.getAttribute('data-cal');
      if (act === 'prev') ui.calMonth = new Date(ui.calMonth.getFullYear(), ui.calMonth.getMonth() - 1, 1);
      else if (act === 'next') ui.calMonth = new Date(ui.calMonth.getFullYear(), ui.calMonth.getMonth() + 1, 1);
      else ui.calMonth = new Date(today().getFullYear(), today().getMonth(), 1);
      render();
      return;
    }

    /* ---------- палитра акцента ---------- */
    var preset = t.closest('[data-accent]');
    if (preset) {
      var val2 = preset.getAttribute('data-accent');
      if (val2 === 'reset') {
        applyAccent({ a: '', b: '' });
        try { localStorage.removeItem(ACCENT_KEY); } catch (e) {}
        render();
        toast('Цвет вернулся к фирменному');
        return;
      }
      var pp = val2.split('|');
      applyAccent({ a: pp[0], b: pp[1] });
      render();
      return;
    }

    var seg = t.closest('.seg button');
    if (seg) {
      var wrap = seg.closest('.seg');
      var key = wrap.getAttribute('data-seg');
      var val = seg.getAttribute('data-val');
      /* статус и оплата заказа обрабатываются внутри модалки */
      if (key === 'oStatus') return;
      if (key === 'oPaid') return;
      if (key === 'theme') {
        applyTheme(val);
        $$('.seg[data-seg="theme"] button').forEach(function (b) { b.classList.toggle('on', b === seg); });
        return;
      }
      if (key === 'mode') state.mode = val === 'solo' ? 'solo' : 'duo';
      if (key === 'cutType') state.cutType = val === 'percent' ? 'percent' : 'first';
      if (key === 'countOrders') state.countOrders = val !== 'off';
      if (key === 'scanPhotos') state.scanPhotos = val !== 'off';
      if (key === 'autoOcr') state.autoOcr = val !== 'off';
      if (key === 'notifyOrders') {
        if (val === 'on') enableNotif();
        else disableNotif();
        return;
      }
      if (key === 'autoClose') {
        state.autoClose = val !== 'off';
        save();
        scheduleAutoClose();
        render();
        toast(state.autoClose ? 'Смена будет закрываться в 23:59' : 'Смену закрываешь вручную');
        return;
      }
      if (key === 'localOnly') {
        state.localOnly = val !== 'off';
        save();
        render();
        toast(state.localOnly ? 'Локальный режим: в интернет не ходим' : 'Метро будет искаться в интернете');
        return;
      }
      if (key === 'syncAuto') {
        window.KugooSync.save({ auto: val !== 'off' });
        toast(val === 'off' ? 'Автосохранение выключено' : 'Автосохранение включено');
        if (val !== 'off' && syncOn()) syncNow(false);
        render();
        return;
      }
      save();
      render();
      return;
    }

    var actBtn = t.closest('[data-act]');
    if (actBtn) {
      var a = actBtn.getAttribute('data-act');
      if (a === 'menu') openMenu();
      else if (a === 'check-hide') {
        state.checklistHidden = true;
        save();
        render();
        toast('Подсказку можно вернуть в настройках');
      }
      else if (a === 'check-show') {
        state.checklistHidden = false;
        save();
        render();
        toast('Подсказка снова на обзоре');
      }
      else if (a === 'check-goal') {
        ui.view = 'settings';
        render();
        setTimeout(function () {
          var el = $('#f-goal');
          if (el) { el.focus(); el.select && el.select(); }
        }, 150);
      }
      else if (a === 'check-entry') {
        ui.view = 'journal';
        render();
        setTimeout(function () { openEntry(iso(today())); }, 120);
      }
      else if (a === 'check-order') {
        ui.view = 'orders';
        render();
        setTimeout(function () { openOrder(); }, 120);
      }
      else if (a === 'export') exportJSON();
      else if (a === 'goto-debt') {
        ui.view = 'orders';
        ui.orderFilter = 'debt';
        render();
        toast('Показаны заказы с долгом');
      }
      else if (a === 'backup') exportBackup();
      else if (a === 'csv') exportCSV();
      else if (a === 'csv-orders') openExportDialog();
      else if (a === 'print-orders') openExportDialog('print');
      else if (a === 'close-shift') closeShift(false);
      else if (a === 'shift-close') {
        var pend = state.orders.filter(function (o) { return o.status === 'done' && !o.logged; });
        if (pend.length < 3) {
          ask({
            title: 'Закрыть смену?',
            text: 'Выдано всего ' + pend.length + ' ' + plural(pend.length, 'заказ', 'заказа', 'заказов') +
              '. Обычно смену закрывают, когда заказов три и больше.',
            ok: 'Закрыть смену',
            icon: 'journal'
          }).then(function (yes) { if (yes) closeShift(true); });
          return;
        }
        closeShift(true);
      }
      else if (a === 'goto-shift') goToShiftPanel();
      else if (a === 'spend-add') openSpend();
    else if (a === 'deposit-add') openDeposit();
      else if (a === 'batch-upload') startBatchUpload();
      else if (a === 'share-day') shareDay();
      else if (a === 'plan-recalc') {
        save();
        refreshCalc();
        refreshPlan();
        var n = planWeekOrders();
        toast(n
          ? 'План: ' + n + ' ' + plural(n, 'заказ', 'заказа', 'заказов') + ' в неделю · ' +
            money(n * (num(state.rate) || 700))
          : 'Поставь заказы в дни недели');
      }
      else if (a === 'sync-now') syncNow(true);
      else if (a === 'sync-pull') {
        ask({
          title: 'Загрузить с сервера?',
          text: 'То, что сейчас в браузере, заменится данными с сервера.',
          ok: 'Загрузить',
          danger: true,
          icon: 'cloud'
        }).then(function (yes) { if (yes) syncPull(true); });
      }
      else if (a === 'sync-connect') {
        connectServer($('#srvUrl') ? $('#srvUrl').value : '', $('#srvToken') ? $('#srvToken').value : '');
      }
      else if (a === 'sync-off') {
        window.KugooSync.save({ url: '', token: '' });
        setSyncState({ busy: false, status: 'idle', error: '', at: 0 });
        render();
        toast('Сервер отключён — данные остаются в браузере');
      }
      else if (a === 'new-token') {
        var tk = window.KugooSync.newToken();
        if ($('#srvToken')) $('#srvToken').value = tk;
        toast('Ключ создан — скопируй его и вставь на всех устройствах');
      }
      else if (a === 'print') openExportDialog('print');
      else if (a === 'import') $('#importFile').click();
      else if (a === 'reset') {
        ask({
          title: 'Сбросить всё?',
          text: 'Удалятся все смены, заказы и настройки. Фото в хранилище останутся — ' +
            'их можно будет привязать заново. Точка возврата сохранится.',
          ok: 'Удалить всё',
          danger: true,
          icon: 'alert'
        }).then(function (yes) {
          if (!yes) return;
          resetState();
          save();
          render();
          toast('Всё сброшено', { label: 'Отменить', run: function () {
            var list = snapshots();
            if (list.length) restoreSnapshot(list[0].at);
          } });
        });
      }
      else if (a === 'photo-check') {
        invalidatePhotoStats();
        photoStats().then(function (st) {
          render();
          var msg = 'В хранилище ' + st.inDb + ' ' + plural(st.inDb, 'фото', 'фото', 'фото') +
            ' · привязано ' + st.linked +
            (st.orphans ? ' · без заказа ' + st.orphans : '') +
            ' · ' + Math.round(st.bytes / 1024) + ' КБ';
          if (!st.inDb) {
            ask({
              title: 'Фото в хранилище нет',
              text: 'Файлы фото не найдены. Такое бывает, если очистить данные сайта в браузере ' +
                'или открыть сайт в другом браузере. Загрузи бэкап с фото, если он есть.',
              ok: 'Понятно',
              icon: 'alert'
            });
          } else {
            toast(msg);
          }
        });
      }
      else if (a === 'photo-rescue') {
        toast('Ищу потерянные фото…');
        /* точное совпадение применяем сразу, остальное — на подтверждение */
        rescuePhotos({ time: false }).then(function (r) {
          invalidatePhotoStats();
          render();
          if (!r.inDb) {
            ask({
              title: 'Фото в хранилище нет',
              text: 'Файлы фото не найдены в этом браузере. Если открываешь сайт с другого ' +
                'устройства или чистил данные сайта — фото там. Без файлов восстановить нельзя, ' +
                'но данные заказов и смен целы.',
              ok: 'Понятно',
              icon: 'alert'
            });
            return;
          }
          if (r.relinked > 0) {
            toast('Вернул ' + r.relinked + ' ' + plural(r.relinked, 'фото', 'фото', 'фото') +
              ' к заказам' + (r.left ? ' · осталось ' + r.left : ''));
          }
          if (r.left) openOrphanPhotos();
          else if (!r.relinked) toast('Все фото на месте — привязывать нечего');
        });
      }
      else if (a === 'photo-orphans') openOrphanPhotos();
      else if (a === 'snap-now') {
        if (forceSnapshot('сохранено вручную')) {
          render();
          toast('Точка возврата сохранена');
        } else {
          toast('Не хватило места в браузере');
        }
      }
      else if (a === 'snap-export') {
        var snaps = snapshots();
        if (!snaps.length) { toast('Точек возврата пока нет'); return; }
        download(new Blob([JSON.stringify({
          app: 'ozon-tracking',
          kind: 'snapshots',
          exportedAt: new Date().toISOString(),
          snapshots: snaps
        })], { type: 'application/json' }),
          'kugoo-tochki-' + iso(today()) + '.json');
        toast('Скачано точек: ' + snaps.length);
      }
    }
  });

  function openDay(key) {
    /* если на этот день уже есть смена — показываем просмотр,
       менять можно только через карандашик */
    var same = state.entries.filter(function (e) { return e.date === key; });
    if (same.length) { openEntryView(same[same.length - 1].id); return; }
    openCreateChooser(key);
  }

  /* ---------- просмотр смены (только чтение) ---------- */
  function openEntryView(id) {
    var e = state.entries.filter(function (x) { return x.id === id; })[0];
    if (!e) return;

    var d = fromISO(e.date);
    var evStats = stats();
    var mine = evStats.byDate[e.date] || 0;   // день целиком: смена + приход − расход
    var friend = Math.max(0, num(e.total) - mineOf(e));
    var plus = depositsOf(e.date);
    var minus = withdrawnOf(e.date);
    var pending = pendingOf(e.date);
    var dayOrders = state.orders.filter(function (o) { return shiftDayOf(o) === e.date; });

    function dayRow(ico, label, value, tone) {
      return '<div class="ov-row">' +
        '<span class="ov-ico">' + icon(ico) + '</span>' +
        '<span class="ov-label">' + label + '</span>' +
        '<span class="ov-value' + (tone ? ' ' + tone : '') + '">' + value + '</span>' +
      '</div>';
    }

    modalRoot.innerHTML = '<div class="modal modal-view" role="dialog" aria-modal="true" aria-labelledby="evTitle">' +
      '<div class="modal-head">' +
        '<div><h3 id="evTitle">Итог дня</h3>' +
          '<p>' + WEEKDAYS_FULL[d.getDay()] + ', ' + humanDate(e.date) + '</p></div>' +
        '<button class="icon-btn" data-close aria-label="Закрыть">' + icon('x') + '</button>' +
      '</div>' +

      '<div class="ov-amount">' +
        '<span>Тебе за день</span>' +
        '<b>' + (mine > 0 ? '+' : '') + money(mine) + '</b>' +
      '</div>' +

      '<div class="ov-list">' +
        dayRow('coins', 'Смена (заказы)', money(e.total)) +
        (plus > 0 ? dayRow('cash', 'Чаевые и приход', '+' + money(plus)) : '') +
        (minus > 0 ? dayRow('minus', 'Расход', '−' + money(minus)) : '') +
        (pending > 0 ? dayRow('package', 'Заказы без смены', '+' + money(pending)) : '') +
        dayRow('users', 'Режим', e.mode === 'solo' ? 'Соло' : 'Дуо') +
        (e.mode !== 'solo' ? dayRow('users', 'Другу', money(friend)) : '') +
        (e.note
          ? '<div class="ov-row">' +
              '<span class="ov-ico">' + icon('journal') + '</span>' +
              '<span class="ov-label">Заметка</span>' +
              '<span class="ov-value">' + esc(e.note) + '</span>' +
            '</div>'
          : '') +
      '</div>' +

      (dayOrders.length
        ? '<div class="ev-orders"><div class="ev-orders-head">Заказы этого дня · ' + dayOrders.length + '</div>' +
            dayOrders.map(function (o) {
              return '<div class="ev-order">' +
                '<span class="eo-num">' + (o.number ? '№ ' + esc(o.number) : 'без номера') + '</span>' +
                '<span class="eo-name">' + esc(o.customer || 'Без имени') + '</span>' +
                '<b class="eo-amt">' + money(o.amount) + '</b>' +
              '</div>';
            }).join('') +
          '</div>'
        : '') +

      '<div class="modal-actions">' +
        '<button class="btn" data-eedit="' + esc(e.id) + '">' + icon('pencil') + 'Изменить</button>' +
        '<button class="btn ghost" data-close>Закрыть</button>' +
      '</div>' +
    '</div>';

    modalRoot.classList.add('open');
    document.body.style.overflow = 'hidden';

    $$('[data-close]', modalRoot).forEach(function (b) {
      b.addEventListener('click', closeViewModal);
    });
    modalRoot.addEventListener('mousedown', function (ev) {
      if (ev.target === modalRoot) closeViewModal();
    });

    var editBtn = $('[data-eedit]', modalRoot);
    if (editBtn) {
      editBtn.addEventListener('click', function () {
        closeViewModal();
        openEntry(id);
      });
    }
  }

  document.addEventListener('keydown', function (ev) {
    /* Ctrl+K / Cmd+K — командная палитра */
    if ((ev.ctrlKey || ev.metaKey) && (ev.key === 'k' || ev.key === 'K')) {
      ev.preventDefault();
      openPalette();
      return;
    }
    if (ev.key === 'Escape') {
      if ($('#notifDrawer')) { closeNotifications(); return; }
      if ($('.modal-view')) { closeViewModal(); return; }
      if (modalRoot.classList.contains('open')) {
        if (orderEditing !== null || $('#oCustomer')) cancelOrder();
        else closeModal();
      } else closeSidebar();
    }
    if (ev.key === 'Enter' && modalRoot.classList.contains('open')) {
      if (ev.target.tagName === 'INPUT') {
        ev.preventDefault();
        var saveBtn = $('[data-save]', modalRoot) || $('[data-osave]', modalRoot);
        if (saveBtn) saveBtn.click();
      }
    }
    if (ev.key === 'n' && !ev.ctrlKey && !ev.metaKey && !modalRoot.classList.contains('open')) {
      var tag = (document.activeElement && document.activeElement.tagName) || '';
      if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
        ev.preventDefault();
        if (ui.view === 'orders') openOrder(null);
        else openEntry(null);
      }
    }
  });

  /* настройки — изменение полей */
  document.addEventListener('change', function (ev) {
    var id = ev.target.id || '';
    if (id.indexOf('f-') !== 0) return;
    var key = id.slice(2);
    var val = ev.target.value;

    /* свой цвет акцента */
    if (key === 'accA' || key === 'accB' || key === 'accHexA' || key === 'accHexB') {
      var a = $('#f-accA') ? $('#f-accA').value : '#0b8a56';
      var b = $('#f-accB') ? $('#f-accB').value : '#12a86b';
      if (key === 'accHexA' && /^#[0-9a-f]{6}$/i.test(val)) a = val;
      if (key === 'accHexB' && /^#[0-9a-f]{6}$/i.test(val)) b = val;
      applyAccent({ a: a, b: b });
      render();
      return;
    }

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

    /* поиск по заказам: обновляем только список, поле не трогаем */
    if (id === 'oSearch') {
      ui.orderQuery = ev.target.value;
      refreshOrdersList();
      return;
    }

    /* живой перекрас при выборе цвета в палитре */
    if (id === 'f-accA' || id === 'f-accB') {
      var a = $('#f-accA') ? $('#f-accA').value : '#0b8a56';
      var b = $('#f-accB') ? $('#f-accB').value : '#12a86b';
      applyAccent({ a: a, b: b });
      var hx = $('#f-accHexA'), hy = $('#f-accHexB');
      if (hx && id === 'f-accA') hx.value = a;
      if (hy && id === 'f-accB') hy.value = b;
      var prev = $('.ap-preview');
      if (prev) prev.style.setProperty('--pa', a), prev.style.setProperty('--pb', b);
      return;
    }

    /* живой пересчёт плана */
    if (id.indexOf('f-plan') === 0) {
      var idx = parseInt(id.slice(6), 10);
      if (idx >= 0 && idx < 7) {
        state.plan[idx] = clamp(Math.round(parseNum(ev.target.value)), 0, 50);
        save();
        refreshPlan();
      }
      return;
    }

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
  /* уведомления */
  var bellBtn = $('#bellBtn');
  if (bellBtn) {
    bellBtn.addEventListener('click', function (e) {
      e.preventDefault();
      openNotifications();
    });
  }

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
  applyAccent(getAccent());
  render();
  handleNotifLink();

  /* автозакрытие смены: догоняем пропущенные дни и ставим таймер на 23:59:59 */
  setTimeout(function () {
    autoCloseCatchUp();
    scheduleAutoClose();
  }, 900);

  /* первый снимок текущего состояния — точка возврата на самый крайний случай */
  setTimeout(function () { autoSnapshot(); render(); }, 1200);

  /* прогреваем координаты: тогда «Маршрут» и «Маршрут дня» сразу строятся */
  setTimeout(function () {
    if (!readPos()) getPos(function () { refreshRouteLinks(); });
  }, 1800);

  /* сервер: при старте подтягиваем данные, если локально пусто */
  if (syncOn()) {
    renderSyncBar();
    setTimeout(function () {
      if (!state.entries.length && !state.orders.length) {
        syncPull(false);
      } else {
        syncNow(false);
      }
    }, 1600);
  }

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    // регистрируем сразу, а не после load: иначе первый визит остаётся без офлайна
    var swReg = null;
    navigator.serviceWorker.register('sw.js').then(function (reg) {
      swReg = reg;
      /* сразу проверяем, не вышла ли новая версия */
      reg.update().catch(function () {});
    }).catch(function () { /* офлайн-режим недоступен */ });

    /* вернулись в приложение — проверяем обновление ещё раз,
       чтобы не сидеть на старой версии сутками */
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState !== 'visible') return;
      if (swReg) swReg.update().catch(function () {});
    });

    /* Новая версия сайта: как только свежий service worker забрал управление,
       один раз перезагружаем страницу. Иначе после обновления остаётся
       старый закэшированный интерфейс, и кажется, что ничего не изменилось.
       При самой первой установке перезагрузка не нужна — страница и так свежая. */
    var hadController = !!navigator.serviceWorker.controller;
    var reloadedForUpdate = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!hadController) { hadController = true; return; }
      if (reloadedForUpdate) return;
      reloadedForUpdate = true;
      location.reload();
    });
  }

  // отладочный доступ
  window.__kugoo = {
    get state() { return state; },
    get ui() { return ui; },
    stats: stats,
    render: render,
    reset: resetState,
    save: save,
    importJSON: importJSON,
    exportBackup: exportBackup,
    setOrderStatus: setOrderStatus,
    closeShift: closeShift,
    autoCloseDay: autoCloseDay,
    openTips: openTips,
    openEntryView: openEntryView,
    startBatchUpload: startBatchUpload,
    handleBatchFiles: handleBatchFiles,
    doneAllOrders: doneAllOrders,
    syncNow: syncNow,
    syncPull: syncPull,
    syncState: function () { return syncState; },
    enableNotif: enableNotif,
    disableNotif: disableNotif,
    syncNotif: syncNotif,
    goFromLink: goFromLink,
    pushNotif: pushNotif,
    mapAddress: mapAddress,
    mapUrl: mapUrl,
    routeUrl: routeUrl,
    dayRouteUrl: dayRouteUrl,
    dayRoutePoints: dayRoutePoints,
    openDayRoute: openDayRoute,
    readPos: readPos,
    getPos: getPos,
    setPos: function (lat, lon) {
      try { localStorage.setItem(POS_KEY, JSON.stringify({ lat: lat, lon: lon, at: Date.now() })); } catch (e) {}
      refreshRouteLinks();
    },
    clearPos: function () { try { localStorage.removeItem(POS_KEY); } catch (e) {} },
    refreshRouteLinks: refreshRouteLinks,
    openSpend: openSpend,
    openExportDialog: openExportDialog,
    buildSummaryHTML: buildSummaryHTML,
    /* фото: спасение и диагностика */
    photoStats: photoStats,
    rescuePhotos: rescuePhotos,
    openOrphanPhotos: openOrphanPhotos,
    pickOrderForPhoto: pickOrderForPhoto,
    attachPhoto: attachPhoto,
    clearPhotoStore: clearPhotoStore,
    collectBackup: collectBackup,
    forceSnapshot: forceSnapshot,
    snapshots: snapshots,
    restoreSnapshot: restoreSnapshot,
    snapTime: snapTime,
    /* новые возможности */
    orderDebt: orderDebt,
    orderSum: orderSum,
    totalDebt: totalDebt,
    toggleOrderPaid: toggleOrderPaid,
    markOrderPaid: markOrderPaid,
    /* прозрачные расчёты */
    forecast: forecast,
    explainData: explainData,
    openExplain: openExplain,
    shareDay: shareDay,
    celebrateGoal: celebrateGoal,
    /* оформление: тема и свой цвет */
    getTheme: getTheme,
    applyTheme: applyTheme,
    getAccent: getAccent,
    applyAccent: applyAccent,
    remindAboutDebt: remindAboutDebt,
    splitBuyer: splitBuyer,
    cleanAddress: cleanAddress,
    cleanPersonName: cleanPersonName,
    autoCloseDay: autoCloseDay,
    autoCloseCatchUp: autoCloseCatchUp,
    scheduleAutoClose: scheduleAutoClose,
    msUntilEndOfDay: msUntilEndOfDay,
    undoLastAutoClose: undoLastAutoClose
  };
})();

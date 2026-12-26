/* YiQi — the site.
 * Talks to the Supabase project named in config.js: sign-in is a code sent by email, and
 * every action is one database function (see server/schema.sql). The page keeps a copy of
 * what the server last said in `S` and draws everything from that.
 */
(() => {
  'use strict';

  const CFG = window.YIQI || {};

  // SBB Friends Day Pass: one pass, up to 4 travellers. Check sbb.ch before launch.
  const FDP_PRICE = 80; // CHF
  const FDP_SEATS = 4;

  const TYPES = {
    meal:   { icon: '🍜', en: 'Meal',   zh: '吃饭', ph: '例如：食堂午饭，随便聊聊', phEn: 'e.g. lunch at the mensa, easy chat' },
    coffee: { icon: '☕', en: 'Coffee', zh: '咖啡', ph: '例如：下午喝杯咖啡，没有固定话题', phEn: 'e.g. an afternoon coffee, no agenda' },
    trip:   { icon: '🏔️', en: 'Trip',   zh: '出行', ph: '例如：周六去徒步，一起拼天票', phEn: 'e.g. a Saturday hike, sharing a day pass' },
    other:  { icon: '✨', en: 'Other',  zh: '其他', ph: '例如：一起学习、包饺子、桌游、打球', phEn: 'e.g. studying together, dumplings, board games, sport' },
  };
  // Meal, coffee and trip stay small (2–4). "Other" is free in what it is and how many come; time and place are still needed.
  const CAP_MAX = 4, OTHER_MAX = 12, OTHER_START = 6;
  // "Weekly 每周组局" (in the code: Count me in, the pool): no host. Sign up once for next week; tables are set on the Sunday evening before.
  const SLOTS = [
    { key: 'lunch',  type: 'meal',   icon: '🍜', en: 'Lunch',  zh: '午饭', time: '12:30' },
    { key: 'coffee', type: 'coffee', icon: '☕', en: 'Coffee', zh: '咖啡', time: '16:00' },
  ];
  const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五'];
  const WEEKDAYS_EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  const DAY_INDEXES = [0, 1, 2, 3, 4]; // Monday … Friday
  const TABLE_MAX = 4;
  const DRAW_HOUR = 20; // on the Sunday before the week
  // People are only grouped with others at a campus they ticked (the meeting points live on the server).
  const AREAS = {
    zentrum: { city: 'zurich', label: 'Zentrum' },
    hoengg:  { city: 'zurich', label: 'Hönggerberg' },
    irchel:  { city: 'zurich', label: 'Irchel' },
    epfl:    { city: 'lausanne', label: 'EPFL' },
    unil:    { city: 'lausanne', label: 'UNIL' },
  };
  const CITIES = {
    zurich: {
      label: 'Zürich', unis: 'ETH · UZH',
      headline: 'Mensa tastes better together.', fit: 13.1, // fit: line width ÷ font size
      placePh: { meal: 'ETH Polymensa 入口', coffee: 'ETH Polyterrasse', trip: 'Zürich HB', other: 'Zürich HB' },
    },
    lausanne: {
      label: 'Lausanne', unis: 'EPFL · UNIL',
      headline: 'Cafeteria tastes better together.', fit: 14.2,
      placePh: { meal: 'EPFL Esplanade', coffee: 'Rolex Learning Center', trip: 'Gare de Lausanne', other: 'Gare de Lausanne' },
    },
  };
  const EN_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const ZH_DAYS = '日一二三四五六';
  const OVER_MS = 60 * 60 * 1000; // an activity counts as over an hour after it starts
  const DAYS_AHEAD = 60;          // how far ahead an activity can be created
  const MINUTES = ['00', '15', '30', '45'];
  const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
    'August', 'September', 'October', 'November', 'December'];

  // ---------- what this browser remembers ----------

  const store = {
    get(key, fallback) {
      try {
        const raw = localStorage.getItem('yiqi.' + key);
        return raw ? JSON.parse(raw) : fallback;
      } catch { return fallback; }
    },
    set(key, value) {
      try {
        if (value === null) localStorage.removeItem('yiqi.' + key);
        else localStorage.setItem('yiqi.' + key, JSON.stringify(value));
      } catch { /* private mode */ }
    },
  };
  const isRecord = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const getList = key => { const v = store.get(key, []); return Array.isArray(v) ? v : []; };

  // ---------- language ----------
  // 'zh' is the site as designed: English titles with Chinese beside them, and Chinese text.
  // 'en' puts English wherever there was Chinese. T picks one of two texts; B is for an
  // "English 中文" pair, which in English is just the English.
  // The English version is complete but switched off for now. To bring it back: set
  // EN_READY to true and put the button back in index.html, before the city chip:
  //   <div class="top-right"><button class="campus" id="lang-chip" data-action="lang">EN</button> …city chip… </div>
  const EN_READY = false;
  let lang = EN_READY && store.get('lang', 'zh') === 'en' ? 'en' : 'zh';
  const T = (zh, en) => (lang === 'en' ? en : zh);
  const B = (en, zh) => (lang === 'en' ? en : `${en} ${zh}`);
  const guestNote = () => T('需要学校邮箱 · 下面的活动都可以加入', 'School email needed · you can join any activity below');
  const trouble = () => T('网络不太好，请再试一次。', 'The connection is not great. Please try again.');
  const dayName = k => T(WEEKDAYS[k], WEEKDAYS_EN[k]);
  const people = n => T(`${n} 人`, `${n} ${n === 1 ? 'person' : 'people'}`);

  // The server refuses in Chinese (sometimes with English after it). In English, say it in English.
  const SERVER_EN = {
    'Full 已满': 'Full',
    '“仅同性”需要先选择性别。': '“Same gender only” needs your gender first.',
    '请至少选一项。': 'Please pick at least one.',
    '最多 100 个字。': 'At most 100 characters.',
    '留言太长了（最多 300 个字）。': 'That note is too long (300 characters at most).',
    '这次活动现在不能反馈。': 'Feedback is not open for this one right now.',
    '“仅同性”目前只适用于女/男。': '“Same gender only” is for female / male only for now.',
    '“仅同性”目前只适用于女/男，请先取消“仅同性”。': '“Same gender only” is for female / male only for now. Turn it off first.',
    '你们已经约过了。': 'You two already have a plan.',
    '你发起的活动太多了，先等等吧。': 'You have posted a lot of activities. Please wait a bit.',
    '先 +1，再设成每周。': 'Tap +1 first, then make it weekly.',
    '发得太快了，等一下。': 'Too fast. Wait a moment.',
    '发起人请直接取消活动。': 'As the host, cancel the activity instead.',
    '只有互选了才能邀请。': 'You can invite only once you have both picked each other.',
    '只有参加的人可以发消息。': 'Only people in the activity can write here.',
    '只有发起人可以取消。': 'Only the host can cancel.',
    '性别选项不对。': 'That gender option is not valid.',
    '最多 +1 五个城市。': 'Five cities at most.',
    '现在不能选这个人。': 'You cannot pick this person now.',
    '现在人有点多，请稍后再试。': 'Busy right now. Please try again later.',
    '至少留一个校区': 'Keep at least one campus',
    '至少留一天': 'Keep at least one day',
    '请先点 +1。': 'Tap +1 first.',
    '请刷新页面再试一次。': 'Please reload the page and try again.',
    '请填写城市名（最多 30 个字）。': 'Please enter a city name (30 characters at most).',
    '请填写有效的邮箱。': 'Please enter a valid email.',
    '请选时间': 'Pick a day',
    '这一局是组好的，不能直接加入。': 'This group was formed by Weekly and cannot be joined.',
    '这个城市已经开放了。': 'This city is already open.',
    '这个活动已经不在了。': 'This activity is gone.',
    '这个聊天里的图片已经够多了。': 'This chat already has enough pictures.',
    '这张图片发不了，换一张试试。': 'This picture cannot be sent. Try another.',
    '院系太长了。': 'That department name is too long.',
    '需要学校邮箱 · 下面的活动都可以加入': 'School email needed · you can join any activity below',
  };
  function serverSays(message) {
    if (lang !== 'en' || !message) return message;
    if (SERVER_EN[message]) return SERVER_EN[message];
    const m = /[\u4e00-\u9fff][^A-Za-z]*([A-Z][\x20-\x7e]+)$/.exec(message); // "中文。English."
    return m ? m[1] : message;
  }

  let session = store.get('session', null); // { access_token, refresh_token, expires_at }
  if (!isRecord(session) || typeof session.refresh_token !== 'string') session = null;

  let city = store.get('city', 'zurich');
  if (!CITIES[city]) city = 'zurich';
  const areasOf = c => Object.keys(AREAS).filter(k => AREAS[k].city === c);
  // city -> the campuses ticked there before signing up (none to begin with)
  const areaPicks = (() => {
    const saved = store.get('campuses', {});
    const out = {};
    for (const c of Object.keys(CITIES)) {
      const ticked = isRecord(saved) && Array.isArray(saved[c]) ? saved[c] : [];
      out[c] = areasOf(c).filter(k => ticked.includes(k));
    }
    return out;
  })();
  // slot key -> the weekdays ticked before signing up (none to begin with)
  const picks = (() => { const v = store.get('picks', {}); return isRecord(v) ? v : {}; })();
  for (const slot of SLOTS) {
    const ticked = Array.isArray(picks[slot.key]) ? picks[slot.key] : [];
    picks[slot.key] = DAY_INDEXES.filter(k => ticked.includes(k));
  }
  const folded = new Set(getList('folded'));     // "Meet again" cards I folded away
  const seen = new Set(getList('seen'));         // "Meet again" cards I have looked at
  const announced = new Set(getList('tables'));  // tables I have already been told about
  // Chats on this device, by activity: the last message I have seen, and the last one I was pinged about.
  const read = (() => { const v = store.get('read', {}); return isRecord(v) ? v : {}; })();
  const pinged = (() => { const v = store.get('pinged', {}); return isRecord(v) ? v : {}; })();

  // What the server last said (see public.state in server/schema.sql).
  let S = { me: null, activities: [], pool: {}, signups: [], standing: [], met: [], openWeek: null, drawAt: null, paused: [] };
  let me = null;       // S.me: { id, name, dept, uni, email }; uni is empty for a 校外用户
  let loaded = false;  // the first answer has arrived
  let offline = false; // the last attempt to reach the server failed
  let threads = {};    // activity id -> chat messages
  const pics = {};     // message id -> its picture (a data URL), fetched once
  const fetching = new Set();
  let openId = null;   // the activity whose sheet is open
  let arrive = null;   // "我到了" with its choices open: { id, color, spot }
  let prefDraft = null; // a wish being typed under Preferences, not saved yet
  let feedbackAsked = false; // came in through the link in the "how was it?" email

  // The tab on screen survives a refresh (for this browser tab only); a new visit starts on the plaza.
  let view = (() => {
    try { return sessionStorage.getItem('yiqi.view') === 'mine' ? 'mine' : 'plaza'; } catch { return 'plaza'; }
  })();
  let filter = 'all';
  let pending = null; // action to resume after sign-up
  let draft = null;   // sign-up details while the emailed code is awaited: { name, dept, gender, email }
  let busy = false;   // one action at a time

  // ---------- helpers ----------

  const $ = (sel, root = document) => root.querySelector(sel);
  const pad = n => String(n).padStart(2, '0');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // First visible character of a nickname, for the avatar (an emoji is several code units).
  function initial(name) {
    const text = String(name || '').trim();
    if (!text) return '?';
    if (typeof Intl !== 'undefined' && Intl.Segmenter) {
      return [...new Intl.Segmenter().segment(text)][0].segment;
    }
    return Array.from(text)[0];
  }

  const startOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const dayDiff = d => Math.round((startOfDay(d) - startOfDay(new Date())) / 864e5);
  const isoDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fmtTime = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const localDay = iso => new Date(iso + 'T00:00');
  const addDays = (day, n) => {
    const d = startOfDay(day);
    d.setDate(d.getDate() + n);
    return d;
  };

  function fmtDay(d) {
    const diff = dayDiff(d);
    if (diff === 0) return B('Today', '今天');
    if (diff === 1) return B('Tomorrow', '明天');
    if (diff === -1) return B('Yesterday', '昨天');
    if (lang === 'en') return `${EN_DAYS[d.getDay()]} ${d.getDate()} ${EN_MONTHS[d.getMonth()].slice(0, 3)}`;
    return `${EN_DAYS[d.getDay()]} 周${ZH_DAYS[d.getDay()]} ${d.getMonth() + 1}月${d.getDate()}日`;
  }

  // ---------- talking to the server ----------

  function setSession(data) {
    session = data && data.access_token ? {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: data.expires_at || Math.floor(Date.now() / 1000) + (data.expires_in || 3600),
    } : null;
    store.set('session', session);
  }

  async function authCall(path, body, bearer) {
    const r = await fetch(`${CFG.url}/auth/v1/${path}`, {
      method: 'POST',
      headers: { apikey: CFG.key, 'Content-Type': 'application/json', ...(bearer && { Authorization: `Bearer ${bearer}` }) },
      body: JSON.stringify(body || {}),
    });
    const text = await r.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (!r.ok) {
      const error = new Error((data && (data.msg || data.message || data.error_description)) || 'auth');
      error.status = r.status;
      error.code = data && (data.error_code || data.code);
      throw error;
    }
    return data;
  }

  // Sessions last an hour and are renewed with the refresh token (one renewal at a time).
  let refreshing = null;
  function refresh() {
    if (!refreshing) {
      refreshing = authCall('token?grant_type=refresh_token', { refresh_token: session.refresh_token })
        .then(setSession, error => {
          if (error.status && error.status < 500) setSession(null); // signed out elsewhere, or expired
          throw error;
        })
        .finally(() => { refreshing = null; });
    }
    return refreshing;
  }

  async function accessToken() {
    if (session && session.expires_at * 1000 - Date.now() < 60 * 1000) {
      try { await refresh(); } catch { /* carry on as far as we can */ }
    }
    return session ? session.access_token : null;
  }

  async function rpc(fn, args, again = true) {
    const token = await accessToken();
    const r = await fetch(`${CFG.url}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: CFG.key, 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
      body: JSON.stringify(args || {}),
    });
    if (r.status === 401 && token && again) {
      try { await refresh(); } catch { setSession(null); }
      return rpc(fn, args, false);
    }
    const text = await r.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (!r.ok) {
      const error = new Error(serverSays(data && data.message) || trouble());
      error.status = r.status;
      error.server = !!(data && data.code === 'P0001' && data.message); // refused, in words meant for people
      throw error;
    }
    return data;
  }

  // `signedIn`: whether the request this answers was sent as a signed-in user.
  function applyState(data, signedIn) {
    S = { ...S, ...data };
    me = isRecord(S.me) ? S.me : null;
    // Signed in but never finished signing up (and not in the middle of it): start over.
    if (signedIn && session && S.authed && !me && !draft) setSession(null);
    if (!isRecord(S.pool)) S.pool = {};
    for (const entry of [...S.signups, ...S.standing]) {
      entry.areas = (Array.isArray(entry.areas) ? entry.areas : []).filter(k => AREAS[k]);
    }
    for (const slot of SLOTS) {
      const mine = signupFor(slot.key);
      if (mine) picks[slot.key] = DAY_INDEXES.filter(k => mine.days.includes(k));
    }
    // Good news once: a table was set for me since I last looked.
    const fresh = S.activities.filter(a => a.matched && a.in && !announced.has(a.id));
    if (fresh.length) {
      for (const a of fresh) announced.add(a.id);
      store.set('tables', [...announced].slice(-40));
      toast(T('组局成功', 'You have a group!'));
    }
  }

  // ---------- new chat messages ----------

  // The chat of an activity I am in has a message from someone else that I have not seen.
  // While its chat is open in front of me, nothing in it counts as unseen.
  const chatOpen = id => openId === id && !document.hidden && backdrop.classList.contains('open') && !!$('#chat');
  const unread = a => isRecord(a.lastMsg) && isIn(a) && a.lastMsg.id > (read[a.id] || 0) && !chatOpen(a.id);

  // Remember a mark per activity, for the activities that still exist.
  function keepMark(key, marks, id, value) {
    if (!(value > (marks[id] || 0))) return false;
    marks[id] = value;
    const alive = new Set(allActivities().map(a => a.id));
    for (const k of Object.keys(marks)) if (k !== id && !alive.has(k)) delete marks[k];
    store.set(key, marks);
    return true;
  }

  // Browser notifications work without extra machinery on computers only: phones need an
  // installed app for them, so they are not offered there.
  const onPhone = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/i.test(navigator.platform || ''));
  const notifyState = () => (!onPhone() && 'Notification' in window ? Notification.permission : 'off');
  const canNotify = () => notifyState() === 'granted';

  // The page is in the background: say once for each new message that it came.
  function notifyChats() {
    if (!document.hidden || !canNotify()) return;
    for (const a of allActivities()) {
      if (!unread(a) || !(a.lastMsg.id > (pinged[a.id] || 0))) continue;
      keepMark('pinged', pinged, a.id, a.lastMsg.id);
      try {
        const note = new Notification(titleOf(a), {
          body: `${a.lastMsg.name}：${a.lastMsg.text || (a.lastMsg.img ? T('[图片]', '[Photo]') : '')}`,
          tag: 'yiqi-' + a.id,
          icon: 'icon-192.png',
        });
        note.onclick = () => { window.focus(); note.close(); if (findActivity(a.id)) openDetail(a.id); };
      } catch { /* this browser only shows notifications from an installed app */ }
    }
  }

  function notifyOn() {
    if (notifyState() !== 'default') return;
    const done = state => {
      const link = $('#chat-notify');
      if (link && state !== 'default') link.remove();
      if (state === 'granted') toast(T('已开启，页面在后台时会提醒新消息', 'On: you will hear about new messages while the page is in the background'));
      else if (state === 'denied') toast(T('浏览器没有允许通知', 'The browser did not allow notifications'));
    };
    try {
      const asked = Notification.requestPermission(done);
      if (asked && asked.then) asked.then(done, () => {});
    } catch { /* nothing to offer */ }
  }

  // Ask the server for everything again; only the latest answer counts.
  let syncSeq = 0;
  async function sync() {
    const mine = ++syncSeq;
    const signedIn = !!session;
    try {
      const data = await rpc('state', { p_city: city });
      if (mine !== syncSeq) return;
      offline = false;
      loaded = true;
      applyState(data, signedIn);
      notifyChats();
    } catch {
      if (mine !== syncSeq) return;
      offline = true;
    }
    render();
    if (!offline) feedbackGo();
  }

  // Run one action against the server, then refresh. Refusals are shown as they come.
  async function act(work) {
    if (busy) return;
    busy = true;
    try {
      await work();
    } catch (error) {
      toast(error.server ? error.message : trouble());
      await sync();
    } finally {
      busy = false;
    }
  }

  // ---------- data ----------

  function allActivities() {
    const cutoff = Date.now() - OVER_MS; // keep visible for an hour after start
    return S.activities
      .filter(a => new Date(a.when).getTime() > cutoff)
      .sort((a, b) => new Date(a.when) - new Date(b.when));
  }

  const findActivity = id => allActivities().find(a => a.id === id);
  const isIn = a => !!a.mine || !!a.in;
  // Seats taken: the people in it, plus the one a "Meet again" plan is kept for.
  const taken = a => a.members.length + (a.pending ? 1 : 0);

  // A 校外用户 signed up with an email that is not a university one. They can join and post
  // activities, but "Count me in" is for verified users only.
  const isGuest = () => !!(me && !me.uni);

  // What stands next to a name: the university behind a verified email, or 校外用户.
  const badgeOf = p => p.uni || T('校外用户', 'Guest');

  // What Weekly wrote into a group (its title and meeting point) is Chinese on the server.
  const titleOf = a => (lang !== 'en' ? a.title : a.title === '午饭局' ? 'Weekly lunch' : a.title === '咖啡局' ? 'Weekly coffee' : a.title);
  const placeOf = a => (lang === 'en' && a.matched ? String(a.place).replace(' 入口', ' entrance').replace(' 公交站', ' bus stop') : a.place);

  function verifiedHTML(p) {
    return p.uni ? `<span class="verified">${esc(p.uni)}</span>` : `<span class="verified guest">${T('校外用户', 'Guest')}</span>`;
  }

  // ---------- "Count me in" ----------

  // Tables for a week are set the evening before its Monday.
  const drawTime = monday => {
    const d = addDays(monday, -1);
    d.setHours(DRAW_HOUR);
    return d;
  };

  // The Monday of the week that sign-up is open for (the server's word, once it has spoken).
  function openWeek() {
    if (S.openWeek) return localDay(S.openWeek);
    const today = startOfDay(new Date());
    const monday = addDays(today, (8 - today.getDay()) % 7 || 7);
    return Date.now() < drawTime(monday).getTime() ? monday : addDays(monday, 7);
  }

  // My sign-up for the open week, and my weekly sign-up, for lunch or coffee.
  const signupFor = key => S.signups.find(s => s.slot === key && s.week === S.openWeek);
  const standingFor = key => S.standing.find(s => s.slot === key);
  const cityOf = entry => (AREAS[entry.areas[0]] || {}).city;
  // My sign-ups for the open week in the city on screen.
  const signupsHere = () => S.signups.filter(s => s.week === S.openWeek && cityOf(s) === city);
  // The campuses ticked on the plaza: those of my sign-up here, otherwise what I ticked last.
  function shownAreas() {
    const mine = signupsHere()[0];
    return mine ? areasOf(city).filter(k => mine.areas.includes(k)) : areaPicks[city];
  }
  const areaLabels = keys => keys.map(k => AREAS[k].label).join(' / ');
  // What still has to be ticked before +1 works for this slot ('' = nothing).
  function missingFor(key) {
    const noCampus = !shownAreas().length, noDay = !(picks[key] || []).length;
    return noCampus && noDay ? T('请选校区和时间', 'Pick a campus and a day') : noCampus ? T('请选校区', 'Pick a campus') : noDay ? T('请选时间', 'Pick a day') : '';
  }

  // ---------- "Meet again" ----------
  // After an activity I can quietly pick who I would like to meet again. Nobody is told
  // unless they picked me too; then either of us can set a time, which is an ordinary activity.

  // Cards still worth showing: with someone I have not set a time with yet.
  const openMet = () => S.met
    .filter(m => Array.isArray(m.people) && m.people.some(p => p.pick !== 'invited'))
    .sort((a, b) => new Date(b.when) - new Date(a.when));

  function findMet(id, who) {
    const entry = S.met.find(m => m.id === id);
    const person = entry && entry.people.find(p => p.id === who);
    return person ? { entry, person } : null;
  }

  function pickAgain(id, who) {
    const found = findMet(id, who);
    if (!found || !me) return;
    const { person } = found;
    if (person.pick === 'mutual' || person.pick === 'invited') return;
    act(async () => {
      const result = await rpc('pick', { p_activity: id, p_who: who });
      await sync();
      if (result === 'mutual') toast(T(`你和 ${person.name} 都想再约一次 🎉`, `You and ${person.name} both want to meet again 🎉`));
      else if (result === 'sent') toast(T('已记下 · 互选了才会通知', 'Noted · they only hear if they pick you too'));
    });
  }

  function hideMet(id) {
    if (!folded.delete(id)) folded.add(id); // fold or unfold
    store.set('folded', [...folded].slice(-60));
    render();
  }

  function metCardHTML(m) {
    const d = new Date(m.when);
    const done = folded.has(m.id);
    const rows = m.people.map(p => {
      const at = `data-id="${esc(m.id)}" data-key="${esc(p.id)}"`;
      let control;
      if (p.pick === 'invited') control = `<span class="btn-join in">${T('已约 ✓', 'Planned ✓')}</span>`;
      else if (p.pick === 'mutual') control = `<button class="btn-join invite" data-action="invite" ${at}>${T('邀请', 'Invite')}</button>`;
      else if (p.pick === 'sent') control = `<button class="btn-join in" aria-pressed="true" data-action="again" ${at}>${T('已选 ✓', 'Picked ✓')}</button>`;
      else control = `<button class="btn-join" aria-pressed="false" data-action="again" ${at}>${T('再约', 'Again')}</button>`;
      return `
        <div class="again-row">
          <span class="avatar sm">${esc(initial(p.name))}</span>
          <span class="again-name">${esc(p.name)}${verifiedHTML(p)}
            ${p.pick === 'mutual' ? `<small>${T('你们都想再约一次', 'You both want to meet again')}</small>` : ''}</span>
          ${control}
        </div>`;
    }).join('');
    // A Weekly group: how did it go? (the same form the evening email links to)
    const how = !m.matched || done ? '' : `<button class="link met-feedback" data-action="feedback" data-id="${esc(m.id)}">${m.feedback ? T('已反馈 ✓', 'Feedback sent ✓') : T('说说这次怎么样', 'How did it go?')}</button>`;
    return `
      <article class="card met${done ? ' folded' : ''}">
        <div class="card-top">${tagHTML(m)}<span class="time">${fmtDay(d)}</span></div>
        <h3>${esc(titleOf(m))}</h3>
        ${done ? '' : rows}
        <div class="met-foot">${how}<button class="link met-hide" aria-expanded="${!done}" data-action="met-hide" data-id="${esc(m.id)}">${done ? T(`展开 · ${m.people.length} 人`, `Show · ${people(m.people.length)}`) : T('收起', 'Hide')}</button></div>
      </article>`;
  }

  // ---------- "今天的午饭怎么样？" ----------
  // After a Weekly group, an email at 20:00 links here (?feedback=1): a short form, every part
  // of it optional. It can also be opened from the group's card under "Meet again".
  const MET_OPTS = [['all', '大家都到了', 'Everyone came'], ['some', '部分成员到了', 'Some of us came'],
    ['none', '没有成功见面', 'We did not manage to meet'], ['absent', '我临时没能参加', 'I could not make it']];
  const AGAIN_OPTS = [['yes', '愿意', 'Yes'], ['maybe', '看情况', 'Maybe'], ['no', '暂时不会', 'Not for now']];
  const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

  // The group to ask about next: of the latest day with one still unanswered, the earliest.
  function nextFeedback(day) {
    const open = S.met.filter(m => m.matched && !m.feedback && (!day || sameDay(m.when, day)))
      .sort((a, b) => new Date(a.when) - new Date(b.when));
    return open.find(m => sameDay(m.when, open[open.length - 1].when)) || null;
  }

  function openFeedback(id) {
    const m = S.met.find(x => x.id === id && x.matched);
    if (!m || !me) return;
    const d = new Date(m.when), f = m.feedback || {};
    const coffee = m.slot === 'coffee';
    const what = coffee ? T('咖啡', 'coffee') : T('午饭', 'lunch');
    const title = sameDay(d, Date.now()) ? T(`今天的${what}怎么样？`, `How was today's ${what}?`)
      : T(`${mmdd(d)}的${what}怎么样？`, `How was the ${what} on ${mmdd(d)}?`);
    const hope = coffee ? T('希望你度过了一段愉快的咖啡时间。', 'We hope you had a good coffee break.')
      : T('希望你度过了一段愉快的午休时间。', 'We hope you had a good lunch break.');
    const opts = (name, list, now) => list.map(([value, zh, en]) => `
            <label class="opt"><input type="radio" name="${name}" value="${value}"${now === value ? ' checked' : ''}><span>${T(zh, en)}</span></label>`).join('');
    openSheet(`
      <div class="sheet-head"><h2>${title}</h2>${closeButton}</div>
      <p class="sheet-sub">${hope}</p>
      <form id="feedback-form" data-id="${esc(m.id)}" novalidate>
        <div class="opts" role="radiogroup" aria-label="${T('你们顺利见面了吗？', 'Did you meet up all right?')}">
          <p class="opts-q">${T('你们顺利见面了吗？', 'Did you meet up all right?')}</p>${opts('met', MET_OPTS, f.met)}
        </div>
        <div class="opts inline" role="radiogroup" aria-label="${T('下次还愿意参加吗？', 'Would you join again?')}">
          <p class="opts-q">${T('下次还愿意参加吗？', 'Would you join again?')}</p>${opts('again', AGAIN_OPTS, f.again)}
        </div>
        <label class="field"><span>${T('还有什么想说的吗？（选填）', 'Anything else? (optional)')}</span>
          <textarea name="note" maxlength="300" rows="3" placeholder="${T('比如：地点不好找、时间太赶、聊得很开心…', 'e.g. hard to find the place, too rushed, great chat…')}">${esc(f.note || '')}</textarea>
        </label>
        <p class="error" id="feedback-error"></p>
        <button class="btn" type="submit">${T('提交', 'Send')}</button>
      </form>`);
  }

  function submitFeedback(form) {
    const id = form.dataset.id;
    const met = form.elements.met.value || null, again = form.elements.again.value || null;
    const note = form.elements.note.value.trim();
    const error = $('#feedback-error');
    if (!met && !again && !note) return void (error.textContent = T('请至少选一项。', 'Please pick at least one.'));
    error.textContent = '';
    const entry = S.met.find(m => m.id === id);
    act(async () => {
      await rpc('give_feedback', { p_activity: id, p_met: met, p_again: again, p_note: note });
      await sync();
      closeSheet();
      toast(T('收到了，谢谢你！', 'Got it, thank you!'));
      const next = entry && nextFeedback(entry.when); // lunch and coffee on the same day: the other one too
      if (next) openFeedback(next.id);
    });
  }

  // The link in the email: straight to Mine, and to the form once the first answer from the
  // server is in (after signing in, if this browser is not).
  function feedbackStart() {
    if (!new URLSearchParams(location.search).has('feedback')) return;
    history.replaceState(null, '', location.pathname);
    feedbackAsked = true;
    view = 'mine';
  }
  function feedbackGo() {
    if (!feedbackAsked || !loaded) return;
    feedbackAsked = false;
    requireMe(() => {
      const m = nextFeedback();
      if (m) return openFeedback(m.id);
      toast(S.met.some(x => x.matched && x.feedback) ? T('已经反馈过了，谢谢你！', 'You already answered. Thank you!')
        : T('现在没有需要反馈的组局', 'Nothing to give feedback on right now'));
    });
  }

  function againHTML() {
    const cards = openMet();
    if (!cards.length) return '';
    return `<h2 class="group-title" id="again">Meet again</h2>
            <p class="again-note">${T('上次没聊完，或者想多认识对方一点，要不要再约一次？<br>悄悄选，只有对方也选了你，你们才会互相知道。',
              'Not done talking, or curious to know someone better? Meet again.<br>Pick quietly: they only find out if they pick you too.')}</p>
            <div class="list">${cards.map(metCardHTML).join('')}</div>`;
  }

  // ---------- rendering ----------

  function tagHTML(a) {
    const t = TYPES[a.type] || TYPES.meal;
    return `<span class="tag tag-${esc(a.type)}">${t.icon} ${B(t.en, t.zh)}</span>` +
      (a.fdp ? '<span class="tag tag-fdp">Friends Day Pass</span>' : '');
  }

  const mmdd = d => T(`${d.getMonth() + 1}月${d.getDate()}日`, `${d.getDate()} ${EN_MONTHS[d.getMonth()].slice(0, 3)}`);
  const weekRange = monday => {   // 2月10日–14日, or 12月28日–1月1日 across a month's end (10–14 Feb, 28 Dec – 1 Jan)
    const friday = addDays(monday, 4);
    const same = friday.getMonth() === monday.getMonth();
    if (lang === 'en') return same ? `${monday.getDate()}–${mmdd(friday)}` : `${mmdd(monday)} – ${mmdd(friday)}`;
    return `${mmdd(monday)}–${same ? `${friday.getDate()}日` : mmdd(friday)}`;
  };

  // One row of "Count me in". `mine` is my sign-up shown in this row, if any; on the plaza a
  // row is the open week at the ticked campuses, under "Mine" it is wherever I signed up.
  function poolRowHTML(slot, where, week, mine, showArea) {
    const monday = localDay(week);
    const closes = mine && mine.drawAt ? new Date(mine.drawAt) : (S.drawAt && week === S.openWeek ? new Date(S.drawAt) : drawTime(monday));
    const drawing = Date.now() >= closes.getTime(); // Sunday evening has passed: tables are being set
    // Everyone waiting in this row's city, whichever campuses they ticked.
    const rowCity = mine ? cityOf(mine) : city;
    const count = (Array.isArray(S.pool[slot.key]) ? S.pool[slot.key] : [])
      .filter(set => Array.isArray(set) && AREAS[set[0]] && AREAS[set[0]].city === rowCity).length;
    const every = standingFor(slot.key);
    const at = `data-key="${slot.key}"`;

    let status, button;
    if (drawing) {
      status = T('正在组局…', 'Forming groups…');
      button = `<span class="btn-join in">${T('已加入 ✓', 'Joined ✓')}</span>`;
    } else {
      status = T(`${count} 人想约`, `${count} signed up`); // when the tables are set is said once, in the card's head
      button = mine
        ? `<span class="btn-join in">${T('已加入 ✓', 'Joined ✓')}</span>` // leaving has a button of its own, below
        : isGuest()
          ? `<button class="btn-join locked" data-action="students-only">${T('仅限校内', 'Students only')}</button>`
          // grey until a campus and a day are ticked
          : `<button class="btn-join plus-one${missingFor(slot.key) ? ' off' : ''}" data-action="pool-in" ${at} aria-label="+1 算我一个">+1</button>`;
    }
    const acts = drawing ? '' : [
      mine || every ? `<button class="repeat${every ? ' on' : ''}" aria-pressed="${!!every}" data-action="repeat" ${at}>${T('每周都 +1', 'Every week +1')}${every ? ' ✓' : ''}</button>` : '',
      mine ? `<button class="repeat quit" data-action="pool-out" ${at}>${T('取消报名', 'Withdraw')}</button>` : '',
    ].join('');
    const ticked = mine ? mine.days : picks[slot.key];
    const days = isGuest() || drawing ? '' : `
        <div class="pool-days" aria-label="Days 哪几天可以">
          ${WEEKDAYS.map((_, k) => {
            const on = ticked.includes(k);
            return `<button class="chip sm day${on ? ' on' : ''}" aria-pressed="${on}" data-action="day" data-key="${slot.key}" data-day="${k}">${dayName(k)}</button>`;
          }).join('')}
        </div>`;
    return `
      <div class="pool-row">
        <span class="pool-icon">${slot.icon}</span>
        <div class="pool-info">
          <strong>${slot.en} <small${showArea ? '' : ' class="nb"'}>${T(`${slot.zh} · `, '')}${showArea ? `${weekRange(monday)} · ${areaLabels(where)}` : slot.time}</small></strong>
          <span>${status}</span>
        </div>
        ${button}${acts ? `<div class="pool-acts">${acts}</div>` : ''}${days}
      </div>`;
  }

  function poolHTML() {
    // The main thing on the plaza: always shown, whatever the filter below it says.
    const monday = openWeek();
    const week = S.openWeek || isoDate(monday);
    const shown = shownAreas();
    return `
      <section class="pool main">
        <div class="pool-head">
          <strong>Weekly <small>${T('每周组局 · ', '')}${dayDiff(monday) <= 7 ? T('下周 ', 'next week · ') : ''}${weekRange(monday)}</small></strong>
          ${Array.isArray(S.paused) && S.paused.length ? `<p class="pool-pause">${T(`${S.paused.map(w => weekRange(localDay(w))).join('、')} 假期暂停`,
            `Holiday break: ${S.paused.map(w => weekRange(localDay(w))).join(', ')}`)}</p>` : ''}
          <ul>
            <li>${T('选好校区和时间（多选更好组局），再点', 'Pick campuses &amp; days (more is better), tap')} <b class="plus-key">+1</b></li>
            <li>${T(`周日 ${pad(DRAW_HOUR)}:00 匹配（2–${TABLE_MAX} 人），邮件通知`, `Groups of 2–${TABLE_MAX} form on Sunday ${pad(DRAW_HOUR)}:00, by email`)}</li>
            <li>${T('每周最多分到一组午饭和一组咖啡', 'At most one lunch, one coffee group a week')}</li>
            <li>${T('仅限学校邮箱认证的用户', 'For school-email verified users only')}</li>
          </ul>
        </div>
        <div class="pool-areas" aria-label="Campus 校区">
          <span>📍</span>
          ${areasOf(city).map(k => {
            const on = shown.includes(k);
            return `<button class="chip sm${on ? ' on' : ''}" aria-pressed="${on}" data-action="area" data-area="${k}">${AREAS[k].label}</button>`;
          }).join('')}
        </div>
        ${SLOTS.map(slot => {
          const mine = signupFor(slot.key);
          return poolRowHTML(slot, shown, week, mine && cityOf(mine) === city ? mine : null);
        }).join('')}
      </section>`;
  }

  // Every week I am signed up for, wherever that is.
  function waitingHTML() {
    const rows = [...S.signups]
      .sort((a, b) => a.week.localeCompare(b.week) || SLOTS.findIndex(s => s.key === a.slot) - SLOTS.findIndex(s => s.key === b.slot))
      .map(entry => {
        const slot = SLOTS.find(s => s.key === entry.slot);
        return slot ? poolRowHTML(slot, entry.areas, entry.week, entry, true) : '';
      });
    return rows.join('');
  }

  function seatsHTML(a) {
    const n = taken(a);
    let dots = '';
    if (a.cap <= CAP_MAX) for (let i = 0; i < a.cap; i++) dots += `<i class="dot${i < n ? ' on' : ''}"></i>`;
    return `<span class="seats" aria-label="${n} of ${a.cap}">${dots}<span>${n}/${a.cap}</span></span>`;
  }

  // Seats I could still take (the kept seat of a "Meet again" plan is mine if it is for me).
  const freeFor = a => a.cap - a.members.length - (a.pending && !a.invitedMe ? 1 : 0);

  function joinButtonHTML(a) {
    if (a.mine) return `<span class="btn-join in">${B('Host', '发起人')}</span>`;
    if (a.in) return `<span class="btn-join in">${T('已加入', 'Joined')}</span>`;
    if (freeFor(a) <= 0) return `<span class="btn-join full">${B('Full', '已满')}</span>`;
    return `<button class="btn-join plus-one" data-action="join" data-id="${esc(a.id)}" aria-label="+1 加入">+1</button>`;
  }

  function cardHTML(a, showDay) {
    const d = new Date(a.when);
    const host = a.members.find(p => p.host);
    const time = showDay ? `${fmtDay(d)} · ${fmtTime(d)}` : fmtTime(d);
    return `
      <article class="card" tabindex="0" data-action="open" data-id="${esc(a.id)}">
        <div class="card-top">${tagHTML(a)}${unread(a) ? `<span class="unread">${T('新消息', 'New message')}</span>` : ''}<span class="time">${time}</span></div>
        <h3>${esc(titleOf(a))}</h3>
        <p class="meta">📍 ${esc(placeOf(a))}</p>
        <div class="card-bottom">
          <span class="host">${host ? esc(host.name) + verifiedHTML(host) : B('No host', '没有发起人')}</span>
          ${seatsHTML(a)}
          ${joinButtonHTML(a)}
        </div>
      </article>`;
  }

  function renderPlaza() {
    const items = allActivities().filter(a => a.city === city && (filter === 'all' || a.type === filter));
    const groups = [
      ['Today', '今天', items.filter(a => dayDiff(new Date(a.when)) <= 0), false],
      ['Tomorrow', '明天', items.filter(a => dayDiff(new Date(a.when)) === 1), false],
      ['Coming up', '接下来', items.filter(a => dayDiff(new Date(a.when)) >= 2), true],
    ];
    const chips = [['all', B('All', '全部')], ...Object.entries(TYPES)
      .map(([k, t]) => [k, `${t.icon} ${B(t.en, t.zh)}`])];

    let html = `
      <section class="hero">
        <h1 style="--fit: ${CITIES[city].fit}">${CITIES[city].headline}</h1>
        <p>${T('反正都得吃饭，要不要一起？', 'Everyone has to eat anyway. Why not together?')}</p>
      </section>
      ${poolHTML()}
      <div class="section-head">
        <div class="section-top">
          <h2>Activities <small>${T('大家发起的活动', 'posted by anyone')}</small></h2>
          <button class="chip sm create" data-action="create">${T('发起活动', 'Post one')}</button>
        </div>
        <p>${T('不想等到下周？直接加入，或者自己发起一个。', 'Rather not wait till next week? Join one, or post your own.')}</p>
      </div>
      <div class="filters" role="tablist">
        ${chips.map(([k, label]) =>
          `<button class="chip${filter === k ? ' on' : ''}" data-action="filter" data-filter="${k}">${label}</button>`
        ).join('')}
      </div>`;

    for (const [en, zh, list, showDay] of groups) {
      if (!list.length) continue;
      html += `<h2 class="group-title">${en} <small>${T(`${zh} · `, '')}${list.length}</small></h2>
               <div class="list">${list.map(a => cardHTML(a, showDay)).join('')}</div>`;
    }

    if (!loaded) {
      html += offline
        ? `<p class="empty"><b>Can't connect.</b>${T('连不上服务器，稍后再试。', 'Please try again in a moment.')}</p>
           <div class="list"><button class="btn quiet" data-action="retry">${B('Retry', '重试')}</button></div>`
        : `<p class="empty"><b>Loading…</b>${T('正在加载。', '')}</p>`;
    } else if (items.length) {
      html += `<p class="end-note"><b>That's everything.</b>${T('就这些了，一起见面吧～', 'See you out there.')}</p>`;
    } else {
      html += `<p class="empty"><b>Nothing here yet.</b>${T('还没有人发起，不如你来开个头？', 'Why not post the first one?')}</p>`;
    }
    html += `<p class="foot"><a href="privacy.html">${B('Privacy', '隐私')}</a> · <a href="mailto:hi@yiqi.ch">hi@yiqi.ch</a></p>`;
    return html;
  }

  function renderMine() {
    if (!me) {
      return `
        <p class="empty"><b>Hello there.</b>${T('加入或发起一个活动后，它们会出现在这里。', 'Activities you join or post will show up here.')}</p>
        <div class="list"><button class="btn" data-action="signup">${T('Sign in 登录 / 注册', 'Sign in / Sign up')}</button></div>`;
    }
    const all = allActivities();
    const mine = all.filter(isIn);
    const hosting = mine.filter(a => a.mine);
    const going = mine.filter(a => !a.mine);
    const invites = all.filter(a => a.invitedMe && !a.in);
    let html = `
      <div class="profile">
        <span class="avatar">${esc(initial(me.name))}</span>
        <div class="profile-info">
          <strong>${esc(me.name)}${verifiedHTML(me)}</strong>
          <span>${esc(me.dept || me.email)}</span>
          <button class="link profile-edit" data-action="profile">${B('Edit', '修改')}</button>
        </div>
        <button class="link" data-action="signout">${B('Sign out', '退出')}</button>
      </div>`;
    if (invites.length) {
      html += `<h2 class="group-title">Invitations <small>${T('邀请你的', '')}</small></h2>
               <div class="list">${invites.map(a => cardHTML(a, true)).join('')}</div>`;
    }
    if (S.signups.length) {
      html += `<h2 class="group-title">Waiting <small>${T('等待组局', 'for a group')}</small></h2>
               <section class="pool">${waitingHTML()}</section>`;
    }
    if (hosting.length) {
      html += `<h2 class="group-title">Hosting <small>${T('我发起的', '')}</small></h2>
               <div class="list">${hosting.map(a => cardHTML(a, true)).join('')}</div>`;
    }
    if (going.length) {
      html += `<h2 class="group-title">Joined <small>${T('我加入的', '')}</small></h2>
               <div class="list">${going.map(a => cardHTML(a, true)).join('')}</div>`;
    }
    if (!mine.length && !S.signups.length && !invites.length) {
      html += `<p class="empty"><b>No plans yet.</b>${T('还没有安排，去广场看看？', 'Have a look at the plaza?')}</p>
               <div class="list"><button class="btn quiet" data-action="nav" data-view="plaza">${T('Plaza 去广场', 'To the plaza')}</button></div>`;
    }
    html += againHTML();
    html += prefsHTML();
    html += `<p class="foot"><button class="link" data-action="delete-account">${B('Delete account', '注销账号')}</button></p>`;
    return html;
  }

  // Weekly preferences: both optional, both kept without exception when groups are made.
  const PREFS = [['min3', '至少三人', 'At least three'], ['same', '仅同性', 'Same gender only']];
  function prefsHTML() {
    if (!me.uni) return ''; // Weekly is for school addresses
    return `
      <h2 class="group-title">Preferences <small>${T('组局偏好（选填）', 'optional')}</small></h2>
      <section class="prefs">
        <div class="prefs-row">${PREFS.map(([key, zh, en]) => {
          const on = !!me[key];
          return `<button class="repeat${on ? ' on' : ''}" aria-pressed="${on}" data-action="pref" data-key="${key}">${T(zh, en)}${on ? ' ✓' : ''}</button>`;
        }).join('')}</div>
        <form class="prefs-form" id="pref-note-form" novalidate>
          <input type="text" name="note" maxlength="100" value="${esc(prefDraft == null ? me.prefNote || '' : prefDraft)}" placeholder="${T('其他偏好，如：不同专业优先', 'Other wishes, e.g. other fields')}" aria-label="${T('Other wishes 其他偏好', 'Other wishes')}" autocomplete="off">
          <button class="btn-join" type="submit">${T('保存', 'Save')}</button>
        </form>
        <p class="prefs-note">${T('仅用于 Weekly，别人看不到。如果选择“至少三人”或“仅同性”，一定会满足，但组局成功的机会可能会变小；其他偏好会尽量考虑，不能保证。',
          'Used for Weekly only; nobody else sees them. If you choose “At least three” or “Same gender only”, it is always kept, though a group may be harder to form; other wishes are considered where possible, with no guarantee.')}</p>
      </section>`;
  }

  // A wish in my own words. What is being typed survives the page redrawing itself (prefDraft).
  function submitPrefNote(form) {
    if (!me) return;
    const note = form.elements.note.value.trim();
    act(async () => {
      await rpc('set_pref_note', { p_note: note });
      prefDraft = null;
      await sync();
      toast(note ? T('已记下，会尽量考虑', 'Noted. We will do our best') : T('已清空', 'Cleared'));
    });
  }

  // The headline stays on one line: phones use different fonts, so it is measured here
  // and shrunk when the size guessed in the stylesheet turns out too big.
  function fitHeadline() {
    const h = $('.hero h1');
    if (!h) return;
    h.style.fontSize = '';
    h.style.whiteSpace = 'nowrap';
    const room = h.clientWidth, need = h.scrollWidth;
    if (need > room) {
      h.style.fontSize = Math.floor(parseFloat(getComputedStyle(h).fontSize) * room / need * 10) / 10 + 'px';
    }
  }

  function render() {
    try { sessionStorage.setItem('yiqi.view', view); } catch { /* private mode */ }
    if (view === 'mine') {
      let news = false;
      for (const m of openMet()) {
        if (!seen.has(m.id)) { seen.add(m.id); news = true; }
      }
      if (news) store.set('seen', [...seen].slice(-60));
    }
    const typing = $('#pref-note-form input');
    const caret = typing && document.activeElement === typing ? typing.selectionStart : null;
    $('#main').innerHTML = view === 'plaza' ? renderPlaza() : renderMine();
    if (caret != null && $('#pref-note-form input')) { // the page redrew while a wish was being typed
      $('#pref-note-form input').focus();
      $('#pref-note-form input').setSelectionRange(caret, caret);
    }
    fitHeadline();
    // A dot on the Mine tab: someone invited me, there is someone I could meet again, or a chat has news.
    const news = openMet().some(m => !seen.has(m.id)) || allActivities().some(a => (a.invitedMe && !a.in) || unread(a));
    $('.tab[data-view="mine"]').classList.toggle('news', news);
    $('#city-chip').textContent = `${CITIES[city].label} ▾`;
    if ($('#lang-chip')) $('#lang-chip').textContent = T('EN', '中文');
    document.documentElement.lang = T('zh-Hans', 'en');
    document.title = T('YiQi · 要不要一起？', 'YiQi · Why not together?');
    $('.tab[data-view="plaza"] span:last-child').textContent = B('Plaza', '广场');
    $('.tab[data-view="mine"] span:last-child').textContent = B('Mine', '我的');
    // The filter row scrolls sideways on a phone: keep the chosen chip in view.
    const chosen = $('.filters .chip.on');
    if (chosen) {
      const row = chosen.parentElement;
      row.scrollLeft = chosen.offsetLeft - row.offsetLeft - (row.clientWidth - chosen.offsetWidth) / 2;
    }
    document.querySelectorAll('.tab').forEach(t =>
      t.classList.toggle('on', t.dataset.view === view));
  }

  // ---------- sheet ----------

  const backdrop = $('#backdrop');
  const sheet = $('#sheet');

  function openSheet(html) {
    sheet.innerHTML = `<div class="grabber"></div>${html}`;
    sheet.scrollTop = 0;
    backdrop.classList.add('open');
    document.body.classList.add('sheet-open'); // moves the toast clear of the sheet
    document.body.style.overflow = 'hidden';
  }

  function closeSheet() {
    openId = null;
    backdrop.classList.remove('open');
    document.body.classList.remove('sheet-open');
    document.body.style.overflow = '';
  }

  // The user closed the sheet themselves: forget whatever was waiting on it.
  function dismissSheet() {
    pending = null;
    draft = null;
    asking = null;
    arrive = null;
    wanted = null;
    closeSheet();
  }

  // "Are you sure?" as a sheet of our own, not the browser's dialog.
  // `yes` runs on confirming; `no` (optional) on going back, otherwise the sheet just closes.
  let asking = null;
  function ask({ title, text = '', yesLabel }, yes, no) {
    asking = { yes, no };
    openSheet(`
      <div class="sheet-head"><h2>${title}</h2>${closeButton}</div>
      ${text ? `<p class="sheet-sub">${text}</p>` : ''}
      <div class="ask">
        <button class="btn" data-action="ask-yes">${yesLabel}</button>
        <button class="btn quiet" data-action="ask-no">${B('Back', '返回')}</button>
      </div>`);
  }
  function answer(yes) {
    const a = asking;
    asking = null;
    if (!a) return closeSheet();
    if (yes) a.yes();
    else if (a.no) a.no();
    else closeSheet();
  }

  const closeButton = '<button class="close" data-action="close" aria-label="Close 关闭">✕</button>';

  function openDetail(id) {
    const a = findActivity(id);
    if (!a) return closeSheet();
    if (arrive && arrive.id !== id) arrive = null;
    const d = new Date(a.when);
    const free = freeFor(a);
    const inIt = isIn(a);

    let action;
    if (a.mine) action = `<button class="link sheet-link" data-action="cancel" data-id="${esc(a.id)}">${B('Cancel activity', '取消活动')}</button>`;
    else if (inIt) action = `<button class="link sheet-link" data-action="leave" data-id="${esc(a.id)}">${a.matched ? B("Can't make it", '取消参加') : B('Leave', '退出活动')}</button>`;
    else if (free <= 0) action = `<button class="btn" disabled>${B('Full', '已满')}</button>`;
    else action = `<button class="btn plus-one" data-action="join" data-id="${esc(a.id)}" aria-label="+1 加入">+1</button>`;

    const who = (p, role) => `
        <span class="who">
          <span class="avatar sm">${esc(initial(p.name))}</span>${esc(p.name)}
          <small>${[badgeOf(p), role].filter(Boolean).join(' · ')}</small>
        </span>`;
    const peopleHTML = a.members.map(p => who(p, p.me ? T('你', 'you') : p.host ? T('发起人', 'host') : '')).join('') +
      (a.pending ? who(a.pending, a.pending.me ? T('邀请了你', 'invited you') : T('已邀请', 'invited')) : '') +
      (a.cap <= CAP_MAX
        ? Array.from({ length: Math.max(a.cap - taken(a), 0) }, () =>
          `<span class="who open"><span class="avatar sm ghost"></span><small>${T('空位', 'open')}</small></span>`).join('')
        : a.cap > taken(a) ? `<span class="who open"><span class="avatar sm ghost"></span><small>${T('空位', 'open')} × ${a.cap - taken(a)}</small></span>` : '');

    openSheet(`
      <div class="sheet-head"><div class="card-top">${tagHTML(a)}</div>${closeButton}</div>
      <h2>${esc(titleOf(a))}</h2>
      <p class="sheet-when">${fmtDay(d)} · ${fmtTime(d)} · ${esc(placeOf(a))}</p>
      ${a.note ? `<div class="note">${esc(a.note)}</div>` : ''}
      ${a.matched && me ? `<div class="box box-mail">
          <strong>${T('Email 邮件通知和提醒', 'Email')}</strong>
          ${T(`组局结果已发到 ${esc(me.email)}，见面前一小时再提醒一次。`, `The result was sent to ${esc(me.email)}. A reminder follows an hour before.`)}
        </div>` : ''}
      ${a.fdp ? `<div class="box box-fdp">
          <strong>Friends Day Pass · CHF ${FDP_PRICE}</strong>
          ${T(`一张票最多 ${FDP_SEATS} 人同行，坐满每人约 CHF ${FDP_PRICE / FDP_SEATS}。限 25 岁以下，具体规则以 SBB 官网为准。`,
            `One pass covers up to ${FDP_SEATS} people travelling together, about CHF ${FDP_PRICE / FDP_SEATS} each when full. Under 25 only; see sbb.ch for the rules.`)}
        </div>` : ''}
      <p class="section-label">${B("Who's going", '谁会来')} · ${taken(a)}/${a.cap}</p>
      <div class="people">${peopleHTML}</div>
      ${inIt ? chatHTML(a) : ''}
      ${action}`);
    openId = a.id;
    if (inIt) loadThread(a.id);
  }

  // ---------- the temporary chat ----------

  function chatBodyHTML(id) {
    const messages = threads[id];
    if (!messages) return '<p class="chat-empty">…</p>';
    if (!messages.length) return `<p class="chat-empty">${T('还没有人说话。', 'No messages yet.')}</p>`;
    return messages.map(m => {
      const pic = m.img ? `<img data-action="pic" data-pic="${Number(m.id)}" alt="Photo 图片"${pics[m.id] ? ` src="${pics[m.id]}"` : ''}>` : '';
      return `
          <div class="msg${m.me ? ' me' : ''}${m.img ? ' pic' : ''}">${m.me ? '' : `<small>${esc(m.name)}</small>`}${pic}${esc(m.text || '')}</div>`;
    }).join('');
  }

  // Pictures are not part of the thread itself: each is fetched once and then kept.
  const PIC = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;
  function loadPics() {
    document.querySelectorAll('#chat img[data-pic]:not([src])').forEach(img => {
      const id = Number(img.dataset.pic);
      if (pics[id]) { img.src = pics[id]; return; }
      if (fetching.has(id)) return;
      fetching.add(id);
      rpc('chat_image', { p_message: id }).then(data => {
        if (typeof data !== 'string' || !PIC.test(data)) return;
        pics[id] = data;
        document.querySelectorAll(`#chat img[data-pic="${id}"]`).forEach(el => { el.src = data; });
      }).catch(() => { /* tried again with the next refresh */ }).finally(() => fetching.delete(id));
    });
  }

  // Shrink a photo in the browser before it is sent: at most 1280 px on the long side, as a
  // JPEG. This also drops whatever the camera wrote into the file (place, time, device).
  async function shrink(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, no) => {
        const i = new Image();
        i.onload = () => ok(i);
        i.onerror = no;
        i.src = url;
      });
      for (const [side, quality] of [[1280, .75], [1024, .65], [800, .55]]) {
        const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
        const g = canvas.getContext('2d');
        g.fillStyle = '#fff';
        g.fillRect(0, 0, canvas.width, canvas.height);
        g.drawImage(img, 0, 0, canvas.width, canvas.height);
        const data = canvas.toDataURL('image/jpeg', quality);
        if (PIC.test(data) && data.length <= 560000) return data;
      }
      return null;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function sendPic(form, input) {
    const id = form.dataset.id;
    const file = input.files && input.files[0];
    input.value = '';
    if (!file || !me) return;
    act(async () => {
      let data = null;
      try { data = await shrink(file); } catch { /* not a picture this browser can read */ }
      if (!data) return toast(T('这张图片发不了，换一张试试。', 'This picture cannot be sent. Try another.'));
      await rpc('say', { p_id: id, p_image: data });
      await loadThread(id, true);
    });
  }

  // A picture, large: tap anywhere to close.
  function showPic(src) {
    hidePic();
    const viewer = document.createElement('div');
    viewer.className = 'viewer';
    viewer.dataset.action = 'pic-close';
    const img = document.createElement('img');
    img.src = src;
    img.alt = 'Photo 图片';
    viewer.appendChild(img);
    document.body.appendChild(viewer);
  }
  function hidePic() {
    const viewer = $('.viewer');
    if (viewer) viewer.remove();
    return !!viewer;
  }

  // "我到了": from ten minutes before an activity until an hour after it began, the chat offers
  // a button for it. The colour of my top and where I stand can go with it (both optional), so
  // that people find each other. It is sent as an ordinary message.
  const ARRIVE_FROM = 10 * 60 * 1000;
  const COLORS = [['黑', 'black', '#2A2521'], ['白', 'white', '#FFFFFF'], ['灰', 'grey', '#9B9590'], ['蓝', 'blue', '#3F6FD8'],
    ['红', 'red', '#D9482B'], ['绿', 'green', '#4C9A5F'], ['黄', 'yellow', '#E9C440'], ['棕', 'brown', '#8B5E3C'],
    ['粉', 'pink', '#F2A7BC'], ['紫', 'purple', '#8E6BBF']];
  const SPOTS = [['门口左侧', 'left of the entrance'], ['门口正前方', 'right in front of the entrance'],
    ['门口右侧', 'right of the entrance'], ['已经在里面', 'already inside']];

  function arriveState(a) {
    const until = new Date(a.when).getTime() - Date.now();
    const said = threads[a.id];
    if (!me || !said || until > ARRIVE_FROM || until <= -OVER_MS) return 'off';
    if (said.some(m => m.me && /^(我到了|I am here)/.test(m.text || ''))) return 'off'; // said already
    return arrive && arrive.id === a.id ? 'open' : 'ask';
  }

  function arriveHTML(a) {
    const state = arriveState(a);
    if (state === 'off') return '';
    if (state === 'ask') return `<button class="btn-join arrive-btn" data-action="arrive" data-id="${esc(a.id)}">${T('我到了', 'I am here')}</button>`;
    const chip = (kind, i, label, dot = '') => `<button type="button" class="chip${arrive[kind] === i ? ' on' : ''}" aria-pressed="${arrive[kind] === i}" data-action="arrive-pick" data-kind="${kind}" data-value="${i}">${dot}${label}</button>`;
    return `
      <div class="arrive-panel">
        <p class="arrive-label">${T('上衣颜色', 'My top')} <small>${T('选填', 'optional')}</small></p>
        <div class="arrive-chips">${COLORS.map(([zh, en, hex], i) => chip('color', i, T(zh, en), `<i class="swatch" style="background:${hex}"></i>`)).join('')}</div>
        <p class="arrive-label">${T('我的位置', 'Where I am')} <small>${T('选填', 'optional')}</small></p>
        <div class="arrive-chips">${SPOTS.map(([zh, en], i) => chip('spot', i, T(zh, en))).join('')}</div>
        <button class="btn" data-action="arrive-send">${T('发送“我到了”', 'Send “I am here”')}</button>
      </div>`;
  }

  // Keep the button in step with the clock and the thread; leave an open panel alone.
  function drawArrive(force) {
    const box = $('#arrive');
    if (!box) return;
    const a = findActivity(box.dataset.id);
    const state = a ? arriveState(a) : 'off';
    if (!force && box.dataset.state === state) return;
    box.dataset.state = state;
    box.innerHTML = a ? arriveHTML(a) : '';
  }

  function pickArrive(kind, value) {
    if (!arrive || !['color', 'spot'].includes(kind)) return;
    arrive[kind] = arrive[kind] === value ? null : value; // a second tap takes it back
    drawArrive(true);
  }

  function sendArrive() {
    if (!arrive || !me) return;
    const id = arrive.id;
    const color = arrive.color == null ? null : COLORS[arrive.color], spot = arrive.spot == null ? null : SPOTS[arrive.spot];
    const text = [T('我到了', 'I am here'), color && T(`${color[0]}色上衣`, `${color[1]} top`), spot && T(spot[0], spot[1])].filter(Boolean).join(' · ');
    act(async () => {
      await rpc('say', { p_id: id, p_text: text });
      arrive = null;
      await loadThread(id, true);
    });
  }

  function chatHTML(a) {
    return `
      <p class="section-label">${T('Chat 临时聊天 · 活动结束后消失', 'Chat · disappears after the activity')}</p>
      <div class="chat" id="chat">${chatBodyHTML(a.id)}</div>
      <div class="arrive" id="arrive" data-id="${esc(a.id)}" data-state="${arriveState(a)}">${arriveHTML(a)}</div>
      <form class="chat-form" id="chat-form" data-id="${esc(a.id)}">
        <label class="chat-pic" aria-label="Photo 发图片">
          <input type="file" name="pic" accept="image/*" hidden>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="8.5" cy="10" r="1.6"/><path d="M21 15l-4.5-4.5L8 19"/></svg>
        </label>
        <input type="text" name="text" maxlength="200" placeholder="${T('说一声，比如“我到了”', 'Say something, e.g. “I am here”')}" autocomplete="off" aria-label="Message 消息">
        <button class="btn-join" type="submit">${B('Send', '发送')}</button>
      </form>
      ${notifyState() === 'default' ? `<button class="link chat-notify" id="chat-notify" data-action="notify-on">${T('🔔 开启新消息通知', '🔔 Turn on message notifications')}</button>` : ''}`;
  }

  // Fetch the thread and show it, leaving whatever is being typed alone.
  async function loadThread(id, toEnd) {
    let messages;
    try { messages = await rpc('thread', { p_id: id }); } catch { return; }
    if (!Array.isArray(messages)) return;
    const changed = JSON.stringify(threads[id] || null) !== JSON.stringify(messages);
    threads[id] = messages;
    const box = $('#chat');
    if (openId !== id || !box || !backdrop.classList.contains('open')) return;
    if (changed) box.innerHTML = chatBodyHTML(id);
    // Everything in a chat that is open in front of me counts as seen.
    if (!document.hidden && messages.length && keepMark('read', read, id, Number(messages[messages.length - 1].id))) render();
    loadPics();
    drawArrive();
    if (toEnd) sheet.scrollTop = sheet.scrollHeight;
  }

  function submitChat(form) {
    const id = form.dataset.id;
    const input = form.elements.text;
    const text = input.value.trim();
    if (!text || !me) return;
    act(async () => {
      await rpc('say', { p_id: id, p_text: text });
      input.value = '';
      await loadThread(id, true);
    });
  }

  function openCity() {
    openSheet(`
      <div class="sheet-head"><h2>${B('City', '城市')}</h2>${closeButton}</div>
      <div class="cities">
        ${Object.entries(CITIES).map(([k, c]) => `
          <button class="city-row${k === city ? ' on' : ''}" data-action="set-city" data-city="${k}">
            <span><strong>${c.label}</strong><small>${c.unis}</small></span>
            <span class="city-check">${k === city ? '✓' : ''}</span>
          </button>`).join('')}
        <button class="city-row" data-action="wishes">
          <span><strong>${T('其他城市', 'Other cities')}</strong><small>${T('让 YiQi 来到你的城市', 'Bring YiQi to your city')}</small></span>
          <span class="city-next">›</span>
        </button>
      </div>`);
  }

  // ---------- cities YiQi is not in yet ----------
  // Anyone can +1 a city, signed in or not: we only count. A random id kept in this browser
  // makes one person count once.
  let device = '';
  function deviceId() {
    if (device) return device;
    device = store.get('device', '');
    if (typeof device !== 'string' || !/^[A-Za-z0-9-]{16,64}$/.test(device)) {
      device = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
      store.set('device', device);
    }
    return device;
  }

  let wishes = null; // [{ key, label, zh, n, mine, told }], null until the first answer

  function wishesHTML() {
    const rows = wishes === null ? '' : wishes.map(w => `
        <div class="wish-row">
          <span class="wish-name"><strong>${esc(w.label)}</strong>${w.zh && lang !== 'en' ? `<small>${esc(w.zh)}</small>` : ''}</span>
          <span class="wish-n">${w.told ? `<span title="${T('开放时通知', 'You will be told when it opens')}">✉︎</span> ` : ''}${w.n ? people(w.n) : ''}</span>
          ${w.mine
            ? `<button class="btn-join in" data-action="wish" data-city="${esc(w.key)}" data-label="${esc(w.label)}" data-on="0" aria-label="取消 +1">${T('已 +1 ✓', '+1 ✓')}</button>`
            : `<button class="btn-join plus-one" data-action="wish" data-city="${esc(w.key)}" data-label="${esc(w.label)}" data-on="1" aria-label="+1">+1</button>`}
        </div>`).join('');
    return `
      <div class="sheet-head"><h2>${B('Other cities', '其他城市')}</h2>${closeButton}</div>
      <p class="wish-note">${T('想让 YiQi 也来你的城市？点 +1 就好，不用注册。人数够了就开放。', 'Want YiQi in your city too? Just tap +1, no sign-up needed. We open a city once enough people ask.')}</p>
      <div class="wishes">${rows}</div>
      <form id="wish-form" class="wish-row wish-add">
        <input type="text" name="city" maxlength="30" placeholder="${T('其他城市，例如 Delft', 'Another city, e.g. Delft')}" aria-label="City 城市" autocomplete="off" required>
        <button class="btn-join plus-one" type="submit" aria-label="+1">+1</button>
      </form>`;
  }

  // Draw the list again where it stands (keeps the scroll position and what is being typed).
  function drawWishes() {
    if (!backdrop.classList.contains('open') || !sheet.querySelector('.wishes')) return;
    const typed = sheet.querySelector('#wish-form input').value;
    const top = sheet.scrollTop;
    sheet.innerHTML = `<div class="grabber"></div>${wishesHTML()}`;
    sheet.querySelector('#wish-form input').value = typed;
    sheet.scrollTop = top;
  }

  function openWishes() {
    openSheet(wishesHTML());
    rpc('wanted', { p_device: deviceId() })
      .then(list => { wishes = Array.isArray(list) ? list : []; drawWishes(); })
      .catch(() => { if (wishes === null) toast(trouble()); });
  }

  function wish(name, on, label, form) {
    act(async () => {
      const before = new Set((wishes || []).filter(w => w.mine).map(w => w.key));
      const list = await rpc('want_city', { p_city: name, p_device: deviceId(), p_on: on });
      wishes = Array.isArray(list) ? list : [];
      if (form && form.isConnected) form.reset();
      toast(on ? T(`已 +1：${label}`, `+1: ${label}`) : T(`已取消：${label}`, `Taken back: ${label}`));
      const fresh = on && wishes.find(w => w.mine && !before.has(w.key));
      // counted already; now thank them and ask, once, whether to write when the city opens
      if (fresh && !fresh.told && sheet.querySelector('.wishes')) openNotify(fresh);
      else drawWishes();
    });
  }

  // Optional, after a +1: an email to hear once when that city opens.
  function openNotify(w) {
    openSheet(`
      <div class="sheet-head"><h2>${T('期待在你的城市也能一起！', 'Hope to see you in your city!')}</h2>${closeButton}</div>
      <p class="wish-note">${T(`${esc(w.label)} 开放时，想收到一封邮件吗？留下邮箱就好。`, `Want an email when ${esc(w.label)} opens? Just leave your address.`)}</p>
      <form id="notify-form" data-city="${esc(w.key)}" novalidate>
        <label class="field"><span>${B('Email', '邮箱')}</span>
          <input type="email" name="email" maxlength="120" autocomplete="email" inputmode="email" value="${esc(me ? me.email : '')}">
        </label>
        <p class="error" id="notify-error"></p>
        <button class="btn" type="submit">${T('通知我', 'Notify me')}</button>
        <button class="btn quiet" type="button" data-action="wishes-back">${T('不用了', 'No thanks')}</button>
      </form>`);
  }

  function submitNotify(form) {
    const email = form.elements.email.value.trim().toLowerCase();
    const error = $('#notify-error');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return void (error.textContent = T('请填写邮箱。', 'Please enter your email.'));
    error.textContent = '';
    act(async () => {
      const list = await rpc('want_notify', { p_city: form.dataset.city, p_device: deviceId(), p_email: email });
      wishes = Array.isArray(list) ? list : wishes;
      openSheet(wishesHTML());
      toast(T('开放时会发邮件告诉你', 'We will email you when it opens'));
    });
  }

  function submitWish(form) {
    const name = form.elements.city.value.trim();
    if (name) wish(name, true, name, form);
  }

  // The example in the "Where" field: a usual meeting point in this city for that kind of activity.
  const placeHint = type => T(CITIES[city].placePh[type], CITIES[city].placePh[type].replace(' 入口', ' entrance'));

  // The EN / 中文 button: the same site, with English wherever there was Chinese.
  function setLang(next) {
    lang = EN_READY && next === 'en' ? 'en' : 'zh';
    store.set('lang', lang === 'en' ? 'en' : null);
    dismissSheet();
    render();
  }

  function setCity(next) {
    if (!CITIES[next]) return;
    const changed = next !== city;
    if (changed) {
      city = next;
      filter = 'all';
      store.set('city', city);
    }
    closeSheet();
    view = 'plaza';
    render();
    window.scrollTo(0, 0);
    if (changed) sync();
  }

  // ---------- signing in ----------
  // Two steps: who you are, then the code sent to that email address. The same two steps
  // sign an existing user in again.

  // Where people study, as each university's own website lists it: ETH's departments, UZH's
  // and UNIL's faculties, EPFL's schools. Each entry is [what is stored, what the list shows].
  const DEPTS = {
    ETH: [
      ['D-ARCH', 'D-ARCH · Architecture'],
      ['D-BAUG', 'D-BAUG · Civil, Environmental and Geomatic Engineering'],
      ['D-BIOL', 'D-BIOL · Biology'],
      ['D-BSSE', 'D-BSSE · Biosystems Science and Engineering'],
      ['D-CHAB', 'D-CHAB · Chemistry and Applied Biosciences'],
      ['D-EAPS', 'D-EAPS · Earth and Planetary Sciences'],
      ['D-GESS', 'D-GESS · Humanities, Social and Political Sciences'],
      ['D-HEST', 'D-HEST · Health Sciences and Technology'],
      ['D-INFK', 'D-INFK · Computer Science'],
      ['D-ITET', 'D-ITET · Information Technology and Electrical Engineering'],
      ['D-MATH', 'D-MATH · Mathematics'],
      ['D-MATL', 'D-MATL · Materials'],
      ['D-MAVT', 'D-MAVT · Mechanical and Process Engineering'],
      ['D-MTEC', 'D-MTEC · Management, Technology and Economics'],
      ['D-PHYS', 'D-PHYS · Physics'],
      ['D-USYS', 'D-USYS · Environmental Systems Science'],
    ],
    UZH: [
      'Theology and the Study of Religion', 'Law', 'Business, Economics and Informatics', 'Medicine',
      'Vetsuisse', 'Arts and Social Sciences', 'Science',
    ].map(name => [name, name]),
    EPFL: [
      ['ENAC', 'ENAC · Architecture, Civil and Environmental Engineering'],
      ['IC', 'IC · Computer and Communication Sciences'],
      ['SB', 'SB · Basic Sciences'],
      ['STI', 'STI · Engineering'],
      ['SV', 'SV · Life Sciences'],
      ['CDM', 'CDM · Management of Technology'],
    ],
    UNIL: [
      ['FTSR', 'FTSR · Theology and Sciences of Religions'],
      ['FDCA', 'FDCA · Law, Criminal Justice and Public Administration'],
      ['Lettres', 'Lettres · Arts and Humanities'],
      ['SSP', 'SSP · Social, Political, Sports and Psychological Sciences'],
      ['HEC', 'HEC · Business and Economics'],
      ['FGSE', 'FGSE · Geosciences and Environment'],
      ['FBM', 'FBM · Biology and Medicine'],
    ],
  };
  // The Swiss school an address belongs to ('' = none of them). This only decides which
  // department field the sign-up form shows; the badge itself comes from the server, whose
  // list (app.unis in server/schema.sql) also covers major universities elsewhere in Europe.
  const UNIS = {
    'ethz.ch': 'ETH', 'uzh.ch': 'UZH', 'epfl.ch': 'EPFL', 'unil.ch': 'UNIL',
    'zhaw.ch': 'ZHAW', 'zhdk.ch': 'ZHdK', 'phzh.ch': 'PHZH',
    'unibas.ch': 'UniBas', 'unibe.ch': 'UniBE', 'unige.ch': 'UNIGE', 'unisg.ch': 'HSG',
    'unilu.ch': 'UniLU', 'unifr.ch': 'UniFR', 'unine.ch': 'UniNE', 'usi.ch': 'USI',
    'fhnw.ch': 'FHNW', 'hslu.ch': 'HSLU', 'bfh.ch': 'BFH', 'ost.ch': 'OST', 'supsi.ch': 'SUPSI',
    'hes-so.ch': 'HES-SO', 'heig-vd.ch': 'HEIG-VD', 'hesge.ch': 'HES-SO', 'ehl.ch': 'EHL',
    'graduateinstitute.ch': 'IHEID',
    'psi.ch': 'PSI', 'empa.ch': 'Empa', 'eawag.ch': 'Eawag', 'wsl.ch': 'WSL',
  };
  function uniOfMail(email) {
    const m = /^[^@\s]+@([a-z0-9.-]+)$/.exec(String(email || '').trim().toLowerCase());
    const hit = m && Object.keys(UNIS).find(d => m[1] === d || m[1].endsWith('.' + d));
    return hit ? UNIS[hit] : '';
  }

  // A list of our own, the same for the department and the gender (the phone's built-in one
  // cannot colour the symbols). `options` are [value, html of the row, html of the closed field
  // if that differs]; "None 不填" is always the first row.
  function pickHTML(name, value, options, label) {
    const chosen = options.find(o => o[0] === value);
    const face = chosen ? chosen[2] || chosen[1] : '';
    return `<div class="pick pick-${name}">
      <input type="hidden" name="${name}" value="${face ? esc(value) : ''}">
      <button type="button" class="pick-btn" data-action="pick-open" aria-haspopup="listbox" aria-expanded="false" aria-label="${label}">${face}</button>
      <div class="pick-list" role="listbox" hidden>
        <button type="button" role="option" data-action="pick-set" data-value=""><i class="g">–</i><span class="pick-none">${B('None', '不填')}</span></button>
        ${options.map(([v, html, short]) => `<button type="button" role="option" data-action="pick-set" data-value="${esc(v)}"${short ? ` data-face="${esc(short)}"` : ''}>${html}</button>`).join('')}
      </div>
    </div>`;
  }

  // Free text to begin with; a list once the email shows which university it is.
  function deptControl(uni, dept = '') {
    if (!DEPTS[uni]) return `<input type="text" name="dept" maxlength="40" aria-label="Department 院系"${dept ? ` value="${esc(dept)}"` : ''}>`;
    // something typed earlier still counts if it names an entry ("phys", "d-phys", "science")
    const typed = dept.trim().toLowerCase();
    const hit = DEPTS[uni].find(([value]) => typed && [value.toLowerCase(), value.toLowerCase().replace(/^d-/, '')].includes(typed));
    // the list has the full names; once picked, the field shows just the abbreviation
    return pickHTML('dept', hit ? hit[0] : '', DEPTS[uni].map(([value, name]) => [value, `<span>${esc(name)}</span>`, `<span>${esc(value)}</span>`]), 'Department 院系');
  }

  // The department field follows the email address as it is typed.
  function followEmail(input) {
    const box = $('#dept-control');
    if (!box) return;
    const uni = uniOfMail(input.value);
    if (uni === box.dataset.uni) return;
    const now = box.querySelector('[name=dept]').value;
    box.dataset.uni = uni;
    box.innerHTML = deptControl(uni, uni ? now : '');
  }

  // \uFE0E keeps the symbols as plain glyphs, so that they can be coloured
  const genders = () => [
    ['f', `<i class="g g-f">♀\uFE0E</i><span>${B('Female', '女')}</span>`],
    ['m', `<i class="g g-m">♂\uFE0E</i><span>${B('Male', '男')}</span>`],
    ['x', `<i class="g">🌈</i><span>${B('Other', '其他')}</span>`],
  ];

  function closePicks() {
    const open = [...document.querySelectorAll('.pick-list:not([hidden])')];
    for (const list of open) {
      list.hidden = true;
      list.parentNode.querySelector('.pick-btn').setAttribute('aria-expanded', 'false');
    }
    return open.length > 0;
  }

  function openSignup(filled = {}) {
    const value = key => (filled[key] ? ` value="${esc(filled[key])}"` : '');
    const uni = uniOfMail(filled.email);
    openSheet(`
      <div class="sheet-head"><h2>${B('Say hello', '先认识一下')}</h2>${closeButton}</div>
      <p class="sheet-sub">${T('不需要真名、照片或自我介绍，邮箱不会展示给别人。', 'No real name, photo or bio needed. Your email is never shown to others.')}</p>
      <form id="signup-form" novalidate>
        <label class="field"><span>${T('Nickname 昵称 · 见面时怎么叫你', 'Nickname · what to call you')}</span>
          <input type="text" name="name" maxlength="20" placeholder="${T('小雨 / Leo', 'Leo')}" autocomplete="nickname"${value('name')} required>
        </label>
        <label class="field"><span>${B('Email', '邮箱')}</span>
          <input type="email" name="email" placeholder="you@student.ethz.ch" autocomplete="email" inputmode="email"${value('email')} required>
        </label>
        <ul class="field-note"><li>${T('使用学校邮箱会认证为校内用户，有资格加入 Weekly 组局', 'School email: verified, can join Weekly')}</li><li>${T('使用其他邮箱会显示为校外用户，只能加入 Activities 活动', 'Other email: guest, can only join Activities')}</li></ul>
        <div class="optional">
          <span class="optional-tag">${B('Optional', '选填')}</span>
          <div class="optional-row">
            <div class="field"><span>${B('Department', '院系')}</span>
              <div id="dept-control" data-uni="${uni}">${deptControl(uni, filled.dept || '')}</div>
            </div>
            <div class="field"><span>${B('Gender', '性别')}</span>
              ${pickHTML('gender', filled.gender || '', genders(), 'Gender 性别')}
            </div>
          </div>
        </div>
        <p class="error" id="signup-error"></p>
        <button class="btn" type="submit">${B('Continue', '继续')}</button>
      </form>`);
  }

  // Change my nickname, department or gender. The email is the account itself and stays.
  function openProfile() {
    if (!me) return;
    // a department typed freely earlier stays free text, so that saving does not drop it
    const listed = DEPTS[me.uni] && (!me.dept || DEPTS[me.uni].some(([value]) => value === me.dept));
    openSheet(`
      <div class="sheet-head"><h2>${B('Profile', '我的资料')}</h2>${closeButton}</div>
      <p class="sheet-sub">${T(`登录邮箱 ${esc(me.email)} 不能修改。`, `Your sign-in email ${esc(me.email)} cannot be changed.`)}</p>
      <form id="profile-form" novalidate>
        <label class="field"><span>${T('Nickname 昵称 · 见面时怎么叫你', 'Nickname · what to call you')}</span>
          <input type="text" name="name" maxlength="20" autocomplete="nickname" value="${esc(me.name)}" required>
        </label>
        <div class="optional">
          <span class="optional-tag">${B('Optional', '选填')}</span>
          <div class="optional-row">
            <div class="field"><span>${B('Department', '院系')}</span>
              <div>${deptControl(listed ? me.uni : '', me.dept || '')}</div>
            </div>
            <div class="field"><span>${B('Gender', '性别')}</span>
              ${pickHTML('gender', me.gender || '', genders(), 'Gender 性别')}
            </div>
          </div>
        </div>
        <p class="error" id="profile-error"></p>
        <button class="btn" type="submit">${B('Save', '保存')}</button>
      </form>`);
  }

  async function submitProfile(form) {
    if (!me || busy) return;
    const data = new FormData(form);
    const name = data.get('name').trim();
    const error = $('#profile-error');
    if (!name) return void (error.textContent = T('请填写昵称。', 'Please enter a nickname.'));
    busy = true;
    const button = form.querySelector('button[type=submit]');
    button.disabled = true;
    error.textContent = '';
    try {
      await rpc('set_profile', { p_name: name, p_dept: (data.get('dept') || '').trim(), p_gender: data.get('gender') || '' });
      await sync();
      closeSheet();
      toast(T('已保存', 'Saved'));
    } catch (e) {
      error.textContent = e.server ? e.message : trouble();
      button.disabled = false;
    } finally {
      busy = false;
    }
  }

  function openVerify() {
    openSheet(`
      <div class="sheet-head"><h2>${B('Check your email', '查收验证码')}</h2>${closeButton}</div>
      <p class="sheet-sub">${T(`验证码已发送到 ${esc(draft.email)}。`, `A code was sent to ${esc(draft.email)}.`)}</p>
      <form id="verify-form" novalidate>
        <label class="field"><span>${B('Verification code', '验证码')}</span>
          <input type="text" name="code" maxlength="6" inputmode="numeric" autocomplete="one-time-code" placeholder="${T('6 位数字', '6 digits')}" required>
        </label>
        <p class="error" id="verify-error"></p>
        <button class="btn" type="submit">${B('Verify', '验证')}</button>
        <button type="button" class="link sheet-link" data-action="signup-back">${T('换一个邮箱', 'Use another email')}</button>
        <p class="hint">${T('没收到？看看垃圾邮件箱，或者', 'Nothing yet? Check your spam folder, or')} <button type="button" class="link" data-action="resend">${T('重新发送', 'send it again')}</button>${T('。', '.')}</p>
      </form>`);
    sheet.querySelector('input[name=code]').focus();
  }

  // Why a code could not be sent or was refused, in words for the person.
  function authMessage(error, fallback) {
    if (!error.status) return trouble();
    if (error.status === 429) return T('发送太频繁了，请过一会儿再试。Too many attempts.', 'Too many attempts. Please try again in a while.');
    if (/expired|invalid/i.test(error.message)) return T('验证码不对或已过期，再看一下。That code does not match.', 'That code does not match or has expired.');
    return fallback;
  }

  async function sendCode(email) {
    await authCall('otp', { email, create_user: true });
  }

  async function submitSignup(form) {
    const data = new FormData(form);
    const name = data.get('name').trim();
    const dept = data.get('dept').trim();
    const gender = data.get('gender') || '';
    const email = data.get('email').trim().toLowerCase();
    const error = $('#signup-error');
    if (!name) return void (error.textContent = T('请填写昵称。Please enter a nickname.', 'Please enter a nickname.'));
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return void (error.textContent = T('请填写邮箱。Please enter your email.', 'Please enter your email.'));
    if (busy) return;
    busy = true;
    const button = form.querySelector('button[type=submit]');
    button.disabled = true;
    error.textContent = '';
    try {
      await sendCode(email);
      draft = { name, dept, gender, email };
      openVerify();
    } catch (e) {
      error.textContent = authMessage(e, T('验证码没发出去，请检查邮箱地址。Could not send the code.', 'Could not send the code. Please check the address.'));
      button.disabled = false;
    } finally {
      busy = false;
    }
  }

  async function resendCode() {
    if (!draft || busy) return;
    busy = true;
    try {
      await sendCode(draft.email);
      toast(T('已重新发送', 'Sent again'));
    } catch (e) {
      toast(authMessage(e, T('没发出去，请稍后再试。', 'Could not send. Please try again later.')));
    } finally {
      busy = false;
    }
  }

  async function submitVerify(form) {
    if (!draft || busy) return;
    const code = new FormData(form).get('code').replace(/\s/g, '');
    const error = $('#verify-error');
    if (!/^\d{6}$/.test(code)) return void (error.textContent = T('请输入 6 位验证码。Enter the 6-digit code.', 'Enter the 6-digit code.'));
    busy = true;
    const button = form.querySelector('button[type=submit]');
    button.disabled = true;
    error.textContent = '';
    try {
      const { name, dept, gender, email } = draft;
      if (!session) setSession(await authCall('verify', { type: 'email', email, token: code }));
      await rpc('set_profile', { p_name: name, p_dept: dept, p_gender: gender || '' });
      draft = null;
      await sync();
      closeSheet();
      const next = pending;
      pending = null;
      busy = false;
      if (next) next(); else toast(T(`欢迎，${name}`, `Welcome, ${name}`));
    } catch (e) {
      error.textContent = e.server ? e.message : authMessage(e, T('验证码不对或已过期，再看一下。That code does not match.', 'That code does not match or has expired.'));
      if (button.isConnected) button.disabled = false;
    } finally {
      busy = false;
    }
  }

  function signOut() {
    ask({ title: B('Sign out?', '确定退出吗？'), yesLabel: B('Sign out', '退出') }, () => { closeSheet(); doSignOut(); });
  }

  function doSignOut() {
    const token = session && session.access_token;
    setSession(null);
    if (token) authCall('logout', {}, token).catch(() => { /* the session is gone here either way */ });
    me = null;
    S = { ...S, me: null, signups: [], standing: [], met: [], authed: false };
    threads = {};
    view = 'plaza';
    render();
    sync();
  }

  function deleteAccount() {
    ask({ title: B('Delete account?', '确定注销账号吗？'), text: T('你的昵称、报名和发起的活动都会被删除，无法恢复。', 'Your nickname, sign-ups and posted activities will be deleted for good.'), yesLabel: B('Delete', '注销账号') },
      () => { closeSheet(); doDeleteAccount(); });
  }

  function doDeleteAccount() {
    act(async () => {
      await rpc('delete_account');
      setSession(null);
      me = null;
      view = 'plaza';
      await sync();
      toast(T('账号已注销', 'Account deleted'));
    });
  }

  // ---------- creating an activity ----------
  // Date and time: two fields that open our own calendar or list of times underneath.
  // The chosen values live in two hidden inputs, which is what the form submits.
  let whenOpen = null;  // 'date', 'time' or nothing: which picker is showing
  let calMonth = null;  // first day of the month the calendar shows

  function whenFieldsHTML(next) {
    return `
        <div class="row">
          <div class="field"><span class="field-label">${B('Date', '日期')}</span>
            <input type="hidden" name="date" value="${isoDate(next)}">
            <button type="button" class="when-field" data-action="when" data-part="date" aria-expanded="false"><span id="date-label"></span><i>▾</i></button>
          </div>
          <div class="field"><span class="field-label">${B('Time', '时间')}</span>
            <input type="hidden" name="time" value="${fmtTime(next)}">
            <button type="button" class="when-field" data-action="when" data-part="time" aria-expanded="false"><span id="time-label"></span><i>▾</i></button>
          </div>
        </div>
        <div class="when-panel" id="when-panel" hidden></div>`;
  }

  const lastDay = () => {
    const d = startOfDay(new Date());
    d.setDate(d.getDate() + DAYS_AHEAD);
    return d;
  };

  function calendarHTML(chosen) {
    const today = startOfDay(new Date());
    const last = lastDay();
    const year = calMonth.getFullYear();
    const month = calMonth.getMonth();
    const blanks = (calMonth.getDay() + 6) % 7; // weeks start on Monday
    const count = new Date(year, month + 1, 0).getDate();
    const days = Array.from({ length: count }, (_, i) => {
      const d = new Date(year, month, i + 1);
      const off = d < today || d > last;
      const cls = `cal-day${isoDate(d) === chosen ? ' on' : ''}${dayDiff(d) === 0 ? ' today' : ''}`;
      return `<button type="button" class="${cls}"${off ? ' disabled' : ''} data-action="pick-date" data-value="${isoDate(d)}">${i + 1}</button>`;
    }).join('');
    const hasPrev = calMonth > new Date(today.getFullYear(), today.getMonth(), 1);
    const hasNext = new Date(year, month + 1, 1) <= last;
    return `
      <div class="cal-head">
        <strong>${EN_MONTHS[month]} ${year}</strong>
        <span>
          <button type="button" class="cal-nav" data-action="cal-move" data-step="-1"${hasPrev ? '' : ' disabled'} aria-label="Previous month 上个月">‹</button>
          <button type="button" class="cal-nav" data-action="cal-move" data-step="1"${hasNext ? '' : ' disabled'} aria-label="Next month 下个月">›</button>
        </span>
      </div>
      <div class="cal-grid">
        ${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(d => `<span>${d}</span>`).join('')}
        ${'<i></i>'.repeat(blanks)}${days}
      </div>`;
  }

  // Times still ahead on the chosen day (every quarter hour).
  function timeIsPast(date, time) {
    return new Date(`${date}T${time}`).getTime() <= Date.now();
  }

  function timesHTML(date, chosen) {
    const rows = [];
    for (let h = 0; h < 24; h++) {
      for (const m of MINUTES) {
        const t = `${pad(h)}:${m}`;
        rows.push(`<button type="button" class="time-cell${t === chosen ? ' on' : ''}"${timeIsPast(date, t) ? ' disabled' : ''} data-action="pick-time" data-value="${t}">${t}</button>`);
      }
    }
    return `<div class="time-list" id="time-list">${rows.join('')}</div>`;
  }

  // Show the hidden date and time on the two fields, and the open picker underneath.
  function syncWhen() {
    const form = $('#create-form');
    if (!form) return;
    const date = form.elements.date.value;
    const day = localDay(date);
    // A time that has already passed on the chosen day moves on to the next quarter hour.
    if (!isNaN(day) && /^\d\d:\d\d$/.test(form.elements.time.value) && timeIsPast(date, form.elements.time.value)) {
      const ahead = Array.from({ length: 96 }, (_, i) => `${pad(Math.floor(i / 4))}:${MINUTES[i % 4]}`)
        .find(t => !timeIsPast(date, t));
      if (ahead) form.elements.time.value = ahead;
    }
    const time = form.elements.time.value;
    $('#date-label').textContent = isNaN(day) ? '—' : fmtDay(day);
    $('#time-label').textContent = time || '—';
    form.querySelectorAll('.when-field').forEach(b => {
      b.classList.toggle('open', b.dataset.part === whenOpen);
      b.setAttribute('aria-expanded', b.dataset.part === whenOpen);
    });
    const panel = $('#when-panel');
    panel.hidden = !whenOpen;
    if (whenOpen === 'date') panel.innerHTML = calendarHTML(date);
    if (whenOpen === 'time') {
      panel.innerHTML = timesHTML(date, time);
      const list = $('#time-list');
      const target = $('.time-cell.on', list) || $('.time-cell:not(:disabled)', list);
      if (target) list.scrollTop = target.offsetTop - (list.clientHeight - target.offsetHeight) / 2;
    }
    if (whenOpen) panel.scrollIntoView({ block: 'nearest' });
  }

  function toggleWhen(part) {
    whenOpen = whenOpen === part ? null : part;
    const form = $('#create-form');
    const day = form ? localDay(form.elements.date.value) : new Date(NaN);
    const shown = isNaN(day) ? new Date() : day;
    calMonth = new Date(shown.getFullYear(), shown.getMonth(), 1);
    syncWhen();
  }

  function moveMonth(step) {
    if (!calMonth) return;
    calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + step, 1);
    syncWhen();
  }

  function pickWhen(part, value) {
    const form = $('#create-form');
    if (!form) return;
    form.elements[part].value = value;
    whenOpen = null;
    syncWhen();
  }

  // `invite`: someone from "Meet again" who also picked me (see findMet), or nothing.
  function openCreate(invite) {
    const now = new Date();
    const next = new Date(now.getTime() + 60 * 60 * 1000);
    next.setMinutes(0);
    openSheet(`
      <div class="sheet-head"><h2>${invite ? B('Meet again', '再约一次') : B('Create', '发起活动')}</h2>${closeButton}</div>
      ${invite ? `<p class="sheet-sub">${T(`想和 ${esc(invite.person.name)} 一起做什么？填好后，对方会收到邀请。`, `What would you like to do with ${esc(invite.person.name)}? They get an invitation once you post.`)}</p>` : ''}
      <form id="create-form" novalidate>
        ${invite ? `<input type="hidden" name="met" value="${esc(invite.entry.id)}">
                    <input type="hidden" name="who" value="${esc(invite.person.id)}">` : ''}
        <span class="field-label">${B('Type', '类型')}</span>
        <div class="seg">
          ${Object.entries(TYPES).map(([k, t], i) => `
            <label><input type="radio" name="type" value="${k}"${i === 0 ? ' checked' : ''}>
              <span>${t.icon} ${T(t.zh, t.en)}</span></label>`).join('')}
        </div>
        <label class="field"><span>${T('Title 想做什么', 'What')}</span>
          <input type="text" name="title" maxlength="40" placeholder="${T(TYPES.meal.ph, TYPES.meal.phEn)}" required>
        </label>
        ${whenFieldsHTML(next)}
        <label class="field"><span>${T('Where 在哪里见', 'Where')}</span>
          <input type="text" name="place" maxlength="40" placeholder="${placeHint('meal')}" required>
        </label>
        <div class="field">
          <span class="field-label">${T('Group size 人数（含你自己）', 'Group size (including you)')}</span>
          <div class="seg" id="cap-seg">
            ${[2, 3, 4].map(n => `
              <label><input type="radio" name="cap" value="${n}"${n === (invite ? 2 : 4) ? ' checked' : ''}>
                <span>${T(`${n} 人`, n)}</span></label>`).join('')}
          </div>
          <div class="stepper" id="cap-step" hidden>
            <button type="button" data-action="cap-step" data-by="-1" aria-label="Fewer 减少">−</button>
            <output id="cap-num">${T(`${OTHER_START} 人`, OTHER_START)}</output>
            <button type="button" data-action="cap-step" data-by="1" aria-label="More 增加">+</button>
            <input type="hidden" name="capn" value="${OTHER_START}">
          </div>
        </div>
        <label class="check" id="fdp-row" hidden>
          <input type="checkbox" name="fdp">
          <span><strong>${T('Friends Day Pass 拼天票（限 25 岁以下）', 'Friends Day Pass (under 25 only)')}</strong><br>${T(`一张票最多 ${FDP_SEATS} 人同行，CHF ${FDP_PRICE} 平摊。`, `One pass covers up to ${FDP_SEATS} people travelling together; CHF ${FDP_PRICE} shared.`)}</span>
        </label>
        <label class="field"><span>${T('Note 想说的话（选填）', 'Note (optional)')}</span>
          <textarea name="note" maxlength="140" placeholder="${T('不用准备话题，来就好。', 'No need to prepare topics. Just come.')}"></textarea>
        </label>
        <p class="error" id="create-error"></p>
        <button class="btn" type="submit">${invite ? B('Invite', '发出邀请') : B('Post', '发布')}</button>
      </form>`);
    whenOpen = null;
    syncWhen();
  }

  async function submitCreate(form) {
    const data = new FormData(form);
    const title = data.get('title').trim();
    const place = data.get('place').trim();
    const type = data.get('type');
    const when = new Date(`${data.get('date')}T${data.get('time')}`);
    const error = $('#create-error');
    if (!title) return void (error.textContent = T('写一句想做什么吧。Add a title.', 'Add a title.'));
    if (!place) return void (error.textContent = T('在哪里见面？Add a place.', 'Add a place.'));
    if (isNaN(when)) return void (error.textContent = T('请选择日期和时间。Pick a date and time.', 'Pick a date and time.'));
    if (when.getTime() < Date.now()) return void (error.textContent = T('时间已经过去了。That time has passed.', 'That time has passed.'));
    if (busy) return;

    const fdp = type === 'trip' && data.get('fdp') === 'on';
    const invite = findMet(data.get('met'), data.get('who'));
    busy = true;
    const button = form.querySelector('button[type=submit]');
    button.disabled = true;
    error.textContent = '';
    try {
      await rpc('create_activity', {
        p_city: city, p_type: type, p_title: title, p_place: place,
        p_when: when.toISOString(),
        p_cap: fdp ? FDP_SEATS : Number(data.get(type === 'other' ? 'capn' : 'cap')),
        p_note: data.get('note').trim(),
        p_fdp: fdp,
        p_met: invite ? invite.entry.id : null,
        p_who: invite ? invite.person.id : null,
      });
      closeSheet();
      view = 'plaza';
      filter = 'all';
      await sync();
      toast(invite ? T(`已邀请 ${invite.person.name}`, `Invited ${invite.person.name}`) : T('已发布', 'Posted'));
    } catch (e) {
      error.textContent = e.server ? e.message : trouble();
      if (button.isConnected) button.disabled = false;
    } finally {
      busy = false;
    }
  }

  // ---------- actions ----------

  let toastTimer;
  function toast(message) {
    const el = $('#toast');
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }

  function requireMe(action) {
    if (me) return action();
    pending = action;
    openSignup();
  }

  function join(id) {
    const a = findActivity(id);
    if (!a || isIn(a)) return;
    act(async () => {
      await rpc('join_activity', { p_id: id });
      await sync();
      openDetail(id);
      toast(T('已加入', 'Joined'));
    });
  }

  function leave(id) {
    const a = findActivity(id);
    if (!a) return;
    const isTable = !!a.matched;
    if (isTable) {
      return ask({ title: B("Can't make it?", '确定取消参加吗？'), text: T('同桌的人会收到通知。', 'The others in your group will be told.'), yesLabel: B("Can't make it", '取消参加') },
        () => doLeave(id, true), () => openDetail(id));
    }
    doLeave(id, false);
  }

  function doLeave(id, isTable) {
    act(async () => {
      await rpc('leave_activity', { p_id: id });
      delete threads[id];
      await sync();
      if (isTable || !findActivity(id)) closeSheet(); else openDetail(id);
      toast(T('已退出', 'Left'));
    });
  }

  function cancel(id) {
    ask({ title: B('Cancel this activity?', '确定取消这个活动吗？'), text: T('已经加入的人会收到通知。', 'Everyone who joined will be told.'), yesLabel: B('Cancel activity', '取消活动') },
      () => doCancel(id), () => openDetail(id));
  }

  function doCancel(id) {
    act(async () => {
      await rpc('cancel_activity', { p_id: id });
      delete threads[id];
      closeSheet();
      await sync();
      toast(T('已取消', 'Cancelled'));
    });
  }

  function poolIn(key) {
    if (!SLOTS.some(s => s.key === key)) return;
    if (isGuest()) return toast(guestNote());
    const where = shownAreas();
    if (missingFor(key)) return toast(missingFor(key));
    act(async () => {
      await rpc('count_me_in', { p_slot: key, p_areas: where, p_days: picks[key] });
      await sync();
      toast(`${T('已加入', 'Joined')} · ${areaLabels(where)}`);
    });
  }

  // Campuses can be ticked together. None is ticked to begin with; once I am signed up,
  // one always stays ticked.
  function toggleArea(k) {
    if (!AREAS[k] || AREAS[k].city !== city) return;
    const chosen = new Set(shownAreas());
    if (!chosen.delete(k)) chosen.add(k);
    const next = areasOf(city).filter(a => chosen.has(a));
    const mine = signupsHere();
    if (mine.length && !next.length) return toast(T('至少留一个校区', 'Keep at least one campus'));
    areaPicks[city] = next;
    store.set('campuses', areaPicks);
    if (!mine.length) return render();
    act(async () => {
      for (const entry of mine) entry.areas = next; // shown at once; the server confirms
      render();
      await rpc('set_areas', { p_areas: next });
      await sync();
      toast(`${T('校区已更新', 'Campuses updated')} · ${areaLabels(next)}`);
    });
  }

  function toggleDay(key, day) {
    if (!SLOTS.some(s => s.key === key) || !DAY_INDEXES.includes(day)) return;
    const mine = signupFor(key);
    const chosen = new Set(mine ? mine.days : picks[key]);
    if (!chosen.delete(day)) chosen.add(day);
    const days = DAY_INDEXES.filter(k => chosen.has(k));
    if (!mine) {
      picks[key] = days;
      store.set('picks', picks);
      return render();
    }
    // Once I am signed up, at least one day has to stay ticked.
    if (!days.length) return toast(T('至少留一天', 'Keep at least one day'));
    act(async () => {
      mine.days = days; // shown at once; the server confirms
      render();
      await rpc('set_days', { p_slot: key, p_days: days });
      await sync();
      const slot = SLOTS.find(s => s.key === key);
      toast(T(`${slot.zh}时间已更新 · ${days.map(k => WEEKDAYS[k]).join('、')}`, `${slot.en} days updated · ${days.map(k => WEEKDAYS_EN[k]).join(', ')}`));
    });
  }

  function poolOut(key) {
    const every = !!standingFor(key);
    act(async () => {
      await rpc('count_me_out', { p_slot: key }); // withdrawing also stops the weekly sign-up
      await sync();
      toast(every ? T('已取消 · 每周 +1 也关了', 'Withdrawn · weekly +1 is off too') : T('已取消', 'Withdrawn'));
    });
  }

  // "每周都 +1": keep me signed up every week, same campuses and days, until I turn it off.
  function toggleRepeat(key) {
    const on = !standingFor(key);
    act(async () => {
      await rpc('set_standing', { p_slot: key, p_on: on });
      await sync();
      toast(on ? T('以后每周自动 +1，随时可以关', 'You are in every week from now on; turn it off any time') : T('已关闭每周 +1', 'Weekly +1 is off'));
    });
  }

  // "至少三人" / "仅同性". The second needs my gender, 女 or 男: asked for here if it was left
  // empty. 其他 is not one gender, so there is no "same" for it.
  function setPrefs(next, gender) {
    act(async () => {
      await rpc('set_prefs', { p_min3: next.min3, p_same: next.same, ...(gender ? { p_gender: gender } : {}) });
      await sync();
      closeSheet();
      const [key, zh, en] = PREFS.find(([k]) => next[k] !== next.was[k]);
      toast(next[key] ? T(`已设置：${zh}`, `Set: ${en}`) : T(`已取消：${zh}`, `Off: ${en}`));
    });
  }

  let wanted = null; // the preferences waiting for a gender to be chosen
  function togglePref(key) {
    if (!me || !PREFS.some(([k]) => k === key)) return;
    const was = { min3: !!me.min3, same: !!me.same };
    const next = { ...was, [key]: !was[key], was };
    if (key === 'same' && next.same && me.gender === 'x') {
      return toast(T('“仅同性”目前只适用于女/男', '“Same gender only” is for female / male only for now'));
    }
    if (key === 'same' && next.same && !me.gender) {
      wanted = next;
      return openSheet(`
        <div class="sheet-head"><h2>${B('Gender', '性别')}</h2>${closeButton}</div>
        <p class="sheet-sub">${T('“仅同性”需要知道你的性别。只用于组局，别人看不到。', '“Same gender only” needs your gender. It is used only to form groups; nobody else sees it.')}</p>
        <div class="ask">${genders().filter(([value]) => value !== 'x').map(([value, html]) => `<button class="btn quiet pref-gender" data-action="pref-gender" data-value="${value}">${html}</button>`).join('')}</div>`);
    }
    setPrefs(next);
  }

  // ---------- the operator's links ----------

  // The weekly email to the operator has a link to hold the tables back and one to send them
  // now. Either opens the site with ?draw=…&week=…&key=…; nothing happens until confirmed.
  let drawLink = null;

  function drawSheet(d, asked) {
    const r = isRecord(d.result) ? d.result : {};
    const sum = `${weekRange(localDay(d.week))} · ${r.tables || 0} 桌 · ${r.seated || 0} 人 · ${r.left || 0} 人没组上`;
    const at = d.releaseAt ? new Date(d.releaseAt) : null;
    const auto = at ? `${pad(at.getHours())}:${pad(at.getMinutes())}` : '';
    const button = (action, label) => `<button class="btn" data-action="draw-go" data-do="${action}">${label}</button>`;
    let title, text, buttons = '';
    if (d.status === 'released') {
      title = 'Sent 已发出';
      text = '通知邮件已经发出，大家可以在“我的”里看到自己的一桌。';
    } else if (asked === 'hold' && d.status === 'waiting') {
      title = 'Hold the tables? 先不发？';
      text = `不暂停的话，${auto} 会自动发出。`;
      buttons = button('hold', 'Hold 先不发');
    } else if (d.status === 'held') {
      title = 'On hold 已暂停';
      text = '结果先不发，直到你点“现在就发”。';
      buttons = button('release', 'Send now 现在就发');
    } else {
      title = 'Send now? 现在就发？';
      text = `不点的话，${auto} 会自动发出。`;
      buttons = button('release', 'Send now 现在就发');
    }
    openSheet(`
      <div class="sheet-head"><h2>${title}</h2>${closeButton}</div>
      <p class="sheet-sub">${esc(sum)}<br>${text}</p>
      ${buttons}`);
  }

  function drawStart() {
    const q = new URLSearchParams(location.search);
    const asked = q.get('draw'), week = q.get('week'), key = q.get('key');
    if (!['hold', 'release'].includes(asked) || !/^\d{4}-\d\d-\d\d$/.test(week || '') || !key) return;
    history.replaceState(null, '', location.pathname); // the key does not stay in the address bar
    drawLink = { week, key };
    rpc('draw_control', { p_week: week, p_key: key, p_action: 'look' })
      .then(d => drawSheet(d, asked))
      .catch(error => toast(error.server ? error.message : trouble()));
  }

  function drawGo(action) {
    if (!drawLink || !['hold', 'release'].includes(action)) return;
    act(async () => {
      const d = await rpc('draw_control', { p_week: drawLink.week, p_key: drawLink.key, p_action: action });
      drawSheet(d, action);
      if (d.status === 'released') await sync();
    });
  }

  // ---------- events ----------

  document.addEventListener('click', e => {
    if (e.target === backdrop) return dismissSheet();
    if (!e.target.closest('.pick')) closePicks();
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const { action, id, key } = el.dataset;
    if (el.tagName === 'A') e.preventDefault();

    switch (action) {
      case 'pick-open': {
        const list = el.parentNode.querySelector('.pick-list');
        const opening = list.hidden;
        closePicks();
        list.hidden = !opening;
        el.setAttribute('aria-expanded', String(opening));
        if (opening) { // show where the current choice is
          const now = el.parentNode.querySelector('input').value;
          for (const row of list.children) row.setAttribute('aria-selected', String(row.dataset.value === now));
          const chosen = list.querySelector('[aria-selected="true"]');
          if (chosen) list.scrollTop = chosen.offsetTop - list.clientHeight / 2 + chosen.offsetHeight / 2;
        }
        break;
      }
      case 'pick-set': {
        const pick = el.closest('.pick');
        pick.querySelector('input').value = el.dataset.value;
        pick.querySelector('.pick-btn').innerHTML = el.dataset.value ? el.dataset.face || el.innerHTML : '';
        closePicks();
        pick.querySelector('.pick-btn').focus();
        break;
      }
      case 'nav': view = el.dataset.view; render(); window.scrollTo(0, 0); break;
      case 'filter': filter = el.dataset.filter; render(); break;
      case 'cap-step': {
        const input = el.closest('.stepper').querySelector('input');
        const n = Math.min(Math.max(Number(input.value) + Number(el.dataset.by), 2), OTHER_MAX);
        input.value = String(n);
        $('#cap-num').textContent = T(`${n} 人`, n);
        break;
      }
      case 'open': openDetail(id); break;
      case 'join': e.stopPropagation(); requireMe(() => join(id)); break;
      case 'leave': leave(id); break;
      case 'cancel': cancel(id); break;
      case 'pool-in': if (missingFor(key)) toast(missingFor(key)); else requireMe(() => poolIn(key)); break;
      case 'pool-out': poolOut(key); break;
      case 'students-only': toast(guestNote()); break;
      case 'repeat': toggleRepeat(key); break;
      case 'pref': togglePref(key); break;
      case 'pref-gender': if (wanted) { const next = wanted; wanted = null; setPrefs(next, el.dataset.value); } break;
      case 'day': toggleDay(key, Number(el.dataset.day)); break;
      case 'area': toggleArea(el.dataset.area); break;
      case 'city': openCity(); break;
      case 'lang': setLang(lang === 'en' ? 'zh' : 'en'); break;
      case 'set-city': setCity(el.dataset.city); break;
      case 'wishes': openWishes(); break;
      case 'wishes-back': openSheet(wishesHTML()); break;
      case 'wish': wish(el.dataset.city, el.dataset.on === '1', el.dataset.label); break;
      case 'create': requireMe(openCreate); break;
      case 'signup': pending = null; openSignup(); break;
      case 'signup-back': { const filled = draft || {}; draft = null; openSignup(filled); break; }
      case 'resend': resendCode(); break;
      case 'signout': signOut(); break;
      case 'profile': openProfile(); break;
      case 'delete-account': deleteAccount(); break;
      case 'retry': sync(); break;
      case 'notify-on': notifyOn(); break;
      case 'close': dismissSheet(); break;
      case 'draw-go': drawGo(el.dataset.do); break;
      case 'pic': if (el.getAttribute('src')) showPic(el.src); break;
      case 'pic-close': hidePic(); break;
      case 'ask-yes': answer(true); break;
      case 'ask-no': answer(false); break;
      case 'when': toggleWhen(el.dataset.part); break;
      case 'cal-move': moveMonth(Number(el.dataset.step)); break;
      case 'pick-date': pickWhen('date', el.dataset.value); break;
      case 'pick-time': pickWhen('time', el.dataset.value); break;
      case 'again': pickAgain(id, key); break;
      case 'invite': openCreate(findMet(id, key)); break;
      case 'met-hide': hideMet(id); break;
      case 'feedback': openFeedback(id); break;
      case 'arrive': arrive = { id, color: null, spot: null }; drawArrive(true); sheet.scrollTop = sheet.scrollHeight; break;
      case 'arrive-pick': pickArrive(el.dataset.kind, Number(el.dataset.value)); break;
      case 'arrive-send': sendArrive(); break;
    }
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !hidePic() && !closePicks()) dismissSheet();
    if (e.key === 'Enter' && e.target.classList?.contains('card')) openDetail(e.target.dataset.id);
  });

  document.addEventListener('submit', e => {
    e.preventDefault();
    if (e.target.id === 'signup-form') submitSignup(e.target);
    if (e.target.id === 'verify-form') submitVerify(e.target);
    if (e.target.id === 'profile-form') submitProfile(e.target);
    if (e.target.id === 'create-form') submitCreate(e.target);
    if (e.target.id === 'chat-form') submitChat(e.target);
    if (e.target.id === 'wish-form') submitWish(e.target);
    if (e.target.id === 'notify-form') submitNotify(e.target);
    if (e.target.id === 'feedback-form') submitFeedback(e.target);
    if (e.target.id === 'pref-note-form') submitPrefNote(e.target);
  });

  document.addEventListener('input', e => {
    if (e.target.name === 'note' && e.target.closest('#pref-note-form')) prefDraft = e.target.value;
    if (e.target.name === 'email' && e.target.closest('#signup-form')) followEmail(e.target);
  });

  document.addEventListener('change', e => {
    if (e.target.name === 'email' && e.target.closest('#signup-form')) return followEmail(e.target); // autofill
    if (e.target.name === 'pic' && e.target.closest('#chat-form')) return sendPic(e.target.closest('#chat-form'), e.target);
    const form = e.target.closest('#create-form');
    if (!form) return;
    if (e.target.name === 'type') {
      const type = e.target.value;
      form.elements.title.placeholder = T(TYPES[type].ph, TYPES[type].phEn);
      form.elements.place.placeholder = placeHint(type);
      $('#fdp-row').hidden = type !== 'trip';
      if (type !== 'trip') form.elements.fdp.checked = false;
      $('#cap-seg').hidden = type === 'other';
      $('#cap-step').hidden = type !== 'other';
    }
    if (e.target.name === 'fdp' && e.target.checked) {
      form.elements.cap.value = String(FDP_SEATS);
    }
  });

  // ---------- start ----------

  if (CFG.url && CFG.key) feedbackStart();
  render();
  if (CFG.url && CFG.key) sync(); else { offline = true; render(); }
  if (CFG.url && CFG.key) drawStart();

  // Things change while the page stays open: others join, deadlines pass, tables form.
  // The sheet is left alone, so nothing being typed is lost; an open chat keeps up by itself.
  // In the background the page keeps asking only when it may notify about a chat I am in.
  setInterval(() => {
    if (CFG.url && (!document.hidden || (canNotify() && allActivities().some(isIn)))) sync();
  }, 30 * 1000);
  setInterval(() => {
    if (!document.hidden && openId && backdrop.classList.contains('open') && $('#chat')) loadThread(openId);
  }, 5 * 1000);
  window.addEventListener('resize', fitHeadline);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitHeadline);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && CFG.url) sync();
  });
})();

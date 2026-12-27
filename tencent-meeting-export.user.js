// ==UserScript==
// @name         腾讯会议录制文件链接 纪要/时间轴/逐字稿 一键下载
// @namespace    https://github.com/guohuan78/tencent-meeting-export
// @version      4.3.0
// @description  在腾讯会议云录制分享页一键导出纪要/时间轴/逐字稿为干净 txt;DOM+API双通道抓全文,自动去杂质,按时间排序
// @author       Huan Guo
// @license      MIT
// @match        *://meeting.tencent.com/cw/*
// @match        *://meeting.tencent.com/crm/*
// @match        *://meeting.tencent.com/crw/*
// @match        *://meeting.tencent.com/ctm/*
// @match        *://meeting.tencent.com/meeting-record/*
// @run-at       document-idle
// @grant        none
// @homepageURL  https://github.com/guohuan78/tencent-meeting-export
// @supportURL   https://github.com/guohuan78/tencent-meeting-export/issues
// @updateURL    https://github.com/guohuan78/tencent-meeting-export/raw/main/tencent-meeting-export.user.js
// @downloadURL  https://github.com/guohuan78/tencent-meeting-export/raw/main/tencent-meeting-export.user.js
// ==/UserScript==
(function () {
  'use strict';
  if (window.__tmDlV4) return;
  window.__tmDlV4 = true;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ============ API 网络捕获层(启动即 hook,按需开关) ============
  const apiSentences = new Map(); // 时间戳 -> {sp, body}
  let captureEnabled = false;
  const TEXT_KEYS = ['text','content','message','sentence','word','words','segment','remark','txt'];
  const TIME_KEYS = ['start','begin','starttime','begintime','start_time','time','timestamp','offset','stime','from'];
  const SPK_KEYS  = ['speaker','spk','speakername','startspeaker','username','name','role','who'];

  function extractSentences(data) {
    const out = [];
    const walk = (node) => {
      if (Array.isArray(node)) {
        const objs = node.filter((x) => x && typeof x === 'object' && !Array.isArray(x));
        if (objs.length >= 2) {
          const matched = objs.filter((o) =>
            TEXT_KEYS.some((k) => typeof o[k] === 'string' && o[k].trim()) &&
            TIME_KEYS.some((k) => o[k] != null && o[k] !== ''));
          if (matched.length >= 2 && matched.length >= objs.length * 0.5) {
            for (const o of objs) {
              const body = TEXT_KEYS.map((k) => o[k]).find((v) => typeof v === 'string' && v.trim()) || '';
              const time = TIME_KEYS.map((k) => o[k]).find((v) => v != null && v !== '');
              const sp = SPK_KEYS.map((k) => o[k]).find((v) => typeof v === 'string' && v.trim()) || '';
              if (body) out.push({ sp, time, body });
            }
            return;
          }
        }
        node.forEach(walk);
      } else if (node && typeof node === 'object') {
        Object.values(node).forEach(walk);
      }
    };
    walk(data);
    return out;
  }
  function tryCapture(url, text) {
    if (!captureEnabled) return;
    let data; try { data = JSON.parse(text); } catch (e) { return; }
    const sents = extractSentences(data);
    if (!sents.length) return;
    for (const s of sents) {
      const ts = normalizeTs(s.time);
      if (ts && !apiSentences.has(ts)) apiSentences.set(ts, { sp: s.sp, body: s.body });
    }
    console.log(`[API捕获] ${url}  +${sents.length} 句  (累计 ${apiSentences.size})`);
  }
  (function installHooks() {
    const of = window.fetch;
    window.fetch = function (...args) {
      const p = of.apply(this, args);
      p.then((res) => { try { res.clone().text().then((t) => tryCapture(typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url), t)).catch(() => {}); } catch (e) {} }).catch(() => {});
      return p;
    };
    const oo = XMLHttpRequest.prototype.open, os = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (m, u) { this.__u = u; return oo.apply(this, arguments); };
    XMLHttpRequest.prototype.send = function () {
      this.addEventListener('load', () => { try { tryCapture(this.__u, this.responseText); } catch (e) {} });
      return os.apply(this, arguments);
    };
  })();

  // ============ UI ============
  const wrap = document.createElement('div');
  Object.assign(wrap.style, {
    position: 'fixed', top: '16px', right: '16px', zIndex: '2147483647',
    display: 'flex', flexDirection: 'column', gap: '8px', fontFamily: 'system-ui, sans-serif',
  });
  (document.body || document.documentElement).appendChild(wrap);
  function mkBtn(text, bg) {
    const b = document.createElement('button');
    b.textContent = text;
    Object.assign(b.style, {
      padding: '10px 16px', fontSize: '14px', fontWeight: '600', background: bg, color: '#fff',
      border: 'none', borderRadius: '8px', cursor: 'pointer', boxShadow: '0 2px 8px rgba(0,0,0,.25)', whiteSpace: 'nowrap',
    });
    b.onmouseenter = () => (b.style.filter = 'brightness(.9)');
    b.onmouseleave = () => (b.style.filter = 'none');
    wrap.appendChild(b);
    return b;
  }
  const btnAll = mkBtn('⬇ 下载全部(纪要/时间轴/逐字稿)', '#0052d9');
  const btnCur = mkBtn('⬇ 仅当前面板', '#595959');
  const reset = () => {
    btnAll.textContent = '⬇ 下载全部(纪要/时间轴/逐字稿)';
    btnCur.textContent = '⬇ 仅当前面板';
    btnAll.disabled = btnCur.disabled = false;
  };

  // ============ 文本特征 ============
  // isTS 同时认两段(00:00)和三段(1:02:30),否则逐字稿1小时后全部漏抓
  const isTS2 = (s) => /^\d{1,2}:\d{2}$/.test((s || '').trim());        // mm:ss
  const isTS3 = (s) => /^\d{1,2}:\d{2}:\d{2}$/.test((s || '').trim());  // h:mm:ss
  const isTS  = (s) => isTS2(s) || isTS3(s);
  const isSpeaker = (s) => { const t = (s || '').trim(); return !!t && !isTS(t) && t.length <= 12; };
  const tsSec = (ts) => { const p = ts.split(':').map(Number); return p.length === 3 ? p[0]*3600+p[1]*60+p[2] : p[0]*60+p[1]; };
  function normalizeTs(t) {
    if (t == null) return '';
    if (typeof t === 'number' || /^\d+$/.test(t)) {
      let n = Number(t); if (n > 360000) n /= 1000; n = Math.floor(n); // 大值视为毫秒
      const h = Math.floor(n/3600), m = Math.floor(n%3600/60), s = n%60, p = (x) => String(x).padStart(2,'0');
      return h > 0 ? `${h}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
    }
    const str = String(t).trim();
    return /^\d{1,2}:\d{2}(:\d{2})?$/.test(str) ? str : '';
  }

  // ============ UI 杂质清洗 ============
  const NOISE = new Set([
    '返回','分享','另存为','翻译','登录','纪要','时间轴','逐字稿',
    '模版：','模版:','智能总结',
    '播放视频','静音','倍速','当前时间','时长','正在讲话：','正在讲话:',
    '分发言人观点总结会议','提取会议待办','生成会议跟进邮件',
    '内容由 AI 生成，仅供参考','/',
  ]);
  const isNoise = (t) => !t || NOISE.has(t)
    || /^\d{3}\s*\d{4}\s*\d{3,4}$/.test(t)
    || /^\d{4}[/-]\d{1,2}[/-]\d{1,2}\s+\d{1,2}:\d{2}$/.test(t)
    || /^加载完成[:：]/.test(t) || /向元宝发送问题/.test(t);

  function docFromLines(lines) {
    let cut = lines.length;
    for (let i = 0; i < lines.length; i++) {
      if (isSpeaker(lines[i]) && i + 1 < lines.length && isTS(lines[i + 1])) { cut = i; break; }
    }
    return lines.slice(0, cut).map((l) => l.trim()).filter((t) => !isNoise(t))
      .join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  // ============ 定位内容面板(最内层 + 按类型) ============
  // 用"发言人+时间戳"三元组数(triplets)区分三类:
  //   逐字稿 = 三元组多(每条都"发言人 紧跟 时间戳"); 时间轴/纪要 = 无此配对
  // (不能再用时间戳段数区分——v4 让 isTS 认三段后,时间轴的 00:00:00 也会被算进 ts)
  function findPanel(type) {
    const cands = [];
    document.querySelectorAll('*').forEach((el) => {
      if (el === document.body || el === document.documentElement) return;
      const s = getComputedStyle(el);
      if (!/(auto|scroll)/.test(s.overflowY)) return;
      if (el.clientHeight < 100) return;
      const lines = (el.innerText || '').split('\n');
      const n = lines.filter((l) => l.trim()).length;
      if (n < 2) return;
      let ts = 0, triplets = 0;
      for (let i = 0; i < lines.length; i++) {
        if (isTS(lines[i])) ts++;
        if (isSpeaker(lines[i]) && i + 1 < lines.length && isTS(lines[i + 1])) triplets++;
      }
      cands.push({ el, n, ts, triplets });
    });
    if (!cands.length) return null;
    let pool = cands.filter(({ el }) => !cands.some(({ el: o }) => o !== el && el.contains(o)));
    if (!pool.length) pool = cands;
    let f;
    if (type === '逐字稿')   f = pool.filter((c) => c.triplets >= 2).sort((a, b) => b.triplets - a.triplets);
    else if (type === '时间轴') f = pool.filter((c) => c.ts >= 2 && c.triplets < 2).sort((a, b) => b.ts - a.ts);
    else                     f = pool.filter((c) => c.triplets < 2 && c.ts < 2).sort((a, b) => b.n - a.n);
    return (f[0] || pool.slice().sort((a, b) => b.n - a.n)[0]).el;
  }

  // ============ 抓取逐字稿: DOM逐步滚动 + API捕获 双通道 ============
  async function scrapeTranscript(el) {
    apiSentences.clear(); captureEnabled = true;
    el.scrollTop = 0; await sleep(500);
    const dom = new Map();
    const grab = () => {
      const lines = (el.innerText || '').split('\n');
      for (let i = 0; i < lines.length; i++) {
        if (isSpeaker(lines[i]) && i + 1 < lines.length && isTS(lines[i + 1])) {
          const ts = lines[i + 1].trim(), sp = lines[i].trim(), body = (lines[i + 2] || '').trim();
          if (!dom.has(ts)) dom.set(ts, { sp, body });
        }
      }
      btnAll.textContent = `⏳ 逐字稿 DOM ${dom.size} / API ${apiSentences.size} 句`;
    };
    let guard = 0;
    while (guard++ < 20000) {
      grab();
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) {
        const before = el.scrollHeight;
        await sleep(900);              // 到底时等分页加载
        grab();
        if (el.scrollHeight <= before + 5) break; // 没增长=真到底
        continue;
      }
      el.scrollTop += Math.max(el.clientHeight * 0.7, 120);
      await sleep(300);
    }
    await sleep(1500);                 // 等最后一批 API 响应
    captureEnabled = false;
    // 合并:API 优先,DOM 补缺
    const merged = new Map(apiSentences);
    for (const [ts, v] of dom) if (!merged.has(ts)) merged.set(ts, v);
    console.log(`[逐字稿] DOM ${dom.size} 句, API ${apiSentences.size} 句, 合并 ${merged.size} 句`);
    return [...merged.entries()].sort((a, b) => tsSec(a[0]) - tsSec(b[0]))
      .map(([ts, { sp, body }]) => `${sp} ${ts}\n${body}`).join('\n\n');
  }

  // ============ 下载 ============
  function download(filename, text) {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  }
  const safe = (s) => (s || '腾讯会议').replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 50);

  // 从页面里找会议日期/开始时间,拼进文件名方便按场次归档。
  // 优先认带标签的(会议时间/开始时间/录制时间…),其次认任意日期时间,最后认纯日期;
  // 找不到就返回空串,文件名退回旧格式(只用标题),绝不拿导出当天日期冒充会议日期。
  function formatMeetingDate(y, mo, d, h, mi) {
    y = +y; mo = +mo; d = +d;
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return '';
    const p = (x) => String(x).padStart(2, '0');
    let out = `${y}-${p(mo)}-${p(d)}`;
    if (h != null && mi != null && +h <= 23 && +mi <= 59) out += `_${p(+h)}${p(+mi)}`;
    return out;
  }
  function extractMeetingDate(text) {
    const t = (text || '').replace(/日(\d{1,2}时)/g, '日 $1');
    const DATE = String.raw`(\d{4})[年/.-](\d{1,2})[月/.-](\d{1,2})日?(?:[T\s]+(\d{1,2})[:时](\d{2})分?)?`;
    const firstValid = (re, withTime) => {
      for (const m of t.matchAll(re)) {
        const out = formatMeetingDate(m[1], m[2], m[3], withTime ? m[4] : null, withTime ? m[5] : null);
        if (out) return out;
      }
      return '';
    };
    return firstValid(new RegExp(String.raw`(?:会议时间|开始时间|录制时间|会议日期|日期)\s*[:：]?\s*` + DATE, 'g'), true)
      || firstValid(new RegExp(String.raw`(\d{4})[年/.-](\d{1,2})[月/.-](\d{1,2})日?[T\s]+(\d{1,2})[:时](\d{2})分?`, 'g'), true)
      || firstValid(new RegExp(DATE, 'g'), false);
  }
  let cachedBase = '';
  const base = () => {
    if (cachedBase) return cachedBase;
    const title = safe(document.title);
    let date = '';
    try {
      date = extractMeetingDate((document.body && document.body.innerText) || '');
      if (!date) {
        const meta = document.querySelector('time[datetime], meta[property*="date" i], meta[name*="date" i]');
        const metaVal = meta && (meta.getAttribute('datetime') || meta.getAttribute('content'));
        if (metaVal) date = extractMeetingDate(String(metaVal).replace('T', ' '));
      }
    } catch (e) { /* 找不到日期不影响下载 */ }
    cachedBase = date ? `${title}-${date}` : title;
    return cachedBase;
  };

  // ============ 标签查找 ============
  const TABS = [
    { name: '纪要',   kw: ['AI纪要','会议纪要','智能纪要','纪要','摘要','总结','概要','要点'] },
    { name: '时间轴', kw: ['时间轴','章节','大纲','目录','分段','时刻','重点'] },
    { name: '逐字稿', kw: ['逐字稿','转录','转写','字幕','全文','文字纪要','文字'] },
  ];
  function findTabs() {
    const res = [], used = new Set(), order = [];
    for (const sel of ['[role="tab"]','button','li','a','span','div','p']) document.querySelectorAll(sel).forEach((el) => order.push(el));
    const m = (def, ex) => {
      for (const el of order) {
        if (used.has(el) || !el.isConnected) continue;
        const t = (el.innerText || '').trim();
        if (!t || t.length > 10) continue;
        if (ex ? def.kw.includes(t) : def.kw.some((k) => t.includes(k))) { used.add(el); return el; }
      }
      return null;
    };
    for (const def of TABS) { const el = m(def, true) || m(def, false); if (el) res.push({ name: def.name, el }); }
    return res;
  }
  async function waitStable() {
    let last = -1, st = 0;
    for (let i = 0; i < 40; i++) {
      await sleep(200);
      const p = findPanel('纪要');
      const n = p ? (p.innerText || '').length : 0;
      if (n > 0 && n === last) { if (++st >= 3) return; } else st = 0;
      last = n;
    }
  }

  async function grab(type) {
    const panel = findPanel(type);
    if (!panel) return '';
    if (type === '逐字稿') return await scrapeTranscript(panel);
    return docFromLines((panel.innerText || '').split('\n'));
  }

  // ============ 主流程 ============
  async function run(cur) {
    cachedBase = ''; // 每轮重新取标题+日期,同一轮三个文件保持一致
    btnAll.disabled = btnCur.disabled = true;
    if (cur) {
      btnCur.textContent = '⏳ 抓取中…'; await sleep(100);
      const p = findPanel('逐字稿') || findPanel('纪要');
      let txt = '';
      if (p && (p.innerText || '').split('\n').filter(isTS).length >= 3) txt = await scrapeTranscript(p);
      else txt = docFromLines(((p && p.innerText) || '').split('\n'));
      if (txt) download(`${base()}-当前面板.txt`, txt);
      reset(); return;
    }
    btnAll.textContent = '⏳ 查找标签…'; await sleep(100);
    const tabs = findTabs();
    if (!tabs.length) { alert('没识别到标签,改用灰色"仅当前面板"手动切标签抓。'); reset(); return; }
    console.log('[全部] 标签:', tabs.map((t) => t.name).join('、'));
    let ok = 0;
    for (const tab of tabs) {
      btnAll.textContent = `⏳ 抓取 ${tab.name}…`;
      try {
        tab.el.click(); await waitStable();
        const txt = await grab(tab.name);
        console.log(`[${tab.name}] ${txt.length}字 预览:`, txt.slice(0, 80));
        if (txt) { download(`${base()}-${tab.name}.txt`, txt); ok++; }
      } catch (e) { console.error(`[${tab.name}]`, e); }
      await sleep(300);
    }
    alert(`完成 ${ok}/${tabs.length}。\n浏览器若问"允许多文件下载"请点允许。`);
    reset();
  }
  btnAll.onclick = () => run(false);
  btnCur.onclick = () => run(true);
  console.log('[腾讯会议下载器 v4] 已加载');
})();

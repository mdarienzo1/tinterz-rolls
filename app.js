'use strict';
/* Tinterz roll tracker, home-screen web app. Shared data lives in Firebase (Cloud Firestore):
   rolls/{id}      one document per roll (status, shop, lot, box, history)
   products/{id}   films added in the app (the built-in catalog is in catalog.js)
   barcodes/{code} manufacturer barcodes the app has learned -> film
   settings/par    minimum on-shelf count per film and shop
   settings/prices cost per roll by film, where it differs from the built-in list
   users/{uid}     name and email of each person who has signed in (for the activity log) */

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LOCS = ['Orlando', 'Tampa', 'Clearwater'];
const DAY = 864e5;
const ACT_LABEL = { rcv: 'Received', opn: 'Opened', emp: 'Marked empty', xfr: 'Moved', und: 'Undid last action' };
const ROLL_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

const S = {
  tab: 'scan', loc: null, stockLoc: 'all', showAll: false, open: new Set(),
  rolls: new Map(), custom: new Map(), codes: new Map(), par: {}, parExists: false,
  prices: {}, pricesExists: false, costMonth: 0, costAll: false, applyOnHand: false,
  uid: null, email: '', signedIn: null, names: {}, ready: {}, slow: false, dbOK: null, flow: null,
};
let db = null, auth = null;
const CFG_OK = typeof FIREBASE_CONFIG === 'object' && FIREBASE_CONFIG && FIREBASE_CONFIG.projectId && !/PASTE/i.test(FIREBASE_CONFIG.apiKey || 'PASTE');
const MGRS = (typeof MANAGER_EMAILS !== 'undefined' && Array.isArray(MANAGER_EMAILS) ? MANAGER_EMAILS : []).map(e => String(e).trim().toLowerCase()).filter(Boolean);
/* Cost is shown to everyone unless MANAGER_EMAILS lists who may see it. This hides cost on screen; it is not a data lock. */
const isMgr = () => !MGRS.length || MGRS.includes((S.email || '').toLowerCase());

/* Hand a generated file to the phone: the share sheet where the browser has one, else a normal download. */
const MIME = { pdf: 'application/pdf', csv: 'text/csv', png: 'image/png' };
const dl = {
  async save({ filename, data }) {
    const type = MIME[filename.split('.').pop()] || 'application/octet-stream';
    const file = new File([data], filename, { type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: filename }); return; } catch (e) { if (e && e.name === 'AbortError') throw { code: 'declined' }; }
    }
    const url = URL.createObjectURL(file), a = document.createElement('a');
    a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  },
};

/* ---------- helpers ---------- */
const getP = id => BUILTIN.get(id) || S.custom.get(id) || { id, cat: 'tint', brand: 'Unknown', line: 'Unknown film', shade: null, size: '', missing: true };
const allP = () => [...BUILTIN.values(), ...S.custom.values()];
const pTitle = p => p.shade != null ? `${p.line} ${String(p.shade).padStart(2, '0')}%` : p.line;
const fmtSize = s => /^\d+x\d+$/.test(s || '') ? s.replace('x', '" × ') + "'" : (s || '');
const pSub = p => `${p.brand} · ${fmtSize(p.size)}`;
const fmtD = iso => iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
const fmtDT = iso => iso ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
const lsGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* storage may be unavailable */ } };
const safeKey = s => String(s).replace(/[^A-Za-z0-9_\-.~:@+]/g, '_').slice(0, 120);
const normCode = t => { let c = String(t || '').trim().toUpperCase().replace(/\*/g, ''); if (/^P\d{8}$/.test(c)) c = c.slice(1); return c; };
const parseRollCode = t => { const m = String(t || '').trim().toUpperCase().match(/^(?:TZ[:\-\s]?)?([A-Z0-9]{5})$/); return m ? m[1] : null; };
const genId = () => { let s = ''; for (const b of crypto.getRandomValues(new Uint8Array(5))) s += ROLL_ALPHABET[b % ROLL_ALPHABET.length]; return s; };
const sqftOf = size => {
  let m = /^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)$/.exec(size || ''); if (m) return m[1] / 12 * m[2];
  m = /^(\d+)\s*mm\s*x\s*(\d+(?:\.\d+)?)\s*m$/i.exec(size || ''); if (m) return (m[1] / 304.8) * (m[2] * 3.28084);
  return null;
};
const money = n => n == null ? '–' : '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtSF = n => n == null ? '–' : Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
/* Current cost per roll for a film: the price saved in the app, else the built-in list price. */
const priceOf = pid => {
  const o = S.prices[pid];
  if (o && typeof o.c === 'number') return { c: o.c, src: o.s ? o.s : 'updated ' + fmtD(o.t) };
  if (DEFAULT_PRICES[pid] != null) return { c: DEFAULT_PRICES[pid], src: PRICE_SRC, old: true };
  return { c: null, src: '' };
};
const rollCost = r => typeof r.cost === 'number' ? r.cost : null;
const coarse = () => window.matchMedia && matchMedia('(pointer: coarse)').matches;

let toastTimer = 0;
function toast(msg, bad) {
  const t = $('#toast'); t.textContent = msg; t.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = ''; }, bad ? 5000 : 2600);
}

/* ---------- counts ---------- */
function counts(scope) {
  const m = new Map();
  for (const r of S.rolls.values()) {
    if (scope && r.loc !== scope) continue;
    let c = m.get(r.pid); if (!c) m.set(r.pid, c = { shelf: 0, use: 0, out: 0 });
    if (r.st === 'shelf') c.shelf++; else if (r.st === 'inuse') c.use++;
    else if (r.emp && Date.now() - Date.parse(r.emp) < 30 * DAY) c.out++;
  }
  return m;
}
const parFor = (pid, scope) => scope ? (S.par[pid + '|' + scope] || 0) : LOCS.reduce((a, l) => a + (S.par[pid + '|' + l] || 0), 0);
function lowList(scope) {
  const c = counts(scope), out = [];
  for (const k of Object.keys(S.par)) {
    const [pid, loc] = k.split('|');
    if (loc !== scope || !(S.par[k] > 0)) continue;
    const have = (c.get(pid) || { shelf: 0 }).shelf;
    if (have < S.par[k]) out.push({ p: getP(pid), have, par: S.par[k] });
  }
  return out;
}

/* ---------- rendering: tabs ---------- */
let rafId = 0, pend = false;
function scheduleRender() {
  if (rafId) return;
  rafId = requestAnimationFrame(() => {
    rafId = 0;
    const a = document.activeElement;
    if (a && a.matches && a.matches('input, textarea') && $('#main').contains(a)) { pend = true; return; }
    pend = false; render();
  });
}
document.addEventListener('focusout', () => { if (pend) setTimeout(scheduleRender, 0); });

function render() {
  $('#locbtn').textContent = S.loc ? S.loc : 'Choose shop';
  let h = '';
  if (S.tab === 'cost' && !isMgr()) S.tab = 'scan';
  const ct = $('.tabs [data-v="cost"]'); if (ct) ct.hidden = !isMgr();
  $('.tabs').classList.toggle('three', !isMgr());
  if (S.err === 'permission-denied') h += '<div class="banner bad">This login is not allowed to open the inventory. The owner needs to add this email to the database rules in Firebase.</div>';
  else if (S.slow) h += `<div class="banner warn">No connection to the shared data right now. What you see may be out of date, and changes are sent when it comes back.${S.err ? ' (' + esc(S.err) + ')' : ''}</div>`;
  h += S.tab === 'scan' ? homeHTML() : S.tab === 'stock' ? stockHTML() : S.tab === 'cost' ? costHTML() : logHTML();
  $('#main').innerHTML = h;
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.v === S.tab));
}

function homeHTML() {
  const loaded = S.ready.rolls;
  const mine = [...S.rolls.values()].filter(r => r.loc === S.loc);
  const n = f => loaded ? mine.filter(f).length : '–';
  const out7 = r => r.st === 'empty' && r.emp && Date.now() - Date.parse(r.emp) < 7 * DAY;
  const low = S.loc ? lowList(S.loc) : [];
  return `
  <section class="actions" aria-label="Roll actions">
    <button class="act recv" type="button" data-act="flow" data-k="receive"><b>Receive</b><small>A new roll came in</small></button>
    <button class="act open" type="button" data-act="flow" data-k="open"><b>Open roll</b><small>Taking it off the shelf</small></button>
    <button class="act empt" type="button" data-act="flow" data-k="empty"><b>Roll empty</b><small>Used up, goes out</small></button>
  </section>
  <div class="minor">
    <button class="ghost" type="button" data-act="flow" data-k="xfer">Transfer a roll</button>
    <button class="ghost" type="button" data-act="flow" data-k="look">Look up a roll</button>
  </div>
  <div class="sec-h">${esc(S.loc || 'This shop')} right now</div>
  <section class="tiles">
    <div class="tile shelf"><div class="n">${n(r => r.st === 'shelf')}</div><div class="l">On shelf</div></div>
    <div class="tile use"><div class="n">${n(r => r.st === 'inuse')}</div><div class="l">In use</div></div>
    <div class="tile out"><div class="n">${n(out7)}</div><div class="l">Empty, 7 days</div></div>
  </section>
  ${low.length ? `<section class="card"><div class="sec-h" style="margin-bottom:6px">Reorder</div>${low.map(x => `<div class="low-row"><span>${esc(pTitle(x.p))} <span class="hint">${esc(fmtSize(x.p.size))}</span></span><b>${x.have} of ${x.par}</b></div>`).join('')}</section>` : ''}`;
}

const catIdx = id => CATS.findIndex(c => c.id === id);
const lineIdx = l => { const i = TINT_LINES.findIndex(x => x.line === l); return i < 0 ? 99 : i; };
const sortP = (a, b) => catIdx(a.cat) - catIdx(b.cat) || lineIdx(a.line) - lineIdx(b.line) || a.brand.localeCompare(b.brand)
  || (b.shade || 0) - (a.shade || 0) || a.line.localeCompare(b.line) || String(a.size).localeCompare(String(b.size));

function stockHTML() {
  const scope = S.stockLoc === 'all' ? null : S.stockLoc;
  const cnt = counts(scope);
  const chips = ['all', ...LOCS].map(l => `<button class="chip ${S.stockLoc === l ? 'on' : ''}" type="button" data-act="stock-loc" data-v="${l}">${l === 'all' ? 'All shops' : l}</button>`).join('');
  const zero = { shelf: 0, use: 0, out: 0 };
  const rows = allP().filter(p => { const c = cnt.get(p.id) || zero; return S.showAll || c.shelf || c.use || c.out || parFor(p.id, scope) > 0; }).sort(sortP);
  let html = `<div class="chips">${chips}</div>
    <label class="toggle"><input type="checkbox" id="showall" data-act="showall" ${S.showAll ? 'checked' : ''}> Show films with no rolls</label>`;
  { const t = tally([...S.rolls.values()].filter(r => r.st !== 'empty' && (!scope || r.loc === scope)));
    if (t.n) html += `<div class="sumline">On hand: <b>${t.n}</b> roll${t.n > 1 ? 's' : ''} · <b>${fmtSF(t.sf)}</b> sq ft${isMgr() ? ` · <b>${money(t.cost)}</b>${t.noCost ? ` <span class="hint">(${t.noCost} with no cost)</span>` : ''}` : ''}</div>`; }
  if (!rows.length) html += `<div class="empty-note">${S.ready.rolls ? 'No rolls yet. Receive the first roll from the Scan tab.' : 'Loading…'}</div>`;
  else {
    html += '<div class="stock-h"><span>Film</span><span>Shelf</span><span>In use</span><span>Out 30d</span></div>';
    let last = '';
    for (const p of rows) {
      const g = p.cat === 'tint' ? `${p.line}|${p.cat}` : p.cat;
      if (g !== last) {
        last = g;
        const L = TINT_LINES.find(x => x.line === p.line);
        html += p.cat === 'tint' ? `<div class="group-h">${esc(p.line)}<small>${esc(L ? L.tier : 'Tint')}</small></div>` : `<div class="group-h">${esc(CATS.find(c => c.id === p.cat).name)}</div>`;
      }
      html += stockRow(p, cnt.get(p.id) || zero, scope);
    }
  }
  html += `<button class="ghost wide" type="button" data-act="csv">Download roll list (CSV)</button>`;
  return html;
}

function stockRow(p, c, scope) {
  const par = parFor(p.id, scope), low = par > 0 && c.shelf < par, open = S.open.has(p.id);
  const num = (v, k) => `<span class="cnt ${k} ${v ? '' : 'zero'}">${v}</span>`;
  let body = '';
  if (open) {
    const rolls = [...S.rolls.entries()].filter(([, r]) => r.pid === p.id && r.st !== 'empty' && (!scope || r.loc === scope))
      .sort((a, b) => Date.parse(a[1].rcv) - Date.parse(b[1].rcv));
    body = `<div class="rowbody">
      ${scope ? `<label class="par">Minimum on shelf at ${esc(scope)} <input type="number" inputmode="numeric" min="0" max="99" value="${par}" data-par="${esc(p.id)}" aria-label="Minimum on shelf"></label>` : `<div class="hint" style="text-align:left">Pick a shop above to set a minimum${par ? ` (all shops total ${par})` : ''}.</div>`}
      ${rolls.length ? rolls.map(([id, r]) => `<button class="rollrow" type="button" data-act="roll" data-id="${id}"><span class="id">${id}</span><span class="meta">${esc(r.loc)}${r.lot ? ' · lot ' + esc(r.lot) : ''}${r.box ? ' · box ' + esc(r.box) : ''} · in ${fmtD(r.rcv)}</span><span class="pill ${ST_CLS[r.st]}">${ST_TXT[r.st]}</span></button>`).join('') : '<div class="empty-note">No rolls on hand.</div>'}
    </div>`;
  }
  return `<div class="row ${low ? 'low' : ''}"><button class="rowhead" type="button" data-act="tog" data-pid="${esc(p.id)}" aria-expanded="${open}">
    <span class="t"><b>${esc(pTitle(p))}</b><i>${esc(pSub(p))}${low ? ` <span class="badge-low">· LOW, min ${par}</span>` : ''}</i></span>
    ${num(c.shelf, 'shelf')}${num(c.use, 'use')}${num(c.out, 'out')}</button>${body}</div>`;
}
/* ---------- cost ---------- */
function tally(rolls) {
  const t = { n: 0, sf: 0, cost: 0, noCost: 0 };
  for (const r of rolls) { t.n++; const sf = sqftOf(getP(r.pid).size); if (sf) t.sf += sf; const c = rollCost(r); if (c == null) t.noCost++; else t.cost += c; }
  return t;
}
function monthRange(off) { const d = new Date(); const a = new Date(d.getFullYear(), d.getMonth() + off, 1), b = new Date(d.getFullYear(), d.getMonth() + off + 1, 1); return [a.getTime(), b.getTime(), a.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })]; }
function costHTML() {
  const scope = S.stockLoc === 'all' ? null : S.stockLoc;
  const chips = ['all', ...LOCS].map(l => `<button class="chip ${S.stockLoc === l ? 'on' : ''}" type="button" data-act="stock-loc" data-v="${l}">${l === 'all' ? 'All shops' : l}</button>`).join('');
  const rolls = [...S.rolls.values()].filter(r => !scope || r.loc === scope);
  const hand = tally(rolls.filter(r => r.st !== 'empty'));
  const [a, b, mName] = monthRange(S.costMonth);
  const inM = iso => { const t = iso ? Date.parse(iso) : NaN; return t >= a && t < b; };
  const rcv = tally(rolls.filter(r => inM(r.rcv))), used = tally(rolls.filter(r => r.st === 'empty' && inM(r.emp)));
  const line = (label, t) => `<tr><th scope="row">${label}</th><td>${t.n}</td><td>${fmtSF(t.sf)}</td><td>${money(t.cost)}</td></tr>`;
  const missing = hand.noCost + rcv.noCost + used.noCost;
  let h = `<div class="chips">${chips}</div>
    <div class="sec-h">Film on hand${scope ? ' at ' + esc(scope) : ''}</div>
    <section class="tiles cost">
      <div class="tile wide"><div class="n">${money(hand.cost)}</div><div class="l">Cost of film on hand</div></div>
      <div class="tile half"><div class="n sm">${hand.n}</div><div class="l">Rolls</div></div>
      <div class="tile half"><div class="n sm">${fmtSF(Math.round(hand.sf))}</div><div class="l">Sq ft</div></div>
    </section>
    <div class="chips"><button class="chip ${S.costMonth === 0 ? 'on' : ''}" type="button" data-act="cost-month" data-v="0">This month</button><button class="chip ${S.costMonth === -1 ? 'on' : ''}" type="button" data-act="cost-month" data-v="-1">Last month</button></div>
    <section class="card"><table class="ctab"><caption>${esc(mName)}</caption><thead><tr><th></th><th>Rolls</th><th>Sq ft</th><th>Cost</th></tr></thead><tbody>${line('Received', rcv)}${line('Used up', used)}</tbody></table>
    ${missing ? '<p class="hint" style="text-align:left;margin:8px 0 0">Some rolls have no cost, so these totals are low. Add the missing prices below.</p>' : ''}</section>`;
  const zero = { shelf: 0, use: 0, out: 0 }, cnt = counts(null), ever = new Set([...S.rolls.values()].map(r => r.pid));
  const films = allP().filter(p => S.costAll || ever.has(p.id)).sort(sortP);
  h += `<div class="sec-h">Cost per roll</div>
    <p class="hint" style="text-align:left">Each roll is stamped with this cost when it is received. Change a price here when the supplier changes it.</p>
    <label class="toggle"><input type="checkbox" data-act="cost-apply" ${S.applyOnHand ? 'checked' : ''}> Also re-cost rolls already on hand</label>
    <label class="toggle"><input type="checkbox" data-act="cost-all" ${S.costAll ? 'checked' : ''}> Show every film</label>
    <details class="card imp"><summary>Import a price list</summary>
      <p class="hint" style="text-align:left">Choose a CSV file with the item number in the first column and the cost per roll in the last column. Prices for films it recognises are replaced.</p>
      <label class="field">Name of this list (optional)<input id="pricesrc" type="text" placeholder="Llumar list 1/1/2027" autocomplete="off"></label>
      <label class="bigbtn line filebtn">Choose CSV file<input id="pricefile" type="file" accept=".csv,text/csv,text/plain" hidden></label>
    </details>`;
  if (!films.length) h += '<div class="empty-note">Films appear here once a roll is received. Tick “Show every film” to set prices ahead of time.</div>';
  let last = '';
  for (const p of films) {
    const g = p.cat === 'tint' ? p.line : p.cat;
    if (g !== last) { last = g; h += `<div class="group-h">${esc(p.cat === 'tint' ? p.line : CATS.find(c => c.id === p.cat).name)}</div>`; }
    const pr = priceOf(p.id), sf = sqftOf(p.size), c = cnt.get(p.id) || zero;
    const per = pr.c != null && sf ? `${money(pr.c / sf)} / sq ft` : '';
    h += `<div class="prow ${pr.c == null ? 'need' : ''}"><div class="t"><b>${esc(pTitle(p))}</b><i>${esc(pSub(p))}${sf ? ' · ' + fmtSF(sf) + ' sq ft' : ''}</i>
      <i>${pr.c == null ? '<span class="badge-low">No price yet</span>' : esc(per) + (per ? ' · ' : '') + `<span class="${pr.old ? 'badge-old' : ''}">${esc(pr.src)}</span>`}${c.shelf + c.use ? ` · ${c.shelf + c.use} on hand` : ''}</i></div>
      <label class="pin"><span>$</span><input type="number" inputmode="decimal" min="0" step="0.01" value="${pr.c != null ? pr.c.toFixed(2) : ''}" placeholder="0.00" data-price="${esc(p.id)}" aria-label="Cost per roll, ${esc(pTitle(p))} ${esc(fmtSize(p.size))}"></label></div>`;
  }
  return h;
}

const ST_CLS = { shelf: 'shelf', inuse: 'use', empty: 'out' };
const ST_TXT = { shelf: 'On shelf', inuse: 'In use', empty: 'Empty' };

function logHTML() {
  const items = [];
  for (const [id, r] of S.rolls) for (const e of (r.hist || [])) items.push({ id, r, e });
  items.sort((a, b) => Date.parse(b.e.t) - Date.parse(a.e.t));
  const top = items.slice(0, 80);
  resolveNames(top.map(x => x.e.by));
  if (!top.length) return `<div class="empty-note">${S.ready.rolls ? 'Nothing logged yet.' : 'Loading…'}</div>`;
  return `<div class="sec-h">Latest activity</div><ul class="log card">${top.map(({ id, r, e }) => {
    const p = getP(r.pid);
    const what = e.a === 'xfr' ? `Moved to ${esc(e.l)}` : esc(ACT_LABEL[e.a] || e.a);
    return `<li class="${e.x ? 'undone' : ''}"><span class="when">${esc(fmtDT(e.t))}</span><span class="what"><b>${what}: ${esc(pTitle(p))}</b><span>${esc(fmtSize(p.size))} · <span class="mono">${id}</span> · ${esc(e.l || r.loc)} · ${esc(S.names[e.by] || 'Someone')}</span></span></li>`;
  }).join('')}</ul>`;
}

function resolveNames() { /* names arrive with the users collection */ }

/* ---------- flows (full screen) ---------- */
function startFlow(kind, extra = {}) {
  if (kind === 'receive') S.flow = { kind, step: 'scan', rx: { loc: S.loc || LOCS[0], qty: 1, lot: '', box: '', mfr: '', pid: null, known: false, sel: { cat: 'tint' }, note: '', ids: [] } };
  else S.flow = { kind, step: kind === 'xfer' && extra.rollId ? 'dest' : 'scan', ...extra };
  renderFlow();
}
function closeFlow() { S.flow = null; renderFlow(); scheduleRender(); }

function renderFlow() {
  const el = $('#sheet'), f = S.flow;
  stopCam();
  if (!f) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false; el.innerHTML = flowHTML(f);
  if (f.step === 'scan' && (f.kind === 'receive' || ['open', 'empty', 'xfer', 'look'].includes(f.kind))) startCam();
  el.scrollTop = 0;
  if (f.kind === 'receive' && f.step === 'labels') drawLabelCards(f.rx);
  if (f.step === 'scan' && !coarse()) setTimeout(() => { const c = $('#code'); if (c) c.focus(); }, 60);
}

const shell = (title, body, closeText = 'Close') => `<div class="sheet-in"><header class="sh">${closeText ? `<button class="back" type="button" data-act="close">${closeText}</button>` : ''}<h2>${esc(title)}</h2></header><div class="sb">${body}</div></div>`;
const camBox = () => `<div class="camwrap" id="camwrap"><video id="camv" playsinline muted autoplay></video><div class="aim" aria-hidden="true"></div></div>
  <div class="scanstatus" id="scanstatus" aria-live="polite"></div>
  <button class="ghost" type="button" data-act="cam">Camera not working? Take a photo instead</button>`;
const scanBox = () => `
  ${camBox()}
  <form id="manual" class="manual" autocomplete="off">
    <input id="code" type="text" inputmode="text" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="Type or scan code" aria-label="Roll code">
    <button type="submit">Go</button>
  </form>
  <div class="hint">A Bluetooth barcode scanner works here too: tap the box, then scan.</div>`;
const setScanStatus = (msg, tone) => { const s = $('#scanstatus'); if (s) { s.textContent = msg || ''; s.className = 'scanstatus ' + (tone || ''); } };
const chip = (act, v, label, on, sub) => `<button class="chip ${sub ? 'tall' : ''} ${on ? 'on' : ''}" type="button" data-act="${act}" data-v="${esc(v)}">${esc(label)}${sub ? `<small>${esc(sub)}</small>` : ''}</button>`;
const group = (label, inner) => `<div class="group"><div class="lbl">${esc(label)}</div><div class="chips">${inner}</div></div>`;

function flowHTML(f) {
  if (f.kind === 'loc') return shell('Which shop is this phone in?', `<p class="lead">Rolls you receive and scan on this phone are tagged with this shop.</p><div class="chips">${LOCS.map(l => chip('loc-set', l, l, S.loc === l)).join('')}</div>
    <div class="group"><div class="lbl">Signed in as</div><p class="lead" style="margin:0">${esc(S.email || '')}</p><button class="bigbtn line" type="button" data-act="signout">Sign out</button></div>`, S.loc ? 'Close' : '');
  if (f.kind === 'login') return shell('Tinterz roll tracker', `<p class="lead">Sign in with the email and password for this shop.</p>
    <form id="login" class="login" autocomplete="on">
      <label class="field">Email<input id="lemail" type="email" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
      <label class="field">Password<input id="lpass" type="password" autocomplete="current-password" required></label>
      <div class="scanstatus bad" id="lerr" aria-live="polite"></div>
      <button class="bigbtn" type="submit">Sign in</button>
    </form>`, '');
  if (f.kind === 'setup') return shell('Finish setup', `<div class="note bad">This app is not connected to a database yet. Paste the Firebase settings into config.js, then reload. The steps are in README.md.</div>`, '');
  if (f.kind === 'receive') return receiveHTML(f);
  const T = { open: 'Open a roll', empty: 'Roll is empty', xfer: 'Transfer a roll', look: 'Look up a roll' }[f.kind];
  if (f.step === 'scan') {
    const lead = { open: 'Scan the Tinterz label on the roll you are opening.', empty: 'Scan the label on the empty roll.', xfer: 'Scan the label on the roll you are moving.', look: 'Scan a roll label or type its 5-character code.' }[f.kind];
    return shell(T, `<p class="lead">${lead}</p>${scanBox()}`);
  }
  const r = S.rolls.get(f.rollId);
  if (f.step === 'dest' && r) return shell(T, `${rollCard(f.rollId, r)}<div class="group"><div class="lbl">Move to</div><div class="chips">${LOCS.filter(l => l !== r.loc).map(l => chip('xfer-go', l, l, false)).join('')}</div></div>`);
  if (f.step === 'done') {
    const res = f.result;
    return shell(T, `<div class="result ${res.tone}"><div class="big">${esc(res.big)}</div><div class="what">${esc(res.what)}</div><div class="sub">${esc(res.sub)}</div></div>
      ${res.undo ? '<button class="bigbtn line" type="button" data-act="undo-done">Undo</button>' : ''}
      ${f.from === 'look' ? '<button class="bigbtn" type="button" data-act="back-look">Back to roll</button>' : `<button class="bigbtn" type="button" data-act="scan-next">Scan next</button>`}
      <button class="bigbtn line" type="button" data-act="close">Done</button>`);
  }
  if (f.step === 'roll' && r) return shell('Roll ' + f.rollId, lookHTML(f.rollId, r));
  if (f.step === 'remove' && r) return shell('Remove roll?', `${rollCard(f.rollId, r)}<div class="note bad">This deletes the roll from the system. Use it only for a roll received by mistake.</div><button class="bigbtn danger" type="button" data-act="remove-yes">Remove roll</button><button class="bigbtn line" type="button" data-act="back-look">Keep it</button>`);
  return shell(T, '<div class="note bad">That roll is no longer in the system.</div>');
}

function rollCard(id, r) {
  const p = getP(r.pid);
  return `<div class="prod"><h3>${esc(pTitle(p))}</h3><p>${esc(pSub(p))}</p>
    <p><span class="pill ${ST_CLS[r.st]}">${ST_TXT[r.st]}</span> <span class="mono">${id}</span> · ${esc(r.loc)}</p>
    <p>In ${esc(fmtD(r.rcv))}${r.opn ? ' · opened ' + esc(fmtD(r.opn)) : ''}${r.emp ? ' · empty ' + esc(fmtD(r.emp)) : ''}${r.lot ? ' · lot ' + esc(r.lot) : ''}${r.box ? ' · box ' + esc(r.box) : ''}</p>
    <p>${sqftOf(p.size) ? fmtSF(sqftOf(p.size)) + ' sq ft' : ''}${isMgr() ? (sqftOf(p.size) ? ' · ' : '') + (rollCost(r) != null ? 'cost ' + money(rollCost(r)) : 'no cost recorded') : ''}</p></div>`;
}

function lookHTML(id, r) {
  const hist = (r.hist || []).slice(-8).reverse();
  const canUndo = (r.hist || []).some(e => !e.x && e.a !== 'rcv' && e.a !== 'und');
  return `${rollCard(id, r)}
    ${r.st === 'shelf' ? '<button class="bigbtn amber" type="button" data-act="look-open">Mark open</button>' : ''}
    ${r.st === 'inuse' ? '<button class="bigbtn slate" type="button" data-act="look-empty">Mark empty</button>' : ''}
    ${r.st !== 'empty' ? '<button class="bigbtn line" type="button" data-act="look-xfer">Transfer to another shop</button>' : ''}
    ${canUndo ? '<button class="bigbtn line" type="button" data-act="look-undo">Undo last action</button>' : ''}
    <div class="group"><div class="lbl">History</div><ul class="hist">${hist.map(e => `<li class="${e.x ? 'undone' : ''}"><span>${e.a === 'xfr' ? 'Moved to ' + esc(e.l) : esc(ACT_LABEL[e.a] || e.a)} · ${esc(S.names[e.by] || 'Someone')}</span><span class="t">${esc(fmtDT(e.t))}</span></li>`).join('')}</ul></div>
    <button class="bigbtn danger" type="button" data-act="look-remove">Remove roll</button>`;
}

/* ---------- receive flow ---------- */
function receiveHTML(f) {
  const rx = f.rx;
  if (f.step === 'scan') return shell('Receive roll', `<p class="lead">Point the camera at the barcodes on the maker's label on the box.</p>
    ${camBox()}
    <form id="manual" class="manual" autocomplete="off"><input id="code" type="text" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="Or type the item number" aria-label="Item number"><button type="submit">Go</button></form>
    <button class="bigbtn line" type="button" data-act="rx-pick">Pick the film from a list</button>`);
  if (f.step === 'pick') return shell('Pick the film', pickHTML(rx));
  if (f.step === 'details') {
    const p = getP(rx.pid || pidOf(rx.sel));
    const prodCard = `<div class="prod"><h3>${esc(pTitle(rx.pid ? p : selProduct(rx.sel)))}</h3><p>${esc(pSub(rx.pid ? p : selProduct(rx.sel)))}</p></div>`;
    return shell('Receive roll', `${prodCard}
      ${rx.mfr ? `<div class="note">${rx.known ? 'Barcode ' + esc(rx.mfr) + ' recognised.' : 'Barcode ' + esc(rx.mfr) + ' will be remembered for this film.'}</div>` : ''}
      <button class="ghost" type="button" data-act="rx-pick">Wrong film? Change it</button>
      ${group('Shop', LOCS.map(l => chip('rx-loc', l, l, rx.loc === l)).join(''))}
      <div class="group"><div class="lbl">How many rolls</div><div class="stepper"><button type="button" data-act="qty-minus" aria-label="One fewer">−</button><output>${rx.qty}</output><button type="button" data-act="qty-plus" aria-label="One more">+</button></div></div>
      <div class="field-row"><label class="field">Lot (optional)<input id="lot" type="text" value="${esc(rx.lot)}" autocomplete="off" autocapitalize="characters"></label>
      ${rx.qty === 1 ? `<label class="field">Box (optional)<input id="box" type="text" value="${esc(rx.box)}" autocomplete="off" autocapitalize="characters"></label>` : '<div></div>'}</div>
      <button class="bigbtn" type="button" data-act="rx-create">Receive ${rx.qty} roll${rx.qty > 1 ? 's' : ''}</button>`);
  }
  if (f.step === 'saving') return shell('Receive roll', '<p class="lead">Saving…</p>', '');
  const p = getP(rx.pid);
  return shell('Print labels', `<div class="note">${rx.ids.length} roll${rx.ids.length > 1 ? 's' : ''} received at ${esc(rx.loc)}. Print one label for each roll or box.</div>
    ${group('Label size (inches)', Object.keys(LABEL_SIZES).map(k => chip('lbl-size', k, k.replace('x', ' × '), lblSize() === k)).join(''))}
    <div class="labels">${rx.ids.map(id => `<div class="lbl-card"><canvas id="lbl-${id}" width="${lblW()}" height="1200" aria-label="Label for roll ${id}, ${esc(pTitle(p))}"></canvas></div>`).join('')}</div>
    <button class="bigbtn" type="button" data-act="print-labels">Print labels</button>
    <button class="bigbtn line" type="button" data-act="dl-labels">Share or save as PDF</button>
    <button class="bigbtn line" type="button" data-act="rx-again">Receive another</button>
    <button class="bigbtn line" type="button" data-act="close">Done</button>`);
}

function selProduct(sel) {
  return { cat: sel.cat, brand: sel.brand || '', line: sel.line || '…', shade: sel.cat === 'tint' && sel.shade != null ? Number(sel.shade) : null, size: sel.size || '' };
}
const selDone = s => s.cat === 'tint' ? (s.line && s.shade != null && s.size) : (s.brand && s.line && s.size);

function pickHTML(rx) {
  const s = rx.sel;
  let h = rx.note ? `<div class="note">${esc(rx.note)}</div>` : '';
  h += `<div class="seg">${CATS.map(c => `<button class="seg-b ${s.cat === c.id ? 'on' : ''}" type="button" data-act="sel-cat" data-v="${c.id}">${esc(c.name)}</button>`).join('')}</div>`;
  if (s.cat === 'tint') {
    /* Lines people have added sit next to the built-in ones. */
    const added = [...new Set(allP().filter(p => p.cat === 'tint' && !TINT_LINES.some(l => l.line === p.line)).map(p => p.line))];
    if (s.line && !TINT_LINES.some(l => l.line === s.line) && !added.includes(s.line)) added.push(s.line);
    h += group('Film line', TINT_LINES.map(l => chip('sel-line', l.line, l.line, s.line === l.line, l.tier)).join('') + added.map(l => chip('sel-line', l, l, s.line === l, 'Added')).join(''));
    h += `<div class="inline-add"><input id="newtline" type="text" placeholder="Add a film line" aria-label="New film line"><button type="button" data-act="set-tline">Add</button></div>`;
    const L = TINT_LINES.find(l => l.line === s.line);
    if (L) {
      h += group('Shade (VLT %)', Object.keys(L.specs).map(Number).sort((a, b) => b - a).map(v => chip('sel-shade', v, v + '%', Number(s.shade) === v)).join(''));
      if (s.shade != null && L.specs[s.shade]) h += group('Size (inches × feet)', L.specs[s.shade].map(z => chip('sel-size', z, fmtSize(z), s.size === z)).join(''));
    } else if (s.line) {
      const mine = allP().filter(p => p.cat === 'tint' && p.line === s.line);
      const shades = [...new Set(mine.map(p => Number(p.shade)))]; if (s.shade != null && !shades.includes(Number(s.shade))) shades.push(Number(s.shade));
      h += group('Shade (VLT %)', shades.sort((x, y) => y - x).map(v => chip('sel-shade', v, v + '%', Number(s.shade) === v)).join(''));
      h += `<div class="inline-add"><input id="newshade" type="text" inputmode="numeric" placeholder="Shade number, like 15" aria-label="Shade percent"><button type="button" data-act="set-shade">Use</button></div>`;
      if (s.shade != null) {
        const sizes = [...new Set(mine.filter(p => Number(p.shade) === Number(s.shade)).map(p => p.size))]; if (s.size && !sizes.includes(s.size)) sizes.push(s.size);
        h += group('Size (inches × feet)', sizes.map(z => chip('sel-size', z, fmtSize(z), s.size === z)).join(''));
        h += `<div class="inline-add"><input id="newsize" type="text" inputmode="text" placeholder="Size, like 60x100" aria-label="Size"><button type="button" data-act="set-size">Use</button></div>`;
      }
    }
  } else {
    const cat = s.cat;
    const brands = [...new Set([...(DEFAULT_BRANDS[cat] || []), ...allP().filter(p => p.cat === cat).map(p => p.brand)])];
    if (cat === 'other') h += '<p class="lead">For any film that is not on the other lists. Pick or type the brand, type the film name, then the size. It is saved for next time.</p>';
    h += group('Brand', brands.map(b => chip('sel-brand', b, b, s.brand === b)).join(''));
    h += `<div class="inline-add"><input id="newbrand" type="text" placeholder="Other brand" aria-label="Other brand"><button type="button" data-act="set-brand">Use</button></div>`;
    if (s.brand) {
      const lines = [...new Set([...((DEFAULT_LINES[cat] || {})[s.brand] || []), ...allP().filter(p => p.cat === cat && p.brand === s.brand).map(p => p.line)])];
      h += group(cat === 'ppf-color' ? 'Color' : 'Film', lines.map(l => chip('sel-pline', l, l, s.line === l)).join(''));
      h += `<div class="inline-add"><input id="newline" type="text" placeholder="${cat === 'ppf-color' ? 'New color name' : 'New film name'}" aria-label="New name"><button type="button" data-act="set-line">Use</button></div>`;
    }
    if (s.brand && s.line) {
      const sizes = [...new Set(allP().filter(p => p.cat === cat && p.brand === s.brand && p.line === s.line).map(p => p.size))];
      h += group('Size (inches × feet)', sizes.map(z => chip('sel-psize', z, fmtSize(z), s.size === z)).join(''));
      h += `<div class="inline-add"><input id="newsize" type="text" inputmode="text" placeholder="Other size, like 60x50" aria-label="Other size"><button type="button" data-act="set-size">Use</button></div>`;
    }
  }
  h += `<button class="bigbtn" type="button" data-act="rx-continue" ${selDone(s) ? '' : 'disabled'}>Continue</button>`;
  return h;
}

/* ---------- scanning: photo -> code ---------- */
async function loadImage(file) {
  if (window.createImageBitmap) { try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { /* fall through */ } }
  return await new Promise((res, rej) => { const u = URL.createObjectURL(file), im = new Image(); im.onload = () => { URL.revokeObjectURL(u); res(im); }; im.onerror = rej; im.src = u; });
}
const GOOD_CODE = /^[A-Za-z0-9][A-Za-z0-9 \-._:]{4,}$/;
function decodeCanvas(c) {
  const ZX = window.ZXing; if (!ZX) throw new Error('scanner library missing');
  const hints = new Map();
  hints.set(ZX.DecodeHintType.TRY_HARDER, true);
  hints.set(ZX.DecodeHintType.POSSIBLE_FORMATS, ['QR_CODE', 'CODE_39', 'CODE_128', 'EAN_13', 'EAN_8', 'UPC_A', 'UPC_E', 'ITF', 'CODABAR'].map(n => ZX.BarcodeFormat[n]));
  const reader = new ZX.MultiFormatReader(); reader.setHints(hints);
  const lum = new ZX.HTMLCanvasElementLuminanceSource(c);
  for (const Bin of [ZX.HybridBinarizer, ZX.GlobalHistogramBinarizer]) {
    try {
      const t = reader.decodeWithState(new ZX.BinaryBitmap(new Bin(lum))).getText();
      if (GOOD_CODE.test(t)) return t;   /* short or symbol-filled reads are noise */
    } catch (e) { /* nothing readable with this binarizer */ }
  }
  return null;
}
async function decodePhoto(file) {
  const img = await loadImage(file), W = img.width || img.naturalWidth, H = img.height || img.naturalHeight;
  const found = [];
  for (const max of [1600, 1000]) {
    const sc = Math.min(1, max / Math.max(W, H)), w = Math.round(W * sc), h = Math.round(H * sc);
    const parts = [[0, 0, w, h], [0, 0, w, Math.round(h * .6)], [0, Math.round(h * .4), w, Math.round(h * .6)]];
    for (const [x, y, pw, ph] of parts) {
      const c = document.createElement('canvas'); c.width = pw; c.height = ph;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, x / sc, y / sc, pw / sc, ph / sc, 0, 0, pw, ph);
      const t = decodeCanvas(c); if (t && !found.includes(t)) found.push(t);
    }
    if (found.length) break;
    await new Promise(r => setTimeout(r, 0));
  }
  return found;
}

/* ---------- live camera ---------- */
let cam = null;
function stopCam() {
  if (!cam) return;
  cam.on = false; clearTimeout(cam.timer); clearTimeout(cam.flush);
  if (cam.stream) cam.stream.getTracks().forEach(t => t.stop());
  cam = null;
}
async function startCam() {
  const v = $('#camv'), wrap = $('#camwrap'); if (!v) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.ZXing) { wrap.hidden = true; setScanStatus('Live camera is not available here. Take a photo or type the code.'); return; }
  const me = cam = { on: true, stream: null, seen: [], timer: 0, flush: 0, busy: false };
  try {
    me.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
  } catch (e) {
    if (cam === me) { cam = null; wrap.hidden = true; setScanStatus('Camera is blocked. Allow camera access for this app in Settings, or take a photo instead.', 'bad'); }
    return;
  }
  if (cam !== me || !me.on) { me.stream.getTracks().forEach(t => t.stop()); return; }
  v.srcObject = me.stream; try { await v.play(); } catch (e) { /* autoplay can be refused until a tap */ }
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
  const tick = () => {
    if (cam !== me || !me.on) return;
    const W = v.videoWidth, H = v.videoHeight;
    if (W && H && !me.busy) {
      const sc = Math.min(1, 1280 / Math.max(W, H)), w = Math.round(W * sc), h = Math.round(H * sc);
      for (const [y, ph] of [[0, h], [0, Math.round(h * .6)], [Math.round(h * .4), Math.round(h * .6)]]) {
        canvas.width = w; canvas.height = ph; ctx.drawImage(v, 0, y / sc, W, ph / sc, 0, 0, w, ph);
        let t = null; try { t = decodeCanvas(canvas); } catch (e) { t = null; }
        if (t && !me.seen.includes(t)) { me.seen.push(t); camHit(me); }
      }
    }
    me.timer = setTimeout(tick, 120);
  };
  tick();
}
function camHit(me) {
  const f = S.flow; if (!f) return;
  if (f.kind !== 'receive') {
    const code = me.seen.find(t => parseRollCode(t));
    if (code) { me.busy = true; buzz(); onCodes([code]); camRearm(me); } else setScanStatus('That is not a Tinterz label. Scan the label with the 5-character code.', 'bad');
    return;
  }
  /* Maker labels carry two barcodes. Once the item number is read, wait a moment for the lot and box. */
  const up = me.seen.map(t => t.trim().toUpperCase()), hasItem = up.some(t => !LOTBOX.test(t)), hasLot = up.some(t => LOTBOX.test(t));
  if (hasItem && hasLot) { clearTimeout(me.flush); me.busy = true; buzz(); onCodes(me.seen); camRearm(me); return; }
  if (hasItem && !me.flush) { setScanStatus('Got the item number. Hold still for the lot…'); me.flush = setTimeout(() => { if (cam === me && me.on) { me.busy = true; buzz(); onCodes(me.seen); camRearm(me); } }, 1500); }
  else if (hasLot) setScanStatus('Got the lot. Now the top barcode…');
}
/* If the scan did not move to another screen (unknown code), listen again after a pause. */
const camRearm = me => setTimeout(() => { if (cam === me && me.on) { me.busy = false; me.seen = []; me.flush = 0; } }, 1800);
const buzz = () => { try { if (navigator.vibrate) navigator.vibrate(60); } catch (e) { /* not supported */ } };
document.addEventListener('visibilitychange', () => { if (document.hidden) stopCam(); else if (S.flow && S.flow.step === 'scan' && !cam) renderFlow(); });

/* ---------- printing ---------- */
function printLabels(ids) {
  const root = $('#printroot'); root.innerHTML = '';
  const [w, h] = LABEL_SIZES[lblSize()];
  let st = $('#pagesize'); if (!st) { st = document.createElement('style'); st.id = 'pagesize'; document.head.appendChild(st); }
  st.textContent = `@page { size: ${w}in ${h}in; margin: 0; } @media print { #printroot img { width: ${w}in; height: ${h}in; } }`;
  for (const id of ids) {
    const c = document.createElement('canvas'); c.width = lblW(); c.height = LH;
    drawLabel(c.getContext('2d'), id, S.rolls.get(id));
    const img = new Image(); img.src = c.toDataURL('image/png'); img.alt = 'Label ' + id; root.appendChild(img);
  }
  const imgs = [...root.querySelectorAll('img')];
  Promise.all(imgs.map(i => i.decode ? i.decode().catch(() => {}) : Promise.resolve())).then(() => window.print());
}

$('#cam').addEventListener('change', async e => {
  const file = e.target.files && e.target.files[0]; e.target.value = '';
  if (!file || !S.flow) return;
  setScanStatus('Reading photo…');
  try {
    const found = await decodePhoto(file);
    if (!found.length) { setScanStatus('No code found. Move closer, avoid glare, and try again.', 'bad'); return; }
    onCodes(found);
  } catch (err) { setScanStatus('Could not read that photo. Try again or type the code.', 'bad'); }
});

/* Eastman labels (Llumar, Formula One, SunTek) carry two barcodes: the item number ("P50166552") and
   a second one holding lot and box ("T406G041   021"). Together they identify one roll. */
const LOTBOX = /^T([A-Z0-9]{5,9})\s+(\d{2,4})$/;
function onCodes(list) {
  const f = S.flow; if (!f) return;
  if (f.kind === 'receive') {
    const lb = list.map(t => t.trim().toUpperCase().match(LOTBOX)).find(Boolean);
    if (lb) { f.rx.lot = lb[1]; f.rx.box = lb[2]; }
    const rest = list.filter(t => !LOTBOX.test(t.trim().toUpperCase()));
    if (!rest.length && lb) { setScanStatus('Read lot and box, but not the item barcode. Try again with the top barcode in view.', 'bad'); return; }
    const norm = rest.map(normCode);
    const known = norm.find(c => SEED_CODES[c] || S.codes.has(safeKey(c)));
    return handleMfrCode(known || norm.find(c => /^\d{8}$/.test(c)) || norm[0]);
  }
  handleRollCode(list[0]);
}

/* ---------- receive logic ---------- */
function handleMfrCode(code) {
  const f = S.flow, rx = f.rx;
  const rollCode = parseRollCode(code);
  if (rollCode && S.rolls.has(rollCode)) { setScanStatus('That is a Tinterz label for a roll already in the system.', 'bad'); return; }
  rx.mfr = code;
  const pid = SEED_CODES[code] || (S.codes.get(safeKey(code)) || {}).pid;
  if (pid && !getP(pid).missing) {
    rx.pid = pid; rx.known = true; rx.sel = selFromP(getP(pid)); rx.note = ''; f.step = 'details';
  } else {
    rx.pid = null; rx.known = false; rx.note = `Barcode ${code} is new. Pick the film once and it is remembered from now on.`; f.step = 'pick';
  }
  renderFlow();
}
const selFromP = p => ({ cat: p.cat, brand: p.brand, line: p.line, shade: p.shade, size: p.size });

async function createRolls() {
  const f = S.flow, rx = f.rx;
  f.step = 'saving'; renderFlow();
  try {
    const pid = rx.pid || pidOf(selProduct(rx.sel));
    const now = new Date().toISOString();
    if (!BUILTIN.has(pid) && !S.custom.has(pid)) {
      const p = selProduct(rx.sel); p.id = pid;
      await db.doc('products/' + pid).set({ cat: p.cat, brand: p.brand, line: p.line, shade: p.shade, size: p.size, at: now });
      S.custom.set(pid, p);
    }
    rx.pid = pid;
    if (rx.mfr && !rx.known && !/^[A-Z0-9]{5}$/.test(rx.mfr)) {
      const key = safeKey(rx.mfr);
      await db.doc('barcodes/' + key).set({ code: rx.mfr, pid, at: now });
      S.codes.set(key, { code: rx.mfr, pid });
    }
    rx.ids = [];
    for (let i = 0; i < rx.qty; i++) {
      let id = '';
      for (let t = 0; t < 6; t++) {
        const cand = genId(); if (S.rolls.has(cand)) continue;
        const snap = await db.doc('rolls/' + cand).get(); if (!snap.exists) { id = cand; break; }
      }
      if (!id) throw new Error('Could not make a unique roll code. Try again.');
      const doc = { pid, st: 'shelf', loc: rx.loc, lot: (rx.lot || '').trim(), box: rx.qty === 1 ? (rx.box || '').trim() : '', mfr: rx.mfr || '', cost: priceOf(pid).c, rcv: now, opn: null, emp: null, hist: [{ a: 'rcv', t: now, by: S.uid || '', l: rx.loc }] };
      await db.doc('rolls/' + id).set(doc);
      S.rolls.set(id, doc); rx.ids.push(id);
    }
    f.step = 'labels'; renderFlow();
  } catch (err) {
    f.step = 'details'; renderFlow();
    toast('Could not save: ' + (err && err.message ? err.message : 'try again'), true);
  }
}

/* ---------- roll actions ---------- */
function handleRollCode(raw) {
  const f = S.flow, id = parseRollCode(raw);
  if (!id) { setScanStatus(`"${String(raw).slice(0, 24)}" is not a Tinterz label. Scan the Tinterz label with the 5-character code.`, 'bad'); return; }
  const r = S.rolls.get(id);
  if (!r) { setScanStatus(`No roll with code ${id}. Check the label or receive the roll first.`, 'bad'); return; }
  f.rollId = id;
  if (f.kind === 'look') { f.step = 'roll'; return renderFlow(); }
  if (f.kind === 'xfer') { f.step = r.st === 'empty' ? 'scan' : 'dest'; if (r.st === 'empty') return setScanStatus('That roll is already empty.', 'bad'); return renderFlow(); }
  applyAct(f.kind === 'open' ? 'opn' : 'emp', id);
}

async function writeRoll(id, patch) {
  await db.doc('rolls/' + id).update(patch);
  S.rolls.set(id, { ...S.rolls.get(id), ...patch });
}
function result(tone, big, id, r, sub, undo) {
  const p = getP(r.pid);
  return { tone, big, what: `${pTitle(p)}  ·  ${fmtSize(p.size)}`, sub: `${id} · ${r.loc}${sub ? ' · ' + sub : ''}`, undo: !!undo };
}
async function applyAct(kind, id, to) {
  const f = S.flow, r = S.rolls.get(id); if (!r) return;
  const from = (f.kind === 'look' || f.fromLook) ? 'look' : '';
  if (kind === 'opn' && r.st !== 'shelf') { f.step = 'done'; f.from = from; f.result = result('warn', r.st === 'inuse' ? 'Already open' : 'Already empty', id, r, r.st === 'inuse' ? 'open since ' + fmtD(r.opn) : 'emptied ' + fmtD(r.emp)); return renderFlow(); }
  if (kind === 'emp' && r.st === 'empty') { f.step = 'done'; f.from = from; f.result = result('warn', 'Already empty', id, r, 'emptied ' + fmtD(r.emp)); return renderFlow(); }
  const now = new Date().toISOString(), prev = { s: r.st, l: r.loc, o: r.opn || null, e: r.emp || null };
  const entry = { a: kind, t: now, by: S.uid || '', l: r.loc, p: prev };
  let patch = {};
  if (kind === 'opn') patch = { st: 'inuse', opn: now };
  else if (kind === 'emp') { patch = { st: 'empty', emp: now }; if (r.st === 'shelf') { patch.opn = now; entry.auto = 1; } }
  else if (kind === 'xfr') { patch = { loc: to }; entry.l = to; }
  patch.hist = [...(r.hist || []), entry];
  try {
    await writeRoll(id, patch);
  } catch (err) { toast('Could not save: ' + (err && err.message ? err.message : 'try again'), true); return; }
  const nr = S.rolls.get(id);
  f.step = 'done'; f.from = from; f.lastId = id;
  if (kind === 'opn') f.result = result('ok', 'Opened', id, nr, '', true);
  if (kind === 'emp') f.result = result('ok', 'Empty', id, nr, entry.auto ? 'was never scanned open' : '', true);
  if (kind === 'xfr') f.result = result('ok', 'Moved', id, nr, '', true);
  if (from === 'look') { f.step = 'roll'; toast(f.result.big + ' ' + id); }
  renderFlow();
}
async function undoLast(id) {
  const r = S.rolls.get(id); if (!r) return false;
  const h = [...(r.hist || [])]; let i = h.length - 1;
  while (i >= 0 && (h[i].x || h[i].a === 'rcv' || h[i].a === 'und')) i--;
  if (i < 0) { toast('Nothing to undo', true); return false; }
  const e = h[i], now = new Date().toISOString();
  h[i] = { ...e, x: 1 }; h.push({ a: 'und', t: now, by: S.uid || '', l: e.p.l, ref: i });
  try { await writeRoll(id, { st: e.p.s, loc: e.p.l, opn: e.p.o, emp: e.p.e, hist: h }); } catch (err) { toast('Could not undo: ' + (err && err.message ? err.message : 'try again'), true); return false; }
  toast('Undone'); return true;
}

/* ---------- stickers ---------- */
function drawQR(ctx, text, x, y, size) {
  const ZX = window.ZXing, hints = new Map();
  hints.set(ZX.EncodeHintType.MARGIN, 0);
  const m = new ZX.QRCodeWriter().encode(text, ZX.BarcodeFormat.QR_CODE, 0, 0, hints);
  const w = m.getWidth(), h = m.getHeight(), t = document.createElement('canvas'); t.width = w; t.height = h;
  const tc = t.getContext('2d'), img = tc.createImageData(w, h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = (j * w + i) * 4, v = m.get(i, j) ? 0 : 255; img.data[k] = img.data[k + 1] = img.data[k + 2] = v; img.data[k + 3] = 255; }
  tc.putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = false; ctx.drawImage(t, x, y, size, size);
}
function fitText(ctx, text, x, y, maxW, px, weight, family) {
  let s = px; ctx.font = `${weight} ${s}px ${family}`;
  while (ctx.measureText(text).width > maxW && s > 18) { s -= 2; ctx.font = `${weight} ${s}px ${family}`; }
  ctx.fillText(text, x, y);
}
const LH = 1200; // label artwork height in pixels; width follows the label's shape
const LABEL_SIZES = { '3x2': [3, 2], '4x3': [4, 3], '6x4': [6, 4] };
const lblSize = () => LABEL_SIZES[lsGet('tz_lbl')] ? lsGet('tz_lbl') : '4x3';
const lblText = () => lblSize().replace('x', ' × ');
const lblW = () => { const [w, h] = LABEL_SIZES[lblSize()]; return Math.round(LH * w / h); };
function drawLabel(ctx, id, r) {
  const LW = lblW(), p = getP(r.pid), sans = 'Barlow, Arial, sans-serif', M = 70, QS = Math.round(LW / 2), RX = M + QS + 60, RW = LW - M - RX, RC = RX + RW / 2;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, LW, LH);
  ctx.fillStyle = '#000'; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
  ctx.font = '700 60px Barlow Condensed, Arial Narrow, sans-serif'; ctx.fillText('TINTERZ', M, 110);
  ctx.textAlign = 'right'; ctx.font = `700 60px ${sans}`; ctx.fillText(r.loc, LW - M, 110);
  ctx.fillRect(M, 140, LW - 2 * M, 8);
  drawQR(ctx, 'TZ:' + id, M, 150 + Math.round((LH - 150 - QS) / 2), QS);
  ctx.textAlign = 'center';
  fitText(ctx, pTitle(p), RC, 420, RW, 180, 800, sans);
  fitText(ctx, `${p.brand}   ${fmtSize(p.size)}`, RC, 530, RW, 70, 600, sans);
  fitText(ctx, id, RC, 820, RW, 210, 700, 'ui-monospace, Menlo, Consolas, monospace');
  ctx.fillRect(RX, 890, RW, 6);
  fitText(ctx, `In ${fmtD(r.rcv)}`, RC, 990, RW, 60, 600, sans);
  if (r.lot) fitText(ctx, `Lot ${r.lot}`, RC, 1080, RW, 60, 600, sans);
  ctx.textAlign = 'left';
}
function drawLabelCards(rx) {
  for (const id of rx.ids) {
    const c = $('#lbl-' + id), r = S.rolls.get(id);
    if (c && r) { try { drawLabel(c.getContext('2d'), id, r); } catch (e) { /* scanner library missing */ } }
  }
}
/* One PDF, one 6 x 4 inch page per roll, so a single print job prints every label. */
async function labelPdfBlob(ids) {
  const enc = new TextEncoder(), parts = [], offs = []; let len = 0;
  const [PW, PH] = LABEL_SIZES[lblSize()].map(n => n * 72);
  const put = d => { const u = typeof d === 'string' ? enc.encode(d) : d; parts.push(u); len += u.length; };
  const obj = (n, body) => { offs[n] = len; put(`${n} 0 obj\n${body}\nendobj\n`); };
  put('%PDF-1.4\n');
  const n = ids.length, kids = ids.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${kids}] /Count ${n} >>`);
  for (let i = 0; i < n; i++) {
    const c = document.createElement('canvas'); c.width = lblW(); c.height = LH;
    drawLabel(c.getContext('2d'), ids[i], S.rolls.get(ids[i]));
    const jpg = new Uint8Array(await (await new Promise(res => c.toBlob(res, 'image/jpeg', 0.95))).arrayBuffer());
    const pg = 3 + i * 3, ct = pg + 1, im = pg + 2, content = `q ${PW} 0 0 ${PH} 0 0 cm /Im0 Do Q`;
    obj(pg, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im0 ${im} 0 R >> >> /Contents ${ct} 0 R >>`);
    obj(ct, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    offs[im] = len;
    put(`${im} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${lblW()} /Height ${LH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`);
    put(jpg); put('\nendstream\nendobj\n');
  }
  const total = 3 + n * 3, xref = len;
  put(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let k = 1; k < total; k++) put(String(offs[k]).padStart(10, '0') + ' 00000 n \n');
  put(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}

/* ---------- CSV ---------- */
function csvText() {
  const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const head = ['Roll', 'Film', 'Brand', 'Size', 'Category', 'Status', 'Shop', 'Lot', 'Box', 'Sq ft', 'Cost', 'Received', 'Opened', 'Emptied'];
  const rows = [...S.rolls.entries()].sort((a, b) => Date.parse(b[1].rcv) - Date.parse(a[1].rcv)).map(([id, r]) => {
    const p = getP(r.pid);
    return [id, pTitle(p), p.brand, p.size, (CATS.find(c => c.id === p.cat) || {}).name, ST_TXT[r.st], r.loc, r.lot, r.box, sqftOf(p.size) ? sqftOf(p.size).toFixed(2) : '', isMgr() && rollCost(r) != null ? rollCost(r).toFixed(2) : '', r.rcv, r.opn, r.emp].map(q).join(',');
  });
  return [head.map(q).join(','), ...rows].join('\n');
}

/* ---------- events ---------- */
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const a = b.dataset.act, v = b.dataset.v, f = S.flow, rx = f && f.rx;
  const re = () => renderFlow();
  switch (a) {
    case 'tab': S.tab = v; render(); window.scrollTo(0, 0); break;
    case 'flow': startFlow(b.dataset.k); break;
    case 'close': if (S.flow && S.flow.kind === 'loc' && !S.loc) break; closeFlow(); break;
    case 'cam': $('#cam').click(); break;
    case 'loc-open': startFlow('loc'); break;
    case 'loc-set': S.loc = v; lsSet('tz_loc', v); closeFlow(); break;
    case 'stock-loc': S.stockLoc = v; render(); break;
    case 'showall': S.showAll = b.checked; render(); break;
    case 'cost-month': S.costMonth = Number(v); render(); break;
    case 'cost-all': S.costAll = b.checked; render(); break;
    case 'cost-apply': S.applyOnHand = b.checked; break;
    case 'tog': S.open.has(b.dataset.pid) ? S.open.delete(b.dataset.pid) : S.open.add(b.dataset.pid); render(); break;
    case 'roll': startFlow('look', { rollId: b.dataset.id, step: 'roll' }); break;
    case 'csv':
      try { await dl.save({ filename: 'tinterz-rolls.csv', data: csvText() }); } catch (err) { if (!err || err.code !== 'declined') toast('Could not save the file', true); } break;
    case 'rx-pick': f.step = 'pick'; rx.note = ''; re(); break;
    case 'sel-cat': if (rx.sel.cat !== v) rx.sel = { cat: v }; re(); break;
    case 'sel-line': rx.sel.line = v; rx.sel.shade = null; rx.sel.size = null; { const L = TINT_LINES.find(l => l.line === v); rx.sel.brand = L ? L.brand : ((allP().find(p => p.cat === 'tint' && p.line === v) || {}).brand || 'Llumar'); } re(); break;
    case 'set-tline': { const t = ($('#newtline').value || '').trim().replace(/\s+/g, ' ').slice(0, 40); if (t) { const hit = TINT_LINES.find(l => l.line.toLowerCase() === t.toLowerCase()); rx.sel.line = hit ? hit.line : t; rx.sel.brand = hit ? hit.brand : 'Llumar'; rx.sel.shade = null; rx.sel.size = null; re(); } break; }
    case 'sel-shade': rx.sel.shade = Number(v); rx.sel.size = null; { const L = TINT_LINES.find(l => l.line === rx.sel.line); const sizes = L ? L.specs[v] : [...new Set(allP().filter(p => p.cat === 'tint' && p.line === rx.sel.line && Number(p.shade) === Number(v)).map(p => p.size))]; if (sizes.length === 1) rx.sel.size = sizes[0]; } re(); break;
    case 'set-shade': { const n = parseInt(($('#newshade').value || '').replace(/[^\d]/g, ''), 10); if (n >= 0 && n <= 100) { rx.sel.shade = n; rx.sel.size = null; re(); } else toast('Type the shade as a number from 0 to 100', true); break; }
    case 'sel-size': rx.sel.size = v; re(); break;
    case 'sel-brand': rx.sel.brand = v; rx.sel.line = null; rx.sel.size = null; re(); break;
    case 'set-brand': { const t = ($('#newbrand').value || '').trim(); if (t) { rx.sel.brand = t; rx.sel.line = null; rx.sel.size = null; re(); } break; }
    case 'sel-pline': rx.sel.line = v; rx.sel.size = null; { const sz = [...new Set(allP().filter(p => p.cat === rx.sel.cat && p.brand === rx.sel.brand && p.line === v).map(p => p.size))]; if (sz.length === 1) rx.sel.size = sz[0]; } re(); break;
    case 'set-line': { const t = ($('#newline').value || '').trim(); if (t) { rx.sel.line = t; rx.sel.size = null; re(); } break; }
    case 'sel-psize': rx.sel.size = v; re(); break;
    case 'set-size': { const t = ($('#newsize').value || '').trim().toLowerCase().replace(/\s*[x×]\s*/g, 'x').replace(/["']/g, ''); if (t) { rx.sel.size = t; re(); } break; }
    case 'rx-continue': { const pid = pidOf(selProduct(rx.sel)); rx.pid = (BUILTIN.has(pid) || S.custom.has(pid)) ? pid : null; rx.known = false; f.step = 'details'; re(); break; }
    case 'rx-loc': rx.loc = v; re(); break;
    case 'qty-minus': rx.qty = Math.max(1, rx.qty - 1); re(); break;
    case 'qty-plus': rx.qty = Math.min(24, rx.qty + 1); re(); break;
    case 'rx-create': createRolls(); break;
    case 'rx-again': startFlow('receive'); break;
    case 'lbl-size': lsSet('tz_lbl', v); re(); break;
    case 'print-labels': printLabels(rx.ids); break;
    case 'signout': try { await auth.signOut(); } catch (err) { toast('Could not sign out', true); } break;
    case 'dl-labels':
      try { const blob = await labelPdfBlob(rx.ids); await dl.save({ filename: `tinterz-labels-${rx.ids[0]}.pdf`, data: blob }); } catch (err) { if (!err || err.code !== 'declined') toast('Could not make the labels', true); } break;
    case 'scan-next': f.step = 'scan'; f.rollId = null; re(); break;
    case 'undo-done': if (await undoLast(f.lastId)) { f.step = 'scan'; re(); toast('Undone'); } break;
    case 'xfer-go': await applyAct('xfr', f.rollId, v); break;
    case 'back-look': f.step = 'roll'; re(); break;
    case 'look-open': await applyAct('opn', f.rollId); break;
    case 'look-empty': await applyAct('emp', f.rollId); break;
    case 'look-xfer': f.kind = 'xfer'; f.step = 'dest'; f.fromLook = true; re(); break;
    case 'look-undo': if (await undoLast(f.rollId)) re(); break;
    case 'look-remove': f.step = 'remove'; re(); break;
    case 'remove-yes':
      try { await db.doc('rolls/' + f.rollId).delete(); S.rolls.delete(f.rollId); toast('Roll removed'); closeFlow(); } catch (err) { toast('Could not remove: ' + (err && err.message ? err.message : 'try again'), true); } break;
  }
});
document.addEventListener('submit', async e => {
  if (e.target.id !== 'login') return;
  e.preventDefault();
  const err = $('#lerr'), btn = e.target.querySelector('button'); err.textContent = ''; btn.disabled = true;
  try { await auth.signInWithEmailAndPassword($('#lemail').value.trim(), $('#lpass').value); }
  catch (ex) {
    const c = (ex && ex.code) || '';
    err.textContent = /network/.test(c) ? 'No connection. Check the Wi-Fi and try again.' : /too-many/.test(c) ? 'Too many tries. Wait a few minutes and try again.' : 'That email or password is not right.';
    btn.disabled = false;
  }
});
document.addEventListener('submit', e => {
  if (e.target.id !== 'manual') return;
  e.preventDefault();
  const v = ($('#code').value || '').trim(); if (!v) return;
  if (S.flow && S.flow.kind === 'receive') handleMfrCode(normCode(v)); else handleRollCode(v);
});
document.addEventListener('input', e => {
  const t = e.target, rx = S.flow && S.flow.rx; if (!rx) return;
  if (t.id === 'lot') rx.lot = t.value; if (t.id === 'box') rx.box = t.value;
});
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',' || ch === '\t') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some(c => c.trim())) rows.push(row); row = []; }
    else cell += ch;
  }
  row.push(cell); if (row.some(c => c.trim())) rows.push(row);
  return rows;
}
document.addEventListener('change', async e => {
  const t = e.target; if (t.id !== 'pricefile') return;
  const file = t.files && t.files[0]; t.value = ''; if (!file) return;
  const src = ($('#pricesrc').value || '').trim().slice(0, 60), now = new Date().toISOString();
  try {
    const patch = {}; let miss = 0;
    const all = parseCsv(await file.text());
    /* A column headed "Source" says where each price came from; otherwise the list name above is used. */
    const sc = all.length ? all[0].findIndex(c => c.trim().toLowerCase() === 'source') : -1;
    for (const r of all) {
      const key = r[0].trim(), code = normCode(key), n = Math.round(parseFloat(String(r[r.length - 1]).replace(/[$,\s]/g, '')) * 100) / 100;
      if (!(n >= 0) || r.length < 2) continue;   /* header or blank */
      const pid = SEED_CODES[code] || (S.codes.get(safeKey(code)) || {}).pid || (BUILTIN.has(key) || S.custom.has(key) ? key : null);
      if (!pid) { miss++; continue; }
      const rs = (sc >= 0 && sc < r.length - 1 ? r[sc].trim().slice(0, 60) : '') || src;
      patch[pid] = rs ? { c: n, t: now, s: rs } : { c: n, t: now };
    }
    const k = Object.keys(patch).length;
    if (!k) { toast('No prices found in that file. The first column needs the item number.', true); return; }
    await db.doc('settings/prices').set({ prices: patch }, { merge: true }); S.pricesExists = true;
    S.prices = { ...S.prices, ...patch };
    toast(`Imported ${k} price${k > 1 ? 's' : ''}` + (miss ? `, ${miss} row${miss > 1 ? 's' : ''} not recognised` : ''));
  } catch (err) { toast('Could not import that file', true); }
  scheduleRender();
});
document.addEventListener('change', async e => {
  const t = e.target; if (!t.matches || !t.matches('[data-price]')) return;
  const pid = t.dataset.price, n = Math.round(parseFloat(t.value) * 100) / 100;
  if (!(n >= 0) || n > 99999) { toast('Enter a cost like 573.00', true); scheduleRender(); return; }
  if (priceOf(pid).c === n) return;
  const entry = { c: n, t: new Date().toISOString() };
  try {
    await db.doc('settings/prices').set({ prices: { [pid]: entry } }, { merge: true }); S.pricesExists = true;
    S.prices = { ...S.prices, [pid]: entry };
    let k = 0;
    if (S.applyOnHand) for (const [id, r] of S.rolls) if (r.pid === pid && r.st !== 'empty' && r.cost !== n) { await db.doc('rolls/' + id).update({ cost: n }); r.cost = n; k++; }
    toast(`Saved ${money(n)}` + (k ? ` and re-costed ${k} roll${k > 1 ? 's' : ''}` : ''));
  } catch (err) { toast('Could not save the price', true); }
  scheduleRender();
});
document.addEventListener('change', async e => {
  const t = e.target; if (!t.matches || !t.matches('[data-par]')) return;
  const pid = t.dataset.par, scope = S.stockLoc; if (scope === 'all') return;
  const n = Math.max(0, Math.min(99, parseInt(t.value, 10) || 0)), key = pid + '|' + scope;
  try {
    await db.doc('settings/par').set({ par: { [key]: n } }, { merge: true }); S.parExists = true;
    S.par = { ...S.par, [key]: n };
  } catch (err) { toast('Could not save the minimum', true); }
});

/* ---------- data ---------- */
let unsubs = [];
function subscribe() {
  const timer = setTimeout(() => { S.slow = true; scheduleRender(); }, 10000);
  /* fromCache turns false once the server has answered. That change is only reported with includeMetadataChanges. */
  const live = snap => { if (!snap.metadata.fromCache) { clearTimeout(timer); if (S.slow && !S.err) { S.slow = false; scheduleRender(); } } };
  const fail = err => { S.slow = true; S.err = (err && err.code) || 'error'; scheduleRender(); };
  S.err = '';
  unsubs = [
    db.collection('rolls').onSnapshot({ includeMetadataChanges: true }, snap => { S.rolls = new Map(snap.docs.map(d => [d.id, d.data()])); S.ready.rolls = true; live(snap); scheduleRender(); }, fail),
    db.collection('products').onSnapshot(snap => { S.custom = new Map(snap.docs.map(d => [d.id, { ...d.data(), id: d.id }])); scheduleRender(); }, fail),
    db.collection('barcodes').onSnapshot(snap => { S.codes = new Map(snap.docs.map(d => [d.id, d.data()])); }, fail),
    db.collection('users').onSnapshot(snap => { S.names = Object.fromEntries(snap.docs.map(d => [d.id, d.data().name || 'Someone'])); scheduleRender(); }, fail),
    db.doc('settings/prices').onSnapshot(snap => { S.pricesExists = snap.exists; S.prices = snap.exists ? (snap.data().prices || {}) : {}; scheduleRender(); }, fail),
    db.doc('settings/par').onSnapshot(snap => { S.parExists = snap.exists; S.par = snap.exists ? (snap.data().par || {}) : {}; scheduleRender(); }, fail),
  ];
}
function unsubscribe() { unsubs.forEach(u => { try { u(); } catch (e) { /* already closed */ } }); unsubs = []; S.rolls = new Map(); S.ready = {}; S.prices = {}; S.par = {}; }

function boot() {
  S.loc = lsGet('tz_loc');
  render();
  if (!CFG_OK || !window.firebase) { S.flow = { kind: 'setup' }; renderFlow(); return; }
  firebase.initializeApp(FIREBASE_CONFIG);
  auth = firebase.auth(); db = firebase.firestore();
  try { db.enablePersistence({ synchronizeTabs: true }).catch(() => {}); } catch (e) { /* offline cache is optional */ }
  auth.onAuthStateChanged(u => {
    if (!u) { unsubscribe(); S.uid = null; S.email = ''; S.flow = { kind: 'login' }; renderFlow(); render(); return; }
    S.uid = u.uid; S.email = u.email || '';
    const name = u.displayName || (u.email || '').split('@')[0].replace(/[._]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
    db.doc('users/' + u.uid).set({ name, email: S.email, seen: new Date().toISOString() }, { merge: true }).catch(() => {});
    S.flow = null; renderFlow(); subscribe(); render();
    if (!S.loc) startFlow('loc');
  });
}
boot();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
